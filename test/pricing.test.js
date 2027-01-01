const {
  DEEPSEEK_SURGE_WINDOWS_SHANGHAI,
  getChinaPublicHolidays,
  getDeepSeekPricingState,
  formatDuration,
  isChineseLocale,
} = require("../pricing.js");

// Asia/Shanghai is UTC+8 year-round, so Shanghai wall time hh:mm equals
// UTC hh-8:mm. All instants below are constructed in UTC to stay independent
// of the machine running the tests.
// July 6, 2026 is a Monday.
const utc = (h, m = 0, d = 6) => new Date(Date.UTC(2026, 6, d, h, m));

describe("getDeepSeekPricingState — window detection", () => {
  it("[DU-PRICE-UNIT-001] is normal before the first surge window", () => {
    const state = getDeepSeekPricingState(utc(0, 30)); // 08:30 Shanghai
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-06T01:00:00.000Z"); // 09:00 SH
    expect(state.timeUntilTransitionMs).toBe(30 * 60 * 1000);
    expect(state.currentWindowEndAt).toBeUndefined();
  });

  it("[DU-PRICE-UNIT-002] is surge inside the morning window", () => {
    const state = getDeepSeekPricingState(utc(2, 0)); // 10:00 Shanghai
    expect(state.isSurge).toBe(true);
    expect(state.nextTransitionType).toBe("surge-end");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-06T04:00:00.000Z"); // 12:00 SH
    expect(state.currentWindowEndAt.toISOString()).toBe("2026-07-06T04:00:00.000Z");
  });

  it("[DU-PRICE-UNIT-003] is normal between the two windows", () => {
    const state = getDeepSeekPricingState(utc(5, 0)); // 13:00 Shanghai
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-06T06:00:00.000Z"); // 14:00 SH
  });

  it("[DU-PRICE-UNIT-004] is surge inside the afternoon window", () => {
    const state = getDeepSeekPricingState(utc(8, 0)); // 16:00 Shanghai
    expect(state.isSurge).toBe(true);
    expect(state.nextTransitionType).toBe("surge-end");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-06T10:00:00.000Z"); // 18:00 SH
  });

  it("[DU-PRICE-UNIT-005] after the last window the next surge is the next weekday morning", () => {
    const state = getDeepSeekPricingState(utc(12, 0)); // 20:00 Shanghai
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-07T01:00:00.000Z"); // Tue 09:00 SH
  });

  it("[DU-PRICE-UNIT-006] handles the date boundary when Shanghai is already tomorrow", () => {
    // 23:00 UTC Sunday Jul 5 = 07:00 Shanghai Monday Jul 6 — before the first window.
    const state = getDeepSeekPricingState(utc(23, 0, 5));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-06T01:00:00.000Z");
    expect(state.timeUntilTransitionMs).toBe(2 * 60 * 60 * 1000);
  });

  it("[DU-PRICE-UNIT-007] treats window start as surge and window end as normal", () => {
    expect(getDeepSeekPricingState(utc(1, 0)).isSurge).toBe(true); // exactly 09:00 SH
    const atEnd = getDeepSeekPricingState(utc(4, 0)); // exactly 12:00 SH
    expect(atEnd.isSurge).toBe(false);
    expect(atEnd.nextTransitionAt.toISOString()).toBe("2026-07-06T06:00:00.000Z");
  });

  it("[DU-PRICE-UNIT-008] windows stay anchored to Shanghai in northern winter too", () => {
    // Jan 5, 02:00 UTC = 10:00 Shanghai. If the machine's own DST rules
    // leaked in, summer and winter results would differ.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 0, 5, 2, 0)));
    expect(state.isSurge).toBe(true);
    expect(state.nextTransitionAt.toISOString()).toBe("2026-01-05T04:00:00.000Z");
  });

  it("[DU-PRICE-UNIT-017] treats Saturday as off-peak and skips to Monday's first window", () => {
    // Sat Jul 11, 2026, 10:00 Shanghai.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 6, 11, 2, 0)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-13T01:00:00.000Z"); // Mon 09:00 SH
    expect(state.currentWindowEndAt).toBeUndefined();
  });

  it("[DU-PRICE-UNIT-018] keeps a make-up work weekend off-peak", () => {
    // Sun Sep 20, 2026 is a working day under the State Council schedule.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 8, 20, 2, 0)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionAt.toISOString()).toBe("2026-09-21T01:00:00.000Z"); // Mon 09:00 SH
  });

  it("[DU-PRICE-UNIT-019] goes from Friday evening to Monday morning", () => {
    // Fri Jul 10, 2026, 20:00 Shanghai.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 6, 10, 12, 0)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-07-13T01:00:00.000Z"); // Mon 09:00 SH
  });

  it("[DU-PRICE-UNIT-020] treats a weekday inside National Day as off-peak all day", () => {
    // Mon Oct 5, 2026, 10:00 Shanghai, inside the Oct 1–7 holiday.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 9, 5, 2, 0)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-10-08T01:00:00.000Z"); // Thu 09:00 SH
    expect(state.currentWindowEndAt).toBeUndefined();
  });

  it("[DU-PRICE-UNIT-021] resumes surge on a regular weekday between holidays", () => {
    // Mon Sep 28, 2026, 10:00 Shanghai, between Mid-Autumn and National Day.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 8, 28, 2, 0)));
    expect(state.isSurge).toBe(true);
    expect(state.nextTransitionAt.toISOString()).toBe("2026-09-28T04:00:00.000Z"); // 12:00 SH
  });

  it("[DU-PRICE-UNIT-022] skips the Spring Festival week and its make-up weekend", () => {
    // Mon Feb 8, 2027, 10:00 Shanghai, inside the Feb 5–13 holiday.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2027, 1, 8, 2, 0)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2027-02-15T01:00:00.000Z"); // Mon 09:00 SH
    expect(state.currentWindowEndAt).toBeUndefined();
  });

  it("[DU-PRICE-UNIT-023] skips a holiday Friday and the following weekend", () => {
    // Thu Sep 24, 2026, 20:00 Shanghai; Sep 25–27 is the Mid-Autumn break.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 8, 24, 12, 0)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-09-28T01:00:00.000Z"); // Mon 09:00 SH
  });

  it("[DU-PRICE-UNIT-027] uses the Shanghai date when a holiday ends at midnight", () => {
    // 16:30 UTC Oct 7 = 00:30 Shanghai Oct 8, the first workday after National Day.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 9, 7, 16, 30)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2026-10-08T01:00:00.000Z");
    expect(state.timeUntilTransitionMs).toBe(8.5 * 60 * 60 * 1000);
  });

  it("[DU-PRICE-UNIT-028] looks up next year's holidays over the New Year boundary", () => {
    // Thu Dec 31, 2026, 20:00 Shanghai; Jan 1–3, 2027 is a holiday weekend.
    const state = getDeepSeekPricingState(new Date(Date.UTC(2026, 11, 31, 12, 0)));
    expect(state.isSurge).toBe(false);
    expect(state.nextTransitionType).toBe("surge-start");
    expect(state.nextTransitionAt.toISOString()).toBe("2027-01-04T01:00:00.000Z"); // Mon 09:00 SH
  });
});

