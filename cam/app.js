import { createPreview } from "./preview.js";
import { machinePreset, samplePart } from "./presets.js";
import { defaultOptions, gcode, validate } from "./planner.js";

const get = id => document.getElementById(id);
const form = get("setup");
if (location.protocol === "hotwire:") get("export").textContent = "Save G-code";
const input = name => form.elements.namedItem(name);
const preview = createPreview(get("preview"));
const machineFields = ["guideSpan", "maxStockSpan", "clearance", "maxWireLength"];
const mm = number => Number(number.toFixed(2)).toLocaleString();
const slug = name => String(name ?? "cut").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cut";
let part = samplePart();
let machine = machinePreset("4");
let activePlan;
let selected = 0;
let job = 0;
let worker;
let timer;
let mappingDirty = false;

function loadMachine(profile, mode) {
  machine = profile;
  mappingDirty = false;
  get("calculate").disabled = false;
  get("mode").value = mode;
  get("mapping").value = JSON.stringify(machine, null, 2);
  machineFields.forEach(name => { input(name).value = machine[name]; });
  for (const name of ["index", "swing"]) {
    input(name).disabled = !machine.rotary;
    if (!machine.rotary) input(name).value = 0;
  }
}

function settings() {
  return Object.fromEntries(Object.entries(defaultOptions).map(([name, fallback]) =>
    [name, typeof fallback === "boolean" ? input(name).checked : input(name).valueAsNumber]));
}

function selectedPiece() {
  return selected ? activePlan?.pieces[selected - 1] : activePlan?.full;
}

function updateFrame() {
  const piece = selectedPiece();
  const frame = Number(get("scrub").value);
  const move = piece?.moves[frame];
  get("frame").textContent = move ? `${frame + 1} / ${piece.moves.length}` : "—";
  get("frame").title = move ? `${move.phase} · ${move.angle.toFixed(2)}°` : "";
  preview.show({ piece, machine: activePlan?.machine, index: activePlan?.options.index, frame });
}

function stopPlayback() {
  clearInterval(timer);
  timer = undefined;
  get("play").textContent = "Play";
  get("play").setAttribute("aria-label", "Play preview");
}

function render(message) {
  const full = activePlan?.full;
  const piece = selectedPiece();
  const pieces = activePlan?.pieces ?? [];
  const badge = get("badge");
  const status = get("status");
  const feasible = Boolean(piece?.feasible);
  badge.textContent = feasible ? "Feasible" : full ? "Blocked" : "Pending";
  badge.dataset.state = feasible ? "ready" : full ? "blocked" : "";
  get("export").disabled = !feasible;
  get("play").disabled = !(piece?.moves.length > 1);
  get("scrub").disabled = get("play").disabled;
  get("scrub").max = Math.max(0, (piece?.moves.length ?? 1) - 1);
  get("scrub").value = 0;
  get("part-info").textContent = `${part.stations.length} stations · ${mm(part.stations.at(-1).z - part.stations[0].z)} mm span`;
  get("preview-caption").textContent = piece ?
    `${part.name || "Imported part"} · ${mm(piece.start)}–${mm(piece.end)} mm` :
    "Calculate a toolpath to inspect the wire and part.";
  let summary = "The selected setup passes the modeled checks. Position the wire at the entry with heat off before running.";
  if (pieces.length && selected) {
    summary = `Section ${selected} of ${pieces.length}. Center this blank between the guides and run it as a separate setup.`;
  } else if (pieces.length) {
    const splits = pieces.slice(0, -1).map(segment => mm(segment.end)).join(", ");
    summary = `Split at station ${splits} mm to cut ${pieces.length} separate blanks. Select a section to preview and export it.`;
  } else if (full && !full.feasible) {
    summary = activePlan.splitLimit ? "The part exceeds the split search range for this stock span." :
      "No feasible sequence was found among the tested split stations. Check the contour, placement and machine limits.";
  }
  status.textContent = message ?? (full ? summary : "Calculate to check the selected setup.");
  get("issues").replaceChildren(...(piece?.issues ?? []).map(issue => {
    const node = document.createElement("li");
    node.textContent = issue.z === undefined ? issue.message : `${issue.message} Station ${mm(issue.z)} mm.`;
    return node;
  }));
  get("pieces").replaceChildren(...(pieces.length ? [full, ...pieces].map((segment, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = i ? `Section ${i} · ${mm(segment.start)}–${mm(segment.end)} mm` : "Whole part";
    button.setAttribute("aria-pressed", String(i === selected));
    button.addEventListener("click", () => { selected = i; render(); });
    return button;
  }) : []));
  const time = piece?.moves.reduce((total, move) => total + move.minutes, 0);
  const start = feasible ? Object.entries(piece.moves[0].axes).map(([axis, value]) => `${axis} ${value.toFixed(3)}`).join(" · ") : "";
  get("summary").replaceChildren(...(feasible ? [
    `${piece.moves.length - 1} motion blocks`, `~${mm(time)} min motion`, `Entry · ${start}`
  ].map(value => {
    const node = document.createElement("span");
    node.textContent = value;
    return node;
  }) : []));
  stopPlayback();
  updateFrame();
}

