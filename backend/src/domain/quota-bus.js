import { EventEmitter } from "node:events";

/**
 * 额度变化的进程内广播。
 *
 * 多个浏览器只需要听服务器推过来的数字，不需要再往回发消息，
 * 所以用现有的 SSE，不另开 WebSocket。
 * 订阅按 userId 分开，一个账号的所有窗口都会收到同一条更新。
 */
const bus = new EventEmitter();
bus.setMaxListeners(0);

function channel(userId) {
  return `quota:${userId}`;
}

export function publishQuota(userId, quota) {
  bus.emit(channel(userId), quota);
}

export function subscribeQuota(userId, listener) {
  const name = channel(userId);
  bus.on(name, listener);
  return () => bus.off(name, listener);
}
