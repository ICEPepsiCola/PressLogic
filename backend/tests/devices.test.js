import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import {
  activeBindingForUser,
  bindDevice,
  pairingCodeFor,
  unbindDevice,
} from "../src/domain/devices.js";
import { ConflictError, ValidationError } from "../src/core/errors.js";

const SERIAL = "NOTA-TEST-0001";

async function setup() {
  const db = await freshDb();
  await insertUser(db, "owner");
  await insertUser(db, "buyer");
  return db;
}

test("配对码不对就不能绑定", async () => {
  const db = await setup();
  await assert.rejects(
    () => bindDevice(db, { serial: SERIAL, userId: "owner", pairingCode: "000000" }),
    ValidationError
  );
  await db.close();
});

test("配对码正确时绑定成功", async () => {
  const db = await setup();
  const { binding } = await bindDevice(db, {
    serial: SERIAL,
    userId: "owner",
    pairingCode: pairingCodeFor(SERIAL),
  });
  assert.equal(binding.status, "active");
  assert.equal((await activeBindingForUser(db, "owner")).serial, SERIAL);
  await db.close();
});

test("设备已被他人绑定时不允许抢绑", async () => {
  const db = await setup();
  await bindDevice(db, { serial: SERIAL, userId: "owner", pairingCode: pairingCodeFor(SERIAL) });
  await assert.rejects(
    () => bindDevice(db, { serial: SERIAL, userId: "buyer", pairingCode: pairingCodeFor(SERIAL) }),
    ConflictError
  );
  await db.close();
});

test("重复绑定同一个账号是幂等的", async () => {
  const db = await setup();
  const first = await bindDevice(db, { serial: SERIAL, userId: "owner", pairingCode: pairingCodeFor(SERIAL) });
  const second = await bindDevice(db, { serial: SERIAL, userId: "owner", pairingCode: pairingCodeFor(SERIAL) });
  assert.equal(second.created, false);
  assert.equal(second.binding.id, first.binding.id);
  await db.close();
});

test("设备转卖：解绑后新主人能绑，且拿到的是另一条绑定", async () => {
  const db = await setup();
  const original = await bindDevice(db, {
    serial: SERIAL,
    userId: "owner",
    pairingCode: pairingCodeFor(SERIAL),
  });

  await unbindDevice(db, { deviceId: original.device.id, userId: "owner", reason: "resold" });

  const resold = await bindDevice(db, {
    serial: SERIAL,
    userId: "buyer",
    pairingCode: pairingCodeFor(SERIAL),
  });

  assert.equal(resold.device.id, original.device.id);
  assert.notEqual(resold.binding.id, original.binding.id);
  assert.equal(await activeBindingForUser(db, "owner"), undefined);
  assert.equal((await activeBindingForUser(db, "buyer")).id, resold.binding.id);
  await db.close();
});
