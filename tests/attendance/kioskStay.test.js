import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearKiosk, keep, kioskBranch, kioskToken, loadState, queued, restoreKiosk, sendKept, setKiosk, stopKiosk } from "@/lib/attendance/kioskClient";

// The kiosk tablet stays set up until someone stops it (owner, 1 Jan 2027).
const KEY = "a".repeat(32);
const answer = (status, body) => Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

beforeEach(() => {
  const kept = new Map();
  vi.stubGlobal("localStorage", { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) });
  vi.stubGlobal("fetch", vi.fn());
});

describe("a kiosk tablet stays set up", () => {
  it("gets its key back when its storage was emptied", async () => {
    fetch.mockReturnValue(answer(200, { token: KEY, companyId: "c", branchId: "b" }));
    expect(await restoreKiosk()).toBe(true);
    expect(kioskToken()).toBe(KEY);
    expect(kioskBranch()).toEqual({ companyId: "c", branchId: "b" });
  });

  it("is no kiosk only when our server says so", async () => {
    fetch.mockReturnValueOnce(answer(401, { code: "not_set_up" }));
    expect(await restoreKiosk()).toBe(false);
    fetch.mockReturnValueOnce(answer(500, {}));
    await expect(restoreKiosk()).rejects.toMatchObject({ offline: true });
    fetch.mockReturnValueOnce(answer(401, "<h1>Wi-Fi sign-in</h1>"));
    await expect(loadState()).rejects.toMatchObject({ offline: true });
    fetch.mockReturnValueOnce(answer(401, { code: "not_set_up" }));
    await expect(loadState()).rejects.toMatchObject({ notSetUp: true });
  });

  it("keeps a waiting punch while the tablet isn't known", async () => {
    keep({ id: "p1", name: "Asha" });
    fetch.mockReturnValueOnce(answer(401, { ok: false, code: "not_set_up" }));
    expect(await sendKept()).toEqual({ sent: 0, refused: 0, left: 1 });
    fetch.mockReturnValueOnce(answer(200, { ok: true }));
    expect(await sendKept()).toEqual({ sent: 1, refused: 0, left: 0 });
  });

  it("a punch made offline is off the list once it is saved (its answer says offline too)", async () => {
    keep({ id: "p1" });
    keep({ id: "p2" });
    fetch.mockImplementation(() => answer(200, { ok: true, offline: true }));
    expect(await sendKept()).toEqual({ sent: 2, refused: 0, left: 0 });
    fetch.mockImplementation(() => answer(503, {}));
    keep({ id: "p3" });
    expect(await sendKept()).toEqual({ sent: 0, refused: 0, left: 1 });
  });

  it("sends each waiting punch once, and keeps one made while sending", async () => {
    keep({ id: "p1" });
    let first = true;
    fetch.mockImplementation(async () => {
      if (first) keep({ id: "p2" }); // someone types a PIN meanwhile
      const slow = first;
      first = false;
      return answer(slow ? 200 : 503, { ok: true });
    });
    const [a, b] = await Promise.all([sendKept(), sendKept()]);
    expect(a).toEqual({ sent: 1, refused: 0, left: 1 });
    expect(b).toEqual(a);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(queued()[0].id).toBe("p2");
  });

  it("keeps waiting punches when set up again for the same branch, not for another", () => {
    keep({ id: "p1" });
    clearKiosk({ keepPunches: true });
    expect(queued()).toHaveLength(1);
    clearKiosk();
    expect(queued()).toHaveLength(0);
  });

  it("stays stopped once someone stopped it, until it is set up again", async () => {
    setKiosk(KEY, { companyId: "c", branchId: "b" });
    stopKiosk();
    expect(await restoreKiosk()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    setKiosk(KEY, { companyId: "c", branchId: "b" });
    expect(kioskToken()).toBe(KEY);
  });
});
