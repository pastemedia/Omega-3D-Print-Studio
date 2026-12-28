# Omega 3D Print Studio Pro 0.5.0-dev.1

Standalone offline preview for Windows x64 with WebGL 2. The unsigned Omega3D-0.5.0-dev.1-Setup.exe installs under the current user's LocalAppData and adds desktop and Start menu shortcuts. Close the application before upgrading or uninstalling via Windows Settings. The local draft stays in your user profile.

Start with the twisted vase or choose New for a blank plate. Pick a printer to set nominal build dimensions. X and Y use the bed centre, Base Z uses the plate surface. Dimensions apply before rotation. Click a part or its list entry to edit it. Save a separate .omega3d project to keep parameters. The last draft is stored automatically. Ctrl+S/O, Ctrl+Z/Y, Ctrl+D and Delete are supported.

Export STL writes all parts as separate triangular shells in millimetres, without colours or Boolean merging. Bounds checks use rotated geometry. Overlap warnings use bounding boxes and can be conservative. The editor does not check wall thickness, structural strength, clearances, or slicer compatibility. Inspect the file and configure your actual machine in a dedicated slicer. Use a validated slicer and printer profile for machine-ready output.

## Model import and automatic repair

Choose **Import model**. Start with **New** for an empty plate. Imported geometry becomes editable triangular solids. Keep the original CAD files for parametric edits.

| Format | Handling |
|---|---|
| STL | ASCII or binary geometry in millimetres |
| OBJ | Combined mesh geometry in millimetres. External textures and MTL files are ignored. |
| STEP / STP | Local Open Cascade tessellation in millimetres with 0.08 mm linear deflection. Mesh colours are used where available. Conversion times out after 60 seconds. |
| 3MF | Single Core model, build items, component transforms, units and object-level base colours. Per-face paints, textures, multi-file assemblies and vendor print settings are unsupported. |

The importer welds vertices on a 0.001 mm grid, removes repeated and collapsed triangles, reconciles neighbouring face orientation and reverses overall negative volume. It rejects unresolved open or non-manifold edges. Check small features and nested shells after import. Limits include a 24 MB file, 100,000 triangles, 50 bodies and 50,000 unique vertices per body. Multiple imported parts retain their relative placement and are centred as a group. Check for overlap with existing parts.

### Placement and measurements

Select **Centre & fit to bed** to move the selected solid to the centre at Z zero. Oversized models shrink uniformly with 1 mm clearance at the edges and top. Check the resulting dimensions before manufacturing. Undo restores the previous placement and scale. The command may reposition a solid over other objects, so check the plate status.

The properties panel reports triangle count, enclosed mesh volume and surface area. These geometric measurements exclude process settings such as infill and supports. Each STL is limited to 24 MB, 100,000 triangles, 50,000 unique vertices and 1–1000 mm per dimension. The full project must fit the 16 million character save limit.

## Sculpt and hollow

Open **Sculpt & hollow**. Choose Raise or Carve for displacement along the face normal, Pinch to pull towards the click, or Smooth to blend neighbouring vertices. Click the surface once per stroke. Dragging orbits. Mirror X reflects strokes about the plane through the part centre perpendicular to the world X axis. Increase the radius or use Subdivide ×4 when a coarse mesh has too few nearby vertices. Each click is undoable. Use gentle strengths and inspect for self-intersections.

Hollow selected subtracts an interior formed by eroding the body with a faceted sphere of the requested radius. A positive drain diameter cuts centrally from below towards mid-height. Zero creates a sealed shell. The calculation runs in a worker with a 30-second limit. Inspect cross-sections for trapped cavities, adequate vents and wall thickness. Additional drain holes can be cut with Boolean subtraction. Never print a sealed resin cavity. Mesh edits bake the transformed geometry into a Solid.

## Multicolour preparation

Assign a body colour in Appearance. **Export colour 3MF** writes the plate as separate build items with a shared base material palette. In a compatible slicer, confirm that each colour has the intended filament assignment and configure purging. Some slicers ignore base colours. STL has no colour assignments.

For MK4S simulation, enter an increasing list such as 5, 10 before exporting. The preview changes segment colours and the output inserts a manual M600 pause before each specified one-based layer. These are independent of body colours. Automatic multi-tool hardware control and purge towers are not included.

## CAD and slicing preview

