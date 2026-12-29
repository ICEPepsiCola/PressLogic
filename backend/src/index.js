import { config, llmReady } from "./config.js";
import { logger } from "./core/logger.js";
import { getDb } from "./infra/db.js";
import { createApp } from "./app.js";

const db = await getDb();
const { app, queue } = await createApp(db);

queue.start();

const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`Nota running at http://127.0.0.1:${config.port}`);
  logger.info("server started", {
    port: config.port,
    llmProvider: config.llmProvider,
    llmReady: llmReady(),
  });
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    logger.info("shutting down", { signal });
    queue.stop();
    server.close(() => {
      db.close().finally(() => process.exit(0));
    });
  });
}
