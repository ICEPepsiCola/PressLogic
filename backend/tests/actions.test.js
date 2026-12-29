import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import { runAgent } from "../src/agent/index.js";
import {
  confirmAction,
  confirmAllPending,
  confirmJobActions,
  discardAction,
  listPendingActions,
} from "../src/domain/actions.js";
import { nowIso } from "../src/core/ids.js";
import { listUserData } from "../src/domain/inbox.js";
import { executeTool } from "../src/agent/tools/index.js";
import { search } from "../src/domain/search.js";

const UTTERANCE = "下周三下午约张总吃饭，提前一天提醒我，并准备合同要点。";

async function setup(inputText = UTTERANCE) {
  const db = await freshDb();
  await insertUser(db, "u1");
  const result = await runAgent(db, { userId: "u1", jobId: "job_1", inputText });
  return { db, result };
}

function toolContext(inputText) {
  return {
    userId: "u1",
    jobId: "job_1",
    inputText,
    now: new Date(),
    timeZone: "Asia/Shanghai",
    deviceBindingId: null,
    source: "app",
  };
}

test("Agent 创建的日程、提醒都先落待确认", async () => {
  const { db, result } = await setup();

  const pending = await listPendingActions(db, "u1");
  assert.deepEqual(new Set(pending.map((item) => item.type)), new Set(["event", "reminder"]));
  assert.ok(result.pendingActions.length >= 2);
  assert.ok(result.events.every((event) => event.status === "pending"));
  await db.close();
});

test("待确认的内容不会混进已确认的清单里", async () => {
  const { db } = await setup();

  const inbox = await listUserData(db, "u1");
  assert.equal(inbox.events.length, 0);
  assert.equal(inbox.reminders.length, 0);
  assert.ok(inbox.pendingActions.length >= 2);
  assert.ok(inbox.notes.length >= 1);
  await db.close();
});

test("确认之后才真正生效", async () => {
  const { db } = await setup();
  const event = (await listPendingActions(db, "u1")).find((item) => item.type === "event");

  await confirmAction(db, { userId: "u1", type: "event", actionId: event.id });

  const inbox = await listUserData(db, "u1");
  assert.equal(inbox.events.length, 1);
  assert.equal(inbox.events[0].status, "confirmed");
  assert.ok(inbox.events[0].confirmed_at);
  assert.ok(!inbox.pendingActions.some((item) => item.id === event.id));
  await db.close();
});

test("一次口述的多个动作可以一起确认", async () => {
  const { db } = await setup();

  const confirmed = await confirmJobActions(db, { userId: "u1", jobId: "job_1" });
  assert.ok(confirmed.confirmed.length >= 2);
  assert.equal((await listPendingActions(db, "u1")).length, 0);

  const inbox = await listUserData(db, "u1");
  assert.equal(inbox.events.length, 1);
  assert.ok(inbox.reminders.length >= 1);
  await db.close();
});

async function insertPendingEvent(db, { id, jobId, title, startAt, raw, createdAt }) {
  await db.run(
    `INSERT INTO events
       (id, user_id, job_id, title, start_at, start_at_raw, start_at_resolved, status, created_at)
     VALUES (?, 'u1', ?, ?, ?, ?, 1, 'pending', ?)`,
    [id, jobId, title, startAt, raw, createdAt]
  );
}

test("跨多次处理留下的待确认可以一次全部确认", async () => {
  const db = await freshDb();
  await insertUser(db, "u1");
  await insertPendingEvent(db, {
    id: "evt_a",
    jobId: "job_a",
    title: "约张总吃饭",
    startAt: "2026-12-30T07:00:00.000Z",
    raw: "明天下午三点",
    createdAt: "2026-12-29T05:16:49.000Z",
  });
  await insertPendingEvent(db, {
    id: "evt_b",
    jobId: "job_b",
    title: "开会",
    startAt: "2026-12-31T02:00:00.000Z",
    raw: "后天上午十点",
    createdAt: "2026-12-29T05:17:00.000Z",
  });

  const result = await confirmAllPending(db, { userId: "u1" });
  assert.equal(result.confirmed.length, 2);
  assert.equal(result.duplicates.length, 0);
  assert.equal((await listPendingActions(db, "u1")).length, 0);
  await db.close();
});

