import { config } from "../../config.js";
import { UpstreamError } from "../../core/errors.js";
import { readJson, safeJson } from "./shared.js";

export async function geminiChat(messages, { tools }) {
  const { system, contents } = toGeminiContents(messages);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent?key=${config.geminiApiKey}`;

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents,
        ...(tools.length
          ? {
              tools: [
                {
                  functionDeclarations: tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.parameters,
                  })),
                },
              ],
            }
          : {}),
      }),
      signal: AbortSignal.timeout(config.llmTimeoutMs),
    });
  } catch (error) {
    throw new UpstreamError(`Gemini 接口连接失败：${error.message}`, {
      provider: "gemini",
      retryable: true,
      cause: error,
    });
  }

  const data = await readJson(response);
  if (!response.ok) {
    throw new UpstreamError(data.error?.message || `Gemini 接口失败 (${response.status})`, {
      provider: "gemini",
      retryable: response.status === 429 || response.status >= 500,
    });
  }

  const parts = data.candidates?.[0]?.content?.parts || [];
  const toolCalls = [];
  let content = "";
  for (const part of parts) {
    if (part.text) content += part.text;
    if (part.functionCall) {
      toolCalls.push({
        id: part.functionCall.id || `call_${toolCalls.length}`,
        name: part.functionCall.name,
        arguments: part.functionCall.args || {},
      });
    }
  }
  return { role: "assistant", content, toolCalls };
}

function toGeminiContents(messages) {
  const contents = [];
  let system = "";
  for (const msg of messages) {
    if (msg.role === "system") {
      system += `${msg.content}\n`;
    } else if (msg.role === "user") {
      contents.push({ role: "user", parts: [{ text: msg.content }] });
    } else if (msg.role === "assistant") {
      const parts = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const call of msg.toolCalls || []) {
        parts.push({ functionCall: { name: call.name, args: call.arguments || {}, id: call.id } });
      }
      contents.push({ role: "model", parts: parts.length ? parts : [{ text: "" }] });
    } else if (msg.role === "tool") {
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: msg.name,
              id: msg.toolCallId,
              response: safeJson(msg.content),
            },
          },
        ],
      });
    }
  }
  return { system, contents };
}
