import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, insertUser } from "./helpers.js";
import {
  announceDevice,
  authenticateDevice,
  bindDevice,
  deviceSession,
  pairingCodeFor,
  unbindDevice,
} from "../src/domain/devices.js";
import { UnauthorizedError, ValidationError } from "../src/core/errors.js";

const SERIAL = "NOTA-WOKWI-0001";

async function setup() {
  const db = await freshDb();
  await insertUser(db, "owner");
  return db;
}

test("设备上线后能拿到配对码，绑定前没有 token", async () => {
  const db = await setup();
  const announced = await announceDevice(db, { serial: SERIAL });
  assert.equal(announced.serial, SERIAL);
  assert.equal(announced.pairingCode, pairingCodeFor(SERIAL));
  assert.equal(announced.bound, false);

  const session = await deviceSession(db, { serial: SERIAL, pairingCode: pairingCodeFor(SERIAL) });
  assert.equal(session.bound, false);
  assert.equal(session.token, null);
  await db.close();
});

test("绑定后设备能拿到 token，解绑后 token 失效", async () => {
  const db = await setup();
  await announceDevice(db, { serial: SERIAL });
  const bound = await bindDevice(db, {
    serial: SERIAL,
    userId: "owner",
    pairingCode: pairingCodeFor(SERIAL),
  });
  assert.ok(bound.device.device_token);

  const session = await deviceSession(db, { serial: SERIAL, pairingCode: pairingCodeFor(SERIAL) });
  assert.equal(session.bound, true);
  assert.equal(session.token, bound.device.device_token);

  const auth = await authenticateDevice(db, { serial: SERIAL, token: session.token });
  assert.equal(auth.user.id, "owner");

  await unbindDevice(db, { deviceId: bound.device.id, userId: "owner" });
  await assert.rejects(
    () => authenticateDevice(db, { serial: SERIAL, token: session.token }),
    UnauthorizedError
  );
  await db.close();
});

test("配对码不对时设备拿不到会话", async () => {
  const db = await setup();
  await announceDevice(db, { serial: SERIAL });
  await assert.rejects(
    () => deviceSession(db, { serial: SERIAL, pairingCode: "000000" }),
    ValidationError
  );
  await db.close();
});
