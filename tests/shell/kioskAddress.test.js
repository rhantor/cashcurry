// @vitest-environment-options { "url": "http://kiosk.localhost/" }
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { afterSignIn, isKioskHost, kioskRedirect, onKioskAddress } from "@/lib/shell/kioskAddress";
import { bottomNavFor, pagesFor } from "@/app/components/shell/navigation";

const go = (host, path, cookies = {}) => {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  const res = middleware(new NextRequest(`https://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } }));
  const to = res.headers.get("location");
  return to ? new URL(to).host + new URL(to).pathname : "opens";
};
const owner = { isLoggedIn: "true", role: "owner" };
const kiosk = { isLoggedIn: "true", role: "kiosk" };
const K = "kiosk.cashcurry.com";
const F = "finance.cashcurry.com";

describe("the kiosk's own address", () => {
  it("knows its address, and no other", () => {
    for (const h of [K, "KIOSK.cashcurry.com", "kiosk.localhost:3000"]) expect(isKioskHost(h), h).toBe(true);
    for (const h of [F, "cashcurry.com", "cashcurry.netlify.app", "mykiosk.example.com", "kiosk-x.vercel.app", "", null]) expect(isKioskHost(h), String(h)).toBe(false);
  });

  it("opens on the clock, signed in or not", () => {
    expect(go(K, "/")).toBe(`${K}/clock`);
    expect(go(K, "/", owner)).toBe(`${K}/clock`);
    expect(go(K, "/clock")).toBe("opens");
  });

  it("shows no money pages, whoever is signed in", () => {
    for (const p of ["/reports", "/payroll", "/company/dashboard", "/settings", "/staff-management", "/messages", "/land", "/join/abc", "/signup", "/clockwork"]) {
      expect(go(K, p, owner), p).toBe(`${K}/clock`);
      expect(go(K, p), p).toBe(`${K}/clock`);
    }
  });

  it("setting a tablet up still needs a sign-in, then goes on to it", () => {
    expect(go(K, "/kiosk")).toBe(`${K}/login`);
    expect(go(K, "/attendance-log")).toBe(`${K}/login`);
    expect(go(K, "/login")).toBe("opens");
    expect(go(K, "/login", kiosk)).toBe(`${K}/kiosk`);
    expect(go(K, "/kiosk/b1", kiosk)).toBe("opens");
    expect(go(K, "/attendance-log", kiosk)).toBe("opens");
    expect(kioskRedirect("/kiosk/b1")).toBe(null);
  });

  it("a role that may not open the kiosk is told so", () => {
    expect(go(K, "/kiosk", { isLoggedIn: "true", role: "cashier" })).toBe(`${K}/unauthorized`);
  });

  it("Finance's address is as it was, the clock included", () => {
    expect(go(F, "/")).toBe(`${F}/login`);
    expect(go(F, "/", owner)).toBe("opens");
    expect(go(F, "/reports", owner)).toBe("opens");
    expect(go(F, "/clock")).toBe("opens");
    expect(go(F, "/", kiosk)).toBe(`${F}/attendance-log`);
    expect(go(F, "/login", owner)).toBe(`${F}/`);
  });

  it("the menu there has attendance only", () => {
    expect(onKioskAddress()).toBe(true);
    expect(afterSignIn()).toBe("/kiosk");
    expect(pagesFor("owner").map((p) => p.path).sort()).toEqual(["/attendance-log", "/kiosk", "/requested-panel"]);
    expect(bottomNavFor("kiosk").map((p) => p.path)).toEqual(["/clock", "/requested-panel", "/attendance-log"]);
  });
});
