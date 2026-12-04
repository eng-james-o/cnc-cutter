import { clamp, lerp, rotate } from "./geometry.js";

const cameras = { iso: [0.36, 0.5], top: [0, Math.PI / 2], end: [-Math.PI / 2, 0] };

export function createPreview(canvas) {
  const ctx = canvas.getContext("2d");
  let [yaw, pitch] = cameras.iso;
  let scene;
  let drag;

  function draw() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!scene?.piece) return;
    const { piece, machine, frame, index } = scene;
    const { rings, moves } = piece;
    const active = moves[frame];
    const rotary = machine.rotary;
    const rotateTarget = point => rotary ?
      rotate(point, [...rotary.pivot, machine.guideSpan / 2], rotary.direction, active?.angle ?? index) : point;
    const target = rings.map(ring => ring.points.map(rotateTarget));
    const project = ([x, y, z]) => {
      const along = Math.sin(yaw) * z + Math.cos(yaw) * x;
      return [Math.cos(yaw) * z - Math.sin(yaw) * x, -Math.cos(pitch) * y + Math.sin(pitch) * along];
    };
    const bounds = target.flat().concat(moves.flatMap(move => [move.left, move.right])).map(project);
    const minX = Math.min(...bounds.map(p => p[0]));
    const maxX = Math.max(...bounds.map(p => p[0]));
    const minY = Math.min(...bounds.map(p => p[1]));
    const maxY = Math.max(...bounds.map(p => p[1]));
    const scale = Math.min((width - 44) / Math.max(1, maxX - minX), (height - 72) / Math.max(1, maxY - minY));
    const mapped = point => {
      const [x, y] = project(point);
      return [width / 2 + (x - (minX + maxX) / 2) * scale, (height - 20) / 2 + (y - (minY + maxY) / 2) * scale];
    };
    function path(points, color, lineWidth = 1, close = false, fill) {
      if (points.length < 2) return;
      ctx.beginPath();
      points.forEach((point, i) => i ? ctx.lineTo(...mapped(point)) : ctx.moveTo(...mapped(point)));
      if (close) ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }

    const stride = Math.max(1, Math.ceil(target[0].length / 32));
    for (let r = 1; r < target.length; r++) {
      const low = target[r - 1];
      const high = target[r];
      for (let i = 0; i < low.length; i += stride) {
        const next = (i + stride) % low.length;
        path([low[i], low[next], high[next], high[i]], "#334e54", 1, true, "#456f7924");
      }
    }
    target.forEach(ring => path(ring, "#668b93", 1.15, true));
    for (const guide of ["left", "right"]) {
      path(moves.map(move => move[guide]), "#519880", 1.15);
      path(moves.slice(0, frame + 1).map(move => move[guide]), "#90f2cb", 1.8);
    }
    const contactTraces = rings.map((_, i) => moves.map(move => move.contacts[i]).filter(Boolean).map(rotateTarget));
    contactTraces.forEach(trace => path(trace, "#90f2cb", 1.55));
    if (!active) return;
    path([active.left, active.right], "#ffd083", 1.6);
    for (const point of [active.left, active.right]) {
      ctx.beginPath();
      ctx.arc(...mapped(point), 3.25, 0, 2 * Math.PI);
      ctx.fillStyle = "#ffd083";
      ctx.fill();
    }
    if (moves.length > 1) {
      const before = moves[Math.max(frame - 1, 0)];
      if (before !== active) {
        for (const t of [0.25, 0.5, 0.75]) {
          path([lerp(before.left, before.right, t), lerp(active.left, active.right, t)], "#ffd083", 1.25);
        }
      }
    }
  }

  canvas.addEventListener("pointerdown", event => {
    drag = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (!drag) return;
    yaw += (event.clientX - drag.x) / 175;
    pitch = clamp(pitch + (event.clientY - drag.y) / 175, -Math.PI / 2, Math.PI / 2);
    drag = { x: event.clientX, y: event.clientY };
    draw();
  });
  canvas.addEventListener("lostpointercapture", () => { drag = undefined; });
  new ResizeObserver(draw).observe(canvas);
  return {
    show(next) { scene = next; draw(); },
    view(name) { [yaw, pitch] = cameras[name]; draw(); }
  };
}