describe("getChinaPublicHolidays", () => {
  it("[DU-PRICE-UNIT-024] includes the full official 2026 holiday periods", () => {
    const holidays = getChinaPublicHolidays(2026);
    expect(holidays.size).toBe(33);
    for (const day of [
      "2026-01-01",
      "2026-01-03",
      "2026-02-15",
      "2026-02-23",
      "2026-04-04",
      "2026-04-06",
      "2026-05-01",
      "2026-05-05",
      "2026-06-19",
      "2026-06-21",
      "2026-09-25",
      "2026-09-27",
      "2026-10-01",
      "2026-10-07",
    ]) {
      expect(holidays.has(day)).toBe(true);
    }
    // May 2 is a statutory day too; May 4–5 are part of the official break.
    for (const day of ["2026-05-02", "2026-05-04", "2026-05-05"]) {
      expect(holidays.has(day)).toBe(true);
    }
    expect(holidays.has("2026-02-24")).toBe(false);
    expect(holidays.has("2026-05-06")).toBe(false);
    expect(holidays.has("2026-10-08")).toBe(false);
  });

  it("[DU-PRICE-UNIT-025] includes the full official 2027 holiday periods", () => {
    const holidays = getChinaPublicHolidays(2027);
    expect(holidays.size).toBe(29);
    for (const day of [
      "2027-01-01",
      "2027-01-03",
      "2027-02-05",
      "2027-02-13",
      "2027-04-03",
      "2027-04-05",
      "2027-05-01",
      "2027-05-05",
      "2027-06-09",
      "2027-09-15",
      "2027-10-01",
      "2027-10-07",
    ]) {
      expect(holidays.has(day)).toBe(true);
    }
    expect(holidays.has("2027-02-14")).toBe(false); // make-up work Sunday
    expect(holidays.has("2027-02-15")).toBe(false);
    expect(holidays.has("2027-10-08")).toBe(false);
  });

  it("[DU-PRICE-UNIT-026] returns no holidays for a year without a published schedule", () => {
    expect(getChinaPublicHolidays(2028).size).toBe(0);
  });
});

