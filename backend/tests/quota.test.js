import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import { getQuota, reserveQuota, chargeQuota, refundQuota } from "../src/domain/quota.js";
import { subscribeQuota } from "../src/domain/quota-bus.js";
import { QuotaExceededError } from "../src/core/errors.js";

async function setup() {
  const db = await freshDb();
  const user = { id: "user_free", plan: "free" };
  await insertUser(db, user.id, "free");
  return { db, user };
}

test("free user is charged once per unique request and blocked after 10", async () => {
  const { db, user } = await setup();
  for (let i = 0; i < 10; i += 1) {
    const reserved = await reserveQuota(db, {
      user,
      idempotencyKey: `k${i}`,
      inputText: `note ${i}`,
    });
    assert.equal(reserved.replay, false);
    await chargeQuota(db, { userId: user.id, idempotencyKey: `k${i}` });
  }
  const quota = await getQuota(db, user);
  assert.equal(quota.used, 10);
  assert.equal(quota.remaining, 0);
  await assert.rejects(
    () => reserveQuota(db, { user, idempotencyKey: "k10", inputText: "overflow" }),
    QuotaExceededError
  );
  await db.close();
});

test("same recording retried with the same idempotency key is not charged twice", async () => {
  const { db, user } = await setup();
  const first = await reserveQuota(db, { user, idempotencyKey: "same", inputText: "hello" });
  await chargeQuota(db, { userId: user.id, idempotencyKey: "same" });
  const second = await reserveQuota(db, { user, idempotencyKey: "same", inputText: "hello" });
  assert.equal(first.replay, false);
  assert.equal(second.replay, true);
  assert.equal((await getQuota(db, user)).used, 1);
  await db.close();
});

test("failed processing refunds the reserved count", async () => {
  const { db, user } = await setup();
  await reserveQuota(db, { user, idempotencyKey: "fail-1", inputText: "hello" });
  assert.equal((await getQuota(db, user)).used, 1);
  await refundQuota(db, { userId: user.id, idempotencyKey: "fail-1" });
  assert.equal((await getQuota(db, user)).used, 0);
  await db.close();
});

test("两个会话同时抢最后一次额度时只能成功一次", async () => {
  const { db, user } = await setup();
  for (let i = 0; i < 9; i += 1) {
    await reserveQuota(db, { user, idempotencyKey: `used-${i}`, inputText: `n${i}` });
    await chargeQuota(db, { userId: user.id, idempotencyKey: `used-${i}` });
  }

  const results = await Promise.allSettled([
    reserveQuota(db, { user, idempotencyKey: "browser-a", inputText: "from a" }),
    reserveQuota(db, { user, idempotencyKey: "browser-b", inputText: "from b" }),
  ]);

  const accepted = results.filter((item) => item.status === "fulfilled");
  const blocked = results.filter(
    (item) => item.status === "rejected" && item.reason instanceof QuotaExceededError
  );
  assert.equal(accepted.length, 1);
  assert.equal(blocked.length, 1);
  assert.equal((await getQuota(db, user)).used, 10);
  assert.equal((await getQuota(db, user)).remaining, 0);
  await db.close();
});

test("额度变化会推给同一账号的所有订阅者", async () => {
  const { db, user } = await setup();
  const seen = [];
  const stopA = subscribeQuota(user.id, (quota) => seen.push(["a", quota.used, quota.remaining]));
  const stopB = subscribeQuota(user.id, (quota) => seen.push(["b", quota.used, quota.remaining]));

  await reserveQuota(db, { user, idempotencyKey: "push-1", inputText: "hello" });
  await refundQuota(db, { userId: user.id, idempotencyKey: "push-1" });

  stopA();
  stopB();
  assert.deepEqual(seen, [
    ["a", 1, 9],
    ["b", 1, 9],
    ["a", 0, 10],
    ["b", 0, 10],
  ]);
  await db.close();
});

test("pro user is not blocked by the free daily limit", async () => {
  const { db } = await setup();
  const user = { id: "user_pro", plan: "pro" };
  await insertUser(db, user.id, "pro");
  for (let i = 0; i < 12; i += 1) {
    await reserveQuota(db, { user, idempotencyKey: `p${i}`, inputText: `n${i}` });
    await chargeQuota(db, { userId: user.id, idempotencyKey: `p${i}` });
  }
  const quota = await getQuota(db, user);
  assert.equal(quota.unlimited, true);
  assert.equal(quota.used, 12);
  await db.close();
});
