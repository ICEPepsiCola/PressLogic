/**
 * 时间归一化。
 *
 * 设计原因：模型很不擅长做日期算术，但很擅长原样抽取"下周三下午"这种措辞。
 * 所以约定：模型只负责把时间措辞抄出来，换算成绝对时间一律由这里做，
 * 并且永远保留用户原话（*_raw 列），方便用户核对和我们排查。
 */

const DEFAULT_ZONE = "Asia/Shanghai";

/** 只给日期没给钟点时的默认时间 */
const DEFAULT_HOUR = 9;

/** 中文时段 → 默认钟点 */
const DAY_PARTS = [
  [/凌晨/, 6],
  [/早上|早晨|一早/, 8],
  [/上午/, 10],
  [/中午|晌午/, 12],
  [/下午/, 15],
  [/傍晚/, 18],
  [/晚上|夜里|今晚|明晚/, 20],
];

const WEEKDAYS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };

export function dayInZone(date = new Date(), timeZone = DEFAULT_ZONE) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** 某个瞬间在目标时区的墙上时间各字段 */
export function wallClock(date, timeZone = DEFAULT_ZONE) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  }).formatToParts(date);
  const map = {};
  for (const part of parts) if (part.type !== "literal") map[part.type] = part.value;
  const isoWeekday = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[map.weekday];
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
    isoWeekday,
  };
}

/** 墙上时间 → UTC 瞬间。偏移量要用结果再校正一次，才能跨夏令时正确。 */
export function fromWallClock({ year, month, day, hour = 0, minute = 0, second = 0 }, timeZone = DEFAULT_ZONE) {
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  let instant = target - zoneOffsetMs(new Date(target), timeZone);
  instant = target - zoneOffsetMs(new Date(instant), timeZone);
  return new Date(instant);
}

