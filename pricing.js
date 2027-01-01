// DeepSeek V4 surge-pricing windows, defined in Shanghai wall-clock time.
// There is no official pricing API — these windows are maintained by hand.
const DEEPSEEK_SURGE_WINDOWS_SHANGHAI = [
  { start: "09:00", end: "12:00" },
  { start: "14:00", end: "18:00" },
];

const SHANGHAI_TZ = "Asia/Shanghai";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// DeepSeek gives the whole official holiday period off-peak pricing, including
// days off transferred from weekends. These are the State Council schedules:
// 2026 — https://www.gov.cn/zhengce/content/202511/content_7047090.htm
// 2027 — https://www.gov.cn/gongbao/2026/issue_13106/202611/content_7086651.html
// shortcut: holiday table covers 2026–2027 only, update when the 2028 schedule
// is published.
const CHINA_PUBLIC_HOLIDAY_RANGES = {
  2026: [
    ["2026-01-01", "2026-01-03"],
    ["2026-02-15", "2026-02-23"],
    ["2026-04-04", "2026-04-06"],
    ["2026-05-01", "2026-05-05"],
    ["2026-06-19", "2026-06-21"],
    ["2026-09-25", "2026-09-27"],
    ["2026-10-01", "2026-10-07"],
  ],
  2027: [
    ["2027-01-01", "2027-01-03"],
    ["2027-02-05", "2027-02-13"],
    ["2027-04-03", "2027-04-05"],
    ["2027-05-01", "2027-05-05"],
    ["2027-06-09", "2027-06-09"],
    ["2027-09-15", "2027-09-15"],
    ["2027-10-01", "2027-10-07"],
  ],
};

/**
 * Returns the official Chinese public holiday dates for `year` as "YYYY-MM-DD"
 * strings. Years without a published State Council schedule return an empty set.
 *
 * @param {number} year
 * @returns {Set<string>}
 */
function getChinaPublicHolidays(year) {
  const holidays = new Set();
  for (const [start, end] of CHINA_PUBLIC_HOLIDAY_RANGES[year] || []) {
    const endMs = Date.parse(`${end}T00:00:00Z`);
    for (let ms = Date.parse(`${start}T00:00:00Z`); ms <= endMs; ms += DAY_MS) {
      holidays.add(new Date(ms).toISOString().slice(0, 10));
    }
  }
  return holidays;
}

/**
 * DeepSeek's peak tariff applies only Monday–Friday, excluding Chinese public
 * holidays. Weekends stay off-peak even when they are make-up working days.
 * `wall` is a Shanghai wall-clock Date read through its getUTC* accessors.
 */
function isPeakDay(wall) {
  const weekday = wall.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const date = wall.toISOString().slice(0, 10);
  return !getChinaPublicHolidays(wall.getUTCFullYear()).has(date);
}

/** Days after `wall`'s Shanghai date until the next Monday–Friday workday. */
function getDaysUntilNextPeakDay(wall) {
  let dayOffset = 1;
  for (;;) {
    const candidate = new Date(
      Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + dayOffset),
    );
    if (isPeakDay(candidate)) return dayOffset;
    dayOffset++;
  }
}

function isChineseLocale(locale) {
  return typeof locale === "string" && locale.toLowerCase().startsWith("zh");
}

function parseHmToMs(hm) {
  const [h, m] = hm.split(":").map(Number);
  return h * HOUR_MS + m * MINUTE_MS;
}

/**
 * Offset of `timeZone` from UTC at the given instant, in ms (UTC+8 → +8h).
 * Derived through Intl so the machine's local time zone and its daylight
 * saving rules can never leak into the calculation.
 */
