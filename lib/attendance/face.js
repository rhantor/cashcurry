// Faces at the kiosk (owner, 11 Nov 2026): face first, PIN second. The tablet
// turns a face into numbers (lib/face/human.js); those numbers, never the
// picture, are what is kept — on the server only (branches/{b}/faces/{staffId},
// closed to the app) — and compared there. Pure rules here.
//
// 12 Nov: the first model (128 numbers) mixed up two of the owner's staff.
// Now "faceres" (1024 numbers), compared by cosine distance (0 = the same
// picture, 1 = nothing alike). On the owner's own kiosk photos: the same person
// 0.08 apart, different people 0.49–0.73.

/** The model the numbers come from: faces taken with another one are ignored (taken again). */
export const FACE_MODEL = "faceres";
export const DESCRIPTOR_LENGTH = 1024;
/** Two faces closer than this are the same person. */
export const MATCH_DISTANCE = 0.3;
/** …and the best must beat the next person by this much, or it is too close to call (then: the PIN). */
export const MATCH_MARGIN = 0.1;
/** A new face this close (on average) to someone already added is refused as theirs. */
export const LOOKALIKE_DISTANCE = 0.25;
/** Samples kept per person (taken at enrolment); at least this many must agree. */
export const MAX_SAMPLES = 5;
export const MIN_SAMPLES = 3;

/** A descriptor sent by a tablet: DESCRIPTOR_LENGTH finite numbers, or null. */
export function cleanDescriptor(d) {
  if (!Array.isArray(d) || d.length !== DESCRIPTOR_LENGTH) return null;
  const out = d.map(Number);
  return out.every((x) => Number.isFinite(x) && Math.abs(x) < 100) && out.some((x) => x !== 0) ? out : null;
}

/** Cosine distance: 0 alike … 1 unrelated. */
export function distance(a, b) {
  let dot = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    x += a[i] * a[i];
    y += b[i] * b[i];
  }
  return x && y ? 1 - dot / Math.sqrt(x * y) : 1;
}

/** A person's closest sample to `d`. */
const nearest = (d, samples = []) => Math.min(...samples.map((s) => distance(d, s)), Infinity);

/**
 * Who this face is. faces: [{ staffId, samples }].
 * → { staffId, distance } when one person is clearly closest and close enough; else null.
 */
export function bestMatch(d, faces = [], { max = MATCH_DISTANCE, margin = MATCH_MARGIN } = {}) {
  const ranked = faces
    .map((f) => ({ staffId: f.staffId, distance: nearest(d, f.samples) }))
    .filter((r) => Number.isFinite(r.distance))
    .sort((a, b) => a.distance - b.distance);
  const [first, second] = ranked;
  if (!first || first.distance > max) return null;
  if (second && second.distance - first.distance < margin) return null;
  return { staffId: first.staffId, distance: Math.round(first.distance * 1000) / 1000 };
}

/** Is this face theirs? (A punch by face is checked again on the server.) */
export const isTheirs = (d, samples, max = MATCH_DISTANCE) => nearest(d, samples) <= max;

/**
 * Samples taken at enrolment: clean ones, the odd one out (a blur, a turn of
 * the head) dropped — each kept sample must be near most of the others — and
 * at least MIN_SAMPLES left. → { samples } or { error }.
 */
export function cleanSamples(list) {
  const all = (Array.isArray(list) ? list : []).map(cleanDescriptor).filter(Boolean).slice(0, MAX_SAMPLES);
  const kept = all.filter((s, i) => {
    const others = all.filter((_, j) => j !== i).map((o) => distance(s, o));
    return others.filter((x) => x <= MATCH_DISTANCE).length >= Math.ceil(others.length / 2);
  });
  if (kept.length < MIN_SAMPLES) return { error: "The pictures weren't clear enough. Face the camera in good light, only them in front of it, and try again." };
  return { samples: kept };
}

