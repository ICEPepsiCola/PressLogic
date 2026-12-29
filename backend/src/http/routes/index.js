import { Router } from "express";
import { requireUser } from "../middleware/session.js";
import { healthRoutes } from "./health.js";
import { authRoutes } from "./auth.js";
import { sessionRoutes } from "./session.js";
import { processRoutes } from "./process.js";
import { jobRoutes } from "./jobs.js";
import { actionRoutes } from "./actions.js";
import { todoRoutes } from "./todos.js";
import { reminderRoutes } from "./reminders.js";
import { quotaRoutes } from "./quota.js";
import { deviceRoutes } from "./devices.js";
import { devicePublicRoutes } from "./device-public.js";

export function apiRoutes(db, { queue }) {
  const router = Router();

  router.use(healthRoutes());
  router.use(authRoutes(db));
  router.use(devicePublicRoutes(db, { queue }));
  router.use(requireUser(db));
  router.use(sessionRoutes(db));
  router.use(processRoutes(db, { queue }));
  router.use(jobRoutes(db, { queue }));
  router.use(actionRoutes(db));
  router.use(todoRoutes(db));
  router.use(reminderRoutes(db));
  router.use(quotaRoutes(db));
  router.use(deviceRoutes(db));

  return router;
}
