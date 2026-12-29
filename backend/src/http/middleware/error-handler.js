import { AppError, ErrorCode } from "../../core/errors.js";

/**
 * 唯一的错误出口。
 *
 * route 里只管抛错，状态码和响应体在这里统一决定：
 * - AppError：按自带的 status/code 返回，message 可以给用户看；
 * - 其他错误：一律 500，只回一句通用提示，细节进日志，不往外漏。
 *
 * 响应里始终带 requestId，用户报障时能直接对上日志。
 */
export function errorHandler(error, req, res, _next) {
  const requestId = req.requestId;

  if (error instanceof AppError) {
    if (error.status >= 500) req.log?.error("app error", { error });
    else req.log?.warn("app error", { code: error.code, message: error.message });

    return res.status(error.status).json({
      error: error.message,
      code: error.code,
      details: error.details || undefined,
      requestId,
      ...(error.details?.quota ? { quota: error.details.quota } : {}),
    });
  }

  if (error?.type === "entity.parse.failed") {
    return res.status(400).json({
      error: "请求体不是合法 JSON",
      code: ErrorCode.VALIDATION_FAILED,
      requestId,
    });
  }

  req.log?.error("unhandled error", { error });
  return res.status(500).json({
    error: "服务器内部错误",
    code: ErrorCode.INTERNAL,
    requestId,
  });
}

/** 把 async route 的 reject 交给 errorHandler，省掉每个 route 里的 try/catch */
export function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}
