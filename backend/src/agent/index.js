import { config } from "../config.js";
import { logger } from "../core/logger.js";
import { chatWithTools } from "../infra/llm/index.js";
import { activeBindingForUser } from "../domain/devices.js";
import { listJobArtifacts, listUserData } from "../domain/inbox.js";
import { executeTool, toolDefinitions } from "./tools/index.js";
import { normalizeUtterance } from "../core/validate.js";
import { looksLikeScheduleQuestion } from "../core/datetime.js";
import { buildSystemPrompt } from "./prompt.js";

/**
 * Agent 循环：模型决定调哪个工具，后端负责执行、校验和落库。
 *
 * 两个刻意的约束：
 * - 步数上限：防止模型来回调工具把一次处理拖死（也防止把额度烧光）。
 * - save_note 兜底：这是用户唯一一定期待的产物，模型漏调时由后端补一条，
 *   并在 trace 里标记 fallback=true，不假装是模型做的。
 */
export async function runAgent(db, { userId, jobId, inputText, now = new Date() }) {
  const binding = await activeBindingForUser(db, userId);
  const utterance = normalizeUtterance(inputText) || inputText;
  const ctx = {
    userId,
    jobId,
    inputText: utterance,
    now,
    timeZone: config.quotaTimeZone,
    deviceBindingId: binding?.id || null,
    source: binding ? "device" : "app",
  };

  const messages = [
    { role: "system", content: buildSystemPrompt({ now, timeZone: ctx.timeZone }) },
    { role: "user", content: utterance },
  ];

  const trace = [];
  let reply = "";
  let steps = 0;

  for (steps = 0; steps < config.agentMaxSteps; steps += 1) {
    const assistant = await chatWithTools(messages, { tools: toolDefinitions });
    const toolCalls = assistant.toolCalls.length
      ? assistant.toolCalls
      : recoverTextToolCalls(assistant.content);
    messages.push({
      role: "assistant",
      content: assistant.content || "",
      toolCalls,
    });

    if (!toolCalls.length) {
      reply = assistant.content || "";
      break;
    }

    for (const call of toolCalls) {
      const startedAt = Date.now();
      const result = await executeTool(db, ctx, call.name, call.arguments || {});
      trace.push({
        step: trace.length + 1,
        tool: call.name,
        arguments: call.arguments || {},
        result,
        durationMs: Date.now() - startedAt,
      });
      messages.push({
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify(result),
      });
    }
  }

  if (steps >= config.agentMaxSteps) {
    logger.warn("agent hit step limit", { jobId, maxSteps: config.agentMaxSteps });
  }

  if (looksLikeHistoryQuestion(utterance) && !trace.some((item) => item.tool === "search_history")) {
    reply = await answerMissedHistorySearch(db, ctx, trace, messages);
  }

  await ensureNoteSaved(db, ctx, trace);

  const historyLooks = trace.filter((item) => item.tool === "search_history" && item.result?.ok);
  const hits = historyLooks.flatMap((item) => item.result.hits || []);
  if (hits.length && /没有找到/.test(reply || "")) {
    reply = answerFromHits(hits);
  }
  return {
    reply: presentReply(reply, {
      searched: historyLooks.length > 0,
      found: hits.length > 0,
    }),
    trace,
    steps: trace.length,
    ...(await listJobArtifacts(db, userId, jobId)),
    inbox: await listUserData(db, userId),
  };
}

const TEXT_TOOL_NAMES = {
  save_note: "save_note",
  create_reminder: "create_reminder",
  create_calendar_event: "create_calendar_event",
  search_history: "search_history",
  创建提醒: "create_reminder",
  创建日程: "create_calendar_event",
  保存笔记: "save_note",
};

const LEAKED_REPLY = [
  /没有检索到相关记录[，,。]?请明确告诉用户没有找到[，,。]?不要猜测。?/g,
  /只能依据\s*hits\s*里的内容回答[^。]*。?/g,
  /请明确告诉用户[^。]*。?/g,
  /不要猜测任何[^。]*。?/g,
  /不要猜测。?/g,
  /不要编造[^。]*。?/g,
  /title and start_at required/gi,
  /title required/gi,
  /unknown tool:\s*\S+/gi,
  /工具执行失败。?/g,
];

