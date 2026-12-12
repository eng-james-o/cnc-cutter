import { clearLead, distance, lerp, rotate, segmentHitsBox, signedArea, simpleRing, sweepMayHitBox } from "./geometry.js";

const finite = Number.isFinite;
const guideAxes = 4;
const epsilon = 1e-6;
const coordinatePrecision = 5;
const rounded = value => +value.toFixed(coordinatePrecision);

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

export function validate(part, machine, options) {
  requireValue(part?.schema === 1 && Array.isArray(part.stations) &&
    part.stations.length >= 2 && part.stations.length <= 32, "Provide 2–32 ordered section stations (schema 1).");
  const count = part.stations[0]?.points?.length;
  requireValue(count >= 3 && count <= 256, "Each section needs 3–256 contour points.");
  let winding;
  for (const [i, station] of part.stations.entries()) {
    requireValue(finite(station?.z) && (!i || station.z > part.stations[i - 1].z),
      "Station z values must increase strictly in millimetres.");
    requireValue(Array.isArray(station.points) && station.points.length === count &&
      station.points.every(p => Array.isArray(p) && p.length === 2 && p.every(finite)),
      `Station ${i + 1} needs ${count} corresponding [x, y] points.`);
    const orientation = Math.sign(signedArea(station.points));
    requireValue(simpleRing(station.points) && (!i || orientation === winding),
      `Station ${i + 1} is self-intersecting, degenerate, or has inconsistent winding.`);
    winding = orientation;
  }

  requireValue(machine?.schema === 1 && [machine.guideSpan, machine.maxStockSpan, machine.clearance,
    machine.maxWireLength].every(value => finite(value) && value > 0) &&
    machine.maxStockSpan <= machine.guideSpan - 2 * machine.clearance &&
    machine.maxWireLength >= machine.guideSpan, "Check guide span, stock span, clearance and maximum wire length.");
  requireValue(machine.axes && typeof machine.axes === "object" && !Array.isArray(machine.axes),
    "Define the controller axis map.");
  const letters = Object.keys(machine.axes);
  requireValue(letters.length >= 3 && letters.length <= 5 && letters.every(letter => /^[XYZABCUVW]$/.test(letter)),
    "Configure 3–5 distinct controller axis letters.");
  requireValue(letters.every(letter => {
    const axis = machine.axes[letter];
    return axis && [axis.min, axis.max, axis.rate].every(finite) && axis.min < axis.max && axis.rate > 0;
  }), "Every axis needs increasing limits and a positive maximum rate.");
  const validBinding = binding => binding && letters.includes(binding.axis) &&
    Math.abs(binding.scale) === 1 && finite(binding.offset);
  requireValue(Array.isArray(machine.guides) && machine.guides.length === guideAxes &&
    machine.guides.every(validBinding), "Map left X/Y and right X/Y in order, with each scale set to +1 or −1.");
  const guideLetters = new Set(machine.guides.map(guide => guide.axis));
  requireValue(guideLetters.size + Number(Boolean(machine.rotary)) === letters.length,
    "Every controller axis needs a guide or rotary mapping.");
  if (machine.rotary) {
    const r = machine.rotary;
    requireValue(validBinding(r) && !guideLetters.has(r.axis) && ["x", "y", "z"].includes(r.direction) &&
      Array.isArray(r.pivot) && r.pivot.length === 2 && r.pivot.every(finite),
      "Rotary needs a dedicated axis, an x/y/z direction, and an [x, y] pivot.");
  }
  const keepOut = machine.keepOut ?? [];
  requireValue(Array.isArray(keepOut) && keepOut.length <= 16 && keepOut.every(box =>
    box && [box.min, box.max].every(corner => Array.isArray(corner) && corner.length === 3 && corner.every(finite)) &&
    box.min.every((value, i) => value < box.max[i])),
  "Keep-out zones need ordered [x, y, z] min and max corners (up to 16 boxes).");
  requireValue([options.feed, options.tolerance, options.stockMargin].every(value => finite(value) && value > 0) &&
    [options.offsetX, options.offsetY, options.index, options.swing, options.dwell].every(finite) &&
    options.dwell >= 0 && Math.abs(options.swing) <= 180 && Math.abs(options.index) <= 3600 &&
    (!options.heat || (Number.isInteger(options.power) && options.power > 0 && options.power <= 1000)),
    "Check cutting settings. Use positive feed, tolerance and margin, a 0–180° swing and heater power 1–1000.");
  requireValue(machine.rotary || !(options.index || options.swing), "This machine profile has no rotary axis.");
}

