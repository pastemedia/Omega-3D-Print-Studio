# Omega 3D Print Studio Pro 0.5.0

Standalone offline preview for Windows x64 with WebGL 2. The unsigned `Omega3D-0.5.0-Setup.exe` installs under the current user's LocalAppData and adds desktop and Start menu shortcuts. Close the application before upgrading or uninstalling via Windows Settings. The local draft stays in your user profile.

Start with the twisted vase, choose **New** for a blank plate, or import existing `.stl`, `.obj`, or `.3mf` meshes via **Import 3D** or drag-and-drop. Pick a printer to set nominal build dimensions, visualized with a subtle Z-height build cage, origin axes, and front-edge indicator.

- **12 parametric primitives:** `Vase`, `Box`, `Cylinder`, `Sphere`, `Cone`, `Ring`, `Plate`, `Bushing`, `Flange`, **`Gear`** (6–48 teeth), **`HexNut`**, and **`Bracket`**, with optional parametric edge **bevel/chamfer** (`0–5 mm`) on extruded CAD parts.
- **3D manipulation & printability analysis:** Toggle **Select** (`Esc`), **Move** (`G`), **Rotate** (`R`), and **Scale** (`S`) gizmos directly in the viewport, or edit exact coordinates, 3-axis rotations (`Rot X`, `Rot Y`, `Z axis`), quick orientation buttons (`+90° X`, `+90° Y`, `Flip 180°`, **`Auto-orient`**), **Center**, **Drop to bed**, and 2D guillotine **Auto-arrange**. Each part shows a live printability chip (`Watertight`, overhang %, bed contact `mm²`) with 1-click Manifold **Repair** when needed.
- **Non-destructive Booleans & hollowing:** Boolean solids retain compressed binary geometry (`mesh64`) plus an editable **`recipe`** history — switch operations (`Union` / `Subtract` / `Intersect`), nudge the tool body (`ΔX / ΔY / ΔZ`), **Recompute**, or **Unpack operands** to restore both original editable bodies. Use **Hollow & drain** to hollow any solid with a configurable wall thickness and bottom drain hole.
- **Export:** **Export STL** writes all parts as separate triangular shells in millimetres. **Export 3MF** writes a multi-part, color-tagged 3MF package preserving names, colors, and print metadata (`Printer`, `Material`, `LayerHeightMm`, `InfillPercent`, `Walls`, `Adhesion`) for handoff to OrcaSlicer/PrusaSlicer.
- **Shortcuts:** `Ctrl/Cmd+S` (save), `Ctrl/Cmd+O` (open), `Ctrl/Cmd+Z` / `Y` / `Shift+Z` (undo/redo), `Ctrl/Cmd+D` (duplicate), `Delete` (remove), `G` / `R` / `S` / `Esc` (gizmos), and `←` / `→` inside the slicing preview to step layers.

## CAD and slicing preview

Choose a printer and select **Slice plate →**. Each part must sit on the bed with its bounding box separated from other parts. The worker slices transformed meshes across layer midpoints and caches the prepared geometry, supports, and suction-cup checks across slider scrubs.

- **FDM preview & options:** Color-coded **Walls**, **Infill**, **Bridges**, **Brim/Skirt**, **Supports**, and optional dashed **Travel** moves, with fixed plate scale or **Zoom to parts**, plus a live **Inspect G-code** layer viewer. Supports **PLA / PETG / ABS / TPU** material presets (temps, fan limits, retraction defaults, densities, and cost estimates), **Rectilinear / Grid / Concentric / Gyroid** infill, **2–4 walls**, **None / Skirt / Brim 4 mm / Brim 8 mm** adhesion, **Aligned / Nearest / Random** seams, **Columns / Tree** supports, automatic **bridge detection** (`M106 S255`, 95% flow), cooling fan ramp, retraction, Z-hop, and live filament (`m / g / $`) & time estimates.
- **Resin preview & options:** Exposes **normal/bottom/base** timing, **lift distance/speed**, **rest time**, optional **anti-aliasing** (`aa`), **Columns / Tree** supports, **sealed suction-cup detection** (ignoring openings vented from layer 0 like drained hollow shells and through-holes), estimated total print duration including lifts/rests, and ZIP export containing `0.1 mm` inspection PNGs, `exposure.csv`, and `manifest.json`.

### Printer compatibility

**Simulation only. Do not execute exported G-code on a printer.** These profiles include commands for heating, homing or firmware preparation, extrusion, fan control, retraction, and shutdown. No physical printer, firmware, purge, thermal, collision, or adhesion test has been performed. Use exported STL/3MF files with a manufacturer-supported slicer for actual production.

| Profile | Preparation assumption | Automated check |
|---|---|---|
| Prusa MK4S | MK4S and 0.4 mm nozzle checks, G29 mesh probing | Profile command, bounds and heater shutdown |
| Ender-3 V3 SE | Marlin 2 with stored mesh for M420 S1 | Profile command, bounds and heater shutdown |
| Kobra S1 | Firmware providing G9111 | Macro, bounds and heater shutdown |
| Mars 5 Ultra | 153 × 77 mm inspection plate | Contours, layers and G-code rejection |
| Saturn 4 Ultra 16K | 211 × 118 mm inspection plate | Contours, layers and G-code rejection |

Profile references come from the [OrcaSlicer catalogue](https://github.com/OrcaSlicer/OrcaSlicer/tree/main/resources/profiles). Resin masks omit native pixel mapping, orientation transforms, and proprietary printer encoding (`.ctb` / `.goo`).

## Development

Use Node 22+ and `npm ci` in this directory. Run `npm start` for Electron, `npm test` for geometry/IO/slicer tests, and `npm run dist` on Windows for an NSIS build. For browser smoke tests run `npm run build` followed by `python smoke.py` on Linux with Pillow, Playwright, and Chromium.

For cross-packaging without Wine use `npx electron-builder --win --dir --x64` then `python setup.py` with NSIS 3 installed. Set `MAKENSIS` to its executable path if outside `PATH`.
