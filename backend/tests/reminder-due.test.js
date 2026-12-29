import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import { nowIso } from "../src/core/ids.js";
import { ActionStatus } from "../src/domain/actions.js";
import {
  ackAllReminders,
  ackReminder,
  listDueReminders,
  sweepDueReminders,
} from "../src/domain/reminders.js";

const PAST = new Date(Date.now() - 60_000).toISOString();
const FUTURE = new Date(Date.now() + 3_600_000).toISOString();

async function insertReminder(db, { id, title, remindAt, status, resolved = 1 }) {
  await db.run(
    `INSERT INTO reminders (id, user_id, title, remind_at, remind_at_resolved, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, "u1", title, remindAt, resolved, status, nowIso()]
  );
}

async function setup() {
  const db = await freshDb();
  await insertUser(db, "u1");
  return db;
}

test("到点的已确认提醒会被扫出来", async () => {
  const db = await setup();
  await insertReminder(db, { id: "rem_due", title: "交报表", remindAt: PAST, status: ActionStatus.CONFIRMED });

  const fired = await sweepDueReminders(db);

  assert.deepEqual(fired, ["rem_due"]);
  const due = await listDueReminders(db, "u1");
  assert.equal(due.length, 1);
  assert.equal(due[0].title, "交报表");
  await db.close();
});

test("还没到点的提醒不会响", async () => {
  const db = await setup();
  await insertReminder(db, { id: "rem_future", title: "以后", remindAt: FUTURE, status: ActionStatus.CONFIRMED });

  assert.deepEqual(await sweepDueReminders(db), []);
  assert.equal((await listDueReminders(db, "u1")).length, 0);
  await db.close();
});

test("还没确认的提醒不会响", async () => {
  const db = await setup();
  await insertReminder(db, { id: "rem_pending", title: "没确认", remindAt: PAST, status: ActionStatus.PENDING });

  assert.deepEqual(await sweepDueReminders(db), []);
  await db.close();
});

test("时间没解析出来的提醒不会响", async () => {
  const db = await setup();
  await insertReminder(db, {
    id: "rem_raw",
    title: "改天提醒我",
    remindAt: "改天",
    status: ActionStatus.CONFIRMED,
    resolved: 0,
  });

  assert.deepEqual(await sweepDueReminders(db), []);
  await db.close();
});

test("同一条提醒只会响一次", async () => {
  const db = await setup();
  await insertReminder(db, { id: "rem_once", title: "只响一次", remindAt: PAST, status: ActionStatus.CONFIRMED });

  assert.deepEqual(await sweepDueReminders(db), ["rem_once"]);
  assert.deepEqual(await sweepDueReminders(db), []);
  await db.close();
});

test("点了知道了之后不再出现", async () => {
  const db = await setup();
  await insertReminder(db, { id: "rem_ack", title: "收到", remindAt: PAST, status: ActionStatus.CONFIRMED });
  await sweepDueReminders(db);

  await ackReminder(db, { userId: "u1", reminderId: "rem_ack" });

  assert.equal((await listDueReminders(db, "u1")).length, 0);
  await db.close();
});

test("重复点知道了会报找不到，不会静默成功", async () => {
  const db = await setup();
  await insertReminder(db, { id: "rem_twice", title: "收到", remindAt: PAST, status: ActionStatus.CONFIRMED });
  await sweepDueReminders(db);
  await ackReminder(db, { userId: "u1", reminderId: "rem_twice" });

  await assert.rejects(
    () => ackReminder(db, { userId: "u1", reminderId: "rem_twice" }),
    (error) => error.code === "NOT_FOUND"
  );
  await db.close();
});

test("别人的提醒点不掉", async () => {
  const db = await setup();
  await insertUser(db, "u2");
  await insertReminder(db, { id: "rem_mine", title: "我的", remindAt: PAST, status: ActionStatus.CONFIRMED });
  await sweepDueReminders(db);

  await assert.rejects(
    () => ackReminder(db, { userId: "u2", reminderId: "rem_mine" }),
    (error) => error.code === "NOT_FOUND"
  );
  assert.equal((await listDueReminders(db, "u1")).length, 1);
  await db.close();
});

test("全部知道了一次清空", async () => {
  const db = await setup();
  await insertReminder(db, { id: "rem_a", title: "甲", remindAt: PAST, status: ActionStatus.CONFIRMED });
  await insertReminder(db, { id: "rem_b", title: "乙", remindAt: PAST, status: ActionStatus.CONFIRMED });
  await sweepDueReminders(db);

  const acked = await ackAllReminders(db, { userId: "u1" });

  assert.equal(acked.length, 2);
  assert.equal((await listDueReminders(db, "u1")).length, 0);
  await db.close();
});
