import { ValidationError } from "./errors.js";

/**
 * 极小的校验工具。不引 zod 之类的依赖，但保证两件事：
 * 1. 所有外部输入（HTTP body、模型给的工具参数）都在边界上被检查一次；
 * 2. 报错能指出是哪个字段的问题，而不是一句笼统的"参数错误"。
 */

export function requireString(value, field, { max = 2000, min = 1 } = {}) {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new ValidationError(`${field} 必须是文本`, { field });
  }
  const text = String(value).trim();
  if (text.length < min) throw new ValidationError(`${field} 不能为空`, { field });
  if (text.length > max) throw new ValidationError(`${field} 超过 ${max} 字上限`, { field, max });
  return text;
}

export function optionalString(value, field, { max = 2000 } = {}) {
  if (value === undefined || value === null || value === "") return null;
  return requireString(value, field, { max });
}

export function requireOneOf(value, field, allowed) {
  if (!allowed.includes(value)) {
    throw new ValidationError(`${field} 只能是 ${allowed.join(" / ")}`, { field, allowed });
  }
  return value;
}

/** 工具参数做截断而不是报错：模型偶尔话多，没必要因此让整次处理失败。 */
export function clamp(value, max, fallback = "") {
  const text = value === undefined || value === null ? fallback : String(value).trim();
  return text.length > max ? text.slice(0, max) : text;
}

const QUOTE_PAIRS = [
  ["「", "」"],
  ["『", "』"],
  ["“", "”"],
  ['"', '"'],
  ["'", "'"],
  ["‘", "’"],
];

/**
 * 页面示例会把句子写成「……」。用户复制或语音带上半边引号时，
 * 模型会把同一句「要去做的事」判成提醒。只处理包住整句、或落单的引号。
 */
export function normalizeUtterance(value) {
  let text = String(value || "").trim();
  let changed = true;
  while (changed && text) {
    changed = false;
    for (const [open, close] of QUOTE_PAIRS) {
      if (text.startsWith(open) && text.endsWith(close) && text.length >= open.length + close.length) {
        text = text.slice(open.length, text.length - close.length).trim();
        changed = true;
        break;
      }
    }
    if (changed) continue;
    for (const [open, close] of QUOTE_PAIRS) {
      const opens = text.split(open).length - 1;
      const closes = open === close ? opens : text.split(close).length - 1;
      if (open === close) {
        if (closes === 1 && (text.startsWith(open) || text.endsWith(close))) {
          text = (text.startsWith(open) ? text.slice(open.length) : text.slice(0, -close.length)).trim();
          changed = true;
          break;
        }
        continue;
      }
      if (text.endsWith(close) && opens === 0) {
        text = text.slice(0, -close.length).trim();
        changed = true;
        break;
      }
      if (text.startsWith(open) && closes === 0) {
        text = text.slice(open.length).trim();
        changed = true;
        break;
      }
    }
  }
  return text;
}
