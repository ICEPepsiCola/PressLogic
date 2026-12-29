import { Router } from "express";
import { config, llmReady } from "../../config.js";
import { activeModelName } from "../../infra/llm/index.js";

export function healthRoutes() {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({
      ok: true,
      llmProvider: config.llmProvider,
      llmReady: llmReady(),
      model: activeModelName(),
    });
  });

  return router;
}
