// lib/authz/permissions.js
// Who may do what — the roles matrix from docs/ROLES.md (agreed 18 Oct 2026).
// The menu, the page guard (middleware.js), checks inside pages and the
// rules tests all read this file; firestore.rules is written to match it and
// tests-rules/matrix.test.js fails if the two ever drift apart.
//
// No Firebase imports: middleware.js runs on the edge and loads this file.

import { ROLES } from "./roles";

const {
  owner, superAdmin, gm, branchAdmin, manager, inCharge, accountant, supervisor, cashier, staff, kiosk, kitchenLead,
} = ROLES;

/** Roles that see every branch (and act in the branch they pick). */
export const COMPANY_ROLES = [owner, superAdmin, gm];
/** Roles tied to one branch. */
export const BRANCH_ROLES = [branchAdmin, manager, inCharge, accountant, supervisor, cashier];
/** Everyone who works in the back office (everyone but staff). */
export const OFFICE_ROLES = [...COMPANY_ROLES, ...BRANCH_ROLES];

const LEADS = [...COMPANY_ROLES, branchAdmin, manager]; // run the branch
const BOOKS = [...LEADS, accountant]; // keep the books

/**
 * Capability → roles. One row of the matrix each. Keep the names stable: the
 * rules tests and the menu refer to them.
 */
export const CAN = {
  // overview
  "dashboard.company": [...COMPANY_ROLES],
  "dashboard.branch": [...LEADS, inCharge, accountant],
  "reports.view": [...LEADS, inCharge, accountant],
  // the till's cash on the Requested panel — the cashier too, who hands it out but doesn't see the books (30 Oct)
  "cashInHand.view": [...LEADS, inCharge, accountant, cashier],

  // daily money
  "sales.enter": [...OFFICE_ROLES],
  "costs.enter": [...LEADS, inCharge, accountant],
  "cashBank.enter": [...BOOKS], // cash to bank, bank to cash, branch-to-branch loans
  "salaries.enter": [...BOOKS],

  // saved records (sales, costs, cash to bank, salaries…) after they are entered
  "records.edit": [...LEADS, inCharge, accountant, supervisor],
  "records.delete": [...LEADS],

  // advances and staff loans
  "advances.request": [...OFFICE_ROLES, kitchenLead],
  "advances.payOut": [...LEADS, accountant, supervisor, cashier],
  "advances.approve": [...LEADS],

  // payroll and people
  "payroll.view": [...BOOKS],
  "payroll.manage": [...LEADS],
  "staff.view": [...LEADS, inCharge, accountant, supervisor, cashier, kiosk, kitchenLead], // names, to pick from
  "staff.pay": [...BOOKS], // pay, IC, bank details
  "staff.manage": [...LEADS],
  "attendance.view": [...LEADS, inCharge, supervisor, kiosk],
  "attendance.manage": [...LEADS, kiosk],
  "kiosk.open": [...LEADS, inCharge, supervisor, kiosk],
  // the kiosk login (11 Nov 2026): faces and kiosk PINs, early-OT decisions — never pay or money
  "attendance.faces": [...LEADS, kiosk],
  "attendance.ot": [...LEADS, kiosk, supervisor], // early OT from the kiosk; supervisor added 7 Dec 2026 (never their own)

  // purchases — the kitchen lead (16 Nov 2026) orders, takes the goods in and counts the stock;
  // their orders wait for a manager's approval and a bill dearer than the order waits for the books
  "purchases.order": [...LEADS, inCharge, accountant, supervisor, kitchenLead], // guides, orders, receive goods
  "purchases.approve": [...LEADS, inCharge], // approve / reject purchase orders
  "purchases.bills": [...BOOKS], // vendor bills, paying them, payments, purchase report
  // a new vendor bill only — not the due list, paying or reports (owner, 13 Nov)
  "purchases.billAdd": [...BOOKS, inCharge, supervisor, kitchenLead],
  "warranties.manage": [...LEADS, inCharge, accountant, supervisor, kitchenLead], // warranties and whether each is renewed
  "inventory.count": [...LEADS, inCharge, accountant, supervisor, kitchenLead], // stock: count it, write off waste (8 Nov)
  "inventory.manage": [...LEADS, inCharge, kitchenLead], // stock: when it starts, minimums, the count day, removing a count
  "catalog.view": [...BOOKS, inCharge, supervisor, kitchenLead],
  "catalog.manage": [...BOOKS], // vendors and items

  // settings and admin
  "branchSettings.manage": [...LEADS],
  "moneySettings.manage": [owner, superAdmin, branchAdmin], // opening balances, currency, time zone, day end
  "company.manage": [owner, superAdmin], // company settings, branches, users
  "company.view": [owner, superAdmin, gm],
  "categories.manage": [owner, superAdmin, gm],
  "notifications.manage": [owner, superAdmin, gm, branchAdmin], // who gets which notifications (4.3)
  "chat.groups": [...LEADS], // make and manage chat groups (4.4); everyone chats
  "issues.raise": [...OFFICE_ROLES, kitchenLead, staff], // report a problem (4.5)
  "issues.manage": [...LEADS, inCharge], // assign, close, reopen, delete issues
  "tasks.manage": [...LEADS, inCharge], // give tasks, see the team's, rate people (4.11); everyone has their own tasks and notes
  "tasks.team": [supervisor, kitchenLead], // give tasks to their own team (staff whose record names them, or no one), hand tasks over — no rating
  "payouts.handOut": [...LEADS, inCharge, supervisor, cashier], // money out of the till for things to buy, and its bill (4.10)
  "costs.approve": [...LEADS, inCharge], // vouchers for costs with no invoice, pay-out bills (4.9, 4.10) — never their own
  "audit.company": [...COMPANY_ROLES],
  "audit.branch": [branchAdmin, manager],
  "tools.use": [...BOOKS],
  // reservation deposit receipts (Tools → Reservation Receipt, on main 25 Oct 2026): everyone at the
  // branch makes and sends them; marking one used / refunded / cancelled is for these — or whoever made it
  "reservations.receipt": [...OFFICE_ROLES],
  "reservations.manage": [...LEADS, inCharge, accountant, supervisor],
  "support.use": [...OFFICE_ROLES, kitchenLead],

  // the staff app
  "staffApp.use": [staff],
};

