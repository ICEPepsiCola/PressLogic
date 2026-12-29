import express from "express";
import { logger } from "./core/logger.js";
import { ensureSearchIndex } from "./domain/search.js";
import { JobQueue } from "./domain/queue.js";
import { requestContext } from "./http/middleware/request-context.js";
import { errorHandler } from "./http/middleware/error-handler.js";
import { sessionMiddleware } from "./http/middleware/session.js";
import { apiRoutes } from "./http/routes/index.js";

/**
 * API 进程只提供接口。页面由单独的 web 服务托管，
 * 浏览器看到的仍是同一个源，cookie 才能跟着 /api 走。
 */
export async function createApp(db, { queue = new JobQueue(db) } = {}) {
  const backfilled = await ensureSearchIndex(db);
  if (backfilled) logger.info("search index backfilled", { documents: backfilled });

  const app = express();
  app.set("trust proxy", 1);

  app.use(requestContext);
  app.use(express.json({ limit: "1mb" }));
  app.use(sessionMiddleware());
  app.use("/api", apiRoutes(db, { queue }));
  app.use(errorHandler);

  return { app, queue };
}
