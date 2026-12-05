// Port of Model.kt
// All units: mm and radians. World Y points up. Angles CCW positive.

const PI = Math.PI;

// ---------- small Kotlin helpers ----------

// Kotlin coerceIn: throws when the range is empty
export function coerceIn(v, lo, hi) {
  if (lo > hi) throw new Error(`Cannot coerce value to an empty range: maximum ${hi} is less than minimum ${lo}.`);
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

// Kotlin Pair: a 2-element array (destructurable) that also has .first / .second
export function pair(a, b) {
  const r = [a, b];
  r.first = a;
  r.second = b;
  return r;
}

// MutableList.removeAll { pred } — in place, keeps the array identity
function removeIf(arr, pred) {
  let w = 0;
  let removed = false;
  for (let r = 0; r < arr.length; r++) {
    const v = arr[r];
    if (pred(v)) { removed = true; continue; }
    arr[w++] = v;
  }
  arr.length = w;
  return removed;
}

function removeItem(arr, item) {
  const i = arr.indexOf(item);
  if (i >= 0) { arr.splice(i, 1); return true; }
  return false;
}

// ---------- P2 ----------

export class P2 {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  equals(o) { return o instanceof P2 && o.x === this.x && o.y === this.y; }
  copy(x = this.x, y = this.y) { return new P2(x, y); }
  component1() { return this.x; }
  component2() { return this.y; }
  toString() { return `P2(x=${this.x}, y=${this.y})`; }
}

export function frac(v) { return v - Math.floor(v); }

export function wrapPi(v) {
  let r = v % (2 * PI);
  if (r > PI) r -= 2 * PI;
  if (r <= -PI) r += 2 * PI;
  return r;
}

// ---------- enums ----------

function makeEnum(enumName, defs) {
  const vals = [];
  const E = {};
  defs.forEach(([name, extra], ordinal) => {
    const v = Object.freeze({ name, ordinal, ...extra, toString() { return name; } });
    E[name] = v;
    vals.push(v);
  });
  Object.freeze(vals);
  E.values = () => vals.slice();
  E.valueOf = (n) => {
    const v = vals.find((x) => x.name === n);
    if (!v) throw new Error(`IllegalArgumentException: No enum constant ${enumName}.${n}`);
    return v;
  };
  return Object.freeze(E);
}

export const BodyType = makeEnum('BodyType', [
  ['RECT', { label: 'Rect' }], ['GEAR', { label: 'Gear' }], ['RAIL', { label: 'Rail' }], ['RACK', { label: 'Rack' }],
  ['TUBE', { label: 'Tube' }], ['PULLEY', { label: 'Pulley' }], ['SOLENOID', { label: 'Solenoid' }], ['DISC', { label: 'Disc' }],
  ['OVAL', { label: 'Oval' }], ['ANGLE', { label: 'Angle' }], ['TRI', { label: 'Triangle' }],
]);

export const JointKind = makeEnum('JointKind', [
  ['PIN', {}], ['SLIDE', {}], ['GEAR', {}], ['RACK', {}], ['SLOT', {}], ['WELD', {}], ['BELT', {}],
]);

// ---------- Body ----------

export class Body {
  constructor(id, type) {
    this.id = id;
    this.type = type;
    this.x = 0.0;
    this.y = 0.0;
    this.a = 0.0;          // not wrapped on purpose (gear math needs continuous angle)
    this.w = 100.0;        // RECT/RAIL/RACK length
    this.h = 20.0;         // RECT width, RAIL diameter, RACK height
    this.teeth = 20;       // GEAR
    this.module = 2.0;     // GEAR, RACK
    this.fixed = false;
    this.wall = 2.0;       // TUBE wall thickness, ANGLE bar thickness
    this.skew = 0.5;       // TRI: where the top corner sits over the base (0 = above the left end = right angle, 0.5 = middle)
    this.noGravity = false;   // true = this part ignores gravity (floats)
    this.strong = false;      // true = holds its position like an actuator: can't be pushed back
    this.pitch = 0;           // lead screw: mm the nut travels per turn (0 = plain rail / bar)
    this.plane = 1;           // stacking plane: parts only bump into parts on the same plane (a pin can join any two)
    this.stroke = 10.0;       // SOLENOID: how far the plunger travels (mm)
    this.pushType = false;    // SOLENOID: false = pull (plunger pulls in when ON), true = push (pushes out)
    this.plain = false;       // DISC: true = plain solid disc (no spokes)
    this.cut = 0;             // 0 = normal part, 1 = through hole, 2 = pocket (cuts the part it is welded to),
                              // 3 = keep: material that stays (the notch of a cutter that had its own cut)
    this.via = 0;             // cutters made together in one Cut: id of the shape you tapped first (0 = alone)
    this.fillet = 0.0;        // piece corners: radius for inside (concave) corners, mm (0 = sharp)
    this.round = 0.0;         // piece corners: radius for outside (convex) corners, mm (0 = sharp)
    this.corners = null;      // single rounded corners (◠ Corner): [{ x, y, r }] in this part's frame
    this.color = null;        // custom fill colour (#rrggbb) or null = default for the type
    this.label = '';          // custom name, '' = automatic ("Rect 3")
  }

  get autoName() { return `${this.type === BodyType.DISC && this.plain ? 'Circle' : this.type.label} ${this.id}`; }
  get name() { return this.label || this.autoName; }

  pitchR() { return this.module * this.teeth / 2.0; }
  // radius the belt/chain wraps on: gear = pitch circle, pulley = its diameter / 2
  wheelR() { return (this.type === BodyType.PULLEY || this.type === BodyType.DISC) ? this.w / 2 : this.pitchR(); }
  isWheel() { return this.type === BodyType.GEAR || this.type === BodyType.PULLEY || this.type === BodyType.DISC; }
  outerR() { return this.pitchR() + this.module; }
  railBlockH() { return Math.max(this.h * 3.0, 20.0); }

  toWorld(lx, ly) {
    const c = Math.cos(this.a); const s = Math.sin(this.a);
    return new P2(this.x + lx * c - ly * s, this.y + lx * s + ly * c);
  }

  toLocal(wx, wy) {
    const c = Math.cos(this.a); const s = Math.sin(this.a);
    const dx = wx - this.x; const dy = wy - this.y;
    return new P2(dx * c + dy * s, -dx * s + dy * c);
  }

  // corners of an angle bar (L) or triangle, local mm, counter-clockwise. Angle: outer corner bottom-left, legs w (along x) and h (along y)
  polyPts() {
    const hw = this.w / 2, hh = this.h / 2;
    if (this.type === BodyType.TRI) return [new P2(-hw, -hh), new P2(hw, -hh), new P2(-hw + this.skew * this.w, hh)];
    const t = Math.min(this.wall, this.w, this.h);
    return [new P2(-hw, -hh), new P2(hw, -hh), new P2(hw, -hh + t), new P2(-hw + t, -hh + t), new P2(-hw + t, hh), new P2(-hw, hh)];
  }

  contains(wx, wy, tol) {
    const l = this.toLocal(wx, wy);
    const w = this.w; const h = this.h;
    switch (this.type) {
      case BodyType.ANGLE: {
        const t = Math.min(this.wall, w, h), x0 = -w / 2 - tol, y0 = -h / 2 - tol;
        return (l.x >= x0 && l.x <= w / 2 + tol && l.y >= y0 && l.y <= -h / 2 + t + tol) || (l.x >= x0 && l.x <= -w / 2 + t + tol && l.y >= y0 && l.y <= h / 2 + tol);
      }
      case BodyType.TRI: {
        const q = this.polyPts(); let inside = true;
        for (let i = 0; i < 3; i++) { const a = q[i], b = q[(i + 1) % 3], ex = b.x - a.x, ey = b.y - a.y, L = Math.hypot(ex, ey) || 1; if ((ex * (l.y - a.y) - ey * (l.x - a.x)) / L < -tol) inside = false; }
        return inside;
      }
      case BodyType.RECT: case BodyType.TUBE: case BodyType.SOLENOID:
        return Math.abs(l.x) <= w / 2 + tol && Math.abs(l.y) <= h / 2 + tol;
      case BodyType.GEAR:
        return Math.hypot(l.x, l.y) <= this.outerR() + tol;
      case BodyType.PULLEY: case BodyType.DISC:
        return Math.hypot(l.x, l.y) <= w / 2 + tol;
      case BodyType.OVAL: {
        const a = w / 2 + tol, bb = h / 2 + tol;
        return (l.x * l.x) / (a * a) + (l.y * l.y) / (bb * bb) <= 1;
      }
      case BodyType.RAIL: {
        const rod = Math.abs(l.x) <= w / 2 + tol && Math.abs(l.y) <= h / 2 + tol;
        const blocks = Math.abs(l.x) >= w / 2 - tol && Math.abs(l.x) <= w / 2 + 15 + tol &&
          Math.abs(l.y) <= this.railBlockH() / 2 + tol;
        return rod || blocks;
      }
      case BodyType.RACK:
        return Math.abs(l.x) <= w / 2 + tol && l.y >= -h / 2 - tol && l.y <= h / 2 + this.module + tol;
    }
    return false;
  }

  // local points that pins / tracers snap to
  // marks: { id, side: 'L' | 'R', d: mm from that end } on the bar's center line; they stay at d from that end whatever the size or angle
  markLocal(m) { return new P2(m.side === 'R' ? this.w / 2 - m.d : -this.w / 2 + m.d, 0); }
  snapPoints() { const p = this.snapPointsBase(); for (const m of this.marks ?? []) p.push(this.markLocal(m)); return p; }
  snapPointsBase() {
    const w = this.w; const h = this.h;
    switch (this.type) {
      // angle: the corner + both leg ends, on the middle of the metal
      case BodyType.ANGLE: { const t = Math.min(this.wall, w, h) / 2; return [new P2(-w / 2 + t, -h / 2 + t), new P2(w / 2 - t, -h / 2 + t), new P2(-w / 2 + t, h / 2 - t)]; }
      // triangle: the center + each corner moved 25% toward the center
      case BodyType.TRI: { const q = this.polyPts(), cx = (q[0].x + q[1].x + q[2].x) / 3, cy = (q[0].y + q[1].y + q[2].y) / 3; return [new P2(cx, cy), ...q.map(p => new P2(p.x + (cx - p.x) * 0.25, p.y + (cy - p.y) * 0.25))]; }
      // end holes sit along the LONG side, half the short side in from each end
      case BodyType.RECT: case BodyType.TUBE: case BodyType.SOLENOID:
        if (w / 2 - h / 2 > 0.5) return [new P2(0.0, 0.0), new P2(-(w / 2 - h / 2), 0.0), new P2(w / 2 - h / 2, 0.0)];
        if (h / 2 - w / 2 > 0.5) return [new P2(0.0, 0.0), new P2(0.0, -(h / 2 - w / 2)), new P2(0.0, h / 2 - w / 2)];
        return [new P2(0.0, 0.0)];
      case BodyType.GEAR: case BodyType.PULLEY:
        return [new P2(0.0, 0.0)];
      // oval: center + the two "focus" points along the long side (good pin spots for a cam or a slot end)
      case BodyType.OVAL: {
        const f = Math.sqrt(Math.abs(w * w - h * h)) / 2;
        if (f < 0.5) return [new P2(0.0, 0.0)];
        return w >= h ? [new P2(0.0, 0.0), new P2(-f, 0.0), new P2(f, 0.0)] : [new P2(0.0, 0.0), new P2(0.0, -f), new P2(0.0, f)];
      }
      // flywheel: center + 4 crank-pin spots on the rim's inner edge (70% of the radius)
      case BodyType.DISC: {
        const out = [new P2(0.0, 0.0)];
        for (let k = 0; k < 4; k++) out.push(new P2(0.35 * w * Math.cos(k * PI / 2), 0.35 * w * Math.sin(k * PI / 2)));
        return out;
      }
      case BodyType.RAIL:
        return [new P2(0.0, 0.0), new P2(-w / 2, 0.0), new P2(w / 2, 0.0)];
      case BodyType.RACK:
        return [new P2(0.0, 0.0)];
    }
    return [];
  }

  // half size across local X (used to rest a part on top of another)
  sideHalf() {
    switch (this.type) {
      case BodyType.RECT: case BodyType.TUBE: case BodyType.SOLENOID: case BodyType.ANGLE: case BodyType.TRI: return this.h / 2;
      case BodyType.GEAR: return this.outerR();
      case BodyType.PULLEY: case BodyType.DISC: return this.w / 2;
      case BodyType.OVAL: return this.h / 2;
      case BodyType.RAIL: return this.h / 2;
      case BodyType.RACK: return this.h / 2;
    }
    return 0;
  }

  // half length along local X (used for slide travel limits)
  halfLen() {
    switch (this.type) {
      case BodyType.RECT: case BodyType.RACK: case BodyType.TUBE: case BodyType.SOLENOID: case BodyType.ANGLE: case BodyType.TRI: return this.w / 2;
      case BodyType.GEAR: return this.outerR();
      case BodyType.PULLEY: case BodyType.DISC: return this.w / 2;
      case BodyType.OVAL: return this.w / 2;
      case BodyType.RAIL: return this.w / 2 + 15;
    }
    return 0;
  }

  boundR() {
    const w = this.w; const h = this.h;
    switch (this.type) {
      case BodyType.RECT: case BodyType.TUBE: case BodyType.SOLENOID: case BodyType.ANGLE: case BodyType.TRI: return Math.hypot(w / 2, h / 2);
      case BodyType.GEAR: return this.outerR();
      case BodyType.PULLEY: case BodyType.DISC: return w / 2;
      case BodyType.OVAL: return Math.max(w, h) / 2;
      case BodyType.RAIL: return Math.hypot(w / 2 + 15, this.railBlockH() / 2);
      case BodyType.RACK: return Math.hypot(w / 2, h / 2 + this.module);
    }
    return 0;
  }
}

// ---------- measurements ----------
// An anchor is a point stuck to a part (moves with it), or a fixed point on the ground (body = -1).
export class Anchor {
  constructor(body, lx, ly) {
    this.body = body;
    this.lx = lx;
    this.ly = ly;
  }
}

export const MK = Object.freeze({
  DIST: 1,        // 2 points: Pythagoras a, b, c
  ANGLE: 2,       // 3 points: angle at the middle one
  TRAVEL: 3,      // 1 point on a part: how far it moves (path, straight, arc)
  CROSS: 4,       // where 2 distance lines cross (refA, refB = their numbers)
  TRACECROSS: 5,  // where the trace path crosses a distance line (refA)
  GAP: 6,         // smallest gap between 2 parts (refA, refB = body ids)
});

export class Measure {
  constructor(kind, num, pts, refA = -1, refB = -1) {
    this.kind = kind;
    this.num = num;
    this.pts = pts;
    this.refA = refA;
    this.refB = refB;
    // live values (not saved)
    this.start = null;
    this.last = null;
    this.path = 0.0;
    this.startA = 0.0;
    this.minGap = Number.MAX_VALUE;
    this.pathPts = [];
  }
  get name() {
    let p;
    switch (this.kind) {
      case MK.DIST: p = 'D'; break;
      case MK.ANGLE: p = 'A'; break;
      case MK.TRAVEL: p = 'T'; break;
      case MK.CROSS: p = 'X'; break;
      case MK.TRACECROSS: p = 'C'; break;
      default: p = 'G';
    }
    return p + this.num;
  }
  reset() { this.start = null; this.last = null; this.path = 0.0; this.minGap = Number.MAX_VALUE; this.pathPts.length = 0; }
}

// b = -1 means "ground" (only for PIN; then bx/by is a world point)
export class Joint {
  constructor(kind, a, b) {
    this.kind = kind;
    this.a = a;
    this.b = b;
    this.ax = 0.0; this.ay = 0.0;
    this.bx = 0.0; this.by = 0.0;
    this.c = 0.0;
    this.lo = 0.0; this.hi = 0.0;
    this.phi = 0.0;
    // SLIDE only: spring (0 = none, 1 = on) and the spot on the track it pulls/pushes toward
    this.spring = 0;
    this.rest = 0.0;
    // SLIDE of a solenoid plunger: 0 = not a solenoid, 1 = OFF, 2 = ON (energized)
    this.sol = 0;
  }
}

// Where the belt runs. spans = 4 points: (span1 start, span1 end, span2 start, span2 end).
// arcs = for each wheel: start angle and sweep (radians, CCW). length in mm.
export class BeltGeom {
  constructor(spans, arc1, arc2, length) {
    this.spans = spans;
    this.arc1 = arc1;
    this.arc2 = arc2;
    this.length = length;
  }
}

// ---------- org.json-like readers (Android org.json semantics) ----------

function jHas(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }

function jToDouble(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t === '' || !/^[+-]?(NaN|Infinity|(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)[dDfF]?$/.test(t)) return null;
    return Number(t.replace(/[dDfF]$/, ''));
  }
  return null;
}

