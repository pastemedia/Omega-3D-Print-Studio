# 1.2 engineering review

For a repeatable geometry check run `npm run benchmark`. To include slicing, append `-- /path/to/prusa-slicer`. This uses the synthetic XL fixture. Never print its output.

| Check | 1.1 | 1.2 observation |
| --- | --- | --- |
| Closed binary STL | 100,000 triangle ceiling | 1,997,568 triangles imported and re-exported |
| Volume after project reload | Above input limit | 64,000.000002 mm³ for a 40 mm cube |
| 3MF handoff | 100,000 triangle ceiling | 200 layers from the same cube with PrusaSlicer 2.9.8 |
| Automated unit and integration tests | 74 | 76 |
| npm audit findings including build tooling | 16 | 0 after clean dependency install with lifecycle scripts disabled |

On the Linux development host, an initial geometry run took 2.115 s to import and 5.820 s total, including the project round trip and STL export. During concurrent packaging and browser tests a second run took 4.098 s and 8.520 s respectively. The additional native handoff and slice took 34.777 s under Wine. Node peak resident memory rose from 649 MiB to 1,785 MiB during that second run. This excludes the slicer process. The cube is highly tessellated and geometrically simple. These figures do not predict performance on complex scans.

## Comparison and remaining work

PrusaSlicer provides the underlying FDM engine. The regression compares Omega's transfer of geometry and tool settings to expected output, without measuring print quality or competing slicers' speed. Compared with Fusion's editable feature timeline, Blender's dense sculpting and dedicated resin workflows such as Lychee's, Omega still needs broader edit history, lower memory use during editing and validated machine files. Only four Prusa configurations exercise native slicing in the compatibility matrix. Two additional FDM profiles exercise simulation and two resin profiles exercise masks or contours and exposure timing. No printer was connected.

The overall engineering assessment moves from 7.2 to 7.4 out of 10. This is a subjective assessment of progress toward the requested scope. Large mesh handling and dependency hygiene improved. Physical print quality, real Windows installation, trusted signing and device coverage remain unverified.

## 1.3 review

The reference workflow is editing an earlier feature in Fusion or FreeCAD and recomputing subsequent geometry. Omega now replays up to 24 local Z operations after one base feature. Suppression, reorder, dimensions and project reload are covered. It still lacks arbitrary workplanes, cross-feature expressions and a general dependency graph. The overall subjective assessment moves from 7.4 to 7.5 out of 10.

The 79-test suite checks analytic cut and boss volumes in both orders. It reopens a pocketed STEP through occt-import-js, checks for a single mesh and compares its tessellated volume with the original within 2 mm³. A linked instance test raises a boss by 3 mm, checks the stacked part moves by 3 mm and inspects four layers of the rebuilt part. The browser workflow separately saves a suppressed feature, reopens it, reorders and re-enables it, then exports STEP. The printer matrix remains at eight software checks.

## 1.4 sculpting review

The comparison uses Blender's voxel remesh and normal-based sculpting as workflow references. Omega now offers voxel spacing, Inflate, Deflate, three falloff curves and front-face protection. Mesh editing remains limited to 100,000 triangles and 50,000 vertices. This CPU implementation does not provide GPU sculpting, persistent masks or multiresolution levels. The overall subjective rating moves from 7.5 to 7.7 out of 10.

The 84 tests include conversion of a dense 101,568-triangle STL to a sliceable editable mesh. At 2 mm spacing the default box, sphere and bushing retained 99.29%, 99.04% and 98.19% of their respective volumes. The remeshed bushing kept its bore at mid-height. The separate hollow-box test checks a closed floor, an internal void and a closed roof. Coarse remeshing visibly softens edges and can remove thin features. The result is intended for sculpting. Keep a CAD original for dimensional work.

### Reproducing the brush comparison

With dependencies installed, run these commands in a clean checkout using a POSIX shell.

```sh
git show d7814ce:tools.mjs > baseline-sculpt.mjs
node sculpt-benchmark.mjs baseline-sculpt.mjs
rm baseline-sculpt.mjs
```

The benchmark uses one warm-up and five measured Raise strokes per implementation, alternating execution order on the same 15,872-triangle sphere. Each stroke uses 128 samples spaced around the equator, radius 3 mm and strength 0.25. It checks the same oriented triangle coordinates after normalizing starting corners and triangle order. Timing excludes UI drawing, picking, worker messaging and the comparison itself. During concurrent packaging and browser testing the median fell from 597 ms to 193 ms. This measures one complete stroke calculation and does not establish a frame rate.

After the build and browser tests finished, the repeat run measured 418, 454, 314, 375 and 337 ms for 1.3 and 108, 122, 105, 89 and 107 ms for 1.4. The median fell from 375 ms to 107 ms, a 71% reduction. The bundled Windows slicer under Wine produced 184 layers from a voxel-remeshed box with an Inflate stroke. No hardware was connected.

## 1.5 native resin review

Omega uses the PrusaSlicer SLA engine for the SL1 and SL1S SPEED. The comparison with dedicated resin tools such as Lychee and CHITUBOX is limited to export workflow. Broader hardware coverage, independent island analysis, per-layer mask editing and physical validation are still missing. The subjective overall score moves from 7.7 to 7.9 out of 10.

The compatibility matrix now covers ten configurations. Four Prusa FDM configurations and two Prusa resin models exercise native slicing. Ender and Kobra exercise simulated motion. Mars and Saturn exercise layer previews and timing. These are software checks.

- Run `npm run test:printers -- /path/to/prusa-slicer` for both 20-layer resin plates and 160-layer branching support fixtures. The Windows 2.9.8 engine ran under Wine. The tests caught the engine's default material override resetting the fade count. Omega now supplies both settings and compares the archive against the requested count.
- Run `python resin_test.py /path/to/prusa-slicer` with Pillow installed. The test decodes every mask for an off-centre rectangle on each machine. It checks that the centre is within 0.1 mm of the intended placement and the last layer's width and depth are within 0.15 mm. It also damages an intermediate PNG and checks that Omega rejects the archive.
- In production the app checks model, display, exposure, supports, layer numbering, physical height and the PNG headers and chunk checksums. These checks do not detect every printability problem. The test files are synthetic and must not be printed.

## 1.6 printer server review

The comparison uses the file-transfer workflows of OctoPrint and Moonraker. Omega can request a status snapshot and transfer the current native FDM slice over a user-selected connection. It lacks device discovery, continuous telemetry, USB transport and hardware validation. The overall subjective rating moves from 7.9 to 8.0 out of 10.

The 96-test suite includes local HTTP simulators for both APIs, checks for disabled printing, rejection of redirects, invalid receipts, cancellation, stale slices and destination changes. No real printer server or printer was contacted. A separate browser workflow checks that editing a target or slice invalidates transfer controls and that closing the panel clears the key.

After building, run `node transfer-test.mjs /path/to/prusa-slicer` from the repository root for a local integration check. It runs a real slice, mocks Electron dialogs and routes the desktop handlers to an OctoPrint-compatible loopback fixture. The five-layer test file matched byte for byte on Linux and with the bundled Windows engine under Wine. Output sizes were 33,535 and 33,280 bytes respectively. The test does not establish compatibility with a specific live installation or its plugins.

## 1.7 motion review

The comparison uses the interference and joint-motion workflows of Fusion and SOLIDWORKS as references. The new viewer checks mesh intersections, contact and minimum-gap violations at discrete poses. Static mode checks all body pairs. Slide and hinge studies move a body or rigid group relative to the rest. The application does not solve a moving linkage, enforce joint limits or predict loads. The subjective overall rating moves from 8.0 to 8.1 out of 10.

The 105-test suite includes a shaft inside a bushing with intersecting bounds, an enclosed solid, face contact, a 0.2 mm gap, a local-axis slide and a rigid group. An analytic box sweep checks volumes and distances at 101 positions. A separate thin-obstacle case demonstrates why two clear endpoints cannot establish collision-free motion.

For the [lever fixture](examples/Lever-stop.omega3d), 37 poses at 5° increments produced nine overlaps from 70° to 110°. At 90° the volume of the 10 mm wide strip through a circular stop of radius 6 mm and height of engagement 6 mm is 624.565 mm³. The mesh calculation gave 624.127 mm³, a difference of about 0.07%. This result depends on tessellation and does not specify a tolerance for other shapes. Use `node --test motion.test.mjs` for geometry checks and `python motion_test.py` after building for playback, CSV and project immutability checks.

## 1.8 material preview and viewport review

Using Blender's material preview and Fusion's appearance workflow as references, the earlier editor offered a single shaded appearance. Material studio adds per-body physical materials, environment reflections, shadows, clear coat and transparent output. The shader fades simulated layers below pixel resolution to reduce aliasing. It remains a raster preview without path tracing, calibrated material measurements or texture painting. My subjective overall assessment moves from 8.1 to 8.2 out of 10. This does not establish production readiness.

Run `npm run benchmark:viewport` to compare fresh geometry plus measurements against reusing the same body on rotation. One Linux run on the default vase measured 10.03 ms fresh and 0.0054 ms cached per update (median of 50 after five warmups). This isolates CPU work and excludes drawing, bounds checks, UI and GPU upload. Changing shape dimensions still invalidates geometry. No hardware frame-rate claim follows from this test.

Run `node --test render.test.mjs` to check pose equivalence on all primitives, disposal, linked appearances, invalid settings and unchanged 3MF data. After building, `python render_test.py` checks Chromium rendering, PNG transparency and dimensions, binary STL equivalence, Undo, Redo, project reopening and Cancel. Software WebGL testing does not cover Windows graphics drivers.

## 1.9 printer library review

PrusaSlicer and OrcaSlicer provide model and nozzle selection alongside process and material profiles. Omega previously offered ten fixed selections. This version adds vendor search, nozzle lookup and a fit filter for the current assembly. The 1,012 additional presets cover 235 vendor model IDs and are limited to rectangular build-volume planning. They do not increase the number of machine-output integrations. My overall assessment moves from 8.2 to 8.3 out of 10. Firmware validation, exclusion zones and physical qualification remain substantial gaps.

Run `python build_catalog.py --check` after staging PrusaSlicer 2.9.8 to reproduce the metadata from the pinned vendor files. Run `python -m unittest test_build_catalog` for inheritance, invalid rectangles and negative origins. The generator skips unsupported shapes and incomplete profiles. It only retains the metadata needed for identification and geometry. Verify the data again when upgrading PrusaSlicer.

Run `node --test catalog.test.mjs` to check every preset with a centered 10 × 10 × 1 mm box, five calculated layers, first-layer paths, separate X/Y/Z violations, 3MF centering and rejection by both G-code entry points. These are internal consistency checks. They cannot establish whether the upstream dimensions match a particular printer. Run `python catalog_test.py` after building to test search, selection, Undo, reopening, preview and unavailable output controls.

## 1.10 sculpt responsiveness review

Using the pressure, symmetry and brush feedback workflows of Blender and ZBrush as references, I rate the sculpt workflow 7.0 before and 7.7 after this change. My overall assessment remains 8.3/10. Pressure support and cancellable commits improve control. Geometry deformation and topology refinement still run on the CPU, and pen hardware, Windows GPU drivers and commercial signing remain unverified.

The previous quick-release fallback repeated the operation synchronously. The worker now finishes the latest samples and discards superseded work before creating another preview mesh. The WebGL shader displays brush falloff, front-face filtering and mirrored influence. It approximates the current dab using visible normals. Mesh edits use the original surface and area-weighted normals.

Run `python stroke_benchmark.py` from a built checkout with Chromium and Playwright. The harness holds back the first worker message until after the release event. It measures elapsed time from capture to bubbling for a centre click on a default box with Raise and dynamic topology at 1 mm detail. On this Linux runner with software WebGL, median release handling across five trials after one warmup fell from 111 ms at 9fd04ef to 4.7 ms. This measures main-thread blocking during the event. Worker time and final redraw are excluded in the new implementation. It does not measure total time to a usable result.

Run `python stroke_test.py` to compare saved bodies after immediate release and a completed live preview, cancel both active and pending edits, exercise invalid strength, check shader errors, and compare simulated pen pressures. The Node suite verifies pressure scaling across all eight brushes with mirroring. Native slicing checks compare the layer counts of full and half-strength inflation.

## 1.11 print inspection review