function sectionBetween(a, b, z) {
  return { z, points: a.points.map((point, i) => lerp(point, b.points[i], (z - a.z) / (b.z - a.z))) };
}

function stockBox(sections, margin, stockStart, stockEnd) {
  const low = [Infinity, Infinity, stockStart];
  const high = [-Infinity, -Infinity, stockEnd];
  for (const { points } of sections) {
    for (const p of points) {
      for (let i = 0; i < 2; i++) {
        low[i] = Math.min(low[i], p[i] - margin);
        high[i] = Math.max(high[i], p[i] + margin);
      }
    }
  }
  const corners = [low[0], high[0]].flatMap(x =>
    [low[1], high[1]].flatMap(y => [low[2], high[2]].map(z => [x, y, z])));
  return { low, high, corners };
}

const result = (code, message, detail = {}) => ({ code, message, ...detail });

function wireAtZ(left, right, z) {
  const span = right[2] - left[2];
  if (Math.abs(span) < epsilon) return null;
  const t = (z - left[2]) / span;
  return t >= -epsilon && t <= 1 + epsilon ? lerp(left, right, t) : null;
}

function inspectWire(axes, setup, desired, checks) {
  const { machine, pivot, box, options } = setup;
  const values = machine.guides.map(({ axis, offset, scale }) => (axes[axis] - offset) / scale);
  const left = [values[0], values[1], 0];
  const right = [values[2], values[3], machine.guideSpan];
  for (const [i, zone] of (machine.keepOut ?? []).entries()) {
    if (segmentHitsBox(left, right, zone)) {
      checks.set("keep-out", result("keep-out", `The wire enters keep-out zone ${zone.name || i + 1}.`));
    }
  }
  const r = machine.rotary;
  const angle = r ? (axes[r.axis] - r.offset) / r.scale : 0;
  const transform = point => r ? rotate(point, pivot, r.direction, angle) : point;
  for (const [axis, value] of Object.entries(axes)) {
    const { min, max } = machine.axes[axis];
    if (value < min - epsilon || value > max + epsilon) {
      checks.set("travel", result("travel", `Axis ${axis} exceeds travel at ${value.toFixed(2)} (limits ${min} to ${max}).`));
    }
  }
  if (distance(left, right) > machine.maxWireLength + epsilon) {
    checks.set("wire-length", result("wire-length", "The wire exceeds the configured take-up length."));
  }
  if (angle && box.corners.some(point => {
    const z = transform(point)[2];
    return z < machine.clearance - epsilon || z > machine.guideSpan - machine.clearance + epsilon;
  })) {
    checks.set("stock-clearance", result("stock-clearance", "Rotated stock crosses the guide-plane clearance."));
  }
  const [localLeft, localRight] = [left, right].map(point =>
    r ? rotate(point, pivot, r.direction, -angle) : point);
  const contacts = desired.map(sectionPoint => wireAtZ(localLeft, localRight, sectionPoint[2]));
  for (const [i, sectionPoint] of desired.entries()) {
    const actual = contacts[i];
    if (!actual) {
      checks.set("coverage", result("coverage", "The active wire cannot reach every stock station."));
      continue;
    }
    const error = distance(sectionPoint, actual);
    if (error > options.tolerance + epsilon && error > (checks.get("shape-error")?.error ?? 0)) {
      checks.set("shape-error", result("shape-error",
        `Wire misses the contour by ${error.toFixed(2)} mm (tolerance ${options.tolerance} mm).`,
        { error, z: sectionPoint[2] - setup.shift }));
    }
  }
  return { axes, left, right, angle, contacts };
}

