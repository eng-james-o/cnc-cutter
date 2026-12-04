const names = ["Left X", "Left Y", "Right X", "Right Y"];

export function machinePreset(mode) {
  const letters = mode === "3" ? ["X", "Y", "Z", "Y"] : ["X", "Y", "Z", "A"];
  const axes = Object.fromEntries([...new Set(letters)].map(letter =>
    [letter, { min: 0, max: 400, rate: 600 }]
  ));
  const five = mode === "5";
  if (five) axes.B = { min: -180, max: 180, rate: 180 };
  return {
    schema: 1, name: five ? "CNC cutter · indexed B" : `${mode}-axis dual tower`,
    guideSpan: 2000, maxStockSpan: 1600, clearance: 10, maxWireLength: 2080,
    axes, guides: names.map((name, index) => ({ name, axis: letters[index], scale: 1, offset: 0 })),
    rotary: five ? { axis: "B", direction: "y", pivot: [200, 200], scale: 1, offset: 0 } : null
  };
}

export function samplePart(kind = "wing") {
  const count = 48;
  const wing = [[0, 204, 188, 185], [420, 176, 196, 185], [840, 148, 204, 185], [1260, 120, 212, 185]];
  const body = [[0, 115, 200, 200], [500, 135, 200, 200], [1050, 135, 200, 200],
    [1600, 115, 200, 200]];
  return {
    schema: 1, name: kind === "wing" ? "Tapered wing" : "Fuselage loft",
    stations: (kind === "wing" ? wing : body).map(([z, size, x, y]) => ({
      z, points: Array.from({ length: count }, (_, i) => {
        const theta = 2 * Math.PI * i / count;
        if (kind !== "wing") return [x + size / 2 * Math.cos(theta), y + size * 0.62 * Math.sin(theta)];
        const chord = (1 + Math.cos(theta)) / 2;
        return [x + size * (chord - 0.5), y + 9 * Math.sin(theta) * (1.28 - 0.65 * chord) + 3 * Math.sin(theta) ** 2];
      }).map(point => point.map(value => +value.toFixed(4)))
    }))
  };
}
