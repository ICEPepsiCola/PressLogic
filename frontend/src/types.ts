export type Plan = "free" | "pro";

export type User = {
  id: string;
  plan: Plan;
  email: string | null;
  phone: string | null;
};

export type Quota = {
  plan: Plan;
  day: string;
  timeZone: string;
  limit: number | null;
  used: number;
  remaining: number | null;
  unlimited: boolean;
};

export type Note = {
  id: string;
  title: string;
  summary: string;
};

export type Reminder = {
  id: string;
  title: string;
  remind_at: string | null;
  note?: string | null;
};

export type CalendarEvent = {
  id: string;
  title: string;
  start_at: string | null;
};

export type PendingAction = {
  type: "event" | "reminder";
  id: string;
  title: string;
  at: string | null;
  atRaw: string | null;
  atResolved: boolean;
};

export type DueReminder = {
  id: string;
  title: string;
  remind_at: string | null;
  note?: string | null;
};

export type Inbox = {
  notes: Note[];
  reminders: Reminder[];
  events: CalendarEvent[];
  pendingActions: PendingAction[];
  dueReminders: DueReminder[];
};

export type Device = {
  id: string;
  serial: string;
  status: string;
};

export type TraceItem = {
  tool: string;
  arguments?: unknown;
  result?: { ok?: boolean };
};

export type JobResult = {
  note?: Note | null;
  reply?: string;
  trace?: TraceItem[];
};

export type Job = {
  id: string;
  status: string;
  error?: string | null;
  result?: JobResult | null;
};

export type MeResponse = {
  user: User;
  quota: Quota;
  llm: { ready: boolean };
  devices: Device[];
  inbox: Inbox;
  latestJob: Job | null;
};

export type JobResponse = {
  job: Job;
  quota?: Quota;
  inbox?: Inbox;
};

export type ProcessResponse = {
  replay: boolean;
  jobId: string;
  status: string;
  quota: Quota;
  result?: JobResult;
};

export type ApiErrorDetails = {
  retryable?: boolean;
  jobId?: string;
  quota?: Quota;
  duplicate?: boolean;
};