test("确认与已生效内容完全相同的日程时要先询问，除非用户明确继续", async () => {
  const db = await freshDb();
  await insertUser(db, "u1");
  await insertPendingEvent(db, {
    id: "evt_first",
    jobId: "job_first",
    title: "约张总吃饭",
    startAt: "2026-12-30T07:00:00.000Z",
    raw: "明天下午三点",
    createdAt: nowIso(),
  });
  await confirmAction(db, { userId: "u1", type: "event", actionId: "evt_first" });
  await insertPendingEvent(db, {
    id: "evt_again",
    jobId: "job_again",
    title: "约张总吃饭",
    startAt: "2026-12-30T07:00:00.000Z",
    raw: "明天下午三点",
    createdAt: nowIso(),
  });

  await assert.rejects(
    () => confirmAction(db, { userId: "u1", type: "event", actionId: "evt_again" }),
    /已经有一条相同/
  );
  assert.equal((await listPendingActions(db, "u1")).length, 1);

  await confirmAction(db, { userId: "u1", type: "event", actionId: "evt_again", force: true });
  assert.equal((await listPendingActions(db, "u1")).length, 0);
  assert.equal((await listUserData(db, "u1")).events.length, 2);
  await db.close();
});

test("全部确认遇到相同日程时先确认不重复的，重复的留给用户决定", async () => {
  const db = await freshDb();
  await insertUser(db, "u1");
  await insertPendingEvent(db, {
    id: "evt_keep",
    jobId: "job_keep",
    title: "约张总吃饭",
    startAt: "2026-12-30T07:00:00.000Z",
    raw: "明天下午三点",
    createdAt: "2026-12-29T05:16:49.000Z",
  });
  await confirmAction(db, { userId: "u1", type: "event", actionId: "evt_keep" });
  await insertPendingEvent(db, {
    id: "evt_dup",
    jobId: "job_dup",
    title: "约张总吃饭",
    startAt: "2026-12-30T07:00:00.000Z",
    raw: "明天下午三点",
    createdAt: "2026-12-29T05:16:55.000Z",
  });
  await insertPendingEvent(db, {
    id: "evt_new",
    jobId: "job_new",
    title: "开会",
    startAt: "2026-12-31T02:00:00.000Z",
    raw: "后天上午十点",
    createdAt: "2026-12-29T05:17:00.000Z",
  });

  const result = await confirmAllPending(db, { userId: "u1" });
  assert.deepEqual(
    result.confirmed.map((item) => item.id),
    ["evt_new"]
  );
  assert.deepEqual(
    result.duplicates.map((item) => item.id),
    ["evt_dup"]
  );
  assert.deepEqual(
    (await listPendingActions(db, "u1")).map((item) => item.id),
    ["evt_dup"]
  );
  await db.close();
});

test("同一条内容不能重复确认", async () => {
  const { db } = await setup();
  const event = (await listPendingActions(db, "u1")).find((item) => item.type === "event");

  await confirmAction(db, { userId: "u1", type: "event", actionId: event.id });
  await assert.rejects(
    () => confirmAction(db, { userId: "u1", type: "event", actionId: event.id }),
    /不能重复处理/
  );
  await db.close();
});

test("丢弃的内容不会再出现在历史检索里", async () => {
  const { db } = await setup();
  const event = (await listPendingActions(db, "u1")).find((item) => item.type === "event");

  const before = await search(db, { userId: "u1", query: "约张总吃饭" });
  assert.ok(before.hits.some((hit) => hit.id === event.id));

  await discardAction(db, { userId: "u1", type: "event", actionId: event.id });

  const after = await search(db, { userId: "u1", query: "约张总吃饭" });
  assert.ok(!after.hits.some((hit) => hit.id === event.id));
  assert.equal((await listUserData(db, "u1")).events.length, 0);
  await db.close();
});

test("时间没解析出来的动作会带着原话交给用户核对", async () => {
  const { db } = await setup();

  const result = await executeTool(db, toolContext("回头发合同"), "create_reminder", {
    title: "把合同发出去",
    remind_at: "回头有空的时候",
  });

  assert.equal(result.ok, true);
  assert.equal(result.reminder.remind_at_resolved, false);
  assert.equal(result.reminder.remind_at_raw, "回头有空的时候");

  const pending = (await listPendingActions(db, "u1")).find((item) => item.id === result.reminder.id);
  assert.equal(pending.atResolved, false);
  assert.equal(pending.atRaw, "回头有空的时候");
  await db.close();
});

test("没有时间的事项也可以落成提醒，只是不会到点响", async () => {
  const { db } = await setup();

  const result = await executeTool(db, toolContext("准备合同要点"), "create_reminder", {
    title: "准备合同要点",
  });

  assert.equal(result.ok, true);
  assert.equal(result.reminder.remind_at, null);
  assert.equal(result.reminder.remind_at_resolved, false);
  await db.close();
});

test("标题缺失时工具直接拒绝，不落一条半截记录", async () => {
  const { db } = await setup();
  const before = (await listPendingActions(db, "u1")).length;

  const result = await executeTool(db, toolContext("提醒我"), "create_reminder", {
    title: "",
    remind_at: "明天上午",
  });

  assert.equal(result.ok, false);
  assert.equal((await listPendingActions(db, "u1")).length, before);
  await db.close();
});
