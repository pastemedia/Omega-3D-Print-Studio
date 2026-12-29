# Omega 3D Print Studio Pro 1.0.0

Standalone offline 3D CAD, organic sculpting, multi-material print prep, and FDM/Resin slicing suite for Windows x64 and modern browsers with WebGL 2. Local drafts persist via IndexedDB (with `localStorage` fallback).

Start with the twisted vase, choose **New** for a blank plate, create **+ 3D Text**, **+ Relief**, **+ Sketch** (with numeric `(X, Y, Fillet R)` table + **constraint solver**), **+ Loft**, **+ Pipe**, **+ Cyl Wrap**, **+ Sculpt**, or **+ Calibrate**, or import `.stl`, `.obj`, `.3mf`, `.svg`, **`.step` / `.stp`**, or `.png`/`.jpg`/`.webp` images via **Import 3D** or drag-and-drop. Organize multi-part jobs across **Multi-Plate tabs** (`+`, up to 10 plates) and assign **4-slot AMS filaments** + **height color swaps (`M600` / `T`)**.

## Installers & Downloads

Download the latest unsigned offline builds from [GitHub Releases](https://github.com/pastemedia/Omega-3D-Print-Studio/releases):

- **Windows (x64):** `Omega3D-1.0.0-Setup.exe` (NSIS user installer) or `Omega3D-1.0.0-win-x64.zip` (portable)
- **Linux (x64):** `Omega3D-1.0.0-linux-x86_64.AppImage` or `Omega3D-1.0.0-linux-amd64.deb`
- **macOS (arm64 / x64):** `Omega3D-1.0.0-mac-arm64.dmg` / `Omega3D-1.0.0-mac-x64.dmg` (or portable `.zip`)
- **Offline Web App:** `Omega3D-1.0.0-Web-Offline.zip` (serve locally via any static HTTP server)
- Verify downloads with `SHA256SUMS.txt`. All desktop builds run with Electron sandboxing, strict CSP, and outbound HTTP/WS requests blocked.

## What's new in v1.0.0 (Pro Suite)

1. **Parametric CAD Pro & ISO STEP AP214 I/O:**
   - **ISO-10303-21 STEP export & import** (`step.mjs`): exports solid `MANIFOLD_SOLID_BREP` assemblies with SI millimeter units and XY shrinkage compensation; imports planar/faceted AP203/AP214 `.step`/`.stp` solids (including holed faces).
   - **2D Sketch Constraint Solver:** `Horizontal`, `Vertical`, `Length`, `Equal`, `Symmetric X`, and `Fixed` constraints solved iteratively inside `#sketchDialog` and persisted on the solid.
   - **Parametric Feature History & Edit Feature:** Solids built with Sketch, Loft, Pipe, or Text Wrap store editable `cadRecipe` history; click **Edit Feature** to modify and rebuild in place without losing position, rotation, or AMS slot.
   - **Assembly Mates:** `Concentric`, `Stack`, `Flush X/Y`, and pitch-matched **`Gear Mesh`** (exact center distance `r_p1 + r_p2 + clearance` and half-tooth phase offset).
   - **3D Edge Chamfer & Fillet:** Manifold-refined sharp-edge detection (`> 34°`) with watertight 45° chamfering and smooth localized Laplacian filleting.
2. **Production-Grade FDM & Resin Slicing:**
   - Added **Bambu Lab X1C** (`256³ mm`) and **Voron 2.4 300** (`300³ mm`) profiles.
   - **Firmware dialects:** `Auto`, `Marlin`, `Klipper`, `Bambu`, `Prusa` with **Pressure Advance** (`SET_PRESSURE_ADVANCE` / `M900`) and **Acceleration** (`SET_VELOCITY_LIMIT` / `M204`).
   - **Quality controls:** **Scarf Joint Seam** (Z-ramped + flow-tapered overlap), **Elephant-foot compensation** (`0–0.5 mm` layer-0 inset), **0.7× outer-wall speed**, **Wipe-on-retract** (`0–3 mm`), and **G2/G3 circular arc fitting** (`fitArcs()`).
3. **Organic 3D Sculpting & Loop Subdivision:**
   - Real-time **Sculpt Mode** (`B` / `Sculpt` / `+ Sculpt`) with 6 brushes (**Clay**, **Carve**, **Smooth**, **Pinch**, **Flatten**, **Grab**), live 3D cursor ring, **X symmetry**, automatic Manifold remeshing of coarse primitives, **Loop Subdivision**, volume-preserving **Taubin Smooth**, and full Undo/Redo.
4. **Multi-Material AMS & Calibration Test-Plate Generator:**
   - **4-slot AMS / MMU palette** (`AMS` button + per-part slot pills), **Height Color Swaps (`M600` / `T0–T3`)**, **Prime Tower** loops, and rich 3MF metadata (`ExtruderMap`, `ColorSwapsMm`, `Slot N` material names).
   - **Calibration Generator (`+ Calibrate`):** one-click watertight **Clearance Gauge (0.10–0.40 mm + Ø8 mm pin)**, **XY Shrinkage Cross (100 × 100 mm)**, **Overhang & Bridge Test (35°–65°)**, and **Retraction Stringing Towers**.

## Core capabilities

- **True-scale precision geometry & tolerances:** regular-hex `HexNut` with circular 64-segment bore, zero-distortion odd-tooth involute/helical `Gear`, ISO metric `Bolt` & threaded `HexNut`, per-part **`Hole tol` (`0–0.8 mm`)** presets (`Exact`, `Press +0.1`, `Slip +0.25`, `Loose +0.4`), and global **`XY Shrink %` (`0–3%`)** applied cleanly across STL, 3MF, STEP, and slicing.
- **13 parametric primitives:** `Vase`, `Box`, `Cylinder`, `Sphere`, `Cone`, `Ring`, `Plate`, `Bushing`, `Flange`, `Gear`, `HexNut`, `Bolt`, `Bracket`.
- **Creative tools:** offline vector/`.ttf` 3D Text, Image-to-Relief / Lithophanes, Loft, Curved Pipe/Sweep, Cylindrical Surface Wrap.
- **Printability & export:** Manifold CSG Booleans with recipe history, Auto-orient, Lay flat, Measure, Smart Hollow & drain, suction-cup checks, 2D & 3D toolpath preview, **Export STEP / 3MF / STL**, and Elegoo `.goo` V3.0 (beta).

### Printer compatibility

**Always verify exported G-code and `.goo` files against your specific machine before printing.** Use exported 3MF/STL/STEP files with OrcaSlicer, PrusaSlicer, Bambu Studio, FreeCAD, or Chitubox for fleet production.

| Profile | Build volume | Startup dialect |
|---|---|---|
| Prusa MK4S | 250 × 210 × 220 mm (FDM) | Prusa / `M862.3`, `G29`, `M900` |
| Bambu Lab X1C | 256 × 256 × 256 mm (FDM) | Bambu / `M1002`, `M900` |
| Voron 2.4 300 | 300 × 300 × 300 mm (FDM) | Klipper / `PRINT_START`, `QUAD_GANTRY_LEVEL`, `SET_PRESSURE_ADVANCE` |
| Ender-3 V3 SE | 220 × 220 × 250 mm (FDM) | Marlin / `M420 S1`, `M900` |
| Kobra S1 | 250 × 250 × 250 mm (FDM) | `G9111` macro |
| Mars 5 Ultra | 153 × 77 × 165 mm (Resin) | PNG stack ZIP / `.goo` V3.0 |
| Saturn 4 Ultra 16K | 211 × 118 × 220 mm (Resin) | PNG stack ZIP / `.goo` V3.0 |

## Development

Use Node 22+ and `npm ci`. Run `npm test` for unit tests, `npm run build` to bundle `bundle.js` and `slicer.js`, `npm start` for Electron, and `python3 smoke.py` (with Chromium, Playwright, and Pillow) for browser smoke testing.
