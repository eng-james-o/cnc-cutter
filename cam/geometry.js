export const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function rotate(point, pivot, axis, angle) {
  if (!angle) return point;
  const normal = { x: 0, y: 1, z: 2 }[axis];
  const u = (normal + 1) % 3;
  const v = (normal + 2) % 3;
  const result = [...point];
  const radians = angle * Math.PI / 180;
  const du = point[u] - pivot[u];
  const dv = point[v] - pivot[v];
  result[u] = pivot[u] + du * Math.cos(radians) - dv * Math.sin(radians);
  result[v] = pivot[v] + du * Math.sin(radians) + dv * Math.cos(radians);
  return result;
}

const cross = (a, b, c) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function intersects(a, b, c, d) {
  const tolerance = 1e-8;
  if ([0, 1].some(i => Math.max(a[i], b[i]) + tolerance < Math.min(c[i], d[i]) ||
      Math.max(c[i], d[i]) + tolerance < Math.min(a[i], b[i]))) return false;
  const side = (p, q, r) => {
    const value = cross(p, q, r);
    return Math.abs(value) < tolerance ? 0 : Math.sign(value);
  };
  return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
}

export function signedArea(ring) {
  return ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return sum + p[0] * q[1] - p[1] * q[0];
  }, 0) / 2;
}

export function simpleRing(ring) {
  if (Math.abs(signedArea(ring)) < 1e-7) return false;
  return ring.every((point, i) => {
    const next = (i + 1) % ring.length;
    if (distance(point, ring[next]) < 1e-7) return false;
    for (let j = i + 2; j < ring.length; j++) {
      const end = (j + 1) % ring.length;
      if (end === i) continue;
      if (intersects(point, ring[next], ring[j], ring[end])) return false;
    }
    return true;
  });
}

const inside = (point, ring) => {
  let contained = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, y] = ring[i];
    const [previousX, previousY] = ring[j];
    if ((y > point[1]) !== (previousY > point[1]) &&
        point[0] < (previousX - x) * (point[1] - y) / (previousY - y) + x) {
      contained = !contained;
    }
  }
  return contained;
};

export function clearLead(from, ring) {
  const entry = ring[0];
  if (inside(from, ring) || inside(lerp(from, entry, 0.999), ring)) return false;
  for (let i = 1; i < ring.length - 1; i++) {
    if (intersects(from, entry, ring[i], ring[i + 1])) return false;
  }
  return [ring[1], ring.at(-1)].every(neighbor =>
    Math.abs(cross(from, entry, neighbor)) > 1e-8 || !intersects(from, entry, neighbor, neighbor));
}

export function segmentHitsBox(a, b, box) {
  let first = 0;
  let last = 1;
  for (let i = 0; i < 3; i++) {
    const delta = b[i] - a[i];
    if (delta === 0) {
      if (a[i] < box.min[i] || a[i] > box.max[i]) return false;
      continue;
    }
    const entry = (box.min[i] - a[i]) / delta;
    const exit = (box.max[i] - a[i]) / delta;
    first = Math.max(first, Math.min(entry, exit));
    last = Math.min(last, Math.max(entry, exit));
    if (first > last) return false;
  }
  return true;
}

export function sweepMayHitBox(a, b, box, depth = 0) {
  const corners = [a.left, a.right, b.left, b.right];
  if (box.min.some((low, i) => Math.max(...corners.map(p => p[i])) < low ||
      Math.min(...corners.map(p => p[i])) > box.max[i])) return false;
  if (segmentHitsBox(a.left, a.right, box) || segmentHitsBox(b.left, b.right, box)) return true;
  // The four corners enclose the entire bilinear sweep. At the recursion
  // limit, treat a remaining overlap as a possible collision.
  if (depth === 8) return true;
  const middle = { left: lerp(a.left, b.left, 0.5), right: lerp(a.right, b.right, 0.5) };
  return sweepMayHitBox(a, middle, box, depth + 1) || sweepMayHitBox(middle, b, box, depth + 1);
}
