import { Router } from "express";
import { requireString } from "../../core/validate.js";
import { asyncRoute } from "../middleware/error-handler.js";
import { DEMO_CODE, loginWithCode, parseAccount } from "../../domain/auth.js";
import { getQuota } from "../../domain/quota.js";

export function authRoutes(db) {
  const router = Router();

  /**
   * 不真正发短信或邮件。前端点"获取验证码"只是走一遍流程，
   * 验证码固定为 123456，避免接短信通道的成本。
   */
  router.post(
    "/auth/code",
    asyncRoute(async (req, res) => {
      const account = requireString(req.body?.account, "account", { max: 120 });
      parseAccount(account);
      res.json({ sent: true, demoCode: DEMO_CODE });
    })
  );

  router.post(
    "/auth/login",
    asyncRoute(async (req, res) => {
      const account = requireString(req.body?.account, "account", { max: 120 });
      const code = requireString(req.body?.code, "code", { max: 12 });
      const user = await loginWithCode(db, { account, code });
      req.session.userId = user.id;
      res.json({
        user: publicUser(user),
        quota: await getQuota(db, user),
      });
    })
  );

  router.post(
    "/auth/logout",
    asyncRoute(async (req, res) => {
      await new Promise((resolve, reject) => {
        req.session.destroy((error) => (error ? reject(error) : resolve()));
      });
      res.clearCookie("nota.sid");
      res.json({ ok: true });
    })
  );

  return router;
}

export function publicUser(user) {
  return {
    id: user.id,
    plan: user.plan,
    email: user.email || null,
    phone: user.phone || null,
  };
}
