import { useEffect, useRef } from "react";
import { formatTime } from "../format";
import type { DueReminder } from "../types";

type DueDialogProps = {
  items: DueReminder[];
  open: boolean;
  onAck: (id: string) => void;
  onAckAll: () => void;
  onLater: () => void;
};

export default function DueDialog({ items, open, onAck, onAckAll, onLater }: DueDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && items.length && !dialog.open) dialog.showModal();
    if ((!open || !items.length) && dialog.open) dialog.close();
  }, [open, items.length]);

  return (
    <dialog
      ref={dialogRef}
      className="due-dialog"
      aria-labelledby="dueTitle"
      onCancel={(event) => {
        event.preventDefault();
        onLater();
      }}
    >
      <h2 id="dueTitle">到点了</h2>
      <p className="hint">这些是你之前让 Nota 提醒你的事。</p>
      <ul className="list">
        {items.map((item) => (
          <li className="inbox-item" key={item.id}>
            <div>
              <strong>{item.title}</strong>
              <small>
                {formatTime(item.remind_at)}
                {item.note ? ` · ${item.note}` : ""}
              </small>
            </div>
            <button
              className="ghost small"
              type="button"
              aria-label={`知道了：${item.title}`}
              onClick={() => onAck(item.id)}
            >
              知道了
            </button>
          </li>
        ))}
      </ul>
      <div className="actions">
        {items.length >= 2 ? (
          <button className="primary" type="button" onClick={onAckAll}>
            全部知道了
          </button>
        ) : null}
        <button className="ghost" type="button" onClick={onLater}>
          稍后再说
        </button>
      </div>
    </dialog>
  );
}
