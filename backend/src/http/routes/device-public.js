import { Router } from "express";
import { llmReady } from "../../config.js";
import { NotConfiguredError, ConflictError } from "../../core/errors.js";
import { normalizeUtterance, requireString } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import { getQuota, reserveQuota } from "../../domain/quota.js";
import { JobStatus } from "../../domain/jobs.js";
import { announceDevice, authenticateDevice, deviceSession } from "../../domain/devices.js";

/**
 * 设备自己调的接口。没有登录 cookie，靠序列号 + 配对码 / 绑定后下发的 token。
 * 必须挂在 requireUser 之前。
 */
export function devicePublicRoutes(db, { queue }) {
  const router = Router();

  router.post(
    "/device/announce",
    asyncRoute(async (req, res) => {
      const serial = requireString(req.body?.serial, "serial", { max: 64 });
      const firmwareVersion = req.body?.firmwareVersion
        ? requireString(req.body.firmwareVersion, "firmwareVersion", { max: 32 })
        : "0.1.0";
      res.json(await announceDevice(db, { serial, firmwareVersion }));
    })
  );

  router.post(
    "/device/session",
    asyncRoute(async (req, res) => {
      const serial = requireString(req.body?.serial, "serial", { max: 64 });
      const pairingCode = requireString(req.body?.pairingCode, "pairingCode", { max: 16 });
      res.json(await deviceSession(db, { serial, pairingCode }));
    })
  );

  router.post(
    "/device/process",
    asyncRoute(async (req, res) => {
      const serial = requireString(req.body?.serial, "serial", { max: 64 });
      const token = requireString(req.body?.token, "token", { max: 80 });
      const text = requireString(normalizeUtterance(req.body?.text), "text", { max: 5000 });
      const idempotencyKey = requireString(req.body?.idempotencyKey, "idempotencyKey", { max: 200 });
      const { user } = await authenticateDevice(db, { serial, token });

      if (!llmReady()) {
        throw new NotConfiguredError("未配置模型 API Key。请复制 .env.example 为 .env 并填写后重启。");
      }

      const reserved = await reserveQuota(db, { user, idempotencyKey, inputText: text });
      if (reserved.replay) return res.json(await replayResponse(db, user, reserved.job));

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

async function replayResponse(db, user, job) {
  const base = { replay: true, charged: false, jobId: job.id, status: job.status };

  if (job.status === JobStatus.COMPLETED) {
    return { ...base, result: JSON.parse(job.result_json), quota: await getQuota(db, user) };
  }
  if (job.status === JobStatus.FAILED) {
    throw new ConflictError("这条处理上次失败了，可以直接重试它", {
      jobId: job.id,
      retryable: true,
      quota: await getQuota(db, user),
    });
  }
  return { ...base, quota: await getQuota(db, user) };
}
