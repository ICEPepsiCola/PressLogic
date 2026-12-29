import pg from "pg";
import { config } from "../config.js";
import { logger } from "../core/logger.js";
import { runMigrations } from "./migrations.js";

const { Pool } = pg;

let pool;
let singleton;

/**
 * PostgreSQL 访问层。
 *
 * 驱动用官方的 `pg`，连接池也是它自带的。业务代码拿到的是
 * get / all / run / exec / transaction，占位符继续写 `?`，
 * 这里换成 `$1`，这样领域 SQL 不用跟着驱动改一遍。
 */
export async function openDb() {
  const nextPool = new Pool({ connectionString: config.databaseUrl, max: 10 });
  nextPool.on("error", (error) => logger.error("postgres pool error", { error }));
  const db = wrap(nextPool);
  const ran = await runMigrations(db);
  if (ran.length) logger.info("migrations applied", { migrations: ran });
  return db;
}

export async function getDb() {
  if (!singleton) {
    singleton = await openDb();
    pool = singleton.pool;
  }
  return singleton;
}

export function getPool() {
  if (!pool) throw new Error("数据库还没打开");
  return pool;
}

export async function closeDb() {
  if (singleton?.pool) await singleton.pool.end();
  singleton = null;
  pool = null;
}

function wrap(client, { pooled = true } = {}) {
  const db = {
    pool: pooled ? client : null,
    async get(sql, params = []) {
      const { rows } = await client.query(toPg(sql), params);
      return rows[0];
    },
    async all(sql, params = []) {
      const { rows } = await client.query(toPg(sql), params);
      return rows;
    },
    async run(sql, params = []) {
      const result = await client.query(toPg(sql), params);
      return { changes: result.rowCount ?? 0 };
    },
    async exec(sql) {
      await client.query(sql);
    },
    async close() {
      if (pooled) await client.end();
    },
    /**
     * 事务里的查询必须走同一条连接，否则看不到未提交的写入，
     * 额度校验和入队也就不在同一个事务里。
     */
    async transaction(fn) {
      if (!pooled) return fn(db);
      const conn = await client.connect();
      const tx = wrap(conn, { pooled: false });
      try {
        await conn.query("BEGIN");
        const result = await fn(tx);
        await conn.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await conn.query("ROLLBACK");
        } catch {
          // 回滚失败时不要盖住原来的错误
        }
        throw error;
      } finally {
        conn.release();
      }
    },
  };
  return db;
}

function toPg(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}
