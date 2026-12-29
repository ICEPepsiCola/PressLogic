import type { Plan, Quota, User } from "../types";

type HeaderProps = {
  user?: User | null;
  quota?: Quota | null;
  plan?: Plan;
  onTogglePlan?: () => void;
  onLogout?: () => void;
};

export default function Header({ user, quota, plan, onTogglePlan, onLogout }: HeaderProps) {
  const remainingLabel = !quota
    ? "额度加载中…"
    : quota.unlimited
      ? "Pro · 不限次数"
      : `Free · 今日剩余 ${quota.remaining} / ${quota.limit}`;
  const fillWidth = !quota ? 0 : quota.unlimited ? 100 : (quota.used / (quota.limit || 1)) * 100;
  const warn = Boolean(quota && !quota.unlimited && (quota.remaining ?? 0) <= 2);

  return (
    <header className="top">
      <div className="brand">
        <span className="mark">N</span>
        <div>
          <strong>Nota</strong>
          <p>点一下说话，AI 整理并帮你办事</p>
        </div>
      </div>
      {user ? (
        <div className={`quota-box${warn ? " warn" : ""}`}>
          <div className="account">{user.email || user.phone || ""}</div>
          <div role="status">{remainingLabel}</div>
          <div className="quota-bar" aria-hidden="true">
            <span style={{ width: `${fillWidth}%` }} />
          </div>
          <button className="ghost" type="button" onClick={onTogglePlan}>
            {plan === "pro" ? "切换 Free" : "切换 Pro"}
          </button>
          <button className="ghost" type="button" onClick={onLogout}>
            退出
          </button>
        </div>
      ) : null}
    </header>
  );
}
