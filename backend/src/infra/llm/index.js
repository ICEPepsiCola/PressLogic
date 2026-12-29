import { config, llmReady } from "../../config.js";
import { NotConfiguredError } from "../../core/errors.js";
import { openaiChat } from "./openai.js";
import { geminiChat } from "./gemini.js";

/**
 * 模型调用的唯一入口。
 *
 * Agent 只认 { content, toolCalls } 这一种返回形状，各家接口的差异
 * 全部收敛在 provider 文件里，换模型不需要动 Agent。
 */
const providers = {
  openai: openaiChat,
  gemini: geminiChat,
};

export async function chatWithTools(messages, { tools }) {
  if (!llmReady()) {
    throw new NotConfiguredError(
      "未配置模型 API Key。请复制 .env.example 为 .env 并填写后重启。"
    );
  }
  const provider = providers[config.llmProvider];
  if (!provider) {
    throw new NotConfiguredError(`不支持的 LLM_PROVIDER: ${config.llmProvider}`);
  }
  return provider(messages, { tools });
}

export function activeModelName() {
  if (config.llmProvider === "gemini") return config.geminiModel;
  return config.openaiModel;
}
