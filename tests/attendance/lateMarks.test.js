// Late marks (owner, 7 Dec 2026): marked only past the branch's minutes (Lazeez 10), and from
// a person's own "late counted from" time when set (Ali: start 14:00, comes 15:00 with
// permission). Marking only: hours and pay don't change.
import { describe, expect, it } from "vitest";
import XLSX from "xlsx-js-style";
import { computeAttendance } from "@/lib/attendance/computeHours";
import { buildHoursWorkbook, hoursReportPeople, summaryRow } from "@/lib/attendance/hoursReport";

const at = (date, hm, next = false) => {
  const d = new Date(`${date}T${hm}:00+08:00`);
  if (next) d.setUTCDate(d.getUTCDate() + 1);
  return { seconds: Math.floor(d.getTime() / 1000) };
};
const SET = { timeZone: "Asia/Kuala_Lumpur", dayCutoffTime: "05:00", shiftsEnabled: true, earlyLeaveGraceMinutes: 0 };
const STAFF = { id: "s1", firstName: "Md", lastName: "Nure", shiftStart: "14:00", shiftEnd: "02:00", basicHoursPerDay: 12, employmentType: "full-time" };
const day = (staffId, date, inAt) => [
  { id: `${staffId}${date}i`, staffId, type: "in", date, timestamp: at(date, inAt) },
  { id: `${staffId}${date}o`, staffId, type: "out", date, timestamp: at(date, "02:00", true) },
];
const run = (staff, settings, inAt) => computeAttendance({ punches: day(staff.id, "2026-11-03", inAt), staff, settings }).days[0];

describe("marked late only past the branch's minutes", () => {
  it("with no setting, a minute late is late (as before)", () => {
    expect(run(STAFF, SET, "14:01").lateMinutes).toBeCloseTo(1, 5);
  });
  it("10 min: 14:10 is not marked, 14:11 is (and shows all 11 min)", () => {
    const S = { ...SET, lateMarkAfterMinutes: 10 };
    expect(run(STAFF, S, "14:10").lateMinutes).toBe(0);
    expect(run(STAFF, S, "14:11").lateMinutes).toBeCloseTo(11, 5);
    expect(run(STAFF, S, "14:11").notes).toContain("Late 11 min");
    expect(run(STAFF, S, "14:10").notes.some((n) => n.startsWith("Late"))).toBe(false);
  });
  it("hours are the same either way", () => {
    const a = run(STAFF, SET, "14:10");
    const b = run(STAFF, { ...SET, lateMarkAfterMinutes: 10 }, "14:10");
    expect([b.worked, b.basic, b.ot]).toEqual([a.worked, a.basic, a.ot]);
  });
});

describe("a person's own 'late counted from'", () => {
  const ALI = { ...STAFF, id: "a1", firstName: "Ali", lastName: "Ahmadi", lateFrom: "15:00", hasPaidBreak: true };
  const S = { ...SET, lateMarkAfterMinutes: 10 };
  it("15:00 and 15:10 are on time; 15:25 is 25 min late", () => {
    expect(run(ALI, S, "15:00").lateMinutes).toBe(0);
    expect(run(ALI, S, "15:10").lateMinutes).toBe(0);
    expect(run(ALI, S, "15:25").lateMinutes).toBeCloseTo(25, 5);
  });
  it("his hours don't change", () => {
    const without = run({ ...ALI, lateFrom: "" }, S, "15:25");
    const withIt = run(ALI, S, "15:25");
    expect([withIt.worked, withIt.basic, withIt.ot]).toEqual([without.worked, without.basic, without.ot]);
  });
  it("works for a shift past midnight too (start 22:00, late from 23:00)", () => {
    const night = { ...STAFF, id: "n1", shiftStart: "22:00", shiftEnd: "04:00", lateFrom: "23:00" };
    const punches = [
      { id: "1", staffId: "n1", type: "in", date: "2026-11-03", timestamp: at("2026-11-03", "23:30") },
      { id: "2", staffId: "n1", type: "out", date: "2026-11-03", timestamp: at("2026-11-03", "04:00", true) },
    ];
    expect(computeAttendance({ punches, staff: night, settings: { ...SET, dayCutoffTime: "05:00" } }).days[0].lateMinutes).toBeCloseTo(30, 5);
  });
});

describe("no late on the weekly day off, and whole minutes", () => {
  const S = { ...SET, lateMarkAfterMinutes: 10, offDayWorkIsOt: true };
  it("a day off worked from 19:09 is OT, not late", () => {
    const off = { ...STAFF, daysOff: [2] }; // Tuesdays; 3 Nov is a Tuesday
    const d = run(off, S, "19:09");
    expect([d.offDay, d.lateMinutes]).toEqual([true, 0]);
    expect(d.notes.some((n) => n.startsWith("Late"))).toBe(false);
  });
  it("10 min and some seconds is 10 min: not marked", () => {
    const punches = [
      { id: "i", staffId: "s1", type: "in", date: "2026-11-03", timestamp: { seconds: at("2026-11-03", "14:10").seconds + 25 } },
      { id: "o", staffId: "s1", type: "out", date: "2026-11-03", timestamp: at("2026-11-03", "02:00", true) },
    ];
    expect(computeAttendance({ punches, staff: STAFF, settings: S }).days[0].lateMinutes).toBe(0);
  });
});

describe("the hours report shows it", () => {
  const S = { ...SET, lateMarkAfterMinutes: 10 };
  const punches = [...day("s1", "2026-11-03", "14:25"), ...day("s1", "2026-11-04", "14:05"), ...day("s1", "2026-11-05", "14:40")];
  const people = hoursReportPeople({ staffList: [STAFF], punches, settings: S, from: "2026-11-01", to: "2026-11-30", today: "2026-12-07" });
  it("late days and minutes in the Summary", () => {
    expect(summaryRow(people[0])).toMatchObject({ lateDays: 2, lateMinutes: 65 });
    const wb = buildHoursWorkbook(XLSX, { branch: "Demo", from: "2026-11-01", to: "2026-11-30", today: "2026-12-07", settings: S, people });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets.Summary, { header: 1, defval: "" });
    const head = rows.find((r) => r[0] === "#");
    const me = rows.find((r) => r[1] === "Md Nure");
    expect(me[head.indexOf("Late (days)")]).toBe(2);
    expect(me[head.indexOf("Late (min)")]).toBe(65);
    expect(rows[1][0]).toContain("late is marked when more than 10 min");
  });
  it("the minutes on the day, in the person's sheet", () => {
    const wb = buildHoursWorkbook(XLSX, { branch: "Demo", from: "2026-11-01", to: "2026-11-30", today: "2026-12-07", settings: S, people });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets["Md Nure"], { header: 1, defval: "" });
    const col = rows.find((r) => r[0] === "Date").indexOf("Late (min)");
    const byDate = Object.fromEntries(rows.map((r) => [r[0], r]));
    expect(byDate["3 Nov"][col]).toBe(25);
    expect(byDate["4 Nov"][col]).toBe("");
    expect(byDate["5 Nov"][col]).toBe(40);
    expect(byDate.Total[col]).toBe("65 · 2d");
  });
});
