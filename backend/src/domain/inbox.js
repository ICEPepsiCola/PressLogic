import { ConflictError, NotFoundError, ValidationError } from "../core/errors.js";
import { nowIso } from "../core/ids.js";
import { removeDocument } from "./search.js";
import { ActionStatus, listPendingActions } from "./actions.js";
import { listDueReminders } from "./reminders.js";

const INBOX_TABLES = {
  reminder: "reminders",
  event: "events",
};

const LIMIT = 50;

export async function listUserData(db, userId) {
  return {
    notes: await db.all(`SELECT * FROM notes WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`, [userId, LIMIT]),
    reminders: await confirmedRows(db, "reminders", userId),
    events: await confirmedRows(db, "events", userId),
    pendingActions: await listPendingActions(db, userId),
    dueReminders: await listDueReminders(db, userId),
  };
}

async function confirmedRows(db, table, userId) {
  return db.all(
    `SELECT * FROM ${table} WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?`,
    [userId, ActionStatus.CONFIRMED, LIMIT]
  );
}

export async function listJobArtifacts(db, userId, jobId) {
  return {
    note:
      (await db.get(`SELECT * FROM notes WHERE user_id = ? AND job_id = ? ORDER BY created_at DESC`, [
        userId,
        jobId,
      ])) || null,
    reminders: await jobRows(db, "reminders", userId, jobId),
    events: await jobRows(db, "events", userId, jobId),
    pendingActions: await listPendingActions(db, userId, jobId),
  };
}

async function jobRows(db, table, userId, jobId) {
  return db.all(
    `SELECT * FROM ${table} WHERE user_id = ? AND job_id = ? AND status != ? ORDER BY created_at ASC`,
    [userId, jobId, ActionStatus.DISCARDED]
  );
}

/** 已确认的提醒、日程可以从清单里拿掉。待确认的仍走丢弃，避免和确认流程打架。 */
export async function deleteInboxItem(db, { userId, type, itemId }) {
  const table = INBOX_TABLES[type];
  if (!table) throw new ValidationError("只能删除提醒或日程", { field: "type" });

  const row = await db.get(`SELECT id, status FROM ${table} WHERE id = ? AND user_id = ?`, [itemId, userId]);
  if (!row) throw new NotFoundError("找不到这条内容");
  if (row.status !== ActionStatus.CONFIRMED) {
    throw new ConflictError("只有已确认的内容才能从清单里删除");
  }

  await db.run(`UPDATE ${table} SET status = ?, discarded_at = ? WHERE id = ?`, [
    ActionStatus.DISCARDED,
    nowIso(),
    row.id,
  ]);
  await removeDocument(db, { docType: type, docId: row.id });
  return { type, id: row.id, status: ActionStatus.DISCARDED };
}
