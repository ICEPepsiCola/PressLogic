import { id, nowIso } from "../core/ids.js";

/**
 * 一次处理 = 一个 job，job 由若干 stage 组成。
 *
 * job 入队后由 worker 推进，HTTP 请求不等待处理结果。
 * 状态机与 Part A 的设计一致：
 *   queued → transcribing → agent_processing → completed / failed
 * 每个 stage 单独记状态和重试次数，失败只需要重跑失败那一段。
 */

export const JobStatus = {
  QUEUED: "queued",
  TRANSCRIBING: "transcribing",
  AGENT_PROCESSING: "agent_processing",
  COMPLETED: "completed",
  FAILED: "failed",
};

/** stage 名 → 该 stage 运行时 job 的状态 */
export const STAGE_JOB_STATUS = {
  transcribe: JobStatus.TRANSCRIBING,
  agent: JobStatus.AGENT_PROCESSING,
};

export const TERMINAL_STATUSES = [JobStatus.COMPLETED, JobStatus.FAILED];

export const StageStatus = {
  PENDING: "pending",
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
};

export async function findJobByIdempotencyKey(db, userId, idempotencyKey) {
  return db.get(`SELECT * FROM jobs WHERE user_id = ? AND idempotency_key = ?`, [userId, idempotencyKey]);
}

export async function getJob(db, { jobId, userId }) {
  return db.get(`SELECT * FROM jobs WHERE id = ? AND user_id = ?`, [jobId, userId]);
}

export async function latestJobForUser(db, userId) {
  return db.get(`SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`, [userId]);
}

export async function enqueueJob(db, { userId, idempotencyKey, inputText }) {
  const jobId = id("job");
  const ts = nowIso();
  await db.run(
    `INSERT INTO jobs
       (id, user_id, idempotency_key, input_text, status, stage, attempts, queued_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?, ?)`,
    [jobId, userId, idempotencyKey, inputText, JobStatus.QUEUED, ts, ts, ts]
  );
  return db.get(`SELECT * FROM jobs WHERE id = ?`, [jobId]);
}

/**
 * 把一个 queued 的 job 领走。
 *
 * `FOR UPDATE SKIP LOCKED` 是 PostgreSQL 队列的标准领法：
 * 别的 worker 已经锁住的行直接跳过，同一个 job 不会被领两次。
 */
export async function claimNextJob(db) {
  return db.transaction(async (tx) => {
    const job = await tx.get(
      `SELECT * FROM jobs WHERE status = ? ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [JobStatus.QUEUED]
    );
    if (!job) return null;

    const ts = nowIso();
    const result = await tx.run(
      `UPDATE jobs SET status = ?, attempts = attempts + 1, started_at = ?, updated_at = ?
        WHERE id = ? AND status = ?`,
      [JobStatus.TRANSCRIBING, ts, ts, job.id, JobStatus.QUEUED]
    );

    if (Number(result.changes) === 0) return null;
    return tx.get(`SELECT * FROM jobs WHERE id = ?`, [job.id]);
  });
}

export async function setJobStatus(db, { jobId, status }) {
  await db.run(`UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?`, [status, nowIso(), jobId]);
}

export async function finishJob(db, { jobId, status, result, error, deadLettered = false }) {
  const ts = nowIso();
  await db.run(
    `UPDATE jobs
        SET status = ?, result_json = ?, error = ?, finished_at = ?, updated_at = ?,
            dead_lettered_at = CASE WHEN ? THEN ? ELSE dead_lettered_at END
      WHERE id = ?`,
    [status, result ? JSON.stringify(result) : null, error || null, ts, ts, deadLettered, ts, jobId]
  );
}

/** 重新入队：只允许对已失败的 job 做，并清掉失败 stage 的痕迹 */
export async function requeueJob(db, { jobId }) {
  const ts = nowIso();
  const result = await db.run(
    `UPDATE jobs
        SET status = ?, error = NULL, finished_at = NULL, dead_lettered_at = NULL,
            queued_at = ?, updated_at = ?
      WHERE id = ? AND status = ?`,
    [JobStatus.QUEUED, ts, ts, jobId, JobStatus.FAILED]
  );

  if (Number(result.changes) === 0) return null;
  await db.run(`DELETE FROM job_stages WHERE job_id = ? AND status = ?`, [jobId, StageStatus.FAILED]);
  return db.get(`SELECT * FROM jobs WHERE id = ?`, [jobId]);
}

export async function markJobStage(db, { jobId, stage }) {
  await db.run(`UPDATE jobs SET stage = ?, updated_at = ? WHERE id = ?`, [stage, nowIso(), jobId]);
}

export async function startStage(db, { jobId, name }) {
  const existing = await getStage(db, { jobId, name });
  const ts = nowIso();
  if (existing) {
    await db.run(
      `UPDATE job_stages SET status = ?, attempts = attempts + 1, started_at = ?, error = NULL
        WHERE job_id = ? AND name = ?`,
      [StageStatus.RUNNING, ts, jobId, name]
    );
  } else {
    await db.run(
      `INSERT INTO job_stages (id, job_id, name, status, attempts, started_at) VALUES (?, ?, ?, ?, 1, ?)`,
      [id("stg"), jobId, name, StageStatus.RUNNING, ts]
    );
  }
  await markJobStage(db, { jobId, stage: name });
  return getStage(db, { jobId, name });
}

export async function succeedStage(db, { jobId, name, output }) {
  await db.run(
    `UPDATE job_stages SET status = ?, output_json = ?, finished_at = ?, error = NULL
      WHERE job_id = ? AND name = ?`,
    [StageStatus.SUCCEEDED, output ? JSON.stringify(output) : null, nowIso(), jobId, name]
  );
}

export async function failStage(db, { jobId, name, error }) {
  await db.run(`UPDATE job_stages SET status = ?, error = ?, finished_at = ? WHERE job_id = ? AND name = ?`, [
    StageStatus.FAILED,
    String(error || "unknown"),
    nowIso(),
    jobId,
    name,
  ]);
}

export async function getStage(db, { jobId, name }) {
  return db.get(`SELECT * FROM job_stages WHERE job_id = ? AND name = ?`, [jobId, name]);
}

export async function listStages(db, jobId) {
  return db.all(
    `SELECT name, status, attempts, error, started_at, finished_at
       FROM job_stages WHERE job_id = ? ORDER BY started_at ASC`,
    [jobId]
  );
}

/** 已经成功过的 stage 在重试时直接复用它的输出，不重复烧第三方接口的钱 */
export async function succeededStageOutput(db, { jobId, name }) {
  const stage = await getStage(db, { jobId, name });
  if (!stage || stage.status !== StageStatus.SUCCEEDED || !stage.output_json) return null;
  try {
    return JSON.parse(stage.output_json);
  } catch {
    return null;
  }
}
