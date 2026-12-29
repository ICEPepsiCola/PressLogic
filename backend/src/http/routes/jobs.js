import { Router } from "express";
import { NotFoundError, ConflictError } from "../../core/errors.js";
import { asyncRoute } from "../middleware/error-handler.js";
import { getQuota, rereserveQuota } from "../../domain/quota.js";
import { JobStatus, TERMINAL_STATUSES, getJob, requeueJob } from "../../domain/jobs.js";
import { describeJob } from "../../domain/queue.js";
import { listUserData } from "../../domain/inbox.js";

export function jobRoutes(db, { queue }) {
  const router = Router();

  router.get(
    "/jobs/:id",
    asyncRoute(async (req, res) => {
      const job = await describeJob(db, { jobId: req.params.id, userId: req.user.id });
      if (!job) throw new NotFoundError("找不到这次处理");
      res.json({
        job,
        quota: await getQuota(db, req.user),
        inbox: job.status === JobStatus.COMPLETED ? await listUserData(db, req.user.id) : undefined,
      });
    })
  );

  router.get(
    "/jobs/:id/stream",
    asyncRoute(async (req, res) => {
      const jobId = req.params.id;
      const job = await getJob(db, { jobId, userId: req.user.id });
      if (!job) throw new NotFoundError("找不到这次处理");

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
      send({ jobId, status: job.status, stage: job.stage, at: new Date().toISOString() });

      if (TERMINAL_STATUSES.includes(job.status)) {
        send(await finalPayload(db, req, jobId));
        return res.end();
      }

      const channel = `job:${jobId}`;
      const onUpdate = (payload) => {
        send(payload);
        if (TERMINAL_STATUSES.includes(payload.status)) {
          finalPayload(db, req, jobId)
            .then((body) => {
              send(body);
              cleanup();
              res.end();
            })
            .catch(() => {
              cleanup();
              res.end();
            });
        }
      };
      const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);

      function cleanup() {
        clearInterval(keepAlive);
        queue.off(channel, onUpdate);
      }

      queue.on(channel, onUpdate);
      req.on("close", cleanup);
    })
  );

  router.post(
    "/jobs/:id/retry",
    asyncRoute(async (req, res) => {
      const job = await getJob(db, { jobId: req.params.id, userId: req.user.id });
      if (!job) throw new NotFoundError("找不到这次处理");
      if (job.status !== JobStatus.FAILED) {
        throw new ConflictError(`当前状态是「${job.status}」，只有失败的处理才需要重试`);
      }

      const { quota } = await rereserveQuota(db, {
        user: req.user,
        idempotencyKey: job.idempotency_key,
      });
      const requeued = await requeueJob(db, { jobId: job.id });
      if (!requeued) throw new ConflictError("这次处理的状态刚刚变了，请刷新后再试");

      queue.notify();
      res.status(202).json({ jobId: job.id, status: JobStatus.QUEUED, quota });
    })
  );

  return router;
}

async function finalPayload(db, req, jobId) {
  return {
    jobId,
    final: true,
    job: await describeJob(db, { jobId, userId: req.user.id }),
    quota: await getQuota(db, req.user),
    inbox: await listUserData(db, req.user.id),
  };
}
