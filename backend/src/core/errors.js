/**
 * 统一错误体系。
 *
 * 约定：业务代码只抛 AppError 的子类，HTTP 层据此决定状态码和响应体，
 * 不在 route 里手写 res.status(...)。非 AppError 一律视为未预期错误，
 * 对外返回 500 且不暴露内部信息。
 */

export const ErrorCode = {
  VALIDATION_FAILED: "VALIDATION_FAILED",
  NOT_FOUND: "NOT_FOUND",
  UNAUTHORIZED: "UNAUTHORIZED",
  CONFLICT: "CONFLICT",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  UPSTREAM_FAILED: "UPSTREAM_FAILED",
  NOT_CONFIGURED: "NOT_CONFIGURED",
  INTERNAL: "INTERNAL",
};

export class AppError extends Error {
  constructor(message, { code = ErrorCode.INTERNAL, status = 500, details = null, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.details = details;
    /** 是否可以安全地把 message 透给用户 */
    this.expose = status < 500;
  }

  toJSON() {
    return { error: this.message, code: this.code, details: this.details || undefined };
  }
}

export class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, { code: ErrorCode.VALIDATION_FAILED, status: 400, details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "请先登录") {
    super(message, { code: ErrorCode.UNAUTHORIZED, status: 401 });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "资源不存在") {
    super(message, { code: ErrorCode.NOT_FOUND, status: 404 });
  }
}

export class ConflictError extends AppError {
  constructor(message, details = null) {
    super(message, { code: ErrorCode.CONFLICT, status: 409, details });
  }
}

export class QuotaExceededError extends AppError {
  constructor(message = "今日免费额度已用完", details = null) {
    super(message, { code: ErrorCode.QUOTA_EXCEEDED, status: 429, details });
  }
}

/** 第三方接口（模型、未来的 ASR）失败。对用户可见，因为需要提示可重试。 */
export class UpstreamError extends AppError {
  constructor(message, { provider, retryable = true, cause } = {}) {
    super(message, {
      code: ErrorCode.UPSTREAM_FAILED,
      status: 502,
      details: { provider, retryable },
      cause,
    });
    this.expose = true;
    this.retryable = retryable;
  }
}

export class NotConfiguredError extends AppError {
  constructor(message) {
    super(message, { code: ErrorCode.NOT_CONFIGURED, status: 503 });
  }
}

export function isAppError(error) {
  return error instanceof AppError;
}
