import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import { indexDocument, search, tokenize } from "../src/domain/search.js";
import searchHistory from "../src/agent/tools/search-history.js";

const NOW = new Date("2026-12-27T01:00:00.000Z");

async function setup(docs = []) {
  const db = await freshDb();
  await insertUser(db, "u1");
  for (const doc of docs) {
    await indexDocument(db, {
      userId: "u1",
      docType: doc.type || "note",
      docId: doc.id,
      jobId: doc.jobId || null,
      title: doc.title || doc.body,
      body: doc.body,
      occurredAt: doc.occurredAt,
    });
  }
  return db;
}

test("中文按 bigram 切，英文数字按整词切", () => {
  const terms = [...tokenize("报价 12800 元").keys()];
  assert.ok(terms.includes("报价"));
  assert.ok(terms.includes("12800"));
  assert.ok(!terms.includes("报"));
});

test("目标记录排在干扰记录前面，且不依赖任何写死的关键词", async () => {
  const db = await setup([
    { id: "n1", body: "今天跟张总确认了报价是 12800 元，下周发合同", occurredAt: "2026-12-20T02:00:00.000Z" },
    { id: "n2", body: "和李姐讨论了设计稿的修改方向", occurredAt: "2026-12-21T02:00:00.000Z" },
    { id: "n3", body: "王工说服务器迁移安排在下个月初", occurredAt: "2026-12-22T02:00:00.000Z" },
    { id: "n4", body: "跟陈经理聊了代理分成比例的问题", occurredAt: "2026-12-23T02:00:00.000Z" },
    { id: "n5", body: "周五要去医院复查，带上之前的报告", occurredAt: "2026-12-24T02:00:00.000Z" },
    { id: "n6", body: "今天团建定在火锅店，人均 120", occurredAt: "2026-12-25T02:00:00.000Z" },
  ]);

  const result = await search(db, { userId: "u1", query: "我上次跟张总聊的那个报价是多少？", now: NOW });

  assert.equal(result.hits[0].id, "n1");
  assert.ok(result.hits[0].score.matchedTerms >= 3);
  assert.ok(result.hits[0].body.includes("12800"));
  await db.close();
});

test("上个月 会把本月的记录挡在区间外", async () => {
  const db = await setup([
    { id: "old", body: "上月跟张总敲定的报价是 9800 元", occurredAt: "2026-11-18T02:00:00.000Z" },
    { id: "new", body: "这次跟张总把报价改成了 12800 元", occurredAt: "2026-12-20T02:00:00.000Z" },
  ]);

  const result = await search(db, { userId: "u1", query: "我上个月跟张总聊的报价是多少", now: NOW });

  assert.equal(result.range.label, "上个月");
  assert.deepEqual(result.hits.map((hit) => hit.id), ["old"]);
  await db.close();
});

test("检索不会把本次处理刚写进去的内容当成历史", async () => {
  const db = await setup([
    { id: "past", body: "之前跟张总确认过报价", jobId: "job_old", occurredAt: "2026-12-10T02:00:00.000Z" },
    { id: "current", body: "张总的报价是多少", jobId: "job_now", occurredAt: "2026-12-27T02:00:00.000Z" },
  ]);

  const result = await search(db, {
    userId: "u1",
    query: "张总的报价是多少",
    excludeJobId: "job_now",
    now: NOW,
  });

  assert.deepEqual(result.hits.map((hit) => hit.id), ["past"]);
  await db.close();
});

test("检索严格按用户隔离", async () => {
  const db = await setup([{ id: "mine", body: "我的报价记录", occurredAt: "2026-12-20T02:00:00.000Z" }]);
  await insertUser(db, "u2");
  await indexDocument(db, {
    userId: "u2",
    docType: "note",
    docId: "theirs",
    title: "别人的报价记录",
    body: "别人的报价记录",
    occurredAt: "2026-12-20T02:00:00.000Z",
  });

  const result = await search(db, { userId: "u1", query: "报价记录", now: NOW });
  assert.deepEqual(result.hits.map((hit) => hit.id), ["mine"]);
  await db.close();
});

test("查不到就返回空命中，由 Agent 据此明确回答找不到", async () => {
  const db = await setup([{ id: "n1", body: "今天去超市买了牛奶", occurredAt: "2026-12-20T02:00:00.000Z" }]);
  const result = await search(db, { userId: "u1", query: "上次那个报价是多少", now: NOW });
  assert.equal(result.hits.length, 0);
  await db.close();
});