function jToInt(v) {
  const d = jToDouble(v);
  if (d === null) return null;
  if (Number.isNaN(d)) return 0;
  if (Number.isInteger(d) && Math.abs(d) < 2 ** 63) return d | 0;   // Integer/Long.intValue()
  if (d >= 2147483647) return 2147483647;                            // (int) of a double saturates
  if (d <= -2147483648) return -2147483648;
  return Math.trunc(d);
}

function jToBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const l = v.toLowerCase();
    if (l === 'true') return true;
    if (l === 'false') return false;
  }
  return null;
}

function jMissing(k) { return new Error(`JSONException: No value for ${k}`); }
function jType(k, t) { return new Error(`JSONException: Value at ${k} is not a ${t}`); }

function getDouble(o, k) {
  if (!jHas(o, k)) throw jMissing(k);
  const r = jToDouble(o[k]); if (r === null) throw jType(k, 'double'); return r;
}
function getInt(o, k) {
  if (!jHas(o, k)) throw jMissing(k);
  const r = jToInt(o[k]); if (r === null) throw jType(k, 'int'); return r;
}
function getBoolean(o, k) {
  if (!jHas(o, k)) throw jMissing(k);
  const r = jToBool(o[k]); if (r === null) throw jType(k, 'boolean'); return r;
}
function getString(o, k) {
  if (!jHas(o, k)) throw jMissing(k);
  const v = o[k];
  return v === null ? 'null' : String(v);
}
function getArray(o, k) {
  if (!jHas(o, k)) throw jMissing(k);
  if (!Array.isArray(o[k])) throw jType(k, 'JSONArray'); return o[k];
}
function getObject(o, k) {
  if (!jHas(o, k)) throw jMissing(k);
  const v = o[k];
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw jType(k, 'JSONObject'); return v;
}
function optArray(o, k) { return jHas(o, k) && Array.isArray(o[k]) ? o[k] : null; }
function optInt(o, k, d) { if (!jHas(o, k)) return d; const r = jToInt(o[k]); return r === null ? d : r; }
function optDouble(o, k, d) { if (!jHas(o, k)) return d; const r = jToDouble(o[k]); return r === null ? d : r; }
function optBoolean(o, k, d) { if (!jHas(o, k)) return d; const r = jToBool(o[k]); return r === null ? d : r; }

