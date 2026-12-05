// The owner's pay rules for Lazeez (5 Dec 2026), as branch settings.
import { describe, expect, it } from "vitest";
import { computeAttendance, roundOt } from "@/lib/attendance/computeHours";

const LAZEEZ = {
  timeZone: "Asia/Kuala_Lumpur",
  dayCutoffTime: "05:00",
  minBreakMinutes: 60,
  otStepMinutes: 30,
  otRoundUpAfterMinutes: 15,
  shortDayGraceMinutes: 15,
  shortDayGraceDays: 4,
};
// 12 h a day: 11 h of work + 1 h free (paid break)
const STAFF = { id: "s1", employmentType: "full-time", basicHoursPerDay: 12, hasPaidBreak: true };

// "HH:mm" on a KL day (after midnight = the next calendar day, same business day)
const at = (day, hm) => {
  const [h, m] = hm.split(":").map(Number);
  const d = new Date(`2026-11-${String(day + (h < 5 ? 1 : 0)).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+08:00`);
  return { seconds: Math.floor(d.getTime() / 1000) };
};
const dayOf = (day, ...times) => times.map((t, i) => ({ type: i % 2 ? "out" : "in", timestamp: at(day, t) }));
const one = (punches, settings = LAZEEZ, staff = STAFF) => computeAttendance({ punches, staff, settings }).days[0];
const hm = (h) => Math.round(h * 60);

describe("OT in half hours", () => {
  it("15 min → 0, 20 → 30, 40 → 30, 45 → 30, 46 → 60, 1h10 → 1h, 1h20 → 1h30", () => {
    const r = (min) => hm(roundOt(min / 60, 30, 15));
    expect([15, 20, 40, 45, 46, 70, 80].map(r)).toEqual([0, 30, 30, 30, 60, 60, 90]);
    expect(r(0)).toBe(0);
    expect(roundOt(0.3 / 60, 30, 15)).toBe(0); // under a minute
    expect(roundOt(0.4, 0, 15)).toBe(0.4); // no step: as it is
  });
});

describe("a Lazeez day (14:00 → 02:00, 1 h break)", () => {
  it("the normal day: 11 h work + 1 h free = 12 basic, no OT", () => {
    const d = one(dayOf(12, "14:00", "18:00", "19:00", "02:00"));
    expect(hm(d.basic)).toBe(720);
    expect(d.ot).toBe(0);
  });
  it("a 50 min break still counts as 1 h: the 10 min don't become OT", () => {
    const d = one(dayOf(12, "14:00", "18:00", "18:50", "02:00"));
    expect(hm(d.basic)).toBe(720);
    expect(d.ot).toBe(0);
    expect(d.notes.join()).toContain("Break 50 min counted as 60");
  });
  it("no break punched (Ali, break taken in the first hour): 15:00 → 02:00 is 11 h, + 1 = 12", () => {
    const d = one(dayOf(12, "15:00", "02:00"));
    expect(hm(d.basic)).toBe(720);
    expect(d.ot).toBe(0);
  });
  it("12 h of work with no break (Zehad): + 1 h free = 1 h OT", () => {
    const d = one(dayOf(12, "14:00", "02:00"));
    expect(hm(d.basic)).toBe(720);
    expect(hm(d.ot)).toBe(60);
  });
  it("stayed till 02:15 → no OT; 02:20 → 30 min; 02:40 → 30 min; 02:46 → 1 h", () => {
    const ot = (out) => hm(one(dayOf(12, "14:00", "18:00", "19:00", out)).ot);
    expect([ot("02:15"), ot("02:20"), ot("02:40"), ot("02:46")]).toEqual([0, 30, 30, 60]);
  });
  it("10 min late (11 h 50 m) is paid 12 h; 20 min late is not", () => {
    const late10 = one(dayOf(12, "14:10", "18:00", "19:00", "02:00"));
    expect(hm(late10.basic)).toBe(720);
    expect(late10.notes.join()).toContain("paid in full (grace 1 of 4)");
    const late20 = one(dayOf(12, "14:20", "18:00", "19:00", "02:00"));
    expect(hm(late20.basic)).toBe(700);
  });
  it("the grace is for 4 days a month: the 5th short day is paid as worked", () => {
    const punches = [12, 13, 14, 15, 16].flatMap((d) => dayOf(d, "14:00", "18:00", "19:00", "01:50"));
    const { days, totals } = computeAttendance({ punches, staff: STAFF, settings: LAZEEZ });
    expect(days.map((d) => hm(d.basic))).toEqual([720, 720, 720, 720, 710]);
    expect(hm(totals.basic)).toBe(720 * 4 + 710);
  });
});

describe("without the rules (other branches)", () => {
  it("every minute counts, as before", () => {
    const plain = { timeZone: "Asia/Kuala_Lumpur", dayCutoffTime: "05:00" };
    const d = one(dayOf(12, "14:00", "18:00", "18:50", "02:15"), plain);
    expect(hm(d.basic)).toBe(720);
    expect(hm(d.ot)).toBe(25); // 11 h 25 m worked + 1 h = 12 h 25 m
  });
});

describe("with a shift (14:00 → 02:00): coming early (6 Dec 2026)", () => {
  const SHIFTED = { ...STAFF, shiftStart: "14:00", shiftEnd: "02:00" };
  const WITH = { ...LAZEEZ, shiftsEnabled: true, earlyOtMinutes: 30 };
  const run = (punches, otApprovals) => computeAttendance({ punches, staff: SHIFTED, settings: WITH, otApprovals }).days[0];
  it("the normal day is still 12, no OT", () => {
    const d = run(dayOf(12, "14:00", "18:00", "19:00", "02:00"));
    expect([hm(d.basic), hm(d.ot)]).toEqual([720, 0]);
  });
  it("20 min early: paid from 14:00, not OT", () => {
    const d = run(dayOf(12, "13:40", "18:00", "19:00", "02:00"));
    expect([hm(d.basic), hm(d.ot)]).toEqual([720, 0]);
    expect(d.otApproval).toBe("none");
  });
  it("2 h early: waits for approval (unpaid); approved, it is OT", () => {
    const punches = dayOf(12, "12:00", "18:00", "19:00", "02:00");
    const waiting = run(punches);
    expect(waiting.otApproval).toBe("pending");
    expect([hm(waiting.basic), hm(waiting.ot)]).toEqual([720, 0]);
    const ok = run(punches, { "2026-11-12": "approved" });
    expect([hm(ok.basic), hm(ok.ot)]).toEqual([720, 120]);
  });
  it("a 50 min break counts as 60 with a shift too", () => {
    const d = run(dayOf(12, "14:00", "18:00", "18:50", "02:00"));
    expect([hm(d.basic), hm(d.ot)]).toEqual([720, 0]);
    expect(d.notes.join()).toContain("Break 50 min counted as 60");
  });
  it("no break punched (Zehad): 12 h + 1 h free = 1 h OT, as without a shift", () => {
    const d = run(dayOf(12, "14:00", "02:00"));
    expect([hm(d.basic), hm(d.ot)]).toEqual([720, 60]);
  });
  it("stayed till 02:20: 30 min OT", () => {
    const d = run(dayOf(12, "14:00", "18:00", "19:00", "02:20"));
    expect(hm(d.ot)).toBe(30);
  });
});
