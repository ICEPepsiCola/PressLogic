export async function readJson(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 300) };
  }
}

export function parseArgs(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function safeJson(value) {
  if (typeof value === "object" && value) return value;
  try {
    return JSON.parse(value);
  } catch {
    return { text: String(value || "") };
  }
}
