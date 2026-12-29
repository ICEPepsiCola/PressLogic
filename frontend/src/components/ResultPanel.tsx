import { stageRows } from "../format";
import type { JobResult } from "../types";

type ResultPanelProps = {
  visible: boolean;
  stageStatus: string;
  stageError: string;
  result: JobResult | null;
  charged: boolean;
};

export default function ResultPanel({
  visible,
  stageStatus,
  stageError,
  result,
  charged,
}: ResultPanelProps) {
  if (!visible) return null;
  const rows = stageStatus ? stageRows(stageStatus, stageError) : [];

  return (
    <section className="panel result">
      <div className="result-head">
        <h2>这次结果</h2>
        <span className="tag">{result ? (charged ? "本次已扣 1 次" : "本次未扣次") : "尚未处理"}</span>
      </div>
      {rows.length ? (
        <ol className="stages">
          {rows.map((row) => (
            <li key={row.status} className={row.cls}>
              <span>{row.label}</span>
              <span>{row.note}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {result ? (
        <div>
          <article>
            <h3>摘要</h3>
            <p>{result.note?.summary || "（无摘要）"}</p>
          </article>
          <article>
            <h3>助手回复</h3>
            <p>{result.reply || ""}</p>
          </article>
          <details className="trace-box">
            <summary>Agent 调用过程</summary>
            <ol className="trace">
              {(result.trace || []).map((item, index) => (
                <li key={`${item.tool}-${index}`}>
                  <code>{item.tool}</code> · {item.result?.ok ? "成功" : "失败"}
                  <br />
                  <small>{JSON.stringify(item.arguments)}</small>
                </li>
              ))}
            </ol>
          </details>
        </div>
      ) : null}
    </section>
  );
}