function invalidate(message) {
  job++;
  worker?.terminate();
  worker = undefined;
  activePlan = undefined;
  selected = 0;
  render(message);
}

function currentMachine() {
  return { ...machine, ...Object.fromEntries(machineFields.map(name => [name, input(name).valueAsNumber])) };
}

function calculate() {
  if (mappingDirty) return invalidate("Apply the edited machine profile before calculating.");
  invalidate("Checking toolpath and possible split stations…");
  const options = settings();
  const profile = currentMachine();
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => {
    if (data.id !== job) return;
    worker.terminate();
    worker = undefined;
    if (data.error) return render(data.error);
    activePlan = { ...data.plan, machine: profile, options };
    render();
  };
  worker.onerror = () => invalidate("The planning worker could not start. Open the app through its local HTTP server.");
  worker.postMessage({ id: job, part, machine: profile, options });
}

function download(contents, name, type = "application/json") {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readJson(event, apply) {
  const field = event.target;
  const file = field.files[0];
  if (!file) return;
  field.value = "";
  invalidate("Reading the selected JSON file…");
  const importJob = job;
  try {
    if (file.size > 2_000_000) throw new Error("The JSON file exceeds 2 MB.");
    const contents = await file.text();
    if (importJob === job) apply(JSON.parse(contents));
  } catch (error) {
    if (importJob === job) invalidate(error.message);
  }
}

function applyProfile(profile) {
  validate(part, profile, defaultOptions);
  loadMachine(profile, "custom");
  calculate();
}

for (const [name, value] of Object.entries(defaultOptions)) {
  if (typeof value === "boolean") input(name).checked = value;
  else input(name).value = value;
}

loadMachine(machine, "4");
form.addEventListener("submit", event => { event.preventDefault(); calculate(); });
form.addEventListener("input", event => {
  if (event.target.type === "file" || event.target.tagName === "SELECT") return;
  if (event.target === get("mapping")) {
    mappingDirty = true;
    get("calculate").disabled = true;
    invalidate("Apply the edited machine profile before using those mappings.");
    return;
  }
  if (!mappingDirty && machineFields.includes(event.target.name)) {
    get("mapping").value = JSON.stringify(currentMachine(), null, 2);
  }
  get("heater-fields").hidden = !input("heat").checked;
  invalidate("Settings changed. Calculate again to refresh the preview and export.");
});
get("source").addEventListener("change", () => { part = samplePart(get("source").value); calculate(); });
get("mode").addEventListener("change", () => {
  loadMachine(machinePreset(get("mode").value), get("mode").value);
  calculate();
});
get("part-file").addEventListener("change", event => readJson(event, imported => {
  validate(imported, machine, defaultOptions);
  part = imported;
  get("source").value = "custom";
  calculate();
}));
get("machine-file").addEventListener("change", event => readJson(event, applyProfile));
get("apply-map").addEventListener("click", () => {
  try { applyProfile(JSON.parse(get("mapping").value)); }
  catch (error) { invalidate(error.message); }
});
get("save-map").addEventListener("click", () => {
  const profile = currentMachine();
  try {
    validate(part, profile, defaultOptions);
    download(JSON.stringify(profile, null, 2), `${slug(profile.name)}.json`);
  } catch (error) { invalidate(error.message); }
});
get("save-part").addEventListener("click", () => download(JSON.stringify(part, null, 2), `${slug(part.name)}.json`));
get("export").addEventListener("click", () => {
  if (!selectedPiece()?.feasible) return;
  const suffix = selected ? `-section-${selected}` : "";
  download(gcode(selectedPiece(), activePlan.options), `${slug(part.name)}${suffix}.nc`, "text/plain");
});
document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll("[data-view]").forEach(other => other.setAttribute("aria-pressed", String(button === other)));
  preview.view(button.dataset.view);
}));
get("scrub").addEventListener("input", () => { stopPlayback(); updateFrame(); });
get("play").addEventListener("click", () => {
  if (timer) return stopPlayback();
  const scrub = get("scrub");
  if (+scrub.value >= +scrub.max) scrub.value = 0;
  get("play").textContent = "Pause";
  get("play").setAttribute("aria-label", "Pause preview");
  updateFrame();
  timer = setInterval(() => {
    scrub.value = +scrub.value + 1;
    updateFrame();
    if (+scrub.value >= +scrub.max) stopPlayback();
  }, 40);
});
calculate();
