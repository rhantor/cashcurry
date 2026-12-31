import { NextResponse } from "next/server";
import { kioskDevice, kioskState } from "@/lib/server/kiosk";
import { keepKey } from "@/lib/server/kioskKey";

// The kiosk tablet's view (no sign-in: the tablet's token is the key): the
// branch, everyone on the staff list with whether they are in — no PINs.
export async function GET(req) {
  try {
    const token = req.headers.get("x-kiosk-token");
    const dev = await kioskDevice(token);
    if (!dev) return NextResponse.json({ error: "This tablet is not set up as a kiosk.", code: "not_set_up" }, { status: 401 });
    const q = new URL(req.url).searchParams;
    let speed = null;
    try { speed = q.get("speed") ? JSON.parse(q.get("speed")) : null; } catch { speed = null; }
    return keepKey(req, NextResponse.json(await kioskState(dev, { timeZone: q.get("tz"), speed })), token);
  } catch (e) {
    console.error("[kiosk state]", e);
    return NextResponse.json({ error: "Couldn't load the kiosk." }, { status: 500 });
  }
}
