import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import { nowIso } from "../src/core/ids.js";
import { ActionStatus } from "../src/domain/actions.js";
import { deleteInboxItem, listUserData } from "../src/domain/inbox.js";
import { indexDocument, search } from "../src/domain/search.js";
import { ConflictError, NotFoundError } from "../src/core/errors.js";

async function setup() {
  const db = await freshDb();
  await insertUser(db, "owner");
  await insertUser(db, "other");
  return db;
}

async function insertConfirmed(db, table, row) {
  const columns = Object.keys(row);
  const placeholders = columns.map(() => "?").join(", ");
  await db.run(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`,
    columns.map((key) => row[key])
  );
}

test("确认后的提醒和日程可以删除", async () => {
  const db = await setup();
  await insertConfirmed(db, "reminders", {
    id: "rem_1",
    user_id: "owner",
    title: "提前一天提醒",
    remind_at: "2026-12-29T01:00:00.000Z",
    status: ActionStatus.CONFIRMED,
    created_at: nowIso(),
  });
  await insertConfirmed(db, "events", {
    id: "evt_1",
    user_id: "owner",
    title: "约张总吃饭",
    start_at: "2026-12-30T07:00:00.000Z",
    status: ActionStatus.CONFIRMED,
    created_at: nowIso(),
  });
  await indexDocument(db, {
    userId: "owner",
    docType: "reminder",
    docId: "rem_1",
    title: "提前一天提醒",
    body: "",
    occurredAt: nowIso(),
  });

  await deleteInboxItem(db, { userId: "owner", type: "reminder", itemId: "rem_1" });
  await deleteInboxItem(db, { userId: "owner", type: "event", itemId: "evt_1" });

  const inbox = await listUserData(db, "owner");
  assert.equal(inbox.reminders.length, 0);
  assert.equal(inbox.events.length, 0);
  const hits = await search(db, { userId: "owner", query: "提前一天提醒" });
  assert.equal(hits.hits.length, 0);
  await db.close();
});

test("不能删除别人的提醒", async () => {
  const db = await setup();
  await insertConfirmed(db, "reminders", {
    id: "rem_2",
    user_id: "owner",
    title: "只属于原主人",
    remind_at: "2026-12-29T01:00:00.000Z",
    status: ActionStatus.CONFIRMED,
    created_at: nowIso(),
  });

  await assert.rejects(
    () => deleteInboxItem(db, { userId: "other", type: "reminder", itemId: "rem_2" }),
    NotFoundError
  );
  assert.equal((await listUserData(db, "owner")).reminders.length, 1);
  await db.close();
});

test("还没确认的内容不能直接从清单里删除", async () => {
  const db = await setup();
  await insertConfirmed(db, "reminders", {
    id: "rem_3",
    user_id: "owner",
    title: "还在待确认",
    remind_at: "2026-12-29T01:00:00.000Z",
    status: ActionStatus.PENDING,
    created_at: nowIso(),
  });

  await assert.rejects(
    () => deleteInboxItem(db, { userId: "owner", type: "reminder", itemId: "rem_3" }),
    ConflictError
  );
  await db.close();
});
