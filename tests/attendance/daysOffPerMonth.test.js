// Days off a month instead of a weekly day off (owner, 7 Dec 2026, Lazeez Bistro: Maha Rani,
// 8 h a day 11:00–19:00, 4 paid days off a month; joined 16 Nov → 2 paid, the rest not paid).
import { describe, expect, it } from "vitest";
import { computeAttendance } from "@/lib/attendance/computeHours";
import { monthlyHours } from "@/lib/attendance/monthlyBasic";
import { monthHow } from "@/lib/attendance/hoursReport";

const at = (date, hm) => ({ seconds: Math.floor(new Date(`${date}T${hm}:00+08:00`).getTime() / 1000) });
const SET = { timeZone: "Asia/Kuala_Lumpur", dayCutoffTime: "05:00", shiftsEnabled: true, earlyLeaveGraceMinutes: 0, monthlyBasicDays: 26, offDayWorkIsOt: true, otStepMinutes: 30, otRoundUpAfterMinutes: 15 };
const RANI = { id: "r1", firstName: "Maha", lastName: "Rani", employmentType: "full-time", shiftStart: "11:00", shiftEnd: "19:00", overtime: "none", daysOffPerMonth: 4 };
const punchesOn = (dates, out = "19:00") => dates.flatMap((d) => [
  { id: `${d}i`, staffId: "r1", type: "in", date: d, timestamp: at(d, "10:58") },
  { id: `${d}o`, staffId: "r1", type: "out", date: d, timestamp: at(d, out) },
]);
const nov = (n) => `2026-11-${String(n).padStart(2, "0")}`;
const month = (staff, dates, out) => {
  const { days } = computeAttendance({ punches: punchesOn(dates, out), staff, settings: SET });
  return monthlyHours({ days, staff, settings: SET, from: "2026-11-01", to: "2026-11-30", today: "2026-12-07" });
};

describe("joined in the month: a share of the days off is paid", () => {
  // her sheet: 16–21 and 24–27 worked (10 days); 22, 23, 28, 29, 30 off
  const worked = [16, 17, 18, 19, 20, 21, 24, 25, 26, 27].map(nov);
  const m = month({ ...RANI, startDate: "2026-11-16" }, worked);
  it("80 h worked + 2 paid days off = 96 h; 3 days off not paid", () => {
    expect(m).toMatchObject({ rule: "days off a month", basic: 96, ot: 0, allowance: 2, paidDaysOff: 2, unpaidDaysOff: 3, workedDays: 10, part: true });
  });
  it("says how", () => {
    expect(monthHow({ month: m })).toBe("Part month (15 days): hours worked + 2 paid days off (2 allowed); 3 days off not paid (−24h)");
  });
});

describe("a full month", () => {
  const all = Array.from({ length: 30 }, (_, i) => nov(i + 1));
  it("26 days worked, 4 off: the month's 208 h", () => {
    expect(month(RANI, all.slice(0, 26)).basic).toBe(208);
  });
  it("25 days worked, 5 off: one day not paid", () => {
    const m = month(RANI, all.slice(0, 25));
    expect([m.basic, m.unpaidDaysOff]).toEqual([200, 1]);
  });
  it("every day worked: still 208 (no OT under 'none')", () => {
    const m = month(RANI, all);
    expect([m.basic, m.ot]).toEqual([208, 0]);
  });
  it("time short on a day comes off", () => {
    expect(month(RANI, all.slice(0, 26), "18:30").basic).toBe(208 - 26 * 0.5);
  });
});

describe("only without a weekly day off", () => {
  it("a weekly day off wins", () => {
    const m = month({ ...RANI, daysOff: [0], daysOffSince: "2026-11-01" }, [nov(2)]);
    expect(m.rule).toBe("monthly");
  });
  it("a month still running is hours so far", () => {
    const { days } = computeAttendance({ punches: punchesOn([nov(2)]), staff: RANI, settings: SET });
    expect(monthlyHours({ days, staff: RANI, settings: SET, from: "2026-11-01", to: "2026-11-30", today: "2026-11-10" }).rule).toBe("month not over");
  });
});