function solve(desired, angle, setup, checks) {
  const { machine, pivot } = setup;
  const r = machine.rotary;
  const [root, tip] = [desired[0], desired.at(-1)].map(point =>
    r ? rotate(point, pivot, r.direction, angle) : point);
  const span = tip[2] - root[2];
  if (Math.abs(span) < Math.max(epsilon, Math.abs(desired.at(-1)[2] - desired[0][2]) * 1e-5)) {
    checks.set("singularity", result("singularity", "The wire is parallel to the guide planes at this rotary angle."));
    return null;
  }

  const positions = [0, machine.guideSpan].flatMap(z => lerp(root, tip, (z - root[2]) / span).slice(0, 2));
  const axes = {};
  const counts = {};
  machine.guides.forEach(({ axis, scale, offset }, i) => {
    axes[axis] = (axes[axis] ?? 0) + positions[i] * scale + offset;
    counts[axis] = (counts[axis] ?? 0) + 1;
  });
  Object.keys(axes).forEach(axis => { axes[axis] = rounded(axes[axis] / counts[axis]); });
  if (r) axes[r.axis] = rounded(angle * r.scale + r.offset);
  return inspectWire(axes, setup, desired, checks);
}

function partSetup(sections, machine, options) {
  const start = sections[0].z;
  const end = sections.at(-1).z;
  const shift = (machine.guideSpan - start - end) / 2;
  const rings = sections.map(section => ({
    z: section.z + shift,
    points: section.points.map(([x, y]) => [x + options.offsetX, y + options.offsetY, section.z + shift])
  }));
  const box = stockBox(rings, options.stockMargin, start + shift, end + shift);
  const pivot = [...(machine.rotary?.pivot ?? [0, 0]), machine.guideSpan / 2];
  return { machine, options, start, end, shift, rings, box, pivot };
}

function leadCandidates({ rings, box }) {
  const ringSamples = rings.flatMap((ring, i) => i ?
    [rings[i - 1].points.map((p, j) => lerp(p, ring.points[j], 0.5)), ring.points] : [ring.points]);
  const entry = rings.map(ring => ring.points[0]);
  const candidates = [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4,
    3 * Math.PI / 4, -3 * Math.PI / 4];
  return candidates.flatMap(angle => {
    const direction = [Math.cos(angle), Math.sin(angle)];
    const distances = direction.map((value, i) => {
      if (Math.abs(value) < epsilon) return Infinity;
      const edge = value > 0 ? box.high[i] : box.low[i];
      return Math.max(...entry.map(point => (edge - point[i]) / value));
    });
    const length = Math.min(...distances) + 2;
    const outside = point => point.map((value, i) => i < 2 ? value + direction[i] * length : value);
    return ringSamples.every(ring => clearLead(outside(ring[0]), ring)) ? [entry.map(outside)] : [];
  });
}

function interpolationChecks(a, b, desired, setup, checks) {
  for (const [i, zone] of (setup.machine.keepOut ?? []).entries()) {
    if (sweepMayHitBox(a, b, zone)) {
      checks.set("keep-out", result("keep-out", `The wire may cross keep-out zone ${zone.name || i + 1} between moves.`));
    }
  }
  const r = setup.machine.rotary;
  if (r && r.direction !== "z" && a.angle !== b.angle) {
    const lower = Math.min(a.angle, b.angle);
    const upper = Math.max(a.angle, b.angle);
    for (const corner of setup.box.corners) {
      const z = corner[2] - setup.pivot[2];
      const perpendicular = r.direction === "x" ? corner[1] - setup.pivot[1] : setup.pivot[0] - corner[0];
      const maximumAngle = Math.atan2(perpendicular, z) * 180 / Math.PI;
      const firstExtremum = Math.ceil((lower - maximumAngle) / 180);
      const lastExtremum = Math.floor((upper - maximumAngle) / 180);
      for (let k = firstExtremum; k <= lastExtremum; k++) {
        const height = setup.pivot[2] + Math.hypot(z, perpendicular) * (k % 2 ? -1 : 1);
        if (height < setup.machine.clearance || height > setup.machine.guideSpan - setup.machine.clearance) {
          checks.set("stock-clearance", result("stock-clearance", "Rotated stock crosses the guide-plane clearance."));
        }
      }
    }
  }
  for (const t of [0.25, 0.5, 0.75]) {
    const axes = Object.fromEntries(Object.entries(a.axes).map(([letter, value]) =>
      [letter, value + (b.axes[letter] - value) * t]));
    inspectWire(axes, setup, desired(t), checks);
  }
}

