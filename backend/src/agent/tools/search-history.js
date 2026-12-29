import { looksLikeScheduleQuestion } from "../../core/datetime.js";
import { requireString } from "../../core/validate.js";
import { search, searchSchedule } from "../../domain/search.js";

export default {
  name: "search_history",
  description:
    "检索该用户的笔记、提醒和日程。用户询问以前说过的内容、某件事是什么时候、或者今天明天有什么事情时必须先调用，并且只能依据返回结果回答。",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "把用户的问题原样传进来即可，包括「上个月」这类时间说法",
      },
    },
    required: ["query"],
  },

  async handler(db, ctx, args) {
    const query = requireString(args.query, "query", { max: 500 });
    const utterance = String(ctx.inputText || "").trim();
    // 模型常把「告诉我明天早上有什么安排」收成「明天早上」。日程窗口必须看原话。
    const scheduleText = looksLikeScheduleQuestion(utterance)
      ? utterance
      : looksLikeScheduleQuestion(query)
        ? query
        : "";
    const scheduled = scheduleText
      ? await searchSchedule(db, {
          userId: ctx.userId,
          query: scheduleText,
          excludeJobId: ctx.jobId,
          now: ctx.now,
        })
      : null;
    const result =
      scheduled ||
      (await search(db, {
        userId: ctx.userId,
        query,
        // 排除本次处理刚写进去的内容，否则会检索到用户刚说的这句话本身
        excludeJobId: ctx.jobId,
        now: ctx.now,
      }));

    // 只丢掉「问题本身被存成笔记」的命中。提醒/日程的标题经常就是查询词，不能按标题相等过滤。
    const hits = result.hits.filter((hit) => {
      if (hit.type !== "note") return true;
      return hit.title !== query && hit.body !== `${query}\n${query}`;
    });
    return {
      ok: true,
      found: hits.length > 0,
      query: result.query,
      terms: result.terms.slice(0, 12),
      range: result.range,
      hits,
    };
  },
};
