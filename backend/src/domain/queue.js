import { EventEmitter } from "node:events";
import { config } from "../config.js";
import { logger as rootLogger } from "../core/logger.js";
import { claimNextJob, getJob, JobStatus, listStages } from "./jobs.js";
import { processJob } from "./pipeline.js";
import { chargeQuota, refundQuota } from "./quota.js";
import { sweepDueReminders } from "./reminders.js";

/**
 * 作业队列。
 *
 * 这一版的 worker 和 API 在同一个进程里，队列就是 jobs 表本身——
 * 50 位种子用户、单机部署，引 Redis/RabbitMQ 的运维成本高于收益。
 * 但"入队-领取-推进-终态"这套语义是真的：
 * - 领取走带写锁的条件更新，同一个 job 不会被领两次；
 * - 扣次在入队时预扣，成功才落账，失败退回，重试不重复扣；
 * - 重试耗尽进死信，由用户显式重试或人工介入，不静默丢。
 * 要换成独立 worker 进程，只需要把 start() 搬到另一个入口里跑。
 */
export class JobQueue extends EventEmitter {
  constructor(db, { logger = rootLogger } = {}) {
    super();
    this.db = db;
    this.logger = logger;
    this.running = false;
    this.inFlight = 0;
    this.timer = null;
  }

  start() {
    if (this.running) return this;
    this.running = true;
    this.timer = setInterval(() => this.drain(), config.queuePollIntervalMs);
    // setInterval 会拖住进程退出，队列空闲时不该阻止 Ctrl+C
    this.timer.unref?.();
    // 到点提醒复用同一个进程的定时器：一次条件更新，频率低，代价可以忽略
    this.reminderTimer = setInterval(() => this.sweepReminders(), config.reminderSweepMs);
    this.reminderTimer.unref?.();
    this.logger.info("job queue started", {
      concurrency: config.queueConcurrency,
      pollIntervalMs: config.queuePollIntervalMs,
    });
    return this;
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.reminderTimer) clearInterval(this.reminderTimer);
    this.reminderTimer = null;
  }

  /** 扫一遍到点的提醒。扫描失败不能把队列带崩，所以错误只记日志。 */
  async sweepReminders() {
    try {
      const fired = await sweepDueReminders(this.db);
      if (fired.length) this.logger.info("reminders fired", { count: fired.length, ids: fired });
    } catch (error) {
      this.logger.error("reminder sweep failed", { error });
    }
  }

  /** 入队后立刻拉一把，不用等到下一个轮询周期 */
  notify() {
    if (this.running) queueMicrotask(() => this.drain());
  }

  async drain() {
    while (this.running && this.inFlight < config.queueConcurrency) {
      const job = await claimNextJob(this.db);
      if (!job) return;
      this.inFlight += 1;
      this.runJob(job).finally(() => {
        this.inFlight -= 1;
      });
    }
  }

  async runJob(job) {
    const log = this.logger.child({ jobId: job.id, userId: job.user_id });

    // 每个阶段的状态由 processJob 通过 onProgress 推上来，这里不重复发
    const outcome = await processJob(this.db, {
      job,
      logger: log,
      onProgress: (progress) => this.publish(job.id, progress),
    });

    if (outcome.ok) {
      await chargeQuota(this.db, { userId: job.user_id, idempotencyKey: job.idempotency_key });
      log.info("job completed", { tools: outcome.result.trace?.map((item) => item.tool) });
      this.publish(job.id, { status: JobStatus.COMPLETED });
    } else {
      // 第三方抖一下不该让用户买单
      await refundQuota(this.db, { userId: job.user_id, idempotencyKey: job.idempotency_key });
      log.error("job failed", { stage: outcome.stage, error: outcome.error });
      this.publish(job.id, {
        status: JobStatus.FAILED,
        stage: outcome.stage,
        error: outcome.error?.message,
      });
    }
  }

  publish(jobId, payload) {
    this.emit(`job:${jobId}`, { jobId, at: new Date().toISOString(), ...payload });
  }

  /** 测试和脚本用：同步地把队列跑空，不依赖轮询时序 */
  async runUntilIdle(maxJobs = 100) {
    let processed = 0;
    for (; processed < maxJobs; processed += 1) {
      const job = await claimNextJob(this.db);
      if (!job) break;
      await this.runJob(job);
    }
    return processed;
  }
}

/** 把 job 组装成对外可见的形状（含阶段进度和最终结果） */
export async function describeJob(db, { jobId, userId }) {
  const job = await getJob(db, { jobId, userId });
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    attempts: job.attempts,
    deadLettered: Boolean(job.dead_lettered_at),
    error: job.error,
    queuedAt: job.queued_at,
    finishedAt: job.finished_at,
    stages: await listStages(db, job.id),
    result: job.result_json ? JSON.parse(job.result_json) : null,
  };
}
