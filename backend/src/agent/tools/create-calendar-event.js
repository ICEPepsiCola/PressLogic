import { id, nowIso } from "../../core/ids.js";
import { clamp } from "../../core/validate.js";
import { resolveDateTime } from "../../core/datetime.js";
import { indexDocument } from "../../domain/search.js";

export default {
  name: "create_calendar_event",
  description: "创建日历事件。用户说约见面、开会、吃饭、日程时调用。",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      start_at: {
        type: "string",
        description: "直接抄用户原话里的时间措辞，例如「下周三下午」，不要自己换算成具体日期",
      },
      end_at: { type: "string", description: "可选" },
      attendees: { type: "string", description: "相关人物，逗号分隔" },
    },
    required: ["title", "start_at"],
  },

  async handler(db, ctx, args) {
    const title = clamp(args.title, 200);
    const start = resolveDateTime(args.start_at, { now: ctx.now, timeZone: ctx.timeZone });
    if (!title || !(start.iso || start.raw)) {
      return { ok: false, error: "缺少标题或时间" };
    }

    const end = resolveDateTime(args.end_at, { now: ctx.now, timeZone: ctx.timeZone });
    const attendees = clamp(args.attendees, 200) || null;
    const eventId = id("evt");
    const createdAt = nowIso();

    // 落"待确认"：写进别人也看得见的日历是不可逆动作，必须经用户点头
    await db.run(
      `INSERT INTO events
         (id, user_id, job_id, device_binding_id, title, start_at, start_at_raw, start_at_resolved,
          end_at, end_at_raw, attendees, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [
        eventId,
        ctx.userId,
        ctx.jobId,
        ctx.deviceBindingId,
        title,
        start.iso || start.raw,
        start.raw || null,
        start.resolved ? 1 : 0,
        end.iso || null,
        end.raw || null,
        attendees,
        createdAt,
      ]
    );

    await indexDocument(db, {
      userId: ctx.userId,
      docType: "event",
      docId: eventId,
      jobId: ctx.jobId,
      title,
      body: [start.raw, attendees].filter(Boolean).join(" "),
      occurredAt: createdAt,
    });

    return {
      ok: true,
      event: {
        id: eventId,
        title,
        start_at: start.iso || start.raw,
        start_at_raw: start.raw || null,
        start_at_resolved: start.resolved,
        // 只给了日期没给钟点时要让前端标出来，别让用户以为是我们确认过的时间
        start_time_assumed: start.assumedTime,
        end_at: end.iso || null,
        attendees,
        status: "pending",
      },
    };
  },
};
