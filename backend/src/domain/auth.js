import { id, nowIso } from "../core/ids.js";
import { ValidationError } from "../core/errors.js";

/** 演示环境不发短信、不发邮件，验证码固定为这一串。 */
export const DEMO_CODE = "123456";

export function parseAccount(raw) {
  const value = String(raw || "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { kind: "email", value: value.toLowerCase() };
  }
  const phone = value.replace(/[\s-]/g, "");
  if (/^1\d{10}$/.test(phone)) return { kind: "phone", value: phone };
  throw new ValidationError("请输入邮箱或 11 位手机号", { field: "account" });
}

export async function loginWithCode(db, { account, code }) {
  if (String(code || "").trim() !== DEMO_CODE) {
    throw new ValidationError("验证码不正确", { field: "code" });
  }
  const parsed = parseAccount(account);
  const column = parsed.kind;
  const existing = await db.get(`SELECT * FROM users WHERE ${column} = ?`, [parsed.value]);
  if (existing) return existing;

  const userId = id("user");
  await db.run(`INSERT INTO users (id, plan, ${column}, created_at) VALUES (?, 'free', ?, ?)`, [
    userId,
    parsed.value,
    nowIso(),
  ]);
  return db.get(`SELECT * FROM users WHERE id = ?`, [userId]);
}

export async function findUser(db, userId) {
  if (!userId) return null;
  return db.get(`SELECT * FROM users WHERE id = ?`, [userId]);
}
