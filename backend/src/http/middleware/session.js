import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { config } from "../../config.js";
import { getPool } from "../../infra/db.js";
import { UnauthorizedError } from "../../core/errors.js";
import { findUser } from "../../domain/auth.js";

const PgSession = connectPgSimple(session);

export function sessionMiddleware() {
  return session({
    store: new PgSession({
      pool: getPool(),
      tableName: "session",
      createTableIfMissing: false,
    }),
    name: "nota.sid",
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    },
  });
}

/** 已登录才放行。健康检查和登录接口挂在这之前。 */
export function requireUser(db) {
  return async function requireUserMiddleware(req, _res, next) {
    try {
      const user = await findUser(db, req.session?.userId);
      if (!user) throw new UnauthorizedError();
      req.user = user;
      req.log = req.log?.child({ userId: user.id }) || req.log;
      next();
    } catch (error) {
      next(error);
    }
  };
}
