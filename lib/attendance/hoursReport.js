// The hours report (owner, 6 Dec 2026): the Attendance Log's Export. One Summary sheet,
// then one sheet per person with every day: in/out times, break, paid break, basic, OT,
// and the month's basic (the same numbers payroll's "hours from attendance" imports).
// Pure: the caller passes the punches, staff and settings, and the SheetJS module to use
// (xlsx-js-style, for the colours). Callers: app/attendance-log, tests/attendance.
import { computeAttendance, getAttendanceDate, formatClock } from "./computeHours";
import { isDayOff, monthlyHours } from "./monthlyBasic";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const nice = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MON[m - 1]} ${y}`; };
const short = (iso) => nice(iso).replace(/ \d{4}$/, "");
const dow = (iso) => DAY[new Date(`${iso}T12:00:00Z`).getUTCDay()];
const datesBetween = (from, to) => {
  const out = [];
  for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};
const nameOf = (s) => [s.firstName, s.lastName].filter(Boolean).join(" ").replace(/\s+/g, " ").trim() || s.name || s.id;
const r2 = (n) => Math.round((n || 0) * 100) / 100;

/** A day that needs a look: starts with an OUT, no clock-out, or two of a kind in a row. */
export function checkOf(day) {
  const p = day.punches || [];
  if (!p.length) return "";
  if (p[0].type !== "in") return "Starts with an OUT — check (clock-out from the day before?)";
  if (day.stillIn || p.length % 2) return "No clock-out — check";
  for (let i = 1; i < p.length; i++) if (p[i].type === p[i - 1].type) return "Two punches of the same kind in a row — check";
  return "";
}

/** "1h on days of 8h+ work" etc. */
export function paidBreakText(staff) {
  if (!staff.hasPaidBreak) return "no";
  if (staff.requireFullShiftForBreak) return `1h on days of ${Number(staff.fullShiftHours) || 7.5}h+ work (counted in Basic)`;
  return "1h a day (counted in Basic)";
}

/** How the month's basic came out, in a line. */
export function monthHow(person) {
  const m = person.month || {};
  const off = (person.daysOff || []).map((d) => DAY[d]).join(", ");
  const work = m.offDaysWorked ? `; worked ${m.offDaysWorked} day${m.offDaysWorked === 1 ? "" : "s"} off (OT)` : "";
  if (m.rule === "monthly") {
    return `${m.target}h month, off ${off}${m.absentDays ? `; ${m.absentDays} day${m.absentDays === 1 ? "" : "s"} missed (−${m.absentDays * m.daily}h)` : ""}${m.shortHours ? `; short ${Math.round(m.shortHours * 60)} min` : ""}${work}`;
  }
  if (m.rule === "days off a month") {
    const plural = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
    const unpaid = m.unpaidDaysOff ? `; ${plural(m.unpaidDaysOff, "day")} off not paid (−${m.unpaidDaysOff * m.daily}h)` : "";
    const short = m.shortHours && !m.part ? `; short ${Math.round(m.shortHours * 60)} min` : "";
    return m.part
      ? `Part month (${m.periodDays} days): hours worked + ${plural(m.paidDaysOff, "paid day")} off (${m.allowance} allowed)${unpaid}`
      : `${m.target}h month, ${m.allowance} paid days off${unpaid}${short}`;
  }
  return {
    "joined this month": "Joined this month: hours worked",
    "left this month": "Left this month: hours worked",
    "no day off set": "No weekly day off set: hours worked",
    "part-time": "Part-time: hours worked",
    "month not over": "Month not over yet: hours so far",
  }[m.rule] || "";
}

/** The pay rules the branch has on, in a sentence (for the Summary's note). */
export function rulesText(settings = {}) {
  const out = [];
  if (Number(settings.minBreakMinutes)) out.push(`a break shorter than ${settings.minBreakMinutes} min is counted as ${settings.minBreakMinutes} min`);
  const step = Number(settings.otStepMinutes);
  if (step) out.push(`OT in ${step}-min steps (over ${Number(settings.otRoundUpAfterMinutes) || 0} min goes up)`);
  const grace = Number(settings.shortDayGraceMinutes);
  if (grace) out.push(`up to ${grace} min short is paid as a full day, ${Number(settings.shortDayGraceDays) || 0} days a month`);
  const days = Number(settings.monthlyBasicDays);
  if (days) out.push(`month basic: ${days} days of each person's daily hours for a full month (a missed day comes off)`);
  if (settings.offDayWorkIsOt) out.push("work on the weekly day off is all OT");
  const late = Number(settings.lateMarkAfterMinutes);
  if (settings.shiftsEnabled) out.push(late ? `late is marked when more than ${late} min after the start` : "late is marked from the first minute after the start");
  return out.length ? `Pay rules: ${out.join("; ")}.` : "";
}

