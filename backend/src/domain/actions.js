import { nowIso } from "../core/ids.js";
import { ConflictError, NotFoundError, ValidationError } from "../core/errors.js";
import { removeDocument } from "./search.js";

export const ActionStatus = {
  PENDING: "pending",
  CONFIRMED: "confirmed",
  DISCARDED: "discarded",
};

const TABLES = {
  reminder: {
    table: "reminders",
    timeColumn: "remind_at",
    rawColumn: "remind_at_raw",
    resolvedColumn: "remind_at_resolved",
  },
  event: {
    table: "events",
    timeColumn: "start_at",
    rawColumn: "start_at_raw",
    resolvedColumn: "start_at_resolved",
  },
};

export const ACTION_TYPES = Object.keys(TABLES);

function spec(type) {
  const found = TABLES[type];
  if (!found) {
    throw new ValidationError(`不支持的动作类型：${type}`, { field: "type", allowed: ACTION_TYPES });
  }
  return found;
}

export async function listPendingActions(db, userId, jobId = null) {
  const actions = [];
  for (const type of ACTION_TYPES) {
    const { table, timeColumn, rawColumn, resolvedColumn } = TABLES[type];
    const conditions = [`user_id = ?`, `status = ?`];
    const binds = [userId, ActionStatus.PENDING];
    if (jobId) {
      conditions.push(`job_id = ?`);
      binds.push(jobId);
    }
    const rows = await db.all(
      `SELECT id, job_id, title, ${timeColumn} AS at, ${rawColumn} AS at_raw,
              ${resolvedColumn} AS at_resolved, created_at
         FROM ${table} WHERE ${conditions.join(" AND ")} ORDER BY created_at ASC`,
      binds
    );

    for (const row of rows) {
      actions.push({
        type,
        id: row.id,
        jobId: row.job_id,
        title: row.title,
        at: row.at,
        atRaw: row.at_raw,
        atResolved: Boolean(Number(row.at_resolved)),
        createdAt: row.created_at,
      });
    }
  }
  return actions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function confirmAction(db, { userId, type, actionId, force = false }) {
  const { table, timeColumn } = spec(type);
  const row = await requirePending(db, { table, userId, actionId, timeColumn });

  if (!force) {
    const duplicate = await findConfirmedDuplicate(db, { table, timeColumn, userId, row });
    if (duplicate) {
      throw new ConflictError(`已经有一条相同的「${row.title}」，仍要再确认一次吗？`, {
        duplicate: true,
        existing: { type, id: duplicate.id, title: duplicate.title, at: duplicate.at },
        action: { type, id: row.id, title: row.title, at: row.at },
      });
    }
  }

  await db.run(`UPDATE ${table} SET status = ?, confirmed_at = ? WHERE id = ?`, [
    ActionStatus.CONFIRMED,
    nowIso(),
    row.id,
  ]);
  return { type, id: row.id, status: ActionStatus.CONFIRMED };
}

export async function discardAction(db, { userId, type, actionId }) {
  const { table } = spec(type);
  const row = await requirePending(db, { table, userId, actionId });

  await db.run(`UPDATE ${table} SET status = ?, discarded_at = ? WHERE id = ?`, [
    ActionStatus.DISCARDED,
    nowIso(),
    row.id,
  ]);
  await removeDocument(db, { docType: type, docId: row.id });
  return { type, id: row.id, status: ActionStatus.DISCARDED };
}

export async function confirmJobActions(db, { userId, jobId, force = false }) {
  return confirmPendingList(db, { userId, pending: await listPendingActions(db, userId, jobId), force });
}

/** 待确认列表展示的是账号下所有未处理项，全部确认也必须一次清掉，不能只确认当前这一次任务。 */
export async function confirmAllPending(db, { userId, force = false }) {
  return confirmPendingList(db, { userId, pending: await listPendingActions(db, userId), force });
}

async function confirmPendingList(db, { userId, pending, force }) {
  const confirmed = [];
  const duplicates = [];
  for (const action of pending) {
    try {
      await confirmAction(db, { userId, type: action.type, actionId: action.id, force });
      confirmed.push({ type: action.type, id: action.id });
    } catch (error) {
      if (error?.details?.duplicate) {
        duplicates.push({ type: action.type, id: action.id, title: action.title, at: action.at });
        continue;
      }
      throw error;
    }
  }
  return { confirmed, duplicates };
}

async function requirePending(db, { table, userId, actionId, timeColumn }) {
  const timeSelect = timeColumn ? `, title, ${timeColumn} AS at` : "";
  const row = await db.get(`SELECT id, status${timeSelect} FROM ${table} WHERE id = ? AND user_id = ?`, [
    actionId,
    userId,
  ]);
  if (!row) throw new NotFoundError("找不到这条待确认的内容");
  if (row.status !== ActionStatus.PENDING) {
    const label = { pending: "待确认", confirmed: "已确认", discarded: "已删除" }[row.status] || row.status;
    throw new ConflictError(`这条内容已经是「${label}」，不能重复处理`);
  }
  return row;
}

async function findConfirmedDuplicate(db, { table, timeColumn, userId, row }) {
  return db.get(
    `SELECT id, title, ${timeColumn} AS at FROM ${table}
      WHERE user_id = ? AND status = ? AND title = ? AND ${timeColumn} = ? AND id != ?
      LIMIT 1`,
    [userId, ActionStatus.CONFIRMED, row.title, row.at, row.id]
  );
}