function duration(a, b, setup) {
  const { machine, options, pivot, box } = setup;
  const linear = Math.max(distance(a.left, b.left), distance(a.right, b.right));
  // Angular motion is bounded at every point of the blank by its furthest corner.
  const radius = machine.rotary ? Math.max(...box.corners.map(p => distance(p, pivot))) : 0;
  const angular = Math.abs(b.angle - a.angle) * Math.PI / 180 * radius;
  return Math.max((linear + angular) / options.feed,
    ...Object.entries(b.axes).map(([key, value]) => Math.abs(value - a.axes[key]) / machine.axes[key].rate));
}

function leadClearsCut(lead, contour) {
  if (contour.length < 4) return false;
  for (let station = 0; station < lead.contacts.length; station++) {
    const next = station + 1;
    const fractions = next < lead.contacts.length ? [0, 0.5] : [0];
    for (const t of fractions) {
      const section = move => {
        const point = move.contacts[station];
        const following = move.contacts[next];
        return !t || !point || !following ? point : lerp(point, following, t);
      };
      const approach = section(lead);
      const ring = contour.slice(0, -1).map(section);
      if (!approach || ring.some(point => !point) || !clearLead(approach, ring)) return false;
    }
  }
  return true;
}

function evaluate(sections, machine, options) {
  const setup = partSetup(sections, machine, options);
  const { rings, start, end } = setup;
  const checks = new Map();
  const moves = [];
  const finish = () => ({ start, end, moves, rings, issues: [...checks.values()], feasible: checks.size === 0 });
  if (end - start > machine.maxStockSpan + epsilon) {
    checks.set("span", result("span", `Stock span ${(end - start).toFixed(1)} mm exceeds ${machine.maxStockSpan} mm.`));
    // A failed stock placement still has useful model geometry in the preview.
    return finish();
  }

  for (let i = 1; i < rings.length; i++) {
    if ([0.25, 0.5, 0.75].some(t => !simpleRing(rings[i - 1].points.map((p, j) =>
      lerp(p, rings[i].points[j], t).slice(0, 2))))) {
      checks.set("loft-fold", result("loft-fold", "Contour correspondence folds or collapses between stations."));
    }
  }
  const count = rings[0].points.length;
  const samplesPerEdge = Math.max(1, Math.ceil(Math.abs(options.swing) * 2 * Math.PI / (count * 2)));
  const angleAt = phase => options.index + options.swing * Math.sin(2 * Math.PI * phase);
  const contour = [];
  let lastDesired;
  for (let i = 0; i <= count * samplesPerEdge; i++) {
    const index = i / samplesPerEdge;
    const edge = Math.floor(index) % count;
    const desired = rings.map(ring => lerp(ring.points[edge], ring.points[(edge + 1) % count], index % 1));
    const state = solve(desired, angleAt(index / count), setup, checks);
    if (state && contour.length && lastDesired) {
      interpolationChecks(contour.at(-1), state, t => lastDesired.map((p, j) => lerp(p, desired[j], t)), setup, checks);
    }
    lastDesired = state ? desired : null;
    if (state) contour.push({ ...state, phase: "Contour" });
  }
  const entry = rings.map(ring => ring.points[0]);
  for (const outside of leadCandidates(setup)) {
    if (!contour.length) break;
    const leadChecks = new Map();
    const lead = solve(outside, options.index, setup, leadChecks);
    if (!lead) continue;
    interpolationChecks(lead, contour[0], t => outside.map((p, j) => lerp(p, entry[j], t)), setup, leadChecks);
    const inverse = point => machine.rotary ?
      rotate(point, setup.pivot, machine.rotary.direction, -lead.angle) : point;
    const [left, right] = [inverse(lead.left), inverse(lead.right)];
    const stock = setup.box;
    const leadEnds = [stock.low[2], stock.high[2]].map(z => wireAtZ(left, right, z));
    if (leadEnds.some(point => !point)) continue;
    const outsideFace = [0, 1].some(axis => leadEnds.every(p => p[axis] < stock.low[axis] - epsilon) ||
      leadEnds.every(p => p[axis] > stock.high[axis] + epsilon));
    if (leadChecks.size || !outsideFace || !leadEnds.every(point => point.every(finite)) ||
        !leadClearsCut(lead, contour)) continue;
    moves.push({ ...lead, phase: "Entry" }, ...contour, { ...lead, phase: "Exit" });
    break;
  }
  if (!moves.length) {
    checks.set("entry", result("entry", "No exterior lead-in clears the modeled stock and travel limits at the first contour point."));
    moves.push(...contour);
  }
  moves.forEach((move, i) => { move.minutes = i ? duration(moves[i - 1], move, setup) : 0; });
  if (moves.some(move => !finite(move.minutes) || move.minutes > 1e6)) {
    checks.set("feed", result("feed", "The planned move cannot be represented by this G93 postprocessor."));
  }
  return finish();
}