/**
 * Each person with punches in from..to, worked out by the shared engine.
 * staffList, punches (Firestore docs with timestamp.seconds), settings (attendance + timeZone),
 * otApprovalsByStaff { [staffId]: { [date]: status } }, today: the branch's business date.
 */
export function hoursReportPeople({ staffList = [], punches = [], settings = {}, otApprovalsByStaff = {}, from, to, today = null }) {
  const tz = settings.timeZone || null;
  const dayOf = (p) => getAttendanceDate(p.timestamp, settings.dayCutoffTime, tz) || p.date;
  const mineAll = punches.filter((p) => { const d = dayOf(p); return d >= from && d <= to; });
  const people = [];
  for (const s of staffList) {
    const mine = mineAll.filter((p) => p.staffId === s.id);
    if (!mine.length) continue;
    const { days, totals } = computeAttendance({ punches: mine, staff: s, settings, otApprovals: otApprovalsByStaff[s.id] });
    const byDay = {};
    mine.forEach((p) => { (byDay[dayOf(p)] = byDay[dayOf(p)] || []).push(p); });
    people.push({
      id: s.id,
      name: nameOf(s),
      staff: s,
      daysOff: s.daysOff || [],
      totals,
      month: monthlyHours({ days, staff: s, settings, from, to, today }),
      days: days.map((d) => ({
        ...d,
        punches: [...(byDay[d.date] || [])].sort((a, b) => (a.timestamp?.seconds || 0) - (b.timestamp?.seconds || 0)).map((p) => ({ type: p.type, at: formatClock(p.timestamp, tz) })),
      })),
    });
  }
  return people.sort((a, b) => a.name.localeCompare(b.name));
}

/** The numbers on a person's Summary row (also what the tests check). */
export function summaryRow(person) {
  const M = person.month || {};
  const sum = (k) => person.days.reduce((a, d) => a + (d[k] || 0), 0);
  return {
    daysWorked: person.totals?.daysWorked || 0,
    clocked: sum("clocked"),
    breakHours: sum("breakMinutes") / 60,
    paidBreak: sum("bonus"),
    dayBasic: sum("basic"),
    basic: r2(M.basic ?? sum("basic")),
    ot: r2(M.ot ?? sum("ot")),
    waiting: person.days.filter((d) => d.otApproval === "pending").reduce((a, d) => a + (d.earlyMinutes || 0), 0) / 60,
    toCheck: person.days.filter((d) => checkOf(d)).length,
    lateDays: person.days.filter((d) => d.lateMinutes > 0).length,
    lateMinutes: Math.round(person.days.reduce((a, d) => a + (d.lateMinutes || 0), 0)),
  };
}

export function hoursReportFileName(branch, from, to) {
  const b = String(branch || "Branch").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") || "Branch";
  const [y, m, d1] = from.split("-").map(Number);
  const d2 = Number(to.slice(8, 10));
  return `${b}_Hours_${d1}-${d2}_${MON[m - 1]}_${y}.xlsx`;
}

