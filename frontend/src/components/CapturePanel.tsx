import type { RefObject } from "react";
import { SAMPLE_DEFAULT } from "../format";

type CapturePanelProps = {
  text: string;
  listenState: string;
  holding: boolean;
  speechSupported: boolean;
  status: string;
  submitting: boolean;
  canRetry: boolean;
  textAreaRef: RefObject<HTMLTextAreaElement>;
  onTextChange: (value: string) => void;
  onToggleTalk: () => void;
  onSubmit: () => void;
  onFillSample: (sample: string) => void;
  onRetry: () => void;
};

export default function CapturePanel({
  text,
  listenState,
  holding,
  speechSupported,
  status,
  submitting,
  canRetry,
  textAreaRef,
  onTextChange,
  onToggleTalk,
  onSubmit,
  onFillSample,
  onRetry,
}: CapturePanelProps) {
  return (
    <section className="panel capture">
      <h1>今天要记下什么？</h1>
      <p className="hint">可以说「明天下午三点交房租」，也可以直接打字。</p>

      <div className="talk-dock">
        <button
          className={`talk${holding ? " hot" : ""}`}
          type="button"
          disabled={!speechSupported}
          onClick={onToggleTalk}
        >
          {holding ? "点击结束" : "点击说话"}
        </button>
        <p className="listen">{listenState}</p>
      </div>

      <label className="field">
        <span>或者输入一段文字</span>
        <textarea
          ref={textAreaRef}
          rows={4}
          placeholder="把刚才想说的话写在这里"
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
        />
      </label>

      <div className="actions">
        <button className="ghost" type="button" disabled={submitting} onClick={onSubmit}>
          交给 Nota 处理
        </button>
        <button className="ghost" type="button" onClick={() => onFillSample(SAMPLE_DEFAULT)}>
          填入示例
        </button>
        {canRetry ? (
          <button className="ghost" type="button" onClick={onRetry}>
            重试这次处理
          </button>
        ) : null}
      </div>
      <p className="status" role="status">
        {status}
      </p>
    </section>
  );
}