function zoneOffsetMs(date, timeZone) {
  const w = wallClock(date, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - date.getTime();
}

/**
 * 把一段中文时间措辞解析成绝对时间。
 *
 * @returns {{ iso: string|null, raw: string, resolved: boolean, assumedTime: boolean }}
 *   resolved=false 表示没看懂，调用方应保留原话并让用户确认，而不是瞎猜一个时间。
 */
export function resolveDateTime(raw, { now = new Date(), timeZone = DEFAULT_ZONE } = {}) {
  const text = String(raw ?? "").trim();
  const miss = { iso: null, raw: text, resolved: false, assumedTime: false };
  if (!text) return miss;

  // 模型已经给了 ISO 就直接采信
  const direct = Date.parse(text);
  if (!Number.isNaN(direct) && /\d{4}-\d{2}-\d{2}/.test(text)) {
    return { iso: new Date(direct).toISOString(), raw: text, resolved: true, assumedTime: false };
  }

  const today = wallClock(now, timeZone);
  let date = null;

  const explicit = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  const offsetDays = matchDayOffset(text);
  const weekday = matchWeekday(text, today.isoWeekday);

  if (explicit) {
    const month = Number(explicit[1]);
    const day = Number(explicit[2]);
    // 月份已过去就理解成明年
    const year = month < today.month ? today.year + 1 : today.year;
    date = { year, month, day };
  } else if (offsetDays !== null) {
    date = shiftDays(today, offsetDays);
  } else if (weekday !== null) {
    date = shiftDays(today, weekday);
  }

  const clock = matchClock(text);
  if (!date && !clock) return miss;
  // 只给了钟点（"三点半"），默认是今天；若已过去则顺延到明天
  if (!date) {
    date = today;
    const candidate = fromWallClock({ ...date, ...clock }, timeZone);
    if (candidate.getTime() <= now.getTime()) date = shiftDays(today, 1);
  }

  const time = clock || { hour: matchDayPartHour(text) ?? DEFAULT_HOUR, minute: 0 };
  const at = fromWallClock({ ...date, ...time }, timeZone);
  return {
    iso: at.toISOString(),
    raw: text,
    resolved: true,
    assumedTime: !clock,
  };
}

/**
 * "提前一天提醒我" —— 相对某个锚点事件的提前量。
 * 解析不出提前量时返回 null，由调用方决定兜底策略。
 */
export function resolveLeadTime(raw, anchorIso, { timeZone = DEFAULT_ZONE } = {}) {
  const text = String(raw ?? "");
  if (!anchorIso) return null;
  const lead = text.match(/提前\s*(\d+|[一二三四五六七八九十两半])\s*(天|日|小时|个?小时|周|分钟)/);
  if (!lead) return null;

  const amount = chineseNumber(lead[1]);
  if (amount === null) return null;
  const unit = lead[2];
  const anchor = new Date(anchorIso);
  if (Number.isNaN(anchor.getTime())) return null;

  let ms;
  if (unit.includes("分")) ms = amount * 60_000;
  else if (unit.includes("小时")) ms = amount * 3_600_000;
  else if (unit.includes("周")) ms = amount * 7 * 86_400_000;
  else ms = amount * 86_400_000;

  const at = new Date(anchor.getTime() - ms);
  // 提前到"前一天"时，默认早上提醒而不是半夜
  if (ms >= 86_400_000) {
    const w = wallClock(at, timeZone);
    return fromWallClock({ ...w, hour: DEFAULT_HOUR, minute: 0, second: 0 }, timeZone).toISOString();
  }
  return at.toISOString();
}

/**
 * 把"上个月""最近三天"解析成时间区间，用于检索过滤。
 * 这类词绝不交给模糊匹配去撞，必须先变成确定的区间。
 */
export function resolveRange(raw, { now = new Date(), timeZone = DEFAULT_ZONE } = {}) {
  const text = String(raw ?? "");
  const today = wallClock(now, timeZone);
  const startOfDay = (parts) => fromWallClock({ ...parts, hour: 0, minute: 0, second: 0 }, timeZone);
  const endOfDay = (parts) => fromWallClock({ ...parts, hour: 23, minute: 59, second: 59 }, timeZone);
  const make = (from, to, label) => ({ from: from.toISOString(), to: to.toISOString(), label });

  if (/上个?月/.test(text)) {
    const month = today.month === 1 ? 12 : today.month - 1;
    const year = today.month === 1 ? today.year - 1 : today.year;
    return make(
      startOfDay({ year, month, day: 1 }),
      endOfDay({ year, month, day: daysInMonth(year, month) }),
      "上个月"
    );
  }
  if (/这个?月|本月/.test(text)) {
    return make(
      startOfDay({ year: today.year, month: today.month, day: 1 }),
      endOfDay({ year: today.year, month: today.month, day: daysInMonth(today.year, today.month) }),
      "本月"
    );
  }
  if (/上(周|星期|礼拜)/.test(text)) {
    const monday = shiftDays(today, -(today.isoWeekday - 1) - 7);
    return make(startOfDay(monday), endOfDay(shiftDays(monday, 6)), "上周");
  }
  if (/这(周|星期|礼拜)|本(周|星期|礼拜)/.test(text)) {
    const monday = shiftDays(today, -(today.isoWeekday - 1));
    return make(startOfDay(monday), endOfDay(shiftDays(monday, 6)), "本周");
  }
  if (/昨天|昨日/.test(text)) {
    const day = shiftDays(today, -1);
    return make(startOfDay(day), endOfDay(day), "昨天");
  }
  if (/今天|今日/.test(text)) {
    return make(startOfDay(today), endOfDay(today), "今天");
  }
  const recent = text.match(/最近\s*(\d+|[一二三四五六七八九十两])\s*(天|日|周|个?月)/);
  if (recent) {
    const amount = chineseNumber(recent[1]) ?? 7;
    const unit = recent[2];
    const days = unit.includes("周") ? amount * 7 : unit.includes("月") ? amount * 30 : amount;
    return make(startOfDay(shiftDays(today, -days)), endOfDay(today), `最近${amount}${unit}`);
  }
  const month = text.match(/(\d{1,2})\s*月份?/);
  if (month) {
    const m = Number(month[1]);
    if (m >= 1 && m <= 12) {
      const year = m > today.month ? today.year - 1 : today.year;
      return make(
        startOfDay({ year, month: m, day: 1 }),
        endOfDay({ year, month: m, day: daysInMonth(year, m) }),
        `${m}月`
      );
    }
  }
  return null;
}

const SCHEDULE_ASK =
  /有什么|有哪些|有啥|干什么|做什么|忙什么|安排了什么|什么安排|的(安排|行程|计划|日程|活动)|哪些|行程|看看/;

/**
 * 用户在问某一天有什么安排，而不是在新建一条提醒。
 * 「明天早上7点起来运动」没有问句，不能当成日程检索。
 */
export function looksLikeScheduleQuestion(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return false;
  const asking = SCHEDULE_ASK.test(text) || /(安排|行程|计划|日程|活动)$/.test(text);
  if (!asking) return false;
  const offset = matchDayOffset(text);
  if (offset !== null && offset >= 0) return true;
  return matchWeekday(text, 1) !== null;
}

/**
 * 「明天有什么事情」问的是事情发生在哪一天，不是记录哪天写下的。
 * 所以这里按提醒/日程的发生时间给区间，不能拿去过滤 created_at。
 */
export function resolveScheduleWindow(raw, { now = new Date(), timeZone = DEFAULT_ZONE } = {}) {
  const text = String(raw ?? "");
  if (!looksLikeScheduleQuestion(text)) return null;

  const today = wallClock(now, timeZone);
  let day = null;
  let label = "";
  const offset = matchDayOffset(text);
  if (offset !== null && offset >= 0) {
    day = shiftDays(today, offset);
    label = offset === 0 ? "今天" : offset === 1 ? "明天" : offset === 2 ? "后天" : offset === 3 ? "大后天" : `${offset}天后`;
  } else {
    const weekday = matchWeekday(text, today.isoWeekday);
    if (weekday === null) return null;
    day = shiftDays(today, weekday);
    const named = text.match(/(下下|下|这|本|上)?\s*(周|星期|礼拜)\s*([一二三四五六日天])/);
    label = named ? named[0].replace(/\s+/g, "") : "那天";
  }

  let hourFrom = 0;
  let hourTo = 23;
  if (/早上|早晨|一早|上午|今早|明早/.test(text)) {
    hourTo = 11;
    label += "早上";
  } else if (/下午/.test(text)) {
    hourFrom = 12;
    hourTo = 17;
    label += "下午";
  } else if (/晚上|夜里|今晚|明晚/.test(text)) {
    hourFrom = 18;
    label += "晚上";
  }

  const from = fromWallClock({ ...day, hour: hourFrom, minute: 0, second: 0 }, timeZone);
  const to = fromWallClock({ ...day, hour: hourTo, minute: 59, second: 59 }, timeZone);
  return { from: from.toISOString(), to: to.toISOString(), label };
}

function matchDayOffset(text) {
  if (/大后天/.test(text)) return 3;
  if (/后天/.test(text)) return 2;
  if (/明天|明日|明早|明晚/.test(text)) return 1;
  if (/今天|今日|今晚|今早/.test(text)) return 0;
  if (/昨天|昨日/.test(text)) return -1;
  const after = text.match(/(\d+|[一二三四五六七八九十两])\s*(天|日)\s*(后|之后|以后)/);
  if (after) {
    const amount = chineseNumber(after[1]);
    if (amount !== null) return amount;
  }
  return null;
}

/** 返回"距今多少天"，便于和日期偏移统一处理 */
function matchWeekday(text, todayIsoWeekday) {
  const match = text.match(/(下下|下|这|本|上)?\s*(周|星期|礼拜)\s*([一二三四五六日天])/);
  if (!match) return null;
  const target = WEEKDAYS[match[3]];
  if (!target) return null;

  const scope = match[1];
  const deltaInThisWeek = target - todayIsoWeekday;
  if (scope === "下") return deltaInThisWeek + 7;
  if (scope === "下下") return deltaInThisWeek + 14;
  if (scope === "上") return deltaInThisWeek - 7;
  if (scope === "这" || scope === "本") return deltaInThisWeek;
  // 没有限定词的"周三"：理解成未来最近的那个周三（含今天）
  return deltaInThisWeek >= 0 ? deltaInThisWeek : deltaInThisWeek + 7;
}

function matchClock(text) {
  const colon = text.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (colon) return withDayPart(text, Number(colon[1]), Number(colon[2]));

  const chinese = text.match(/(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[点时](\s*(\d{1,2})\s*分|\s*半|\s*整)?/);
  if (chinese) {
    const hour = chineseNumber(chinese[1]);
    if (hour === null) return null;
    let minute = 0;
    if (chinese[2]) {
      if (/半/.test(chinese[2])) minute = 30;
      else if (chinese[3]) minute = Number(chinese[3]);
    }
    return withDayPart(text, hour, minute);
  }
  return null;
}

/** "下午3点" → 15 点；已经是 24 小时制的就不动 */
function withDayPart(text, hour, minute) {
  let h = hour;
  if (h < 12 && /下午|傍晚|晚上|夜里|今晚|明晚/.test(text)) h += 12;
  if (h === 12 && /凌晨|半夜/.test(text)) h = 0;
  if (h > 23) h = 23;
  return { hour: h, minute: Math.min(minute, 59) };
}

function matchDayPartHour(text) {
  for (const [pattern, hour] of DAY_PARTS) if (pattern.test(text)) return hour;
  return null;
}

function shiftDays(parts, days) {
  const base = Date.UTC(parts.year, parts.month - 1, parts.day);
  const moved = new Date(base + days * 86_400_000);
  return {
    year: moved.getUTCFullYear(),
    month: moved.getUTCMonth() + 1,
    day: moved.getUTCDate(),
  };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function chineseNumber(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Number(text);
  const digits = { 零: 0, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5 };
  if (digits[text] !== undefined) return digits[text];
  const teens = text.match(/^十([一二三四五六七八九])$/);
  if (teens) return 10 + digits[teens[1]];
  const tens = text.match(/^([二三四五六七八九])十([一二三四五六七八九])?$/);
  if (tens) return digits[tens[1]] * 10 + (tens[2] ? digits[tens[2]] : 0);
  return null;
}