The comparison uses Blender's 3D Print Toolbox for face inspection and dedicated resin slicers for cavity review. Version 1.10 reported edge and triangle defects but had no wall probe or cavity visualization. Version 1.11 adds a rotatable surface map, a Z clipping plane, shell classification and CSV samples. My subjective inspection assessment moves from 5.5 to 7.5 out of 10, and my overall assessment moves from 8.3 to 8.4. The remaining gaps include continuous thickness analysis, support-aware island detection, drainage simulation and hardware qualification.

The worker traces inward normals to the first exit from a closed manifold. For up to 12,000 faces it checks centroids and 4,096 area-distributed probes. Larger meshes up to 100,000 faces receive 16,384 area-distributed probes. Per-face colour reflects the shortest valid sampled path. The threshold and clip controls reuse those measurements. The count of thin samples is neither a surface area nor a count of unique defects.

Connected surface components with negative signed volume flag possible sealed cavities. This assumes consistent winding and manifold geometry. Positive components above the build plane flag floating shells. An open drain connects the two surfaces. These checks cannot evaluate suction, cross-body contact or support adequacy.

Run `node --test preflight.test.mjs` for the analytic checks. A 36 mm cube hollowed to 1 mm returned 1.000 mm, one sealed cavity and a 34 × 34 mm internal roof (1,156 mm²). A 4 mm drain removed the cavity flag. A cube rolled 30° above the bed gave 0, 1,296 and 2,592 mm² at cutoffs of 20°, 45° and 75°. A disconnected solid, coverage limits and invalid thresholds are also exercised. After building, run `python inspection_test.py` for clipping, live thresholds, sample export, unchanged project data and reopening on another body.

## 1.12 native resin mask review

UVtools provides a useful benchmark for layer-level defect review. Version 1.11 verified archive metadata, dimensions and PNG chunk checksums. Version 1.12 also reconstructs grayscale pixels, compares consecutive physical layers and locates unsupported connected components. My subjective resin inspection rating moves from 7.0 to 7.8 out of 10 and my overall assessment from 8.4 to 8.5. Automatic mask repair, exposure-specific thresholds, contact-strength analysis and physical qualification remain open.

The scanner resolves ZIP members in numbered order, decompresses batches capped at 32 MB of PNG data and retains only the previous decoded layer for comparison. Identical consecutive files skip redundant decoding. Foreground spans are joined across neighbouring rows with four-way connectivity. More than 250,000 spans in one layer stops the scan with a complexity error. Large, varying masks add processing time. The desktop verification loop yields between layers to let the main process handle other work.

Run `node --test islands.test.mjs` for PNG filter reversal, split data blocks, malformed rows, repeated and blank layers, connectivity and comparisons against a pixel flood fill on 200 seeded mask pairs. Run `python island_archive_test.py /path/to/prusa-slicer` to verify the layer, coordinates and area against Pillow and repeat with reversed ZIP member order. The synthetic fixture is unsuitable for printing.

A disconnected 4 × 4 mm shell starting at 1 mm with a 0.05 mm layer height appeared on layer 21. An independent decoder counted 7,223 exposed pixels on SL1 (16.126 mm²) and 6,400 on SL1S (16.000 mm²). The difference reflects rasterization. `python island_test.py /path/to/prusa-slicer` exercises the panel, CSV export and invalidation. The Windows slicer under Wine also produced a 160-layer SL1S support fixture with zero flagged regions or blank layers.

## 1.13 G-code review

Compared with PrusaSlicer and OrcaSlicer toolpath viewers, version 1.12 provided tower bounds and material statistics but no native layer replay. Version 1.13 adds layer navigation, per-tool extrusion colours, travel visibility, feed and heater summaries and selective command validation. My subjective FDM review assessment moves from 5.5 to 7.5 out of 10 and overall from 8.5 to 8.6. Firmware-specific motion, curved path geometry, volumetric flow and physical printer tests remain open.

The parser records position, extrusion mode, feed and active tool at layer boundaries. The desktop process retains the current text and index. Only the requested layer crosses the desktop bridge. Review is limited to 20,000 layers and preview to 100,000 linear segments per layer. Oversized layers show a preview error. Unsupported macros are outside the model. This is an advisory inspection of trusted slicer output.

Run `node --test path-review.test.mjs` for coordinate modes, checkpoint replay, shared heaters, invalid tool selection, temperature limits, motion bounds, comments and arc warnings. Run `python production_test.py /path/to/prusa-slicer` for the 100-layer browser fixture. Run `node transfer-test.mjs /path/to/prusa-slicer` after building for the mock desktop and local server test. It compares transferred bytes with the original file, checks access to the current layer and verifies that a synthetic 321 °C target clears save, preview and upload access. Never send these fixtures to hardware.

## 1.14 curved toolpath review

PrusaSlicer and OrcaSlicer are the reference workflows for generating and examining curved paths. In 1.13 a G2/G3 command only updated the endpoint. In 1.14 the user can request native fitting, highlight arcs, measure swept XY travel and check the entire curve against the bed and annotated purge reserve. My FDM review assessment moves from 7.5 to 8.0 out of 10. My overall assessment remains 8.6. The remaining gaps include firmware-level simulation, volumetric flow review and validation on physical machines.

The interpreter restores the selected plane and centre mode independently of the endpoint mode when jumping between layers. It computes the directed angular sweep and includes each traversed cardinal extremum. The viewer uses a maximum angular increment of 10 degrees and nominal chord deviation of 0.02 mm. The last segment lands on the commanded endpoint. Centre-defined arcs allow up to 0.005 mm radius mismatch for decimal rounding. Only single-turn G17 moves are supported. No claim is made about how a particular controller interpolates those moves.

Run `node --test path-review.test.mjs` for signed radii, full circles, modal state, clockwise and counterclockwise arcs, rejected inputs and cases where the arc crosses a boundary but both endpoints fit. The analytic bounds enclosed 501 independent sample points on each of 180 synthetic arcs. The native fixture uses a pair of 12 mm cylinders, five layers and a purge tower. Run `npm run test:native -- /path/to/prusa-slicer` to compare enabled and disabled fitting. The test compares G2/G3 counts with the parsed report and checks every layer's preview metadata.

The bundled Windows PrusaSlicer 2.9.8 run under Wine emitted 288 arcs (1,134 preview chords) and 73,784 bytes with fitting, versus zero arcs and 98,378 bytes without fitting. The roughly 25% size reduction applies to this fixture alone. The earlier Linux 2.8.1 run emitted 298 arcs for the same geometry. The viewer tests count the actual emitted arcs so version differences are visible.

## 1.15 volumetric flow review

The reference workflows are the volumetric flow displays in PrusaSlicer and OrcaSlicer. Version 1.14 showed feed and heater targets. Version 1.15 adds a flow heatmap, per-tool limits, layer peaks, G-code source lines and CSV. My subjective FDM review score moves from 8.0 to 8.4 out of 10. My overall assessment moves from 8.6 to 8.7. Physical melt capacity, pressure advance and acceleration remain unverified.

For each annotated depositing XY move, divide the positive E change times filament cross-sectional area by the duration at programmed feed. Volumetric E uses the E change directly. The path length combines straight or swept XY distance with the Z change. Each arc contributes one measurement regardless of display subdivisions. No filament multiplier is reapplied to emitted E values. Missing feed or diameter gives an unknown estimate. An M200 command invalidates the extrusion-unit assumption from that point. The graph preserves flags when multiple layers share one column. A single pixel or command peak should be checked in context before changing a profile.

Run `node --test path-review.test.mjs` for per-tool diameter, effective limits, absolute and relative extrusion, unknown inputs and helical rates. Run `python production_test.py /path/to/prusa-slicer` to check CSV, navigation, invalidation and the preview. The native test compares the highest rate with its preview segment and emitted source line and reconciles tool counts with layer counts. No test fixture should be printed.

The Windows 2.9.8 synthetic two-tool test under Wine reported 6.3992 mm³/s on layer 2, line 514, with a 5.5 mm³/s print setting. The separate 100-layer browser fixture flagged five commands, three on T0 and two on T1. These measurements describe the generated toolpaths, not the machine's sustainable output. The warning leaves the G-code unchanged.

## 1.16 · Local project recovery

Using Fusion's version history as a reference for finding, opening and recovering earlier work, my local recovery score rose from **4/10 to 8/10**. This is an engineering judgment, with two points each for failure isolation, integrity checks, history navigation, independent backups and recovery across devices. The old single draft supported basic reopening and manual export but could be deleted by a failed replacement. The new design scores 2, 2, 2, 2 and 0 respectively. It still depends on one local profile. The overall studio assessment remains **8.7/10** pending hardware qualification and broader CAD coverage.

Run `npm run build` and `python recovery_test.py` with Playwright and Chromium. The fixture uses a 6 MB padded project to isolate storage from geometry performance. It checks reopening, legacy migration, download, undoable restore, fallback after corruption, rapid changes, interrupted writes, unavailable storage and the 12-entry limit. Metadata and content share one IndexedDB transaction. Startup checks SHA-256 and the project schema before rebuilding. This detects accidental damage and does not authenticate the author. The browser test cannot verify the native Electron close prompt or durability during a physical power failure.

Chromium can cache storage grants. The quota test sets a one-byte limit before the app opens its database and verifies that the legacy draft is still available. A separate test aborts a replacement transaction on an existing 6 MB draft.

One Windows PrusaSlicer 2.9.8 run under Wine rejected line 305 of the two-cylinder toolpath with arc fitting disabled during G-code review. The original output was unavailable for analysis. The full rerun and six additional slices passed with the same validation enabled. The underlying cause remains open. Keep this build in testing.

## Post-1.16 source audit · G-code rejection diagnostics

A stress run of the Windows 2.9.8 slicer under Wine produced 60 accepted linear two-cylinder slices. Nine files measured 98,278 bytes and 51 measured 98,378 bytes. Identical inputs can give different output sizes. The sample did not reproduce the earlier line 305 error and cannot establish its cause or exclude future failures.

For a repeatable check, set the environment variable `OMEGA_LINEAR_RUNS` to an integer from 1 to 100 before running `npm run test:native -- /absolute/path/to/prusa-slicer`. It defaults to one. Each linear run uses the same two-tool fixture, checks that no arcs remain and reads every preview layer. Stop at the first rejection. Never send these synthetic jobs to a printer.

Against a diagnostic checklist of line, command, cause, location within the command and bounded context, I rate parameter error reporting **4/10 before and 9/10 after**. The column refers to the trimmed, uppercased command. The excerpt escapes unusual characters and excludes semicolon comments. Raw output is still discarded. The parser also rejects extra G or M words in reviewed motion, G92 and heater commands. This check covers a subset of G-code and cannot certify firmware behavior. The overall studio assessment remains 8.7/10.

## 1.16.1 · Windows package verification

Compared with a release process that tests the exact artifacts intended for distribution, I rate package verification **6/10 before and 8/10 after**. The earlier Windows script checked signatures and ran the packaged slicer with the source engine. It now also checks the packaged version, main entry and 20 resource files against the build, then runs native slicing with the extracted engine. The release script still needs validation on a Windows signing host. A clean install, upgrade, launch, print and uninstall cycle remains outstanding.

In a separate negative test, modifying one byte of the engine in a temporary archive stopped verification before launch. A simulated slicer supplied four malformed outputs to the extracted engine. It rejected a duplicate X value, a stacked movement after G90, a numbered emergency command and an emergency command after a carriage return in a comment. This complements the source parser tests. The resulting confidence applies to the tested cases only. Overall product assessment remains **8.7/10**.

## 1.17 · Inside mesh fillets

Using the variable fillets and coordinated corner blends in Fusion and SolidWorks as reference capabilities, I rate direct mesh filleting **5/10 before and 7/10 after**. This is a feature assessment. Previously the direct tool could only remove material from outside edges. It can now add a blend inside a corner, mix both operations and reject an inside blend whose added volume differs materially from the predicted polygonal wedge. Shared-vertex transitions, curved chains and reliable clearance over arbitrary meshes remain gaps. The overall studio rating stays **8.7/10**.

The test bracket is 20 mm high. In the XY plane its outline in millimetres is (0,0), (30,0), (30,10), (10,10), (tip,30), (0,30). For the straight inside edge and a 1 to 4 mm linear radius taper, the ideal added volume is 140 × (tan(h) − h) mm³ where h is half the angle between outward normals in radians. The polygonal result includes small chord errors.

| Tip X (mm) | Added volume (mm³) | Difference from circular blend |
| ---: | ---: | ---: |
| 5 | 16.608 | +0.64% |
| 10 | 30.169 | +0.42% |
| 15 | 52.349 | +0.28% |
| 20 | 84.271 | +0.19% |