Select Plate for a corner-rounded plate with four mounting holes. Inset measures the distance from each adjacent edge to the hole centre. Bushing adds a centred circular bore. Flange repeats holes around a pitch circle. Diameter and count changes that would touch or overlap other holes are rejected. Edit dimensions before setting a larger bolt circle. Versions 0.1 and 0.2 share the project format, but 0.1 cannot open the new shapes.

Choose a printer and select Slice plate. Each part must sit on the bed with its bounding box separated from other parts. The worker rounds each part height to the nearest layer, intersects transformed triangles at layer midpoints and joins contours at 0.0001 mm resolution. Drag the layer slider to inspect paths. Close the dialog to cancel generation. Layer height resets when reopening. Process settings are session-only. Downloads are capped at 128 MB of generated layer data.

### Boolean CAD

Position two parts so they overlap, select the base part and scroll down the properties panel. Choose Union, Subtract tool or Intersection, choose a second body and click Combine bodies. Manifold evaluates both transformed meshes. The resulting Solid replaces both operands. Undo restores them. The result retains its triangle mesh, position and dimensions in the saved project, without a parametric feature tree. Earlier versions cannot reopen solids. Save large projects manually because local recovery storage is limited.

### Automatic supports

Orange posts mark bed-accessible undersides sampled every 4 mm at 45 degrees or steeper from vertical. FDM uses single-wall columns with a nominal one-layer gap. Resin uses tapered tips. The toggle affects both preview and export. This simple grid can miss narrow features, obstacles near the post edges, internal bridges and islands. Inspect every layer. Posts are independent of the design STL.

### Printer compatibility

**Simulation only. Do not execute exported G-code on a printer.** These profiles include commands for heating, homing or firmware preparation, extrusion and shutdown. No physical printer, firmware, purge, thermal, collision or adhesion test has been performed. Use the STL with a manufacturer-supported slicer for actual production.

| Profile | Preparation assumption | Automated check |
|---|---|---|
| Prusa MK4S | MK4S and 0.4 mm nozzle checks, G29 mesh probing | Profile command, bounds and heater shutdown |
| Ender-3 V3 SE | Marlin 2 with stored mesh for M420 S1 | Profile command, bounds and heater shutdown |
| Kobra S1 | Firmware providing G9111 | Macro, bounds and heater shutdown |
| Mars 5 Ultra | 153 × 77 mm inspection plate | Contours, layers and G-code rejection |
| Saturn 4 Ultra 16K | 211 × 118 mm inspection plate | Contours, layers and G-code rejection |

Profile references come from the [OrcaSlicer catalogue](https://github.com/OrcaSlicer/OrcaSlicer/tree/main/resources/profiles). The simplified startup sequences are independent implementations. FDM assumes PLA, a front-left origin, millimetres, absolute XYZ, relative extrusion, 1.75 mm filament, 0.4 mm lines, two perimeter passes where possible and three top and bottom layers. Retraction, cooling schedules, nozzle cleaning, thin-wall handling and bridge detection remain incomplete.

Resin ZIP files contain 0.1 mm inspection PNGs, manifest.json and exposure.csv. Enter normal seconds, bottom seconds and base layer count. Bottom timing applies up to that count and normal timing applies thereafter. Total exposure excludes lifts and delays. Values are examples and require resin-specific calibration. Masks omit native pixel mapping, orientation transforms, lift controls and proprietary printer encoding.

## Development

Use Node 24 and npm ci in this directory. Run npm start for Electron, npm test for geometry tests and npm run dist on Windows for an NSIS build. For browser smoke tests run npm run build followed by python smoke.py and python workflow.py on Linux with Pillow, Playwright and /usr/bin/chromium.

For cross-packaging without Wine use npx electron-builder --win --dir --x64 then python setup.py with NSIS 3 installed. Set MAKENSIS to its executable path if outside PATH. This installer runs per user with a fixed destination. Check installation, project round trips, STL export and uninstallation on a disposable Windows machine before distribution.

After running setup.py, use Python 3.11 or later to run `python verify_setup.py`. This checks the unsigned zlib NSIS checksum and matches each unpacked file's contents against installer blocks. It writes a SHA-256 sidecar in dist. It does not verify installed paths, shortcut creation or Windows launch behavior.


The STEP worker uses [occt-import-js 0.0.23](https://github.com/kovacsv/occt-import-js) and Open CASCADE. See the bundled licence files and npm lockfile. Rebuild the worker with npm run build after replacing the package. The STEP workflow test uses the package’s cube fixture.
