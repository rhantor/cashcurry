// A month's basic (owner, 6 Dec 2026, Lazeez): the contract is a monthly salary of
// 26 days × 12 h = 312 h (Kamar: 26 × 10 = 260). Someone who works every scheduled day
// (all but their weekly day off) gets the full 312, whatever the month's length:
//   November, 5 Mondays off → 25 days = 300 h worked, paid 312
//   a 31-day month, 4 days off → 27 days = 324 h, paid 312 (the extra day isn't paid)
//   February, 24 days → 288 h, paid 312
// A scheduled day missed costs one day's basic (12 h); time short on a day worked comes
// off too (after the day's own grace). Work on the weekly day off is all OT — that is
// done day by day in computeAttendance (offDayWorkIsOt). OT is otherwise day by day.
// Not for: part-time staff, anyone without a weekly day off on their record, a person
// who joined or left inside the period (they get the hours they worked), or a period
// still running. Then the plain sum of the days is returned (`rule` says why).
// Pure; callers: payroll's hours from attendance, the Attendance Log's month, exports.

const r2 = (n) => Math.round(n * 100) / 100;

function datesBetween(from, to) {
  const out = [];
  for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}
const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Is `date` this person's weekly day off (Sunday = 0, counted from daysOffSince)? */
export function isDayOff(staff, date) {
  const off = (staff?.daysOff || []).map(Number);
  if (!off.length) return false;
  if (staff.daysOffSince && date < staff.daysOffSince) return false;
  return off.includes(weekday(date));
}

/**
 * days: computeAttendance's day rows. from/to: the pay period (YYYY-MM-DD). today: the
 * branch's business date (a period not over yet isn't topped up).
 * → { basic, ot, rule, target, scheduledDays, workedDays, absentDays, shortHours, offDaysWorked }
 */
export function monthlyHours({ days = [], staff = {}, settings = {}, from, to, today = null }) {
  const inPeriod = days.filter((d) => d.date >= from && d.date <= to);
  const plain = (rule) => ({
    rule,
    basic: r2(inPeriod.reduce((a, d) => a + (d.basic || 0), 0)),
    ot: r2(inPeriod.reduce((a, d) => a + (d.ot || 0), 0)),
    workedDays: inPeriod.filter((d) => d.worked > 0).length,
    offDaysWorked: inPeriod.filter((d) => d.offDay && d.worked > 0).length,
  });
  const n = Number(settings?.monthlyBasicDays) || 0;
  if (!n) return plain("off");
  if (staff.employmentType === "part-time") return plain("part-time");
  // no fixed weekday, a number of days off a month instead (7 Dec 2026, Lazeez Bistro)
  if (Number(staff.daysOffPerMonth) > 0 && !(staff.daysOff || []).length) {
    if (today && today <= to) return plain("month not over");
    return daysOffAllowance({ inPeriod, staff, n, from, to });
  }
  if (staff.startDate && staff.startDate > from) return plain("joined this month");
  if (staff.leftOn && staff.leftOn < to) return plain("left this month");
  if (!(staff.daysOff || []).length) return plain("no day off set");
  if (today && today <= to) return plain("month not over");

  const daily = inPeriod.find((d) => d.limit)?.limit || Number(staff.basicHoursPerDay) || 8;
  const target = n * daily;
  const byDate = Object.fromEntries(inPeriod.map((d) => [d.date, d]));
  const scheduled = datesBetween(from, to).filter((date) => !isDayOff(staff, date));
  let absentDays = 0;
  let short = 0;
  for (const date of scheduled) {
    const d = byDate[date];
    if (!d || !(d.worked > 0)) { absentDays += 1; continue; }
    short += Math.max(0, daily - (d.basic || 0));
  }
  const basic = Math.min(target, Math.max(0, target - absentDays * daily - short));
  return {
    rule: "monthly",
    basic: r2(basic),
    ot: r2(inPeriod.reduce((a, d) => a + (d.ot || 0), 0)),
    target,
    daily,
    scheduledDays: scheduled.length,
    workedDays: inPeriod.filter((d) => d.worked > 0).length,
    absentDays,
    shortHours: r2(short),
    offDaysWorked: inPeriod.filter((d) => d.offDay && d.worked > 0).length,
  };
}

// Days off a month instead of a weekly day off (owner, 7 Dec 2026, Lazeez Bistro): e.g. 4 paid
// days off a month. Joining or leaving inside the month gives a share of them, rounded
// (from the 16th of a 30-day month: 2). More days not worked than that aren't paid.
//   a full month: the month's basic (26 × daily) less a day's basic per unpaid day, less time short
//   a part month: the basic worked, plus a day's basic for each paid day off
function daysOffAllowance({ inPeriod, staff, n, from, to }) {
  const start = staff.startDate && staff.startDate > from ? staff.startDate : from;
  const end = staff.leftOn && staff.leftOn < to ? staff.leftOn : to;
  const monthDays = datesBetween(from, to).length;
  const periodDays = start <= end ? datesBetween(start, end).length : 0;
  const mine = inPeriod.filter((d) => d.date >= start && d.date <= end);
  const worked = mine.filter((d) => d.worked > 0);
  const daily = mine.find((d) => d.limit)?.limit || Number(staff.basicHoursPerDay) || 8;
  const target = n * daily;
  const allowance = Math.round((Number(staff.daysOffPerMonth) * periodDays) / monthDays);
  const notWorked = Math.max(0, periodDays - worked.length);
  const paidOff = Math.min(allowance, notWorked);
  const unpaidOff = notWorked - paidOff;
  const short = worked.reduce((a, d) => a + Math.max(0, daily - (d.basic || 0)), 0);
  const part = start !== from || end !== to;
  const basic = part
    ? Math.min(target, worked.reduce((a, d) => a + (d.basic || 0), 0) + paidOff * daily)
    : Math.min(target, Math.max(0, target - unpaidOff * daily - short));
  return {
    rule: "days off a month",
    basic: r2(basic),
    ot: r2(inPeriod.reduce((a, d) => a + (d.ot || 0), 0)),
    target,
    daily,
    part,
    periodDays,
    allowance,
    paidDaysOff: paidOff,
    unpaidDaysOff: unpaidOff,
    workedDays: worked.length,
    shortHours: r2(short),
    offDaysWorked: 0,
  };
}