The clearance check compares measured and predicted **polygonal** gain with a 0.5% tolerance and a 0.000001 mm³ absolute floor. This separate check cannot rule out local interference. The test suite also exercises an oversized 40 mm radius, opposite taper directions and equal additions and cuts in either order. Run `node --test cad.test.mjs` for geometry, `python fillet_test.py` after building for the editor, and `node verify-package.mjs` on a Windows build for the native slice. Test fixtures are for simulation only.

## 1.18 · Circular mesh fillets

Compared with selecting a complete circular edge in Fusion or SolidWorks, the direct mesh tool now handles a common class of cylindrical parts with one selection per loop. I rate direct mesh filleting **7/10 before and 7.7/10 after**. The overall studio assessment remains **8.7/10**. Irregular tessellations, open arcs, elliptical paths and shared-corner blends still require separate work.

The detector groups right-angle outside creases by cap plane, walks closed loops, then checks every vertex against equal angular spacing. It distinguishes rims from bore openings using the outward normals. The cutter sweeps a 24-segment quarter arc with the original loop's angular resolution. A measured volume change more than 1% away from the expected cut stops the operation. This check can miss local interference.

For the 64-sided bushing with a 36 mm outer diameter and 14 mm bore, four 1.5 mm blends removed 151.846 mm³. The reference value of 151.450 mm³ uses the original polygonal circumference geometry and an exact circular cross-section. For matched pairs of outside and bore fillets, the radial correction terms cancel. With n sides, outer radius R, bore radius B and fillet radius r, the four cuts remove 2 n sin(2π/n) (R+B) r² (1−π/4). The difference of +0.262% is consistent with chord approximation. This measurement describes the model before printing.

Run `node --test cad.test.mjs` for the detection, diameter, volume, off-centre hole and rejection checks. Run `python fillet_test.py` after building for loop selection, separate radii and undo. The packaged Windows engine under Wine generated 100 layers for the rounded bushing with nonempty toolpaths at layers 1, 50 and 100. The test configuration must never be printed.

## 1.19 · Three-edge corner blends

Using the constant-radius corner transitions available in Fusion and SolidWorks as a reference, I rate direct mesh filleting **7.7/10 before and 8.1/10 after**. The straight-edge tool now makes spherical transitions for a common box corner. Variable-radius junctions, nonorthogonal corners and general surface blends still need development. My overall studio assessment remains **8.7/10**.

For a 30 mm cube with 3 mm edge fillets, three independent cuts left a vertex 3.671095 mm from the intended sphere centre. The farthest sampled corner vertex after blending was 3.000001 mm from the centre. Vertex distances describe the tessellated mesh at its vertices. The flat triangle interiors deviate from the analytic sphere. With eight corners selected the rounded cube measured 26,338.078 mm³ versus an ideal 26,340.849 mm³, a −0.011% difference. Rotating the input about X and Y yielded 26,338.079 mm³.

The corner tool shares the quarter-arc subdivision count with each cylindrical edge. It checks the volume removed against the difference between an octant of three intersecting cylinders and a spherical octant, (2 − √2 − π/6) r³. The 5% tolerance applies to that small difference. It cannot establish global clearance or printability.

Run `node --test cad.test.mjs` for single-corner distances, opposing edge orientation, Euler characteristic, reverse selection order, rotation and invalid radii. Run `python fillet_test.py` after building to check the selection, oversize rejection, retry and undo. The packaged slicer check uses a 30 × 24 × 20 mm box and tests every layer for toolpaths.

On the 30 × 24 × 20 mm cuboid, volume error increases with radius at fixed angular resolution. The measured shortfall rose from 0.000032% at 0.1 mm to 0.0163% at 3 mm and 0.2316% at 9.99 mm. The regression checks six additional radii up to 9.99 mm against a 0.25% ceiling. At 10 mm the two ends meet and the tool rejects the request.

## 1.20 · Unequal corner radii

Using the variable blends in Fusion and SolidWorks as reference capabilities, I rate direct mesh filleting **8.1/10 before and 8.3/10 after**. Previously an unequal junction stopped the operation. The new optional transition handles three perpendicular convex edges by widening the smaller ends to a common spherical patch. This changes the radius near the junction. The result is a sampled mesh with no guarantee of exact surface tangency or curvature continuity. Oblique junctions and freeform blends remain open. The overall assessment stays **8.7/10**.

For a 30 mm cube with 1, 2 and 3 mm radii along the three axis directions, the calculation predicted 421.494 mm³ removed. The 12,960-triangle mesh removed 423.255 mm³, a +0.418% difference. The reference splits the cut into eight 3 mm corner regions and twelve edge spans. Each edge has an 18 mm middle section and two 3 mm transition regions. For a cubic transition from a to b using h(t) = 3t² − 2t³, the mean square radius is ab + 13(b−a)²/35. Multiply this by the transition length and (1 − π/4) to obtain the ideal volume removed from the straight edge.

The geometry suite checks both selection orders, unique directed edges with reverse partners, Euler characteristic, tapered ends and insufficient room. Browser checks exercise rejection before opt-in, retry, undo and redo. The native regression uses a 30 × 24 × 20 mm box with 1, 2 and 3 mm radii and checks every layer for toolpaths. All fixtures are for simulation.

## 1.21 · Fillet inspection

Using the preview-before-commit workflow in Fusion and SolidWorks as a reference, I rate fillet inspection **4/10 before and 8/10 after**. Earlier versions displayed selectable edges and supported Undo after committing. Both CAD and mesh fillets now have a shaded result, same-camera comparison, net volume change and explicit cancellation. Preview requires a button press and covers a single part. Linked instances and assembly constraints are resolved at commit. Overall studio assessment remains **8.7/10**.

Run `python preview_fillet_test.py` after `npm run build`. The 36 mm cube with eight corners rounded to 5 mm changed from 46,656 to 44,496.629 mm³ with 3,356 output triangles. The test independently recomputes volume from the saved vertices and indexed faces, compares cropped viewport pixels across view switches, checks cache invalidation and exercises cancellation and undo. The reported volume is based on triangle geometry and can be unreliable on open or inconsistently wound input.

The browser test counts geometry requests to ensure that committing a preview does not submit another job. The inside-bracket fixture in `fillet_test.py` confirms a +30.169 mm³ gain and checks that an individual radius edit clears the previous result.

## 1.22 · Whole-project fillet comparison

Using in-context assembly editing in Fusion and SolidWorks as a reference, I rate fillet inspection **8/10 before and 8.5/10 after**. The comparison now includes linked parts and solver-driven changes with a shared camera frame. A preview still requires a button press. Bounding boxes cannot establish exact interference or clearance. My overall assessment remains **8.7/10** pending broader CAD coverage and physical qualification.

The preview copies part records and constraint links before rebuilding. It shares read-only geometry with the viewport and uses one new mesh for all affected occurrences. A linked pair of 36 mm boxes with 5 mm blends showed a summed change of −4,318.741 mm³. The browser test checks this against twice the volume change computed from saved triangles at full precision. Summing the individually rounded display values would differ by 0.001 mm³.

Run `python preview_fillet_test.py` after building for linked geometry, view switching, cancellation, commit and undo. Run `node --test cad.test.mjs` for a constrained stack, changing loop clearance, an unreachable loop and a triangular prism whose rounded tip moves its side mate. The prism test compares the predicted shift against half the change in width and the final committed pose.

## 1.23.0 · Assembly fit during fillet preview

Fusion Interference and SOLIDWORKS Interference Detection are the reference workflows for identifying colliding components and measuring common volume. SOLIDWORKS Clearance Verification also provides a useful benchmark for checking separation. This is a feature comparison without timed competitor trials.

Fillet inspection improved from **8.5 to 8.8/10** by my assessment. A bounds warning previously left the user to distinguish nesting, touching and penetration. The preview now compares mesh intersections in both states, highlights affected parts and checks a requested gap. The linked-box browser fixture measured 2,592 → 1,995.4598 mm³. Tests also covered face contact, a 2 mm gap under a 3 mm requirement and a shaft moving from the centre of a bore into its wall.

Overall readiness remains **8.7/10**. Highlighting entire parts leaves the exact interference region to locate manually. The two poses cannot rule out collisions during motion. Printer simulations and a test certificate still leave hardware qualification and trusted Windows distribution open.

## 1.24.0 · Locate an intersection

The reference task from SOLIDWORKS Interference Detection is to locate the common volume inside an assembly. With 1.23 the operator saw two red parts and a numeric difference. With 1.24 the operator can isolate the pair and inspect the shared material in each pose. The first implementation retained the assembly colour legend during isolation. Review caught that mismatch and the revised readout identifies the pose, pair and corresponding volume.

Subjective fillet inspection score **8.8 → 9.0/10**. Overall readiness **8.7 → 8.7/10**. The box fixture verifies world placement and removal at contact. An independent triangle-volume calculation agrees with the kernel within 0.001 mm³ for two rotated test poses. This tolerance describes the fixture only. The view represents tessellated geometry, has a one-million-triangle cap per state and offers no automatic correction. No competitor timing or physical print trial was performed.

## 1.25.0 · Printer transfer and workflow comparison

The test case uses a synthetic XL job with two independent nozzles. The previous build allowed upload after a warning. The revised flow identifies the final positive targets, holds transfer before contacting the server and retains the local preview. Explicit shutdown of just the active tool cannot clear an earlier hot tool. Self-review also caught a regression in detecting extrusion after a zero target. The test suite now checks this separately.

Subjective heater review **7.0 → 8.5/10**. Overall engineering readiness **8.7 → 8.7/10**. A firmware macro can change heater state outside the model. No physical printer was connected.

### Choosing a tool for a print job