// org.json refuses NaN / Infinity
function num(v) {
  if (!Number.isFinite(v)) throw new Error('JSONException: Forbidden numeric value: ' + v);
  return v;
}

// ---------- Scene ----------

export class Scene {
  constructor() {
    this.bodies = [];
    this.joints = [];
    this.nextId = 1;

    this.traceBody = -1;
    this.traceLx = 0.0;
    this.traceLy = 0.0;
    this.trace = [];

    this.measures = [];
    this.guides = [];         // guide lines: { id, v: true = vertical (at x) / false = horizontal (at y), at: mm, ref: id of the guide it is measured from or null, off: mm from it }
    this.nextGuide = 1;
    this.nextMeasure = 1;
  }

  byId(id) { return this.bodies.find((it) => it.id === id) ?? null; }

  add(type, x, y) {
    const b = new Body(this.nextId++, type);
    b.x = x; b.y = y;
    b.noGravity = true;      // new parts float; choose which ones fall with "Falls: YES"
    switch (type) {
      case BodyType.RECT: b.w = 100.0; b.h = 20.0; break;
      case BodyType.GEAR: b.teeth = 20; b.module = 2.0; break;
      case BodyType.RAIL: b.w = 300.0; b.h = 10.0; b.fixed = true; break;
      case BodyType.RACK: b.w = 200.0; b.h = 14.0; b.module = 2.0; break;
      case BodyType.TUBE: b.w = 200.0; b.h = 30.0; b.wall = 2.0; break;
      case BodyType.SOLENOID: b.w = 30.0; b.h = 16.0; b.fixed = true; break;
      case BodyType.PULLEY: b.w = 40.0; b.h = 40.0; break;
      case BodyType.DISC: b.w = 120.0; b.h = 120.0; break;
      case BodyType.OVAL: b.w = 60.0; b.h = 30.0; break;
      case BodyType.ANGLE: b.w = 60.0; b.h = 60.0; b.wall = 5.0; break;
      case BodyType.TRI: b.w = 80.0; b.h = 60.0; b.skew = 0.5; break;
    }
    this.bodies.push(b);
    return b;
  }

  remove(b) {
    removeIf(this.joints, (it) => it.a === b.id || it.b === b.id);
    removeItem(this.bodies, b);
    if (this.traceBody === b.id) this.clearTracer();
    removeIf(this.measures, (m) => m.pts.some((it) => it.body === b.id) || (m.kind === MK.GAP && (m.refA === b.id || m.refB === b.id)));
  }

  clear() {
    this.bodies.length = 0; this.joints.length = 0; this.nextId = 1; this.clearTracer();
    this.measures.length = 0; this.nextMeasure = 1; this.guides.length = 0; this.nextGuide = 1;
  }

