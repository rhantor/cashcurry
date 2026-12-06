// Single source of truth for turning attendance punches into worked / basic /
// OT hours. Used by the Attendance Log (timecard export + monthly summary) and,
// from Phase 4, the payroll importer — so every screen agrees on the numbers.
//
// Dates are derived from LOCAL time, not UTC. The old inline logic used
// `new Date(...).toISOString()`, which shifts the calendar day for anyone east
// or west of UTC (e.g. an early-morning punch in Malaysia/UTC+8 rolled to the
// previous day). All day bucketing here uses local date parts.
//
// When shift templates are enabled and the staff member has one, hours are
// measured against the SHIFT (see lib/attendance/shifts.js) instead of a flat
// daily limit. Without a shift the original behaviour is preserved exactly.

import { overtimeMode, parseTimeToMinutes, resolveStaffShift, shiftLabel, shiftRules, shiftWindow } from "./shifts";
import { businessDateFor, clockText } from "../region/businessDay";
import { isDayOff } from "./monthlyBasic";

// The branch's time zone (17 Nov 2026) — settings.timeZone, from useRegion — so a
// punch reads and counts on Malaysia's clock even when seen from Bangladesh.
// Without one, this device's clock, as before.

// Local YYYY-MM-DD (never UTC).
export function toLocalDateStr(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Today's date string in local time — the correct default for "today".
export const todayLocalStr = () => toLocalDateStr(new Date());

// Which attendance day a punch belongs to, honoring the branch's day-cutoff
// (shifts before the cutoff roll to the previous day — e.g. a 2am punch on a
// night shift counts for the day before).
export function getAttendanceDate(timestamp, cutoffTime = "00:00", timeZone = null) {
  if (!timestamp?.seconds) return null;
  return businessDateFor(new Date(timestamp.seconds * 1000), cutoffTime || "00:00", timeZone);
}

// 24h clock label for a Firestore timestamp.
export function formatClock(ts, timeZone = null) {
  if (!ts?.seconds) return "—";
  return clockText(new Date(ts.seconds * 1000), timeZone);
}

// Format hours per the branch setting (decimal "8.50" or "hh:mm" "08:30").
export function formatHours(hours, settings) {
  const h = Number(hours) || 0;
  if (settings?.hoursFormat === "hhmm") {
    const hh = Math.floor(h);
    const mm = Math.round((h - hh) * 60);
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }
  return h.toFixed(2);
}

// "12h 02m" — a length of time for people to read (the Attendance Log, 15 Nov).
export function formatDuration(hours) {
  const total = Math.max(0, Math.round((Number(hours) || 0) * 60));
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, "0")}m`;
}

// Minutes between a punch out and the next punch in on one day: the breaks.
export function breakMinutes(dayPunches) {
  const sorted = [...(dayPunches || [])].sort((a, b) => (a.timestamp?.seconds || 0) - (b.timestamp?.seconds || 0));
  let mins = 0;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (sorted[i].type === "out" && sorted[i + 1].type === "in") {
      mins += ((sorted[i + 1].timestamp?.seconds || 0) - (sorted[i].timestamp?.seconds || 0)) / 60;
    }
  }
  return Math.round(mins);
}

// Pay rules (Lazeez, 5 Dec 2026) — branch settings, all off unless set:
//   minBreakMinutes        a break punched shorter than this counts as this long
//                          (50 min taken → 60 off: the 10 min saved isn't OT).
//                          A day with no break punched isn't touched.
//   otStepMinutes          OT is paid in steps of this (30)…
//   otRoundUpAfterMinutes  …a part step over this goes up, up to it goes down
//                          (15: 15 min → 0, 20 → 30, 45 → 30, 46 → 60).
//   shortDayGraceMinutes   a full-time day short of its basic by up to this is paid
//   shortDayGraceDays      in full, on at most this many days a month (the first).
const n0 = (v) => (Number.isFinite(Number(v)) && v !== "" && v !== null ? Number(v) : 0);
export function payRules(settings) {
  return {
    minBreakMinutes: n0(settings?.minBreakMinutes),
    otStepMinutes: n0(settings?.otStepMinutes),
    otRoundUpAfterMinutes: n0(settings?.otRoundUpAfterMinutes),
    shortDayGraceMinutes: n0(settings?.shortDayGraceMinutes),
    shortDayGraceDays: n0(settings?.shortDayGraceDays),
  };
}

/** OT hours in steps: a part step over `upAfter` minutes goes up, the rest down. */
export function roundOt(hours, step, upAfter = 0) {
  const m = Math.round((Number(hours) || 0) * 60);
  if (!step) return Math.max(0, Number(hours) || 0);
  if (m <= 0) return 0;
  const base = Math.floor(m / step) * step;
  return (m - base > upAfter ? base + step : base) / 60;
}

// Pair consecutive in→out punches for one day and sum the clocked time.
function pairPunches(dayPunches, timeZone = null) {
  const sorted = [...dayPunches].sort(
    (a, b) => (a.timestamp?.seconds || 0) - (b.timestamp?.seconds || 0)
  );
  let clockedMillis = 0;
  const pairs = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (sorted[i].type === "in" && sorted[i + 1].type === "out") {
      clockedMillis +=
        (sorted[i + 1].timestamp.seconds - sorted[i].timestamp.seconds) * 1000;
      pairs.push({ in: formatClock(sorted[i].timestamp, timeZone), out: formatClock(sorted[i + 1].timestamp, timeZone) });
      i += 1;
    }
  }
  return { clockedMillis, pairs };
}

// Split worked hours into basic/OT against a daily limit, then fold in the
// paid-break bonus (fills remaining basic room first, spilling into OT).
function splitHours({ worked, staff, dailyLimit }) {
  const isFullTime = staff.employmentType !== "part-time";

  let basic = worked;
  let ot = 0;
  if (isFullTime) {
    basic = Math.min(worked, dailyLimit);
    ot = Math.max(0, worked - dailyLimit);
  }

  let bonus = 0;
  if (worked > 0 && staff.hasPaidBreak) {
    const meets =
      !staff.requireFullShiftForBreak ||
      worked >= (Number(staff.fullShiftHours) || 7.5);
    if (meets) bonus = 1;
  }

  if (bonus) {
    if (isFullTime && basic < dailyLimit) {
      const toBasic = Math.min(1, dailyLimit - basic);
      basic += toBasic;
      ot += 1 - toBasic;
    } else {
      ot += 1;
    }
  }

  return { basic, ot, bonus, total: basic + ot };
}

// Zeroed shift fields, so every day row has the same shape whether or not
// shifts are in play.
const NO_SHIFT_INFO = {
  shift: null, // "HH:mm–HH:mm" when the day was measured against a shift
  lateMinutes: 0,
  earlyMinutes: 0,
  earlyLeaveMinutes: 0,
  otApproval: "none", // 'none' | 'pending' | 'approved' | 'rejected'
  notes: [],
};

// Hours for one staff member on one day.
//   worked — payable clocked hours (clamped to the shift when one applies)
//   basic  — up to the daily limit (full-time); all worked hours (part-time)
//   ot     — hours beyond the daily limit (full-time only)
//   bonus  — 1 if eligible for a paid break that day, else 0
//   total  — basic + ot (bonus already folded in)
// Pass `shift` (+ `rules`, `otApproval`) to measure against a shift instead of
// the flat basicHoursPerDay.
export function computeDayHours({ dayPunches, staff, date, shift, rules, otApproval, timeZone = null, pay = null }) {
  const { clockedMillis, pairs } = pairPunches(dayPunches, timeZone);
  // breaks between an out and the next in, and still clocked in at the end
  const breaks = breakMinutes(dayPunches);
  const sorted = [...dayPunches].sort((a, b) => (a.timestamp?.seconds || 0) - (b.timestamp?.seconds || 0));
  const stillIn = sorted[sorted.length - 1]?.type === "in";

  const shiftResult = shift
    ? computeShiftDay({ dayPunches, staff, date, shift, rules, otApproval, clockedMillis, timeZone, pay })
    : null;
  // clocked: the plain in→out time, before a shift trims it to what is paid
  const clocked = clockedMillis / 3600000;
  if (shiftResult) return withOtSteps({ ...shiftResult, pairs, breakMinutes: breaks, stillIn, clocked, limit: shiftResult.limit }, pay);

  // a punched break shorter than the branch's minimum counts as the minimum
  const notes = [];
  let worked = clockedMillis / 3600000;
  if (pay?.minBreakMinutes && breaks > 0 && breaks < pay.minBreakMinutes) {
    worked = Math.max(0, worked - (pay.minBreakMinutes - breaks) / 60);
    notes.push(`Break ${breaks} min counted as ${pay.minBreakMinutes}`);
  }
  const dailyLimit = Number(staff.basicHoursPerDay) || 8;
  return withOtSteps({
    worked,
    ...splitHours({ worked, staff, dailyLimit }),
    pairs,
    breakMinutes: breaks,
    stillIn,
    clocked,
    ...NO_SHIFT_INFO,
    notes,
    limit: staff.employmentType !== "part-time" ? dailyLimit : null,
  }, pay);
}

// OT paid in steps (branch rule); basic is untouched.
function withOtSteps(day, pay) {
  if (!pay?.otStepMinutes || !(day.ot > 0)) return day;
  const ot = roundOt(day.ot, pay.otStepMinutes, pay.otRoundUpAfterMinutes);
  if (ot === day.ot) return day;
  const changed = Math.round(ot * 60) !== Math.round(day.ot * 60); // a few seconds aren't worth a note
  return { ...day, ot, total: day.basic + ot, otExact: day.ot, notes: changed ? [...(day.notes || []), `OT ${fmtMin(day.ot)} paid as ${fmtMin(ot)}`] : day.notes };
}
const fmtMin = (h) => { const m = Math.round(h * 60); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m} min`; };

