import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(root, "..");

function loadEnvFile() {
  const envPath = [path.join(repoRoot, ".env"), path.join(root, ".env")].find((candidate) =>
    fs.existsSync(candidate)
  );
  if (!envPath) return;
  const text = fs.readFileSync(envPath, "utf8");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const idx = line.indexOf("=");
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile();

export const config = {
  root,
  get port() {
    return Number(process.env.PORT || 3780);
  },
  get databaseUrl() {
    return process.env.DATABASE_URL || "postgres://nota:nota@127.0.0.1:5432/nota";
  },
  get sessionSecret() {
    return process.env.SESSION_SECRET || "nota-dev-session";
  },
  get quotaTimeZone() {
    return process.env.TZ_QUOTA || "Asia/Shanghai";
  },
  get freeDailyLimit() {
    return Number(process.env.FREE_DAILY_LIMIT || 10);
  },
  get llmProvider() {
    return (process.env.LLM_PROVIDER || "openai").toLowerCase();
  },
  get llmTimeoutMs() {
    return Number(process.env.LLM_TIMEOUT_MS || 30_000);
  },
  /** Agent 循环上限，防止模型反复调工具把一次处理拖死 */
  get agentMaxSteps() {
    return Number(process.env.AGENT_MAX_STEPS || 12);
  },
  /** 阶段失败后的重试次数（不含首次） */
  get stageMaxRetries() {
    return Number(process.env.STAGE_MAX_RETRIES || 2);
  },
  /** 阶段重试的退避基数，实际等待为 base * 2^(attempt-1) */
  get stageRetryBaseMs() {
    return Number(process.env.STAGE_RETRY_BASE_MS || 200);
  },
  get queueConcurrency() {
    return Number(process.env.QUEUE_CONCURRENCY || 2);
  },
  get queuePollIntervalMs() {
    return Number(process.env.QUEUE_POLL_INTERVAL_MS || 200);
  },
  /** 扫描到点提醒的间隔。提醒不是秒级业务，没必要扫太勤 */
  get reminderSweepMs() {
    return Number(process.env.REMINDER_SWEEP_MS || 10_000);
  },
  get openaiApiKey() {
    return process.env.OPENAI_API_KEY || "";
  },
  get openaiBaseUrl() {
    return (process.env.OPENAI_BASE_URL || "https://api.moonshot.cn/v1").replace(/\/$/, "");
  },
  get openaiModel() {
    return process.env.OPENAI_MODEL || "moonshot-v1-8k";
  },
  get geminiApiKey() {
    return process.env.GEMINI_API_KEY || "";
  },
  get geminiModel() {
    return process.env.GEMINI_MODEL || "gemini-2.0-flash";
  },
};

export function llmReady() {
  if (config.llmProvider === "gemini") return Boolean(config.geminiApiKey);
  return Boolean(config.openaiApiKey);
}
