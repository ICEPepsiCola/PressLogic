import { Router } from "express";
import { config, llmReady } from "../../config.js";
import { activeModelName } from "../../infra/llm/index.js";
import { requireOneOf } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import { getQuota } from "../../domain/quota.js";
import { publishQuota } from "../../domain/quota-bus.js";
import { listUserData } from "../../domain/inbox.js";
import { listDevicesForUser } from "../../domain/devices.js";
import { latestJobForUser } from "../../domain/jobs.js";
import { describeJob } from "../../domain/queue.js";
import { publicUser } from "./auth.js";

export function sessionRoutes(db) {
  const router = Router();

  router.get(
    "/me",
    asyncRoute(async (req, res) => {
      res.json({
        user: publicUser(req.user),
        quota: await getQuota(db, req.user),
        llm: {
          provider: config.llmProvider,
          ready: llmReady(),
          model: activeModelName(),
        },
        devices: await listDevicesForUser(db, req.user.id),
        inbox: await listUserData(db, req.user.id),
        latestJob: await latestDescribedJob(db, req.user.id),
      });
    })
  );

  router.post(
    "/plan",
    asyncRoute(async (req, res) => {
      const plan = requireOneOf(req.body?.plan, "plan", ["free", "pro"]);
      await db.run(`UPDATE users SET plan = ? WHERE id = ?`, [plan, req.user.id]);
      const user = await db.get(`SELECT * FROM users WHERE id = ?`, [req.user.id]);
      const quota = await getQuota(db, user);
      publishQuota(user.id, quota);
      res.json({ user: publicUser(user), quota });
    })
  );

  return router;
}

async function latestDescribedJob(db, userId) {
  const job = await latestJobForUser(db, userId);
  if (!job) return null;
  return describeJob(db, { jobId: job.id, userId });
}
