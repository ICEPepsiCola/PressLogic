import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveDateTime,
  resolveLeadTime,
  resolveRange,
  resolveScheduleWindow,
  dayInZone,
} from "../src/core/datetime.js";

// 2026-12-27 09:00 (Asia/Shanghai)，周日
const NOW = new Date("2026-12-27T01:00:00.000Z");
const opts = { now: NOW, timeZone: "Asia/Shanghai" };

test("下周三下午 解析到下一个 ISO 周的周三 15:00", () => {
  const result = resolveDateTime("下周三下午", opts);
  assert.equal(result.resolved, true);
  assert.equal(result.iso, "2026-12-30T07:00:00.000Z"); // 12/30 周三 15:00 CST
  assert.equal(result.raw, "下周三下午");
});

test("没有限定词的周三指未来最近的周三", () => {
  // 周日说"周三"，指的是三天后那个周三，不是已经过去的
  assert.equal(resolveDateTime("周三上午", opts).iso, "2026-12-30T02:00:00.000Z");
});

test("明天上午十点 支持中文数字钟点", () => {
  assert.equal(resolveDateTime("明天上午十点", opts).iso, "2026-12-28T02:00:00.000Z");
});

test("下午3点 把 12 小时制补成 15 点", () => {
  assert.equal(resolveDateTime("下午3点", opts).iso, "2026-12-27T07:00:00.000Z");
});

test("只给日期时标记时间是推断出来的", () => {
  const result = resolveDateTime("12月31日", opts);
  assert.equal(result.iso, "2026-12-31T01:00:00.000Z"); // 默认 09:00 CST
  assert.equal(result.assumedTime, true);
});

test("看不懂的措辞不猜时间", () => {
  const result = resolveDateTime("回头再说吧", opts);
  assert.equal(result.resolved, false);
  assert.equal(result.iso, null);
  assert.equal(result.raw, "回头再说吧"); // 原话仍然保留
});

test("提前一天 相对日程锚点计算，并落在上午而不是半夜", () => {
  const iso = resolveLeadTime("提前一天", "2026-12-30T07:00:00.000Z", { timeZone: "Asia/Shanghai" });
  assert.equal(iso, "2026-12-29T01:00:00.000Z"); // 12/29 09:00 CST
});

test("提前两小时 按小时精确前移", () => {
  const iso = resolveLeadTime("提前两小时", "2026-12-30T07:00:00.000Z", { timeZone: "Asia/Shanghai" });
  assert.equal(iso, "2026-12-30T05:00:00.000Z");
});

test("没有锚点时不编造提醒时间", () => {
  assert.equal(resolveLeadTime("提前一天", null), null);
});

test("上个月 解析成确定区间而不是模糊匹配", () => {
  const range = resolveRange("我上个月跟他聊过", opts);
  assert.equal(range.label, "上个月");
  assert.equal(range.from, "2026-10-31T16:00:00.000Z"); // 11/01 00:00 CST
  assert.equal(range.to, "2026-11-30T15:59:59.000Z"); // 11/30 23:59:59 CST
});

test("没有时间词就不加区间过滤", () => {
  assert.equal(resolveRange("那个报价是多少", opts), null);
});

test("日程问句按发生日给区间，覆盖安排、干什么和下周三", () => {
  const tue = { now: new Date("2026-12-29T05:30:00.000Z"), timeZone: "Asia/Shanghai" };
  const tomorrow = resolveScheduleWindow("明天的安排", tue);
  assert.equal(tomorrow.label, "明天");
  assert.equal(tomorrow.from, "2026-12-29T16:00:00.000Z");
  assert.equal(tomorrow.to, "2026-12-30T15:59:59.000Z");

  const morning = resolveScheduleWindow("明天早上", tue);
  assert.equal(morning, null);

  const askMorning = resolveScheduleWindow("告诉我明天早上有什么安排", tue);
  assert.equal(askMorning.from, "2026-12-29T16:00:00.000Z");
  assert.equal(askMorning.to, "2026-12-30T03:59:59.000Z");

  const nextWed = resolveScheduleWindow("下周三有什么事情", tue);
  assert.equal(nextWed.from, "2027-01-05T16:00:00.000Z");
  assert.equal(nextWed.to, "2027-01-06T15:59:59.000Z");

  const friday = resolveScheduleWindow("这周五有什么安排", tue);
  assert.equal(friday.from, "2026-12-31T16:00:00.000Z");
  assert.equal(friday.to, "2027-01-01T15:59:59.000Z");

  assert.equal(resolveScheduleWindow("明天早上7点起来运动", tue), null);
  assert.equal(resolveScheduleWindow("准备合同要点是什么时候", tue), null);
});

test("自然日按固定时区算，不跟随服务器时区", () => {
  // UTC 时间还是 26 号，上海已经是 27 号
  const beforeMidnightUtc = new Date("2026-12-26T16:30:00.000Z");
  assert.equal(dayInZone(beforeMidnightUtc, "Asia/Shanghai"), "2026-12-27");
  assert.equal(dayInZone(beforeMidnightUtc, "UTC"), "2026-12-26");
});
