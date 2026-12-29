import { nowIso } from "../core/ids.js";
import { resolveRange, resolveScheduleWindow } from "../core/datetime.js";

/**
 * 用户历史检索。
 *
 * 中文按 bigram 切，英文/数字按整词切，写入时建索引、检索时按命中词数排序。
 * PostgreSQL 自带的全文检索对中文要另装扩展，官方镜像里没有，
 * 所以倒排索引继续用这套通用分词，表放在同一个 Postgres 里。
 */

const DOC_TYPES = ["note", "reminder", "event"];

const COMMON_TERM_RATIO = 0.5;
const COMMON_TERM_MIN_DOCS = 5;

export function tokenize(text) {
  const counts = new Map();
  const normalized = String(text ?? "").toLowerCase();

  for (const match of normalized.matchAll(/[a-z0-9]+(?:[.\-_][a-z0-9]+)*/g)) {
    bump(counts, match[0]);
  }
  for (const run of normalized.match(/[\u4e00-\u9fa5]+/g) || []) {
    if (run.length === 1) {
      bump(counts, run);
      continue;
    }
    for (let i = 0; i + 1 < run.length; i += 1) bump(counts, run.slice(i, i + 2));
  }
  return counts;
}

function bump(counts, term) {
  counts.set(term, (counts.get(term) || 0) + 1);
}

export async function indexDocument(db, { userId, docType, docId, jobId = null, title = "", body = "", occurredAt }) {
  const docKey = `${docType}:${docId}`;
  const terms = tokenize(`${title} ${body}`);

  await db.run(`DELETE FROM search_terms WHERE doc_key = ?`, [docKey]);
  await db.run(
    `INSERT INTO search_documents
       (doc_key, user_id, doc_type, doc_id, job_id, title, body, occurred_at, term_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (doc_key) DO UPDATE SET
       title = excluded.title,
       body = excluded.body,
       occurred_at = excluded.occurred_at,
       term_count = excluded.term_count`,
    [docKey, userId, docType, docId, jobId, title, body, occurredAt || nowIso(), terms.size, nowIso()]
  );

  for (const [term, tf] of terms) {
    await db.run(
      `INSERT INTO search_terms (doc_key, user_id, term, tf) VALUES (?, ?, ?, ?)
       ON CONFLICT (doc_key, term) DO UPDATE SET tf = excluded.tf`,
      [docKey, userId, term, tf]
    );
  }
}

export async function removeDocument(db, { docType, docId }) {
  const docKey = `${docType}:${docId}`;
  await db.run(`DELETE FROM search_terms WHERE doc_key = ?`, [docKey]);
  await db.run(`DELETE FROM search_documents WHERE doc_key = ?`, [docKey]);
}

export async function search(db, { userId, query, excludeJobId = null, limit = 8, now = new Date() }) {
  const text = String(query ?? "").trim();
  const range = resolveRange(text, { now });
  const terms = await selectTerms(db, userId, text);

  if (!terms.length) {
    return { query: text, terms: [], range, hits: [] };
  }

  const placeholders = terms.map(() => "?").join(", ");
  const conditions = [`t.user_id = ?`, `t.term IN (${placeholders})`];
  const binds = [userId, ...terms];

  if (range) {
    conditions.push(`d.occurred_at BETWEEN ? AND ?`);
    binds.push(range.from, range.to);
  }
  if (excludeJobId) {
    conditions.push(`COALESCE(d.job_id, '') != ?`);
    binds.push(excludeJobId);
  }

  const rows = await db.all(
    `SELECT d.doc_type, d.doc_id, d.title, d.body, d.occurred_at,
            COUNT(DISTINCT t.term) AS matched_terms,
            SUM(t.tf) AS term_hits
       FROM search_terms t
       JOIN search_documents d ON d.doc_key = t.doc_key
      WHERE ${conditions.join(" AND ")}
      GROUP BY d.doc_key, d.doc_type, d.doc_id, d.title, d.body, d.occurred_at
      ORDER BY matched_terms DESC, term_hits DESC, d.occurred_at DESC
      LIMIT ?`,
    [...binds, limit]
  );

  const hits = rows.map((row) => ({
    type: row.doc_type,
    id: row.doc_id,
    title: row.title,
    body: row.body,
    occurredAt: row.occurred_at,
    score: { matchedTerms: Number(row.matched_terms), termHits: Number(row.term_hits) },
  }));

  return {
    query: text,
    terms,
    range,
    hits: await attachSchedule(db, hits),
  };
}

