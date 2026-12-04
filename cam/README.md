# Hotwire CAM

Hotwire CAM plans straight-wire cuts from matching cross-sections. It runs as a desktop app or in a local browser and exports one G-code program per blank. The planner and postprocessor are JavaScript modules independent of the interface. The app does not connect to the controller.

## Desktop app

To launch from source, use Node.js 22.12 or newer. Run these commands from the repository root.

```sh
npm ci --prefix cam
npm start --prefix cam
```

The desktop app runs offline after setup. Use **Save G-code** to select the destination for the current cut in the system save dialog. JSON imports and exports use the same format as the browser app. The desktop build includes the same planner, preview and postprocessor.

To create a standalone build for your current platform, run `npm run package --prefix cam`. Use the following command for Windows x64.

```sh
npm run package --prefix cam -- --platform=win32 --arch=x64
```

Pass `--overwrite` after `--` to replace an existing build for the same platform. The build is written to `cam/dist/`. On Windows, keep the package directory together and run `Hotwire CAM.exe`. On macOS, open the `Hotwire CAM.app` bundle. On Linux, launch the `Hotwire CAM` executable from its package directory. The packages are unsigned development builds.

## Browser app

From the repository root, start a local server with Python 3.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory cam
```

Open <http://127.0.0.1:8000> in a current browser. The app has no third-party dependencies or hosted services. It uses an HTTP server to load the JavaScript modules and planning worker. Run `node --test cam/planner.test.js` from the repo root to check the planner.

## Plan a cut

1. Start with the wing or fuselage example, or import a section JSON file. **Save JSON** downloads the current example as an editable template.
2. Select a machine and enter its measured guide separation, usable stock span, guide clearance and maximum wire length. Use **Axis limits and mappings** to set the controller axis letters, limits, rates, signs, offsets, rotary pivot and optional wire keep-outs. The preset numbers are preliminary design values.
3. Set the foam placement offsets, geometric tolerance, nominal feed and stock margin. The blank is centered along the span between the two guides. If using rotary motion, set the index and optionally a synchronized swing. Keep the heater option off for an initial dry run.
4. Calculate. The preview shows the target loft, the calculated wire trajectory and the wire at the selected step. Drag the viewport to orbit, use **Top** or **End** to inspect alignment, and play or scrub the motion. The playback advances one programmed block at a time and does not represent cut time.
5. If the whole part fails and split sections are listed, select each section to view its independent cut and download its program. Cut and mount the blanks separately in the listed station order. Each section gets its own centered span placement. Align the section faces using the original station coordinates when assembling the part.
6. Match the physical setup to the preview. Configure G54 and preposition at the exact entry coordinates printed in the program, with heat off. The first programmed motion is the lead-in. An indexed cut requires setting the table to the entry angle before running. Verify the route from wherever the wire is parked to the entry independently.

## Part JSON

Coordinates are millimetres. `x` is across the tower, `y` is vertical, and `z` runs from the left guide plane toward the right guide plane. Part station values are on the design datum and can start at any value. The table pivot is in machine coordinates after placement.

```json
{
  "schema": 1,
  "name": "Tapered block",
  "stations": [
    { "z": 0, "points": [[255, 180], [240, 200], [140, 200], [140, 170], [240, 170]] },
    { "z": 1000, "points": [[240, 180], [225, 200], [155, 200], [155, 170], [225, 170]] }
  ]
}
```

Supply 2–32 stations sorted by increasing `z`, with 3–256 points per station. Use the same winding and same vertex count, with point indices matching physical features across sections. Do not repeat the first vertex. Use an accessible contour vertex as point zero because the planner leads in and out there. The loft is piecewise linear between stations and along the contour. Export section coordinates from CAD or generate the JSON from existing profile data. Direct STL, STEP and airfoil DAT imports are outside this version.

The model accepts one closed exterior contour at each station. Enclosed cavities, disconnected rings and branch topology require different setups or tooling. A bulge, twist or sweep that falls outside the geometric tolerance needs extra cuts, a different orientation or another manufacturing process.

## Machine profile and controller

| Preset | Axis mapping |
| --- | --- |
| Three-axis linked | `X` left horizontal, `Z` right horizontal, `Y` shared vertical |
| Four-axis | `X Y` left, `Z A` right |
| Five-axis cutter | `X Y` left, `Z A` right, `B` vertical rotary |

Profiles use schema 1. `guides` always lists left horizontal, left vertical, right horizontal and right vertical. Each binding maps command = `scale × position + offset`, where scale is +1 or −1. Reusing an axis letter links two coordinates mechanically. The planner averages their requested command values, then checks the resulting physical wire against the requested contour tolerance. `axes` defines the work-coordinate minimum, maximum and maximum rate for each letter. Rates are mm/min or degrees/min as appropriate. Use letters supported by your controller.

An optional `rotary` binds one distinct controller axis and sets its physical `direction` to `x`, `y` or `z`. Its pivot is `[x, y]` in machine coordinates at mid-span. The five-axis preset uses a vertical `y` axis and defaults to a fixed index per program. The optional swing adds a sinusoidal angle schedule through the contour, returning to the entry angle for exit. It is an explicit motion input. The planner does not search for an optimal rotary schedule.

Add optional `keepOut` boxes with `name`, `min: [x, y, z]` and `max: [x, y, z]`. Boxes are stationary in machine coordinates and apply to the entire active wire, including lead-in and lead-out. The swept-wire test can conservatively flag near misses. Add a clearance allowance when defining the boxes. Stock-to-fixture or full gantry collision checks require additional physical setup review.

The post uses absolute G54 coordinates in mm and degrees, with one `G93` inverse-time feed per `G1` block. The post bounds requested rates using the guide displacement, rotary movement and configured axis rates. The heater is off by default. Optional `M3 S…` and `G4 P…` use a controller-specific power value and dwell in seconds. Verify that the installed controller treats A as linear on the five-axis preset, B as rotary, and accepts the required modes and heater commands before running a heated program. The [firmware contract](../firmware/README.md) describes the expected boundary.

## How feasibility and splits work

The planner solves the intersections of each target straight wire with the two guide planes. It reconstructs the physical wire after axis mapping and compares its intersections with the design section planes. It checks stroke, wire length, stock span, stock clearance during rotation, configured keep-outs, contour folding at sampled sections, and exterior access at the first point. It checks rotary interpolation at intermediate points within each move. Finite sampling can miss geometric issues between observations.

When the whole path fails, the planner evaluates ranges bounded by the supplied stations and added interior candidate stations. It recommends the fewest feasible blanks among the evaluated ranges. It uses the same machine, feed and XY placement for each piece. Each piece is checked after being centered along the guides. The search does not prove that no other split, reorientation or fixture could work.

The output follows the wire centerline. Kerf, wire sag, thermal lag, stock restraint, the full fixture envelope and approach to the initial entry are outside the simulation. Exported timing is the commanded motion time before controller acceleration limits. Verify the measured profile, fixture clearance, controller behavior and cold motion on the machine before enabling heat.
