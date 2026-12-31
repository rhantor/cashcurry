// middleware.js
//
// Page routing only: sends people to the screens their role uses. It reads
// cookies the browser could change, so it is NOT security — the database and
// storage rules (firestore.rules, storage.rules) decide what anyone can read
// or write, and API routes check the caller's ID token themselves.
import { NextResponse } from "next/server";
import { ROLES } from "@/lib/authz/roles";
import { canOpen, cleanGrants, normalizeRole } from "@/lib/authz/permissions";
import { isKioskHost, kioskRedirect } from "@/lib/shell/kioskAddress";

const PUBLIC_PATHS = [
  "/login",
  "/signup",
  "/signup/verify",
  "/unauthorized",
  "/reset-password",
];

// Assets that must always be public so the app is installable/loggable
const ALWAYS_PUBLIC_PREFIXES = [
  "/manifest.webmanifest",
  "/manifest.json",
  "/robots.txt",
  "/sitemap.xml",
  "/icons",
  "/android-chrome",
  "/apple-touch-icon.png",
  "/site.webmanifest",
  "/sw.js",
  "/workbox-",
  // a new hire's join link (30 Oct): no sign-in — the link is the key
  "/join",
  // the sales landing (7 Nov): open to everyone, signed in or not
  "/land",
  // the branch kiosk tablet (11 Nov): no sign-in — the tablet's own token is the key
  "/clock",
  // the face recognition model files the kiosk loads (public files, no data)
  "/models",
];

const starts = (path, prefix) =>
  path === prefix || path.startsWith(prefix + "/");

// Who may open which page lives in lib/authz/permissions.js (the roles
// matrix, docs/ROLES.md) — the menu reads the same table. This is routing
// only; the database rules are the real boundary.

export function middleware(request) {
  const url = request.nextUrl;
  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  // The kiosk's own address (kiosk.…, 1 Jan 2027): the clock and attendance only
  if (isKioskHost(request.headers.get("host")) && !ALWAYS_PUBLIC_PREFIXES.some((p) => p !== "/join" && p !== "/land" && starts(pathname, p))) {
    const to = kioskRedirect(pathname, { signedIn: request.cookies.get("isLoggedIn")?.value === "true" });
    if (to) return NextResponse.redirect(new URL(to, request.url));
  }

  // Always allow manifest/icons/SW/etc so install prompt works while logged out
  if (ALWAYS_PUBLIC_PREFIXES.some((p) => starts(pathname, p))) {
    return NextResponse.next();
  }

  const isLoggedIn = request.cookies.get("isLoggedIn")?.value === "true";

  // Handle root: send logged-out users to /login, otherwise let through
  if (pathname === "/") {
    if (!isLoggedIn) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("from", "/");
      return NextResponse.redirect(loginUrl);
    }
    
    // If logged in, staff should land on their portal instead of the root dashboard
    const rawRole = request.cookies.get("role")?.value || "";
    if (rawRole === ROLES.staff) {
       return NextResponse.redirect(new URL("/staff-portal", request.url));
    }
    // the kiosk login has attendance and nothing else (11 Nov 2026)
    if (rawRole === ROLES.kiosk) {
       return NextResponse.redirect(new URL("/attendance-log", request.url));
    }
    return NextResponse.next();
  }

  // Public pages (auth/utility)
  if (PUBLIC_PATHS.includes(pathname)) {
    // Keep logged-in users out of auth pages
    if (
      isLoggedIn &&
      ["/login", "/signup", "/signup/verify", "/reset-password"].includes(
        pathname
      )
    ) {
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  // Protected: must be logged in past this point
  if (!isLoggedIn) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Role-based authorization (deny by default: a page not in the matrix is
  // open to office roles only, never to staff or an unknown role)
  const role = normalizeRole(request.cookies.get("role")?.value || "");
  // the company's extra rights for this role (Settings → Roles), as lib/session wrote them
  const granted = (request.cookies.get("grants")?.value || "").split(",").filter(Boolean);
  const grants = cleanGrants(Object.fromEntries(granted.map((c) => [c, [role]])));
  if (!canOpen(role, pathname, grants)) {
    const unauth = new URL("/unauthorized", request.url);
    unauth.searchParams.set("from", pathname);
    return NextResponse.redirect(unauth);
  }

  return NextResponse.next();
}

// Ensure middleware never runs on static assets / PWA files
export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|images/|fonts/|icons/|manifest\\.webmanifest|manifest\\.json|robots\\.txt|sitemap\\.xml|apple-touch-icon\\.png|site\\.webmanifest|sw\\.js|workbox-|firebase-messaging-sw\\.js|logo/|stickers/|models/).*)",
  ],
};
