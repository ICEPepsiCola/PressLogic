import type { ApiErrorDetails, Quota } from "./types";

export class ApiRequestError extends Error {
  quota?: Quota;
  details?: ApiErrorDetails;

  constructor(message: string, quota?: Quota, details?: ApiErrorDetails) {
    super(message);
    this.name = "ApiRequestError";
    this.quota = quota;
    this.details = details;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "请求失败";
}

type ApiOptions = {
  method?: string;
  body?: unknown;
};

export async function api<T>(url: string, options: ApiOptions = {}): Promise<T> {
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: "include",
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    quota?: Quota;
    details?: ApiErrorDetails;
  };
  if (!response.ok) {
    throw new ApiRequestError(data.error || `请求失败 (${response.status})`, data.quota, data.details);
  }
  return data as T;
}
