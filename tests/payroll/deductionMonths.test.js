import { describe, expect, it } from "vitest";
import { amountChange, deductionMonths, salaryOpen, shiftMonth } from "@/lib/payroll/deductionMonths";

describe("which salary an advance can come off", () => {
  it("the owner's case: on 8 Nov, October's pay still open", () => {
    expect(deductionMonths("2026-11-08", [], { back: true })).toEqual(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02"]);
  });
  it("a draft doesn't close the month", () => {
    expect(deductionMonths("2026-11-08", [{ period: "2026-10", status: "draft" }], { back: true })[0]).toBe("2026-10");
  });
  it("finalized or paid closes it", () => {
    for (const status of ["finalized", "paid"]) {
      expect(deductionMonths("2026-11-08", [{ period: "2026-10", status }], { back: true })[0]).toBe("2026-11");
    }
  });
  it("another month's run doesn't matter", () => {
    expect(salaryOpen([{ period: "2026-09", status: "paid" }], "2026-10")).toBe(true);
  });
  it("one waiting for approval starts from the month it's dated", () => {
    expect(deductionMonths("2026-11-08", [], { back: false })).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });
  it("crosses the year", () => {
    expect(deductionMonths("2027-01-05", [], { back: true })[0]).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
  it("no date, nothing to offer", () => {
    expect(deductionMonths("", [])).toEqual([]);
  });
});

// 7 Dec 2026: supervisors' requests may ask for last month; the approver sees and can change it
import { approveMonths, monthChange } from "@/lib/payroll/deductionMonths";

describe("the approver's choice of salary", () => {
  const paidOct = [{ period: "2026-10", status: "paid" }];
  it("on 7 Dec: Nov (open), Dec and the next three; the asked Nov is picked", () => {
    expect(approveMonths("2026-11", "2026-12-07", paidOct)).toEqual({ months: ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"], pick: "2026-11" });
  });
  it("Nov's payroll finalized before approving: Nov is gone and this month is picked", () => {
    const runs = [...paidOct, { period: "2026-11", status: "finalized" }];
    expect(approveMonths("2026-11", "2026-12-07", runs)).toEqual({ months: ["2026-12", "2027-01", "2027-02", "2027-03"], pick: "2026-12" });
  });
  it("an old request asking for a month still open stays on offer", () => {
    expect(approveMonths("2026-10", "2026-12-07", []).months[0]).toBe("2026-10");
  });
});

describe("moving an advance to another salary", () => {
  it("one instalment: Dec → Nov", () => {
    const adv = { deductionMonth: "2026-12", installments: [{ index: 1, month: "2026-12", amount: 200, status: "pending" }] };
    expect(monthChange(adv, "2026-11")).toEqual({ deductionMonth: "2026-11", installments: [{ index: 1, month: "2026-11", amount: 200, status: "pending" }] });
  });
  it("several instalments move together; a paid one stays", () => {
    const adv = { deductionMonth: "2026-12", installments: [{ index: 1, month: "2026-12", status: "paid" }, { index: 2, month: "2027-01", status: "pending" }] };
    expect(monthChange(adv, "2027-01").installments.map((i) => i.month)).toEqual(["2026-12", "2027-02"]);
  });
  it("the same month: nothing to change", () => {
    expect(monthChange({ deductionMonth: "2026-11" }, "2026-11")).toBeNull();
  });
});

describe("amountChange: the instalments follow a new amount (7 Dec 2026)", () => {
  const two = { amount: 300, totalPaid: 0, installments: [{ index: 1, month: "2026-11", amount: 150, status: "pending" }, { index: 2, month: "2026-12", amount: 150, status: "pending" }] };
  it("splits the new amount, the last takes what is left", () => {
    const out = amountChange(two, 315);
    expect(out.installments.map((i) => [i.month, i.amount])).toEqual([["2026-11", 158], ["2026-12", 157]]);
    expect(out.repaymentPerInstallment).toBe(158);
    expect(out.remainingAmount).toBe(315);
  });
  it("one instalment takes it all", () => {
    expect(amountChange({ amount: 200, installments: [{ month: "2026-11", amount: 200, status: "pending" }] }, 250).installments[0].amount).toBe(250);
  });
  it("nothing to do: same amount, no instalments, or some already taken", () => {
    expect(amountChange(two, 300)).toBeNull();
    expect(amountChange({ amount: 100 }, 200)).toBeNull();
    expect(amountChange({ ...two, installments: [{ ...two.installments[0], status: "paid" }, two.installments[1]] }, 400)).toBeNull();
  });
});
