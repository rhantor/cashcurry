import { describe, expect, it } from "vitest";
import { addSpeed, cleanSpeed, emptySpeed, isSlow, speedSummary, timeToReload } from "@/lib/attendance/kioskSpeed";

describe("kiosk speed tally", () => {
  it("adds up a day's looks, reads and answers, and starts over on a new day", () => {
    let t = emptySpeed("2026-11-20");
    for (const ms of [100, 300]) t = addSpeed(t, "look", ms, "2026-11-20");
    t = addSpeed(t, "read", 800, "2026-11-20");
    t = addSpeed(t, "answer", 400, "2026-11-20");
    t = addSpeed(t, "answer", 1600, "2026-11-20");
    expect(speedSummary(t, { upHours: 49.26 })).toEqual({ date: "2026-11-20", lookMs: 200, readMs: 800, answerMs: 1000, answerMax: 1600, reads: 1, waitMs: null, known: 0, misses: 0, upHours: 49.3 });
    const next = addSpeed(t, "read", 500, "2026-11-21");
    expect(speedSummary(next)).toMatchObject({ date: "2026-11-21", readMs: 500, answerMs: null, reads: 1 });
    expect(addSpeed(t, "nonsense", 5, "2026-11-20")).toBe(t);
  });
  it("keeps only clean numbers from a tablet", () => {
    expect(cleanSpeed({ date: "2026-11-20", lookMs: 120, readMs: "900", answerMs: -1, answerMax: "x", reads: 4, waitMs: null, known: null, misses: null, upHours: 50, extra: "no" })).toEqual({ date: "2026-11-20", lookMs: 120, readMs: 900, answerMs: null, answerMax: null, reads: 4, waitMs: null, known: null, misses: null, upHours: 50 });
    expect(cleanSpeed({ date: "yesterday" })).toBeNull();
    expect(cleanSpeed(null)).toBeNull();
  });
  it("calls it slow at 1.5 s on average", () => {
    expect(isSlow({ readMs: 1600 })).toBe(true);
    expect(isSlow({ readMs: 300, answerMs: 700 })).toBe(false);
  });
  it("reloads once the business day turns, only when idle, online, nothing waiting, and open a while", () => {
    const base = { openedDay: "2026-11-19", today: "2026-11-20", busy: false, online: true, waiting: 0, openMs: 3 * 3600e3 };
    expect(timeToReload(base)).toBe(true);
    expect(timeToReload({ ...base, today: "2026-11-19" })).toBe(false);
    expect(timeToReload({ ...base, busy: true })).toBe(false);
    expect(timeToReload({ ...base, online: false })).toBe(false);
    expect(timeToReload({ ...base, waiting: 2 })).toBe(false);
    expect(timeToReload({ ...base, openMs: 10 * 60000 })).toBe(false);
  });

  it("says how long staff waited for their name, and how often they were missed", () => {
    let t = addSpeed(null, "miss", 0, "2027-01-01");
    t = addSpeed(t, "wait", 3000, "2027-01-01");
    t = addSpeed(t, "wait", 1000, "2027-01-01");
    expect(cleanSpeed(speedSummary(t))).toMatchObject({ waitMs: 2000, known: 2, misses: 1 });
    // a tally kept from before this existed
    expect(addSpeed({ date: "2027-01-01", look: { n: 0, sum: 0, max: 0 } }, "wait", 500, "2027-01-01").wait.n).toBe(1);
  });
});