/**
 * 模型有时会把工具结果里的操作说明原样读出来。
 * 这些句子是给模型看的，不能出现在用户看到的回复里。
 */
export function presentReply(reply, { searched = false, found = true } = {}) {
  let text = String(reply || "").trim();
  for (const pattern of LEAKED_REPLY) {
    pattern.lastIndex = 0;
    text = text.replace(pattern, "");
  }
  text = text.replace(/\s+/g, " ").replace(/^[，,\s]+|[，,\s]+$/g, "").replace(/。{2,}/g, "。").trim();
  if (text) return text;
  if (searched && !found) return "没有找到相关记录。";
  return "已处理完成。";
}

export function looksLikeHistoryQuestion(text) {
  return (
    looksLikeScheduleQuestion(text) ||
    /什么时候|哪天|哪一天|几点|多少|上次|之前|以前|有没有|查一下|搜一下|记得吗|有什么(事情|事|活动|安排|日程|提醒)/.test(
      String(text || "")
    )
  );
}

async function answerMissedHistorySearch(db, ctx, trace, messages) {
  const startedAt = Date.now();
  const result = await executeTool(db, ctx, "search_history", { query: ctx.inputText });
  trace.push({
    step: trace.length + 1,
    tool: "search_history",
    arguments: { query: ctx.inputText },
    result,
    durationMs: Date.now() - startedAt,
    fallback: true,
  });

  try {
    messages.push({
      role: "user",
      content: `这是历史检索结果。请只根据 hits 回答刚才的问题，并带上时间。hits 为空才说没有找到相关记录。\n${JSON.stringify(result)}`,
    });
    const assistant = await chatWithTools(messages, { tools: [] });
    if (assistant.content) return assistant.content;
  } catch (error) {
    logger.warn("history answer fallback failed", { jobId: ctx.jobId, error });
  }

  const hits = result.hits || [];
  return hits.length ? answerFromHits(hits) : "没有找到相关记录。";
}

function answerFromHits(hits) {
  return hits
    .slice(0, 3)
    .map((hit) => {
      const when = formatHitWhen(hit);
      return when ? `${hit.title}，时间是${when}` : hit.title;
    })
    .join("；");
}

function formatHitWhen(hit) {
  if (hit.when && !Number.isNaN(Date.parse(hit.when))) {
    return new Date(hit.when).toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return hit.whenRaw || "";
}

/** 有的模型不走 tool_calls，而是把「创建提醒 {json}」写进正文。识别出来再真正执行。 */
export function recoverTextToolCalls(content) {
  const text = String(content || "");
  const calls = [];
  const pattern =
    /(save_note|create_reminder|create_calendar_event|search_history|创建提醒|创建日程|保存笔记)\s*(\{[\s\S]*?\})/g;
  for (const match of text.matchAll(pattern)) {
    const name = TEXT_TOOL_NAMES[match[1]];
    if (!name) continue;
    try {
      calls.push({
        id: `text_call_${calls.length}`,
        name,
        arguments: JSON.parse(match[2]),
      });
    } catch {
      // 正文里的残缺 JSON 不当成工具调用
    }
  }
  return calls;
}

async function ensureNoteSaved(db, ctx, trace) {
  if (trace.some((item) => item.tool === "save_note" && item.result?.ok)) return;

  const result = await executeTool(db, ctx, "save_note", {
    title: ctx.inputText.slice(0, 18) || "语音笔记",
    summary: ctx.inputText,
  });
  trace.push({
    step: trace.length + 1,
    tool: "save_note",
    arguments: { title: result.note?.title, summary: result.note?.summary },
    result,
    fallback: true,
  });
}

export async function answerFromHistory(db, { userId, question }) {
  return runAgent(db, { userId, jobId: `ask_${Date.now()}`, inputText: question });
}
