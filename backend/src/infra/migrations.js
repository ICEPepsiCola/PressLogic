/**
 * 按序执行、只执行一次的迁移。
 *
 * 库换成 PostgreSQL 之后，schema 以当前最终形态一次建齐，
 * 不再回放 SQLite 时代那 8 步。以后改表继续往这个数组后面加。
 */

const migrations = [
  {
    name: "001_postgres_baseline",
    async up(db) {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          plan TEXT NOT NULL DEFAULT 'free',
          email TEXT UNIQUE,
          phone TEXT UNIQUE,
          created_at TEXT NOT NULL,
          CHECK (email IS NOT NULL OR phone IS NOT NULL)
        );

        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          idempotency_key TEXT NOT NULL,
          input_text TEXT NOT NULL,
          status TEXT NOT NULL,
          stage TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          result_json TEXT,
          error TEXT,
          queued_at TEXT,
          started_at TEXT,
          finished_at TEXT,
          dead_lettered_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE (user_id, idempotency_key)
        );

        CREATE INDEX IF NOT EXISTS idx_jobs_queued ON jobs(status, created_at);

        CREATE TABLE IF NOT EXISTS job_stages (
          id TEXT PRIMARY KEY,
          job_id TEXT NOT NULL REFERENCES jobs(id),
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          output_json TEXT,
          error TEXT,
          started_at TEXT,
          finished_at TEXT,
          UNIQUE (job_id, name)
        );

        CREATE TABLE IF NOT EXISTS quota_ledger (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          day TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          job_id TEXT NOT NULL,
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE (user_id, idempotency_key)
        );

        CREATE INDEX IF NOT EXISTS idx_quota_user_day ON quota_ledger(user_id, day, status);

        CREATE TABLE IF NOT EXISTS notes (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          job_id TEXT,
          device_binding_id TEXT,
          source TEXT NOT NULL DEFAULT 'app',
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          transcript TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS todos (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          job_id TEXT,
          device_binding_id TEXT,
          title TEXT NOT NULL,
          due_at TEXT,
          due_at_raw TEXT,
          due_at_resolved INTEGER NOT NULL DEFAULT 0,
          done INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'confirmed',
          confirmed_at TEXT,
          discarded_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS reminders (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          job_id TEXT,
          device_binding_id TEXT,
          title TEXT NOT NULL,
          remind_at TEXT NOT NULL,
          remind_at_raw TEXT,
          remind_at_resolved INTEGER NOT NULL DEFAULT 0,
          note TEXT,
          status TEXT NOT NULL DEFAULT 'confirmed',
          confirmed_at TEXT,
          discarded_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS events (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          job_id TEXT,
          device_binding_id TEXT,
          title TEXT NOT NULL,
          start_at TEXT NOT NULL,
          start_at_raw TEXT,
          start_at_resolved INTEGER NOT NULL DEFAULT 0,
          end_at TEXT,
          end_at_raw TEXT,
          attendees TEXT,
          status TEXT NOT NULL DEFAULT 'confirmed',
          confirmed_at TEXT,
          discarded_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_todos_status ON todos(user_id, status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_reminders_status ON reminders(user_id, status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_events_status ON events(user_id, status, created_at DESC);

        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY,
          serial TEXT NOT NULL UNIQUE,
          model TEXT NOT NULL DEFAULT 'nota-v1',
          firmware_version TEXT NOT NULL DEFAULT '0.1.0',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS device_bindings (
          id TEXT PRIMARY KEY,
          device_id TEXT NOT NULL REFERENCES devices(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          status TEXT NOT NULL DEFAULT 'active',
          bound_at TEXT NOT NULL,
          unbound_at TEXT,
          unbind_reason TEXT
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_device_active_binding
          ON device_bindings(device_id) WHERE status = 'active';
        CREATE INDEX IF NOT EXISTS idx_device_bindings_user ON device_bindings(user_id, status);

        CREATE TABLE IF NOT EXISTS search_documents (
          doc_key TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          doc_type TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          job_id TEXT,
          title TEXT NOT NULL DEFAULT '',
          body TEXT NOT NULL DEFAULT '',
          occurred_at TEXT NOT NULL,
          term_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_search_docs_user ON search_documents(user_id, occurred_at DESC);

        CREATE TABLE IF NOT EXISTS search_terms (
          doc_key TEXT NOT NULL,
          user_id TEXT NOT NULL,
          term TEXT NOT NULL,
          tf INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY (doc_key, term)
        );

        CREATE INDEX IF NOT EXISTS idx_search_terms_lookup ON search_terms(user_id, term);

        -- connect-pg-simple 的会话表。登录态存在这里，不放进 cookie 正文。
        CREATE TABLE IF NOT EXISTS session (
          sid VARCHAR NOT NULL PRIMARY KEY,
          sess JSON NOT NULL,
          expire TIMESTAMP(6) NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_session_expire ON session(expire);
      `);
    },
  },
  {
    name: "002_device_token",
    async up(db) {
      await db.exec(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_token TEXT`);
    },
  },
  {
    name: "003_reminder_fired",
    async up(db) {
      await db.exec(`
        ALTER TABLE reminders ADD COLUMN IF NOT EXISTS fired_at TEXT;
        ALTER TABLE reminders ADD COLUMN IF NOT EXISTS acked_at TEXT;
        CREATE INDEX IF NOT EXISTS idx_reminders_due
          ON reminders(status, fired_at, remind_at);
      `);
    },
  },
  {
    name: "004_drop_todos",
    async up(db) {
      const { indexDocument, removeDocument } = await import("../domain/search.js");
      await db.exec(`ALTER TABLE reminders ALTER COLUMN remind_at DROP NOT NULL`);

      const todos = await db.all(`SELECT * FROM todos`);
      for (const todo of todos) {
        const existing = await db.get(`SELECT id FROM reminders WHERE id = ?`, [todo.id]);
        if (!existing) {
          await db.run(
            `INSERT INTO reminders
               (id, user_id, job_id, device_binding_id, title, remind_at, remind_at_raw, remind_at_resolved,
                note, status, confirmed_at, discarded_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              todo.id,
              todo.user_id,
              todo.job_id,
              todo.device_binding_id,
              todo.title,
              todo.due_at || null,
              todo.due_at_raw || null,
              todo.due_at_resolved || 0,
              null,
              todo.status,
              todo.confirmed_at,
              todo.discarded_at,
              todo.created_at,
            ]
          );
        }
        await removeDocument(db, { docType: "todo", docId: todo.id });
        if (todo.status !== "discarded") {
          await indexDocument(db, {
            userId: todo.user_id,
            docType: "reminder",
            docId: todo.id,
            jobId: todo.job_id,
            title: todo.title,
            body: todo.due_at_raw || todo.due_at || "",
            occurredAt: todo.created_at,
          });
        }
      }
    },
  },
];

export async function runMigrations(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set((await db.all(`SELECT name FROM schema_migrations`)).map((row) => row.name));
  const ran = [];
  for (const migration of migrations) {
    if (applied.has(migration.name)) continue;
    await migration.up(db);
    await db.run(`INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`, [
      migration.name,
      new Date().toISOString(),
    ]);
    ran.push(migration.name);
  }
  return ran;
}
