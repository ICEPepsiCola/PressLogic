import { Router } from "express";
import { requireOneOf, requireString } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import { deleteInboxItem, listUserData } from "../../domain/inbox.js";

export function todoRoutes(db) {
  const router = Router();

  router.post(
    "/inbox/:type/:id/delete",
    asyncRoute(async (req, res) => {
      const type = requireOneOf(req.params.type, "type", ["reminder", "event"]);
      const itemId = requireString(req.params.id, "id", { max: 100 });
      const item = await deleteInboxItem(db, { userId: req.user.id, type, itemId });
      res.json({ item, inbox: await listUserData(db, req.user.id) });
    })
  );

  return router;
}
