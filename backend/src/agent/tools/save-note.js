import { id, nowIso } from "../../core/ids.js";
import { clamp } from "../../core/validate.js";
import { indexDocument } from "../../domain/search.js";

export default {
  name: "save_note",
  description: "保存这次录音整理后的标题和摘要。每次处理都必须调用一次。",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "简短标题" },
      summary: { type: "string", description: "整理后的摘要" },
    },
    required: ["title", "summary"],
  },

  async handler(db, ctx, args) {
    const title = clamp(args.title, 80) || clamp(ctx.inputText, 18) || "语音笔记";
    const summary = clamp(args.summary, 2000) || ctx.inputText;
    const noteId = id("note");
    const createdAt = nowIso();

    await db.run(
      `INSERT INTO notes (id, user_id, job_id, device_binding_id, source, title, summary, transcript, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [noteId, ctx.userId, ctx.jobId, ctx.deviceBindingId, ctx.source, title, summary, ctx.inputText, createdAt]
    );

    await indexDocument(db, {
      userId: ctx.userId,
      docType: "note",
      docId: noteId,
      jobId: ctx.jobId,
      title,
      body: `${summary}\n${ctx.inputText}`,
      occurredAt: createdAt,
    });

    return { ok: true, note: { id: noteId, title, summary } };
  },
};