/** How each role is written for people. */
export const ROLE_LABELS = {
  owner: "Owner", superAdmin: "Super admin", gm: "General manager",
  branchAdmin: "Branch admin", manager: "Manager", inCharge: "In charge",
  accountant: "Accountant", supervisor: "Supervisor", cashier: "Cashier", staff: "Staff",
  kiosk: "Kiosk & attendance", kitchenLead: "Kitchen lead",
};
/** Roles that can be given to a company user / a branch user (staff come from Staff management). */
export const COMPANY_ASSIGNABLE = [superAdmin, gm];
export const BRANCH_ASSIGNABLE = [branchAdmin, manager, inCharge, accountant, supervisor, cashier, kitchenLead, kiosk];
/** [{ value, label }] for a role picker; `current` stays listed if it isn't assignable (e.g. the owner). */
export const roleOptions = (roles, current) => {
  const cur = normalizeRole(current);
  const list = cur && !roles.includes(cur) ? [cur, ...roles] : roles;
  return list.map((value) => ({ value, label: ROLE_LABELS[value] || value }));
};
export const roleLabel = (role) => ROLE_LABELS[normalizeRole(role)] || role || "";

/** Old spellings still found in user records. */
const ALIASES = { superadmin: superAdmin, branchadmin: branchAdmin, incharge: inCharge };
export const normalizeRole = (role) => ALIASES[role] || ALIASES[String(role || "").toLowerCase()] || role || "";

// ── extra rights a company may switch on (Settings → Roles, owner 15 Nov 2026) ──
// Only these, each for one branch role, and only adding — a company can never
// take a right away from a role, so no switch can stop a branch working. They
// live in companies/{c}/settings/roles { grants: { [capability]: [role] } };
// firestore.rules `granted()` reads the same document and allows only these.
export const OPTIONAL_GRANTS = [
  { capability: "cashInHand.view", role: supervisor, label: "Supervisor sees the till's cash", note: "Cash in hand now, what's approved but not handed over, and what's free to give — on Operations" },
  { capability: "costs.enter", role: supervisor, label: "Supervisor enters costs", note: "Cost entry; a cost with no invoice still waits for someone senior" },
  { capability: "payouts.handOut", role: accountant, label: "Accountant hands out pay-outs", note: "Money from the till to buy something, and its bill" },
  { capability: "advances.payOut", role: inCharge, label: "In-charge hands over approved advances", note: "Approved advances and staff loans, paid from the till" },
  { capability: "attendance.view", role: accountant, label: "Accountant sees attendance", note: "The Attendance Log and hours worked, read only" },
];

