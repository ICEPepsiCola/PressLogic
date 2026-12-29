import { config } from "../config.js";
import { id, nowIso } from "../core/ids.js";
import { dayInZone } from "../core/datetime.js";
import { QuotaExceededError } from "../core/errors.js";
import { enqueueJob, findJobByIdempotencyKey } from "./jobs.js";
import { publishQuota } from "./quota-bus.js";

/**
 * 额度。这是整个后端唯一一处必须绝对准确的地方，所以用账本而不是计数器。
 *
 * - 账本每次一行（reserved / charged / refunded），可审计、可退款、能解释每一次扣在哪；
 * - 扣次的唯一键是 (user_id, idempotency_key)，同一条录音重传永远只扣一次；
 * - "自然日"按固定时区算，不跟随服务器本地时区；
 * - 校验和写入在同一个事务里，并锁住该用户那一行，杜绝并发超卖。
 */

const ACTIVE_STATUSES = ["reserved", "charged"];

export const LedgerStatus = {
  RESERVED: "reserved",
  CHARGED: "charged",
  REFUNDED: "refunded",
};

async function usedCount(db, userId, day) {
  const row = await db.get(
    `SELECT COUNT(*) AS n FROM quota_ledger
      WHERE user_id = ? AND day = ? AND status IN ('reserved', 'charged')`,
    [userId, day]
  );
  return Number(row?.n || 0);
}

export async function getQuota(db, user, now = new Date()) {
  const day = dayInZone(now, config.quotaTimeZone);
  const used = await usedCount(db, user.id, day);
  const unlimited = user.plan === "pro";
  return {
    plan: user.plan,
    day,
    timeZone: config.quotaTimeZone,
    limit: unlimited ? null : config.freeDailyLimit,
    used,
    remaining: unlimited ? null : Math.max(0, config.freeDailyLimit - used),
    unlimited,
  };
}

/**
 * 预扣一次额度并把 job 入队。两件事必须在同一个写事务里完成，
 * 否则"先查额度再写 job"之间的窗口会让并发请求同时通过校验。
 */
export async function reserveQuota(db, { user, idempotencyKey, inputText, now = new Date() }) {
  const day = dayInZone(now, config.quotaTimeZone);

  const result = await db.transaction(async (tx) => {
    await tx.get(`SELECT id FROM users WHERE id = ? FOR UPDATE`, [user.id]);

    const existingJob = await findJobByIdempotencyKey(tx, user.id, idempotencyKey);
    if (existingJob) {
      const ledger = await tx.get(`SELECT * FROM quota_ledger WHERE user_id = ? AND idempotency_key = ?`, [
        user.id,
        idempotencyKey,
      ]);
      return { replay: true, job: existingJob, ledger, quota: await getQuota(tx, user, now) };
    }

    const quota = await getQuota(tx, user, now);
    if (!quota.unlimited && quota.used >= config.freeDailyLimit) {
      throw new QuotaExceededError("今日免费额度已用完", { quota });
    }

    const job = await enqueueJob(tx, { userId: user.id, idempotencyKey, inputText });
    const ts = nowIso();
    await tx.run(
      `INSERT INTO quota_ledger
         (id, user_id, day, idempotency_key, job_id, status, attempts, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [id("q"), user.id, day, idempotencyKey, job.id, LedgerStatus.RESERVED, ts, ts]
    );

    return { replay: false, job, quota: await getQuota(tx, user, now) };
  });

  if (!result.replay) publishQuota(user.id, result.quota);
  return result;
}

/**
 * 失败重试时重新预扣。
 *
 * 账本保持"一条录音一行"，所以这里是把已退回的那一行改回 reserved，
 * 并累加 attempts，而不是插入第二行。重试同样要过当日额度校验。
 */
export async function rereserveQuota(db, { user, idempotencyKey, now = new Date() }) {
  const day = dayInZone(now, config.quotaTimeZone);

  const result = await db.transaction(async (tx) => {
    await tx.get(`SELECT id FROM users WHERE id = ? FOR UPDATE`, [user.id]);

    const ledger = await tx.get(`SELECT * FROM quota_ledger WHERE user_id = ? AND idempotency_key = ?`, [
      user.id,
      idempotencyKey,
    ]);
    if (!ledger) throw new QuotaExceededError("找不到这次处理的扣次记录");
    if (ledger.status === LedgerStatus.RESERVED) {
      return { quota: await getQuota(tx, user, now), reused: true };
    }

    const quota = await getQuota(tx, user, now);
    if (!quota.unlimited && quota.used >= config.freeDailyLimit) {
      throw new QuotaExceededError("今日免费额度已用完，明天再重试这条处理", { quota });
    }

    await tx.run(
      `UPDATE quota_ledger SET status = ?, day = ?, attempts = attempts + 1, updated_at = ?
        WHERE id = ?`,
      [LedgerStatus.RESERVED, day, nowIso(), ledger.id]
    );

    return { quota: await getQuota(tx, user, now), reused: false };
  });

  if (!result.reused) publishQuota(user.id, result.quota);
  return result;
}

export async function chargeQuota(db, { userId, idempotencyKey }) {
  const changed = await transition(db, { userId, idempotencyKey, to: LedgerStatus.CHARGED });
  if (changed) await announceQuota(db, userId);
  return changed;
}

/** 处理失败就把预扣退回，用户重试不额外付代价 */
export async function refundQuota(db, { userId, idempotencyKey }) {
  const changed = await transition(db, { userId, idempotencyKey, to: LedgerStatus.REFUNDED });
  if (changed) await announceQuota(db, userId);
  return changed;
}

async function announceQuota(db, userId) {
  const user = await db.get(`SELECT id, plan FROM users WHERE id = ?`, [userId]);
  if (!user) return;
  publishQuota(user.id, await getQuota(db, user));
}

async function transition(db, { userId, idempotencyKey, to }) {
  const result = await db.run(
    `UPDATE quota_ledger SET status = ?, updated_at = ?
      WHERE user_id = ? AND idempotency_key = ? AND status = ?`,
    [to, nowIso(), userId, idempotencyKey, LedgerStatus.RESERVED]
  );
  return Number(result.changes) > 0;
}

export async function listLedger(db, userId, limit = 50) {
  return db.all(
    `SELECT day, idempotency_key, job_id, status, attempts, created_at, updated_at
       FROM quota_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    [userId, limit]
  );
}

export { ACTIVE_STATUSES };