// ---------- the workbook ----------
const C = { pend: "FFE2C7", ink: "1F2A2E", head: "0E5A4A", headInk: "FFFFFF", band: "E8F3EF", line: "C9D6D1", off: "F4F5F4", offInk: "9AA3A0", warn: "FFF4CC", warnInk: "8A5A00", total: "DCEDE6", muted: "5D6B67", ot: "B4441E", miss: "FBE4E1", missInk: "A23A2C", late: "C0392B", lateBg: "FDECEA" };
const border = { top: { style: "thin", color: { rgb: C.line } }, bottom: { style: "thin", color: { rgb: C.line } }, left: { style: "thin", color: { rgb: C.line } }, right: { style: "thin", color: { rgb: C.line } } };
const st = (o = {}) => ({
  font: { name: "Calibri", sz: 11, color: { rgb: C.ink }, ...(o.font || {}) },
  alignment: { vertical: "center", horizontal: o.h || "center", wrapText: !!o.wrap },
  border: o.noBorder ? {} : border,
  ...(o.fill ? { fill: { patternType: "solid", fgColor: { rgb: o.fill } } } : {}),
});
const HM = "[h]:mm"; // a length of time; sums past 24h
const hrs = (h) => (h ? Math.round(h * 60) / 1440 : 0); // hours → Excel days, to the minute
const cell = (v, s, z) => (v === null || v === undefined || v === "" ? { v: "", t: "s", s } : typeof v === "number" ? { v, t: "n", s, ...(z ? { z } : {}) } : { v: String(v), t: "s", s });
const ts = (o = {}) => st({ fill: C.total, ...o, font: { bold: true, ...(o.font || {}) } });

/**
 * XLSX: the SheetJS module (xlsx-js-style). people: hoursReportPeople's result.
 * → a workbook: "Summary", then one sheet per person.
 */
