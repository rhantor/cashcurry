"use client";
// The branch kiosk tablet (11 Nov 2026, lib/attendance/kiosk.js). Set up once
// from /kiosk; after that no sign-in. Face first: stand in front of the
// camera, your name comes up, tap Clock in / Clock out. PIN second: tap your
// name, enter your PIN. In or out is worked out by the server; with no
// internet faces can't be checked, so it is the PIN, and the punch is kept
// here and sent later.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft, Delete, Fingerprint, KeyRound, Loader2, LogIn, LogOut, RotateCw, ScanFace, Search, Wifi, WifiOff, X } from "lucide-react";
import { roleLabelOf } from "@/app/staff-management/lib/constants";
import { verifyBiometric } from "@/lib/attendance/biometric";
import { cachedState, clearDropped, dropped, holdStorage, identify, keep, kioskToken, loadState, punchId, queued, readSpeed, restoreKiosk, sendKept, sendPunch, snapshot, writeSpeed } from "@/lib/attendance/kioskClient";
import { addSpeed, isSlow, speedSummary, timeToReload } from "@/lib/attendance/kioskSpeed";

const time = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
/** A face must fill at least this much of the picture's width to be read (they are standing at the tablet). */
const NEAR = 0.16;
/** A look the camera didn't know is remembered this long, for the PIN typed right after it. */
const MISS_MS = 45000;
/** Someone who just punched and still stands there isn't asked again (the next person can step up). */
const JUST_DONE_MS = 60000;
/** The page loads itself again for a face reader that died, at most this often. */
const HEAL_MS = 10 * 60000;
const HEALED = "cc.kiosk.healed";
const wait = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error("too long")), ms))]);
const mayTry = () => typeof navigator === "undefined" || navigator.onLine !== false;

function LiveClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="text-center tabular-nums">
      <div className="text-4xl font-black tracking-tight text-white md:text-5xl">{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</div>
      <div className="text-sm font-medium text-white/50">{now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</div>
    </div>
  );
}

function Face({ s, size = "size-16" }) {
  return s.photoUrl ? (
    <img src={s.photoUrl} alt="" className={`${size} rounded-full object-cover`} />
  ) : (
    <div className={`${size} flex items-center justify-center rounded-full bg-white/10 text-lg font-black text-white/80`}>
      {(s.firstName?.[0] || "") + (s.lastName?.[0] || "")}
    </div>
  );
}

/** A <video> showing a camera stream the page already holds. */
function Live({ stream, className = "" }) {
  const v = useRef(null);
  useEffect(() => {
    if (v.current && stream) {
      v.current.srcObject = stream;
      v.current.play().catch(() => {});
    }
  }, [stream]);
  return <video ref={v} playsInline muted className={`-scale-x-100 object-cover ${className}`} />;
}

/** Nothing was saved: big and red, so nobody walks away thinking they are clocked in. */
function NotSaved({ type, why }) {
  return (
    <div role="alert" data-not-saved className="flex items-center gap-4 rounded-3xl bg-red-600 p-4 text-left text-white">
      <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-white text-red-600">
        <X className="size-9" strokeWidth={4} />
      </span>
      <div className="min-w-0">
        <p className="text-2xl font-black leading-tight">Not clocked {type}</p>
        <p className="mt-0.5 text-base font-semibold leading-snug">{why}</p>
      </div>
    </div>
  );
}

/** Saved: who and when, readable from a step away. */
function Saved({ done }) {
  const out = done.type === "out";
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div role="status" data-saved className="w-full max-w-xl rounded-[2.5rem] bg-white px-6 py-8 text-center text-gray-950 shadow-2xl">
        <span className="mx-auto flex size-28 items-center justify-center rounded-full bg-emerald-500 text-white">
          <Check className="size-20" strokeWidth={4} />
        </span>
        <p className={`mt-4 text-2xl font-black ${out ? "text-orange-700" : "text-emerald-700"}`}>{out ? "Clocked out" : "Clocked in"}</p>
        <p className="line-clamp-2 break-words text-5xl font-black leading-tight">{done.name}</p>
        <p className="mt-2 text-7xl font-black tabular-nums tracking-tight">{time(done.at)}</p>
        {done.kept && <p className="mt-4 rounded-2xl bg-amber-100 px-4 py-2 text-lg font-bold text-amber-900">No internet: saved on this tablet, sent when it is back.</p>}
        {done.earlyOt && <p className="mt-4 text-lg font-bold text-gray-600">{done.earlyOt} min before your shift — the extra time waits for approval.</p>}
      </div>
    </div>
  );
}