function getTimeZoneOffsetMs(date, timeZone) {
  const parts = {};
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  for (const { type, value } of formatted) parts[type] = value;
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  // Intl only carries second precision, so compare on whole seconds.
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Converts a Shanghai wall-clock target (day offset from `wall`'s date plus
 * ms-of-day) back to a UTC instant.
 */
function wallClockToInstant(wall, dayOffset, msOfDay, offsetMsGuess) {
  const wallMidnightUtc = Date.UTC(
    wall.getUTCFullYear(),
    wall.getUTCMonth(),
    wall.getUTCDate() + dayOffset,
  );
  let instantMs = wallMidnightUtc + msOfDay - offsetMsGuess;
  // Re-derive the offset at the target instant in case it differs from now's.
  instantMs = wallMidnightUtc + msOfDay - getTimeZoneOffsetMs(new Date(instantMs), SHANGHAI_TZ);
  return new Date(instantMs);
}

/**
 * Formats a duration for countdown display: "2h 14m" / "37m" in English,
 * "2小时14分钟" / "37分钟" in Chinese. Rounds up so the countdown never
 * promises more time than is actually left.
 */
function formatDuration(ms, locale) {
  const totalMinutes = Math.max(1, Math.ceil(ms / MINUTE_MS));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (isChineseLocale(locale)) {
    return hours > 0 ? `${hours}小时${minutes}分钟` : `${minutes}分钟`;
  }
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/**
 * Determines the current DeepSeek pricing state from the surge windows,
 * evaluated in Shanghai time regardless of the machine's time zone. Weekends
 * and Chinese public holidays are off-peak for the whole day.
 *
 * Transition times are displayed in UTC for English and in Shanghai time for
 * Chinese. The two state labels here deliberately mirror the l10n bundle —
 * this module stays free of any vscode dependency so it is unit-testable.
 *
 * @param {Date} [now]
 * @param {string} [locale] VS Code UI language, e.g. "en" or "zh-cn"
 */
function getDeepSeekPricingState(now = new Date(), locale = "en") {
  const offsetMs = getTimeZoneOffsetMs(now, SHANGHAI_TZ);
  // Shanghai wall clock, read via the getUTC* accessors.
  const wall = new Date(now.getTime() + offsetMs);
  const msOfDay =
    wall.getUTCHours() * HOUR_MS +
    wall.getUTCMinutes() * MINUTE_MS +
    wall.getUTCSeconds() * 1000 +
    wall.getUTCMilliseconds();

  let isSurge = false;
  let nextTransitionType = null;
  let targetMsOfDay = null;
  let targetDayOffset = 0;

  if (isPeakDay(wall)) {
    for (const window of DEEPSEEK_SURGE_WINDOWS_SHANGHAI) {
      const startMs = parseHmToMs(window.start);
      const endMs = parseHmToMs(window.end);
      if (msOfDay < startMs) {
        nextTransitionType = "surge-start";
        targetMsOfDay = startMs;
        break;
      }
      if (msOfDay < endMs) {
        isSurge = true;
        nextTransitionType = "surge-end";
        targetMsOfDay = endMs;
        break;
      }
    }
  }

  // Off-peak day or past the last window: jump to the next workday's first window.
  if (targetMsOfDay === null) {
    nextTransitionType = "surge-start";
    targetMsOfDay = parseHmToMs(DEEPSEEK_SURGE_WINDOWS_SHANGHAI[0].start);
    targetDayOffset = getDaysUntilNextPeakDay(wall);
  }

  const nextTransitionAt = wallClockToInstant(wall, targetDayOffset, targetMsOfDay, offsetMs);

  const chinese = isChineseLocale(locale);
  const displayTimezone = chinese ? SHANGHAI_TZ : "UTC";
  const timeText = new Intl.DateTimeFormat("en-GB", {
    timeZone: displayTimezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(nextTransitionAt);

  return {
    isSurge,
    currentStateLabel: chinese
      ? isSurge
        ? "高峰价格"
        : "普通价格"
      : isSurge
        ? "Surge pricing"
        : "Normal pricing",
    nextTransitionAt,
    nextTransitionType,
    timeUntilTransitionMs: nextTransitionAt.getTime() - now.getTime(),
    currentWindowEndAt: isSurge ? nextTransitionAt : undefined,
    displayTimezone,
    displayTimeLabel: chinese ? `${timeText} 上海时间` : `${timeText} UTC`,
  };
}

module.exports = {
  DEEPSEEK_SURGE_WINDOWS_SHANGHAI,
  getChinaPublicHolidays,
  getDeepSeekPricingState,
  formatDuration,
  isChineseLocale,
};