function splitCandidates(sections, machine) {
  const candidates = [sections[0]];
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1];
    const b = sections[i];
    const count = Math.max(2, Math.ceil((b.z - a.z) / machine.maxStockSpan));
    if (candidates.length + count > 80) return null;
    for (let j = 1; j < count; j++) candidates.push(sectionBetween(a, b, a.z + (b.z - a.z) * j / count));
    candidates.push(b);
  }
  return candidates;
}

export function plan(part, machine, options) {
  validate(part, machine, options);
  const sections = part.stations;
  const full = evaluate(sections, machine, options);
  if (full.feasible) return { full, pieces: [] };
  const candidates = splitCandidates(sections, machine);
  if (!candidates) return { full, pieces: [], splitLimit: true };
  const solutions = Array(candidates.length).fill(null);
  solutions[0] = [];
  for (let end = 1; end < candidates.length; end++) {
    const starts = Array.from({ length: end }, (_, start) => start)
      .filter(start => solutions[start] && candidates[end].z - candidates[start].z <= machine.maxStockSpan + epsilon)
      .sort((a, b) => solutions[a].length - solutions[b].length);
    for (const start of starts) {
      if (end === candidates.length - 1 && start === 0) continue;
      const stations = [candidates[start], ...sections.filter(section =>
        section.z > candidates[start].z && section.z < candidates[end].z), candidates[end]];
      const piece = evaluate(stations, machine, options);
      if (piece.feasible) {
        solutions[end] = [...solutions[start], piece];
        break;
      }
    }
  }
  return { full, pieces: solutions.at(-1) ?? [] };
}

export const defaultOptions = {
  feed: 180, tolerance: 0.75, stockMargin: 8, offsetX: 0, offsetY: 0,
  index: 0, swing: 0, heat: false, power: 100, dwell: 0
};

export function gcode(piece, options) {
  if (!piece?.feasible || piece.moves.length < 3) throw new Error("The selected cut failed feasibility checks.");
  const formatAxes = axes => Object.entries(axes).map(([axis, value]) => `${axis}${value.toFixed(coordinatePrecision)}`).join(" ");
  const lines = [
    "(Hotwire CAM - G93 inverse time, absolute G54)", "M5", "G21 G90 G54 G93",
    `(PREPOSITION with heat off at ${formatAxes(piece.moves[0].axes)} before running)`,
    `(Stock station range ${piece.start.toFixed(3)} to ${piece.end.toFixed(3)} mm)`
  ];
  if (options.heat) {
    lines.push(`M3 S${options.power}`);
    if (options.dwell > 0) lines.push(`G4 P${options.dwell.toFixed(3)}`);
  }
  for (const move of piece.moves.slice(1)) {
    if (move.minutes > 0) {
      lines.push(`G1 ${formatAxes(move.axes)} F${(Math.floor(1e6 / move.minutes) / 1e6).toFixed(6)}`);
    }
  }
  return [...lines, "M5", "G94", "M2", ""].join("\n");
}