export function buildHoursWorkbook(XLSX, { branch = "", from, to, today = null, settings = {}, people = [] }) {
  const sheetFrom = (rows, cols, merges, rowHeights) => {
    const ws = {};
    rows.forEach((r, i) => r.forEach((c, j) => { if (c) ws[XLSX.utils.encode_cell({ r: i, c: j })] = c; }));
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: Math.max(1, ...rows.map((r) => r.length)) - 1 } });
    ws["!cols"] = cols.map((w) => ({ wch: w }));
    ws["!merges"] = merges;
    ws["!rows"] = rowHeights;
    return ws;
  };
  const titleRows = (title, sub, width) => {
    const t = [cell(title, st({ font: { sz: 16, bold: true, color: { rgb: C.head } }, h: "left", noBorder: true }))];
    const s = [cell(sub, st({ font: { sz: 10, color: { rgb: C.muted } }, h: "left", noBorder: true, wrap: true }))];
    for (let i = 1; i < width; i++) { t.push(null); s.push(null); }
    return [t, s];
  };
  const headRow = (labels) => labels.map((l) => cell(l, st({ font: { bold: true, color: { rgb: C.headInk } }, fill: C.head, wrap: true })));
  const wb = XLSX.utils.book_new();
  const used = new Set();
  const sheetName = (n) => {
    const s = String(n).replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Sheet";
    let k = s;
    let i = 2;
    while (used.has(k.toLowerCase())) k = `${s.slice(0, 28)} ${i++}`;
    used.add(k.toLowerCase());
    return k;
  };
  const last = today && today < to ? (today < from ? from : today) : to; // a month still running stops at today
  const dates = datesBetween(from, last);
  const cutoff = settings.dayCutoffTime || "00:00";

  // ---------- Summary ----------
  const sumHead = ["#", "Name", "Days worked", "Worked (in→out)", "Break taken", "Paid break", "Basic hrs (days)", "Month basic", "OT hrs", "Total hrs", "Basic (decimal)", "OT (decimal)", "Late (days)", "Late (min)", "Early, waiting approval", "Days to check", "Month basic: how"];
  const note = [
    "From the attendance kiosk and the Attendance Log.",
    `Business day starts ${cutoff} (a night punch before that counts for the day before).`,
    settings.timeZone ? `Times are ${settings.timeZone}.` : "",
    "Basic = worked up to each person's daily limit, plus the paid break where it is on. OT = worked past the daily limit. Hours are h:mm.",
    rulesText(settings),
    last < to ? `The month is not over: days up to ${nice(last)}.` : "",
  ].filter(Boolean).join(" ");
  const sumRows = [...titleRows(`${branch || "Branch"} — Hours ${nice(from)} to ${nice(to)}`, note, sumHead.length), [], headRow(sumHead)];
  const tot = { late: 0, lateMin: 0, days: 0, clocked: 0, brk: 0, bonus: 0, dayBasic: 0, basic: 0, ot: 0, wait: 0, check: 0 };
  people.forEach((p, i) => {
    const r = summaryRow(p);
    tot.days += r.daysWorked; tot.clocked += r.clocked; tot.brk += r.breakHours; tot.bonus += r.paidBreak;
    tot.dayBasic += r.dayBasic; tot.basic += r.basic; tot.ot += r.ot; tot.wait += r.waiting; tot.check += r.toCheck; tot.late += r.lateDays; tot.lateMin += r.lateMinutes;
    const fill = i % 2 ? C.band : undefined;
    const s = (o = {}) => st({ fill, ...o });
    const left = p.staff?.leftOn;
    sumRows.push([
      cell(i + 1, s()), cell(p.name + (left ? `  (left ${left})` : ""), s({ h: "left", font: { bold: true } })), cell(r.daysWorked, s()),
      cell(hrs(r.clocked), s(), HM), cell(hrs(r.breakHours), s(), HM), cell(hrs(r.paidBreak), s(), HM), cell(hrs(r.dayBasic), s(), HM),
      cell(hrs(r.basic), s({ font: { bold: true } }), HM), cell(hrs(r.ot), s({ font: { bold: true, color: { rgb: r.ot ? C.ot : C.ink } } }), HM), cell(hrs(r.basic + r.ot), s({ font: { bold: true } }), HM),
      cell(r.basic, s(), "0.00"), cell(r.ot, s(), "0.00"),
      cell(r.lateDays || "", r.lateDays ? s({ font: { bold: true, color: { rgb: C.late } } }) : s()), cell(r.lateMinutes || "", r.lateDays ? s({ font: { bold: true, color: { rgb: C.late } } }) : s()),
      cell(r.waiting ? hrs(r.waiting) : "", r.waiting ? st({ fill: C.pend, font: { bold: true, color: { rgb: C.warnInk } } }) : s(), HM),
      cell(r.toCheck || "", r.toCheck ? st({ fill: C.warn, font: { bold: true, color: { rgb: C.warnInk } } }) : s()),
      cell(monthHow(p), s({ h: "left", font: { color: { rgb: C.muted } } })),
    ]);
  });
  sumRows.push([
    cell("", ts()), cell("Total", ts({ h: "left" })), cell(tot.days, ts()), cell(hrs(tot.clocked), ts(), HM), cell(hrs(tot.brk), ts(), HM), cell(hrs(tot.bonus), ts(), HM),
    cell(hrs(tot.dayBasic), ts(), HM), cell(hrs(tot.basic), ts(), HM), cell(hrs(tot.ot), ts(), HM), cell(hrs(tot.basic + tot.ot), ts(), HM),
    cell(r2(tot.basic), ts(), "0.00"), cell(r2(tot.ot), ts(), "0.00"), cell(tot.late || "", ts()), cell(tot.lateMin || "", ts()), cell(tot.wait ? hrs(tot.wait) : "", ts(), HM), cell(tot.check || "", ts()), cell("", ts()),
  ]);
  sumRows.push([]);
  sumRows.push([null, cell("Each person has their own sheet (tabs below) with every day: in and out times, break, basic and OT. Yellow rows need a look (a missing clock-out etc.). A red time-in is a late arrival (minutes in the Late column). An orange time-in came early before their start: that early time is not paid until it is approved in the Requested Panel (then it becomes OT). Month basic is what payroll's \"hours from attendance\" brings in.", st({ font: { sz: 10, italic: true, color: { rgb: C.muted } }, h: "left", noBorder: true, wrap: true }))]);
  const sumWs = sheetFrom(sumRows, [4, 34, 8, 11, 10, 9, 10, 10, 9, 10, 10, 10, 8, 8, 12, 9, 34], [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 16 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 16 } }, { s: { r: sumRows.length - 1, c: 1 }, e: { r: sumRows.length - 1, c: 16 } },
  ], [{ hpt: 26 }, { hpt: 70 }, {}, { hpt: 32 }]);
  sumWs["!rows"][sumRows.length - 1] = { hpt: 44 };
  XLSX.utils.book_append_sheet(wb, sumWs, sheetName("Summary"));

  // ---------- one sheet per person ----------
  const head = ["Date", "Day", "In 1", "Out 1", "In 2", "Out 2", "In 3", "Out 3", "Worked (in→out)", "Break taken", "Paid break", "Basic hrs", "OT hrs", "Total hrs", "Late (min)"];
  for (const p of people) {
    const s0 = p.staff || {};
    const byDate = Object.fromEntries(p.days.map((d) => [d.date, d]));
    const limit = `${Number(s0.basicHoursPerDay) || 8}h a day${s0.employmentType === "part-time" ? " (part-time: all hours basic)" : ""}`;
    const off = (p.daysOff || []).map((d) => DAY[d]).join(", ");
    const sub = [`${nice(from)} – ${nice(to)}`, `Basic limit ${limit}`, `Paid break ${paidBreakText(s0)}`, off ? `Day off ${off}` : Number(s0.daysOffPerMonth) > 0 ? `${s0.daysOffPerMonth} days off a month` : "", s0.lateFrom ? `Late counted from ${s0.lateFrom}` : "", s0.leftOn ? `Left the job ${s0.leftOn}` : ""].filter(Boolean).join("  ·  ");
    const rows = [...titleRows(p.name, sub, head.length), [], headRow(head)];
    let n = 0;
    const emptyRows = [];
    let monthRow = -1;
    const t = { late: 0, lateMin: 0, clocked: 0, brk: 0, bonus: 0, basic: 0, ot: 0, days: 0 };
    for (const date of dates) {
      const d = byDate[date];
      if (!d) {
        // no punches: their day off, before they joined, after they left, or missed
        const why = s0.startDate && date < s0.startDate ? "Not joined yet"
          : s0.leftOn && date > s0.leftOn ? "Left"
            : isDayOff(s0, date) ? "Day off"
              : (p.daysOff || []).length ? "Not in" : Number(s0.daysOffPerMonth) > 0 ? "Off" : "—";
        const miss = why === "Not in";
        const s = st({ fill: miss ? C.miss : C.off, font: { color: { rgb: miss ? C.missInk : C.offInk } } });
        rows.push([cell(short(date), s), cell(dow(date), s), cell(why, st({ fill: miss ? C.miss : C.off, font: { color: { rgb: miss ? C.missInk : C.offInk }, italic: true, bold: miss } })), ...Array(12).fill(cell("", s))]);
        emptyRows.push(rows.length - 1);
        continue;
      }
      const check = checkOf(d);
      const fill = check ? C.warn : n++ % 2 ? C.band : undefined;
      const s = (o = {}) => st({ fill, ...o });
      const ps = d.punches || [];
      const slots = [];
      for (let i = 0; i < 6; i++) slots.push(ps[i] ? `${ps[i].at}${(i % 2 === 0) !== (ps[i].type === "in") ? (ps[i].type === "in" ? " (in)" : " (out)") : ""}` : "");
      if (ps.length > 6) slots[5] += ` +${ps.length - 6} more`; // rare; the log shows them all
      t.clocked += d.clocked || 0; t.brk += (d.breakMinutes || 0) / 60; t.bonus += d.bonus || 0; t.basic += d.basic || 0; t.ot += d.ot || 0; if (d.worked > 0) t.days++; if (d.lateMinutes > 0) { t.late++; t.lateMin += Math.round(d.lateMinutes); }
      rows.push([
        cell(short(date), s({ font: { bold: true } })), cell(d.offDay ? `${dow(date)} · off` : dow(date), d.offDay ? s({ font: { bold: true, color: { rgb: C.ot } } }) : s()),
        ...slots.map((v, i) => cell(v, i === 0 && d.otApproval === "pending" ? st({ fill: C.pend, font: { bold: true, color: { rgb: C.warnInk } } }) : i === 0 && d.lateMinutes > 0 ? st({ fill: C.lateBg, font: { bold: true, color: { rgb: C.late } } }) : s({ font: { color: { rgb: i % 2 ? C.ink : C.head } } }))),
        cell(hrs(d.clocked), s(), HM), cell(d.breakMinutes ? hrs(d.breakMinutes / 60) : "", s(), HM), cell(d.bonus ? hrs(d.bonus) : "", s(), HM),
        cell(hrs(d.basic), s({ font: { bold: true } }), HM), cell(Math.round((d.ot || 0) * 60) ? hrs(d.ot) : "", s({ font: { bold: true, color: { rgb: C.ot } } }), HM), cell(hrs((d.basic || 0) + (d.ot || 0)), s({ font: { bold: true } }), HM),
        cell(d.lateMinutes > 0 ? Math.round(d.lateMinutes) : "", d.lateMinutes > 0 ? st({ fill: C.lateBg, font: { bold: true, color: { rgb: C.late } } }) : s()),
      ]);
    }
    rows.push([cell("Total", ts({ h: "left" })), cell(`${t.days} days`, ts()), ...Array(6).fill(cell("", ts())), cell(hrs(t.clocked), ts(), HM), cell(hrs(t.brk), ts(), HM), cell(hrs(t.bonus), ts(), HM), cell(hrs(t.basic), ts(), HM), cell(hrs(t.ot), ts({ font: { color: { rgb: C.ot } } }), HM), cell(hrs(t.basic + t.ot), ts(), HM), cell(t.late ? `${t.lateMin} · ${t.late}d` : "", ts({ font: { color: { rgb: C.late } } }))]);
    if (p.month?.rule === "monthly") {
      const ms = st({ fill: C.band, font: { bold: true, color: { rgb: C.head } } });
      rows.push([cell("Month basic", st({ fill: C.band, font: { bold: true, color: { rgb: C.head } }, h: "left" })), cell("", ms), cell(monthHow(p), st({ fill: C.band, font: { color: { rgb: C.muted } }, h: "left" })), ...Array(8).fill(cell("", ms)), cell(hrs(p.month.basic), ms, HM), cell(hrs(p.month.ot), ms, HM), cell(hrs(p.month.basic + p.month.ot), ms, HM), cell("", ms)]);
      monthRow = rows.length - 1;
    }
    const ws = sheetFrom(rows, [9, 8, 8, 8, 8, 8, 8, 8, 11, 9, 8, 9, 8, 9, 9], [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 14 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 14 } },
      ...emptyRows.map((r) => ({ s: { r, c: 2 }, e: { r, c: 7 } })),
      ...(monthRow >= 0 ? [{ s: { r: monthRow, c: 2 }, e: { r: monthRow, c: 10 } }] : []),
    ], [{ hpt: 26 }, { hpt: 20 }, {}, { hpt: 32 }]);
    ws["!freeze"] = { xSplit: 2, ySplit: 4 };
    XLSX.utils.book_append_sheet(wb, ws, sheetName(p.name));
  }
  return wb;
}
