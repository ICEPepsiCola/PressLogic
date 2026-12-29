import { openDb } from "../src/infra/db.js";
import { nowIso } from "../src/core/ids.js";

export async function freshDb() {
  const db = await openDb();
  await db.exec(`
    TRUNCATE session, search_terms, search_documents, device_bindings, devices,
      notes, todos, reminders, events, job_stages, quota_ledger, jobs, users
    RESTART IDENTITY CASCADE
  `);
  return db;
}

export async function insertUser(db, id, plan = "free") {
  await db.run(`INSERT INTO users (id, plan, email, created_at) VALUES (?, ?, ?, ?)`, [
    id,
    plan,
    `${id}@example.com`,
    nowIso(),
  ]);
}
