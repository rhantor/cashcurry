// The month's basic (owner, 6 Dec 2026): 26 days × 12 h = 312 h for a full month's work.
import { describe, expect, it } from "vitest";
import { isDayOff, monthlyHours } from "@/lib/attendance/monthlyBasic";
import { computeAttendance } from "@/lib/attendance/computeHours";

const SET = { monthlyBasicDays: 26 };
const FARUK = { daysOff: [1], daysOffSince: "2026-11-01", basicHoursPerDay: 12, employmentType: "full-time" }; // Mondays off

// a full day (12 basic) on every date that isn't a day off, except `skip`; `tweak` changes one day
function month(from, to, staff, { skip = [], tweak = {} } = {}) {
  const out = [];
  for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    if (isDayOff(staff, date) || skip.includes(date)) continue;
    out.push({ date, worked: 11, basic: 12, ot: 0, limit: 12, ...(tweak[date] || {}) });
  }
  return out;
}
const run = (from, to, staff = FARUK, opts = {}, extra = {}) => monthlyHours({ days: month(from, to, staff, opts), staff, settings: SET, from, to, today: "2027-12-31", ...extra });

describe("a full month is 312 h", () => {
  it("November, five Mondays off: 25 days = 300 h worked, paid 312", () => {
    const m = run("2026-11-01", "2026-11-30");
    expect(m.workedDays).toBe(25);
    expect(m.basic).toBe(312);
  });
  it("December (31 days), four Mondays off: 27 days = 324 h, paid 312", () => {
    const m = run("2026-12-01", "2026-12-31");
    expect(m.workedDays).toBe(27);
    expect(m.basic).toBe(312);
  });
  it("February (28 days): 24 days = 288 h, paid 312", () => {
    const m = run("2027-02-01", "2027-02-28");
    expect(m.workedDays).toBe(24);
    expect(m.basic).toBe(312);
  });
  it("Kamar, 10 h a day: 260", () => {
    const kamar = { daysOff: [0], basicHoursPerDay: 10 };
    const days = month("2026-11-01", "2026-11-30", kamar).map((d) => ({ ...d, basic: 10, limit: 10 }));
    expect(monthlyHours({ days, staff: kamar, settings: SET, from: "2026-11-01", to: "2026-11-30" }).basic).toBe(260);
  });
});

describe("less than a full month", () => {
  it("a scheduled day missed costs 12 h", () => {
    const m = run("2026-11-01", "2026-11-30", FARUK, { skip: ["2026-11-21"] });
    expect(m.absentDays).toBe(1);
    expect(m.basic).toBe(300);
  });
  it("time short on a day worked comes off (Faruk left at 23:00: 10 h 56 m basic)", () => {
    const m = run("2026-11-01", "2026-11-30", FARUK, { tweak: { "2026-11-22": { basic: 10 + 56 / 60 }, "2026-11-25": { basic: 10 + 56 / 60 } } });
    expect(m.shortHours).toBeCloseTo(2 * (64 / 60), 2);
    expect(m.basic).toBeCloseTo(312 - 128 / 60, 2);
  });
  it("joined in the month, no day off set, part-time or a month not over: the hours worked", () => {
    expect(run("2026-11-01", "2026-11-30", { ...FARUK, startDate: "2026-11-23" }).rule).toBe("joined this month");
    expect(run("2026-11-01", "2026-11-30", { ...FARUK, daysOff: [] }).rule).toBe("no day off set");
    expect(run("2026-11-01", "2026-11-30", { ...FARUK, employmentType: "part-time" }).rule).toBe("part-time");
    const running = run("2026-11-01", "2026-11-30", FARUK, {}, { today: "2026-11-20" });
    expect(running.rule).toBe("month not over");
    expect(running.basic).toBe(300);
  });
  it("off unless the branch sets the days", () => {
    const m = monthlyHours({ days: month("2026-11-01", "2026-11-30", FARUK), staff: FARUK, settings: {}, from: "2026-11-01", to: "2026-11-30" });
    expect([m.rule, m.basic]).toEqual(["off", 300]);
  });
});

describe("work on the weekly day off is all OT", () => {
  const at = (date, hm, next = false) => {
    const d = new Date(`${date}T${hm}:00+08:00`);
    if (next) d.setUTCDate(d.getUTCDate() + 1);
    return { seconds: Math.floor(d.getTime() / 1000) };
  };
  const settings = { timeZone: "Asia/Kuala_Lumpur", dayCutoffTime: "05:00", offDayWorkIsOt: true, otStepMinutes: 30, otRoundUpAfterMinutes: 15 };
  const rowshan = { daysOff: [2], basicHoursPerDay: 12, hasPaidBreak: true, employmentType: "full-time" }; // Tuesdays
  it("Rowshan on Tuesday 3 Nov: 0 basic, the whole day OT; Monday is normal", () => {
    const punches = [
      { type: "in", timestamp: at("2026-11-02", "14:00") }, { type: "out", timestamp: at("2026-11-02", "02:00", true) },
      { type: "in", timestamp: at("2026-11-03", "14:00") }, { type: "out", timestamp: at("2026-11-03", "02:00", true) },
    ];
    const { days } = computeAttendance({ punches, staff: rowshan, settings });
    const [mon, tue] = days;
    expect([mon.basic, mon.ot, mon.offDay]).toEqual([12, 1, undefined]);
    expect([tue.basic, tue.ot, tue.offDay]).toEqual([0, 13, true]);
  });
});
