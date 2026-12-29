import { Router } from "express";
import { requireOneOf, requireString } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import {
  ACTION_TYPES,
  confirmAction,
  confirmAllPending,
  confirmJobActions,
  discardAction,
  listPendingActions,
} from "../../domain/actions.js";
import { listUserData } from "../../domain/inbox.js";

export function actionRoutes(db) {
  const router = Router();

  router.get(
    "/actions/pending",
    asyncRoute(async (req, res) => {
      res.json({ pendingActions: await listPendingActions(db, req.user.id) });
    })
  );

  router.post(
    "/actions/:type/:id/confirm",
    asyncRoute(async (req, res) => {
      const type = requireOneOf(req.params.type, "type", ACTION_TYPES);
      const actionId = requireString(req.params.id, "id", { max: 100 });
      const action = await confirmAction(db, {
        userId: req.user.id,
        type,
        actionId,
        force: Boolean(req.body?.force),
      });
      res.json({ action, inbox: await listUserData(db, req.user.id) });
    })
  );

  router.post(
    "/actions/:type/:id/discard",
    asyncRoute(async (req, res) => {
      const type = requireOneOf(req.params.type, "type", ACTION_TYPES);
      const actionId = requireString(req.params.id, "id", { max: 100 });
      const action = await discardAction(db, { userId: req.user.id, type, actionId });
      res.json({ action, inbox: await listUserData(db, req.user.id) });
    })
  );

  router.post(
    "/actions/confirm-all",
    asyncRoute(async (req, res) => {
      const result = await confirmAllPending(db, {
        userId: req.user.id,
        force: Boolean(req.body?.force),
      });
      res.json({ ...result, inbox: await listUserData(db, req.user.id) });
    })
  );

  router.post(
    "/jobs/:id/confirm-all",
    asyncRoute(async (req, res) => {
      const result = await confirmJobActions(db, {
        userId: req.user.id,
        jobId: req.params.id,
        force: Boolean(req.body?.force),
      });
      res.json({ ...result, confirmed: result.confirmed, inbox: await listUserData(db, req.user.id) });
    })
  );

  return router;
}
