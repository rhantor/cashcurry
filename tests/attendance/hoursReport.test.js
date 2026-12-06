// The Attendance Log's Export (6 Dec 2026): Summary + one sheet per person, the same
// numbers payroll imports (the month's basic).
import { describe, expect, it } from "vitest";
import XLSX from "xlsx-js-style";
import { buildHoursWorkbook, checkOf, hoursReportFileName, hoursReportPeople, monthHow, paidBreakText, rulesText, summaryRow } from "@/lib/attendance/hoursReport";
import { monthlyHours } from "@/lib/attendance/monthlyBasic";
import { computeAttendance } from "@/lib/attendance/computeHours";

const TZ = "Asia/Kuala_Lumpur";
const at = (date, hm, next = false) => {
  const d = new Date(`${date}T${hm}:00+08:00`);
  if (next) d.setUTCDate(d.getUTCDate() + 1);
  return { seconds: Math.floor(d.getTime() / 1000) };
};
const SETTINGS = { timeZone: TZ, dayCutoffTime: "05:00", otStepMinutes: 30, otRoundUpAfterMinutes: 15, shortDayGraceMinutes: 15, shortDayGraceDays: 4, monthlyBasicDays: 26, offDayWorkIsOt: true, earlyLeaveGraceMinutes: 0 };
// Mondays off, 12 h a day, paid break on days of 8 h+
const FARUK = { id: "f1", firstName: "Md", lastName: "Faruk", daysOff: [1], basicHoursPerDay: 12, employmentType: "full-time", hasPaidBreak: true, requireFullShiftForBreak: true, fullShiftHours: 8 };
const NEW = { id: "n1", firstName: "New", lastName: "Hire", daysOff: [2], basicHoursPerDay: 12, employmentType: "full-time", startDate: "2026-11-20" };

// 14:00 → 02:00 every scheduled day of November, except `skip`
function month(staff, skip = []) {
  const out = [];
  for (let d = new Date("2026-11-01T12:00:00Z"); d <= new Date("2026-11-30T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    if (staff.daysOff.includes(d.getUTCDay()) || skip.includes(date) || (staff.startDate && date < staff.startDate)) continue;
    out.push({ id: `${staff.id}-${date}-i`, staffId: staff.id, type: "in", date, timestamp: at(date, "14:00") });
    out.push({ id: `${staff.id}-${date}-o`, staffId: staff.id, type: "out", date, timestamp: at(date, "02:00", true) });
  }
  return out;
}
const punches = [...month(FARUK, ["2026-11-21"]), ...month(NEW)];
const base = { staffList: [NEW, FARUK], punches, settings: SETTINGS, from: "2026-11-01", to: "2026-11-30", today: "2026-12-06" };

describe("the people in the report", () => {
  const people = hoursReportPeople(base);
  it("everyone with punches, by name, with each day's punches on the branch's clock", () => {
    expect(people.map((p) => p.name)).toEqual(["Md Faruk", "New Hire"]);
    const day = people[0].days.find((d) => d.date === "2026-11-02");
    expect(day).toBeUndefined(); // a Monday: his day off
    const tue = people[0].days.find((d) => d.date === "2026-11-03");
    expect(tue.punches).toEqual([{ type: "in", at: "14:00" }, { type: "out", at: "02:00" }]);
  });
  it("the month's basic is what payroll imports: 312 less a missed day", () => {
    const faruk = people[0];
    const { days } = computeAttendance({ punches: punches.filter((p) => p.staffId === "f1"), staff: FARUK, settings: SETTINGS });
    const payroll = monthlyHours({ days, staff: FARUK, settings: SETTINGS, from: "2026-11-01", to: "2026-11-30", today: "2026-12-06" });
    expect(summaryRow(faruk).basic).toBe(payroll.basic);
    expect(summaryRow(faruk).ot).toBe(payroll.ot);
    expect(payroll.basic).toBe(300);
    expect(monthHow(faruk)).toBe("312h month, off Mon; 1 day missed (−12h)");
  });
  it("someone who joined in the month gets the hours worked", () => {
    expect(people[1].month.rule).toBe("joined this month");
    expect(monthHow(people[1])).toBe("Joined this month: hours worked");
  });
});

describe("the workbook", () => {
  const people = hoursReportPeople(base);
  const wb = buildHoursWorkbook(XLSX, { branch: "Demo Curry House", ...base, people });
  it("a Summary, then a sheet per person", () => {
    expect(wb.SheetNames).toEqual(["Summary", "Md Faruk", "New Hire"]);
  });
  it("the Summary carries the month basic and OT in decimals", () => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets.Summary, { header: 1, defval: "" });
    const faruk = rows.find((r) => r[1] === "Md Faruk");
    expect(faruk[10]).toBe(300);
    expect(faruk[11]).toBe(summaryRow(people[0]).ot);
    expect(rows[1][0]).toContain("OT in 30-min steps");
  });
  it("a person's sheet marks days off, the day missed, and the month basic", () => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets["Md Faruk"], { header: 1, defval: "" });
    const byDate = Object.fromEntries(rows.filter((r) => /Nov$/.test(r[0])).map((r) => [r[0], r]));
    expect(byDate["2 Nov"][2]).toBe("Day off");
    expect(byDate["21 Nov"][2]).toBe("Not in");
    expect(byDate["3 Nov"][2]).toBe("14:00");
    const monthRow = rows.find((r) => r[0] === "Month basic");
    expect(monthRow[11]).toBeCloseTo(300 / 24, 6); // h:mm cells are days
  });
  it("a month still running stops at today", () => {
    const running = buildHoursWorkbook(XLSX, { ...base, today: "2026-11-10", people: hoursReportPeople({ ...base, today: "2026-11-10" }) });
    const rows = XLSX.utils.sheet_to_json(running.Sheets["Md Faruk"], { header: 1, defval: "" });
    expect(rows.some((r) => r[0] === "11 Nov")).toBe(false);
    expect(rows.some((r) => r[0] === "10 Nov")).toBe(true);
  });
  it("writes a file", () => {
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    expect(buf.length).toBeGreaterThan(1000);
  });
});

describe("small helpers", () => {
  it("file name", () => {
    expect(hoursReportFileName("Lazeez Arabic", "2026-11-01", "2026-11-30")).toBe("Lazeez_Arabic_Hours_1-30_Nov_2026.xlsx");
  });
  it("days to check", () => {
    expect(checkOf({ punches: [{ type: "out", at: "01:00" }] })).toMatch(/Starts with an OUT/);
    expect(checkOf({ punches: [{ type: "in", at: "14:00" }] })).toMatch(/No clock-out/);
    expect(checkOf({ punches: [{ type: "in", at: "14:00" }, { type: "out", at: "02:00" }] })).toBe("");
  });
  it("paid break and rules in words", () => {
    expect(paidBreakText(FARUK)).toBe("1h on days of 8h+ work (counted in Basic)");
    expect(paidBreakText({})).toBe("no");
    expect(rulesText({})).toBe("");
  });
});
