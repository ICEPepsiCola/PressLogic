import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import { looksLikeHistoryQuestion, presentReply, recoverTextToolCalls, runAgent } from "../src/agent/index.js";

test("agent calls tools to save a note, create a reminder and calendar event", async () => {
  const db = await freshDb();
  await insertUser(db, "u1");

  const result = await runAgent(db, {
    userId: "u1",
    jobId: "job_1",
    inputText: "下周三下午约张总吃饭，提前一天提醒我，并准备合同要点。",
  });

  const tools = result.trace.map((item) => item.tool);
  assert.ok(tools.includes("save_note"));
  assert.ok(tools.includes("create_reminder"));
  assert.ok(tools.includes("create_calendar_event"));
  assert.equal(tools.includes("create_todo"), false);
  assert.ok(result.note);
  assert.ok(result.reminders.length >= 1);
  assert.ok(result.events.length >= 1);
  await db.close();
});

test("a timed task becomes a reminder", async () => {
  const db = await freshDb();
  await insertUser(db, "u1");

  const result = await runAgent(db, {
    userId: "u1",
    jobId: "job_rent",
    inputText: "明天下午三点交房租」",
  });

  const tools = result.trace.map((item) => item.tool);
  assert.ok(tools.includes("create_reminder"), `expected create_reminder, got ${tools.join(",")}`);
  assert.equal(tools.includes("create_todo"), false, `did not expect create_todo, got ${tools.join(",")}`);
  assert.ok(result.reminders.length >= 1);
  await db.close();
});

test("an untimed task becomes a reminder", async () => {
  const db = await freshDb();
  await insertUser(db, "u1");

  const result = await runAgent(db, {
    userId: "u1",
    jobId: "job_contract",
    inputText: "准备合同要点",
  });

  const tools = result.trace.map((item) => item.tool);
  assert.ok(tools.includes("create_reminder"), `expected create_reminder, got ${tools.join(",")}`);
  assert.ok(result.reminders.length >= 1);
  await db.close();
});

test("询问某件事是什么时候，算作历史问题", () => {
  assert.equal(looksLikeHistoryQuestion("准备合同要点是什么时候？"), true);
  assert.equal(looksLikeHistoryQuestion("准备合同要点"), false);
});

test("询问明天有什么事情，也算作要先检索的问题", () => {
  assert.equal(looksLikeHistoryQuestion("告诉我明天有什么事情"), true);
  assert.equal(looksLikeHistoryQuestion("告诉我明天早上有什么活动"), true);
  assert.equal(looksLikeHistoryQuestion("告诉我明天下午有什么事情"), true);
  assert.equal(looksLikeHistoryQuestion("明天的安排"), true);
  assert.equal(looksLikeHistoryQuestion("明天安排了什么"), true);
  assert.equal(looksLikeHistoryQuestion("明天干什么"), true);
  assert.equal(looksLikeHistoryQuestion("明天要做什么"), true);
  assert.equal(looksLikeHistoryQuestion("明天有啥事"), true);
  assert.equal(looksLikeHistoryQuestion("明天有哪些安排"), true);
  assert.equal(looksLikeHistoryQuestion("明天忙什么"), true);
  assert.equal(looksLikeHistoryQuestion("明天行程"), true);
  assert.equal(looksLikeHistoryQuestion("明天计划"), true);
  assert.equal(looksLikeHistoryQuestion("看看明天"), true);
  assert.equal(looksLikeHistoryQuestion("明天有什么会"), true);
  assert.equal(looksLikeHistoryQuestion("下周三有什么事情"), true);
  assert.equal(looksLikeHistoryQuestion("这周五有什么安排"), true);
  assert.equal(looksLikeHistoryQuestion("明天早上7点起来运动"), false);
});

test("内部操作说明不会原样出现在回复里", () => {
  assert.equal(
    presentReply("没有检索到相关记录，请明确告诉用户没有找到，不要猜测。", {
      searched: true,
      found: false,
    }),
    "没有找到相关记录。"
  );
  assert.equal(
    presentReply("报价是 12800 元。只能依据 hits 里的内容回答，并在回答中带上对应的时间。", {
      searched: true,
      found: true,
    }),
    "报价是 12800 元。"
  );
  assert.equal(presentReply("title required"), "已处理完成。");
});

test("模型把工具调用写进正文时仍会真正执行", () => {
  const calls = recoverTextToolCalls('创建提醒\n{"title": "准备合同要点"}');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "create_reminder");
  assert.equal(calls[0].arguments.title, "准备合同要点");
});

test("agent searches history when asked about a previous quote", async () => {
  const db = await freshDb();
  await insertUser(db, "u1");

  await runAgent(db, {
    userId: "u1",
    jobId: "job_hist",
    inputText: "今天跟张总确认了报价是 12800 元，下周发合同。",
  });

  const asked = await runAgent(db, {
    userId: "u1",
    jobId: "job_ask",
    inputText: "我上次跟张总聊的那个报价是多少？",
  });

  assert.ok(asked.trace.some((item) => item.tool === "search_history"));
  assert.match(asked.reply, /12800|报价|历史|查到/);
  assert.equal(asked.events.length, 0);
  await db.close();
});
