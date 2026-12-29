import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiRequestError, errorMessage } from "./api";
import CapturePanel from "./components/CapturePanel";
import DevicePanel from "./components/DevicePanel";
import DueDialog from "./components/DueDialog";
import Header from "./components/Header";
import Inbox from "./components/Inbox";
import LoginPanel from "./components/LoginPanel";
import PendingList from "./components/PendingList";
import ResultPanel from "./components/ResultPanel";
import { useSpeech } from "./hooks/useSpeech";
import type {
  Device,
  DueReminder,
  Inbox as InboxData,
  Job,
  JobResult,
  MeResponse,
  PendingAction,
  ProcessResponse,
  Quota,
  User,
} from "./types";

const DUE_POLL_MS = 15_000;
const ME_POLL_MS = 2_000;
const SNOOZE_MS = 5 * 60 * 1000;

type FinalPayload = {
  job: Job;
  quota?: Quota | null;
  inbox?: InboxData | null;
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [inbox, setInbox] = useState<InboxData | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [banner, setBanner] = useState("");
  const [bannerWarn, setBannerWarn] = useState(false);

  const [account, setAccount] = useState("");
  const [code, setCode] = useState("");
  const [loginStatus, setLoginStatus] = useState("");

  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const [stageStatus, setStageStatus] = useState("");
  const [stageError, setStageError] = useState("");
  const [result, setResult] = useState<JobResult | null>(null);
  const [charged, setCharged] = useState(false);
  const [resultVisible, setResultVisible] = useState(false);
  const [confirmingAll, setConfirmingAll] = useState(false);

  const [deviceSerial, setDeviceSerial] = useState("NOTA-WOKWI-0001");
  const [devicePairing, setDevicePairing] = useState("");
  const [deviceStatus, setDeviceStatus] = useState("");

  const [dueOpen, setDueOpen] = useState(false);

  const currentJobIdRef = useRef<string | null>(null);
  const jobRunningRef = useRef(false);
  const streamRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const dueSnoozeUntilRef = useRef(0);
  const knownDueIdsRef = useRef(new Set<string>());
  const textRef = useRef<HTMLTextAreaElement>(null);

  const speech = useSpeech(setText);

  const pendingActions = inbox?.pendingActions || [];
  const dueReminders = inbox?.dueReminders || [];

  const applyDue = useCallback((items: DueReminder[]) => {
    const ids = items.map((item) => item.id);
    const hasNew = ids.some((id) => !knownDueIdsRef.current.has(id));
    knownDueIdsRef.current = new Set(ids);
    if (hasNew) dueSnoozeUntilRef.current = 0;
    if (!ids.length) setDueOpen(false);
    else if (Date.now() >= dueSnoozeUntilRef.current) setDueOpen(true);
  }, []);

  const applyInbox = useCallback(
    (nextInbox: InboxData | null | undefined) => {
      if (!nextInbox) return;
      setInbox(nextInbox);
      applyDue(nextInbox.dueReminders || []);
    },
    [applyDue]
  );

  const stopTracking = useCallback(() => {
    if (streamRef.current) streamRef.current.close();
    streamRef.current = null;
    if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    pollTimerRef.current = null;
  }, []);

  const hideResultIfIdle = useCallback(() => {
    if (!jobRunningRef.current) setResultVisible(false);
  }, []);

  const applyFinal = useCallback(
    (payload: FinalPayload) => {
      const job = payload.job;
      if (payload.quota) setQuota(payload.quota);
      setStageStatus(job.status);
      setStageError(job.error || "");
      setSubmitting(false);
      jobRunningRef.current = false;

      if (job.status === "failed") {
        setStatus(`处理失败：${job.error || "未知原因"}。本次没有扣次，可以重试。`);
        setCanRetry(true);
        setResultVisible(true);
        return;
      }

      setStatus("处理完成，请确认下面的内容。");
      setResult(job.result ?? null);
      setCharged(true);
      setResultVisible(true);
      if (payload.inbox) applyInbox(payload.inbox);
    },
    [applyInbox]
  );

  const pollJob = useCallback(
    (jobId: string) => {
      pollTimerRef.current = window.setTimeout(async () => {
        try {
          const data = await api<{ job: Job; quota?: Quota; inbox?: InboxData }>(`/api/jobs/${jobId}`);
          setStageStatus(data.job.status);
          setStageError(data.job.error || "");
          setResultVisible(true);
          if (data.job.status === "completed" || data.job.status === "failed") {
            applyFinal({ job: data.job, quota: data.quota, inbox: data.inbox });
            return;
          }
          pollJob(jobId);
        } catch (error) {
          setStatus(errorMessage(error));
          setSubmitting(false);
        }
      }, 600);
    },
    [applyFinal]
  );

  const track = useCallback(
    (jobId: string) => {
      stopTracking();
      const stream = new EventSource(`/api/jobs/${jobId}/stream`);
      streamRef.current = stream;
      stream.onmessage = (event) => {
        const payload = JSON.parse(event.data) as FinalPayload & {
          final?: boolean;
          status?: string;
          error?: string;
        };
        if (payload.final) {
          stopTracking();
          applyFinal(payload);
          return;
        }
        setStageStatus(payload.status || "");
        setStageError(payload.error || "");
        setResultVisible(true);
      };
      stream.onerror = () => {
        stopTracking();
        pollJob(jobId);
      };
    },
    [applyFinal, pollJob, stopTracking]
  );

  const maybeTrackDeviceJob = useCallback(
    (job: Job | null | undefined, nextInbox: InboxData | null = null) => {
      if (!job || job.id === currentJobIdRef.current) return;
      if (job.status === "completed" || job.status === "failed") {
        if (!currentJobIdRef.current) {
          currentJobIdRef.current = job.id;
          return;
        }
        currentJobIdRef.current = job.id;
        applyFinal({ job, quota: null, inbox: nextInbox });
        return;
      }
      currentJobIdRef.current = job.id;
      jobRunningRef.current = true;
      setStatus("仿真设备刚上传了一条，正在处理…");
      setStageStatus(job.status);
      setStageError(job.error || "");
      setResultVisible(true);
      track(job.id);
    },
    [applyFinal, track]
  );

  const showLogin = useCallback(
    (message?: string) => {
      setUser(null);
      setQuota(null);
      setInbox(null);
      setDevices([]);
      setBanner("");
      setLoginStatus(message || "");
      currentJobIdRef.current = null;
      jobRunningRef.current = false;
      knownDueIdsRef.current = new Set();
      dueSnoozeUntilRef.current = 0;
      setDueOpen(false);
      stopTracking();
    },
    [stopTracking]
  );

  const showApp = useCallback(
    (data: MeResponse) => {
      setUser(data.user);
      setQuota(data.quota);
      applyInbox(data.inbox);
      setDevices(data.devices || []);
      if (!jobRunningRef.current && !currentJobIdRef.current) setResultVisible(false);
      maybeTrackDeviceJob(data.latestJob, data.inbox);
      if (!data.llm.ready) {
        setBanner("还没有配置模型 API Key。复制 .env.example 为 .env，填入 Key 后重启服务。");
        setBannerWarn(true);
      } else {
        setBanner("");
        setBannerWarn(false);
      }
    },
    [applyInbox, maybeTrackDeviceJob]
  );

  const refresh = useCallback(async () => {
    try {
      const data = await api<MeResponse>("/api/me");
      showApp(data);
    } catch (error) {
      const message = errorMessage(error);
      showLogin(message === "请先登录" ? "" : message);
    } finally {
      setBooting(false);
    }
  }, [showApp, showLogin]);

  useEffect(() => {
    refresh();
    return () => stopTracking();
  }, [refresh, stopTracking]);

  useEffect(() => {
    if (!user) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const data = await api<{ dueReminders?: DueReminder[] }>("/api/reminders/due");
        const items = data.dueReminders || [];
        setInbox((current) => (current ? { ...current, dueReminders: items } : current));
        applyDue(items);
      } catch {
        // 轮询失败等下一轮
      }
    }, DUE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [user, applyDue]);

  useEffect(() => {
    if (!user) return undefined;

    const stream = new EventSource("/api/quota/stream");
    stream.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { quota?: Quota };
        if (payload.quota) setQuota(payload.quota);
      } catch {
        // 坏包丢掉，等下一条
      }
    };
    return () => stream.close();
  }, [user]);

  useEffect(() => {
    if (!user) return undefined;

    async function syncFromServer() {
      try {
        const data = await api<MeResponse>("/api/me");
        setQuota(data.quota);
        applyInbox(data.inbox);
        setDevices(data.devices || []);
        maybeTrackDeviceJob(data.latestJob);
      } catch {
        // 轮询失败时等下一轮
      }
    }

    const timer = window.setInterval(syncFromServer, ME_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncFromServer();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user, applyInbox, maybeTrackDeviceJob]);

  function fillSample(sample: string) {
    setText(sample);
    queueMicrotask(() => textRef.current?.focus());
  }

  async function requestCode() {
    setLoginStatus("");
    try {
      const data = await api<{ demoCode?: string }>("/api/auth/code", {
        method: "POST",
        body: { account: account.trim() },
      });
      setCode(data.demoCode || "123456");
      setLoginStatus("验证码已填入。演示环境固定为 123456。");
    } catch (error) {
      setLoginStatus(errorMessage(error));
    }
  }

  async function login() {
    setLoginStatus("");
    try {
      await api("/api/auth/login", {
        method: "POST",
        body: { account: account.trim(), code: code.trim() },
      });
      await refresh();
    } catch (error) {
      setLoginStatus(errorMessage(error));
    }
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST", body: {} });
    } catch {
      // 会话已失效也照样回到登录页
    }
    showLogin("");
  }

  async function togglePlan() {
    if (!user) return;
    const next = user.plan === "pro" ? "free" : "pro";
    try {
      const data = await api<{ user: User; quota: Quota }>("/api/plan", {
        method: "POST",
        body: { plan: next },
      });
      setUser(data.user);
      setQuota(data.quota);
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  async function submit() {
    const value = text.trim();
    if (!value) {
      setStatus("请先说话或输入文字。");
      return;
    }
    setSubmitting(true);
    setCanRetry(false);
    const idempotencyKey = crypto.randomUUID();
    try {
      const data = await api<ProcessResponse>("/api/process", {
        method: "POST",
        body: { text: value, idempotencyKey },
      });
      setQuota(data.quota);
      currentJobIdRef.current = data.jobId;
      if (data.status === "completed" && data.result) {
        setStatus("这是同一条请求的重放，没有重复扣次。");
        setStageStatus("completed");
        setResult(data.result);
        setCharged(false);
        setResultVisible(true);
        await refresh();
        setSubmitting(false);
        return;
      }
      setStatus("已入队，正在处理…");
      jobRunningRef.current = true;
      setStageStatus(data.status);
      setResultVisible(true);
      track(data.jobId);
    } catch (error) {
      setStatus(errorMessage(error));
      if (error instanceof ApiRequestError) {
        if (error.quota) setQuota(error.quota);
        if (error.details?.retryable && error.details.jobId) {
          currentJobIdRef.current = error.details.jobId;
          setCanRetry(true);
        }
      }
      setSubmitting(false);
    }
  }

  async function retry() {
    if (!currentJobIdRef.current) return;
    setCanRetry(false);
    setSubmitting(true);
    try {
      const data = await api<{ quota: Quota; status: string }>(
        `/api/jobs/${currentJobIdRef.current}/retry`,
        { method: "POST" }
      );
      setQuota(data.quota);
      setStatus("已重新入队。已经成功的阶段不会重跑，本次也不再扣次。");
      jobRunningRef.current = true;
      setStageStatus(data.status);
      setResultVisible(true);
      track(currentJobIdRef.current);
    } catch (error) {
      setStatus(errorMessage(error));
      setSubmitting(false);
    }
  }

  async function handlePending(action: PendingAction, act: "confirm" | "discard", force = false) {
    try {
      const data = await api<{ inbox: InboxData }>(`/api/actions/${action.type}/${action.id}/${act}`, {
        method: "POST",
        body: act === "confirm" ? { force } : {},
      });
      applyInbox(data.inbox);
      if (!(data.inbox.pendingActions || []).length) hideResultIfIdle();
    } catch (error) {
      if (act === "confirm" && error instanceof ApiRequestError && error.details?.duplicate) {
        if (window.confirm(errorMessage(error))) {
          await handlePending(action, "confirm", true);
        }
        return;
      }
      setStatus(errorMessage(error));
    }
  }

  async function confirmAll(force = false) {
    const allowDuplicate = force === true;
    setConfirmingAll(true);
    try {
      const data = await api<{
        inbox: InboxData;
        duplicates?: PendingAction[];
      }>("/api/actions/confirm-all", {
        method: "POST",
        body: { force: allowDuplicate },
      });
      applyInbox(data.inbox);
      if (!(data.inbox.pendingActions || []).length) hideResultIfIdle();
      if ((data.duplicates || []).length) {
        const titles = [...new Set((data.duplicates || []).map((item) => item.title))].join("、");
        if (window.confirm(`已经有相同的「${titles}」，仍要再确认一次吗？`)) {
          await confirmAll(true);
          return;
        }
        setStatus("重复的内容还留在待确认里，其余已经生效。");
        return;
      }
      setStatus("已全部确认，日程和提醒现在才真正生效。");
    } catch (error) {
      setStatus(errorMessage(error));
    } finally {
      setConfirmingAll(false);
    }
  }

  async function deleteInboxItem(type: "reminder" | "event", id: string) {
    try {
      const data = await api<{ inbox: InboxData }>(
        `/api/inbox/${type}/${encodeURIComponent(id)}/delete`,
        {
          method: "POST",
          body: {},
        }
      );
      applyInbox(data.inbox);
      setStatus("已从清单里删除。");
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  async function ackDue(id: string) {
    try {
      const data = await api<{ inbox: InboxData }>(`/api/reminders/${encodeURIComponent(id)}/ack`, {
        method: "POST",
        body: {},
      });
      applyInbox(data.inbox);
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  async function ackAllDue() {
    try {
      const data = await api<{ inbox: InboxData }>("/api/reminders/ack-all", {
        method: "POST",
        body: {},
      });
      applyInbox(data.inbox);
    } catch (error) {
      setStatus(errorMessage(error));
    }
  }

  function snoozeDue() {
    dueSnoozeUntilRef.current = Date.now() + SNOOZE_MS;
    setDueOpen(false);
  }

  async function fillPairingCode() {
    setDeviceStatus("");
    try {
      const data = await api<{ pairingCode: string }>(
        `/api/devices/${encodeURIComponent(deviceSerial.trim())}/pairing-code`
      );
      setDevicePairing(data.pairingCode);
      setDeviceStatus(`这台仿真设备的配对码是 ${data.pairingCode}。Wokwi 串口里也会打印同一组数字。`);
    } catch (error) {
      setDeviceStatus(errorMessage(error));
    }
  }

  async function bindDevice() {
    setDeviceStatus("");
    try {
      const data = await api<{ devices?: Device[] }>("/api/devices/bind", {
        method: "POST",
        body: { serial: deviceSerial.trim(), pairingCode: devicePairing.trim() },
      });
      setDevices(data.devices || []);
      setDeviceStatus("已绑定。回到 Wokwi 按住绿色按钮再松开，结果会出现在上面。");
    } catch (error) {
      setDeviceStatus(errorMessage(error));
    }
  }

  async function unbindDevice(id: string) {
    try {
      const data = await api<{ devices?: Device[] }>(`/api/devices/${encodeURIComponent(id)}/unbind`, {
        method: "POST",
        body: {},
      });
      setDevices(data.devices || []);
      setDeviceStatus("已解绑。仿真设备需要重新绑定后才能上传。");
    } catch (error) {
      setDeviceStatus(errorMessage(error));
    }
  }

  if (booting) {
    return (
      <div className="shell">
        <Header />
        <p className="hint">正在加载…</p>
      </div>
    );
  }

  return (
    <div className="shell">
      <Header
        user={user}
        quota={quota}
        plan={user?.plan}
        onTogglePlan={togglePlan}
        onLogout={logout}
      />

      {banner ? (
        <p className={`banner${bannerWarn ? " warn" : ""}`} role="status">
          {banner}
        </p>
      ) : null}

      {!user ? (
        <LoginPanel
          account={account}
          code={code}
          status={loginStatus}
          onAccountChange={setAccount}
          onCodeChange={setCode}
          onRequestCode={requestCode}
          onLogin={login}
        />
      ) : (
        <>
          <main>
            <CapturePanel
              text={text}
              listenState={speech.listenState}
              holding={speech.holding}
              speechSupported={speech.supported}
              status={status}
              submitting={submitting}
              canRetry={canRetry}
              textAreaRef={textRef}
              onTextChange={setText}
              onToggleTalk={speech.toggleTalk}
              onSubmit={submit}
              onFillSample={fillSample}
              onRetry={retry}
            />
            <PendingList
              actions={pendingActions}
              confirmingAll={confirmingAll}
              onConfirm={(action) => handlePending(action, "confirm")}
              onDiscard={(action) => handlePending(action, "discard")}
              onConfirmAll={() => {
                void confirmAll();
              }}
            />
            <ResultPanel
              visible={resultVisible}
              stageStatus={stageStatus}
              stageError={stageError}
              result={result}
              charged={charged}
            />
          </main>
          <Inbox inbox={inbox} onDelete={deleteInboxItem} onFillSample={fillSample} />
          <DevicePanel
            serial={deviceSerial}
            pairingCode={devicePairing}
            status={deviceStatus}
            devices={devices}
            onSerialChange={setDeviceSerial}
            onPairingChange={setDevicePairing}
            onFillPairing={fillPairingCode}
            onBind={bindDevice}
            onUnbind={unbindDevice}
          />
        </>
      )}

      <DueDialog
        items={dueReminders}
        open={dueOpen}
        onAck={ackDue}
        onAckAll={ackAllDue}
        onLater={snoozeDue}
      />
    </div>
  );
}
