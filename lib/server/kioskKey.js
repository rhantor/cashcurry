// The kiosk tablet's key, kept a second time (1 Jan 2027). The tablet holds it
// in the page's storage, which an iPad may empty by itself; then the tablet
// asked to be set up again. This copy is a cookie only the server can set or
// read, for the kiosk's own calls, renewed each time the tablet checks in.
// It opens nothing by itself: the server still looks the key up each time
// (kioskDevices), so a tablet taken off the list stays off.
export const KEY_COOKIE = "cc_kiosk";
/** The longest a browser keeps a cookie; every check-in starts it again. */
export const KEY_DAYS = 400;

const options = (req) => ({
  httpOnly: true,
  sameSite: "strict",
  path: "/api/kiosk",
  secure: (req.headers.get("x-forwarded-proto") || new URL(req.url).protocol).startsWith("https"),
});

export const readKey = (req) => req.cookies.get(KEY_COOKIE)?.value || null;

export function keepKey(req, res, token) {
  res.cookies.set(KEY_COOKIE, token, { ...options(req), maxAge: KEY_DAYS * 86400 });
  return res;
}

export function dropKey(req, res) {
  res.cookies.set(KEY_COOKIE, "", { ...options(req), maxAge: 0 });
  return res;
}