  // ---------- guide lines ----------
  guideById(id) { return this.guides.find(g => g.id === id) ?? null; }
  addGuide(v, at, ref = null, off = 0) { const g = { id: this.nextGuide++, v, at, ref, off }; this.guides.push(g); this.updateGuides(); return g; }
  // a guide measured from another one sits at that guide + its distance (chains follow too)
  updateGuides() {
    for (let k = 0; k < this.guides.length + 1; k++) {
      let changed = false;
      for (const g of this.guides) {
        const r = g.ref != null ? this.guideById(g.ref) : null;
        if (g.ref != null && (!r || r.v !== g.v)) { g.ref = null; changed = true; continue; }
        if (r) { const at = r.at + g.off; if (Math.abs(at - g.at) > 1e-9) { g.at = at; changed = true; } }
      }
      if (!changed) break;
    }
  }
  removeGuide(g) {
    for (const d of this.guides) if (d.ref === g.id) d.ref = null;                       // lines measured from it stay where they are
    for (const m of this.measures) for (const a of m.pts) if (a.guide === g.id) { const p = this.anchorWorld(a); a.guide = null; a.body = -1; a.lx = p.x; a.ly = p.y; }
    this.guides.splice(this.guides.indexOf(g), 1);
  }

  // ---------- measurements ----------

  addMeasure(kind, pts, refA = -1, refB = -1) {
    const m = new Measure(kind, this.nextMeasure++, pts, refA, refB);
    this.measures.push(m);
    return m;
  }

  measureByNum(n) { return this.measures.find((it) => it.num === n) ?? null; }

  anchorWorld(a) {
    if (a.guide != null) { const g = this.guideById(a.guide); if (g) return g.v ? new P2(g.at, a.ly) : new P2(a.lx, g.at); }   // a dot riding on a guide line
    if (a.body < 0) return new P2(a.lx, a.ly);
    const b = this.byId(a.body);
    return b ? b.toWorld(a.lx, a.ly) : null;
  }

  anchorAt(b, p) {
    if (b == null) return new Anchor(-1, p.x, p.y);
    const l = b.toLocal(p.x, p.y);
    return new Anchor(b.id, l.x, l.y);
  }

  // the pivot a part turns around: its pin to the ground or to a locked part (looks through welds)
  pivotOf(b) {
    const ids = new Set(this.weldGroupOf(b).map((it) => it.id));
    for (const j of this.joints) {
      if (j.kind !== JointKind.PIN) continue;
      const A = this.byId(j.a); if (A == null) continue;
      const B = j.b >= 0 ? this.byId(j.b) : null;
      if (ids.has(A.id) && (B == null || B.fixed)) return A.toWorld(j.ax, j.ay);
      if (B != null && ids.has(B.id) && A.fixed) return B.toWorld(j.bx, j.by);
    }
    return null;
  }

  // ---------- tracer ----------

  setTracer(b, p) {
    const l = b.toLocal(p.x, p.y);
    this.traceBody = b.id; this.traceLx = l.x; this.traceLy = l.y;
    this.trace.length = 0;
    this.recordTrace();
  }

  clearTracer() { this.traceBody = -1; this.trace.length = 0; }

  recordTrace() {
    const b = this.byId(this.traceBody); if (b == null) return;
    const p = b.toWorld(this.traceLx, this.traceLy);
    const last = this.trace.length ? this.trace[this.trace.length - 1] : null;
    if (last == null || Math.hypot(p.x - last.x, p.y - last.y) > 0.2) {
      this.trace.push(p);
      if (this.trace.length > 30000) this.trace.shift();
    }
  }

  // ---------- joints ----------

  pin(p, top, under) {
    const j = new Joint(JointKind.PIN, top.id, under?.id ?? -1);
    const la = top.toLocal(p.x, p.y);
    j.ax = la.x; j.ay = la.y;
    if (under == null) { j.bx = p.x; j.by = p.y; } else {
      const lb = under.toLocal(p.x, p.y); j.bx = lb.x; j.by = lb.y;
    }
    this.joints.push(j);
    return j;
  }

  slide(car, rail) {
    const j = new Joint(JointKind.SLIDE, car.id, rail.id);
    const l = rail.toLocal(car.x, car.y);
    // bx = 1 means "inside" (telescopic): part placed within the guide's width
    // slides along the guide's center line and may extend out of its ends.
    j.bx = (rail.type !== BodyType.RAIL && Math.abs(l.y) < rail.h / 2) ? 1.0 : 0.0;
    this.setSlideLimits(j, car, rail);
    const u = coerceIn(l.x, j.lo, j.hi);
    // ay = sideways offset of the slide line from the guide's center line.
    // Rod rail: always on the axis. Rectangle guide: keep where the part was placed,
    // snapping to "resting exactly on the top/bottom edge" when close.
    let off = 0.0;
    if (rail.type !== BodyType.RAIL && j.bx === 1.0) {
      off = 0.0;
      if (car.type !== BodyType.GEAR) car.a = rail.a + Math.round((car.a - rail.a) / PI) * PI;
    } else if (rail.type !== BodyType.RAIL) {
      // rest flat on the nearest surface (top or bottom) of the guide
      const touch = rail.h / 2 + car.sideHalf();
      off = l.y >= 0 ? touch : -touch;
      if (car.type !== BodyType.GEAR) car.a = rail.a + Math.round((car.a - rail.a) / PI) * PI;
    }
    j.ay = off;
    if (!car.fixed) {
      const wp = rail.toWorld(u, off);
      car.x = wp.x; car.y = wp.y;
    }
    j.c = car.a - rail.a;
    this.joints.push(j);
    this.fixInnerOrder();
    return j;
  }

  // WELD: a and b become one rigid part, exactly as they sit now.
  // (ax, ay) on a and (bx, by) on b are the same world point; c = angle difference.
  weld(p, a, b) {
    const j = new Joint(JointKind.WELD, a.id, b.id);
    const la = a.toLocal(p.x, p.y); j.ax = la.x; j.ay = la.y;
    const lb = b.toLocal(p.x, p.y); j.bx = lb.x; j.by = lb.y;
    j.c = a.a - b.a;
    removeIf(this.joints, (it) => (it.a === a.id && it.b === b.id) || (it.a === b.id && it.b === a.id));
    this.joints.push(j);
    return j;
  }

  // CUT: `cutter` becomes a hole (1) or pocket (2) in `target`; it is welded so it moves with it
  cutInto(cutter, target, mode) {
    // the cutter's whole piece cuts: its solid parts cut, its own holes / pockets become "keep" areas,
    // so a circle with a notch cuts a circle with a notch (the notch side does not cut)
    for (const m of this.weldGroupOf(cutter)) {
      m.cut = m.cut === 1 || m.cut === 2 ? 3 : m.cut === 3 ? mode : mode;
      m.via = cutter.id;
      m.fixed = false;
    }
    return this.weld(new P2(cutter.x, cutter.y), cutter, target);
  }
  // the shapes that were made into cutters together with `b` (one Cut)
  cutSetOf(b) {
    const lead = b.via || b.id;
    return this.weldGroupOf(b).filter((m) => m.cut && (m === b || (m.via || m.id) === lead));
  }
  // turn a cutter (and the shapes cut with it) back into normal parts, unwelded from the part they cut
  uncut(b) {
    const set = new Set(this.cutSetOf(b));
    for (const m of set) { m.cut = m.cut === 3 ? 1 : 0; m.via = 0; }
    removeIf(this.joints, (j) => j.kind === JointKind.WELD && (set.has(this.byId(j.a)) !== set.has(this.byId(j.b))));
  }
  // the solid (not cutter) parts of a weld group
  solidsOf(b) { return this.weldGroupOf(b).filter((m) => !m.cut); }

