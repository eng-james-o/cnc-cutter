import test from "node:test";
import assert from "node:assert/strict";
import { machinePreset, samplePart } from "./presets.js";
import { defaultOptions, gcode, plan } from "./planner.js";
import { sweepMayHitBox } from "./geometry.js";

const options = overrides => ({ ...defaultOptions, ...overrides });
const machine = () => machinePreset("4");

test("runs the ruled wing through all three machine configurations", () => {
  for (const mode of ["3", "4", "5"]) {
    const profile = machinePreset(mode);
    const { full } = plan(samplePart(), profile, options());
    assert.equal(full.feasible, true, JSON.stringify(full.issues));
    assert.equal(full.moves[0].phase, "Entry");
    assert.equal(full.moves.at(-1).phase, "Exit");
    assert.deepEqual(full.moves[0].axes, full.moves.at(-1).axes);
    assert.equal(Object.keys(full.moves[0].axes).length, +mode);
    assert.ok(full.moves.every(move => move.contacts.every(Boolean)));
  }
});

test("finds independent ruled sections of a non-ruled fuselage", () => {
  const { full, pieces } = plan(samplePart("body"), machine(), options());
  assert.ok(full.issues.some(issue => issue.code === "shape-error"));
  assert.throws(() => gcode(full, options()), /failed feasibility/);
  assert.deepEqual(pieces.map(piece => [piece.start, piece.end]), [[0, 500], [500, 1050], [1050, 1600]]);
  for (const piece of pieces) assert.match(gcode(piece, options()), /G1 X/);
});

test("can introduce a stock-span split between source stations", () => {
  const part = samplePart();
  part.stations = [part.stations[0], { ...part.stations[0], z: 1800 }];
  const { full, pieces } = plan(part, machine(), options());
  assert.deepEqual(full.issues.map(issue => issue.code), ["span"]);
  assert.deepEqual(pieces.map(piece => [piece.start, piece.end]), [[0, 900], [900, 1800]]);
});

test("rejects an unavailable degree of freedom and out-of-travel guides", () => {
  const threeAxis = plan(samplePart("body"), machinePreset("3"), options());
  assert.ok(threeAxis.full.issues.some(issue => issue.code === "shape-error"));
  assert.deepEqual(threeAxis.pieces, []);
  const shifted = plan(samplePart(), machine(), options({ offsetX: 350 }));
  assert.ok(shifted.full.issues.some(issue => issue.code === "travel"));
});

test("supports controller letters, coordinate inversion, and a shared channel", () => {
  const profile = machinePreset("3");
  profile.axes.U = profile.axes.Z;
  delete profile.axes.Z;
  profile.guides[2] = { axis: "U", scale: -1, offset: 400 };
  const { full } = plan(samplePart(), profile, options());
  assert.equal(full.feasible, true);
  assert.equal(full.moves[1].axes.U, +(400 - full.moves[1].right[0]).toFixed(5));
  assert.equal(full.moves[1].left[1], full.moves[1].right[1]);
});

test("applies indexed geometry, synchronized rotation, and the singularity check", () => {
  const profile = machinePreset("5");
  const indexed = plan(samplePart(), profile, options({ index: 2 })).full;
  assert.equal(indexed.feasible, true);
  assert.ok(indexed.moves.every(move => move.axes.B === 2));
  const moving = plan(samplePart(), profile, options({ swing: 3 })).full;
  assert.equal(moving.feasible, true);
  assert.ok(moving.moves.some(move => move.axes.B === 3));
  const part = samplePart();
  part.stations = [part.stations[0], { ...part.stations[0], z: 1260 }];
  const unreachable = plan(part, profile, options({ index: 90 }));
  assert.ok(unreachable.full.issues.some(issue => issue.code === "singularity"));
});

test("blocks keep-out collisions, including a wire crossing between endpoints", () => {
  const box = { min: [4, 4, 4], max: [6, 6, 6] };
  assert.equal(sweepMayHitBox({ left: [0, 5, 0], right: [0, 5, 10] },
    { left: [10, 5, 0], right: [10, 5, 10] }, box), true);
  const profile = { ...machine(), keepOut: [{ min: [-1, -1, 950], max: [402, 402, 1050] }] };
  const { full, pieces } = plan(samplePart(), profile, options());
  assert.ok(full.issues.some(issue => issue.code === "keep-out"));
  assert.deepEqual(pieces, []);
});

test("blocks excess wire length and invalid section geometry", () => {
  const profile = { ...machine(), maxWireLength: 2000 };
  assert.ok(plan(samplePart(), profile, options()).full.issues.some(issue => issue.code === "wire-length"));
  const part = samplePart();
  part.stations[0].points.reverse();
  assert.throws(() => plan(part, machine(), options()), /inconsistent winding/);
});

test("posts absolute inverse-time blocks, with explicit optional heating", () => {
  const profile = machinePreset("5");
  const { full } = plan(samplePart(), profile, options({ swing: 3 }));
  const cold = gcode(full, options());
  assert.doesNotMatch(cold, /(^|\n)M3/);
  assert.match(cold, /M5\nG21 G90 G54 G93\n\(PREPOSITION/);
  assert.match(cold, /M5\nG94\nM2\n$/);
  const lines = cold.split("\n").filter(line => line.startsWith("G1 "));
  assert.equal(lines.length, full.moves.length - 1);
  lines.forEach((line, i) => {
    const feed = +line.split(" F")[1];
    assert.ok(feed > 0);
    for (const [axis, { rate }] of Object.entries(profile.axes)) {
      const delta = Math.abs(full.moves[i + 1].axes[axis] - full.moves[i].axes[axis]);
      assert.ok(delta * feed <= rate + 1e-6);
    }
  });
  const hot = gcode(full, options({ heat: true, power: 125, dwell: 2 }));
  assert.match(hot, /M3 S125\nG4 P2\.000\nG1/);
});
