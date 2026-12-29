# Omega 3D Print Studio Pro 0.7.0

Standalone offline preview for Windows x64 with WebGL 2. The unsigned `Omega3D-0.7.0-Setup.exe` installs under the current user's LocalAppData and adds desktop and Start menu shortcuts. Close the application before upgrading or uninstalling via Windows Settings. Local drafts persist via IndexedDB (with `localStorage` fallback).

Start with the twisted vase, choose **New** for a blank plate, create **+ 3D Text** (smooth vector & `.ttf` fonts) or **+ Relief** (image-to-relief & lithophanes), or import `.stl`, `.obj`, `.3mf` (with unit scaling and external `p:path` sub-models), `.svg` (extruded 2D→3D), or `.png`/`.jpg`/`.webp` images via **Import 3D** or drag-and-drop. Pick a built-in printer or add a **Custom Printer (`+`)** profile, and organize multi-part jobs across **Multi-Plate tabs** (`+`, up to 10 plates).

- **13 parametric primitives:** `Vase`, `Box`, `Cylinder`, `Sphere`, `Cone`, `Ring`, `Plate`, `Bushing`, `Flange`, **`Gear`** (true involute teeth, 6–48 teeth, configurable pressure angle `14.5°–25°` and helical angle `±45°`), **`HexNut`** (smooth or internal ISO metric threads with configurable pitch & clearance + `M6–M12` presets), **`Bolt`** (ISO 60° helical threaded bolt or headless stud `headH = 0` + `M6–M12` presets), and **`Bracket`**, with optional edge **bevel/chamfer** (`0–5 mm`).
- **Smooth vector & TrueType 3D Text (`+ 3D Text`):** Built-in offline DejaVu Bold vector fonts (**Sans Bold**, **Serif Bold**, **Mono Bold**), custom **`.ttf` upload** (parsed offline in pure JS with quadratic Bezier flattening and Clipper PolyTree union), legacy **Block 5×7** mode, multiline mixed-case layout, rounded base plaques, and optional letter **bevel**.
- **Image-to-Relief & Lithophanes (`+ Relief`):** Turn any `.png`/`.jpg`/`.webp` photo, motif, or emblem into a guaranteed watertight 3D mesh — **Lithophane** (dark = thick) or **Bas-Relief / Motif** (light = raised) — in **Flat plaque**, **Curved stand (110°)**, or **Round medallion** geometry with configurable width, min wall, depth, solid border, and resolution.
- **3D manipulation, tools & printability analysis:** Toggle **Select** (`Esc`), **Move** (`G`), **Rotate** (`R`, live Z-seating), **Scale** (`S`, hold `Shift` for uniform), **Lay flat** (`F`, click any face to seat it on the bed), and **Measure** (`M`, point-to-point distance with `ΔX/ΔY/ΔZ`). Includes exact coordinates, 3-axis rotations (`Rot X`, `Rot Y`, `Z axis`), **`Auto-orient`**, **Center**, **Drop to bed**, 2D guillotine **Auto-arrange**, **Split / Mirror / Array** (with alignment pins/sockets on splits and Grid/Circle arrays), and live printability chips with 1-click Manifold **Repair**.
- **Non-destructive Booleans & smart hollowing:** Boolean solids retain compressed binary geometry (`mesh64`) plus an editable **`recipe`** history — switch operations (`Union` / `Subtract` / `Intersect`), nudge the tool body (`ΔX / ΔY / ΔZ`), **Recompute** (preserving user post-combine transforms), or **Unpack operands**. **Hollow & drain** places the drain hole cleanly on the bottom center (or largest bottom-contact triangle for rings/brackets).
- **Export:** **Export STL** writes all parts as separate triangular shells in millimetres. **Export 3MF** writes a multi-part, color-tagged 3MF package preserving names, colors, and print metadata for handoff to OrcaSlicer/PrusaSlicer.
- **Shortcuts:** `Ctrl/Cmd+S` (save), `Ctrl/Cmd+O` (open), `Ctrl/Cmd+Z` / `Y` / `Shift+Z` (undo/redo), `Ctrl/Cmd+D` (duplicate), `Delete` (remove), `G` / `R` / `S` / `F` / `M` / `Esc` (viewport tools), and `←` / `→` inside the slicing preview to step layers.