  // SLOT: a point on `car` (ax, ay local) rides along a line on `guide`
  // (guide local y = by), free to rotate. Like a pin running in a slot or on a surface.
  slot(p, car, guide) {
    const j = new Joint(JointKind.SLOT, car.id, guide.id);
    const la = car.toLocal(p.x, p.y);
    j.ax = la.x; j.ay = la.y;
    const l = guide.toLocal(p.x, p.y);
    let off;
    if (guide.type === BodyType.RAIL) off = 0.0;
    else if (Math.abs(l.y) < guide.h / 4) off = 0.0;   // tapped near the middle: run along the center line
    else if (l.y >= 0) off = guide.h / 2;              // ride on the top surface
    else off = -guide.h / 2;                           // ride on the bottom surface
    j.by = off;
    j.lo = -guide.w / 2; j.hi = guide.w / 2;
    const u = coerceIn(l.x, j.lo, j.hi);
    if (!car.fixed) {
      const target = guide.toWorld(u, off);
      car.x += target.x - p.x; car.y += target.y - p.y;
    }
    this.joints.push(j);
    return j;
  }

  // ---------- belt / chain ----------
  // bx = 1 means crossed belt (wheels turn opposite ways), else open (same way).
  // Rule: open  r1*a1 - r2*a2 = c   crossed  r1*a1 + r2*a2 = c

  beltValue(j, A, B) {
    return j.bx === 1.0 ? A.wheelR() * A.a + B.wheelR() * B.a : A.wheelR() * A.a - B.wheelR() * B.a;
  }

  belt(w1, w2, crossed) {
    removeIf(this.joints, (it) => it.kind === JointKind.BELT &&
      ((it.a === w1.id && it.b === w2.id) || (it.a === w2.id && it.b === w1.id)));
    const j = new Joint(JointKind.BELT, w1.id, w2.id);
    j.bx = crossed ? 1.0 : 0.0;
    j.c = this.beltValue(j, w1, w2);
    this.joints.push(j);
    return j;
  }

  beltGeom(j, A, B) {
    const r1 = A.wheelR(); const r2 = B.wheelR();
    const dx = B.x - A.x; const dy = B.y - A.y;
    const d = Math.hypot(dx, dy);
    const u = Math.atan2(dy, dx);
    const on = (b, r, t) => new P2(b.x + r * Math.cos(t), b.y + r * Math.sin(t));
    if (j.bx === 1.0) {
      if (d <= r1 + r2 + 1e-6) return null;
      const beta = Math.acos((r1 + r2) / d);
      const len = 2 * Math.sqrt(d * d - (r1 + r2) * (r1 + r2)) + (r1 + r2) * (PI + 2 * Math.asin((r1 + r2) / d));
      return new BeltGeom(
        [on(A, r1, u + beta), on(B, r2, u + beta + PI), on(A, r1, u - beta), on(B, r2, u - beta + PI)],
        [u + beta, 2 * PI - 2 * beta],
        [u + PI + beta, 2 * PI - 2 * beta],
        len,
      );
    } else {
      if (d <= Math.abs(r1 - r2) + 1e-6) return null;
      const beta = Math.acos((r1 - r2) / d);
      const len = 2 * Math.sqrt(d * d - (r1 - r2) * (r1 - r2)) + PI * (r1 + r2) + 2 * (r1 - r2) * Math.asin((r1 - r2) / d);
      return new BeltGeom(
        [on(A, r1, u + beta), on(B, r2, u + beta), on(A, r1, u - beta), on(B, r2, u - beta)],
        [u + beta, 2 * PI - 2 * beta],
        [u - beta, 2 * beta],
        len,
      );
    }
  }

  // ---------- layers (draw order: first = back, last = front) ----------

  // all parts welded to b (directly or through others), in draw order
  weldGroupOf(b) {
    const ids = new Set([b.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const j of this.joints) if (j.kind === JointKind.WELD && j.b >= 0) {
        if (ids.has(j.a) && !ids.has(j.b)) { ids.add(j.b); grew = true; }
        if (ids.has(j.b) && !ids.has(j.a)) { ids.add(j.a); grew = true; }
      }
    }
    return this.bodies.filter((it) => ids.has(it.id));
  }

  // plane 1 is the front, plane 2 behind it, and so on; Front / Back only reorder inside a plane
  sortPlanes() { const ord = new Map(this.bodies.map((b, i) => [b, i])); this.bodies.sort((p, q) => ((q.plane || 1) - (p.plane || 1)) || (ord.get(p) - ord.get(q))); }
  setPlane(b, n) { for (const m of this.weldGroupOf(b)) m.plane = n; this.sortPlanes(); }
  toFront(b) { const g = this.weldGroupOf(b); const gs = new Set(g); removeIf(this.bodies, (x) => gs.has(x)); this.bodies.push(...g); this.sortPlanes(); }
  // copy a part, with everything welded to it (holes, pockets, notches stay), a little to the side.
  // Pins / slides to other parts are not copied: the copy is free. Returns the copy of b.
  duplicate(b, dx = 20.0, dy = -20.0) {
    const g = this.weldGroupOf(b), ids = new Map();
    const copies = g.map((m) => {
      const n = Object.assign(new Body(this.nextId++, m.type), m);
      n.id = ids.set(m.id, this.nextId - 1).get(m.id);
      n.x = m.x + dx; n.y = m.y + dy;
      n.corners = m.corners ? m.corners.map((c) => ({ ...c })) : null; n.marks = m.marks ? m.marks.map((c) => ({ ...c })) : undefined;
      if (m.label) {                               // Cam → Cam 2 → Cam 3 …
        const base = m.label.replace(/ \d+$/, ''); let k = 2;
        while (this.bodies.some((o) => o.label === `${base} ${k}`)) k++;
        n.label = `${base} ${k}`;
      }
      return n;
    });
    for (const n of copies) if (n.via) n.via = ids.get(n.via) ?? 0;
    for (const j of [...this.joints]) {
      if (j.kind !== JointKind.WELD || !ids.has(j.a) || !ids.has(j.b)) continue;
      const k = Object.assign(new Joint(j.kind, ids.get(j.a), ids.get(j.b)), j);
      k.a = ids.get(j.a); k.b = ids.get(j.b);
      this.joints.push(k);
    }
    this.bodies.push(...copies);
    return copies[g.indexOf(b)];
  }
  // copy several parts at once, with the joints between them (pins, welds, slides…) and their ground pins
  duplicateGroup(parts, dx = 20.0, dy = -20.0) {
    const ids = new Map(), copies = [];
    for (const m of parts) {
      const n = Object.assign(new Body(this.nextId++, m.type), m);
      n.id = this.nextId - 1; ids.set(m.id, n.id);
      n.x = m.x + dx; n.y = m.y + dy;
      n.corners = m.corners ? m.corners.map((c) => ({ ...c })) : null; n.marks = m.marks ? m.marks.map((c) => ({ ...c })) : undefined;
      if (m.label) { const base = m.label.replace(/ \d+$/, ''); let k = 2; while (this.bodies.some((o) => o.label === `${base} ${k}`) || copies.some((o) => o.label === `${base} ${k}`)) k++; n.label = `${base} ${k}`; }
      copies.push(n);
    }
    for (const n of copies) if (n.via) n.via = ids.get(n.via) ?? 0;
    this.bodies.push(...copies);
    for (const j of [...this.joints]) {
      if (!ids.has(j.a) || (j.b >= 0 && !ids.has(j.b))) continue;
      const k = Object.assign(new Joint(j.kind, ids.get(j.a), j.b >= 0 ? ids.get(j.b) : -1), j);
      k.a = ids.get(j.a); k.b = j.b >= 0 ? ids.get(j.b) : -1;
      if (j.b < 0 && (j.kind === JointKind.PIN || j.kind === JointKind.SLOT)) { k.bx = j.bx + dx; k.by = j.by + dy; }
      this.joints.push(k);
    }
    return copies;
  }
  // ⭐ My parts: a piece (with everything welded to it) as JSON, and putting a saved piece into this scene
  pieceJson(b) {
    const t = new Scene();
    const g = this.weldGroupOf(b), ids = new Set(g.map((m) => m.id));
    t.bodies = g.map((m) => Object.assign(new Body(m.id, m.type), m));
    t.joints = this.joints.filter((j) => j.kind === JointKind.WELD && ids.has(j.a) && ids.has(j.b)).map((j) => Object.assign(new Joint(j.kind, j.a, j.b), j));
    t.nextId = Math.max(...g.map((m) => m.id)) + 1;
    return t.toJson();
  }
  insertPiece(json, cx, cy) {
    const t = new Scene();
    if (!t.loadJson(json) || !t.bodies.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of t.bodies) { x0 = Math.min(x0, m.x); y0 = Math.min(y0, m.y); x1 = Math.max(x1, m.x); y1 = Math.max(y1, m.y); }
    const dx = cx - (x0 + x1) / 2, dy = cy - (y0 + y1) / 2, ids = new Map();
    const copies = t.bodies.map((m) => { const n = Object.assign(new Body(this.nextId++, m.type), m); n.id = this.nextId - 1; ids.set(m.id, n.id); n.x = m.x + dx; n.y = m.y + dy; n.corners = m.corners ? m.corners.map((c) => ({ ...c })) : null; n.marks = m.marks ? m.marks.map((c) => ({ ...c })) : undefined; return n; });
    for (const n of copies) if (n.via) n.via = ids.get(n.via) ?? 0;
    for (const j of t.joints) if (ids.has(j.a) && ids.has(j.b)) { const k = Object.assign(new Joint(j.kind, j.a, j.b), j); k.a = ids.get(j.a); k.b = ids.get(j.b); this.joints.push(k); }
    this.bodies.push(...copies);
    return copies.find((n) => !n.cut) ?? copies[0];
  }
  toBack(b) { const g = this.weldGroupOf(b); const gs = new Set(g); removeIf(this.bodies, (x) => gs.has(x)); this.bodies.unshift(...g); this.sortPlanes(); }