// Shift-aware day. Returns null when the shift can't be applied (bad times, or
// a missing in/out punch) so the caller falls back to plain clocked hours.
//
// Arrival:  < earlyOtMinutes early → paid from shift start (no OT, not late)
//           ≥ earlyOtMinutes early → needs approval; approved pays from the
//                                    actual punch-in, otherwise from shift start
//           after shift start      → paid from the ACTUAL punch-in, flagged late
// Departure: within the grace window early → paid to shift end (full shift)
//            earlier than that              → paid to the actual punch-out
//            past shift end                 → automatic OT, no approval needed
function computeShiftDay({ dayPunches, staff, date, shift, rules, otApproval, clockedMillis, timeZone = null, pay = null }) {
  const win = shiftWindow(date, shift, timeZone);
  if (!win) return null;

  const sorted = [...dayPunches].sort(
    (a, b) => (a.timestamp?.seconds || 0) - (b.timestamp?.seconds || 0)
  );
  const firstIn = sorted.find((p) => p.type === "in" && p.timestamp?.seconds);
  const lastOut = [...sorted].reverse().find((p) => p.type === "out" && p.timestamp?.seconds);
  if (!firstIn || !lastOut) return null;

  const inMs = firstIn.timestamp.seconds * 1000;
  const outMs = lastOut.timestamp.seconds * 1000;
  if (outMs <= inMs) return null;

  // Unpaid gaps (out → next in) inside the day, so mid-shift breaks still come
  // off the clamped span. Most staff don't punch out for their break, so the
  // shift's declared unpaid break applies too — take whichever is longer rather
  // than the sum, or someone who *did* punch out would be deducted twice.
  let punchedBreakMillis = Math.max(0, outMs - inMs - clockedMillis);
  // the branch's shortest break (6 Dec 2026): a punched break under it counts as it
  const shortBreak = pay?.minBreakMinutes && punchedBreakMillis > 0 && punchedBreakMillis < pay.minBreakMinutes * 60000;
  const punchedBreakMin = Math.round(punchedBreakMillis / 60000);
  if (shortBreak) punchedBreakMillis = pay.minBreakMinutes * 60000;
  const breakMillis = Math.max(punchedBreakMillis, win.unpaidBreakMinutes * 60000);

  const { earlyOtMinutes, earlyLeaveGraceMinutes, lateMarkAfterMinutes = 0 } = rules || shiftRules(null);
  const startMs = win.start.getTime();
  const endMs = win.end.getTime();

  const earlyMinutes = Math.max(0, (startMs - inMs) / 60000);
  // Late is a mark, not pay (pay runs from the actual punch-in after the start).
  // `lateFrom` on the staff record moves where late is counted from (7 Dec 2026: Ali starts
  // at 14:00 but comes at 15:00 with permission, taking his break as that first hour), and
  // the branch's lateMarkAfterMinutes leaves small delays unmarked.
  const lateFromMin = parseTimeToMinutes(staff.lateFrom);
  const shiftStartMin = parseTimeToMinutes(shift.start);
  const lateBaseMs = lateFromMin !== null && shiftStartMin !== null ? startMs + (((lateFromMin - shiftStartMin) % 1440) + 1440) % 1440 * 60000 : startMs;
  const lateRaw = Math.round(Math.max(0, (inMs - lateBaseMs) / 60000)); // whole minutes, as the clock shows
  const lateMinutes = lateRaw > (Number(lateMarkAfterMinutes) || 0) ? lateRaw : 0;
  const earlyLeaveMinutes = Math.max(0, (endMs - outMs) / 60000);

  const notes = [];
  if (shortBreak) notes.push(`Break ${punchedBreakMin} min counted as ${pay.minBreakMinutes}`);
  const otMode = overtimeMode(staff);

  // Arrival. max() gives "from shift start" when early and "from actual" when
  // late; an approved early-OT request pulls it back to the actual punch-in.
  // Staff whose punches include travel (7 Dec 2026, Lazeez Bistro) never get early OT.
  let effectiveStart = Math.max(inMs, startMs);
  let approval = "none";
  if (otMode === "auto" && earlyMinutes >= earlyOtMinutes) {
    approval = otApproval || "pending";
    if (approval === "approved") {
      effectiveStart = inMs;
      notes.push(`Early OT approved (+${Math.round(earlyMinutes)} min)`);
    } else if (approval === "rejected") {
      notes.push(`Early OT rejected (${Math.round(earlyMinutes)} min not paid)`);
    } else {
      notes.push(`Early OT pending approval (${Math.round(earlyMinutes)} min)`);
    }
  }
  if (lateMinutes > 0) notes.push(`Late ${Math.round(lateMinutes)} min`);

  // Departure.
  let effectiveEnd = outMs;
  if (earlyLeaveMinutes > 0 && earlyLeaveMinutes <= earlyLeaveGraceMinutes) {
    effectiveEnd = endMs;
    notes.push(`Left ${Math.round(earlyLeaveMinutes)} min early (within grace)`);
  } else if (earlyLeaveMinutes > earlyLeaveGraceMinutes) {
    notes.push(`Left ${Math.round(earlyLeaveMinutes)} min early`);
  } else if (outMs > endMs && otMode === "none") {
    effectiveEnd = endMs; // paid to the shift end, never past it
    notes.push(`Out ${Math.round((outMs - endMs) / 60000)} min after shift end (no OT)`);
  } else if (outMs > endMs) {
    notes.push(`Stayed ${Math.round((outMs - endMs) / 60000)} min past shift end`);
  }

  const worked = Math.max(0, (effectiveEnd - effectiveStart - breakMillis) / 3600000);

  return {
    worked,
    ...splitHours({ worked, staff, dailyLimit: win.hours }),
    limit: staff.employmentType !== "part-time" ? win.hours : null,
    shift: shiftLabel(shift),
    lateMinutes,
    earlyMinutes,
    earlyLeaveMinutes: earlyLeaveMinutes > 0 ? earlyLeaveMinutes : 0,
    otApproval: approval,
    notes,
  };
}

