import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 证明额度在真实使用环境下仍然准确。
 *
 * 跑的是真实 HTTP 服务（含异步队列），不是直接调函数，所以覆盖到了
 * 并发、重传、异步落账这几种真实情况。处理走真实模型，所以要先配好 .env 里的 Key。
 *
 * 要证明四件事：
 * 1. 同一条录音重传只扣一次；
 * 2. Free 用户当天第 11 次起被拒；
 * 3. 20 个并发请求恰好只有 10 个被接受；
 * 4. 异步处理完成后，账本里每条录音只有一行、且都是 charged。
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 服务从 backend/ 启动；.env 仍在仓库根目录，由 config.js 向上查找。
const port = 3791;

const child = spawn(process.execPath, ["src/index.js"], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    LOG_LEVEL: "silent",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let ready = false;
child.stdout.on("data", (buf) => {
  if (buf.toString().includes("Nota running")) ready = true;
});
child.stderr.on("data", (buf) => process.stderr.write(buf));

await waitFor(() => ready, 8000);

const cookies = {};

try {
  await login("main", "quota-main@example.com");
  await login("concurrent", "quota-concurrent@example.com");

  // 1. 同一条录音提交两次
  const first = await processOnce("同一条录音", "same-recording", "main");
  await waitForJob(first.body.jobId, "main");
  const second = await processOnce("同一条录音", "same-recording", "main");

  // 2. 再提交 12 条不同的录音：应当只有 9 条还能进来
  const unique = [];
  for (let i = 0; i < 12; i += 1) {
    unique.push(await processOnce(`独立请求 ${i}`, `unique-${i}`, "main"));
  }
  const acceptedUnique = unique.filter((item) => item.status === 202).length;
  const blockedUnique = unique.filter((item) => item.status === 429).length;

  // 等队列把已接受的都跑完，再看账本——这一步才能验证异步落账是否正确
  await waitForAllJobs("main");
  const mainQuota = (await api("/api/me", { userKey: "main" })).body.quota;
  const mainLedger = (await api("/api/quota/ledger", { userKey: "main" })).body.ledger;

  // 3. 20 个并发
  const concurrent = await Promise.all(
    Array.from({ length: 20 }, (_, i) => processOnce(`并发 ${i}`, `concurrent-${i}`, "concurrent"))
  );
  const concurrentAccepted = concurrent.filter((item) => item.status === 202).length;
  const concurrentBlocked = concurrent.filter((item) => item.status === 429).length;
  await waitForAllJobs("concurrent");
  const concurrentQuota = (await api("/api/me", { userKey: "concurrent" })).body.quota;

  const chargedRows = mainLedger.filter((row) => row.status === "charged").length;
  const duplicateKeys = mainLedger.length - new Set(mainLedger.map((row) => row.idempotency_key)).size;

  const report = {
    sameRecording: {
      firstStatus: first.status,
      secondStatus: second.status,
      secondWasReplay: second.body?.replay,
      sameJobId: first.body?.jobId === second.body?.jobId,
    },
    twelveMoreUniqueRequests: { acceptedUnique, blockedUnique, used: mainQuota.used },
    ledgerAfterAsyncCompletion: {
      rows: mainLedger.length,
      charged: chargedRows,
      duplicateIdempotencyKeys: duplicateKeys,
    },
    concurrentTwenty: {
      accepted: concurrentAccepted,
      blocked: concurrentBlocked,
      used: concurrentQuota.used,
    },
  };

  console.log(JSON.stringify(report, null, 2));

  if (first.status !== 202 || !first.body?.jobId) {
    throw new Error("first recording should be accepted and return a jobId");
  }
  if (second.status !== 200 || second.body?.replay !== true || second.body?.charged !== false) {
    throw new Error("same recording retry should replay without charging again");
  }
  if (second.body?.jobId !== first.body?.jobId) {
    throw new Error("same idempotency key must map to the same job");
  }
  if (acceptedUnique !== 9 || blockedUnique !== 3) {
    throw new Error(
      `after 1 charged request, 12 new ones should yield 9 accepted and 3 blocked, got ${acceptedUnique}/${blockedUnique}`
    );
  }
  if (mainQuota.used !== 10) {
    throw new Error(`main user used should be 10, got ${mainQuota.used}`);
  }
  if (mainLedger.length !== 10 || chargedRows !== 10) {
    throw new Error(
      `ledger should hold exactly 10 charged rows after async completion, got ${mainLedger.length} rows / ${chargedRows} charged`
    );
  }
  if (duplicateKeys !== 0) {
    throw new Error("an idempotency key must never appear twice in the ledger");
  }
  if (concurrentAccepted !== 10 || concurrentBlocked !== 10 || concurrentQuota.used !== 10) {
    throw new Error("20 concurrent requests must accept exactly 10");
  }
  console.log("QUOTA_PROOF_PASSED");
} finally {
  child.kill("SIGTERM");
}

async function processOnce(text, idempotencyKey, userKey) {
  return api("/api/process", { method: "POST", body: { text, idempotencyKey }, userKey });
}

async function waitForJob(jobId, userKey) {
  let last;
  await waitFor(async () => {
    last = await api(`/api/jobs/${jobId}`, { userKey });
    return ["completed", "failed"].includes(last.body?.job?.status);
  }, 60_000);
  if (last.body?.job?.status !== "completed") {
    throw new Error(`job ${jobId} ended as ${last.body?.job?.status}: ${last.body?.job?.error}`);
  }
  return last.body.job;
}

/** 等到该用户账本里没有还处于 reserved 的行，说明队列已经把活干完 */
async function waitForAllJobs(userKey) {
  await waitFor(async () => {
    const { body } = await api("/api/quota/ledger", { userKey });
    return (body.ledger || []).every((row) => row.status !== "reserved");
  }, 180_000);
}

async function login(userKey, account) {
  const result = await api("/api/auth/login", {
    method: "POST",
    body: { account, code: "123456" },
    userKey,
  });
  if (result.status !== 200) throw new Error(`login failed for ${account}: ${result.body?.error}`);
}

async function api(url, options = {}) {
  const userKey = options.userKey || "main";
  const headers = { "Content-Type": "application/json" };
  if (cookies[userKey]) headers.cookie = cookies[userKey];
  const response = await fetch(`http://127.0.0.1:${port}${url}`, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const setCookies = response.headers.getSetCookie?.() || [];
  if (setCookies.length) {
    cookies[userKey] = setCookies.map((item) => item.split(";")[0]).join("; ");
  }
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

function waitFor(fn, timeout) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        if (await fn()) return resolve();
      } catch (error) {
        return reject(error);
      }
      if (Date.now() - start > timeout) return reject(new Error("timed out waiting for condition"));
      setTimeout(tick, 50);
    };
    tick();
  });
}