export async function searchSchedule(db, { userId, query, excludeJobId = null, now = new Date() }) {
  const window = resolveScheduleWindow(query, { now });
  if (!window) return null;

  const hits = [];
  const reminderSql = excludeJobId
    ? `SELECT id, title, remind_at, remind_at_raw, COALESCE(note, remind_at_raw, '') AS body
         FROM reminders
        WHERE user_id = ? AND status != 'discarded' AND remind_at_resolved = 1
          AND remind_at BETWEEN ? AND ? AND COALESCE(job_id, '') != ?
        ORDER BY remind_at ASC`
    : `SELECT id, title, remind_at, remind_at_raw, COALESCE(note, remind_at_raw, '') AS body
         FROM reminders
        WHERE user_id = ? AND status != 'discarded' AND remind_at_resolved = 1
          AND remind_at BETWEEN ? AND ?
        ORDER BY remind_at ASC`;
  const eventSql = excludeJobId
    ? `SELECT id, title, start_at, start_at_raw, COALESCE(attendees, start_at_raw, '') AS body
         FROM events
        WHERE user_id = ? AND status != 'discarded' AND start_at_resolved = 1
          AND start_at BETWEEN ? AND ? AND COALESCE(job_id, '') != ?
        ORDER BY start_at ASC`
    : `SELECT id, title, start_at, start_at_raw, COALESCE(attendees, start_at_raw, '') AS body
         FROM events
        WHERE user_id = ? AND status != 'discarded' AND start_at_resolved = 1
          AND start_at BETWEEN ? AND ?
        ORDER BY start_at ASC`;

  const reminderBinds = excludeJobId
    ? [userId, window.from, window.to, excludeJobId]
    : [userId, window.from, window.to];
  const eventBinds = excludeJobId
    ? [userId, window.from, window.to, excludeJobId]
    : [userId, window.from, window.to];

  for (const row of await db.all(reminderSql, reminderBinds)) {
    hits.push({
      type: "reminder",
      id: row.id,
      title: row.title,
      body: row.body,
      when: row.remind_at,
      whenRaw: row.remind_at_raw,
    });
  }
  for (const row of await db.all(eventSql, eventBinds)) {
    hits.push({
      type: "event",
      id: row.id,
      title: row.title,
      body: row.body,
      when: row.start_at,
      whenRaw: row.start_at_raw,
    });
  }

  hits.sort((a, b) => String(a.when).localeCompare(String(b.when)));
  return { query: String(query ?? "").trim(), terms: [], range: window, hits };
}

async function attachSchedule(db, hits) {
  for (const hit of hits) {
    if (hit.type === "reminder") {
      const row = await db.get(`SELECT remind_at, remind_at_raw FROM reminders WHERE id = ?`, [hit.id]);
      hit.when = row?.remind_at || null;
      hit.whenRaw = row?.remind_at_raw || null;
    } else if (hit.type === "event") {
      const row = await db.get(`SELECT start_at, start_at_raw FROM events WHERE id = ?`, [hit.id]);
      hit.when = row?.start_at || null;
      hit.whenRaw = row?.start_at_raw || null;
    }
  }
  return hits;
}

async function selectTerms(db, userId, text) {
  const all = [...tokenize(text).keys()];
  if (!all.length) return [];

  const total = Number(
    (await db.get(`SELECT COUNT(*) AS n FROM search_documents WHERE user_id = ?`, [userId]))?.n || 0
  );
  if (total < COMMON_TERM_MIN_DOCS) return all;

  const placeholders = all.map(() => "?").join(", ");
  const dfRows = await db.all(
    `SELECT term, COUNT(*) AS df FROM search_terms
      WHERE user_id = ? AND term IN (${placeholders})
      GROUP BY term`,
    [userId, ...all]
  );
  const df = new Map(dfRows.map((row) => [row.term, Number(row.df)]));

  const selective = all.filter((term) => (df.get(term) || 0) / total <= COMMON_TERM_RATIO);
  return selective.length ? selective : all;
}

export async function ensureSearchIndex(db) {
  const indexed = Number((await db.get(`SELECT COUNT(*) AS n FROM search_documents`))?.n || 0);
  if (indexed > 0) return 0;

  const sources = {
    note: `SELECT id, user_id, job_id, title, summary AS body, created_at FROM notes`,
    reminder: `SELECT id, user_id, job_id, title, COALESCE(note, remind_at_raw, '') AS body, created_at FROM reminders WHERE status <> 'discarded'`,
    event: `SELECT id, user_id, job_id, title, COALESCE(attendees, '') AS body, created_at FROM events WHERE status <> 'discarded'`,
  };

  let count = 0;
  for (const docType of DOC_TYPES) {
    for (const row of await db.all(sources[docType])) {
      await indexDocument(db, {
        userId: row.user_id,
        docType,
        docId: row.id,
        jobId: row.job_id,
        title: row.title,
        body: row.body,
        occurredAt: row.created_at,
      });
      count += 1;
    }
  }
  return count;
}
