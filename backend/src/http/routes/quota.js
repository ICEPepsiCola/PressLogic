import { Router } from "express";
import { asyncRoute } from "../middleware/error-handler.js";
import { getQuota, listLedger } from "../../domain/quota.js";
import { subscribeQuota } from "../../domain/quota-bus.js";

export function quotaRoutes(db) {
  const router = Router();

  router.get(
    "/quota/ledger",
    asyncRoute(async (req, res) => {
      res.json({
        quota: await getQuota(db, req.user),
        ledger: await listLedger(db, req.user.id),
      });
    })
  );

  /**
   * 额度只从服务器推到浏览器，用 SSE 就够。
   * 连上先发当前数字，之后每次预扣、落账、退回、切套餐再推一次。
   */
  router.get(
    "/quota/stream",
    asyncRoute(async (req, res) => {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.flushHeaders?.();

      const send = (quota) => {
        if (!res.writableEnded) res.write(`data: ${JSON.stringify({ quota })}\n\n`);
      };
      send(await getQuota(db, req.user));

      const unsubscribe = subscribeQuota(req.user.id, send);
      const keepAlive = setInterval(() => {
        if (!res.writableEnded) res.write(": keep-alive\n\n");
      }, 15_000);

      req.on("close", () => {
        clearInterval(keepAlive);
        unsubscribe();
      });
    })
  );

  return router;
}
