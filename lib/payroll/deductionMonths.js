// lib/payroll/deductionMonths.js — which salary an advance can be taken back from.
// Pure. Salaries are paid after the month ends, so on 8 Nov October's pay may
// still be open, and an advance given that day can come off it (owner, 8 Nov).
// Once a month's payroll is finalized or paid nothing can come off it any more:
// an instalment left in that month would never be taken.

const MONTHS_AHEAD = 3;

/** "2026-11" + 1 → "2026-12" */
export const shiftMonth = (ym, n) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/** Can this month's salary still take an advance? runs: [{ period, status }] */
export const salaryOpen = (runs = [], period) => !runs.some((r) => r.period === period && ["finalized", "paid"].includes(r.status));

/**
 * The months to offer for an advance dated `date` ("YYYY-MM-DD"): that month
 * and the next three, and last month when `back` and its salary is still open.
 * Since 7 Dec 2026 a request may ask for last month too (Lazeez: supervisors
 * enter every advance): the approver sees the month and changes it if that
 * salary has closed meanwhile (approveMonths, monthChange).
 */
export function deductionMonths(date, runs = [], { back = false } = {}) {
  const month = String(date || "").slice(0, 7);
  if (!month) return [];
  const last = shiftMonth(month, -1);
  const ahead = Array.from({ length: MONTHS_AHEAD + 1 }, (_, i) => shiftMonth(month, i));
  return back && salaryOpen(runs, last) ? [last, ...ahead] : ahead;
}

/**
 * The months an approver can pick when approving an advance on `today`: last
 * month (if its salary is open), this month and the next three, plus the month
 * the request asked for while its salary is open. → { months, pick }: pick is
 * the asked month while open, else this month.
 */
export function approveMonths(asked, today, runs = []) {
  const months = deductionMonths(today, runs, { back: true });
  const open = asked && salaryOpen(runs, asked);
  if (open && !months.includes(asked)) months.unshift(asked);
  months.sort();
  return { months, pick: open ? asked : String(today).slice(0, 7) };
}

const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * Taking an advance back from another salary: the new deductionMonth and its
 * instalments moved by the same number of months (paid ones stay). Null when
 * nothing changes.
 */
export function monthChange(advance = {}, to) {
  const from = advance.deductionMonth || (advance.installments || [])[0]?.month || String(advance.date || "").slice(0, 7);
  if (!to || !from || to === from) return null;
  const n = monthsBetween(from, to);
  return {
    deductionMonth: to,
    installments: (advance.installments || []).map((i) => (i.status === "paid" || !i.month ? i : { ...i, month: shiftMonth(i.month, n) })),
  };
}

/**
 * An advance's amount changed before payroll took any of it (Advance Report → Change
 * advance, 7 Dec 2026): the instalments follow, split as when it was given (the last
 * takes what is left). Before, they kept the old amount and payroll took that.
 * → { installments, repaymentPerInstallment, remainingAmount } or null.
 */
export function amountChange(advance = {}, amount) {
  const list = Array.isArray(advance.installments) ? advance.installments : [];
  const to = Math.round((Number(amount) || 0) * 100) / 100;
  if (!(to > 0) || to === Number(advance.amount) || !list.length || list.some((i) => i.status === "paid")) return null;
  const n = list.length;
  const emi = Math.ceil(to / n);
  const installments = list.map((i, k) => ({ ...i, amount: k === n - 1 ? Math.round((to - emi * (n - 1)) * 100) / 100 : emi }));
  return { installments, repaymentPerInstallment: installments[0].amount, remainingAmount: to - (Number(advance.totalPaid) || 0) };
}