  // a rod sliding INSIDE a tube/rect must be drawn in front of it
  fixInnerOrder() {
    for (const j of this.joints) {
      if (j.kind !== JointKind.SLIDE || j.bx !== 1.0) continue;
      const car = this.byId(j.a); if (car == null) continue;
      const rail = this.byId(j.b); if (rail == null) continue;
      if (this.bodies.indexOf(car) < this.bodies.indexOf(rail)) {
        removeItem(this.bodies, car);
        this.bodies.splice(this.bodies.indexOf(rail) + 1, 0, car);
      }
    }
  }

  // ---------- solenoid ----------
  // A coil (SOLENOID part, locked by default) + a steel plunger sliding inside it.
  // OFF: a return spring holds the plunger at its rest end. ON: the coil drives it to the other end.
  // Pull type: OFF = plunger out, ON = pulled in. Push type: OFF = in, ON = pushed out.

  addSolenoid(x, y, push) {
    const coil = this.add(BodyType.SOLENOID, x, y);
    coil.pushType = push;
    const pl = this.add(BodyType.RECT, x, y);
    pl.w = 30.0; pl.h = 6.0;
    pl.strong = true; pl.noGravity = true;
    const j = this.slide(pl, coil);            // center inside the coil = telescopic slide
    j.sol = 1; j.spring = 1;
    this.updateSolenoid(j);
    const u = push ? j.lo : j.hi;    // start at the OFF position
    const w = coil.toWorld(u, 0.0); pl.x = w.x; pl.y = w.y;
    return coil;
  }

  solenoidOf(b) {
    return this.joints.find((it) => it.kind === JointKind.SLIDE && it.sol > 0 && (it.a === b.id || it.b === b.id)) ?? null;
  }

  // travel: plunger fully in = sticks out 4 mm past the coil's front; out = in + stroke
  updateSolenoid(j) {
    const coil = this.byId(j.b); if (coil == null) return;
    const pl = this.byId(j.a); if (pl == null) return;
    const uIn = coil.w / 2 + 4.0 - pl.w / 2;
    j.lo = uIn; j.hi = uIn + coil.stroke;
    j.ay = 0.0; j.bx = 1.0;
    const onEnd = coil.pushType ? j.hi : j.lo;
    const offEnd = coil.pushType ? j.lo : j.hi;
    j.rest = j.sol === 2 ? onEnd : offEnd;
  }

  setSolenoid(j, on) {
    j.sol = on ? 2 : 1;
    j.spring = 1;
    this.updateSolenoid(j);
  }

  // ---------- torsion springs (on a PIN) ----------
  // twists part a relative to part b (or to the ground). rest = target relative angle (radians)

  relAngle(j) {
    const A = this.byId(j.a); if (A == null) return 0.0;
    const B = j.b >= 0 ? this.byId(j.b) : null;
    return A.a - (B?.a ?? 0.0);
  }

  // mode: 0 remove, 1 turn counter-clockwise, 2 turn clockwise, 3 return to this angle
  setTorsion(j, mode) {
    const t = this.relAngle(j);
    switch (mode) {
      case 0: j.spring = 0; break;
      case 1: j.spring = 1; j.rest = t + PI; break;      // keeps turning ↺ up to half a turn, or until blocked
      case 2: j.spring = 1; j.rest = t - PI; break;      // keeps turning ↻ up to half a turn, or until blocked
      default: j.spring = 1; j.rest = t;
    }
  }

  // ---------- springs (on a SLIDE) ----------
  // mode: 0 remove, 1 push toward + end, 2 pull toward - end, 3 return to where it is now
  setSpring(j, mode) {
    const car = this.byId(j.a); if (car == null) return;
    const g = this.byId(j.b); if (g == null) return;
    switch (mode) {
      case 0: j.spring = 0; break;
      case 1: j.spring = 1; j.rest = j.hi; break;
      case 2: j.spring = 1; j.rest = j.lo; break;
      default: j.spring = 1; j.rest = coerceIn(g.toLocal(car.x, car.y).x, j.lo, j.hi);
    }
  }

  // only one slide/slot between the same two parts, in either direction
  removeGuideJoints(x, y) {
    removeIf(this.joints, (it) =>
      (it.kind === JointKind.SLIDE || it.kind === JointKind.SLOT) &&
      ((it.a === x.id && it.b === y.id) || (it.a === y.id && it.b === x.id)));
  }

  // (private in Kotlin)
  setSlideLimits(j, car, rail) {
    const half = car.halfLen();
    if (j.bx === 1.0) {
      // telescopic: can pull out until only 20% of the shorter part still overlaps
      const keep = 0.2 * Math.min(car.halfLen() * 2, rail.w);
      j.lo = -rail.w / 2 - half + keep;
      j.hi = rail.w / 2 + half - keep;
      return;
    }
    // how far the part reaches along the guide: its length when it lies along it, its width when it crosses it (a nut on a screw)
    const da = car.a - rail.a, along = Math.abs(Math.cos(da)) * half + Math.abs(Math.sin(da)) * car.sideHalf();
    let lo = -rail.w / 2 + along;
    let hi = rail.w / 2 - along;
    if (lo > hi) { lo = 0.0; hi = 0.0; }
    j.lo = lo; j.hi = hi;
  }

