import { config } from "../../config.js";
import { UpstreamError } from "../../core/errors.js";
import { readJson, parseArgs } from "./shared.js";

/** OpenAI 兼容接口（Kimi / DeepSeek / GLM / 千问都走这条） */
export async function openaiChat(messages, { tools }) {
  let response;
  try {
    response = await fetch(`${config.openaiBaseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.openaiApiKey}`,
      },
      body: JSON.stringify({
        model: config.openaiModel,
        messages: toOpenAiMessages(messages),
        ...(tools.length
          ? {
              tools: tools.map((tool) => ({
                type: "function",
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.parameters,
                },
              })),
              tool_choice: "auto",
            }
          : {}),
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(config.llmTimeoutMs),
    });
  } catch (error) {
    throw new UpstreamError(`模型接口连接失败：${error.message}`, {
      provider: "openai",
      retryable: true,
      cause: error,
    });
  }

  const data = await readJson(response);
  if (!response.ok) {
    throw new UpstreamError(data.error?.message || data.message || `模型接口失败 (${response.status})`, {
      provider: "openai",
      // 4xx 多半是请求本身有问题，重试没意义；429 和 5xx 才值得重试
      retryable: response.status === 429 || response.status >= 500,
    });
  }

  const message = data.choices?.[0]?.message;
  if (!message) {
    throw new UpstreamError("模型没有返回 message", { provider: "openai", retryable: true });
  }

  return {
    role: "assistant",
    content: message.content || "",
    toolCalls: normalizeToolCalls(message),
  };
}

function toOpenAiMessages(messages) {
  return messages.map((msg) => {
    if (msg.role === "tool") {
      return {
        role: "tool",
        tool_call_id: msg.toolCallId,
        content: typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content),
      };
    }
    if (msg.role === "assistant") {
      const out = { role: "assistant", content: msg.content || "" };
      const toolCalls = (msg.toolCalls || []).map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.arguments || {}) },
      }));
      if (toolCalls.length) out.tool_calls = toolCalls;
      return out;
    }
    return { role: msg.role, content: msg.content };
  });
}

function normalizeToolCalls(message) {
  if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
    return message.tool_calls.map((call, index) => ({
      id: call.id || `call_${index}`,
      name: call.function?.name || call.name,
      arguments: parseArgs(call.function?.arguments ?? call.arguments),
    }));
  }
  // 老接口的 function_call 形式
  if (message.function_call?.name) {
    return [
      {
        id: "call_0",
        name: message.function_call.name,
        arguments: parseArgs(message.function_call.arguments),
      },
    ];
  }
  return [];
}