/** PIN pad: four digits, then onDone(pin). */
function PinPad({ type, busy, error, onDone }) {
  const [pin, setPin] = useState("");
  useEffect(() => {
    if (error) setPin("");
  }, [error]);
  const press = (d) => {
    if (busy || pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    if (next.length === 4) onDone(next);
  };
  return (
    <div className="space-y-5">
      <div className="flex justify-center gap-4">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`size-4 rounded-full ${i < pin.length ? "bg-white" : "bg-white/15"}`} />
        ))}
      </div>
      {error && !busy ? <NotSaved type={type} why={error} /> : <p className="min-h-5 text-center text-sm font-semibold text-white/50">{busy ? "Checking…" : "Enter your 4-digit PIN"}</p>}
      <div className="mx-auto grid max-w-xs grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" onClick={() => press(d)} className="h-16 rounded-2xl bg-white/10 text-2xl font-bold text-white active:bg-white/25">{d}</button>
        ))}
        <span />
        <button type="button" onClick={() => press("0")} className="h-16 rounded-2xl bg-white/10 text-2xl font-bold text-white active:bg-white/25">0</button>
        <button type="button" aria-label="Delete" onClick={() => setPin((p) => p.slice(0, -1))} className="flex h-16 items-center justify-center rounded-2xl text-white/60 active:bg-white/10">
          <Delete className="size-6" />
        </button>
      </div>
    </div>
  );
}

/** The big Clock in / out button, with the camera above it when there is one. */
function ConfirmStep({ type, busy, stream, onGo }) {
  const out = type === "out";
  return (
    <div className="space-y-4">
      <div className="relative mx-auto aspect-[4/3] w-full max-w-sm overflow-hidden rounded-3xl bg-black">
        {stream ? <Live stream={stream} className="h-full w-full" /> : <div className="flex h-full items-center justify-center text-sm text-white/50">No camera — saved without a photo</div>}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={onGo}
        className={`flex h-16 w-full items-center justify-center gap-3 rounded-2xl text-xl font-black text-black disabled:opacity-50 ${out ? "bg-orange-400" : "bg-emerald-400"}`}
      >
        {busy ? <Loader2 className="size-6 animate-spin" /> : out ? <LogOut className="size-6" /> : <LogIn className="size-6" />}
        {out ? "Clock out" : "Clock in"}
      </button>
    </div>
  );
}

const sec = (ms) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
/** Today's face speed on this tablet, in the corner menu. */
function SpeedPanel({ s }) {
  if (!s) return null;
  const slow = isSlow(s);
  return (
    <div className={`rounded-2xl p-3 text-sm ${slow ? "bg-red-500/10 text-red-100" : "bg-white/5 text-white/70"}`} data-speed-panel>
      <p className="font-bold">Face speed today</p>
      {s.known > 0 && <p>Name shown after {sec(s.waitMs)} · known {s.known} times, missed {s.misses}</p>}
      <p>Look {sec(s.lookMs)} · read {sec(s.readMs)} · answer {sec(s.answerMs)}{s.reads ? ` · ${s.reads} read` : ""}</p>
      <p className="text-xs text-white/50">Open for {Math.round(s.upHours || 0)} h. It reloads itself each night; Refresh does it now.</p>
    </div>
  );
}