  // returns error message or null
  meshGears(g1, g2) {
    if (Math.abs(g1.module - g2.module) > 1e-9) return 'Gears need the same module';
    const r1 = g1.pitchR(); const r2 = g2.pitchR();
    const dist = r1 + r2;
    let dx = g2.x - g1.x; let dy = g2.y - g1.y;
    let d = Math.hypot(dx, dy);
    if (d < 1e-6) { dx = 1.0; dy = 0.0; d = 1.0; }
    const phi = Math.atan2(dy, dx);
    const p1 = 2 * PI / g1.teeth;
    const p2 = 2 * PI / g2.teeth;
    if (!g2.fixed) {
      g2.x = g1.x + dx / d * dist; g2.y = g1.y + dy / d * dist;
      const f1 = frac((phi - g1.a) / p1);
      g2.a = phi + PI - p2 * (0.5 - f1);
    } else if (!g1.fixed) {
      g1.x = g2.x - dx / d * dist; g1.y = g2.y - dy / d * dist;
      const f2 = frac((phi + PI - g2.a) / p2);
      g1.a = phi - p1 * (0.5 - f2);
    }
    const j = new Joint(JointKind.GEAR, g1.id, g2.id);
    const phiNow = Math.atan2(g2.y - g1.y, g2.x - g1.x);
    j.phi = phiNow;
    j.c = r1 * g1.a + r2 * g2.a - (r1 + r2) * phiNow;
    this.joints.push(j);
    return null;
  }

  // gear sits on the toothed (+Y) side of the rack
  meshRack(g, r) {
    if (Math.abs(g.module - r.module) > 1e-9) return 'Gear and rack need the same module';
    const R = g.pitchR();
    const ly = r.h / 2 + R;
    const l = r.toLocal(g.x, g.y);
    if (!g.fixed) {
      const wp = r.toWorld(l.x, ly);
      g.x = wp.x; g.y = wp.y;
    } else if (!r.fixed) {
      const c = Math.cos(r.a); const s = Math.sin(r.a);
      r.x = g.x - (l.x * c - ly * s);
      r.y = g.y - (l.x * s + ly * c);
    }
    const l2 = r.toLocal(g.x, g.y);
    if (!g.fixed) {
      const p = PI * r.module;
      const u0 = -r.w / 2 + p / 2;
      const gph = frac((l2.x - u0) / p);
      const pg = 2 * PI / g.teeth;
      const psi = r.a - PI / 2;
      g.a = psi - pg * (gph + 0.5);
    }
    const j = new Joint(JointKind.RACK, g.id, r.id);
    j.c = l2.x + R * (g.a - r.a);
    this.joints.push(j);
    return null;
  }

  // after a part changes size: rebuild its joints so the math matches the new size
  rebuildJointsOf(b) {
    const mine = this.joints.filter((it) => it.a === b.id || it.b === b.id);
    for (const j of mine) {
      const A = this.byId(j.a); if (A == null) continue;
      const B = j.b >= 0 ? this.byId(j.b) : null;
      switch (j.kind) {
        case JointKind.PIN: case JointKind.WELD: break;
        case JointKind.BELT: if (B != null) j.c = this.beltValue(j, A, B); break;
        case JointKind.SLIDE: if (B != null) { if (j.sol > 0) this.updateSolenoid(j); else this.setSlideLimits(j, A, B); } break;
        case JointKind.SLOT: if (B != null) { j.lo = -B.w / 2; j.hi = B.w / 2; } break;
        case JointKind.GEAR: if (B != null) { removeItem(this.joints, j); this.meshGears(A, B); } break;
        case JointKind.RACK: if (B != null) { removeItem(this.joints, j); this.meshRack(A, B); } break;
      }
    }
  }

  jointWorldPoint(j) {
    const A = this.byId(j.a); if (A == null) return null;
    const B = j.b >= 0 ? this.byId(j.b) : null;
    switch (j.kind) {
      case JointKind.PIN: return A.toWorld(j.ax, j.ay);
      case JointKind.SLIDE: return new P2(A.x, A.y);
      case JointKind.SLOT: case JointKind.WELD: return A.toWorld(j.ax, j.ay);
      case JointKind.BELT: {
        if (B == null) return null;
        const g = this.beltGeom(j, A, B);
        if (g == null) return new P2((A.x + B.x) / 2, (A.y + B.y) / 2);
        return new P2((g.spans[0].x + g.spans[1].x) / 2, (g.spans[0].y + g.spans[1].y) / 2);
      }
      case JointKind.GEAR: {
        if (B == null) return null;
        const t = A.pitchR() / (A.pitchR() + B.pitchR());
        return new P2(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t);
      }
      case JointKind.RACK: {
        if (B == null) return null;
        const l = B.toLocal(A.x, A.y);
        return B.toWorld(l.x, B.h / 2);
      }
    }
    return null;
  }

  // ---------- demo ----------

  buildDemo() {
    this.clear();
    const rail = this.add(BodyType.RAIL, 0.0, 0.0);
    const rack = this.add(BodyType.RACK, 0.0, 0.0);
    this.slide(rack, rail);

    const g1 = this.add(BodyType.GEAR, 0.0, 30.0);
    this.meshRack(g1, rack);
    this.pin(new P2(g1.x, g1.y), g1, null);

    const g2 = this.add(BodyType.GEAR, g1.x, g1.y + 40.0);
    g2.teeth = 30;
    this.meshGears(g1, g2);
    this.pin(new P2(g2.x, g2.y), g2, null);

    const arm = this.add(BodyType.RECT, 0.0, 0.0);
    arm.w = 80.0; arm.h = 12.0;
    const crank = new P2(g2.x + 20.0, g2.y);
    arm.x = crank.x + (arm.w / 2 - arm.h / 2); arm.y = crank.y;
    this.pin(crank, arm, g2);

    this.setTracer(arm, arm.toWorld(arm.w / 2 - arm.h / 2, 0.0));
  }

  // ---------- save / load ----------

