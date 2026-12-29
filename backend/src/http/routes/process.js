import { Router } from "express";
import { llmReady } from "../../config.js";
import { NotConfiguredError, ConflictError } from "../../core/errors.js";
import { normalizeUtterance, requireString } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import { getQuota, reserveQuota } from "../../domain/quota.js";
import { JobStatus } from "../../domain/jobs.js";

export function processRoutes(db, { queue }) {
  const router = Router();

  router.post(
    "/process",
    asyncRoute(async (req, res) => {
      const text = requireString(normalizeUtterance(req.body?.text), "text", { max: 5000 });
      const idempotencyKey = requireString(req.body?.idempotencyKey, "idempotencyKey", { max: 200 });

      if (!llmReady()) {
        throw new NotConfiguredError("未配置模型 API Key。请复制 .env.example 为 .env 并填写后重启。");
      }

      const reserved = await reserveQuota(db, { user: req.user, idempotencyKey, inputText: text });
      if (reserved.replay) return res.json(await replayResponse(db, req, reserved.job));

      queue.notify();
      return res.status(202).json({
        replay: false,
        charged: false,
        jobId: reserved.job.id,
        status: JobStatus.QUEUED,
        quota: reserved.quota,
      });
    })
  );

  return router;
}

async function replayResponse(db, req, job) {
  const base = { replay: true, charged: false, jobId: job.id, status: job.status };

  if (job.status === JobStatus.COMPLETED) {
    return { ...base, result: JSON.parse(job.result_json), quota: await getQuota(db, req.user) };
  }
  if (job.status === JobStatus.FAILED) {
    throw new ConflictError("这条处理上次失败了，可以直接重试它", {
      jobId: job.id,
      retryable: true,
      quota: await getQuota(db, req.user),
    });
  }
  return { ...base, quota: await getQuota(db, req.user) };
}
