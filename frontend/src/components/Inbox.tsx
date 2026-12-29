import { SAMPLE_DEFAULT, SAMPLE_REMIND, formatTime } from "../format";
import type { Inbox as InboxData } from "../types";

type InboxProps = {
  inbox: InboxData | null;
  onDelete: (type: "reminder" | "event", id: string) => void;
  onFillSample: (sample: string) => void;
};

function EmptyState({
  text,
  sample,
  onFillSample,
}: {
  text: string;
  sample: string;
  onFillSample: (sample: string) => void;
}) {
  return (
    <li className="empty-item">
      {text}{" "}
      <button className="sample-link" type="button" onClick={() => onFillSample(sample)}>
        「{sample}」
      </button>
    </li>
  );
}

export default function Inbox({ inbox, onDelete, onFillSample }: InboxProps) {
  const reminders = inbox?.reminders || [];
  const events = inbox?.events || [];
  const notes = inbox?.notes || [];

  return (
    <>
      <section className="inbox">
        <div className="panel">
          <div className="section-head">
            <h2>提醒 / 日程</h2>
            <p className="hint">确认后才会出现。到点的提醒会弹窗。不需要的条目可以直接删除。</p>
          </div>
          <ul className="list" aria-live="polite">
            {reminders.length || events.length ? (
              <>
                {reminders.length ? <li className="group-label">提醒</li> : null}
                {reminders.map((item) => (
                  <li className="inbox-item kind-reminder" key={item.id}>
                    <div>
                      <strong>{item.title}</strong>
                      <small>{formatTime(item.remind_at)}</small>
                    </div>
                    <button
                      className="ghost small"
                      type="button"
                      aria-label={`删除：${item.title}`}
                      onClick={() => onDelete("reminder", item.id)}
                    >
                      删除
                    </button>
                  </li>
                ))}
                {events.length ? <li className="group-label">日程</li> : null}
                {events.map((item) => (
                  <li className="inbox-item kind-event" key={item.id}>
                    <div>
                      <strong>{item.title}</strong>
                      <small>{formatTime(item.start_at)}</small>
                    </div>
                    <button
                      className="ghost small"
                      type="button"
                      aria-label={`删除：${item.title}`}
                      onClick={() => onDelete("event", item.id)}
                    >
                      删除
                    </button>
                  </li>
                ))}
              </>
            ) : (
              <EmptyState
                text="还没有提醒或日程。试试说一句"
                sample={SAMPLE_REMIND}
                onFillSample={onFillSample}
              />
            )}
          </ul>
        </div>
      </section>

      <details className="fold">
        <summary>历史笔记</summary>
        <p className="hint">每次处理成功后留下的摘要。</p>
        <ul className="list">
          {notes.length ? (
            notes.map((note) => <li key={note.id}>{note.summary || note.title}</li>)
          ) : (
            <EmptyState
              text="还没有历史笔记。处理成功后会出现在这里，也可以先说一句"
              sample={SAMPLE_DEFAULT}
              onFillSample={onFillSample}
            />
          )}
        </ul>
      </details>
    </>
  );
}
