import { NextResponse } from "next/server";
import { kioskDevice } from "@/lib/server/kiosk";
import { dropKey, keepKey, readKey } from "@/lib/server/kioskKey";

// A tablet whose page storage was emptied gets its own key back
// (lib/server/kioskKey.js), if it is still one of the branch's kiosks.
export async function POST(req) {
  try {
    const token = readKey(req);
    const dev = token ? await kioskDevice(token) : null;
    if (!dev) {
      const no = NextResponse.json({ error: "This tablet is not set up as a kiosk.", code: "not_set_up" }, { status: 401 });
      return token ? dropKey(req, no) : no;
    }
    const { companyId, branchId } = dev.device;
    return keepKey(req, NextResponse.json({ token, companyId, branchId }, { headers: { "Cache-Control": "no-store" } }), token);
  } catch (e) {
    console.error("[kiosk key]", e);
    return NextResponse.json({ error: "Couldn't check this tablet." }, { status: 500 });
  }
}
