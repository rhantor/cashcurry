// The kiosk's own address (1 Jan 2027): kiosk.<our domain> is the same app and
// the same data, but it opens on the clock and shows attendance only. Money,
// reports and settings stay on the Finance address. Which address it is only
// decides which pages show; what anyone may read or save is still decided by
// the rules, the tablet's token and the server routes.

/** kiosk.cashcurry.com, kiosk.localhost:3000 … */
export const isKioskHost = (host) => /^kiosk\./i.test(String(host || "").trim());

/** Is this browser on the kiosk's address? (false on the server) */
export const onKioskAddress = () => typeof window !== "undefined" && isKioskHost(window.location.host);

// The pages of the kiosk address: the clock itself, setting a tablet up (with
// faces and PINs), signing in for that, the log and early overtime.
const PAGES = ["/clock", "/kiosk", "/attendance-log", "/requested-panel", "/login", "/reset-password", "/unauthorized"];

export const kioskHas = (pathname) => PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Where a page asked for on the kiosk address goes: null when it opens as
 * asked, else the page to show instead. Signed in already: the sign-in page
 * leads on to setting the tablet up.
 */
export function kioskRedirect(pathname, { signedIn = false } = {}) {
  if (signedIn && pathname === "/login") return "/kiosk";
  return kioskHas(pathname) ? null : "/clock";
}

/** The page after signing in: the tablet's setup on the kiosk address, else home. */
export const afterSignIn = () => (onKioskAddress() ? "/kiosk" : "/");
