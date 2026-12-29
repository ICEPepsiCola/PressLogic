import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/infra/db.js";
import { runAgent } from "../src/agent/index.js";
import { nowIso } from "../src/core/ids.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cases = JSON.parse(fs.readFileSync(path.join(root, "eval/cases.json"), "utf8"));
const db = await openDb();
await db.exec(`
  TRUNCATE session, search_terms, search_documents, device_bindings, devices,
    notes, todos, reminders, events, job_stages, quota_ledger, jobs, users
  RESTART IDENTITY CASCADE
`);
await db.run(`INSERT INTO users (id, plan, email, created_at) VALUES (?, 'free', ?, ?)`, [
  "eval_user",
  "eval@example.com",
  nowIso(),
]);

let passed = 0;
for (const item of cases) {
  if (item.seed) {
    await runAgent(db, { userId: "eval_user", jobId: `seed_${item.id}`, inputText: item.seed });
  }
  const result = await runAgent(db, {
    userId: "eval_user",
    jobId: `case_${item.id}`,
    inputText: item.input,
  });
  const tools = new Set(result.trace.map((step) => step.tool));
  const missing = (item.expectTools || []).filter((name) => !tools.has(name));
  const unexpected = (item.forbidTools || []).filter((name) => tools.has(name));
  const replyOk = item.expectReplyIncludes
    ? String(result.reply).includes(item.expectReplyIncludes) || JSON.stringify(result).includes(item.expectReplyIncludes)
    : true;
  const ok = missing.length === 0 && unexpected.length === 0 && replyOk;
  if (ok) passed += 1;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${item.id} tools=${[...tools].join(",")} missing=${missing.join(",") || "-"} unexpected=${unexpected.join(",") || "-"}`
  );
}

console.log(`EVAL ${passed}/${cases.length}`);
await db.close();
if (passed !== cases.length) process.exit(1);