/** Only the switches above, from whatever a settings document holds. → { [capability]: [role] } */
export function cleanGrants(raw) {
  const out = {};
  const given = raw && typeof raw === "object" ? raw : {};
  for (const g of OPTIONAL_GRANTS) {
    if (Array.isArray(given[g.capability]) && given[g.capability].map(normalizeRole).includes(g.role)) (out[g.capability] = out[g.capability] || []).push(g.role);
  }
  return out;
}

// This company's switches, for screens in the browser (lib/session sets them).
// The server and middleware pass theirs explicitly instead.
let GRANTS = {};
export const setGrants = (g) => {
  GRANTS = cleanGrants(g);
};
export const getGrants = () => GRANTS;

/** The capabilities switched on for this role, e.g. for a cookie. */
export const grantedTo = (role, grants = GRANTS) => {
  const r = normalizeRole(role);
  return Object.keys(grants || {}).filter((c) => grants[c]?.includes(r));
};

/** Can this role do it? `can(user.role, "payroll.manage")` — with the company's switches on top. */
export function can(role, capability, grants = GRANTS) {
  const list = CAN[capability];
  if (!list) throw new Error(`Unknown capability: ${capability}`);
  const r = normalizeRole(role);
  return list.includes(r) || !!grants?.[capability]?.includes(r);
}

/** Can this role do any of these? */
export const canAny = (role, capabilities) => capabilities.some((c) => can(role, c));

export const isCompanyRole = (role) => COMPANY_ROLES.includes(normalizeRole(role));

// ── who checks whose money (owner, 31 Oct) ───────────────────────────────────
// A voucher (a cost with no invoice) or a pay-out bill is checked by someone
// more senior than everyone who made it: in-charge's by a manager or above,
// a manager's by branch admin or a company role, branch admin's by a company
// role. Company roles need no one — theirs are approved as they save them —
// and may decide any. firestore.rules (approvalRank) mirrors this.
export const APPROVAL_RANK = { [owner]: 4, [superAdmin]: 4, [gm]: 4, [branchAdmin]: 3, [manager]: 2, [inCharge]: 1 };
export const approvalRank = (role) => APPROVAL_RANK[normalizeRole(role)] || 0;

/** May someone in `role` check money made by people in `makerRoles`? */
export function outranks(role, makerRoles = []) {
  if (isCompanyRole(role)) return true;
  const top = Math.max(0, ...makerRoles.map(approvalRank));
  return approvalRank(role) > top;
}

// A manager or branch admin's own needs no one either, within the branch's
// limits (owner, 1 Nov): up to `entry` a cost or bill, and up to `day` for all
// of their own on one day (so a big buy can't be split into small ones).
// Above either, someone senior. Both are money settings
// (settings.financeSales.voucherLimit / voucherDayLimit), so only owner, super
// admin and branch admin change them; firestore.rules reads the same and keeps
// the day's total (branches/{b}/selfApproved/{date}_{uid}).
export const DEFAULT_VOUCHER_LIMIT = 100;
export const DEFAULT_VOUCHER_DAY_LIMIT = 300;
export const DEFAULT_LIMITS = { entry: DEFAULT_VOUCHER_LIMIT, day: DEFAULT_VOUCHER_DAY_LIMIT };
export const SELF_LIMIT_ROLES = [manager, branchAdmin];
const amountOr = (raw, fallback) => {
  const v = Number(raw);
  return raw != null && raw !== "" && Number.isFinite(v) && v >= 0 ? v : fallback;
};
/** The branch's limits, from its settings (the defaults when not set). */
export function voucherLimits(settings) {
  const fs = settings?.financeSales || {};
  return { entry: amountOr(fs.voucherLimit, DEFAULT_VOUCHER_LIMIT), day: amountOr(fs.voucherDayLimit, DEFAULT_VOUCHER_DAY_LIMIT) };
}
/**
 * Is this person's own voucher or bill of `amount` approved as they save it?
 * `used` = what of theirs was already approved that way on the same day.
 */
export function selfApproves(role, amount, limits = DEFAULT_LIMITS, used = 0) {
  if (isCompanyRole(role)) return true;
  if (!SELF_LIMIT_ROLES.includes(normalizeRole(role))) return false;
  const a = Number(amount) || 0;
  return a <= limits.entry && Math.round((Number(used) + a) * 100) <= Math.round(limits.day * 100);
}
/** What is left of the day's limit. */
export const leftToday = (limits = DEFAULT_LIMITS, used = 0) => Math.max(0, Math.round((limits.day - Number(used || 0)) * 100) / 100);

