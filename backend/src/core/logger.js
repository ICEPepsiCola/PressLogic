/**
 * 结构化日志。单进程 MVP 不引第三方日志库，但输出保持 JSON，
 * 这样以后接任何采集端都不用改调用处。
 */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const threshold = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;

function emit(level, message, fields) {
  if (LEVELS[level] < threshold) return;
  const line = { ts: new Date().toISOString(), level, message, ...fields };
  const text = JSON.stringify(line, replacer);
  if (level === "error" || level === "warn") process.stderr.write(`${text}\n`);
  else process.stdout.write(`${text}\n`);
}

function replacer(_key, value) {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, code: value.code, stack: value.stack };
  }
  return value;
}

export const logger = {
  debug: (message, fields) => emit("debug", message, fields),
  info: (message, fields) => emit("info", message, fields),
  warn: (message, fields) => emit("warn", message, fields),
  error: (message, fields) => emit("error", message, fields),
  /** 绑定固定字段（如 requestId / userId），避免每次手动传 */
  child(bound) {
    return {
      debug: (message, fields) => emit("debug", message, { ...bound, ...fields }),
      info: (message, fields) => emit("info", message, { ...bound, ...fields }),
      warn: (message, fields) => emit("warn", message, { ...bound, ...fields }),
      error: (message, fields) => emit("error", message, { ...bound, ...fields }),
      child: (more) => logger.child({ ...bound, ...more }),
    };
  },
};