/**
 * Someone else already added with this face? → their staffId, or null. Judged
 * on all the new pictures together (their average nearness), not on one of them.
 */
export function lookalike(samples, faces = [], staffId) {
  for (const f of faces) {
    if (f.staffId === staffId || !f.samples?.length) continue;
    const avg = samples.reduce((n, s) => n + nearest(s, f.samples), 0) / samples.length;
    if (avg <= LOOKALIKE_DISTANCE) return f.staffId;
  }
  return null;
}

// ── learning from a PIN check-in (1 Jan 2027) ───────────────────────────────
// Someone the camera didn't know typed their PIN: that look (other light, a cap,
// a beard) is added to their face, so it knows them next time.
/** How near the pictures taken at enrolment a look must be… (a stranger with their PIN isn't) */
export const LEARN_DISTANCE = 0.35;
/** …the newest looks kept beside those pictures. */
export const LEARNED_KEPT = 5;
/** A look this near one already kept adds nothing. */
export const SAME_LOOK = 0.04;

/**
 * May this look be added to `staffId`'s face? Only when it is already nearer to
 * them than to anyone else: judged on the pictures taken with them standing there
 * (`taken`), never on learned ones, so a face can't drift into someone else's.
 * faces: [{ staffId, samples (all), taken }].
 */
export function mayLearn(d, faces = [], staffId) {
  const mine = faces.find((f) => f.staffId === staffId);
  if (!d || !mine) return false; // no face added: they never agreed to it
  const own = nearest(d, mine.taken || mine.samples);
  if (own > LEARN_DISTANCE || nearest(d, mine.samples) < SAME_LOOK) return false;
  const other = Math.min(...faces.filter((f) => f.staffId !== staffId).map((f) => nearest(d, f.samples)), Infinity);
  // past the usual limit it must be further from everyone else, too
  return other >= LOOKALIKE_DISTANCE && other - own >= (own <= MATCH_DISTANCE ? MATCH_MARGIN / 2 : MATCH_MARGIN);
}

/** The learned looks after adding one: the newest LEARNED_KEPT. ([{ d, at }]) */
export const withLearned = (learned, d, at) => [...(Array.isArray(learned) ? learned : []), { d, at }].slice(-LEARNED_KEPT);

// ── who the camera keeps missing ────────────────────────────────────────────
/** Punches of the last days → { staffId: { face, missed } }: known by face, and typed the PIN after the camera had looked at them. Only since their face was (last) taken: takenAt { staffId: ms }. */
export function faceMisses(punches = [], takenAt = {}) {
  const out = {};
  for (const p of punches) {
    const missed = p.method === "pin" && Number(p.faceTries) > 0;
    if (!takenAt[p.staffId] || !(p.at >= takenAt[p.staffId]) || (p.method !== "face" && !missed)) continue;
    const x = (out[p.staffId] ||= { face: 0, missed: 0 });
    if (missed) x.missed++;
    else x.face++;
  }
  return out;
}
/** Missed often enough that their face should be taken again. */
export const oftenMissed = (x) => !!x && x.missed >= 3 && x.missed * 3 >= x.face + x.missed;

// ── taking a face: five different looks ─────────────────────────────────────
// (24 Nov: the pictures were near copies of each other, so other light or a turned head wasn't known.)
export const LOOKS = ["Look straight at the camera", "Turn your head a little to the left", "Now a little to the right", "Lift your chin a little", "Look straight again, and smile"];
/** A picture this near one already taken is the same look. */
export const NEW_LOOK = 0.02;
export const isNewLook = (d, got = []) => nearest(d, got) >= NEW_LOOK;

/** Firestore can't hold arrays of arrays: kept as { s0: [...], s1: [...] }. */
export const packSamples = (samples) => Object.fromEntries(samples.map((s, i) => [`s${i}`, s]));
export const unpackSamples = (packed = {}) => Object.keys(packed).sort().map((k) => packed[k]).map(cleanDescriptor).filter(Boolean);
