import type { Device } from "../types";

type DevicePanelProps = {
  serial: string;
  pairingCode: string;
  status: string;
  devices: Device[];
  onSerialChange: (value: string) => void;
  onPairingChange: (value: string) => void;
  onFillPairing: () => void;
  onBind: () => void;
  onUnbind: (id: string) => void;
};

export default function DevicePanel({
  serial,
  pairingCode,
  status,
  devices,
  onSerialChange,
  onPairingChange,
  onFillPairing,
  onBind,
  onUnbind,
}: DevicePanelProps) {
  return (
    <details className="fold device-panel">
      <summary>仿真设备</summary>
      <p className="hint">Wokwi 上电后会打印序列号和配对码。绑定后按仿真板上的按钮即可上传。</p>
      <div className="device-form">
        <label className="field">
          <span>序列号</span>
          <input type="text" value={serial} onChange={(event) => onSerialChange(event.target.value)} />
        </label>
        <label className="field">
          <span>配对码</span>
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            placeholder="设备串口里的 6 位数"
            value={pairingCode}
            onChange={(event) => onPairingChange(event.target.value)}
          />
        </label>
      </div>
      <div className="actions">
        <button className="ghost" type="button" onClick={onFillPairing}>
          填入这台设备的配对码
        </button>
        <button className="ghost" type="button" onClick={onBind}>
          绑定设备
        </button>
      </div>
      <p className="status" role="status">
        {status}
      </p>
      <ul className="list">
        {devices.length ? (
          devices.map((item) => (
            <li key={item.id}>
              <div className="meta">
                <strong>{item.serial}</strong>
                <small>{item.status === "active" ? "已绑定" : "已解绑"}</small>
              </div>
              {item.status === "active" ? (
                <button
                  className="ghost small"
                  type="button"
                  aria-label={`解绑：${item.serial}`}
                  onClick={() => onUnbind(item.id)}
                >
                  解绑
                </button>
              ) : null}
            </li>
          ))
        ) : (
          <li className="empty-item">还没有绑定设备。先在 Wokwi 上电，把串口里的配对码填进来。</li>
        )}
      </ul>
    </details>
  );
}
