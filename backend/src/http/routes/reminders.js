import { Router } from "express";
import { requireString } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import { ackAllReminders, ackReminder, listDueReminders } from "../../domain/reminders.js";
import { listUserData } from "../../domain/inbox.js";

export function reminderRoutes(db) {
  const router = Router();

  /** 页面轮询这个，比整份 /me 轻得多 */
  router.get(
    "/reminders/due",
    asyncRoute(async (req, res) => {
      res.json({ dueReminders: await listDueReminders(db, req.user.id) });
    })
  );

  router.post(
    "/reminders/:id/ack",
    asyncRoute(async (req, res) => {
      const reminderId = requireString(req.params.id, "id", { max: 100 });
      await ackReminder(db, { userId: req.user.id, reminderId });
      res.json({ inbox: await listUserData(db, req.user.id) });
    })
  );

  router.post(
    "/reminders/ack-all",
    asyncRoute(async (req, res) => {
      const acked = await ackAllReminders(db, { userId: req.user.id });
      res.json({ acked: acked.length, inbox: await listUserData(db, req.user.id) });
    })
  );

  return router;
}
