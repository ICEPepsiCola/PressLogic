import { config } from "../config.js";
import { logger as rootLogger } from "../core/logger.js";
import { runAgent } from "../agent/index.js";
import {
  JobStatus,
  STAGE_JOB_STATUS,
  failStage,
  finishJob,
  listStages,
  setJobStatus,
  startStage,
  succeedStage,
  succeededStageOutput,
} from "./jobs.js";

/**
 * 一条录音的处理链路。
 *
 * 由 worker 驱动，不在 HTTP 请求里执行。每个阶段是一个独立的可重试单元：
 * 失败只重跑失败那一段，已经成功的阶段（比如已经花钱转写过的那段）直接复用输出，
 * 不会因为后面一段失败就把前面重来一遍。
 */

const STAGES = [
  {
    name: "transcribe",
    // 转写结果可以复用：重试时没必要再烧一次第三方 ASR 的钱和时间
    reusable: true,
    /**
     * 这一版的转写发生在客户端（浏览器语音识别）或由用户直接输入，
     * 服务端拿到的已经是文本。阶段独立存在，是为了接第三方 ASR 时
     * 有明确的重试边界和失败归属，而不用回头改 job 的数据结构。
     */
    async run({ job }) {
      return { text: job.input_text, provider: "client", charCount: job.input_text.length };
    },
  },
  {
    name: "agent",
    reusable: false,
    async run({ db, job, outputs, now }) {
      return runAgent(db, {
        userId: job.user_id,
        jobId: job.id,
        inputText: outputs.transcribe.text,
        now,
      });
    },
  },
];

/**
 * 跑完一个 job 的所有阶段。
 *
 * @returns {{ ok: true, result: object } | { ok: false, error: Error, deadLettered: boolean }}
 *   刻意不抛错：worker 需要根据结果决定退额度、进死信还是标记完成。
 */
export async function processJob(db, { job, now = new Date(), logger = rootLogger, onProgress }) {
  const outputs = {};

  for (const stage of STAGES) {
    const cached = stage.reusable ? await succeededStageOutput(db, { jobId: job.id, name: stage.name }) : null;
    if (cached) {
      outputs[stage.name] = cached;
      logger.info("stage reused", { jobId: job.id, stage: stage.name });
      continue;
    }

    await setJobStatus(db, { jobId: job.id, status: STAGE_JOB_STATUS[stage.name] });
    onProgress?.({ status: STAGE_JOB_STATUS[stage.name], stage: stage.name });

    const outcome = await runStage(db, { job, stage, outputs, now, logger });
    if (!outcome.ok) {
      await failStage(db, { jobId: job.id, name: stage.name, error: outcome.error?.message });
      await finishJob(db, {
        jobId: job.id,
        status: JobStatus.FAILED,
        error: outcome.error?.message,
        deadLettered: true,
      });
      return { ok: false, error: outcome.error, deadLettered: true, stage: stage.name };
    }
    outputs[stage.name] = outcome.output;
  }

  const result = { ...outputs.agent, stages: await listStages(db, job.id) };
  await finishJob(db, { jobId: job.id, status: JobStatus.COMPLETED, result });
  return { ok: true, result };
}

async function runStage(db, { job, stage, outputs, now, logger }) {
  const maxAttempts = 1 + config.stageMaxRetries;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    await startStage(db, { jobId: job.id, name: stage.name });
    try {
      const output = await stage.run({ db, job, outputs, now });
      // trace 很大，落库只留摘要，完整结果放在 job.result_json 里
      await succeedStage(db, { jobId: job.id, name: stage.name, output: stage.reusable ? output : summarize(output) });
      return { ok: true, output };
    } catch (error) {
      lastError = error;
      // 参数类错误重试多少次都一样，只重试明确可重试的（超时、限流、5xx）
      const willRetry = error.retryable !== false && attempt < maxAttempts;
      logger.warn("stage failed", { jobId: job.id, stage: stage.name, attempt, willRetry, error });
      if (!willRetry) break;
      await sleep(config.stageRetryBaseMs * 2 ** (attempt - 1));
    }
  }

  return { ok: false, error: lastError };
}

/** 只保留能判断"这一段干了什么"的字段，避免把整个 trace 写进 job_stages */
function summarize(output) {
  if (!output || typeof output !== "object") return null;
  if (Array.isArray(output.trace)) {
    return {
      steps: output.trace.length,
      tools: output.trace.map((item) => item.tool),
      replyLength: String(output.reply || "").length,
    };
  }
  return output;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