test("询问明天有什么事情时，按提醒时间返回当天事项，而不是按关键词碰运气", async () => {
  const db = await setup();
  const now = new Date("2026-12-29T05:30:00.000Z");
  await db.run(
    `INSERT INTO reminders
       (id, user_id, job_id, title, remind_at, remind_at_raw, remind_at_resolved, status, created_at)
     VALUES
       (?, 'u1', 'job_cake', '买蛋糕', '2026-12-30T07:00:00.000Z', '明天下午3点', 1, 'confirmed', '2026-12-29T05:28:10.744Z'),
       (?, 'u1', 'job_run', '早上运动', '2026-12-29T23:00:00.000Z', '明天早上7点', 1, 'confirmed', '2026-12-29T05:28:32.209Z')`,
    ["rem_cake", "rem_run"]
  );
  await indexDocument(db, {
    userId: "u1",
    docType: "reminder",
    docId: "rem_cake",
    jobId: "job_cake",
    title: "买蛋糕",
    body: "明天下午3点",
    occurredAt: "2026-12-29T05:28:10.744Z",
  });
  await indexDocument(db, {
    userId: "u1",
    docType: "reminder",
    docId: "rem_run",
    jobId: "job_run",
    title: "早上运动",
    body: "明天早上7点",
    occurredAt: "2026-12-29T05:28:32.209Z",
  });
  await indexDocument(db, {
    userId: "u1",
    docType: "note",
    docId: "note_ask",
    jobId: "job_old_ask",
    title: "告诉我明天早上有什么事情",
    body: "告诉我明天早上有什么事情\n告诉我明天早上有什么事情",
    occurredAt: "2026-12-29T05:29:28.644Z",
  });

  const allDay = await searchHistory.handler(
    db,
    { userId: "u1", jobId: "job_now", now },
    { query: "告诉我明天有什么事情" }
  );
  assert.deepEqual(
    allDay.hits.map((hit) => hit.title),
    ["早上运动", "买蛋糕"]
  );
  assert.equal(allDay.found, true);

  const morning = await searchHistory.handler(
    db,
    { userId: "u1", jobId: "job_now", now },
    { query: "告诉我明天早上有什么事情" }
  );
  assert.deepEqual(
    morning.hits.map((hit) => hit.title),
    ["早上运动"]
  );

  const afternoon = await searchHistory.handler(
    db,
    { userId: "u1", jobId: "job_now", now },
    { query: "告诉我明天下午有什么事情" }
  );
  assert.deepEqual(
    afternoon.hits.map((hit) => hit.title),
    ["买蛋糕"]
  );

  for (const query of [
    "明天的安排",
    "明天安排了什么",
    "明天干什么",
    "明天要做什么",
    "明天有啥事",
    "明天有哪些安排",
    "明天忙什么",
    "明天行程",
    "明天计划",
    "看看明天",
    "明天有什么会",
    "告诉我明天有什么安排",
  ]) {
    const result = await searchHistory.handler(db, { userId: "u1", jobId: "job_now", now }, { query });
    assert.deepEqual(
      result.hits.map((hit) => hit.title),
      ["早上运动", "买蛋糕"],
      query
    );
  }

  const shortened = await searchHistory.handler(
    db,
    { userId: "u1", jobId: "job_now", now, inputText: "告诉我明天早上有什么安排" },
    { query: "明天早上" }
  );
  assert.deepEqual(
    shortened.hits.map((hit) => hit.title),
    ["早上运动"]
  );
  await db.close();
});

test("询问下周三或这周五有什么安排时，按那一天的日程返回", async () => {
  const db = await setup();
  const now = new Date("2026-12-29T05:30:00.000Z");
  await db.run(
    `INSERT INTO events
       (id, user_id, job_id, title, start_at, start_at_raw, start_at_resolved, status, created_at)
     VALUES
       ('evt_wed', 'u1', 'job_wed', '约张总吃饭', '2027-01-06T07:00:00.000Z', '下周三下午', 1, 'confirmed', '2026-12-29T05:00:00.000Z'),
       ('evt_fri', 'u1', 'job_fri', '项目会', '2027-01-01T02:00:00.000Z', '这周五上午', 1, 'confirmed', '2026-12-29T05:00:00.000Z')`
  );

  const nextWed = await searchHistory.handler(
    db,
    { userId: "u1", jobId: "job_now", now },
    { query: "下周三有什么事情" }
  );
  assert.deepEqual(
    nextWed.hits.map((hit) => hit.title),
    ["约张总吃饭"]
  );

  const friday = await searchHistory.handler(
    db,
    { userId: "u1", jobId: "job_now", now },
    { query: "这周五有什么安排" }
  );
  assert.deepEqual(
    friday.hits.map((hit) => hit.title),
    ["项目会"]
  );
  await db.close();
});

test("查询词等于提醒标题时，search_history 仍返回该提醒和时间", async () => {
  const db = await setup();
  await db.run(
    `INSERT INTO reminders
       (id, user_id, job_id, title, remind_at, remind_at_raw, remind_at_resolved, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 'confirmed', ?)`,
    ["rem_contract", "u1", "job_old", "准备合同要点", "2027-01-05T01:00:00.000Z", "提前一天", "2026-12-29T04:17:26.313Z"]
  );
  await indexDocument(db, {
    userId: "u1",
    docType: "reminder",
    docId: "rem_contract",
    jobId: "job_old",
    title: "准备合同要点",
    body: "提前一天",
    occurredAt: "2026-12-29T04:17:26.313Z",
  });
  await indexDocument(db, {
    userId: "u1",
    docType: "note",
    docId: "note_question",
    jobId: "job_ask",
    title: "准备合同要点是什么时候？",
    body: "准备合同要点是什么时候？\n准备合同要点是什么时候？",
    occurredAt: "2026-12-29T04:26:12.902Z",
  });

  const result = await searchHistory.handler(
    db,
    { userId: "u1", jobId: "job_now", now: NOW },
    { query: "准备合同要点" }
  );

  const reminder = result.hits.find((hit) => hit.id === "rem_contract");
  assert.ok(reminder, `expected reminder hit, got ${result.hits.map((hit) => hit.title).join(",")}`);
  assert.equal(reminder.when, "2027-01-05T01:00:00.000Z");
  assert.equal(result.found, true);
  await db.close();
});