## CAD and slicing preview

Choose a printer and select **Slice plate →**. Each part must sit on the bed with its bounding box separated from other parts. The worker slices transformed meshes across layer midpoints, persists slicing preferences across sessions, and caches prepared geometry, supports, adaptive layer schedules, and suction-cup checks.

- **2D & 3D Toolpath Preview:** Switch between **2D Layer** canvas inspection and an interactive **3D Toolpath** WebGL preview (orbit/zoom with live slider Z-clipping).
- **FDM preview & options:** Color-coded **Walls**, **Infill**, **Bridges** (span-aligned hatching), **Brim/Skirt** (merged across parts via Clipper union), **Supports** (collision-avoiding **Tree** or **Columns**), optional **Travel** moves (with combing retraction suppression inside contours), thin-tip flow scaling, **Adaptive layers**, **Inspect G-code**, **Edit supports (click 2D)** manual post add/remove, **PLA / PETG / ABS / TPU** presets, **Rectilinear / Grid / Concentric / Gyroid** infill, **2–4 walls**, **Aligned / Nearest / Random** seams, cooling fan ramp, retraction, Z-hop, and live filament (`m / g / $`) & time estimates.
- **Resin preview & options:** **Normal/bottom/base** timing, **lift distance/speed**, **rest time**, optional **anti-aliasing** (`aa`), **Columns / Tree** supports, manual click-to-add/remove supports, **per-cavity suction-cup detection**, estimated print duration, inspection PNG stack ZIP (`exposure.csv` + `manifest.json`), and native big-endian **Elegoo `.goo` V3.0** binary export (`Export .goo (beta)`).

### Printer compatibility

**Simulation only. Do not execute exported G-code or `.goo` files on a printer without verifying in a manufacturer-supported slicer.** These profiles include commands for heating, homing or firmware preparation, extrusion, fan control, retraction, and shutdown. No physical printer, firmware, purge, thermal, collision, or adhesion test has been performed. Use exported STL/3MF files with a manufacturer-supported slicer for actual production.

| Profile | Preparation assumption | Automated check |
|---|---|---|
| Prusa MK4S | MK4S and 0.4 mm nozzle checks, G29 mesh probing | Profile command, bounds and heater shutdown |
| Ender-3 V3 SE | Marlin 2 with stored mesh for M420 S1 | Profile command, bounds and heater shutdown |
| Kobra S1 | Firmware providing G9111 | Macro, bounds and heater shutdown |
| Mars 5 Ultra | 153 × 77 mm inspection plate | Contours, layers, `.goo` V3.0 header and G-code rejection |
| Saturn 4 Ultra 16K | 211 × 118 mm inspection plate | Contours, layers, `.goo` V3.0 header and G-code rejection |

Profile references come from the [OrcaSlicer catalogue](https://github.com/OrcaSlicer/OrcaSlicer/tree/main/resources/profiles). Resin `.goo` output implements the V3.0 binary format and RLE encoding for preview/beta testing without physical printer validation.

## Development

Use Node 22+ and `npm ci` in this directory. Run `npm start` for Electron, `npm test` for geometry/fonts/relief/threads/IO/slicer/`.goo` tests, and `npm run dist` on Windows for an NSIS build. For browser smoke tests run `npm run build` followed by `python3 smoke.py` on Linux with Pillow, Playwright, and Chromium (browser auto-detected).

For cross-packaging without Wine use `npx electron-builder --win --dir --x64` then `python setup.py` with NSIS 3 installed. Set `MAKENSIS` to its executable path if outside `PATH`.