/** Who may check it, in words: "a manager or above". */
export function checkedBy(makerRoles = []) {
  const top = Math.max(0, ...makerRoles.map(approvalRank));
  if (top >= 3) return "the GM, super admin or owner";
  if (top === 2) return "branch admin or above";
  if (top === 1) return "a manager or above";
  return "in-charge or above";
}

// ── pages ────────────────────────────────────────────────────────────────────
// Page → what it needs. The longest matching prefix wins, so
// /reports/yearly-summary/2026 is checked as /reports/yearly-summary.
// A page not listed is open to every office role, never to staff.
export const PAGES = {
  "/dashboard": "dashboard.branch",
  "/company/dashboard": "dashboard.company",
  "/cash-tracker": "reports.view",

  "/entry-data/sales-entry": "sales.enter",
  "/entry-data/cost-entry": "costs.enter",
  "/entry-data/deposit-entry": "cashBank.enter",
  "/entry-data/cash-withdraw": "cashBank.enter",
  "/entry-data/advance-entry": "advances.request",
  "/entry-data/salary-entry": "salaries.enter",

  "/reports": "reports.view",
  "/reports/salary-report": "payroll.view", // everyone's pay

  "/requested-panel": ["advances.approve", "costs.approve", "attendance.ot"], // in-charge: vouchers and bills only (4.9, 4.10); kiosk login and supervisor: early OT only
  "/payouts": "payouts.handOut",
  "/supervisor-panel": ["advances.request"], // their own requests
  "/staff-loans": "advances.payOut",
  "/loans": "cashBank.enter", // branch-to-branch loans

  "/purchases/order-guides": "purchases.order",
  "/purchases/purchase-orders": "purchases.order",
  "/purchases/requisitions": "purchases.order",
  "/purchases/warranties": "warranties.manage",
  "/purchases/inventory": "inventory.count",
  "/purchases/new-bill": "purchases.billAdd",
  "/purchases/due-bills": "purchases.bills",
  "/purchases/payments": "purchases.bills",
  "/purchases/reports": "purchases.bills",
  "/purchases/vendors": "catalog.view",
  "/purchases/items": "catalog.view",

  "/payroll": "payroll.manage",
  "/payroll/history": "payroll.view",
  "/staff-management": "staff.manage",
  "/attendance-log": "attendance.view",
  "/kiosk": "kiosk.open",

  "/branch-settings": "branchSettings.manage",
  "/settings": "company.view",
  "/branches": "company.view",
  "/audit-log": "audit.company",
  "/branch-audit": "audit.branch",

  "/tools": "tools.use",
  "/tools/reservation-receipt": "reservations.receipt",
  "/support": "support.use",

  "/staff-portal": "staffApp.use",
  "/requests": "staffApp.use",

  // chat (4.4) has its own workspace, for the office and staff alike
  "/messages": ["support.use", "staffApp.use"],

  // issues (4.5): the office board, and the staff portal's own page
  "/issues": "support.use",
  "/my-issues": "staffApp.use",

  // the staff app (4.6): payslips and pay so far
  "/my-pay": "staffApp.use",
  "/my-attendance": "staffApp.use",

  // tasks, checklists, notes and performance (4.11): everyone's own, the office and staff
  "/tasks": "support.use",
  // an office login's own pay and attendance (30 Oct)
  "/me": "support.use",
  "/account": "support.use", // My profile: everyone in the office, their own (1 Nov)
  // today at the branch on the phone (30 Oct): each part shows by the role's own capabilities
  "/ops": "support.use",
  "/my-tasks": "staffApp.use",
};

/** Pages anyone signed in may open (their own profile, the kit preview). */
const OPEN_PAGES = ["/profile", "/ui"];

const startsWith = (path, prefix) => path === prefix || path.startsWith(prefix + "/");

/** What a page needs: a capability, a list (any of), or null for "any office role". */
export function pageNeeds(pathname) {
  let best = null;
  for (const prefix of Object.keys(PAGES)) {
    if (startsWith(pathname, prefix) && (!best || prefix.length > best.length)) best = prefix;
  }
  return best ? PAGES[best] : null;
}

/** May this role open this page? `grants`: the company's switches (middleware passes the cookie's). */
export function canOpen(role, pathname, grants = GRANTS) {
  const r = normalizeRole(role);
  if (!r) return false;
  if (pathname === "/" || OPEN_PAGES.some((p) => startsWith(pathname, p))) return true;
  const need = pageNeeds(pathname);
  if (!need) return OFFICE_ROLES.includes(r);
  return Array.isArray(need) ? need.some((c) => can(r, c, grants)) : can(r, need, grants);
}
