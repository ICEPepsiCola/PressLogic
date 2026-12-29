import { id, nowIso, fingerprint } from "../core/ids.js";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "../core/errors.js";

export const BindingStatus = {
  ACTIVE: "active",
  RELEASED: "released",
};

export function pairingCodeFor(serial) {
  const digest = fingerprint("nota-pairing", serial);
  return String(parseInt(digest.slice(0, 8), 16) % 1_000_000).padStart(6, "0");
}

export async function registerDevice(db, { serial, model = "nota-v1", firmwareVersion = "0.1.0" }) {
  const existing = await db.get(`SELECT * FROM devices WHERE serial = ?`, [serial]);
  if (existing) return existing;
  const deviceId = id("dev");
  await db.run(`INSERT INTO devices (id, serial, model, firmware_version, created_at) VALUES (?, ?, ?, ?, ?)`, [
    deviceId,
    serial,
    model,
    firmwareVersion,
    nowIso(),
  ]);
  return db.get(`SELECT * FROM devices WHERE id = ?`, [deviceId]);
}

export async function bindDevice(db, { serial, userId, pairingCode }) {
  if (pairingCode !== pairingCodeFor(serial)) {
    throw new ValidationError("配对码不匹配，请确认设备上播报的 6 位配对码", { field: "pairingCode" });
  }

  return db.transaction(async (tx) => {
    const device = await registerDevice(tx, { serial });
    const active = await activeBindingForDevice(tx, device.id);

    if (active && active.user_id === userId) {
      let current = device;
      if (!current.device_token) {
        const token = id("dtok");
        await tx.run(`UPDATE devices SET device_token = ? WHERE id = ?`, [token, device.id]);
        current = await tx.get(`SELECT * FROM devices WHERE id = ?`, [device.id]);
      }
      return { device: current, binding: active, created: false };
    }
    if (active) {
      throw new ConflictError("这台设备仍绑定在另一个账号上，请先由原主人解绑或在设备上恢复出厂设置");
    }

    const bindingId = id("bind");
    await tx.run(`INSERT INTO device_bindings (id, device_id, user_id, status, bound_at) VALUES (?, ?, ?, ?, ?)`, [
      bindingId,
      device.id,
      userId,
      BindingStatus.ACTIVE,
      nowIso(),
    ]);
    const token = id("dtok");
    await tx.run(`UPDATE devices SET device_token = ? WHERE id = ?`, [token, device.id]);

    return {
      device: await tx.get(`SELECT * FROM devices WHERE id = ?`, [device.id]),
      binding: await tx.get(`SELECT * FROM device_bindings WHERE id = ?`, [bindingId]),
      created: true,
    };
  });
}

/** 仿真设备上电后先报到，网页和固件都能拿到同一份配对码。 */
export async function announceDevice(db, { serial, firmwareVersion = "0.1.0" }) {
  const device = await registerDevice(db, { serial, firmwareVersion });
  const binding = await activeBindingForDevice(db, device.id);
  return {
    serial: device.serial,
    pairingCode: pairingCodeFor(device.serial),
    bound: Boolean(binding),
    firmwareVersion: device.firmware_version,
  };
}

export async function deviceSession(db, { serial, pairingCode }) {
  if (pairingCode !== pairingCodeFor(serial)) {
    throw new ValidationError("配对码不匹配，请确认设备上播报的 6 位配对码", { field: "pairingCode" });
  }
  const device = await registerDevice(db, { serial });
  const binding = await activeBindingForDevice(db, device.id);
  return {
    serial: device.serial,
    bound: Boolean(binding),
    token: binding ? device.device_token : null,
  };
}

export async function authenticateDevice(db, { serial, token }) {
  const device = await db.get(`SELECT * FROM devices WHERE serial = ?`, [serial]);
  if (!device || !token || device.device_token !== token) {
    throw new UnauthorizedError("设备未绑定或凭证已失效");
  }
  const binding = await activeBindingForDevice(db, device.id);
  if (!binding) throw new UnauthorizedError("设备未绑定或凭证已失效");
  const user = await db.get(`SELECT * FROM users WHERE id = ?`, [binding.user_id]);
  if (!user) throw new UnauthorizedError("设备未绑定或凭证已失效");
  return { device, binding, user };
}

export async function unbindDevice(db, { deviceId, userId, reason = "user_unbind" }) {
  const binding = await activeBindingForDevice(db, deviceId);
  if (!binding || binding.user_id !== userId) {
    throw new NotFoundError("没有找到这台设备的生效绑定");
  }
  await db.run(`UPDATE device_bindings SET status = ?, unbound_at = ?, unbind_reason = ? WHERE id = ?`, [
    BindingStatus.RELEASED,
    nowIso(),
    reason,
    binding.id,
  ]);
  await db.run(`UPDATE devices SET device_token = NULL WHERE id = ?`, [deviceId]);
  return db.get(`SELECT * FROM device_bindings WHERE id = ?`, [binding.id]);
}

export async function activeBindingForDevice(db, deviceId) {
  return db.get(`SELECT * FROM device_bindings WHERE device_id = ? AND status = ?`, [
    deviceId,
    BindingStatus.ACTIVE,
  ]);
}

export async function activeBindingForUser(db, userId) {
  return db.get(
    `SELECT b.*, d.serial, d.model, d.firmware_version
       FROM device_bindings b JOIN devices d ON d.id = b.device_id
      WHERE b.user_id = ? AND b.status = ?
      ORDER BY b.bound_at DESC LIMIT 1`,
    [userId, BindingStatus.ACTIVE]
  );
}

export async function listDevicesForUser(db, userId) {
  return db.all(
    `SELECT d.id, d.serial, d.model, d.firmware_version, b.status, b.bound_at, b.unbound_at
       FROM device_bindings b JOIN devices d ON d.id = b.device_id
      WHERE b.user_id = ?
      ORDER BY b.bound_at DESC`,
    [userId]
  );
}
