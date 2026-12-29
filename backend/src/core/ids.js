import crypto from "node:crypto";

export function id(prefix = "") {
  const value = crypto.randomUUID();
  return prefix ? `${prefix}_${value}` : value;
}

export function nowIso() {
  return new Date().toISOString();
}

/**
 * 内容指纹。用于由音频/文本内容派生幂等键，
 * 让"同一条录音重传"天然命中同一个 key，而不是依赖客户端自觉。
 */
export function fingerprint(...parts) {
  const hash = crypto.createHash("sha256");
  for (const part of parts) hash.update(String(part ?? ""), "utf8");
  return hash.digest("hex").slice(0, 32);
}