describe("getDeepSeekPricingState — localized display", () => {
  it("[DU-PRICE-UNIT-009] English shows transition times in UTC", () => {
    const state = getDeepSeekPricingState(utc(0, 30), "en");
    expect(state.displayTimezone).toBe("UTC");
    expect(state.displayTimeLabel).toBe("01:00 UTC");
    expect(state.currentStateLabel).toBe("Normal pricing");
  });

  it("[DU-PRICE-UNIT-010] Chinese shows transition times in Shanghai time", () => {
    const state = getDeepSeekPricingState(utc(0, 30), "zh-cn");
    expect(state.displayTimezone).toBe("Asia/Shanghai");
    expect(state.displayTimeLabel).toBe("09:00 上海时间");
    expect(state.currentStateLabel).toBe("普通价格");
  });

  it("[DU-PRICE-UNIT-011] Chinese surge state labels", () => {
    const state = getDeepSeekPricingState(utc(2, 0), "zh-cn");
    expect(state.currentStateLabel).toBe("高峰价格");
    expect(state.displayTimeLabel).toBe("12:00 上海时间");
  });
});

describe("formatDuration", () => {
  it("[DU-PRICE-UNIT-012] formats English durations", () => {
    expect(formatDuration(2 * 60 * 60 * 1000 + 14 * 60 * 1000, "en")).toBe("2h 14m");
    expect(formatDuration(37 * 60 * 1000, "en")).toBe("37m");
  });

  it("[DU-PRICE-UNIT-013] formats Chinese durations", () => {
    expect(formatDuration(2 * 60 * 60 * 1000 + 14 * 60 * 1000, "zh-cn")).toBe("2小时14分钟");
    expect(formatDuration(37 * 60 * 1000, "zh-cn")).toBe("37分钟");
  });

  it("[DU-PRICE-UNIT-014] rounds up and never shows less than a minute", () => {
    expect(formatDuration(36 * 60 * 1000 + 1000, "en")).toBe("37m");
    expect(formatDuration(500, "en")).toBe("1m");
  });
});

describe("isChineseLocale", () => {
  it("[DU-PRICE-UNIT-015] matches zh variants only", () => {
    expect(isChineseLocale("zh-cn")).toBe(true);
    expect(isChineseLocale("zh-TW")).toBe(true);
    expect(isChineseLocale("en")).toBe(false);
    expect(isChineseLocale(undefined)).toBe(false);
  });
});

describe("surge window config", () => {
  it("[DU-PRICE-UNIT-016] windows are ordered and non-overlapping", () => {
    const toMin = (hm) => {
      const [h, m] = hm.split(":").map(Number);
      return h * 60 + m;
    };
    let prevEnd = -1;
    for (const w of DEEPSEEK_SURGE_WINDOWS_SHANGHAI) {
      expect(toMin(w.start)).toBeGreaterThan(prevEnd);
      expect(toMin(w.end)).toBeGreaterThan(toMin(w.start));
      prevEnd = toMin(w.end);
    }
  });
});