// Full breakdown for a staff member across a set of punches (any range).
// Returns per-day rows (sorted) and aggregate totals over worked days.
//
// `otApprovals` maps a business day to the status of that day's early-OT
// request — { 'YYYY-MM-DD': 'approved' | 'rejected' | 'pending' }. Omit it and
// early arrivals beyond the threshold are simply treated as pending (unpaid).
export function computeAttendance({ punches, staff, settings, otApprovals }) {
  const groups = {};
  (punches || []).forEach((p) => {
    const d = getAttendanceDate(p.timestamp, settings?.dayCutoffTime, settings?.timeZone) || p.date;
    if (!d) return;
    (groups[d] = groups[d] || []).push(p);
  });

  const shift = resolveStaffShift(staff, settings);
  const rules = shiftRules(settings);
  const pay = payRules(settings);

  const days = Object.keys(groups)
    .sort()
    .map((date) => ({
      date,
      ...computeDayHours({
        dayPunches: groups[date],
        staff,
        date,
        shift,
        rules,
        otApproval: otApprovals?.[date],
        timeZone: settings?.timeZone || null,
        pay,
      }),
    }));

  // work on the weekly day off is all OT (6 Dec 2026, Lazeez): basic 0, the day's hours in OT steps
  if (settings?.offDayWorkIsOt) {
    days.forEach((d, i) => {
      if (!isDayOff(staff, d.date) || !(d.worked > 0)) return;
      const all = (d.basic || 0) + (d.ot || 0);
      const ot = pay.otStepMinutes ? roundOt(all, pay.otStepMinutes, pay.otRoundUpAfterMinutes) : all;
      // no one is late on their day off (7 Dec 2026)
      days[i] = { ...d, basic: 0, ot, total: ot, offDay: true, limit: null, lateMinutes: 0, notes: [...(d.notes || []).filter((n) => !/^Late \d+ min$/.test(n)), "Day off worked: all OT"] };
    });
  }

  // a day short of its basic by a few minutes is paid in full, on the first few such days of each month
  if (pay.shortDayGraceMinutes > 0 && pay.shortDayGraceDays > 0) {
    const used = {};
    days.forEach((d, i) => {
      if (!d.limit || !(d.worked > 0) || d.stillIn) return;
      const shortMin = Math.round((d.limit - d.basic) * 60);
      if (shortMin <= 0 || shortMin > pay.shortDayGraceMinutes) return;
      const month = d.date.slice(0, 7);
      used[month] = (used[month] || 0) + 1;
      if (used[month] > pay.shortDayGraceDays) {
        days[i] = { ...d, notes: [...(d.notes || []), `${shortMin} min short (grace already used ${pay.shortDayGraceDays} times this month)`] };
        return;
      }
      days[i] = { ...d, basic: d.limit, total: d.limit + d.ot, graceMinutes: shortMin, notes: [...(d.notes || []), `${shortMin} min short, paid in full (grace ${used[month]} of ${pay.shortDayGraceDays})`] };
    });
  }

  const totals = days
    .filter((d) => d.worked > 0)
    .reduce(
      (a, d) => ({
        daysWorked: a.daysWorked + 1,
        worked: a.worked + d.worked,
        basic: a.basic + d.basic,
        ot: a.ot + d.ot,
        bonus: a.bonus + d.bonus,
        total: a.total + d.total,
        lateDays: a.lateDays + (d.lateMinutes > 0 ? 1 : 0),
        lateMinutes: a.lateMinutes + d.lateMinutes,
        earlyLeaveMinutes: a.earlyLeaveMinutes + d.earlyLeaveMinutes,
        pendingOtDays: a.pendingOtDays + (d.otApproval === "pending" ? 1 : 0),
      }),
      {
        daysWorked: 0,
        worked: 0,
        basic: 0,
        ot: 0,
        bonus: 0,
        total: 0,
        lateDays: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        pendingOtDays: 0,
      }
    );

  return { days, totals, shift };
}
