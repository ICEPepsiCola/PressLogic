export const ACTION_LABEL = { event: "日程", reminder: "提醒" } as const;

export const SAMPLE_DEFAULT = "下周三下午约张总吃饭，提前一天提醒我，并准备合同要点。";
export const SAMPLE_REMIND = "明天下午三点交房租";

export const STAGE_FLOW = [
  { status: "transcribing", label: "转写" },
  { status: "agent_processing", label: "AI 处理" },
] as const;

export type StageRow = {
  status: string;
  label: string;
  cls: string;
  note: string;
};

/** 后端存的是 ISO 绝对时间；解析失败的那些存的是用户原话，原样显示 */
export function formatTime(value: string | null | undefined): string {
  if (!value) return "未设置时间";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function stageRows(status: string, error: string): StageRow[] {
  const order = ["queued", ...STAGE_FLOW.map((item) => item.status), "completed"];
  const currentIndex = order.indexOf(status);
  const rows: StageRow[] = [{ status: "queued", label: "入队" }, ...STAGE_FLOW].map((row) => {
    const index = order.indexOf(row.status);
    let cls = "";
    let note = "等待中";
    if (status === "failed" && row.status === status) cls = "failed";
    if (index < currentIndex || status === "completed") {
      cls = "done";
      note = "完成";
    } else if (index === currentIndex) {
      cls = "active";
      note = "进行中";
    }
    return { ...row, cls, note };
  });
  if (status === "failed") {
    rows.push({ status: "failed", label: "失败", cls: "failed", note: error || "" });
  }
  return rows;
}