  toJson() {
    const o = {};
    o.nextId = this.nextId;
    o.bodies = this.bodies.map((b) => ({
      id: b.id, type: b.type.name,
      x: num(b.x), y: num(b.y), a: num(b.a),
      w: num(b.w), h: num(b.h),
      teeth: b.teeth, module: num(b.module),
      fixed: b.fixed,
      noGrav: b.noGravity,
      strong: b.strong,
      ...((b.plane || 1) !== 1 ? { plane: b.plane } : {}),
      ...(b.pitch > 0 ? { pitch: num(b.pitch) } : {}),
      stroke: num(b.stroke), push: b.pushType,
      ...(b.type === BodyType.TRI ? { skew: num(b.skew) } : {}),
      wall: num(b.wall),
      ...(b.plain ? { plain: true } : {}),
      ...(b.cut ? { cut: b.cut } : {}),
      ...(b.via ? { via: b.via } : {}),
      ...(b.fillet ? { fillet: b.fillet } : {}),
      ...(b.round ? { round: b.round } : {}),
      ...(b.corners && b.corners.length ? { corners: b.corners.map((c) => ({ x: num(c.x), y: num(c.y), r: num(c.r) })) } : {}),
      ...(b.color ? { color: b.color } : {}),
      ...(b.label ? { label: b.label } : {}),
      ...(b.marks?.length ? { marks: b.marks.map((m) => ({ id: m.id, side: m.side, d: num(m.d) })) } : {}),
    }));
    o.joints = this.joints.map((j) => ({
      kind: j.kind.name, a: j.a, b: j.b,
      ax: num(j.ax), ay: num(j.ay), bx: num(j.bx), by: num(j.by),
      c: num(j.c), lo: num(j.lo), hi: num(j.hi), phi: num(j.phi),
      spring: j.spring, rest: num(j.rest), sol: j.sol,
      ...(j.dia > 0 ? { dia: num(j.dia) } : {}),
    }));
    o.measures = this.measures.map((m) => ({
      kind: m.kind, num: m.num, refA: m.refA, refB: m.refB,
      pts: m.pts.map((p) => (p.guide != null ? [p.body, num(p.lx), num(p.ly), p.guide] : [p.body, num(p.lx), num(p.ly)])),
    }));
    o.nextMeasure = this.nextMeasure;
    if (this.guides.length) { o.guides = this.guides.map(g => ({ id: g.id, v: g.v ? 1 : 0, at: num(g.at), ...(g.ref != null ? { ref: g.ref, off: num(g.off) } : {}) })); o.nextGuide = this.nextGuide; }
    o.traceBody = this.traceBody; o.traceLx = num(this.traceLx); o.traceLy = num(this.traceLy);
    return JSON.stringify(o);
  }

  loadJson(s) {
    try {
      const o = JSON.parse(s);
      if (o === null || typeof o !== 'object' || Array.isArray(o)) throw new Error('JSONException: not a JSONObject');
      const nb = [];
      const ba = getArray(o, 'bodies');
      for (let i = 0; i < ba.length; i++) {
        const bo = getObject(ba, i);
        const b = new Body(getInt(bo, 'id'), BodyType.valueOf(getString(bo, 'type')));
        b.x = getDouble(bo, 'x'); b.y = getDouble(bo, 'y'); b.a = getDouble(bo, 'a');
        b.w = getDouble(bo, 'w'); b.h = getDouble(bo, 'h');
        b.teeth = getInt(bo, 'teeth'); b.module = getDouble(bo, 'module');
        b.fixed = getBoolean(bo, 'fixed');
        b.noGravity = optBoolean(bo, 'noGrav', false);
        b.strong = optBoolean(bo, 'strong', false);
        b.plane = Math.max(1, optInt(bo, 'plane', 1));
        b.pitch = Math.max(0, optDouble(bo, 'pitch', 0));
        b.stroke = optDouble(bo, 'stroke', 10.0);
        b.pushType = optBoolean(bo, 'push', false);
        b.wall = optDouble(bo, 'wall', 2.0);
        b.skew = optDouble(bo, 'skew', 0.5);
        if (Array.isArray(bo.marks)) b.marks = bo.marks.filter((m) => m && (m.side === 'L' || m.side === 'R') && Number.isFinite(+m.d)).map((m) => ({ id: +m.id || 1, side: m.side, d: +m.d }));
        b.plain = optBoolean(bo, 'plain', false);
        b.cut = [0, 1, 2, 3].includes(bo.cut) ? bo.cut : 0;
        b.via = Number.isInteger(bo.via) ? bo.via : 0;
        b.fillet = typeof bo.fillet === 'number' && bo.fillet > 0 ? bo.fillet : 0;
        b.round = typeof bo.round === 'number' && bo.round > 0 ? bo.round : 0;
        b.corners = Array.isArray(bo.corners) ? bo.corners.filter((c) => c && isFinite(c.x) && isFinite(c.y) && c.r > 0).map((c) => ({ x: +c.x, y: +c.y, r: +c.r })) : null;
        b.color = typeof bo.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(bo.color) ? bo.color : null;
        b.label = typeof bo.label === 'string' ? bo.label.slice(0, 40) : '';
        nb.push(b);
      }
      const nj = [];
      const ja = getArray(o, 'joints');
      for (let i = 0; i < ja.length; i++) {
        const jo = getObject(ja, i);
        const j = new Joint(JointKind.valueOf(getString(jo, 'kind')), getInt(jo, 'a'), getInt(jo, 'b'));
        j.ax = getDouble(jo, 'ax'); j.ay = getDouble(jo, 'ay');
        j.bx = getDouble(jo, 'bx'); j.by = getDouble(jo, 'by');
        j.c = getDouble(jo, 'c'); j.lo = getDouble(jo, 'lo'); j.hi = getDouble(jo, 'hi');
        j.phi = getDouble(jo, 'phi');
        j.spring = optInt(jo, 'spring', 0);
        j.rest = optDouble(jo, 'rest', 0.0);
        j.sol = optInt(jo, 'sol', 0);
        { const d = optDouble(jo, 'dia', 0); if (d > 0) j.dia = d; }
        nj.push(j);
      }
      for (const b of nb) {
        if (!Number.isFinite(b.x) || Math.abs(b.x) > 1.0e6) b.x = 0.0;
        if (!Number.isFinite(b.y) || Math.abs(b.y) > 1.0e6) b.y = 0.0;
        if (!Number.isFinite(b.a)) b.a = 0.0;
      }
      this.bodies.length = 0; this.bodies.push(...nb);
      this.joints.length = 0; this.joints.push(...nj);
      this.measures.length = 0;
      const ma = optArray(o, 'measures');
      if (ma != null) for (let i = 0; i < ma.length; i++) {
        const mo = getObject(ma, i);
        const pa = getArray(mo, 'pts');
        const pts = [];
        for (let k = 0; k < pa.length; k++) {
          const q = getArray(pa, k);
          const an = new Anchor(getInt(q, 0), getDouble(q, 1), getDouble(q, 2)); if (q.length > 3 && Number.isFinite(+q[3])) an.guide = +q[3];
          pts.push(an);
        }
        this.measures.push(new Measure(getInt(mo, 'kind'), getInt(mo, 'num'), pts, optInt(mo, 'refA', -1), optInt(mo, 'refB', -1)));
      }
      const maxNum = this.measures.length ? Math.max(...this.measures.map((it) => it.num)) : 0;
      this.nextMeasure = optInt(o, 'nextMeasure', maxNum + 1);
      this.guides.length = 0;
      for (const g of (Array.isArray(o.guides) ? o.guides : [])) {
        if (Array.isArray(g) && Number.isFinite(+g[1])) this.guides.push({ id: this.guides.length + 1, v: !!g[0], at: +g[1], ref: null, off: 0 });   // older saves
        else if (g && Number.isFinite(+g.at)) this.guides.push({ id: +g.id || this.guides.length + 1, v: !!g.v, at: +g.at, ref: g.ref != null ? +g.ref : null, off: +g.off || 0 });
      }
      this.nextGuide = Math.max(optInt(o, 'nextGuide', 1), ...this.guides.map(g => g.id + 1), 1);
      this.updateGuides();
      this.nextId = getInt(o, 'nextId');
      this.fixInnerOrder();
      this.trace.length = 0;
      this.traceBody = optInt(o, 'traceBody', -1);
      this.traceLx = optDouble(o, 'traceLx', 0.0); this.traceLy = optDouble(o, 'traceLy', 0.0);
      this.recordTrace();
      return true;
    } catch (e) {
      return false;
    }
  }
}

// nested Kotlin class Scene.BeltGeom
Scene.BeltGeom = BeltGeom;
