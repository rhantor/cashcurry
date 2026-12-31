"use client";
// The kiosk tablet's side (lib/server/kiosk.js does the rest): its token, the
// last staff list it saw (so it opens without internet), and the punches it
// keeps while offline until they can be sent.
const TOKEN = "cc.kiosk.token";
const BRANCH = "cc.kiosk.branch"; // { companyId, branchId } it was set up for
const STATE = "cc.kiosk.state";
const QUEUE = "cc.kiosk.queue";
const DROPPED = "cc.kiosk.dropped";
const STOPPED = "cc.kiosk.stopped"; // "Stop using this tablet" was tapped here: don't fetch the key back
const SPEED = "cc.kiosk.speed"; // today's face-speed tally (lib/attendance/kioskSpeed.js)

const read = (k, fallback) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};
const write = (k, v) => {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};

export const kioskToken = () => read(TOKEN, null);
export const kioskBranch = () => read(BRANCH, null);
export function setKiosk(token, branch) {
  write(TOKEN, token);
  write(BRANCH, branch);
  write(STOPPED, null);
}
/** Forget this kiosk. keepPunches: it is being set up again for the same branch, so punches not sent yet stay. */
export function clearKiosk({ keepPunches = false } = {}) {
  for (const k of [TOKEN, BRANCH, STATE, ...(keepPunches ? [] : [QUEUE, DROPPED])]) write(k, null);
}
/** "Stop using this tablet": forgotten here until someone sets it up again. */
export function stopKiosk() {
  clearKiosk();
  write(STOPPED, true);
}

/**
 * The page's storage was emptied (an iPad may do that by itself): ask the
 * server for this tablet's key (lib/server/kioskKey.js).
 * → true when it is a kiosk again, false when it isn't one. Throws { offline } when nobody could say.
 */
export async function restoreKiosk() {
  if (read(STOPPED, false)) return false;
  let res;
  try {
    res = await call("/api/kiosk/key", { method: "POST", cache: "no-store" }, 15000);
  } catch {
    throw Object.assign(new Error("offline"), { offline: true });
  }
  const data = parsed(res);
  if (res.ok && data.token) {
    setKiosk(data.token, { companyId: data.companyId, branchId: data.branchId });
    return true;
  }
  if (data.code === "not_set_up") return false;
  throw Object.assign(new Error("Couldn't check this tablet"), { offline: true });
}

/** Ask the browser not to empty this page's storage when the tablet runs low on space. */
export const holdStorage = () => navigator.storage?.persist?.().catch(() => false);

export const cachedState = () => read(STATE, null);
export const queued = () => read(QUEUE, []);
export const dropped = () => read(DROPPED, []);
export const readSpeed = () => read(SPEED, null);
export const writeSpeed = (t) => write(SPEED, t);
export const clearDropped = () => write(DROPPED, null);

export const tabletZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

export const punchId = () => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

/** fetch that gives up after `ms`: a call that hangs on bad Wi-Fi mustn't hold up the kiosk. */
async function call(url, options, ms) {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(url, { ...options, signal: stop.signal });
    const text = await res.text(); // the answer itself may hang too
    return { status: res.status, ok: res.ok, json: () => JSON.parse(text) };
  } finally {
    clearTimeout(t);
  }
}
const parsed = (res) => {
  try {
    return res.json();
  } catch {
    return {};
  }
};

const headers = () => ({ "Content-Type": "application/json", "x-kiosk-token": kioskToken() || "" });

/** The staff list and branch (kept for offline). Throws { offline } when it can't be reached, { notSetUp } when the tablet was removed. */
export async function loadState({ speed } = {}) {
  let res;
  try {
    const extra = speed ? `&speed=${encodeURIComponent(JSON.stringify(speed))}` : "";
    res = await call(`/api/kiosk/state?tz=${encodeURIComponent(tabletZone() || "")}${extra}`, { headers: headers(), cache: "no-store" }, 20000);
  } catch {
    throw Object.assign(new Error("offline"), { offline: true });
  }
  const data = parsed(res);
  // only our own server saying so means the tablet was removed — not any 401 on the way (a host, a router's page)
  if (data.code === "not_set_up") throw Object.assign(new Error(data.error || "Not set up"), { notSetUp: true });
  if (!res.ok) throw Object.assign(new Error(data.error || "Couldn't load"), { offline: true });
  write(STATE, data);
  return data;
}

/** Send one punch. → the server's answer, or { offline: true } when it couldn't be reached. */
export async function sendPunch(p, { ms = 20000 } = {}) {
  try {
    const res = await call("/api/kiosk/punch", { method: "POST", headers: headers(), body: JSON.stringify({ ...p, timeZone: tabletZone() }) }, ms);
    if (res.status >= 500) return { offline: true };
    return await res.json();
  } catch {
    return { offline: true };
  }
}

/** Who this face is (face first, 11 Nov): the server's answer, or { offline: true }. */
export async function identify(descriptor) {
  try {
    const res = await call("/api/kiosk/identify", { method: "POST", headers: headers(), body: JSON.stringify({ descriptor, timeZone: tabletZone() }) }, 8000);
    if (res.status >= 500) return { offline: true };
    return await res.json();
  } catch {
    return { offline: true };
  }
}

/** Keep a punch to send later (at the tablet's time). */
export function keep(p) {
  const list = queued();
  list.push({ ...p, offline: true, at: p.at || new Date().toISOString() });
  return write(QUEUE, list);
}

/**
 * Send what was kept, oldest first. Refused ones (a wrong PIN typed offline,
 * a double punch) are set aside for the manager to see. → { sent, refused, left }
 */
let sending = null; // one round at a time, whoever asks
export function sendKept() {
  sending ??= sendAll().finally(() => {
    sending = null;
  });
  return sending;
}
async function sendAll() {
  let sent = 0;
  let refused = 0;
  for (let p = queued()[0]; p; p = queued()[0]) {
    const r = await sendPunch(p);
    // this tablet isn't known just now: the punch waits until it is, never thrown away
    // (a saved one says offline too, meaning it was made offline: that one is done)
    if ((r.offline && !r.ok) || r.code === "not_set_up") break;
    if (r.ok) sent++;
    else {
      refused++;
      const d = dropped();
      d.push({ name: p.name, at: p.at, why: r.error || "Refused" });
      write(DROPPED, d.slice(-30));
    }
    // the list as it is now: someone may have punched while this one was being sent
    if (!write(QUEUE, queued().filter((x) => x.id !== p.id))) break;
  }
  return { sent, refused, left: queued().length };
}

/** A small photo from the camera's video (about 320 px wide, JPEG). */
export function snapshot(video, width = 320) {
  if (!video?.videoWidth) return null;
  const h = Math.round((video.videoHeight / video.videoWidth) * width);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = h;
  const g = c.getContext("2d");
  g.translate(width, 0);
  g.scale(-1, 1); // as in a mirror, the way they saw themselves
  g.drawImage(video, 0, 0, width, h);
  return c.toDataURL("image/jpeg", 0.7);
}
