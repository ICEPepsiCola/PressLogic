type LoginPanelProps = {
  account: string;
  code: string;
  status: string;
  onAccountChange: (value: string) => void;
  onCodeChange: (value: string) => void;
  onRequestCode: () => void;
  onLogin: () => void;
};

export default function LoginPanel({
  account,
  code,
  status,
  onAccountChange,
  onCodeChange,
  onRequestCode,
  onLogin,
}: LoginPanelProps) {
  return (
    <section className="panel login">
      <h1>登录 Nota</h1>
      <p className="hint">用邮箱或手机号登录。演示环境不发短信和邮件，验证码固定为 123456。</p>
      <label className="field">
        <span>邮箱或手机号</span>
        <input
          type="text"
          autoComplete="username"
          placeholder="you@example.com 或 13800138000"
          value={account}
          onChange={(event) => onAccountChange(event.target.value)}
        />
      </label>
      <label className="field">
        <span>验证码</span>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          value={code}
          onChange={(event) => onCodeChange(event.target.value)}
        />
      </label>
      <div className="actions">
        <button className="ghost" type="button" onClick={onRequestCode}>
          获取验证码
        </button>
        <button className="primary" type="button" onClick={onLogin}>
          登录
        </button>
      </div>
      <p className="status" role="status">
        {status}
      </p>
    </section>
  );
}
