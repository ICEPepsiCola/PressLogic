import saveNote from "./save-note.js";
import createReminder from "./create-reminder.js";
import createCalendarEvent from "./create-calendar-event.js";
import searchHistory from "./search-history.js";

import { AppError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";

/**
 * 工具注册表。
 *
 * 工具是这个产品的核心抽象：模型只能通过工具改变世界，不能直接写库，
 * 也不能靠自然语言"口头答应"。新增能力 = 往这里加一个文件，
 * schema、校验、落库、建索引都收在工具自己内部。
 *
 * 调用顺序有依赖：create_reminder 的"提前一天"需要同一次口述里先创建的日程做锚点，
 * 所以日程排在提醒之前。
 */
const registry = [saveNote, createCalendarEvent, createReminder, searchHistory];

export const toolDefinitions = registry.map(({ name, description, parameters }) => ({
  name,
  description,
  parameters,
}));

const byName = new Map(registry.map((tool) => [tool.name, tool]));

export function getTool(name) {
  return byName.get(name) || null;
}

/**
 * 执行一次工具调用。
 *
 * 工具失败不抛给 Agent 循环，而是把错误作为工具结果回传给模型，
 * 让它有机会改参数重试或换一个工具——这比直接让整次处理失败更贴近真实可用性。
 */
export async function executeTool(db, ctx, name, args = {}) {
  const tool = getTool(name);
  if (!tool) return { ok: false, error: "不支持这个操作" };

  try {
    return await tool.handler(db, ctx, args);
  } catch (error) {
    const message = error instanceof AppError ? error.message : "这次没能完成";
    logger.warn("tool execution failed", {
      tool: name,
      jobId: ctx.jobId,
      error,
    });
    return { ok: false, error: message, code: error.code };
  }
}
