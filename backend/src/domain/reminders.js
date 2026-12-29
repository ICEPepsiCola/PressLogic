import { nowIso } from "../core/ids.js";
import { NotFoundError } from "../core/errors.js";
import { ActionStatus } from "./actions.js";

/**
 * 到点提醒。
 *
 * 这一版不接短信和推送，但"到点要发生一件事"必须真的发生——
 * 否则确认只是改了个状态字段，"帮你办事"就是假的。
 *
 * 触发用一次条件更新完成：`fired_at IS NULL` 保证同一条只响一次，
 * 多个 worker 同时扫也不会重复触发。只响已确认、且时间真的解析出来了的那些，
 * 解析失败的 remind_at 里存的是用户原话，拿去比大小毫无意义。
 */
export async function sweepDueReminders(db, { now = new Date() } = {}) {
  const ts = now.toISOString();
  const rows = await db.all(
    `UPDATE reminders SET fired_at = ?
      WHERE status = ? AND fired_at IS NULL AND remind_at_resolved = 1 AND remind_at <= ?
      RETURNING id`,
    [ts, ActionStatus.CONFIRMED, ts]
  );
  return rows.map((row) => row.id);
}

/** 已经响了、但用户还没点"知道了"的提醒 */
export async function listDueReminders(db, userId) {
  return db.all(
    `SELECT id, title, remind_at, note, fired_at FROM reminders
      WHERE user_id = ? AND status = ? AND fired_at IS NOT NULL AND acked_at IS NULL
      ORDER BY remind_at ASC LIMIT 20`,
    [userId, ActionStatus.CONFIRMED]
  );
}

export async function ackReminder(db, { userId, reminderId }) {
  const result = await db.run(
    `UPDATE reminders SET acked_at = ? WHERE id = ? AND user_id = ? AND acked_at IS NULL`,
    [nowIso(), reminderId, userId]
  );
  if (Number(result.changes) === 0) throw new NotFoundError("找不到这条待响应的提醒");
  return { id: reminderId, status: "acked" };
}

export async function ackAllReminders(db, { userId }) {
  const rows = await db.all(
    `UPDATE reminders SET acked_at = ?
      WHERE user_id = ? AND status = ? AND fired_at IS NOT NULL AND acked_at IS NULL
      RETURNING id`,
    [nowIso(), userId, ActionStatus.CONFIRMED]
  );
  return rows.map((row) => row.id);
}