| Task | Reference tool | What Omega covers | Remaining decision |
| --- | --- | --- | --- |
| Design a dimensioned enclosure | [Fusion](https://www.autodesk.com/products/fusion/overview) | Constrained sketches, editable features, STEP import, fillet preview | Keep complex surface history in Fusion until equivalent rebuild tests pass. |
| Check a moving mechanism | [SOLIDWORKS](https://www.solidworks.com/product/solidworks-3d-cad) | Mates, loop checks, shared-volume display and sampled motion | Use a dedicated motion study for critical paths between samples. |
| Sculpt an organic model | [Blender](https://www.blender.org/features/sculpting/) | Pressure, mirrored brushes, topology changes and voxel remeshing | Blender has a deeper brush and multiresolution workflow. |
| Prepare filament production | [PrusaSlicer](https://www.prusa3d.com/page/prusaslicer_424/) | Bundled PrusaSlicer 2.9.8 engine, tool routing, costs and G-code checks | Omega depends on the same engine. No print quality advantage has been measured. |
| Tune a printer and filament | [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer) | Calibration shapes and flow review | Prefer OrcaSlicer for dedicated calibration sequences and broader profile workflows. |
| Prepare resin parts | [Lychee Slicer](https://lychee.mango3d.io/) | Supports, exposure settings, island checks and native SL1/SL1S output | Verify the specific printer format. Mars and Saturn checks are simulations. |

These are qualitative workflow comparisons. No matched timing, dimensional accuracy or print-failure trial was run against competitors. The planning catalogue contains 1,012 presets across 235 model IDs. Multiple configurations for one machine do not establish hardware coverage.

## 1.26.0 · Motion between sampled poses

The reference task from SOLIDWORKS collision detection is finding an obstruction while a component moves. A fixed grid missed a narrow obstacle between clear endpoints. The optional interval search now bounds rigid motion, probes uncertain intervals and adds a measured violation to the timeline. Sliding bounds expand only along the actual direction. A depth or work limit produces an unresolved interval.

Run `node --test motion.test.mjs` for the analytic checks. In 24 positions and alternating directions, the tests place a stop on and off each of a rotating arm’s circular path and a slide’s local axis. All 48 crossing and 48 separated cases matched. Separate tests cover a group rotating 270° into a stop, signed travel, sub-clearance gaps and an exact-threshold case that exhausts the budget. The browser fixture found 500 mm³ of overlap at 25 mm of a 50 mm slide despite both endpoints being clear.

Subjective motion inspection **7.5 → 8.5/10**. Overall readiness **8.7 → 8.7/10**. This is an obstruction search on rigid meshes with a bounded budget. One contact can mask later interference in that same interval. The test matrix does not measure performance against SOLIDWORKS or validate hardware.

## 1.27.0 · From contact to overlap

The reference workflow is finding where a moving assembly begins to interfere, as in a SOLIDWORKS collision study. In 1.26 a contact at an endpoint skipped the interval and a contact at its midpoint ended the search. Both cases can conceal penetration. In 1.27 the search examines both halves before going deeper, keeps looking beyond contact, and reuses a checked position to narrow one observed transition.

The slide demo has face contact at 10 mm. The browser showed 9.999847 to 10.000610 mm for the transition, with 500 mm³ shared at 25 mm. Tests also cover reverse travel, an initially overlapping assembly, continuing contact, and an analytical hinge. In the hinge test the corner first touches a wall at 45°. The independently calculated triangular cap crosses 0.000001 mm³ between 45.000687° and 45.001373°. The volume threshold explains why the transition follows the geometric contact.

Subjective motion inspection **8.5 → 8.8/10**. Overall readiness **8.7 → 8.7/10**. The reported interval brackets one assembly-wide change in overlap state. It cannot establish the earliest time of impact, identify every crossing or certify a manufactured mechanism. Check the returned span because large studies can exhaust the budget before refinement finishes.

A direct regression comparison ran the 1.26 motion module from commit `daede75` and the revised module against identical 10 mm cubes with a 0.5 mm minimum gap. One interval, both directions, initial centre separations of 10, 10.2, 30 and 30.2 mm, and travel of 40, 60 and 80 mm give 24 known crossings. Version 1.26 reported penetration in 8/24. Version 1.27 reported it in 24/24. This deliberately targets cases where a gap warning or face contact can mask an overlap. It is not a general detection rate.

## 1.28.0 · Dimensional compensation per FDM job

PrusaSlicer’s filament shrinkage settings and OrcaSlicer’s calibration workflows are the reference points. Omega previously offered a one-time resize of a selected unrotated part. Production now applies a measured XYZ scale after placement on temporary meshes. The same transformed bounds drive the bed preview and tower reservation. Export collects triangle counts during geometry creation, avoiding a second mesh build solely for tool metadata.

- A rotated 10 × 20 × 15 mm box with readings 19.8, 20.2 and 19.5 mm yielded 3MF vertices matching planned bounds to 0.00001 mm. Its source project was unchanged.
- A shared colour seam stayed coincident. An expanded plate exceeding the bed was rejected. Another expansion displaced the original purge tower reserve.
- For eight rotated shapes paired with a second colour, decompressed 3MF entries matched version 1.27.0 with correction off and with 20 mm on all three axes.
- Windows PrusaSlicer under Wine produced 105 layers at 0.2 mm for a 20 mm body corrected using a 19.05 mm Z reading. The browser test caught a disabled option sent as a null value. Omitting it when off restored the uncorrected slicing path.

Subjective dimensional calibration **6.5 → 8.0/10**. Overall readiness **8.7 → 8.7/10**. The feature supports native FDM jobs. It assumes a common proportional error across the plate and cannot infer material-specific offsets, mechanical backlash or cooling behaviour from a single test cube. These checks establish geometry and slicing behaviour. Printed dimensions require independent physical measurement.

## 1.29.0 · Extrusion multiplier trials

OrcaSlicer’s flow-ratio calibration is the reference task. Version 1.28 could display volumetric flow and change the speed limit. Comparing extrusion multipliers required preparing a separate model and profile. The current version generates a temporary test tile, changes a single tool relative to the trusted INI, records up to six results and lets the operator reuse a trial on the plate. Trials run one file at a time. A full batch of labelled tiles and automatic interpretation of the surface remain open.

The Windows PrusaSlicer 2.9.8 test under Wine used the synthetic two-tool fixture. A +2% change to Tool 2 brought its multiplier from 1.02 to 1.0404. Tool 1 stayed at 0.95. The G-code reviewer measured a peak volumetric flow ratio of 1.019941 across ten-layer tiles. These are calculated extrusion rates. No nozzle output or printed surface was measured.

The first browser review exposed a misleading zero-gram tower label and visible settings overridden by the tile. The revised panel hides those settings, reports no purge tower and restores the original pattern when returning to the plate. Tests cover invalid profiles, unexpected slicer metadata, trial selection, save names, upload confirmation and stale transfer tokens.

Subjective flow calibration **5.5 → 7.8/10**. Overall readiness **8.7 → 8.7/10**. Verifying the numerical multiplier cannot establish that two trials used the same material, temperature, machine or firmware configuration. An operator still needs to compare the physical tiles.

## 1.30.0 · Retraction distance trials

OrcaSlicer’s retraction test provides the comparison task of checking stringing across an open gap. In 1.29 Omega could only use the supplied retraction settings. Version 1.30 generates two posts for one distance per file and reuses a selected distance on the production plate. It does not vary settings by height or evaluate strands automatically.

The Windows PrusaSlicer 2.9.8 fixture under Wine used a printer value of 1.1 mm and a filament override of 0.75 mm on Tool 2. With +0.10 mm, the emitted override was 0.85 mm. A wipe divided some withdrawals across short moves, so the reviewer groups negative E changes until extrusion resumes. The test counted 190 matching groups across the post job. Reusing the setting on a two-tool plate produced seven matching groups and preserved Tool 1 at 0.95 mm. The separate browser trial inherited 0.8 mm from the printer and counted 248 matching groups at 0.9 mm.

Subjective retraction calibration **3.0 → 7.5/10**. Overall engineering readiness **8.7 → 8.7/10**. The evidence covers command generation and replay. G-code cannot establish real filament displacement, stringing severity or print reliability. The adjustment requires explicit lengths, millimetre-based extrusion and slicer-controlled retraction.

A sweep on the same relative-E profile illustrates why a single-line test is unreliable. The individual count checks each negative G1 extrusion delta in the print layers against the target within 0.001 mm. The grouped count uses the path reviewer. A grouped withdrawal can include several negative moves.

| Requested distance | Negative moves | Individual matches | Matching groups | Other groups |
| --- | ---: | ---: | ---: | ---: |
| 0.65 mm | 408 | 123 | 190 | 0 |
| 0.75 mm | 560 | 7 | 190 | 0 |
| 0.85 mm | 637 | 7 | 190 | 0 |

## 1.31.0 · Temperature tower

The comparison task from OrcaSlicer is evaluating the same bridge geometry at successive nozzle targets in a single print. Version 1.30 reported heater commands and shutdown state. Version 1.31 adds a three-section test with native PrusaSlicer layer scripts and checks the emitted commands while reviewing extrusion moves. Self-review added a diagram in print orientation, hid unrelated trial history and added the commanded target to layer review.

Windows PrusaSlicer under Wine emitted 160 layers using the synthetic XL fixture. The test recorded Tool 2 targets of 215, 205 and 195 °C on layers 11, 61 and 111. Independent browser coverage used 210, 200 and 190 °C. The mesh volume was checked against a rectangular block with three windows. Negative tests included a missing change, an excessive target, a conflicting command, a misplaced layer, an out-of-range base and missing shutdown. The unsupported spans can trigger slicer stability warnings. Review them before printing.

Subjective temperature calibration **3.0 → 7.5/10**. Overall engineering readiness **8.7 → 8.7/10**. The trial compares three targets at a fixed height and layer count. It cannot measure actual temperature, certify material limits or evaluate printed bridges automatically. The nonblocking commands allow thermal lag. No hardware or competitor print trial was conducted.

A separate Tool 1 run preserved an existing layer comment. A second run added a conflicting 212 °C command at layer 63 during the 205 °C section. The reviewer rejected the job at layer 63. The ordinary tower run returned PrusaSlicer's print stability warning. The synthetic fixture is for software testing only.

## 1.32 pressure advance review

[OrcaSlicer calibration](https://github.com/SoftFever/OrcaSlicer/wiki/Calibration) offers tower, line and pattern methods. Omega covers one corner tower on the MK4S with three settings. The operator can trace each band to the exported command and see where the startup value returns. Manual inspection is required.

The synthetic MK4S fixture under Wine produced 110 layers. The 0.035 s baseline and 0.005 s step yielded 0.030, 0.035 and 0.040 s, then 0.035 s at layer 101. Negative tests cover missing startup values, conflicting instructions, persistence commands, unsupported profiles and altered deposition settings. These checks measure file contents. They do not establish firmware behaviour or corner quality.

Subjective pressure calibration **2.5 → 7.0/10** for the addition of a verified single-model trial. Overall readiness **8.7 → 8.7/10**. A broader calibration score needs more firmware families, repeated physical prints and measured comparisons against the same material and machine.

## 1.32.1 heater review

The XL transfer check now uses heater state at each reviewed deposition move as well as at shutdown. Run `node --test --test-name-pattern="XL heater hold benchmark" path-review.test.mjs` to repeat the six-case check.

| Synthetic XL cases | 1.32.0 | 1.32.1 |
| --- | ---: | ---: |
| Missing positive nozzle target at deposition, upload held | 0/4 | 4/4 |
| Positive target on the active tool, upload allowed | 2/2 | 2/2 |

Both versions were replayed on the same inputs with explicit final shutdown. Cases include switching to an unheated second tool and setting a zero target with M104 or M109. Separate tests cover a later reheat, per-nozzle reporting, shared MMU hardware and an interrupted profile in desktop IPC.

Subjective heater review **7.5 → 8.3/10**. Overall readiness remains **8.7/10**. A positive command alone cannot establish that the nozzle reached a material-appropriate temperature. This benchmark measures software transfer decisions only.

## 1.33 coupled assembly clearances

The design goal is the dimension-driven rebuild familiar from Fusion and SOLIDWORKS. The comparison here measures Omega against an analytic solution. No competitor performance timings were used.

The four-box example fixes the first-to-third and first-to-fourth centre distances at √3528 mm and √8820 mm. Changing the final width by Δ changes the last horizontal span to s = 42 + Δ/2. In the upper solution, the third centre relative to the first is x = (5292 − s²)/(2s), z = √(3528 − x²). This gives an independent check on both driving clearances.

| Check | 1.32.1 | 1.33.0 |
| --- | ---: | ---: |
| Six end-block changes of ±2, ±6 and ±12 mm in original loop order | 0/6 | 6/6 |
| Same cases with reversed loop order | Unmeasured | 6/6 |

Run `node --test --test-name-pattern="coupled clearances" cad.test.mjs`. Both coordinates must agree within 0.000001 mm. The test reloads JSON and checks that a second rebuild leaves the result unchanged. The browser test opens the example, resizes to 42 mm, checks rollback at 300 mm and undoes the original resize.

Subjective assembly constraint score **7.8 → 8.4/10**. Overall readiness **8.7 → 8.7/10**. The joint solver uses local linearization with up to 24 damped steps and verifies the actual rebuilt positions. Dependent equations can still require the older 20-pass solver. Negative clearances and alternate branches can produce interfering geometry. Check interference separately after solving.

## 1.34 minimum mate clearance

The reference workflow is a bounded mate in mechanical CAD. Here the bound applies to the signed axial gap in a static rebuild. The test uses the four-part example from 1.33 with a 0.5 mm minimum on both drivers.

| End block width | Smallest driven gap in 1.33 (mm) | 1.34 outcome |
| ---: | ---: | --- |
| 24 | −14.8399 | Reject |
| 30 | −1.4942 | Reject |
| 34 | 3.8595 | Accept |
| 38 | 4.0349 | Accept |
| 42 | 0.3000 | Reject |
| 48 | −4.8750 | Reject |

Replayed the same input with 1.33 and 1.34. The previous build ignored the new field. Protected edits violating the limit rejected **0/4 → 4/4**, valid edits accepted **2/2 → 2/2**. In a separate single-loop test, the two roots were −4 and 16 mm. With a zero minimum, Omega selected 16 mm. Run `node --test cad.test.mjs` to check both scenarios.

Subjective assembly constraint score **8.4 → 8.6/10**. Overall readiness remains **8.7/10**. Multiple coupled branches, physical contact and collision-free trajectories remain outside this check.

## 1.35 project interference review

The workflow reference is SOLIDWORKS Interference Detection, specifically the ability to review an assembly independently of feature editing and isolate intersecting material. The benchmark compares Omega builds. No competing application was timed.

| Workflow | 1.34 | 1.35 |
| --- | --- | --- |
| All-pairs mesh comparison during a fillet preview | Yes | Yes |
| Standalone review of all current parts | No dedicated command | Available from Assemble |
| Export of all static pair results | Unavailable in fit panel | One row per pair |

The four-box case gives a 2 × 36 × 36 mm intersection, a contact and a 2 mm gap at a 3 mm threshold. Browser checks verify the 6-row export, isolation, project preservation, invalid input, reopening and subsequent fillet preview. With 50 separated or nearly separated boxes, the bounds test retained the only intersecting pair (1 and 50) and eliminated the other 1,224. Dense layouts can still require all 1,225 mesh tests. The review times out after 60 seconds and disables export if incomplete.

Subjective static interference workflow **7.4 → 8.6/10**. Overall readiness **8.7 → 8.7/10**. Intersection volumes below the 0.000001 mm³ tolerance can be classified as contact. The reviewer does not automatically reposition parts.

## 1.36 interference checks before committing an edit

The benchmark is the stop-on-collision interaction familiar from mechanical CAD, restricted here to the solved endpoint of an edit. The workflow previously required invoking interference review after an edit.

| Proposed edit | Solves within project limits | With overlap blocking enabled |
| --- | --- | --- |
| Interference, Box 4 X = 52 | Yes | Reject 1,296 mm³ new overlap |
| Interference, Box 4 X = 53 | Yes | Accept face contact |
| Interference, Box 3 X = −20 | Yes | Reject increase from 2,592 to 3,888 mm³ |
| Coupled clearances, Box 4 width = 48 | Yes | Reject 6,318 mm³ between parts 1 and 2 |
| Coupled clearances, gap from 4 to 3 = −1 | Yes | Reject three new overlaps |

Four problematic cases pass dimension validation. The optional check catches **4/4**. Run `python guard_test.py` after building to exercise the browser workflow including cancellation, simulated worker failure, undo and disabling the check. The geometry tests also cover a tilted shaft and a move where the total intersection volume decreases despite a new pair colliding.

Subjective static interference workflow **8.6 → 8.9/10**. Overall readiness **8.7 → 8.7/10**. Equal-volume changes in penetration location are allowed. Continuous motion, mesh approximation and edits outside the covered controls remain limitations.

## 1.37 straight travel

The reference task is stopping a rigid part during a straight move through another body, as in a CAD collision check. All benchmark moves start and end clear. The tests compare the existing endpoint check with the optional swept check in the same build.

| Case | Endpoint only | Straight travel |
| --- | ---: | ---: |
| 1 mm obstacle on X, Y or Z, both directions, four obstacle positions | 0/24 blocked | 24/24 blocked |
| Tangential passes at one part width | 24/24 allowed | 24/24 allowed |
| Passes with 0.1 mm spacing | 24/24 allowed | 24/24 allowed |

Run `node --test motion.test.mjs`. Tests also pass a cylinder and a hollow tube through a bushing in both pair orders. A centered path clears the opening. A 3 mm lateral offset causes a crossing. The browser test in `guard_test.py` compares the same X edit with straight travel enabled and disabled and exercises Drop to bed.

Relative displacement reduces each pair to a moving mesh and a fixed one. For convex primitives the swept solid is the hull of the endpoints. For two concave meshes, the hull checks filter candidates before a boundary triangle sweep tests individual prisms. The check holds an unresolved move after 3,000 candidate prism tests or a 60-second worker timeout. The volume tolerance is 0.000001 mm³. Small and nearly parallel features remain sensitive to precision.

Subjective straight-motion collision prevention **3.0 → 8.0/10**. Overall engineering readiness **8.7 → 8.7/10**. This adds protection for straight placement edits. Rotating linkages and toolhead motion need separate validation.

## 1.38 rotational interference

The reference workflow is stopping a CAD assembly edit when an intermediate angular position would intersect a stationary part. The results compare Omega modes using the same geometry. No competitor was timed.

| Test | Outcome |
| --- | --- |
| Intersections between clear endpoints | Endpoint check 0/24, rotation check 24/24 |
| Clear turns in the opposite direction | 24/24 accepted |
| Off-centre member crossing at 180°, 360°, −360° and 720° of requested travel | 4/4 blocked |
| Direct browser edit of example | 90° and 360° blocked, −90° allowed, undo verified |

Run `node --test motion.test.mjs` for the geometry cases. The bar sweeps past a 1 mm obstacle at 8°, 26°, 57° and 83° in both directions about each axis. The tests also cover a starting overlap, a touching surface and tilted assembly members.

The worker checks the solved pose against the requested rigid rotation. One revolution covers every pose of a longer turn about the same fixed axis. Disjoint projections along that axis skip an entire pair. For the remaining pairs, a point within radius R travels at most 2R sin(Δθ / 4) from the midpoint of an interval of angular width Δθ in radians. Gaps larger than that bound plus a numerical margin clear the interval. Otherwise Omega checks the two halves. It holds unresolved edits at 512 evaluations per pair, 4,096 per request, the numerical resolution limit or the 60-second timeout.

Subjective rotation prevention **3.0 → 7.9/10**. Overall engineering readiness **8.7 → 8.7/10**. The method can conservatively reject contact. It does not provide the earliest time of impact or validate general joint motion.

## 1.39 nozzle travel review

The reference task is reviewing potential travel interference in a native FDM toolpath preview. The comparison uses the same synthetic G-code in two Omega versions. A 20 mm path at Z 2 is crossed at X 21 through 32 mm by a travel at Z 1 or Z 2.5.

| Test | 1.38 | 1.39 |
| --- | ---: | ---: |
| Lower crossings held for review | 0/12 | 12/12 |
| Raised controls accepted | 12/12 | 12/12 |

Run `node --test --test-name-pattern="nozzle benchmark" path-review.test.mjs`. Additional tests cover height interpolation, vertical descents, collinear reversals, chronological ordering, arcs, budget limits and CSV line references. The desktop loopback test checks that a synthetic crossing from the Windows slicer is held before confirmation or file transfer.

The first pass indexes low travel chords in 8 mm XY cells. Jobs without candidates skip the second replay. Otherwise only earlier extrusion chords can flag each candidate. To bound cost, the check holds upload when incomplete at 100 flagged commands, over 200,000 cell references or over 5 million candidate visits. The thresholds are implementation limits.

Subjective nozzle travel review **2.0 → 6.5/10**. Overall engineering readiness **8.7 → 8.7/10**. This is a centreline screen. Volumetric deposition, printer-specific head geometry and physical qualification are still open.

## 1.40 nozzle opening and bead width

Compare the same low parallel moves in Omega 1.39 and 1.40. The synthetic profile uses a 0.4 mm opening and a 0.6 mm extrusion. Six offsets from 0.05 through 0.49 mm run on both sides of an 8 mm spatial grid boundary. The old check required the centrelines to intersect.

| Test | 1.39 | 1.40 |
| --- | ---: | ---: |
| Low off-centre passes held | 0/12 | 12/12 |
| Raised passes accepted | 12/12 | 12/12 |
| Wider gaps accepted | 12/12 | 12/12 |
| Tangent passes accepted | 2/2 | 2/2 |

Run `node --test --test-name-pattern="bead width benchmark" path-review.test.mjs`. Separate cases check dual nozzles, estimated widths and a rising move with a clear centreline and low side. The browser test checks the 0.25 mm witness and CSV fields. The review searches a clipped set of paired travel and extrusion positions so the height and XY conditions must hold together.

Subjective nozzle travel review **6.5 → 7.3/10**. Overall readiness **8.7 → 8.7/10**. The screen uses nominal geometry and cannot certify head clearance. Measured equipment envelopes and physical trials remain outstanding.

## 1.41 measured head clearance

[PrusaSlicer sequential printing](https://help.prusa3d.com/article/sequential-printing_124589) provides a reference for planning space around separate objects. Omega checks individual travel moves in the native sliced output. This comparison concerns workflow coverage. No competing slicer was timed or scored.

Run `node --test --test-name-pattern="housing" path-review.test.mjs`. With a 0.6 mm printed line and 0.4 mm nozzle, compare the same trace with the cylinder disabled and enabled (9 mm radius, 0.5 mm underside offset).

| Synthetic case | Result |
| --- | --- |
| Low passes at six distances on both sides, cylinder disabled | 0 of 12 held |
| Same passes, cylinder enabled | 12 of 12 held |
| At the vertical tolerance or raised above the print | 24 of 24 allowed |
| Radial tangency or wider gaps | 3 of 3 allowed |

The browser fixture checks required inputs, navigation and CSV coordinates. The transfer fixture injects a low pass into a disposable profile. Never print these fixtures.

Subjective low-travel review **7.3 → 7.8/10**. Overall readiness **8.7 → 8.7/10**. One shared cylinder cannot model an asymmetric carriage or moving gantry. Physical printer validation and trusted distribution signing remain open.

## 1.42 clearance while extruding

The [PrusaSlicer G-code viewer](https://help.prusa3d.com/article/prusaslicer-g-code-viewer_193152) is the reference for distinguishing travel from extrusion in a layer preview. Omega also associates each flagged movement with an earlier printed line. These results compare Omega versions only.

A horizontal bead at Z 2 mm is crossed at 12 positions by a move feeding filament between Y 6 and Y 18. Its tip starts at Z 2 and ends at Z 1. At the crossing it is 0.5 mm below the bead. The same fixture detected **0/12** in 1.41 and **12/12** in 1.42. In 1.42 all 24 level and rising controls passed. Independent cases cover an arc, a sloped move without earlier material, and a housing passing 4 mm beside a wall.

Run `node --test path-review.test.mjs` and `python nozzle_test.py`. The browser test checks move labels, layer navigation and CSV ordering. All collision fixtures are synthetic and unsafe to print.

Subjective clearance review **7.8 → 8.0/10**. Overall readiness **8.7 → 8.7/10**. This closes a gap during extrusion. It still relies on commanded coordinates, nominal widths and approximated curves. Real machine measurements and verified hardware runs remain necessary.

## 1.43 sculpt preview performance

Blender's local sculpt brushes and ZBrush's continuous stroke feedback are the workflow references. The timing comparison is between Omega builds on the same host. It measures the shape computation for a 128-sample equatorial stroke with a 3 mm radius, strength 0.25 and front-face protection enabled. It excludes rendering, worker messaging and dynamic topology.

| Brush on 15,872 triangles | 1.42 median | 1.43 median | Reduction |
| --- | ---: | ---: | ---: |
| Inflate | 212 ms | 108 ms | 49% |
| Smooth | 207 ms | 107 ms | 48% |
| Raise | 132 ms | 92 ms | 30% |

The harness alternates execution order, discards one warm-up pair and takes the median of five pairs. It checks every pair for identical oriented triangles after normalizing face order and cyclic corner order. Run from a clean checkout with a spare filename for the old module.

```sh
git show 58fb349:tools.mjs > baseline-sculpt.mjs
for brush in Inflate Smooth Raise; do
  node sculpt-benchmark.mjs baseline-sculpt.mjs "$brush" front
done
node sculpt-benchmark.mjs baseline-sculpt.mjs Smooth front dense
```

The optimized path visits the mesh but skips unrelated triangles when calculating normals and one-ring averages. Each selected vertex looks up its rounded position once during setup. Accumulation preserves face order and includes adjacent vertices outside the brush region. The regression in `model.test.mjs` compares local and expanded bounds on mirrored, pressure-sensitive strokes.

On 63,488 triangles, Smooth took 2,460 ms before and 1,085 ms after (56% lower median). These larger runs overlapped other validation work and varied widely. The optimized range was 624–1,536 ms, so dense edits still have visible delays. All six pairs matched geometrically.

Subjective sculpt workflow **7.7 → 8.0/10**. Overall readiness **8.7 → 8.7/10**. The measurements support faster CPU computation. They do not establish interactive frame rates or GPU deformation.

## 1.44 GPU sculpt preview

Blender and ZBrush provide the workflow reference for seeing a surface respond during a stroke. In 1.43 a paused worker left only the cursor and footprint moving. In 1.44 a vertex shader computes provisional positions for Raise, Carve, Flatten, Crease and Pinch from up to 128 input samples. A bounding box skips the nearest-sample search outside each stroke region. The worker remains authoritative for validation and commit.

Run `npm run build`, then `python gpu_test.py` and `python stroke_test.py` in an environment with Playwright and Chromium. The first test delays the initial worker request, compares canvas captures, releases the request and checks the full saved part data. All five brushes produced identical committed parts with the option enabled and disabled. It also checks cancellation, undo, mirrored strokes and disabled controls for front filtering, dynamic topology and neighborhood brushes. The second test covers pen pressure and release during meshing.

| Fixed-topology preview | 1.43 | 1.44 |
| --- | ---: | ---: |
| Brushes with shader deformation before the worker replies | 0 of 8 | 5 of 8 |
| Subjective sculpt workflow | 8.0/10 | 8.3/10 |
| Overall readiness | 8.7/10 | 8.7/10 |

These are functional tests under Chromium SwiftShader. A canvas change establishes a visible response. It does not measure hardware frame rates or prove every provisional position equals the final mesh. The renderer uses flat shading during the provisional stage. Large strokes can still be expensive and final geometry processing remains on the CPU.

## 1.45 surface-aware sculpt previews

Blender's Inflate and Smooth brushes are workflow references for direct manipulation along a surface and local smoothing. This comparison tracks functional coverage in Omega. No competitor timing was measured.

| Fixed topology | 1.44 | 1.45 |
| --- | ---: | ---: |
| Brushes with provisional vertex deformation | 5/8 | 8/8 |
| Brushes eligible with front filtering | 0/8 | 8/8 |
| GPU-on and GPU-off saved parts compared successfully | 5 | 8 |
| Subjective sculpt workflow | 8.3/10 | 8.5/10 |
| Overall readiness | 8.7/10 | 8.7/10 |

Run `node --test render.test.mjs` for the indexed and split octahedron reference. Each vertex has a unit outward normal and four neighbors whose mean is the origin. The sphere test checks finite data, rigid reuse and invalidation on resize. Two three-component float fields add 24 bytes per displayed vertex in CPU arrays before upload. Temporary CPU memory for the neighborhood calculation is additional.

Run `npm run build` and `python gpu_test.py` with Chromium and Playwright. The test holds the worker, compares canvas captures and checks committed project parts with GPU preview toggled. It exercises front filtering on Inflate, Smooth and Raise, mirrored strokes, cancellation, undo and the dynamic-topology fallback. Software WebGL verifies shader behavior here. No physical GPU frame rate is claimed.

Surface fields use area-weighted triangle normals and one outgoing neighbor per incident oriented face. Matching rounded positions bridges display seams. Boundaries, nearly coincident shells and triangulation changes during validation can affect the final result. Dynamic remeshing and final commits remain worker operations.

## 1.46 dynamic topology

Blender's Dyntopo is the reference for adding local detail under a stroke. Omega subdivides long edges and splits neighboring faces to preserve a closed surface. It does not collapse short edges during the stroke. This benchmark compares the same operation in two Omega versions.

The new worker groups brush samples into a tree of bounding boxes. It skips triangles whose edges are already short enough, rejects disjoint sample groups and applies the original closest-point test to the remaining candidates. Shared edge splits keep the original face order. The worker writes final positions and indices directly into typed arrays.

| Stroke on a 40 mm cube | 1.45 median | 1.46 median | Faces |
| --- | ---: | ---: | ---: |
| Single dab | 31.66 ms | 28.25 ms | 7,156 |
| Circular path, 128 samples | 157.65 ms | 10.92 ms | 11,412 |

The input has 6,912 triangles, radius 2 mm and target edge length 0.8 mm. The script alternates execution order, discards one warm-up pair, takes five timings per version and compares every vertex and triangle index. The table measures subdivision before running other checks. In a second run overlapping packaging and browser tests, the long stroke took 573.63 and 73.31 ms respectively. Load affects both absolute time and speedup.

Run from a clean checkout with a spare filename for the baseline module.

```sh
git show 2f21452:topology.mjs > baseline-topology.mjs
node topology-benchmark.mjs baseline-topology.mjs
```

The additional 24 cases matched exactly across indexed and split cubes, spheres and tori. Node tests cover tangency on the face interior, a 0.0001 mm miss, mirrored corners, closed edges, area conservation and the 100,000-face limit. Full brush latency also includes deformation, validation, worker communication and drawing.

Subjective sculpt workflow **8.5 → 8.6/10**. Overall readiness **8.7 → 8.7/10**. The improvement applies to CPU subdivision. Physical GPU and printer qualification remain open.

## 1.47 sketch constraint review

Fusion and FreeCAD provide workflow references for distinguishing constrained sketches from profiles that can still move. Omega 1.46 reported a solved profile for both. Version 1.47 displays a local freedom count, affected axes and up to three locally dependent rules. The analysis operates on solved coordinates without modifying the sketch or adding constraints.

| Default sketch edit | Expected local behavior | Observed |
| --- | --- | --- |
| No edits | No movement | 0 |
| Clear AB length | B and C move together in X | 1 |
| Also pin C | No movement | 0 |
| Clear every rule and length, retain A | Four vertices move independently | 8 |
| Add AC horizontal offset of 64 mm to the original | No new restriction | Dimension 1 dependent |
| Change that offset to 70 mm | Solver conflict | AB, BC and Dimension 1 identified |

Run `node --test cad.test.mjs` and `python design_test.py` after building. Additional cases cover absolute directions, relative turns, parallel and equal edges, signed offsets, point distances, fixed anchors and preservation of the draft after failure. A 20-vertex polygon with 40 distance dimensions retains one rotation around the first anchor. Pinning a second point removes that motion.

The count is the number of unpinned coordinates minus the rank of the normalized constraint Jacobian. Two orthogonalization passes use a relative threshold of 1e-7. A coordinate is marked movable if its unit direction has a component outside the row space. This is a first-order estimate. Singular configurations may have apparent freedoms that do not extend to finite motion. Dependency labels depend on row order. Conflict hints rank final-pass corrections and cannot distinguish all inconsistent systems from slow convergence.

Subjective sketch diagnostics **4.0 → 7.8/10**. Overall readiness **8.7 → 8.7/10**. The review improves diagnosis without changing the projection solver's convergence limits.

## 1.48 coupled sketch solving

Using dimension-driven sketch editing in Fusion and FreeCAD as workflow references, this test compares two Omega builds on the same near-flat profiles. It does not measure competitor performance.

The base endpoints are pinned at (0, 0) and (100, 0) mm. Start the apex at (50, ±10) and constrain both side lengths to the hypotenuse of 50 mm and the target height. Test 0.1, 0.2, 0.5, 1, 2 and 3 mm on both sides. The acceptance condition is an apex within 0.0000001 mm of the target, unchanged anchors and unchanged input data.

| Regression | 1.47 | 1.48 |
| --- | ---: | ---: |
| Correct shallow triangle solutions | 0/12 | 12/12 |
| Impossible side pairs of 45 mm and 49.99 mm rejected | 2/2 | 2/2 |

Run `node --test cad.test.mjs` and `python design_test.py` after building. A mixed point-distance and edge-length case extrudes the 2 mm example to 12 mm. Its volume is 1,200 mm³ within 0.01 mm³ and it has zero boundary edges. Other controls reject exactly flat triangles and incompatible vertical offsets. The browser test applies the dimensions and saves the rebuilt feature.

The existing 600 projection passes remain the first attempt. If they stall, a damped least-squares solve uses the same coordinate derivatives as the freedom review. It excludes anchors, tries up to 40 steps, accepts decreasing residuals and checks the original constraints again. Length-weighted angular errors preserve the distinction between directed and undirected constraints. A local solver can still stall, encounter singularities or choose another valid branch.

Subjective sketch solving **7.0 → 7.7/10** for this workflow. Overall readiness **8.7 → 8.7/10**. The shallow profile cases are a targeted regression set. They do not establish general CAD parity.

## 1.49 coincident starting points

The workflow reference is a dimension-driven sketch in Fusion or FreeCAD. The comparison below uses Omega builds only. A positive distance does not define a unique direction at coincidence. Version 1.49 defers that projection while other rules separate the points. If the direction remains undefined, the editor identifies the affected dimension and offers a starting angle.

Use `node --test cad.test.mjs` and `python design_test.py` after building. The regression places A and B at the origin and C at (−y, x). It tests both permutations of 3 and 4 mm with all four sign combinations and a 5 mm distance in all six dimension orders. The tolerance for the solved B position is 0.000001 mm.

| Correct solutions | 1.48 | 1.49 |
| --- | ---: | ---: |
| Distance listed first | 0/16 | 16/16 |
| An offset listed first | 32/32 | 32/32 |
| Total | 32/48 | 48/48 |

The browser test places C at (0, −25) from a pinned A and confirms that one degree of freedom remains. Tests also check reversed anchors, midpoint preservation, invalid inputs, two pinned endpoints and incompatible offsets.

Subjective handling of coincident endpoints **4.0 → 8.0/10**. Overall readiness **8.7 → 8.7/10**. The test covers consistent signed offsets. Other nonlinear systems can have multiple solutions or fail to converge. The start angle changes draft coordinates and is not saved as a constraint.

## 1.50 sketch vertex editing

The reference workflow is editing a constrained polygon in a parametric modeler such as Fusion or FreeCAD. An unrelated dimension should retain its endpoints when the polygon is renumbered. This regression compares Omega versions only.

Delete each vertex individually from a fresh default five-point sketch. Solve and compare every remaining position with the original list minus the deleted vertex. Version 1.49 kept a rule on the edge entering the deleted point, even though the replacement edge had different endpoints.

| Result | 1.49 | 1.50 |
| --- | ---: | ---: |
| Original surviving coordinates preserved | 1/5 | 5/5 |
| Unexpected coordinate change | 1/5 (24 mm) | 0/5 |
| Intersection or unresolved constraints | 3/5 | 0/5 |
| Edges available for insertion | Closing edge | Any edge |

Run `node --test cad.test.mjs` for deletion, insertion, dimension remapping, references across the closing edge and the solid volume check. Fifty combinations vary the edit type, vertex index and referenced edge. The extrusion test compares each result against the polygon area times the extrusion height, allowing 0.01 mm³. Run `python design_test.py` after building to exercise insertion on AB, the cleared-rule list, one-step restoration and CAD export.

Subjective sketch vertex editing **4.5 → 8.0/10**. Overall readiness **8.7 → 8.7/10**. The restoration snapshot covers the latest vertex edit only. A concave or narrow profile may require repositioning the inserted vertex before extrusion.

## Windows release checks after 1.50.0

This build-tool update leaves the application version and preview binaries unchanged. The reference is Microsoft's [Get-AuthenticodeSignature](https://learn.microsoft.com/powershell/module/microsoft.powershell.security/get-authenticodesignature) plus an independently approved certificate fingerprint. The earlier script checked the host trust result and timestamp but accepted any signer meeting those conditions.

| Check | Previous script | Updated script |
| --- | --- | --- |
| Valid signature and timestamp on app and installer | Required | Required |
| Approved SHA-256 certificate fingerprint on both binaries | Unchecked | Required |
| Self-issued or local preview certificate | Relied on host trust and timestamp | Explicit rejection |
| Installer, application, ASAR and slicer unchanged across tests | Unchecked | Four SHA-256 comparisons |
| Publishing during packaging | Builder defaults | Explicitly disabled |
| Recheck before acceptance | Installer checksum only | Signature, publisher, version and file checks |

PowerShell 7.4.19 on Linux passed positive fixtures and 25 rejection cases. Independently, the actual 1.50.0 public preview certificate was rejected with simulated valid status and timestamp. The preview checksum was unchanged. These tests exercise policy logic. They cannot verify Windows trust, timestamp service behavior, signing-provider integration or installation. A private trust root could still produce a locally valid signature. Approval of the certificate and clean-host acceptance matter.

Subjective release verification **5.5 → 7.5/10**. Overall readiness **8.7 → 8.7/10**. Commercial signing and physical acceptance are still open.

## 1.50.0 printer evidence review

[Recorded software checks](docs/printer-checks-1.50.0.json) used the packaged Windows PrusaSlicer executable under Wine. Compare Omega with [PrusaSlicer](https://www.prusa3d.com/page/prusaslicer_424/) for printer profiles and [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer) for calibration workflows. Omega uses PrusaSlicer for native output. Passing these fixtures demonstrates integration and inspection, with no independent print quality comparison.

| Measure | Baseline | Updated |
| --- | ---: | ---: |
| Presets with saved structured evidence | 0 | 10 |
| Positive FDM fixtures without upload holds | 6/8 | 8/8 |
| Deliberate incomplete XL shutdowns tested and held | 0 | 2/2 |
| Physical printer trials | 0 | 0 |

The original XL synthetic end sequence switched off only the selected tool. The updated positive fixtures explicitly switch off each tool. The earlier sequence remains a negative control. Shipped profiles and upload rules are unchanged. The supported and plain resin fixtures passed all four mask checks.

Subjective evidence quality rose from 5.5 to 8.0 out of 10 for reproducibility, negative controls and release traceability. Overall readiness stays at 8.7 out of 10. A 9.5 rating needs independent Windows installation and trust checks plus measured print results. For each machine record firmware, material, profile and output hashes, observed shutdown, dimensional error and repeatability using reviewed production settings. Never print these synthetic tests.

### Release evidence recheck

The earlier verifier counted distinct printers and jobs. A substituted model or a changed final heater target could pass when the accompanying hash was regenerated. The shared fixture policy now checks the specific machines and job results during generation and independent verification. Fifteen altered reports exercise the policy, including missing pressure restoration, duplicate heaters and missing resin mask evidence. Two additional PowerShell cases check the integration. A fresh packaged slicer run under Wine matched the reference for six native profiles and four preview-only configurations.

Subjective evidence quality rose from 8.0 to 8.5 out of 10. The reference detects regression against the reviewed fixtures. It cannot establish physical printer behavior or authenticate an untrusted checkout.

## 1.51 heater review

Replay of nine synthetic jobs against the 1.50 parser produced zero upload holds for unsupported heater commands. The 1.51 parser held all nine. Tests cover preset selectors on four temperature commands, chamber heating and waits, standby tool temperatures and Klipper heater commands. Plain firmware retractions and commented commands still pass. Two thousand repeated chamber commands yield one diagnostic with the first source line.

These tests measure detection of selected syntax. They do not establish firmware behavior. The conservative check may hold valid profile-specific commands, and unknown macros can still change temperatures. Subjective heater review coverage improved from 7.5 to 8.5 out of 10. Overall readiness stays at 8.7 pending hardware and Windows qualification.

## 1.52 cold extrusion review

The first ten regression tests were replayed against the previous parser. Nine failed on 1.51 and all ten passed on 1.52. Four exposed low positive targets, four covered M302 changes and one checked a shared nozzle. The remaining test confirmed standby travel, safe M302 forms and the inclusive 170 °C boundary. Additional tests check circular deposition and every combination of 169 and 170 °C for five XL tools. The expected holds matched the exact affected tools in all 32 cases.

Heater review coverage increased from 8.5 to 8.8 out of 10 by subjective assessment. The software screen cannot verify actual temperature, manufacturer material limits or custom startup behavior. Overall readiness remains 8.7 out of 10 pending independent qualification.

## 1.53 profile validation

The 1.52 parser accepted 14 malformed or incompatible FDM configurations in a focused regression set. The 1.53 parser rejects all 14. Positive controls preserve decimal formatting, Windows line endings, a UTF-8 byte order mark, shared MMU nozzle values written with different precision and independent XL nozzle sizes. Compatibility checks now inject six invalid settings per native FDM configuration, alongside the existing wrong-model check.

Subjective profile validation increased from 7.0 to 8.5 out of 10. Matching an exported profile to expected geometry and slot count cannot verify installed hardware or the material-specific layer range. Overall readiness remains 8.7 out of 10.

## 1.54 mixed nozzle layer review

Nine invalid profile cases reached executable lookup under 1.53. All nine are rejected before launching the slicer under 1.54. Cases include oversized nominal and first layers, invalid percentages, nonpositive heights and incompatible per-tool limits. The same review passed all 31 nonempty tool selections on a synthetic five-nozzle configuration. Tests also cover parked nozzles, support and interface assignments, rafts and recalculation of percentage first layers after an override.

Subjective profile validation improved from 8.5 to 8.8 out of 10. This preflight compares requested settings against declared limits. It cannot determine installed hardware, actual layer participation or every automatic slicer decision. Overall readiness stays at 8.7 pending hardware and Windows qualification.

## 1.54 physical trial tooling

Previously, the automated report ended at synthetic checks. The optional Windows trial workflow adds a separate pre-trial baseline, hashes of the build and print inputs, per-attempt shutdown observations, and per-axis accuracy and repeatability calculations. Twenty-one synthetic tests cover evidence handling and arithmetic. No physical printer was used. The Windows wrapper requires the trusted publisher check at preparation and review.

Subjective traceability for physical trials rose from 3 to 7 out of 10. Records are unsigned and rely on operator observations. Overall readiness stays at 8.7 out of 10 pending independent Windows and hardware results.

### Trial job content review

Schema 1 trial records accepted a nonempty placeholder with the expected filename. Schema 2 checks the bytes used for the job digest and records inspection results. Twelve additional regression tests cover placeholders, mismatched settings, missing deposition, heater holds and effective first layer height. Under Wine, all seven single-tool and multicolour filament fixtures and all four native resin archives passed content inspection. Two deliberately incomplete XL shutdown jobs were rejected. The separate pressure trial was excluded from this comparison.

Subjective trial traceability rose from 7.0 to 8.0 out of 10. Matching settings and reviewing commands or masks do not prove geometry identity, print success or hardware safety. Overall readiness remains 8.7 out of 10.

## 1.55 filament model dimensions

The earlier recorder accepted an annotated filament job even if the model size differed from the trial plan. The new tests reject independent X, Y and top Z mismatches, missing model annotations and a wrong-size job with an otherwise matching profile. Further cases verify exclusion of non-model paths and analytical arc extrema. Seven packaged slicer fixtures passed the coarse check under Wine. They covered four 12 × 12 × 1 mm single-tool jobs and three multi-tool layouts spanning 34 or 100 mm along X.

The check estimates the combined envelope, including toolpath width. It does not compare geometry or establish physical tolerances. Subjective trial traceability improved from 8.0 to 8.3 out of 10. Overall readiness stays at 8.7 pending independent printer and trusted Windows tests.

## 1.56 resin mask dimensions

The previous physical trial check compared height and exposure while missing X and Y mismatches. The updated scan reuses foreground pixel runs for both island detection and dimension estimates. A cached mask crossing the 7 mm support elevation still contributes to the result. Rectangular test geometry replaces the square resin fixture to expose axis errors.

| Packaged slicer under Wine | Planned X × Y | Plain mask | With supports, above 7 mm |
| --- | --- | --- | --- |
| SL1 | 12 × 8 mm | 12.0015 × 8.0325 mm | 12.0015 × 8.0325 mm |
| SL1S SPEED | 12 × 8 mm | 12 × 8 mm | 12 × 8 mm |

All four digital masks met the two-pixel limit on each axis. The release check rejects missing spans or transposed axes. This cannot measure cured parts, separate support tips from model pixels or distinguish shapes sharing the same envelope. Subjective trial traceability rose from 8.3 to 8.5 out of 10. Overall readiness remains 8.7 pending physical and trusted Windows validation.

### Windows installation file audit

The previous verifier checked four named build files and did not inspect an installed tree. The new verifier also inventories every staged application file. A Linux comparison of the 1.56 preview and an independent copy matched 1,195 files. Changing the copied slicer executable caused rejection. Tests cover missing DLLs, altered profiles, extra files, nested paths, symbolic links and an absent uninstaller. PowerShell tests used simulated signatures and rejected a wrong publisher for either installed executable.

Subjective file verification coverage improved from 5.5 to 8.5 out of 10. No native Windows install, upgrade, uninstall or trusted signing was performed. Overall readiness remains 8.7 out of 10.

### Preview installer extraction and lifecycle

The previous unsigned NSIS block comparison established that each expected content digest was present. An independent 7-Zip 25.01 extraction of the 1.56 test-signed preview matched 1,195 application paths and digests plus two installer components. The 1.55 and 1.56 archive listings had the same 1,197 names. Six offline tests include renames, swapped content and duplicate file contents at different paths.

The 32-bit NSIS launcher did not start on the Linux host under Wine. The new Windows Sandbox lifecycle script passed parsing and the unsupported-host rejection check only. Installation, upgrade, shortcuts, registry behavior, project preservation and uninstallation remain unverified. Subjective preview package verification increased from 8.0 to 8.5 out of 10. Overall readiness remains 8.7.

### Native Windows preview lifecycle

[Windows Server 2025 run 52368577185](https://github.com/pastemedia/Omega-3D-Print-Studio/actions/runs/52368577185) installed a test-signed 1.55.0 preview, upgraded to 1.56.0 and uninstalled it. Both installations passed registry and shortcut checks. All 1,193 files matched the Windows runner's staged files after upgrade. Both project copies survived upgrade and removal. The earlier Linux-staged preview had 1,195 files. These are separate builds with separate inventories.

The same run passed 392 Node tests, nine Python tests, 36 negative release-policy cases and ten printer software checks. The ephemeral self-signed certificate demonstrates packaging behavior only. Windows publisher trust, real printer operation and measured accuracy require independent evidence.

### Five-tool slicing in 1.57

[Windows run 52369513921](https://github.com/pastemedia/Omega-3D-Print-Studio/actions/runs/52369513921) stopped when the five-tool XL fixture produced a non-finite X coordinate during a wipe-tower move. Omega rejected the file. The fixture had one offset for five tools. [PrusaSlicer 2.9.8 indexes offsets by tool](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.8/src/libslic3r/GCode/WipeTowerIntegration.cpp#L208-L217), which makes this mismatch a plausible cause.

After normalizing the temporary configuration, 20 consecutive Wine runs returned all five offsets and 20 changes per job. Ten jobs with incomplete shutdowns each produced four upload blocks. The ten with full shutdowns produced none. These synthetic trials test tool changes and shutdown review. They cannot establish physical nozzle alignment or prove the intermittent failure is impossible.

Repeat the synthetic stress test with `node stress-xl.mjs "<path to prusa-slicer-console.exe>"` using PrusaSlicer 2.9.8. Each row reports the iteration, tool changes and upload blocks. Keep these fixtures off production hardware.

### Windows acceptance in 1.57

[Windows Server 2025 run 52370550172](https://github.com/pastemedia/Omega-3D-Print-Studio/actions/runs/52370550172) passed 402 Node tests, nine Python tests, 36 rejection cases and ten synthetic printer checks. After the 1.56 to 1.57 upgrade all 1,193 files matched the Windows staging tree. With the renderer offline, the installed app loaded two parts, exported a 24-triangle binary STL and generated a layer preview. The installed native slicer passed separately. Both project copies survived removal.

My release readiness estimate rose from 8.7 to 9.0 out of 10 based on the installed workflow and the five-tool regression coverage. This is a judgment, not a measured print-quality score. The runner used software graphics and temporary test signing. For 9.5, verify the publisher signature on a clean Windows desktop, exercise hardware graphics and measure physical FDM and resin prints against reference slicers using the same machines and materials.

### Distinguishing software rendering from a hardware trial

Build with `npm run build` and run `python gpu_test.py` for the software control. To test a local desktop with a GPU, run `python gpu_test.py --hardware` from a visible session with Playwright Chromium installed. Use `--browser "C:\path\to\chrome.exe"` to select a compatible Chromium executable. The hardware mode leaves renderer selection to the browser. Keep the printed JSON and final result together.

The probe reads the live WebGL 2 canvas and Chromium's graphics diagnostics before and after testing. Software or virtual renderers, absent driver information, mismatched vendor reports and unrecognized adapters cannot pass the hardware check. A hardware candidate requires consistent Intel, AMD or NVIDIA evidence. This conservative rule can exclude valid hybrid systems or privacy-restricted browsers. Confirm the active adapter independently using Windows Task Manager during strokes. Browser evidence alone cannot certify the installed Electron build or establish a frame rate.

Run `python -m unittest test_graphics_probe` to check the classification rules. In Chromium 156 on Linux, SwiftShader reported WebGL enabled in the software control. The visible hardware trial also selected SwiftShader and was correctly rejected.

All eight sculpt tools passed the software control with matching committed geometry and undo checks. No physical GPU result was obtained.

### Design and slicing workflow checks in 1.58

The previous build supported one edge relationship at a time. Equal + parallel and Equal + perpendicular now follow a reference length and direction together. The solver tests check two independent constraints, anti-parallel orientation and rejection of a self-reference. In the browser, the travel fixture blocked a Below mate through a 1 mm plate and kept the original part at 60 mm. The three-cube test confirmed that 20.00, 19.90 and 19.80 mm yield 19.90 mm. These are software checks using synthetic readings.

Run `node support-check.mjs "<path to prusa-slicer-console.exe>"` with the bundled PrusaSlicer 2.9.8. A 26 mm shelf with an 18 mm overhang produced the following annotated support sections under Wine. Counts describe G-code organization and do not measure surface quality.

| Style | Current tool | Dedicated tool | Dedicated tool changes |
| --- | ---: | ---: | ---: |
| Grid | 34 | 50 | 50 |
| Snug | 34 | 50 | 50 |
| Organic | 49 | 50 | 50 |

The dedicated tool cases require a wipe tower, positive purge and recorded support filament mass. Incompatible contact settings fail before export. For both SL1 and SL1S the slicer returned a 160-layer job at 125% relative support point density. The reader checked the density in the archive. All jobs are synthetic and unsuitable for printing.

[Windows Server 2025 run 52425214417](https://github.com/pastemedia/Omega-3D-Print-Studio/actions/runs/52425214417) reproduced these support counts, passed 421 Node tests and 47 negative policy cases, upgraded 1.57.0 to 1.58.0, verified 1,193 installed files, loaded two parts offline, exported 24 triangles, previewed layers and passed installed native slicing. Both saved project copies survived removal. The separately packaged Linux-hosted Windows preview matched its own 1,195 staged files.

My overall release readiness estimate remains 9.0/10 before and after this update. Test coverage rose from 413 to 421 automated Node cases. The test certificate, software renderer and synthetic jobs leave publisher trust, GPU performance and physical print quality unverified.

### Oriented CAD and rebuild performance in 1.59

The reference geometry is a 12 mm extrusion of a 64 × 42 mm rectangle with a 26 × 18 mm triangular corner removed. Six 7 × 3 mm rounded slots pass through the body at 10° from vertical. Run `node cad-print-check.mjs` to recreate the [project](examples/Oriented-slots.omega3d) and [STEP solid](examples/Oriented-slots.step). The analytic volume is 28,053.8822 mm³. Open Cascade agreed within 0.001 mm³. Reimporting the STEP file as triangles yielded one solid of 28,058.2955 mm³, a 0.016% difference. That comparison includes tessellation error. It measures geometry, not physical print accuracy.

Supply the absolute PrusaSlicer console path as the first argument to run synthetic slicing. All 60 layers of the inclined slot pattern and all 100 layers of a bushing with four 1–2 mm variable fillets had paths under Wine. Never send these synthetic jobs to a printer.

#### Timing

Run the same `cad-benchmark.mjs` script against a502e43 and ea39df1 with matching dependencies. It drills 18 separate 4 mm bores through the same sketch, verifies analytical volume after each rebuild, discards one warm-up and reports the median of seven measurements. Three fresh processes per revision ran in old/new, new/old, old/new order on the same Linux workspace with other build activity. Timings include shape construction, final volume inspection and disposal.

| Revision | Three run medians in ms | Median in ms |
| --- | --- | ---: |
| 1.58 | 355.3, 300.4, 328.0 | 328.0 |
| 1.59 | 256.8, 101.6, 125.1 | 125.1 |

This workload took 61.9% less time by the median of run medians. Timing varied with load. The optimization applies to leading groups of at least three disjoint vertical through-bores in extruded sketches. A mismatch in expected volume or solid count triggers individual checks. Other histories retain sequential operations with cached volumes. No general speedup is assumed for arbitrary CAD.

#### Scope and remaining limits

Feature history still requires one connected result. The oriented plane uses explicit local coordinates and angles. It does not track changing imported face IDs. Variable circular fillets require a recognized right-angle polygonal rim or bore, with a smooth periodic change between opposite radii. Arbitrary freeform junctions, self-intersecting blends and invalid solids remain outside the verified scope. Production qualification also requires physical printer trials, hardware graphics checks and trusted publisher signing.

[Windows Server 2025 run 52428157950](https://github.com/pastemedia/Omega-3D-Print-Studio/actions/runs/52428157950) passed 434 Node tests, nine Python tests and 47 negative release checks. The test-signed upgrade from 1.58 to 1.59 matched 1,193 files. The installed app opened the sample offline, exported STL, generated a layer preview and passed native slicing. Uninstall preserved both project copies. The separately built local installer matched all 1,195 files in its own staging tree.

My CAD assessment rose from 8.3 to 9.0 out of 10 based on the new editable operations, geometry checks and timing results. Release readiness remains 9.0 out of 10. These are engineering judgments. A 9.5 rating for the product would require further evidence and broader geometry coverage.

### Offline picture conversion in 1.60

The browser test generates a mountain silhouette and a gradient on a 480 × 320 canvas, loads a PNG, checks all three conversion modes, rejects an oversized plate and commits a 90 × 60 mm relief. It saves, undoes, reopens the project and exports a binary STL. Run `npm run build` and `python picture_test.py` with Chromium and Playwright to recreate the fixture.

The exported [mountain sample](examples/Mountain-relief.stl) had 28,598 triangles. Importing it again produced a 90 × 60 × 5.91 mm solid with no flipped, removed or patched triangles. Under Wine, the bundled slicer generated 30 nonempty layers with the synthetic XL profile. These checks cover software conversion and slicing only. The image provides brightness values, so shadows in a photograph can become unintended geometry.

### 360° silhouette construction in 1.61

The 12-view synthetic browser fixture produced a 63.08 × 41.54 × 100 mm solid. All 56,160 edges of its binary STL had exactly two opposing uses. The native slicer under Wine returned 500 nonempty layers. The regression suite checks 1, 2, 8 and 24 views, including a cylinder volume tolerance of 0.1%. These are software checks on controlled silhouettes. Physical accuracy remains unmeasured.

Subjective workflow review against Fusion's profile revolve and Metashape's multi-view capture workflow gave the first prototype 6/10 and the revised workflow 7/10. Improvements include an ordered thumbnail strip, per-view mask errors and front lighting. Missing capabilities include calibrated cameras, reconstruction of concavities and texture mapping.

### Full silhouettes in 1.62

The synthetic two-view sample has a 100 mm square front and a nominal 43.75 mm depth. The reconstructed depth was 43.45 mm. Preserving partial transparency reduced the exported mesh from 11,712 to 5,646 triangles. Each edge had two opposite uses. The connected closed mesh had Euler characteristic zero, consistent with one tunnel. The native slicer under Wine produced 500 nonempty layers. The eight-view regression also checks that opposing views retain the opening.

Subjective 360° workflow score improved from 7/10 to 7.5/10 against the same Fusion and Metashape reference workflows. Visible openings and cancellation are now supported. Camera calibration, hidden detail and physical dimensional accuracy remain unverified or unsupported.

### Turntable alignment in 1.63

The 12-view browser fixture moved the axis from 50% to 59% of image width. Auto reported 59.0% and recovered the earlier 63.08 × 41.54 × 100 mm dimensions. A separate asymmetric fixture shifted the axis to 62.5%. Both reconstruction modes matched the centred reference dimensions within 0.01 mm on this synthetic test. The rejection test identified the inconsistent pair as views 2 and 6.

Subjective 360° workflow rating against the same Fusion and Metashape references rose from 7.5/10 to 7.8/10. The added guides and manual correction make fixed framing easier to check. This estimate assumes a shared vertical axis and known angular spacing. It does not measure camera poses, compensate for lens distortion or establish physical print accuracy.

### Photogrammetry preview in 1.64

The reference workflows were Agisoft Metashape and RealityCapture for automatic camera recovery, surface reconstruction and photo texture export. Subjective feature score rose from 5.5/10 for the first prototype to 7/10 for this preview. It still requires an isolated object, has a fixed 80³ grid, and lacks detailed lens profiles, seam blending, ground control and real-object accuracy trials.

A first 24-view trial registered 19 cameras. A harder dataset split into disconnected models and was rejected. The second-pass lens constraint recovered all 32 cameras on an expanded test set. A reproducible synthetic test in `photogrammetry/test_scan.py` uses a textured cube, a 24-shot orbit and eight higher shots. The local 32-view run recovered 6,606 reliable points and 32 stereo pairs. Focal length was 801.93 px against 800 px. Mean reprojection error was 0.257 px. Pairwise camera distance RMS after scale alignment was 0.0021 scene units for a 2-unit cube edge.

With the same solved cameras, changes to depth voting and limits on vertical extrapolation reduced reconstructed volume from 8.807 to 8.124 against a target of 8. The final 15,964-triangle mesh passed closed-edge and winding checks. About 84% of surface area received a front-facing photo projection. Grey areas are unobserved. The test aligns camera scale to the reference for evaluation only. Real photos still require a physical reference dimension.

The browser regression supplies the recorded engine response to the renderer and checks the camera toggle, bed limits, OBJ, UV coordinates, MTL, atlas, camera report, project and STL. The Windows workflow exercises reconstruction separately from installation and application launch.

### Detail and camera transitions in 1.65

The local comparison reused the same 32 synthetic camera poses, masks and depth pipeline across both settings. Standard produced 15,964 triangles and 1.55% absolute volume error. Fine initially reached 43,496 triangles but overestimated volume by 2.54%. Removing the extra half-cell below the inferred base in Fine reduced its volume error to 0.89% with 42,992 triangles. At 100 mm maximum size the resulting box measured 99.1 × 100.0 × 97.1 mm. Volume alone cannot establish dimensional accuracy.

The neighbour selection pass reduced visible edges crossing camera boundaries from 12,952 to 8,832 in Fine and from 4,015 to 3,040 in Standard. This counts camera transitions and does not measure perceptual seam quality. Fine covered 83.7% of surface area with front-facing texture. The brightness test uses three overlapping views and checks that disjoint views retain unit gain.

Subjective photogrammetry review against Metashape and RealityCapture workflows rose from 7/10 to 7.4/10. Improved detail and brightness consistency help on controlled objects. Exposure matching cannot remove all shadows and the workflow still needs real-world accuracy testing, automatic foreground extraction and finer control over texture seams.

### Background removal, dimensional checks and texture blending in 1.66

The photogrammetry workflow scored 7.4/10 before and 7.8/10 after this update in a subjective comparison with Metashape and RealityCapture. Automatic masking and colour blending improve controlled captures. Dense clutter, reflective objects, shadows, lens calibration and unobserved surfaces remain limitations.

**Automatic masking.** The 32 synthetic camera images from the Fine test were composited against a coloured gradient with a sinusoidal variation. Transparency was discarded. The first GrabCut masks averaged 99.13% intersection over union but introduced a visible notch. A local backdrop colour check improved mean overlap to 99.92% and minimum overlap to 99.89%. This is a controlled test with a clear border.

**Texture blending.** A fixed-geometry comparison used the 1.65 Fine test's 8,832 shared edges with different source cameras. Colour correction sampled 15%, 38%, 62% and 85% along each edge. A separate measurement after JPEG encoding sampled both projections at 25%, 50% and 75% using bilinear interpolation. Mean absolute channel difference fell from 13.47 to 7.78 on the 0–255 scale, a reduction of 42.3%. This metric does not guarantee invisible seams.

**Real photographs.** The [independent checkerboard test](docs/measurement-validation.md) used nine calibration pairs and four held-out pairs. Across twelve physical target spans, mean absolute error was 0.334 mm and maximum absolute error was 0.736 mm against nominal dimensions. This separate test evaluates calibrated stereo triangulation. No physical part was printed or measured in this run.

The final opaque-image run recovered all 32 views and generated 42,468 triangles. The 75 mm synthetic cube exported with a reconstructed Z span of 72.81 mm, a signed difference of −2.19 mm from the nominal 75 mm height. This result illustrates why a measurement on a separate axis matters.

## 1.67 scan workflow review

Compared with the masking, texture cleanup and independent scale checks in Metashape and RealityCapture, my feature assessment increased from 7.8 to 8.0/10. This is a qualitative workflow review without a head-to-head accuracy trial. Clutter, moving glare and the absence of a stage-by-stage error record motivated the changes.

The 32-view synthetic cube test in photogrammetry/reflective_test.py uses a fixed patterned background and moving simulated highlights. Local mean mask IoU was 0.99976. On the same mesh, enabling glare rejection affected 4,478 faces. JPEG atlas samples at face UV centroids with all channels above 225 fell from 134 to 34. Post-blending seam residual fell from 9.55 to 9.18 with slightly different sample sets. Coverage stayed at 83.54%. Bright samples are a proxy that can include white paint. Unseen areas, persistent reflections and moving backgrounds remain limitations.

The [75 mm synthetic cube](docs/scan-path-accuracy.json) used the largest span for scale. Z was 73.148 mm before export, preserved within 0.000003 mm in binary STL and 73.20 mm in 366 PrusaSlicer layers using an XL 2T test profile. The 1.85 mm reconstruction shortfall needs further validation. No physical print, resin trial or real reflective sample was measured.
