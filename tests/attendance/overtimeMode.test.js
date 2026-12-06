// staff.overtime (7 Dec 2026): Lazeez Bistro staff punch at Bukit Bintang, travel both ways,
// and work 11:00–23:00. Their punches before/after don't count; only Nuruzzaman gets OT, past 23:00.
import { describe, expect, it } from "vitest";
import { computeAttendance } from "@/lib/attendance/computeHours";
import { overtimeMode } from "@/lib/attendance/shifts";

const at = (date, hm, next = false) => {
  const d = new Date(`${date}T${hm}:00+08:00`);
  if (next) d.setUTCDate(d.getUTCDate() + 1);
  return { seconds: Math.floor(d.getTime() / 1000) };
};
const SET = { timeZone: "Asia/Kuala_Lumpur", dayCutoffTime: "05:00", shiftsEnabled: true, earlyLeaveGraceMinutes: 0, otStepMinutes: 30, otRoundUpAfterMinutes: 15, lateMarkAfterMinutes: 10, offDayWorkIsOt: true };
const BISTRO = { id: "k1", firstName: "Kawsar", lastName: "Ahmed", shiftStart: "11:00", shiftEnd: "23:00", employmentType: "full-time", overtime: "none" };
const day = (staff, inAt, outAt, outNext = false, date = "2026-11-03") =>
  computeAttendance({
    punches: [
      { id: "i", staffId: staff.id, type: "in", date, timestamp: at(date, inAt) },
      { id: "o", staffId: staff.id, type: "out", date, timestamp: at(date, outAt, outNext) },
    ],
    staff,
    settings: SET,
  }).days[0];

describe("overtime: none (shift times only)", () => {
  it("10:35 → 23:34 is 12 h, no OT, no early-OT request", () => {
    const d = day(BISTRO, "10:35", "23:34");
    expect([d.basic, d.ot, d.otApproval, d.lateMinutes]).toEqual([12, 0, "none", 0]);
    expect(d.notes.join(" ")).toContain("after shift end (no OT)");
  });
  it("an hour early is still not OT", () => {
    const d = day(BISTRO, "10:00", "00:20", true);
    expect([d.basic, d.ot, d.otApproval]).toEqual([12, 0, "none"]);
  });
  it("leaving early still comes off", () => {
    expect(day(BISTRO, "10:35", "22:30").basic).toBeCloseTo(11.5, 5);
  });
  it("coming late is marked and paid from the punch", () => {
    const d = day(BISTRO, "11:20", "23:10");
    expect(d.lateMinutes).toBe(20);
    expect(d.basic).toBeCloseTo(11 + 40 / 60, 5);
  });
  it("the weekly day off worked is all OT, still only 11–23", () => {
    const d = day({ ...BISTRO, daysOff: [2] }, "10:35", "23:40"); // 3 Nov is a Tuesday
    expect([d.offDay, d.basic, d.ot]).toEqual([true, 0, 12]);
  });
});

describe("overtime: afterShift (Nuruzzaman)", () => {
  const NURU = { ...BISTRO, id: "n1", firstName: "Nuruzzaman", overtime: "afterShift" };
  it("10:00 in is paid from 11:00 with no request; out 02:00 is 3 h OT", () => {
    const d = day(NURU, "10:00", "02:00", true);
    expect([d.basic, d.ot, d.otApproval]).toEqual([12, 3, "none"]);
  });
  it("out 23:34 is 30 min OT (30-min steps, up after 15)", () => {
    expect(day(NURU, "10:35", "23:34").ot).toBe(0.5);
  });
  it("out 23:10 is no OT", () => {
    expect(day(NURU, "10:35", "23:10").ot).toBe(0);
  });
});

describe("the default is the branch's rules", () => {
  it("an unknown or empty value is auto", () => {
    expect(overtimeMode({})).toBe("auto");
    expect(overtimeMode({ overtime: "" })).toBe("auto");
    expect(overtimeMode({ overtime: "x" })).toBe("auto");
  });
  it("auto: an hour early waits for approval, and past the end is OT", () => {
    const d = day({ ...BISTRO, overtime: "" }, "10:00", "23:34");
    expect(d.otApproval).toBe("pending");
    expect(d.ot).toBe(0.5);
  });
});
