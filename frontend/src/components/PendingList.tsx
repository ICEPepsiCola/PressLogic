import { ACTION_LABEL, formatTime } from "../format";
import type { PendingAction } from "../types";

type PendingListProps = {
  actions: PendingAction[];
  confirmingAll: boolean;
  onConfirm: (action: PendingAction) => void;
  onDiscard: (action: PendingAction) => void;
  onConfirmAll: () => void;
};

export default function PendingList({
  actions,
  confirmingAll,
  onConfirm,
  onDiscard,
  onConfirmAll,
}: PendingListProps) {
  if (!actions.length) return null;

  return (
    <article className="pending">
      <div className="result-head">
        <h2>待确认</h2>
        <button className="primary small" type="button" disabled={confirmingAll} onClick={onConfirmAll}>
          全部确认
        </button>
      </div>
      <p className="hint">Agent 已经按你的话准备好了，确认后才会真正写入日历和排定提醒。</p>
      <ul className="list" aria-live="polite">
        {actions.map((action) => (
          <li key={`${action.type}-${action.id}`}>
            <div className="meta">
              <strong>
                [{ACTION_LABEL[action.type]}] {action.title}
              </strong>
              {action.atResolved ? (
                <small>
                  {formatTime(action.at)}
                  {action.atRaw ? ` · 原话「${action.atRaw}」` : ""}
                </small>
              ) : action.atRaw ? (
                <small className="unresolved">
                  时间没能解析：「{action.atRaw}」，确认前请自己核对
                </small>
              ) : (
                <small>未设置时间</small>
              )}
            </div>
            <div className="btns">
              <button
                className="primary small"
                type="button"
                aria-label={`确认：${action.title}`}
                onClick={() => onConfirm(action)}
              >
                确认
              </button>
              <button
                className="ghost small"
                type="button"
                aria-label={`删除：${action.title}`}
                onClick={() => onDiscard(action)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
      </ul>
    </article>
  );
}
