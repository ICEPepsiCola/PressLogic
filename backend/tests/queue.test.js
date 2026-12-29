import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import { JobQueue, describeJob } from "../src/domain/queue.js";
import { reserveQuota, rereserveQuota, getQuota, listLedger } from "../src/domain/quota.js";
import { requeueJob, getStage, JobStatus } from "../src/domain/jobs.js";

process.env.LOG_LEVEL = "silent";
process.env.STAGE_MAX_RETRIES = "0";
process.env.STAGE_RETRY_BASE_MS = "0";

const USER = { id: "u1", plan: "free" };
const SAVED_KEY = process.env.OPENAI_API_KEY;

async function setup() {
  const db = await freshDb();
  await insertUser(db, USER.id);
  return { db, queue: new JobQueue(db) };
}

function enqueue(db, key, text = "下周三下午约张总吃饭，提前一天提醒我") {
  return reserveQuota(db, { user: USER, idempotencyKey: key, inputText: text });
}

async function failAgent(queue) {
  process.env.OPENAI_API_KEY = "";
  try {
    await queue.runUntilIdle();
  } finally {
    process.env.OPENAI_API_KEY = SAVED_KEY;
  }
}

test("提交后 job 先入队，不在请求里处理", async () => {
  const { db } = await setup();
  const reserved = await enqueue(db, "k1");

  assert.equal(reserved.job.status, JobStatus.QUEUED);
  assert.equal(reserved.job.result_json, null);
  assert.equal((await getQuota(db, USER)).used, 1);
  await db.close();
});

test("worker 跑完后 job 完成并落账", async () => {
  const { db, queue } = await setup();
  const reserved = await enqueue(db, "k1");

  const processed = await queue.runUntilIdle();
  assert.equal(processed, 1);

  const job = await describeJob(db, { jobId: reserved.job.id, userId: USER.id });
  assert.equal(job.status, JobStatus.COMPLETED);
  assert.deepEqual(
    job.stages.map((stage) => [stage.name, stage.status]),
    [
      ["transcribe", "succeeded"],
      ["agent", "succeeded"],
    ]
  );
  assert.ok(job.result.trace.some((item) => item.tool === "create_calendar_event"));
  assert.equal((await listLedger(db, USER.id))[0].status, "charged");
  await db.close();
});

test("进度按阶段逐个推送，供 SSE 订阅", async () => {
  const { db, queue } = await setup();
  const reserved = await enqueue(db, "k1");

  const seen = [];
  queue.on(`job:${reserved.job.id}`, (payload) => seen.push(payload.status));
  await queue.runUntilIdle();

  assert.deepEqual(seen, ["transcribing", "agent_processing", "completed"]);
  await db.close();
});

test("同一个 job 不会被领取两次", async () => {
  const { db, queue } = await setup();
  await enqueue(db, "k1");

  const [a, b] = await Promise.all([queue.runUntilIdle(), queue.runUntilIdle()]);
  assert.equal(a + b, 1);
  await db.close();
});

test("队列按顺序把积压的 job 都跑完", async () => {
  const { db, queue } = await setup();
  for (let i = 0; i < 5; i += 1) await enqueue(db, `k${i}`, `第 ${i} 条录音，记得跟进`);

  assert.equal(await queue.runUntilIdle(), 5);
  assert.equal((await getQuota(db, USER)).used, 5);
  assert.ok((await listLedger(db, USER.id)).every((row) => row.status === "charged"));
  await db.close();
});

test("处理失败：进死信、退回额度、不扣用户的次数", async () => {
  const { db, queue } = await setup();
  const reserved = await enqueue(db, "fail-1");

  await failAgent(queue);

  const job = await describeJob(db, { jobId: reserved.job.id, userId: USER.id });
  assert.equal(job.status, JobStatus.FAILED);
  assert.equal(job.deadLettered, true);
  assert.equal(job.stages.find((stage) => stage.name === "agent").status, "failed");
  assert.equal(job.stages.find((stage) => stage.name === "transcribe").status, "succeeded");

  assert.equal((await getQuota(db, USER)).used, 0);
  assert.equal((await listLedger(db, USER.id))[0].status, "refunded");
  await db.close();
});

test("重试：复用已成功的阶段，账本仍然只有一行，不重复扣次", async () => {
  const { db, queue } = await setup();
  const reserved = await enqueue(db, "retry-1");

  await failAgent(queue);
  assert.equal((await getQuota(db, USER)).used, 0);

  await rereserveQuota(db, { user: USER, idempotencyKey: "retry-1" });
  assert.ok(await requeueJob(db, { jobId: reserved.job.id }));
  await queue.runUntilIdle();

  const job = await describeJob(db, { jobId: reserved.job.id, userId: USER.id });
  assert.equal(job.status, JobStatus.COMPLETED);
  assert.equal((await getStage(db, { jobId: job.id, name: "transcribe" })).attempts, 1);

  const ledger = await listLedger(db, USER.id);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].status, "charged");
  assert.equal(ledger[0].attempts, 2);
  assert.equal((await getQuota(db, USER)).used, 1);
  await db.close();
});

test("重试时仍然要过当日额度校验", async () => {
  const { db, queue } = await setup();
  const reserved = await enqueue(db, "retry-2");

  await failAgent(queue);

  for (let i = 0; i < 10; i += 1) await enqueue(db, `filler-${i}`, `第 ${i} 条`);
  assert.equal((await getQuota(db, USER)).used, 10);

  await assert.rejects(
    () => rereserveQuota(db, { user: USER, idempotencyKey: "retry-2" }),
    /额度已用完/
  );
  assert.equal((await describeJob(db, { jobId: reserved.job.id, userId: USER.id })).status, JobStatus.FAILED);
  await db.close();
});