export default function KioskTablet() {
  const [state, setState] = useState(null);
  const [online, setOnline] = useState(true);
  const [notSetUp, setNotSetUp] = useState(false);
  const [waiting, setWaiting] = useState(0); // punches kept on the tablet
  const [q, setQ] = useState("");
  const [flow, setFlow] = useState(null); // { staff, step: bio|nopin|pin|photo, pin, method, type, error, busy, descriptor }
  const [done, setDone] = useState(null); // { name, type, at, kept, earlyOt }
  const [admin, setAdmin] = useState(false);
  const [stream, setStream] = useState(null); // the camera, held for the whole page
  const [faceStatus, setFaceStatus] = useState("loading"); // loading | look | checking | unknown | done | off
  const [camTry, setCamTry] = useState(0); // the camera didn't start: tried again now and then
  const [readerTry, setReaderTry] = useState(0); // …and the face reader
  const lastMiss = useRef(null); // { descriptor, at, tries }: the camera looked and didn't know them
  const thawed = useRef(0); // when a frozen camera was last started again
  const justDone = useRef(null); // { staffId, name, at }
  const taps = useRef({ n: 0, t: 0 });
  const openedAt = useRef(Date.now()); // how long this page has been open (an iPad kiosk is never reloaded by hand)
  const openedDay = useRef(null); // the business day it was opened on
  const speedSent = useRef(0);
  const [speed, setSpeed] = useState(() => readSpeed());
  const upHours = () => (Date.now() - openedAt.current) / 3600e3;
  const measure = useCallback((kind, ms) => {
    setSpeed((t) => {
      const next = addSpeed(t, kind, ms, state?.today || t?.date || "");
      writeSpeed(next);
      return next;
    });
  }, [state?.today]);
  const video = useRef(null); // hidden reader of the stream (faces and photos)

  const refresh = useCallback(async () => {
    try {
      // its key is gone from this page's storage: the server may still know this tablet
      if (!kioskToken() && !(await restoreKiosk())) return setNotSetUp(true);
      // about every 10 minutes the tablet says how fast it reads faces (the manager's list of tablets shows it)
      const due = Date.now() - speedSent.current > 10 * 60000;
      const s = await loadState(due ? { speed: speedSummary(readSpeed(), { upHours: upHours() }) } : {});
      if (due) speedSent.current = Date.now();
      if (!openedDay.current) openedDay.current = s.today || null;
      setState(s);
      setNotSetUp(false);
      setOnline(true);
    } catch (e) {
      if (e.notSetUp) setNotSetUp(true);
      else {
        setOnline(false);
        setState((s) => s || cachedState());
      }
    }
  }, []);

  const flush = useCallback(async () => {
    if (!queued().length) return setWaiting(0);
    const r = await sendKept();
    setWaiting(r.left);
    if (r.sent || r.refused) refresh();
  }, [refresh]);

  // Offline: look every 15 s whether it is back (it waited for the 5-minute refresh, with
  // no faces and unchecked PINs all that time). Back: send what was kept.
  useEffect(() => {
    if (online) {
      flush();
      return;
    }
    const t = setInterval(refresh, 15000);
    return () => clearInterval(t);
  }, [online, refresh, flush]);

  // Refresh (12 Nov): an iPad kiosk on the home screen has no reload button.
  // Online: send any kept punches, then load the page afresh (new staff, faces,
  // settings, a new version of the app, a stuck camera). No internet: only
  // what the tablet can do — the page stays, so punches keep being kept.
  const [reloading, setReloading] = useState(false);
  const reloadAll = async () => {
    if (reloading) return;
    setReloading(true);
    if (!navigator.onLine) {
      await refresh();
      setReloading(false);
      return;
    }
    await flush().catch(() => {});
    window.location.reload();
  };

  useEffect(() => {
    holdStorage();
    setState(cachedState());
    setWaiting(queued().length);
    refresh().then(flush);
    // every 5 minutes (22 Nov 2026: hosting on Netlify's free plan, about 125K
    // server calls a month; once a minute was ~43K a month per tablet). A punch
    // refreshes at once anyway, so the list stays right.
    const a = setInterval(refresh, 5 * 60000);
    const b = setInterval(flush, 30000);
    const on = () => {
      setOnline(true);
      flush();
      refresh();
    };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      clearInterval(a);
      clearInterval(b);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [refresh, flush]);

  // keep the screen awake while the kiosk is open
  useEffect(() => {
    let lock = null;
    const get = async () => {
      try {
        if (document.visibilityState === "visible" && "wakeLock" in navigator) lock = await navigator.wakeLock.request("screen");
      } catch {
        /* not available: the tablet's own setting decides */
      }
    };
    get();
    document.addEventListener("visibilitychange", get);
    return () => {
      document.removeEventListener("visibilitychange", get);
      lock?.release().catch(() => {});
    };
  }, []);

  const faces = state?.faces || 0;
  const wantCamera = !!state && (state.settings?.camera !== false || faces > 0);

  // one camera stream for the page: faces, and the photo with each punch
  useEffect(() => {
    if (!wantCamera || stream) return;
    let dead = false;
    let later = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 } }, audio: false })
      .then((s) => {
        if (dead) return s.getTracks().forEach((t) => t.stop());
        setStream(s);
      })
      .catch(() => {
        if (dead) return;
        setFaceStatus("off");
        later = setTimeout(() => setCamTry((n) => n + 1), 15000);
      });
    return () => {
      dead = true;
      clearTimeout(later);
    };
  }, [wantCamera, stream, camTry]);
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);
  // the camera stopped or froze (another app took it, the iPad slept): start it again
  useEffect(() => {
    if (!stream) return;
    let last = null;
    let still = 0;
    // A live camera's picture is never twice the same (it has noise); the video's own clock
    // may run on over a frozen one. So the middle of the picture is compared.
    const c = document.createElement("canvas");
    c.width = c.height = 48;
    const g = c.getContext("2d", { willReadFrequently: true });
    const picture = (v) => {
      g.drawImage(v, v.videoWidth / 2 - 24, v.videoHeight / 2 - 24, 48, 48, 0, 0, 48, 48);
      return g.getImageData(0, 0, 48, 48).data.join();
    };
    const t = setInterval(() => {
      const v = video.current;
      if (document.visibilityState !== "visible" || !v) return;
      if (!stream.getVideoTracks().some((x) => x.readyState === "live")) return setStream(null);
      if (v.paused) v.play().catch(() => {});
      if (!v.videoWidth) return;
      const now = picture(v);
      still = now === last ? still + 1 : 0;
      last = now;
      // a covered lens is still too: not again and again
      if (still >= 3 && Date.now() - thawed.current > 5 * 60000) {
        thawed.current = Date.now();
        setStream(null);
      }
    }, 4000);
    return () => clearInterval(t);
  }, [stream]);
  useEffect(() => {
    if (video.current && stream) {
      video.current.srcObject = stream;
      video.current.play().catch(() => {});
    }
  }, [stream, notSetUp]);

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), done.earlyOt ? 4500 : 2800);
    return () => clearTimeout(t);
  }, [done]);

  const faceOn = online && faces > 0 && !!stream;

  // face first: look for a face about once a second while nothing else is open;
  // someone standing there who isn't known yet is looked at again at once
  const misses = useRef(0);
  useEffect(() => {
    if (!faceOn || flow || done || admin) return;
    let dead = false;
    let next = null;
    let reader = null;
    let lost = () => false;
    let broken = 0; // looks in a row that failed
    let silent = 0; // answers in a row that didn't come
    let since = null; // when this person stepped up

    // the reader died: only a fresh page brings it back (nothing is lost: kept punches stay on the tablet)
    const heal = () => {
      let before = 0;
      try {
        before = Number(localStorage.getItem(HEALED)) || 0;
        if (mayTry() && Date.now() - before > HEAL_MS) {
          localStorage.setItem(HEALED, String(Date.now()));
          return window.location.reload();
        }
      } catch {
        /* no storage: no reload, or it could go round */
      }
      setFaceStatus("off");
      next = setTimeout(() => setReaderTry((n) => n + 1), 30000);
    };

    const look = async () => {
      if (dead) return;
      let pause = 900;
      try {
        if (lost()) {
          broken = 5; // no use looking
          return;
        }
        if (!video.current?.videoWidth) return;
        const t0 = performance.now();
        const f = await wait(reader(video.current, { near: NEAR }), 20000); // a quick look; the face is read only when near
        if (dead) return;
        broken = 0;
        measure(f?.descriptor ? "read" : "look", performance.now() - t0);
        if (!f || !f.descriptor || f.size < NEAR) {
          misses.current = 0;
          since = null;
          setFaceStatus((s) => (s === "unknown" ? s : "look"));
          return;
        }
        since ??= t0;
        setFaceStatus((s) => (s === "unknown" || s === "done" ? s : "checking"));
        const t1 = performance.now();
        const r = await identify(f.descriptor);
        if (dead) return;
        if (r.offline) {
          // one lost answer isn't "no internet"
          silent += 1;
          if (silent >= 2) setOnline(false);
          pause = 300;
          return;
        }
        silent = 0;
        measure("answer", performance.now() - t1);
        if (r.ok) {
          misses.current = 0;
          lastMiss.current = null;
          const d = justDone.current;
          if (d && d.staffId === r.staffId && Date.now() - d.at < JUST_DONE_MS) {
            setFaceStatus("done");
            pause = 2000;
            return;
          }
          measure("wait", performance.now() - since);
          const s = (state?.staff || []).find((x) => x.id === r.staffId) || { id: r.staffId, firstName: r.firstName, lastName: "", photoUrl: r.photoUrl };
          setFlow({ staff: s, step: "photo", method: "face", type: r.type, descriptor: f.descriptor, matched: true });
        } else {
          measure("miss", 0);
          misses.current += 1;
          lastMiss.current = { descriptor: f.descriptor, at: Date.now(), tries: misses.current };
          setFaceStatus(misses.current >= 2 ? "unknown" : "look");
          pause = misses.current < 5 ? 100 : 2000; // still not known: they are at the PIN by now
        }
      } catch {
        broken = lost() ? 5 : broken + 1; // a bad frame: the next one
      } finally {
        if (!dead) {
          if (broken >= 5) heal();
          else next = setTimeout(look, pause);
        }
      }
    };

    import("@/lib/face/human")
      .then(async (m) => {
        await wait(m.loadFace(), 60000);
        if (dead) return;
        reader = m.readFace;
        lost = m.faceLost;
        setFaceStatus("look");
        look();
      })
      .catch(() => {
        if (dead) return;
        setFaceStatus("off");
        next = setTimeout(() => setReaderTry((n) => n + 1), 20000);
      });
    return () => {
      dead = true;
      clearTimeout(next);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the staff list only names the person: a refresh of it mustn't restart the camera's work
  }, [faceOn, flow, done, admin, measure, readerTry]);

  // once the business day turns, a kiosk that has been open all along loads itself afresh
  // (when nobody is using it): days without a reload made the iPad's face reading slow
  useEffect(() => {
    if (timeToReload({ openedDay: openedDay.current, today: state?.today, busy: !!(flow || done || admin), online, waiting, openMs: Date.now() - openedAt.current })) window.location.reload();
  }, [state?.today, flow, done, admin, online, waiting]);

  // "not recognised" fades after a while
  useEffect(() => {
    if (faceStatus !== "unknown" && faceStatus !== "done") return;
    const t = setTimeout(() => {
      misses.current = 0;
      setFaceStatus("look");
    }, 8000);
    return () => clearTimeout(t);
  }, [faceStatus]);

  // a face match nobody confirms goes away
  useEffect(() => {
    if (!flow?.matched || flow.busy) return;
    const t = setTimeout(() => setFlow(null), flow.error ? 25000 : 10000);
    return () => clearTimeout(t);
  }, [flow]);

  const camera = state?.settings?.camera !== false;
  const close = () => setFlow(null);

  const start = async (s) => {
    const type = s.in ? "out" : "in";
    if (state?.settings?.biometrics && s.credentialId) {
      setFlow({ staff: s, step: "bio", type });
      try {
        if (await verifyBiometric(s.credentialId)) {
          return camera ? setFlow({ staff: s, step: "photo", method: "biometric", type }) : finish({ staff: s, method: "biometric", type });
        }
      } catch {
        /* falls back to the PIN */
      }
    }
    if (!s.hasPin) return setFlow({ staff: s, step: "nopin", type });
    setFlow({ staff: s, step: "pin", type });
  };

  const pinDone = async (pin) => {
    const f = { ...flow, pin, method: "pin" };
    // marked offline but maybe back by now: a short try, so a wrong PIN is told here and not hours later
    if (online || mayTry()) {
      setFlow({ ...f, busy: true, error: null });
      const r = await sendPunch({ id: punchId(), staffId: f.staff.id, pin, method: "pin", check: true }, { ms: online ? 12000 : 5000 });
      if (r.offline) setOnline(false);
      else {
        setOnline(true);
        if (!r.ok) return setFlow({ ...f, busy: false, error: r.error });
        f.type = r.type;
      }
    }
    if (camera && stream) setFlow({ ...f, step: "photo", busy: false, error: null });
    else finish(f);
  };

  const finish = async (f) => {
    setFlow({ ...f, step: f.step || "photo", busy: true });
    const photo = camera && video.current ? snapshot(video.current) : null;
    const face = f.method === "face";
    // the camera looked and didn't know them, and now their PIN: that look may be learned (lib/attendance/face.js)
    const miss = !face && lastMiss.current && Date.now() - lastMiss.current.at < MISS_MS ? lastMiss.current : null;
    // tried again after a failed try: the same id, so it can't be saved twice
    const p = { id: f.punchId || punchId(), staffId: f.staff.id, pin: f.pin || "", method: f.method || "pin", photo, ...(face ? { descriptor: f.descriptor } : {}), ...(miss ? { missed: miss.descriptor, faceTries: miss.tries } : {}) };
    const name = f.staff.firstName || f.staff.lastName;
    // a face can't be checked offline: only PIN (or fingerprint) punches are kept
    let r = online || face ? await sendPunch(p, { ms: 12000 }) : { offline: true };
    if (r.offline && !r.ok && face && mayTry()) r = await sendPunch(p, { ms: 8000 });
    if (r.offline && !r.ok) {
      setOnline(false);
      // say so (until 1 Jan 2027 it just closed, and looked as if it was done)
      if (face) return setFlow({ ...f, step: "photo", punchId: p.id, busy: false, error: "No connection. Tap again, or use your PIN." });
      const { missed: _look, faceTries: _tries, ...kept } = p; // a look isn't kept on the tablet
      keep({ ...kept, name, at: new Date().toISOString() });
      setWaiting(queued().length);
      // shown as in / out here until the server says otherwise
      setState((s) => s && { ...s, staff: s.staff.map((x) => (x.id === f.staff.id ? { ...x, in: f.type === "in", since: f.type === "in" ? new Date().toISOString() : null } : x)) });
      setFlow(null);
      return setDone({ name, type: f.type, at: new Date().toISOString(), kept: true });
    }
    if (!r.ok) return setFlow({ ...f, step: f.method === "pin" ? "pin" : "photo", busy: false, error: r.error });
    setOnline(true);
    lastMiss.current = null;
    justDone.current = { staffId: f.staff.id, name, at: Date.now() };
    setFlow(null);
    setDone({ name, type: r.type, at: r.at, earlyOt: r.earlyOt });
    refresh();
  };

  const cornerTap = () => {
    const now = Date.now();
    taps.current = now - taps.current.t < 2000 ? { n: taps.current.n + 1, t: now } : { n: 1, t: now };
    if (taps.current.n >= 5) {
      taps.current = { n: 0, t: 0 };
      setAdmin(true);
    }
  };

  if (notSetUp) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-gray-950 px-6 text-center text-white">
        <h1 className="text-2xl font-black">This tablet is not a kiosk yet</h1>
        <p className="max-w-md text-white/60">Sign in on this tablet with the branch&apos;s kiosk login (or a manager), open <b>Open Kiosk</b> and tap <b>Use this tablet as the kiosk</b>. After that nobody needs to sign in here.</p>
        <Link href="/kiosk" className="rounded-2xl bg-white px-6 py-3 font-bold text-gray-950">Set up this tablet</Link>
        <button type="button" onClick={refresh} className="rounded-2xl bg-white/10 px-6 py-3 font-bold text-white/80">It was a kiosk — check again</button>
      </main>
    );
  }

  const staff = (state?.staff || []).filter((s) => !q || `${s.firstName} ${s.lastName}`.toLowerCase().includes(q.toLowerCase()));
  const inNow = (state?.staff || []).filter((s) => s.in).length;
  const s = flow?.staff;
  const faceText = {
    loading: "Getting face recognition ready…",
    look: "Look at the camera",
    checking: "Checking…",
    unknown: "Not recognised — tap your name to use your PIN",
    done: `${justDone.current?.name || "You"}: done. Next person, please`,
    off: "Camera not available — tap your name to use your PIN",
  }[faceStatus];

  return (
    <main className="flex h-[100dvh] select-none flex-col overflow-hidden bg-gradient-to-br from-gray-950 via-gray-900 to-gray-950 text-white">
      <button type="button" aria-hidden tabIndex={-1} onClick={cornerTap} className="absolute left-0 top-0 z-50 size-20 opacity-0" />
      <video ref={video} playsInline muted className="hidden" />

      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 pb-2 pt-4">
        <div className="min-w-0">
          <p className="truncate text-lg font-black">{state?.branch?.name || "Kiosk"}</p>
          <p className="text-xs font-semibold text-white/50">{inNow} in now</p>
        </div>
        <LiveClock />
        <div className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${online ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/20 text-amber-200"}`}>
          {online ? <Wifi className="size-4" /> : <WifiOff className="size-4" />}
          {online ? "Online" : "No internet — use your PIN; punches are kept"}
          {waiting > 0 && <span className="rounded-full bg-white/15 px-2">{waiting} waiting</span>}
        </div>
        <button
          type="button"
          onClick={reloadAll}
          disabled={reloading}
          className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm font-bold text-white/80 ring-1 ring-white/15 transition hover:bg-white/15 active:scale-95 disabled:opacity-60"
        >
          <RotateCw className={`size-4 ${reloading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </header>

      <div className={`mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 px-5 pb-5 ${faceOn ? "md:flex-row" : ""}`}>
        {faceOn && (
          <section className="flex shrink-0 flex-col items-center gap-3 md:w-[42%]">
            <div className="relative aspect-[4/3] w-full max-w-md overflow-hidden rounded-[2rem] bg-black ring-1 ring-white/10 md:max-w-none">
              <Live stream={stream} className="h-full w-full" />
              <div className="pointer-events-none absolute inset-[18%_22%] rounded-[45%] border-2 border-white/40" />
            </div>
            <p className={`flex items-center gap-2 text-center text-lg font-bold ${faceStatus === "unknown" ? "text-amber-200" : "text-white/80"}`}>
              {faceStatus === "checking" || faceStatus === "loading" ? <Loader2 className="size-5 animate-spin" /> : <ScanFace className="size-5" />}
              {faceText}
            </p>
          </section>
        )}

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          {faceOn && (
            <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white/40">
              <KeyRound className="size-4" /> Or tap your name for your PIN
            </p>
          )}
          <label className="mb-3 flex h-12 shrink-0 items-center gap-2 rounded-2xl bg-white/10 px-4">
            <Search className="size-5 text-white/40" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find your name" className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-white/40" />
            {q && (
              <button type="button" aria-label="Clear" onClick={() => setQ("")}>
                <X className="size-5 text-white/50" />
              </button>
            )}
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!state ? (
              <div className="flex h-full items-center justify-center text-white/40">
                <Loader2 className="mr-2 size-5 animate-spin" /> Loading…
              </div>
            ) : (
              <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${faceOn ? "lg:grid-cols-3" : "md:grid-cols-4 lg:grid-cols-5"}`}>
                {staff.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    onClick={() => start(x)}
                    className={`relative flex flex-col items-center rounded-3xl border p-4 transition active:scale-95 ${x.in ? "border-emerald-400/40 bg-emerald-500/10" : "border-white/10 bg-white/5"}`}
                  >
                    <Face s={x} />
                    <span className="mt-2 line-clamp-2 text-center text-sm font-bold leading-tight">{x.firstName} {x.lastName}</span>
                    <span className="mt-0.5 text-[11px] text-white/40">{roleLabelOf(x.role) || "Staff"}</span>
                    <span className={`mt-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${x.in ? "bg-emerald-400/20 text-emerald-200" : "bg-white/10 text-white/50"}`}>
                      {x.in ? `In since ${time(x.since)}` : "Not in"}
                    </span>
                    {state.settings?.biometrics && x.credentialId && <Fingerprint className="absolute right-3 top-3 size-4 text-white/30" />}
                  </button>
                ))}
                {!staff.length && <p className="col-span-full py-10 text-center text-white/40">No one by that name</p>}
              </div>
            )}
          </div>
        </section>
      </div>

      {flow && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="max-h-full w-full max-w-md space-y-5 overflow-y-auto rounded-[2rem] bg-gray-900 p-6 shadow-2xl ring-1 ring-white/10">
            <div className="flex items-center gap-3">
              <button type="button" aria-label="Back" onClick={close} className="rounded-full p-2 text-white/60 active:bg-white/10">
                <ChevronLeft className="size-6" />
              </button>
              <Face s={s} size="size-12" />
              <div className="min-w-0">
                <p className="truncate text-lg font-black">{s.firstName} {s.lastName}</p>
                <p className={`text-sm font-bold ${flow.type === "out" ? "text-orange-300" : "text-emerald-300"}`}>{flow.type === "out" ? "Clocking out" : "Clocking in"}</p>
              </div>
            </div>
            {flow.step === "bio" && (
              <p className="flex items-center justify-center gap-2 py-8 text-white/70">
                <Fingerprint className="size-6" /> Touch the fingerprint sensor…
              </p>
            )}
            {flow.step === "nopin" && <p className="py-6 text-center text-white/70">{s.firstName} has no kiosk PIN yet. Ask the manager to set one.</p>}
            {flow.step === "pin" && <PinPad type={flow.type} busy={flow.busy} error={flow.error} onDone={pinDone} />}
            {flow.step === "photo" && (
              <>
                {flow.error && !flow.busy && <NotSaved type={flow.type} why={flow.error} />}
                <ConfirmStep type={flow.type} busy={flow.busy} stream={camera ? stream : null} onGo={() => finish(flow)} />
                {flow.matched && (
                  <button type="button" onClick={() => setFlow({ staff: s, step: s.hasPin ? "pin" : "nopin", type: flow.type })} className="w-full text-center text-sm font-semibold text-white/60 underline">
                    {flow.error ? "Use the PIN" : `Not ${s.firstName}? Use the PIN`}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {done && <Saved done={done} />}

      {admin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md space-y-4 rounded-[2rem] bg-gray-900 p-6 ring-1 ring-white/10">
            <p className="text-lg font-black">Kiosk</p>
            <p className="text-sm text-white/60">{state?.device?.name} · {waiting} punch{waiting === 1 ? "" : "es"} waiting to be sent · {faces} face{faces === 1 ? "" : "s"} added</p>
            <SpeedPanel s={speedSummary(speed, { upHours: upHours() })} />
            {dropped().length > 0 && (
              <div className="space-y-1 rounded-2xl bg-red-500/10 p-3 text-sm">
                <p className="font-bold text-red-200">Not saved (typed with no internet, refused later):</p>
                {dropped().map((d, i) => (
                  <p key={i} className="text-white/70">{d.name} · {new Date(d.at).toLocaleString()} — {d.why}</p>
                ))}
                <button type="button" onClick={() => { clearDropped(); setAdmin(false); }} className="mt-1 text-xs font-bold text-white/60 underline">Clear this list</button>
              </div>
            )}
            <div className="flex gap-3">
              <button type="button" onClick={() => setAdmin(false)} className="h-12 flex-1 rounded-2xl bg-white/10 font-bold">Back to kiosk</button>
              <Link href="/kiosk" className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-white font-bold text-gray-950">Close kiosk</Link>
            </div>
            <p className="text-xs text-white/40">Closing needs the kiosk login (or a manager) to sign in. The tablet stays set up. Faces and PINs are added there.</p>
          </div>
        </div>
      )}
    </main>
  );
}
