import { id, nowIso } from "../../core/ids.js";
import { clamp } from "../../core/validate.js";
import { resolveDateTime, resolveLeadTime } from "../../core/datetime.js";
import { indexDocument } from "../../domain/search.js";

export default {
  name: "create_reminder",
  description:
    "创建提醒。用户提到要做的事、跟进、准备材料、提醒我、提前一天、别忘了时调用。时间可以没有。",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      remind_at: {
        type: "string",
        description: "可选。直接抄用户原话，可以是「明天上午」，也可以是「提前一天」这种相对说法",
      },
      note: { type: "string" },
    },
    required: ["title"],
  },

  async handler(db, ctx, args) {
    const title = clamp(args.title, 200);
    const raw = clamp(args.remind_at, 100);
    if (!title) return { ok: false, error: "缺少标题" };

    let parsed = { iso: null, raw: raw || null, resolved: false };
    if (raw) {
      // "提前一天"本身不含绝对时间，要挂到同一次口述里刚创建的那个日程上
      const anchor = await latestEventStart(db, ctx);
      const leadIso = resolveLeadTime(raw, anchor, { timeZone: ctx.timeZone });
      parsed = leadIso
        ? { iso: leadIso, raw, resolved: true, anchored: true }
        : { ...resolveDateTime(raw, { now: ctx.now, timeZone: ctx.timeZone }), anchored: false };
    }

    const reminderId = id("rem");
    const createdAt = nowIso();

    // 落"待确认"：提醒会在未来某刻主动推送给用户，确认之前不排期
    await db.run(
      `INSERT INTO reminders
         (id, user_id, job_id, device_binding_id, title, remind_at, remind_at_raw, remind_at_resolved,
          note, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [
        reminderId,
        ctx.userId,
        ctx.jobId,
        ctx.deviceBindingId,
        title,
        parsed.iso || raw || null,
        raw || null,
        parsed.resolved ? 1 : 0,
        clamp(args.note, 500) || null,
        createdAt,
      ]
    );

    await indexDocument(db, {
      userId: ctx.userId,
      docType: "reminder",
      docId: reminderId,
      jobId: ctx.jobId,
      title,
      body: [raw, args.note].filter(Boolean).join(" "),
      occurredAt: createdAt,
    });

    return {
      ok: true,
      reminder: {
        id: reminderId,
        title,
        remind_at: parsed.iso || raw || null,
        remind_at_raw: raw || null,
        remind_at_resolved: parsed.resolved,
        anchored_to_event: Boolean(parsed.anchored),
        note: clamp(args.note, 500) || null,
        status: "pending",
      },
    };
  },
};

async function latestEventStart(db, ctx) {
  const row = await db.get(
    `SELECT start_at FROM events
      WHERE user_id = ? AND job_id = ? AND start_at_resolved = 1
      ORDER BY created_at DESC LIMIT 1`,
    [ctx.userId, ctx.jobId]
  );
  return row?.start_at || null;
}
