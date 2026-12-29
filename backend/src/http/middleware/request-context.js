import { id } from "../../core/ids.js";
import { logger } from "../../core/logger.js";

/**
 * 给每个请求一个 requestId，并绑定到日志上。
 * 出问题时用户截图里的 requestId 能直接定位到这一条请求的全部日志。
 */
export function requestContext(req, res, next) {
  const requestId = req.headers["x-request-id"] || id("req");
  req.requestId = requestId;
  req.log = logger.child({ requestId });
  res.setHeader("X-Request-Id", requestId);

  const startedAt = Date.now();
  res.on("finish", () => {
    const fields = {
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
      userId: req.user?.id,
    };
    if (res.statusCode >= 500) req.log.error("request failed", fields);
    else req.log.info("request", fields);
  });

  next();
}
