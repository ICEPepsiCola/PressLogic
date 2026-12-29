import { Router } from "express";
import { requireString } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import {
  bindDevice,
  listDevicesForUser,
  pairingCodeFor,
  unbindDevice,
} from "../../domain/devices.js";

export function deviceRoutes(db) {
  const router = Router();

  router.get(
    "/devices",
    asyncRoute(async (req, res) => {
      res.json({ devices: await listDevicesForUser(db, req.user.id) });
    })
  );

  router.get("/devices/:serial/pairing-code", (req, res) => {
    const serial = requireString(req.params.serial, "serial", { max: 64 });
    res.json({ serial, pairingCode: pairingCodeFor(serial), simulated: true });
  });

  router.post(
    "/devices/bind",
    asyncRoute(async (req, res) => {
      const serial = requireString(req.body?.serial, "serial", { max: 64 });
      const pairingCode = requireString(req.body?.pairingCode, "pairingCode", { max: 16 });
      const result = await bindDevice(db, { serial, userId: req.user.id, pairingCode });
      const { device_token: _token, ...device } = result.device;
      res.json({ ...result, device, devices: await listDevicesForUser(db, req.user.id) });
    })
  );

  router.post(
    "/devices/:id/unbind",
    asyncRoute(async (req, res) => {
      const binding = await unbindDevice(db, { deviceId: req.params.id, userId: req.user.id });
      res.json({ binding, devices: await listDevicesForUser(db, req.user.id) });
    })
  );

  return router;
}
