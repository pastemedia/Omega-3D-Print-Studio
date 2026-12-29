# Omega 3D Print Studio Pro 1.67.0

Standalone preview for Windows x64 with WebGL 2. The internal preview Omega3D-1.67.0-TestSigned-Setup.exe installs under the current user's LocalAppData and adds desktop and Start menu shortcuts. Close the application before upgrading or uninstalling via Windows Settings. The local draft stays in your user profile.

## Complex backgrounds and reflective objects in 1.67

In Photogrammetry select **Complex · empty scene**. Photograph the empty background first. Keep the camera, lighting and background fixed and rotate the subject in place for 8–48 views. Leave clear margins. Moving shadows and objects that match the backdrop may still confuse the mask. With three or more usable views of a face, the blender discounts transient bright reflections before feathering. Capture extra angles for glossy areas.

Use **Caliper check** to record the original and optionally the cooled print on each axis. Export the report before closing the panel. For later print comparisons see [measurement validation](docs/measurement-validation.md).

[Example screen](docs/scan-reference.png) · [Textured example](examples/Scan-reference.zip) · [Synthetic FDM accuracy report](docs/scan-path-accuracy.json)

## Background removal, dimension checks and texture blending in 1.66

In **Photogrammetry**, choose **Auto** for one contrasting object surrounded by a clear border. The local engine uses transparency where available or estimates the backdrop from the image edges and refines the mask with GrabCut. Keep the subject away from the frame edges. Clutter, shadows and matching colours can confuse segmentation. For difficult scenes use transparent cutouts.

After setting scale, use **Caliper check** to compare a second physical span. The ZIP includes the selected measurement and signed error. [Measurement procedure and real-photo benchmark](docs/measurement-validation.md)

The texture engine samples corresponding points on both sides of camera boundaries and feathers the colour difference into the atlas. Unobserved faces stay grey. Strong reflections and projection errors may still leave seams.

[Auto mode preview](docs/scan-auto.png) · [Textured ZIP and example dimension report](examples/Scan-auto.zip)

## Photogrammetry detail and texture correction in 1.65

Choose **Photogrammetry → Reconstruction detail** before picking photos. **Standard** uses an 80³ grid for quick checks. **Fine** uses 128³ and takes longer. Use Fine when you have sharp, overlapping photos and want a denser surface. If a complex scan reaches the project limit of 50,000 vertices or 100,000 triangles, retry Standard.

Both modes balance exposure from overlapping views and favour the same camera across neighbouring triangles when the surface remains visible. This reduces patchwork on the model. Reflections, shadows and occlusions can still leave seams. The exported camera report includes grid size, per-view brightness gains and the count of visible mesh edges that switch cameras before and after correction.

[Fine mode preview](docs/scan-fine.png) · [Download the textured sample](examples/Scan-fine.zip)

## Photogrammetry setup

Open **Photogrammetry → Install local engine** in the Windows app and select a trusted 64-bit Python 3.12 executable. The first setup downloads binary Python packages from PyPI into an isolated environment under the app profile. Scans use the CPU and stay local. The other modelling and silhouette tools work without Python.

1. Photograph a stationary, matte, detailed object from 8–48 angles. Try 24 evenly spaced views and another eight higher views. Use one camera and fixed zoom, matching dimensions, diffuse light, clear margins and 70–80% overlap. Use transparent cutouts or a uniform black or white background with strong contrast.
2. Select the matching background, choose the photos and wait for the camera and depth passes. Camera order and positions are estimated from image features. Check **Show recovered cameras** for missed angles. Low reprojection error measures image alignment, not dimensional accuracy.
3. Drag to inspect the textured mesh. Grey patches represent unobserved areas. Set **Longest side** from a known measurement in the reconstructed coordinate frame. Camera scale is relative until you do this.
4. Save **Textured OBJ** before closing. Extract the ZIP together so the OBJ finds its MTL and JPEG. The camera report uses millimetres, corrected camera poses and intrinsics in working-image pixels. The archive includes source filenames and a texture atlas made from masked photographs. **Add solid to plate** transfers the geometry for editing and slicing. STL and the plate do not preserve the photographic texture.

The engine combines COLMAP feature matching and bundle adjustment, single-coefficient radial undistortion, perspective projection, OpenCV rectified stereo and a selectable reconstruction grid. It retains the largest connected object and fills enclosed voids. Thin edges, undercuts, unseen surfaces and shiny or transparent subjects can reconstruct poorly. Avoid using a scan alone for precision fits. No general scene segmentation or automatic metric scale is provided.

[Textured preview](docs/scan.png) · [Camera positions](docs/scan-cameras.png) · [Sample textured OBJ archive](examples/Scan.zip)

## Turntable alignment in 1.63

In **Picture to 3D → 360° → Rotation axis**, keep **Centre** for centred captures. For an off-centre turntable, choose **Auto** with an even set of 4–24 evenly spaced frames. Keep the camera fixed and level. Number the images in rotation order without repeating the starting angle.

Auto compares mirrored outlines half a turn apart. A dashed guide on each thumbnail marks the shared axis. Check that it lines up with the turntable spindle. If a pair disagrees, check those image numbers for a missing frame, shadows or a different crop. **Manual** accepts the spindle position as a percentage of the image width from the left, including for odd sets. A single profile always revolves around its own midline.

This corrects a shared horizontal offset. It cannot determine unknown camera angles or compensate for tilt, perspective or camera movement between shots.

[Preview of a 12-view off-centre capture](docs/alignment.png)

## Openings in 1.62

Choose **Picture to 3D → 360° → Full silhouettes** for a part with a visible opening. Photograph it straight on through the opening, then from the right side. For more complex shapes use evenly spaced views as described below. The solid contains only volume consistent with all views. Gaps visible against the background can cut through the model. Hidden cavities cannot be recovered.

Construction runs in a local worker. Changing a setting or closing the dialog cancels the previous computation. If small features disappear, increase detail and reduce smoothing. If you see a fragment warning, clean up shadows or adjust the cutoff. Inspect the STL for wall thickness and overhangs before printing.

[Two-view preview](docs/opening.png) · [Sample STL](examples/Opening.stl)

## 360° construction in 1.61

Open **Picture to 3D → Construction → 360°**. Choose a dark subject on a light background or the reverse. Keep a clear margin on all sides. Transparent pixels are background.

- **One profile** revolves the width at each height around a vertical axis. Use it for round parts.
- **Two pictures** use front and right outlines to form rectangular sections.
- **3–24 pictures** intersect the outlines at each height. Try 12 shots at 30° intervals from front toward the right side. Keep the camera level and distant, use the same scale and centre the rotation axis. Use numbered filenames in order and omit the duplicate 360° frame.

Check the thumbnail sequence, adjust cutoff, smoothing and longest dimension, then drag to inspect before **Add to plate**. In **Outer profile** mode each horizontal section is convex. Holes, recesses and separate branches fill in. Perspective, shadows and alignment errors can distort dimensions. This produces a solid exterior without texture or automatic camera calibration.

[Preview](docs/turntable.png) · [12-view solid STL](examples/Turntable.stl)

## Picture to 3D in 1.60

Open **Picture to 3D** under Import model and choose a PNG, JPEG or WebP up to 24 MB. Conversion runs locally. Drag the preview to rotate and scroll to zoom.

- **Relief** raises lighter areas. Try a grayscale height map.
- **Lithophane** makes dark areas thicker for viewing with light behind the panel.
- **Logo** raises pixels below the selected brightness threshold.

Set the longest side, base thickness and height variation in millimetres. Choose the detail level and smoothing. The image aspect ratio stays fixed and transparent pixels retain the base. Select **Add to plate**, check placement and export STL or 3MF. The saved project stores the generated solid. Keep the original image to regenerate it with different settings.

This makes a flat-backed height field. It cannot infer hidden surfaces or true depth from one photograph. The three detail levels sample 80, 144 or 216 points on the longest axis. Review the layer preview before printing.

Try the [90 × 60 mm mountain sample STL](examples/Mountain-relief.stl) from the browser test.

![Picture to 3D with a mountain relief](docs/picture.png)

## Oriented CAD operations in 1.59

Open **Feature history** in Sketch, Fillet, Sweep or Loft. Holes, pockets and bosses accept circular, rectangular and rounded slot sections. Slot length includes the two rounded ends. Set **Rotation** to turn the section in its plane.

**Top** follows the previous solid's highest local Z. **Oriented** sets an explicit local XYZ origin. Tilt starts at +Z and turns toward +X at zero azimuth. Azimuth rotates that frame around Z. To drill from the right, set tilt to 90° and azimuth to 0°. A through cut follows the full axis. A pocket extends inward from the plane and a boss extends outward. For a side boss, place the origin on the intended contact face.

**Linear** repeats along the plane's U and V axes. **Polar** treats the origin as the pattern centre and rotates each section with the pattern. Full circles omit the duplicate endpoint. Partial arcs include both ends. Negative sweeps reverse direction. All copies use the same starting plane. Limits are 24 editable steps, 64 members per pattern and 128 members overall, including suppressed steps.

Try the [editable six-slot project](examples/Oriented-slots.omega3d) or [STEP solid](examples/Oriented-slots.step). In the Omega project, select the part and choose **Edit Sketch**. The sample uses six 7 × 3 mm slots, 10° tilt and a 10 mm pitch radius. STEP contains the resulting solid. Keep the Omega project to revise the pattern.

![Six tilted slots in an editable polar pattern](docs/oriented-pattern.png)

For a variable **Mesh fillet** on a recognized circular rim or bore, use the displayed local start point and enter the radius there and at the opposite point. A cosine curve blends the radii continuously around both halves. Leave the second box empty for a uniform fillet. Check clearance at the wider end. The volume guard can reject challenging blends, especially on coarse meshes.

## Design and slicing updates in 1.58

- In Sketch, select Equal + parallel or Equal + perpendicular, then choose a reference edge. Both relationships contribute to the freedom count.
- In Assembly, enable overlap and straight travel checks to review translations from mate edits, clearances and distance loops. This option holds changes that rotate a component.
- In Sculpt, enable Dynamic topology and Follow brush radius to set local target detail to a quarter of the brush radius, clamped to 0.2–25 mm. The 100,000 triangle limit remains.
- Standard mesh import fills isolated triangular gaps with all sides at most 1 mm. Inspect the repair count and geometry before printing. Larger openings still require repair.
- In Calibration, compare three cooled cubes, inspect the reading ranges and choose Use median readings to update XYZ compensation.
- In native FDM Production, expand Support geometry and tools to override grid, snug or organic support style, placement, automatic detection, angle, interface layers and tool routing. A second active tool reserves tower space. With a wipe tower, use 0 for both support selectors for ordinary supports. A dedicated tool requires an appropriate soluble-support profile with zero contact distance and synchronized layers. Omega preserves the supplied material and contact settings. If no tool changes or purge are generated, review assignments and retry with the current tool.
- For native SL1 and SL1S export, enable branching supports and choose 50–200% support point density. Inspect the resulting layer masks and island report.

## Multi-tool offsets in 1.57

Before slicing, Omega fills in one zero offset per tool when a profile omits offsets or specifies a single zero pair. It preserves complete calibrated offset lists and rejects incomplete or invalid lists. Only the temporary slicing configuration changes. Confirm the physical calibration and firmware compensation on your printer before printing. Omega still rejects non-finite coordinates in generated G-code.

## Resin mask dimensions in 1.56

After slicing an SL1 or SL1S job, the island review shows the combined X and Y span of exposed pixels. For branching supports and a pad, the measurement starts above 7 mm. The island and blank-layer checks still cover the entire job. Upper support branches and separate objects can enlarge the measured area.

This is an estimate from the sliced masks. It cannot predict shrinkage, optical spread or the dimensions after curing. The [physical trial recorder](docs/trials/README.md) checks the estimated spans against the plan before accepting a baseline.

## Filament model dimensions in 1.55

After a native filament slice, open the path viewer and look under **Whole job**. The displayed estimate covers all annotated model paths together. X and Y include extrusion width and the extremes of curved moves. Top Z is the highest model deposition above the build plate. It includes any elevation caused by a raft.

The estimate uses the indicated bead width or the configured nozzle diameter when width is unavailable. Skirts, supports, purge towers, custom moves and travel are excluded by annotation. If the model moves cannot be identified, the viewer reports dimensions unavailable. Check the geometry and orientation separately. The [physical trial workflow](docs/trials/README.md) now compares these estimates with planned dimensions before creating a baseline.

## Mixed nozzle layer checks in 1.54

Omega checks the final nominal layer height against each assigned nozzle and its explicit profile limits. It includes the selected support and interface tools when supports, enforced support layers or rafts are enabled. Tool numbers in messages start at 1. A support selector of 0 uses the current tool.

For example, a 0.6 mm nozzle can use a 0.4 mm override while a 0.25 mm nozzle is idle, subject to the profile limits. Assigning the smaller nozzle to a part or enabled support role lowers the override ceiling to 0.2 mm.

An explicit first layer height can be in millimetres or a percentage of the final nominal height. Omega compares it with each active nozzle diameter. This conservative check can flag a tool that only starts printing on a later layer. An omitted first layer, automatic limits and variable heights still depend on the slicer. Review its output before printing.

## Imported FDM profiles in 1.53

Before native slicing, Omega checks the exported PrusaSlicer INI against the selected printer. Use ordinary decimal millimetres for dimensions. Enter both coordinates for every bed corner, including zero. A missing coordinate used to be read as zero.

- An MK4S MMU3 profile must describe one nozzle diameter across all five slots. XL tools can have different diameters.
- Set single_extruder_multi_material to 1 for MMU3 or 0 for independent tools. An omitted flag defaults to 0.
- If supplied, filament diameter must be positive, with one shared value or one value per slot.
- Nominal layer height must be positive and cannot exceed the largest configured nozzle diameter. Confirm the usable layer range for each active nozzle in the profile.

These checks cover configuration consistency. Omega cannot detect which nozzle or filament is physically installed. Export a fresh single configuration after changing hardware.

## Low nozzle targets in 1.52

During annotated deposition, Omega holds network upload if the active nozzle target is below 170 °C. This is the lower limit of Omega’s temperature calibration range. It is a conservative screening threshold. A specialty material may need a different minimum, and even 170 °C may be too cold for your filament. Check the approved material profile and firmware settings.

| Command sequence | Upload review |
| --- | --- |
| Standby at 145 °C, travel, reheat to 210 °C before depositing | No low-target hold |
| Deposit at 145 °C, then reheat to 210 °C | Held at the first affected layer and line |
| XL nozzle T1 idle at 145 °C while T0 prints at 210 °C | No low-target hold for T0 |
| M302 P1 or M302 S0 | Held because the command can disable cold extrusion protection |

The M302 check also flags a minimum below 170 °C or unrecognised numeric parameters. It permits a status query, P0 and thresholds at or above 170 °C. Omega does not simulate the firmware’s own minimum or verify that the hot end has reached its target.

## Heater review in 1.51

Omega holds network upload when a job uses a temperature command it cannot interpret. The warning identifies the first command and line. Layer review remains available. Inspect the printer profile and firmware documentation before slicing again. A later nozzle or bed shutdown cannot clear an unknown chamber or standby temperature.

The check covers M141, M191, M568, G10 with R or S, SET_HEATER_TEMPERATURE and extra parameters on M104, M109, M140 or M190. For example, a preset selector in `M104 I1 S0` can change the effective temperature on firmware that supports presets. Legitimate custom profiles using these forms may also trigger a hold. This check does not interpret arbitrary macros, measure temperatures or prevent printing a saved file outside Omega.

## Editing sketch vertices in 1.50

Select an edge in the sketch toolbar and click **+ Vertex**. The new point starts a quarter of the edge length to the right of its midpoint, looking from the first letter to the second. Edit its X and Y coordinates to place it precisely. Use the minus button on a vertex row to remove it.

![Inserting a point on AB and reviewing the removed horizontal and length constraints](docs/vertex-edit.png)

The editor uses solved coordinates when available. When a sketch cannot solve, the entered coordinates remain available for repairs. Rules stay attached to surviving edges. A new edge starts free. Point dimensions follow their endpoints even if the letters change. Removing A pins the next vertex as the new A.

Review the list of cleared constraints, which uses the previous lettering. **Restore previous profile** restores the draft immediately before the most recent vertex edit, including its rules and dimensions. It also discards subsequent profile edits. Height, fillet radius and feature history are separate. Reopening the editor clears this one-step restore point.

## Starting a point distance in 1.49

If two vertices start at the same coordinates, a **Distance** dimension specifies their separation but gives no direction. Omega now lets other dimensions separate them before retrying the distance. For example, Distance 5 mm, ΔX 3 mm and ΔY −4 mm work in any order when A is pinned at the origin and B is free.

When the editor asks for a direction, enter a positive distance and a starting angle in degrees under **+ Point dimension**. Choose **Set start angle**. The direction runs from the first selected vertex toward the second. Zero points right and −90° points down. A fixed endpoint stays in place. If both endpoints are free, the starting positions preserve their midpoint. Release one pin first if both are fixed.

![A 25 mm starting offset from A to C at minus 90 degrees](docs/start-angle.png)

The angle sets draft coordinates once. Other constraints can move the points again. Use an **Angle** edge rule or signed point offsets to constrain the final direction. Check the preview before committing.

## Coupled sketch solving in 1.48

When **Apply constraints** cannot settle a profile one rule at a time, Omega now tries adjusting all unpinned coordinates together. This happens automatically. The original rules run again before Omega accepts the result. Pinned points stay fixed.

For example, pin A at (0, 0) and B at (100, 0), start C at (50, 10), and give BC and CA lengths of 50.03998401278722 mm. The solver places C at (50, 2). Starting below the base gives the reflected solution in this test. Check the profile before extrusion because other dimension sets can have several solutions.

Flat triangles and triangles with a side-length sum within 0.0000000001 mm of the longest side are rejected as degenerate. If the solver still reports a conflict, check the listed rules and the initial point placement.

## Sketch constraint review in 1.47

Open **Sketch** or **Edit profile** to see the local degrees of freedom. Gold vertices are pinned, green vertices are constrained by other rules, and blue vertices can move. The status lists the affected coordinates. Several coordinates can move together, so the number of blue points can exceed the remaining degrees of freedom.

Try setting **A length** to zero on the default sketch. B and C can now move together along X, leaving one degree of freedom. Restore 64 mm to constrain them again.

![B and C can move together horizontally after clearing the length of AB](docs/sketch-freedom.png)

**Dependent at this position** means the indicated rule adds no independent restriction on small movements at the current shape. It may still matter after another edit. If the solver fails to settle, review the named edges and point dimensions. They had the largest corrections in the final pass. The list is a troubleshooting aid and does not establish which rule to remove.

## Faster dynamic topology in 1.46

In **Sculpt & hollow**, enable **Dynamic topology** to subdivide large faces under a stroke. **Detail** controls the target edge length in millimetres. Smaller values add more triangles. If the result would exceed 100,000 triangles, increase Detail or reduce the brush radius.

On a 40 mm cube, a circular 128-sample stroke took 10.92 ms to subdivide, down from 157.65 ms in 1.45. Both versions produced the same 11,412 faces. This [benchmark](BENCHMARK.md#146-dynamic-topology) measures subdivision alone. Mesh validation, deformation and drawing add time. Dynamic topology still runs in a worker.

## GPU sculpt previews for all eight brushes in 1.45

**Inflate** moves vertices outward along the surface normal. **Deflate** moves them inward. **Smooth** draws them toward the average position of their immediate neighbors. Turn on **Front faces only** to restrict a stroke to vertices facing the sampled brush direction. This filter also works on Raise, Carve, Flatten, Crease and Pinch.

![Mirrored Inflate with front-face filtering while the worker is paused](docs/gpu-inflate.png)

The first stroke that needs surface data prepares it on the CPU. Subsequent strokes reuse those buffers until the mesh changes. The preview groups coincident corners by rounded local coordinates. Near seams or thin surfaces, inspect the worker result before exporting.

### Using GPU preview

Open **Sculpt & hollow**, choose any brush, and drag across a subdivided surface. With **GPU preview** enabled, the viewport deforms existing vertices as samples arrive. The preview uses the selected radius, strength, falloff, pen pressure and Mirror X. A coarse surface may have too few vertices under the brush. Subdivide it first or switch to dynamic topology.

![A mirrored Raise stroke displayed while the geometry worker is paused](docs/gpu-stroke.png)

**GPU preview · Validating…** identifies a temporary shape. **Live** shows a geometry result from the worker. Release to commit the validated stroke, or press Escape to cancel. The original surface remains the target for picking throughout the stroke. Final shading, bed placement and geometry can differ from the temporary preview.

**Dynamic topology** uses worker previews. The GPU option is disabled for dynamic topology and for WebGL contexts with too few vertex uniforms. Clear the checkbox if previewing on your graphics driver causes artifacts or slowdowns. Packed meshes still need conversion before sculpting.

## Faster sculpt previews in 1.43

Inflate, Deflate, Smooth and brushes with front-face protection now calculate surface normals or smoothing averages only for vertices within the stroke’s bounding box. The box includes mirrored samples. Faces that straddle the box still contribute to the result.

In the 128-sample [brush benchmark](BENCHMARK.md#143-sculpt-preview-performance), median Smooth computation on a 15,872-triangle sphere fell from 207 ms to 107 ms. Actual preview latency includes worker startup, rendering and any dynamic refinement. Geometry still runs on the CPU. Packed meshes still require remeshing or simplification first.

## Review extrusion clearance in 1.42

**Review native toolpaths → Nozzle clearance** now checks the nozzle during material deposition as well as travel. A low pass through an earlier printed line holds server upload even when the extruder is feeding filament. The optional measured housing check applies to both kinds of movement.

Use **Next flagged move** to find the layer and line. **Extrude** or **Travel** identifies the move under review. **Print** identifies the earlier material. The red circle marks the estimated nozzle position.

![Extrusion on line 19 crossing earlier material on line 6 in a synthetic test](docs/extrusion.png)

CSV migration for `nozzle.csv` — rename `travel_layer` and `travel_line` to `move_layer` and `move_line` in import scripts. The final column `move_kind` contains `travel` or `extrusion`. The existing `extrusion_layer` and `extrusion_line` columns still identify the earlier material.

This check covers annotated XY print moves and travel in the native filament review. Custom sections are excluded. Curves use straight segments and a single G-code move is never compared with itself. Complex jobs may hit the review limit, which holds upload. Inspect saved files independently before use.

## Check printer-head clearance in 1.41

In **Production & cost**, enable **Check head clearance** for a native filament job. Measure the maximum horizontal reach from the nozzle axis and the vertical distance from the tip to the lowest part of the housing. Use the largest radius and smallest height across all tools. Both measurements are required and reset on reopening the panel.

Omega checks low travel and deposition against earlier printed lines. A conflict holds server upload. Open **Review native toolpaths** and select **Next flagged move** to see the location, head radius and underside offset. The CSV includes these measurements for housing hits. Each motion line reports its first detected conflict.

![Synthetic head clearance warning at a 5 mm lateral offset](docs/head.png)

This optional cylinder is an estimate. Its underside must fall more than 0.01 mm below the earlier commanded print height to trigger a warning. It can overestimate the reach of asymmetric parts. It excludes fixtures, gantry motion, curled layers and firmware changes. Verify clearances independently before printing.

## Check travel beside printed lines in 1.40

A nozzle can pass too close even if its centre never crosses the extrusion centreline. In **Review native toolpaths**, choose **Next flagged move**. For an off-centre warning, the panel gives the XY distance between the two paths at the flagged location, the travelling nozzle’s nominal opening diameter and the width of the deposited line. **Export flagged moves** includes these values in millimetres. Blank width fields indicate a direct centreline crossing.

![Off-centre nozzle travel with 0.25 mm separation, 0.4 mm opening and 0.6 mm printed width](docs/bead.png)

For a 0.4 mm nozzle and a 0.6 mm line the combined radius is 0.5 mm. The review holds upload if the separation falls below 0.5 mm where the tip is more than 0.01 mm lower than the earlier print height. Pure tangency is allowed. On sloped moves Omega considers the part of the path satisfying the height condition. A raised endpoint alone cannot clear the whole move.

Omega reads the current slicer `;WIDTH:` annotation in millimetres. If it is missing or invalid, the estimate uses the depositing tool’s configured nozzle diameter. The travelling tool can have a different diameter. The opening is a proxy for the tip. The outside metal can extend farther, and a nominal line can differ from deposited material. These results need independent review.

## Review low nozzle travel in 1.39

After native filament slicing, open **Review native toolpaths**. If a travel move crosses a previously deposited centreline more than 0.01 mm below its commanded height, Omega holds server upload. This also covers vertical descents onto an earlier line. Choose **Next flagged move** to open the travel layer, show travel and mark the crossing with a red ring at full playback. The panel shows the original extrusion and travel line numbers, XY position and both Z heights in millimetres. **Export flagged moves** saves CSV evidence for profile review.

![Synthetic review showing a nozzle at Z 1 crossing a path deposited at Z 2](docs/nozzle.png)

The check reports one witness per travel command, up to 100 commands. A computation limit holds upload and marks available results as partial. Inspect the profile, travel sequence and Z lifts before slicing again. A held job can be saved for offline review. Do not print it.

**Scope.** The check uses known coordinates in annotated print layers. It skips custom sections, startup code and unknown positions. Arcs use the same approximate chords as the viewer. A centreline crossing is a warning based on commanded positions. The check does not measure actual bead dimensions, solid occupancy below a bridge, warping, the outer nozzle shape, adjacent tools, printer-head housing or firmware motion. A clear result cannot establish physical clearance.

## Check rotation paths in 1.38

In **Assemble**, enable **Block new or increased overlap** and **Also check rotation paths**. Edit **X rotation**, **Y rotation** or **Z axis** in the part inspector. Members of a rigid assembly turn together around the selected part’s centre. The entered change controls direction. Changing from 350° to 10° requests −340°.

Open the [rotation example](examples/Rotation.omega3d). With the orange bar selected, enter 90° for **Z axis**. The bar clears the small obstacle at the end but intersects it at 45°. Entering 360° also catches the crossing. Try −90° from the original pose to turn the other way.

![Rotation check identifying a pair that intersects at 45 degrees](docs/rotation.png)

**Reading the result.** The angle shown is a position where the meshes overlap. The first point of contact may occur earlier. If an edit starts in overlap or the check cannot resolve a close pass, Omega holds the edit and keeps the original positions. Sustained contact such as a part resting against a plate can also cause a hold. The check uses the project’s triangle meshes and a limited computation budget. It does not cover rotation through mate controls, deformation or printer motion.

## Check straight travel in 1.37

Open **Assemble**, enable **Block new or increased overlap**, then choose **Also check straight travel**. Both switches are optional and last for the current session. Edits to X, Y and Base Z, along with **Drop to bed**, now check the entire straight translation between the two positions. Parts travelling together at the same velocity retain their existing relative placement.

1. Open the [thin obstacle example](examples/Travel.omega3d). Box 1 starts above a 1 mm plate. Select Box 1 and choose **Drop to bed**. Both endpoints are clear, but the path goes through the plate. The check keeps Box 1 at Z = 60 mm.
2. Change Box 1 X to 60 mm. Choose **Drop to bed** again. This time the box passes beside the plate and reaches Z = 0.
3. In the [four-box example](examples/Interference.omega3d), move Box 4 to X = −95 mm. The dialog lists all three crossings.

![Straight travel blocked by three other parts](docs/travel.png)

**Limits.** This option blocks relative motion starting in penetration, even when the destination is clear. Use the endpoint option alone to resolve an existing overlap. Face contact is allowed. A possible crossing means the geometry check was inconclusive and the move was held. Very thin features can fall below the triangle mesh or numerical tolerance. The separate rotation option covers angular fields. Shape changes retain the endpoint check. From 1.58, straight travel also checks translations caused by mate and loop edits. It holds mate rotations because their swept paths are unresolved. This feature does not simulate printer-head travel.

## Block overlapping edits in 1.36

Open **Assemble** and enable **Block new or increased overlap**. The setting starts off and lasts for the current session, including when you open a different project. Leave it off when deliberately overlapping bodies for a Boolean operation.

Omega first solves the proposed positions on a copy. It checks the mesh intersection volume for each candidate pair across the whole project. A new or larger intersection blocks the edit. Touching faces and unchanged or reduced overlap are allowed. A reduction in one pair cannot offset an increase in another. Cancel, incomplete geometry checks and timeouts leave the original design intact.

Try [Coupled clearances](examples/Coupled-clearances.omega3d). Select Box 4 and change Width from 36 to 48 mm. The resulting movement of Box 2 would create 6,318 mm³ of overlap with Box 1. Omega lists the affected pair and retains the original width.

![A mate edit blocked because three pairs would overlap](docs/guard.png)

**Coverage.** Numeric part fields, Drop to bed, new mates including surface picks, mate angles, gap edits and distance loops. The check uses the final solved poses and a 0.000001 mm³ numerical tolerance. With straight travel disabled, it cannot detect motion through a part on the way to a clear endpoint. Use the separate project review for other changes such as importing, sculpting or filleting. A minimum gap and the absence of overlap are separate requirements.

## Check the entire project for interference in 1.35

Choose **Assemble → Check all parts for interference** with at least two parts. The check starts at 0 mm and includes every pair in the project, even across separate groups. Choose a **Minimum gap** from 0 to 20 mm and click **Check fit** to look for smaller gaps. Changing the value invalidates the previous results. This setting is local to the review and leaves mate constraints unchanged.

Try the [four-box example](examples/Interference.omega3d) at 3 mm. The red boxes share 2,592 mm³. The report also lists a face contact and a 2 mm gap. A part involved in both an overlap and a contact appears red.

![Six pairs checked with one overlap, one contact and one small gap](docs/project-review.png)

Select **Show intersection** to isolate the pair. Drag to orbit, scroll to zoom and use **Fit view** to recenter. The red solid shows the shared volume.

![Isolated intersection inside two translucent boxes](docs/project-overlap.png)

**Export CSV** saves one row per pair in project order. A blank gap means the pair cleared the threshold without a reported distance. The example is for inspection only. This read-only check uses closed triangle meshes at their current positions. It does not prevent movement, predict collisions during travel or certify printability. Curved faces use the available mesh resolution. Use **Motion study** to inspect sampled movement.

## Preview a fillet in 1.24

Open **Edge fillet** or **Mesh fillet**, choose edges, set the radius and select **Preview**. Drag to orbit or scroll to zoom. Switch between **Original** and **Result** without changing the camera. **Edges** returns to the selectable wireframe. You can still use **Apply to mesh** directly if you want to skip the preview.

![Shaded comparison of a rounded box with a readout of the volume change](docs/fillet-preview.png)

The readout compares the local mesh volumes in mm³ and gives the result’s triangle count. A negative change indicates material removed. A positive change indicates material added. This is a net change for the selected part. It does not predict how much filament or resin the slicer will use.

Choose **Apply result** to commit the inspected mesh, even if you’re viewing the original. **Close** discards the preview. Changing the selection, radius or transition option clears the cached result. Switching the list filter alone keeps it. Undo restores the previous project.

### Check the entire project

On a plate with multiple parts, choose **Whole project** after previewing. The view opens automatically if a linked copy updates or a part moves. Switch between **Original** and **Result** to inspect how the change affects the assembly. Toggle **Whole project** off for a closer look at the selected part. Use **Edges** for selection in local coordinates.

![Two linked boxes shown together in the fillet comparison](docs/fillet-assembly.png)

Teal marks the selected part. Violet marks linked copies. Amber marks other parts whose centre or orientation changes, and grey indicates unaffected parts. The counts can overlap because an updated part may also move. The result readout includes the summed volume change across all affected parts before rounding for display. This sum counts overlapping volumes separately.

Omega resolves mates and closure constraints on temporary placements before showing the result. A failed constraint leaves the live project unchanged. The build volume check compares the parts’ bounds with the selected printer’s limits.

### Compare fit before and after a fillet

For multiple parts, a background check compares the original and resulting meshes. Expand the **Result** summary to see each flagged pair. Enter a **Minimum gap** from 0 to 20 mm and select **Check fit** to repeat the check. Zero checks for overlap and contact. A positive value also flags smaller gaps.

![Two linked boxes with a reduced overlap after rounding their edges](docs/fit-check.png)

In **Whole project**, red overrides other colours for parts that overlap in the displayed state. Switch between **Original** and **Result** to compare. The example reduces the intersection from 2,592 to 1,995.4598 mm³. The parts still intersect.

The check uses bounding boxes to skip distant pairs, then measures intersection volume or separation on closed meshes. It examines two static positions. Use the motion study for intermediate poses. If analysis times out or fails, fit remains unverified. Applying a fillet is still possible.

### Locate an intersection

Expand the fit summary and choose **Show intersection** beside an overlapping pair. Omega hides the other parts, makes the selected pair translucent and displays their shared volume in red. Drag to orbit. Switch between **Original** and **Result** to compare the same pair from the same angle. If the fillet removed the overlap, the view opens on **Original**. A state with no penetration shows both parts without a red region.

![Translucent linked parts with the shared rounded volume in red](docs/intersection.png)

**Hide intersection** restores the assembly. **Cancel loading** stops the selected calculation. The viewer builds only one pair on demand and limits each intersection to one million triangles. If this takes over 60 seconds or exceeds the limit, the numeric comparison stays available. The red geometry is temporary and never enters the printed model.

## Blend outside corners in 1.20

Choose **Box**, open **Mesh fillet** and click **Select corners (8)**. On the default box this selects all 12 edges. Enter 3 mm and choose **Apply to mesh**. To blend just one corner, clear the selection and pick its three incident edges. The status line counts the spherical corners in the selection. Undo restores the previous body.

![Rounded box with all eight corners blended](docs/rounded-box.png)

A spherical patch joins three mutually perpendicular, convex straight edges. By default all three use the same constant radius. A 20 mm edge with equal blends at both ends needs a radius below 10 mm. The tool cannot automatically coordinate oblique junctions, inside corners or more than three incident edges.

### Use different radii at one junction

Open **Individual radii** and set the start and end of one selected edge to 1 and 2 mm. Leave the others at 3 mm. Enable **Blend unequal radii** before applying. This option starts off each time you open the dialog. When it is off, a conflicting selection leaves the part unchanged.

![Opt-in radius transitions on a box](docs/transitions.png)

At each selected junction the largest of the three local end radii sets the spherical corner radius R. An edge already at R needs R of length at that end. A smaller edge needs 2R. The first R fits the sphere and the next R transitions to the smaller size. In the example, the narrower edge needs 6 mm at each end. Its length must exceed 12 mm. The remaining span tapers between 1 and 2 mm. The transition uses a sampled cubic curve with zero slope at each end. The resulting mesh is faceted.

Use equal radii or leave the corner unselected if an exact dimension must be maintained up to the junction. A clearance warning means you should reduce the radii or select fewer corners. Inspect thin walls and neighboring cuts in layer preview before printing.

## Round a rim or bore in 1.18

Choose **Bushing**, then **Mesh fillet**. The **Circular edges** list shows the two outside rims and the two bore openings. Each entry shows the diameter and the centre in local XYZ coordinates. Pick an opening in the list or click its outline. The full loop turns amber. Expand **Individual radii** to give each selected loop its own radius or a pair of opposite radii. For example, try 1.5 mm on the bore and 2 mm on the outside rim at the same Z. Choose **Apply to mesh** and inspect the result in layer preview. Undo returns to the original parametric part.

![Bushing with one outer rim and one bore opening selected](docs/circular-fillet.png)

For straight edges, switch to **All segments**, **Inside** or **Outside**. Selecting a segment replaces any selection of its complete loop and vice versa. Changing the filter alone retains selections. The detector accepts closed, regularly spaced polygonal loops with at least 12 sides at a right angle to a planar cap. It can also recognize a deliberately polygonal part, so check the highlighted path before applying a cut. The radius must be smaller than the loop radius. Reduce it if cuts overlap or the wall is too thin.

## G-code review in 1.16.1

The native FDM reviewer reports the line, parameter and nearby command text for malformed or duplicate values. It rejects numbered commands, checks for stacked G or M commands on reviewed moves and mode changes, and handles mixed line endings. If review stops, keep the message and check the slicer profile and custom start or end commands before slicing again. Commands specific to firmware may fall outside the reviewer’s coverage.

## Recover a project

Open **History** beside **Save project** to see recent drafts across all projects in this local profile. **Download** saves a separate .omega3d copy. **Restore** replaces the current plate and supports Undo. After an upgrade, the app imports a valid legacy draft when it finds no usable history. It removes that draft only after the new write commits.

![Project history with restore and download controls](docs/recovery.png)

Wait for **History · Saved** before closing. **History · Check** means the app skipped an unreadable draft. Inspect the recovered plate and download a copy. If **Save manually** appears, use **Save project** immediately and check available storage. Local history keeps up to 12 snapshots and 192 MB of serialized projects. Large plates leave room for fewer versions. Rapid edits can share one snapshot. New and Open also use this shared history.

Keep separate files for important projects. Clearing the local profile removes history, and anyone with access to the profile can read those drafts. Avoid editing in multiple windows because the latest committed snapshot opens at startup.

## Inspect a part before slicing

Select a body, expand **Mesh engineering** and choose **Inspect walls & overhangs**. Enter a wall limit suitable for your material and process. Adjust the angle to flag downward surfaces shallower than that angle from horizontal. A horizontal underside on the bed is excluded. This check uses the current orientation and ignores support from other bodies.

![Inspection of a flange with a 6 mm web and a 6.5 mm limit](docs/inspection.png)

Red marks a triangle with at least one inward path shorter than the limit. Amber marks an overhang and purple marks both. Grey marks unmeasured triangles without an overhang flag. Teal means the available samples met the limits. Choose **Show thin points through walls** to see where short paths start. Drag **Clip above Z** to reveal internal geometry. **Export samples CSV** writes valid ray origins and distances in millimetres. Coordinates use the bed-centred workspace and triangle indices refer to this inspection mesh.

![A 36 mm box with 1 mm walls and a sealed cavity, clipped at 32.4 mm](docs/cavity.png)

For resin, investigate every sealed cavity before slicing. An open channel alone does not establish adequate venting or drainage. A floating shell has no bed contact of its own. Check layer previews for islands and the need for support. Closing this panel leaves the original body unchanged.

This is a sampled screening tool. Corners can produce very short paths, oblique rays can overestimate wall thickness and small features can fall between probes. Check the reported coverage. Simplify or remesh dense imports on a copy first. That conversion can change fine details.

## Find a printer that fits

Select **Browse FDM presets** to search 1,012 planning presets from 30 bundled PrusaSlicer 2.9.8 files. Search by model or nozzle size and narrow the results by vendor. **Fits current placement** checks the current orientation and position of every body against the rectangular build volume. It does not rotate or rearrange parts. **Use build volume** changes the project bed. Undo restores the previous selection.

![Creality build volume search](docs/library.png)

These are 235 vendor model IDs with multiple nozzle and machine variants. Planning presets support geometry previews, cost estimates, project saving and model export. The local origin stays at bed centre. 3MF placement includes the vendor XY offset. Confirm origin and placement when reopening in another slicer. Keep clearance for clips, excluded regions, supports, brims and purge structures. Omega does not import start scripts, temperatures or machine commands from this library. Choose a matching profile in your manufacturer slicer for printing.

## Material studio

Choose **Render** with a body selected. Pick one of eight finishes and adjust roughness, metalness and clear coat. Layer lines simulate build layers along the world Z axis. Zoom in to inspect fine bands. Isolate a part or copy its finish across an assembly. Drag to orbit, change light angle and exposure, then export a 2048 × 1536 PNG. Transparent mode omits the floor and shadow.

**Apply finishes** saves the per-body settings in the project and supports Undo. **Cancel** discards preview edits. Lighting and view controls are session settings. The modelling view, tool assignments and print files keep their original colours and geometry. This preview cannot predict actual surface quality or colour.

![Silk PLA on a twisted vase](docs/materials.png)

## Getting started

Start with the twisted vase or choose New for a blank plate. Pick a printer to set nominal build dimensions. X and Y use the bed centre, Base Z is measured from the plate before tilt. Rotation is about the centre. Use Drop to bed after tilting to set the lowest point to Z zero. Dimensions apply before rotation. Click a part or its list entry to edit it. Save a separate .omega3d project to keep parameters. Check History for local autosave status. Ctrl+S/O, Ctrl+Z/Y, Ctrl+D and Delete are supported.

Export STL writes all parts as separate triangular shells in millimetres, without colours or Boolean merging. Bounds checks use rotated geometry. Overlap warnings use bounding boxes and can be conservative. For wall screening, use Print inspection. For inter-part gaps, use Motion study. Neither establishes structural strength or slicer compatibility. Inspect the file and configure your actual machine in a dedicated slicer. Use a validated slicer and printer profile for machine-ready output.

## CAD workspace

Run `node example.mjs` after installing dependencies and open `dist/CAD-workshop.omega3d` to explore four editable shapes. The sketch and sweep are grouped so you can test assembly movement. The filleted block has an editable boss, bore and recessed pocket.

The Model toolbar opens the feature editors. Use **Preview solid** after changing parameters. Drag the preview to orbit and use **Create solid** to place it on the plate. Select the body and use **Edit** to change the feature later. The displayed dimensions are the bounds of its tessellation. Wireframe, grid visibility and the orientation indicator help with inspection.

| Tool | How to use it |
|---|---|
| Sketch | Drag vertices or enter XY values for a closed 3–20 point polygon. A anchors the solve. Each row controls the edge to the next vertex, with the last returning to A. H and V enforce horizontal or vertical orientation. Select any other edge as the reference for Equal length, Parallel or Perpendicular. Turn measures a signed angle from that reference. Angle measures from +X. Positive angles rotate counterclockwise. Deleting the reference vertex releases dependent rules. Click a vertex letter to fix or release its entered coordinates. Gold vertices are anchored. Zero length leaves that dimension free. Use + Point dimension to drive the distance or signed X or Y displacement from one vertex to another, including diagonals. Removing a vertex drops its dimensions. Apply constraints updates solved coordinates. Set the height and optional corner fillet before extrusion. |
| Fillet | Select a Box to modify it or use the tool with a different selection for a new rounded box. Choose the vertical, top, bottom or complete edge set. Vertical edges accept two radii along each edge's parameter direction. Use one radius for other sets. The editor limits each radius to less than half the smallest dimension. |
| Loft | Blend three rounded rectangular sections. Waist scales the middle profile by percentage. Control top width, depth, offset, height and rotation. Ruled mode connects adjacent sections with straight segments. |
| Sweep | Move a circular or square profile along a cubic Bézier rail in the XZ plane. Reach sets the vertical tangent lengths. Tight bends can fold a section over itself. Inspect the result before printing. |
| Assemble | Choose the moving component, select a reference and keep positions, align centre axes, stack above or place to the right. Stack and side accept a clearance in millimetres. Membership is shown by A and a number in the object list. |

The sketch solver rejects unresolved or crossing profiles. It supports one polygon per feature. Use Boolean subtraction for cut-outs. Use **Edge fillet** to pick individual edges on an existing body. A loft or sweep uses the editor's generated sections and rail.

### Feature history

![Feature history for a bored cylindrical boss](docs/feature-history.png)

Open **Feature history** inside Sketch, Fillet, Sweep or Loft. Add up to 24 operations to a base feature. The following examples use the default Top plane.

- **Boss** adds material above a flat top. Choose coordinates that touch the top face.
- **Hole** cuts through the entire body, including previous bosses.
- **Pocket** cuts down by the specified depth. After a 5 mm boss, a 10 mm pocket away from the boss reaches 5 mm into the original top face.

Use the arrows to reorder operations. Clear a checkbox to suppress one while retaining its dimensions. Use × to remove a step. **Preview solid** rebuilds the sequence and reports the first failed operation. A disconnected result or a cut that misses the part cannot be committed. **Cancel** discards the draft.

Save an Omega project to keep the editable sequence. STEP carries the rebuilt geometry. Imported meshes, sculpt strokes and arbitrary face references are outside this history. A boss on a curved or sloping top can fail because it has no flat contact area.

**Export STEP** in the editor writes one feature in its own CAD coordinates before plate placement. Save the .omega3d project to retain editable feature definitions, cached meshes and assembly groups. Earlier versions do not interpret the new features. Sculpting, hollowing, selected-edge fillets and Boolean operations bake the geometry into mesh solids. Keep a project copy for later design revisions.

**Edge fillet** opens a wireframe. Pick edges in the viewport or toggle them by approximate length in the list. Rotate to separate overlapping edges. Use the common radius or expand Individual start and end radii to override either endpoint on each selected edge. Blank fields inherit the common value. Direction follows the CAD edge parameter. The worker uses native feature geometry when available. For other bodies it sews the triangles and merges coplanar faces. The worker keeps the same CAD shape from picking through rounding. The former 600-triangle cutoff has been removed. Dense bodies can run out of memory or exceed the two-minute operation timeout. The normal 100,000-triangle project limit still applies. Small radii, tangent chains, disconnected shells and intersecting blends can fail. Undo restores the source feature. Save a copy before converting to mesh.

**Mesh fillet** now rounds straight inside and outside creases on a closed, consistently wound mesh. Inside edges appear violet and add material. Outside edges appear cyan and remove material. Selected edges turn amber. The dropdown filters the list without clearing existing selections. Click an edge on the wireframe or use the list, which shows up to 200 edges per page.

![Tapered inside fillet on an angle bracket](docs/inside-fillet.png)

To reinforce an L-bracket, filter the list to **Inside**, select the corner and try a 2 mm radius. For a taper, expand **Individual start and end radii** and enter two values. The direction follows the mesh segment. **Apply to mesh** replaces the body with a solid mesh. Use Undo to restore it. The operation merges contiguous collinear edges with matching adjacent planes. Inside fillets compare the added volume with the expected tangent arc. A clearance warning leaves the part unchanged. Reduce the radius or apply fewer edges together.

Check the result in layer preview. A nearby wall can interfere, especially with a large outside cutter. The volume check cannot guarantee clearance everywhere. Freeform curved paths and junctions beyond the three-edge case above remain limited. Try **Edge fillet** on a CAD feature.

**Assembly updates** start with a tree of component relationships. The reference group stays anchored when joining two groups. Resize the reference or edit a feature and the connected components regenerate their positions. Side uses projected bounding widths along the original placement axis, which rotates with the group. Stack uses reference height. Concentric preserves vertical offset. Keep preserves the initial relative position. Choose Left, Side, Front, Back, Stack or Below to mate opposing bounds, or Center to coincide all three centres. Reopen Assemble to edit gaps and relative Z rotations. Rotations are measured from the reference component. Moving or rotating a component moves the whole group. Duplicate creates an independent copy. **Linked copy** shares the geometry definition across occurrences. Edit a dimension, native CAD feature or mesh on any instance to update its siblings and regenerate connected mates. Positions and colours remain local. Unlink separates the selection. Boolean operations consume the operands and produce a separate solid. Removing a component also removes its incident mates. Surviving connected groups retain their internal mates.

Tilt a component about X or Y, or use Assemble to edit a specific joint’s relative X, Y and Z angles. The solver composes rigid transforms about the part centres in ZYX Euler order. Tilted mates use projected box extents in the reference frame. Drop to bed moves the whole group. The displayed Euler angles can change representation at a 90° pitch. Check for collisions manually after a change. Older groups have no recorded clearance and retain rigid placement. Dissolve and rejoin to add dimensional mates. Separate stacked groups for printing and inspect clearances.

**Surface mating**. Select the moving component, open Assemble, choose an external reference and select Pick two surface points. Enter a clearance, click Join components, then click the moving surface and the reference surface in that order. Orbit between clicks if needed. Escape cancels picking. The solver opposes the two triangle normals and applies the gap along the reference normal. Twist rotates about that normal. Anchors scale with local dimensions. Recreate them after topology changes because a saved point may no longer lie on the new surface.

**Distance loops**. Reopen Assemble and expand Close a distance loop. Choose another member of the assembly, then a mate on the connecting path whose clearance can change. Set the centre distance in mm. Omega adjusts the clearance and updates the connected branch when dimensions change. Edit the loop or remove it to regain manual control of that clearance. Conflicting or unreachable closures roll back the edit. The solver supports up to 16 distance constraints per group. Version 1.33 solves interacting clearances together when they have distinct drivers. If the joint solve stalls, Omega tries individual clearance changes. Some feasible layouts can still fail to converge. Multiple solutions can exist, so inspect the resulting position and check for interference.

**Try the [four-part example](examples/Coupled-clearances.omega3d)**. Open the project and select the orange fourth box. Change Width from 36 to 42 mm. The horizontal gap changes from 6 to 0.3 mm and the vertical gap from 6 to about 11.014 mm. The two distances from the first box to the third and fourth boxes stay fixed. Undo restores both clearances. This example demonstrates geometry only. The upper boxes are suspended above the bed.

![Front view of the four-part assembly with the orange end block widened to 42 mm](docs/coupled.png)

**Minimum clearance in 1.34**. In **Assemble**, enter a minimum of 0–1000 mm beside a gap to protect that mate during later edits. A zero minimum prevents negative values. Clear the field to remove the limit. The current gap must already meet the minimum. Set a separate minimum on each mate you want to protect.

Open [the protected example](examples/Minimum-clearances.omega3d) in 1.34 or later. Both driving gaps have a 0.5 mm minimum. Changing Box 4 from 36 to 38 mm succeeds. Trying 42 mm would reduce the horizontal gap to 0.3 mm, so Omega restores the previous edit state. Older builds ignore the limits.

![Minimum clearance fields beside driven assembly gaps](docs/minimum.png)

A single distance loop can switch to the other position if the nearer solution violates the minimum. Check the placement after each change. A coupled solve can reject a result even when a different solution exists. The limit applies to the mate parameter only. It cannot guarantee the shortest distance between actual surfaces or prevent interference elsewhere.


The CAD worker uses [Replicad](https://github.com/sgenoud/replicad) and its [Open Cascade build](https://www.npmjs.com/package/replicad-opencascadejs). Versions are locked in package-lock.json. See license.replicad.txt and license.replicad-oc.txt. Run npm run build to regenerate the worker after replacing either dependency.

## Motion and interference

Select a body on a plate with at least two parts and open **Motion study**. The preview uses separate transforms, so playback leaves the plate and its constraints unchanged.

- **Static interference** checks every pair. Amber indicates a separation below the minimum gap, orange indicates contact and red indicates intersecting material. Overlap is measured in cubic millimetres. A clear result means no violation was found at the requested threshold.
- **Slide** translates the selected body along X, Y or Z. Set signed travel in millimetres.
- **Hinge** rotates by signed degrees around a line through the selected centre plus the three pivot offsets. Choose local coordinates to rotate both axis and offsets with the selected part.
- **Move assembly together** carries the entire selected group rigidly. Motion checks pairs across the moving and stationary sets. Use the static check for internal interference. Moving one member alone temporarily ignores its mates.

Select **Check interference**. Choose a sample on the coloured timeline, drag the slider or use **Play**. Export CSV records flagged pairs and clear poses. Changing any parameter invalidates the previous results. The study accepts 1–120 equal intervals, up to 50,000 pair checks and a 90-second calculation budget. Narrow collisions can fall between samples. Increase resolution and verify critical dimensions separately. The analysis uses tessellated geometry. It does not determine force, deformation or continuous collision time. Slicer placement checks remain conservative.

### Check between poses in 1.27

For a slide or hinge, enable **Check between poses** before running the study. Omega searches for penetration even if a part touches another part or falls below the minimum gap at either end. It tests the midpoint and compares the gap with the maximum distance any moving point could travel from there. If the gap could close, Omega subdivides the interval. For a rigid assembly, each part has its own distance bound around the common pivot.

Try [Slide-crossing.omega3d](examples/Slide-crossing.omega3d). Select Body 1 and choose **Slide**, world X, 50 mm travel, one interval and 0.5 mm minimum gap. Run once with the extra check off and then on. Both original positions pass. The extra check finds 500 mm³ of shared material at 25 mm.

![Two boxes intersect at an extra pose halfway through a 50 mm slide](docs/adaptive-motion.png)

Select an original sample to read the status of the interval that starts there. The CSV adds the same information in `interval_end` and `interval_status`. Inserted poses have blank interval fields. Playback advances one displayed pose per tick, so unequal distances can take equal time.

| Interval status | Interpretation |
| --- | --- |
| Separated | The motion bounds exclude a violation at the selected clearance within mesh and numerical tolerances. |
| Detected | An extra pose revealed overlap, contact or a gap violation. Select the added pose to inspect the pair. |
| Endpoint flagged | An endpoint touches or falls below the minimum gap. The search found no penetration. |
| Endpoint overlap | At least one endpoint already overlaps. Omega skips the interior search for that interval. |
| Unresolved | The search could not settle this interval. Its first mark is purple unless a contact or gap warning takes priority. Reduce travel or isolate fewer parts and check again. |

The search stops at the first overlap it finds in each interval. It checks up to 16 levels and 128 extra poses per interval. The whole study allows 1,024 extra poses within the overall 50,000 pair checks.

### Read the overlap transition

Select the first overlapping sample. If the study started without overlap, **Overlap transition** gives two positions along the direction of travel. At the outside position no pair exceeds the overlap threshold of 0.000001 mm³. At the inside position at least one pair exceeds it. A part can already be touching at the outside position. In the slide example, the boxes first touch at 10 mm and the additional sample shows overlap at 25 mm.

Omega halves the transition interval until it spans at most 0.001 mm or 0.001° or the study budget runs out. Check the actual span in the CSV columns `nonoverlap_position` and `overlap_position`. These describe the entire assembly. When several pairs overlap, the transition may concern only one of them. Earlier brief collisions are possible. Use a separate engineering analysis for impact timing, loads and deformation.

### Try the lever and stop

Open [Lever-stop.omega3d](examples/Lever-stop.omega3d), select Body 1 and use Hinge with world Z, ΔX −20 mm, ΔY and ΔZ zero, 180° and 36 intervals. At a 0.5 mm minimum gap the stop intersects the lever at nine samples from 70° through 110°. The lever is intentionally above the plate for this study. Do not slice this project in its assembled pose.

![Lever interference and sampled timeline](docs/motion.png)

## Production & cost

The Windows installer includes the standalone [PrusaSlicer 2.9.8](https://github.com/prusa3d/PrusaSlicer/releases/tag/version_2.9.8) console engine, profiles, licence and source links. The engine runs locally as a separate process. No additional slicer installation is required. Offline modelling and simulation work without it. Production is an experimental FDM integration. Optional file transfer is available after a native FDM slice.

1. In PrusaSlicer, configure the correct machine, nozzles, filaments, temperature limits, start/end routines, supports, purge volumes and print settings. Export a single configuration INI. Only use trusted files. Configuration files can embed arbitrary printer commands. Scripts and substitutions are rejected. Do not use the repository test fixture on hardware.
2. Select Prusa MK4S, MK4S MMU3, XL 2T or XL 5T in Omega. Place parts on the bed. A bounding-box test allows touching faces but rejects intersecting bounds, including some interlocking assemblies. Select **Production & cost**. Colours default to consecutive tools. Explicitly assign any additional colours to shared tools. Change assignments as needed. The native engine uses these assignments and the INI, independently of simulation settings.
3. For multiple assigned tools, review the amber tower reserve. Omega chooses coordinates clear of the body bounds, sets the width and requests a wipe tower. PrusaSlicer determines actual depth and purge volumes. If it cannot fit, move the objects or adjust the width. With one assigned tool Omega disables the tower.
4. Open **Print settings** for optional job overrides. Set layer height, perimeter count, top and bottom solid layers, infill density and pattern, or support generation. Blank fields inherit the trusted profile. Overrides are written to a temporary configuration and cleared when you reopen Production. Layer height overrides must be at least 0.05 mm and at most 80% of the smallest active nozzle diameter. Verify your machine and filament limits separately.
5. Select **Slice with PrusaSlicer**, then choose your exported INI. The run uses a temporary project, keeps XY placement, requests text G-code and times out after five minutes. The profile must match the model, rectangular bed, height and tool count. G-code over 192 MB, reported collision errors, missing tool mass or unconfirmed tower generation block saving.
6. **Save G-code for review** and inspect it in an independent viewer. Confirm all configured tools, temperature settings, extrusion, priming, bed and tower clearance, support and purge behavior before any supervised trial. Tower checking covers annotated linear extrusion endpoints only. It is not full collision detection or hardware certification.

The solid estimate uses mesh volume and density with rates in INR/kg for filament or INR/litre for resin. It omits process adjustments. After native slicing the report uses PrusaSlicer’s per-tool gram figures and time estimate. Tower mass is included once. No electricity, depreciation or labour is included. Rates persist locally per printer. Tool assignments and width are session controls, separate from saved project geometry.

### Review native toolpaths

After a successful native FDM slice, choose **Review native toolpaths** in Production & cost. The viewer reads the same G-code held for saving and upload. Select a layer and move **Moves shown** to step through its XY line segments. The white dot marks the current endpoint. Tool numbers start at T0. Turn on **Show travel** to include non-depositing moves. Clear **Fit extrusion** to check placement against the nominal bed. The grid spacing is 10 mm.

![First layer, two-tool calibration job with a purge tower](docs/toolpaths.png)

Under **Print settings**, leave **Arc fitting** on Profile to inherit the INI. Choose **Straight segments** to disable fitting or **G2/G3 with I/J centres** to request curves from PrusaSlicer. Verify firmware support first. Geometry and slicer settings determine how many arcs are produced. Fitting may increase file size on small curves.

Select **Highlight G2/G3 arcs** to show fitted curves in pink. The viewer accepts single-turn XY arcs with centre offsets, absolute centres or signed radii. Full circles require a centre. For helical motion, the viewer shows the XY projection and checks Z endpoints. Non-XY arcs and unsupported parameters stop review. Custom sections remain outside this check.

![G2 and G3 perimeters highlighted on a sliced cylinder](docs/arcs.png)

The job totals show straight and curved XY distances and the highest explicit nozzle and bed targets. Peak speed reflects commanded feed in the displayed moves. Acceleration and firmware limits can change actual speed. Last nonzero heater targets trigger a shutdown warning. Check each physical heater, including inactive tools.

The review rejects annotated XY extrusions with unknown positions or paths outside the nominal volume. It also rejects unavailable numbered tools, inch mode, explicit XYZ resets, nonpositive feed rates and common heater commands requesting more than 290 °C at a nozzle or 120 °C at the bed. These are software screening limits. Your machine, build surface and material can require lower limits.

Only annotated print layers are drawn. The viewer excludes custom sections. It checks arc extrema independently of preview resolution. It cannot model arbitrary firmware commands, tool offsets, priming, homing, levelling, parking or collision clearance. A successful scan does not establish that a file is safe to print.

### Check commanded volumetric flow

Leave **Print flow limit** blank to inherit the trusted INI. A positive override changes the print setting for this slice. Use a calibrated value for the hotend, material and temperature. The smaller positive limit from the print and filament settings is used per tool. Zero in a profile means that limit is disabled.

Select **Colour by flow** in the native toolpath viewer. Blue through amber indicates increasing commanded flow across the job. Red marks a move more than 1% above its effective limit. The 1% display tolerance reduces rounding noise. Grey means the estimate is unavailable. If no limit is configured, the viewer shows rates without an over-limit judgement.

![Flow review of a two-tool job with the layer peak on the purge tower](docs/flow.png)

Click the graph to examine a layer, select **Go to peak** to find the highest estimated rate, or use **Next flagged layer** to cycle through violations. The white ring marks the start of the highest-flow move on the selected layer. With many layers, a graph column can represent multiple layers and selects a flagged layer first. **Export layer CSV** includes the peak tool and G-code line, count of flagged and unknown moves, first flagged line and peak tool limit. Layer and line numbers start at one.

These are estimates from nominal feed and extrusion commands. Acceleration, firmware overrides, pressure advance and actual melt capacity can change the physical result. The analysis includes annotated purge-tower moves. Pure extrusion, retraction and custom sections are outside the estimate. It does not alter the reviewed file.

### Upload a reviewed FDM file

After a native FDM slice, review **Heaters** in the Production panel. Omega lists peak and final commanded targets with the last command and line for each observed heater. For an MMU, material slots share one nozzle. The XL tracks tools separately.

**Upload held** appears if a final explicit target exceeds zero, the file has no explicit positive nozzle heating, or Omega detects annotated deposition with a missing nozzle target or a target below 170 °C. For each affected nozzle, Omega reports the first such layer and line. Reheating later cannot clear an earlier hold. Check the trusted printer profile’s start and end sequences for every tool and the bed, then slice again. The local preview and offline save remain available. Do not print a held job. Omega never appends shutdown commands automatically.

The review reads M104, M109, M140 and M190. It cannot measure temperatures, verify firmware execution or interpret custom shutdown macros. A macro-based profile can therefore be held even when its macro would turn heaters off. A zero target does not certify cooling or overall print safety. This check covers annotated deposition paths. It does not validate a material’s minimum extrusion temperature, warm-up time, stationary priming or every startup macro.

When available, open **Upload to printer server** in the Production panel. Model editing, slicing and saving continue to work offline.

1. Choose [OctoPrint](https://docs.octoprint.org/en/master/api/files.html) or [Moonraker](https://moonraker.readthedocs.io/en/latest/external_api/file_manager/). Enter the server origin including scheme and optional port. Use a trusted HTTPS server with a valid certificate. Path prefixes, redirects and embedded credentials are rejected. Plain HTTP is limited to private or loopback IPv4 addresses with explicit consent. Anyone able to observe unencrypted traffic can read the key and file.
2. Enter a server API key with job-status and file-upload permissions. **Check connection** requests a single status snapshot. A check is valid for two minutes. Omega clears the key when the address or service changes, after successful upload and on panel close. The key is not saved to the project or preferences.
3. Confirm the actual printer, tools, temperatures and file contents independently. **Upload file** displays a native confirmation with the selected printer, destination and byte count. The server receives the current slice with a unique filename. No print, selection or queue action is requested. Check server automation rules independently. A status check alone cannot verify the physical machine.
4. Review the uploaded file and start printing separately on the server. If the receipt is missing or unexpected, check server storage before retrying. Each attempt consumes the destination check.

Simulation files and resin archives are excluded. No automatic device discovery, USB transport, remote start or continuous monitoring is provided.

![Printer server transfer panel](docs/network.png)

### Tune extrusion per tool in 1.29

Open **Production & cost** for a native FDM printer. Under **Calibration tests**, **Extrusion multiplier** changes how much filament PrusaSlicer requests. The separate **Print flow limit** controls volumetric speed. Keep the printer, tool, nozzle, material and profile consistent across trials.

1. Select a tool, leave **Test tile only** checked and start at 0%. **Slice test tile** substitutes a temporary centred 30 × 30 × 2 mm box for the design. It requests four top layers, three bottom layers, 20% rectilinear infill and no supports. The tile skips cube correction and uses no purge tower.
2. Inspect the toolpaths, heater report and material assignment before saving each file. A held job needs review before use. Slice separate trials at −2% and +2% with the same INI. The panel lists the last six flow and retraction results during this session. Label physical samples to match their settings.
3. Compare cooled top surfaces under the same light. Look for smooth, continuous lines. Gaps can indicate insufficient extrusion and ridges can indicate too much. Rule out first-layer, temperature and feed problems before adjusting further. Refine in 0.5 percentage point steps.
4. Choose **Use on plate** beside the preferred trial. Check the restored plate, tool routes and other settings. Slice again using the same profile. Omega checks that the chosen tool has the same initial multiplier. This cannot verify the material or every other setting in the profile.

![Production panel showing a Tool 2 test tile and its multiplier change](docs/flow-trial.png)

The change is relative to the selected profile each time. A +2% trial changes 1.02 to 1.0404. Other tools retain their multipliers. Adjustments are limited to ±5% and resulting multipliers from 0.8 to 1.2. Omega compares the emitted G-code configuration with the requested multipliers before returning the job. Firmware overrides and the actual amount extruded still require independent checks. The profile and source project remain unchanged. Closing Production clears trial selection on the next open.

### Compare retraction distances in 1.30

In **Production & cost**, enable **Calibration tests** and choose **Retraction distance**. Use a trusted native FDM profile with an explicit retraction length. Omega reads the selected tool’s filament override first. A missing override or `nil` uses the corresponding printer value. Tool 2 in the interface is T1 in G-code.

1. Choose a tool. Leave **Test only** checked and start with a 0 mm change. **Slice retraction posts** temporarily replaces the design with two cylinders, 8 mm in diameter and 12 mm tall, separated by a 22 mm air gap. The trial uses the profile’s speed and wipe settings. It skips cube correction and has no purge tower.
2. Inspect the effective length, toolpaths, heater report and retraction count. Review the file before use. Change only the distance in 0.05 mm increments within the printer and material manufacturer’s recommendations. Omega allows a change of ±0.30 mm and a final length from 0.05 to 2.5 mm. These software limits do not certify a setting for a machine.
3. Label each print and compare strands between posts and gaps after travel. Prefer the shortest tested distance that controls stringing without gaps. Check filament moisture and temperature before attributing every defect to retraction.
4. Choose **Use on plate** beside a trial, confirm that the same tool is assigned and use the same INI. Slice again. Omega checks that the starting length still matches. It never edits the source INI or firmware.

![Two-post retraction trial showing effective distance, matching moves and the temporary plate](docs/retraction.png)

**Matched** counts groups of negative E moves on the selected tool within 0.001 mm of the requested distance. This includes retractions split across wipe moves. Custom sections and wipe towers are excluded. Other distances may include tool changes or end-of-print moves. The test requires at least two matching groups and a matching filament override in the emitted configuration. A normal plate may have no qualifying travel moves. The reviewer cannot measure actual filament movement. Firmware-controlled and volumetric retraction profiles are unsupported.

### Temperature tower in 1.31

Open **Production & cost → Calibration tests → Temperature tower** on a supported native FDM printer. Pick one tool. Enter two whole-degree targets that are within the approved range of your filament, hot end and printer. Omega accepts 170–280 °C with an even difference of 10–30 °C. These software bounds do not determine what is safe for your hardware.

**Slice temperature tower** substitutes a 32 × 10 × 32 mm model with three 18 mm bridge spans. It leaves the design and source INI unchanged. The 2 mm base uses the profile temperatures. The tower uses 0.2 mm layers throughout, with no supports, raft, cube correction or purge tower. Use a profile with the selected tool’s first and subsequent print temperatures inside the chosen range. Avoid scripts that override heating, layer height or tool choice.

![Temperature tower showing the three bridge sections, their targets and generated line numbers](docs/temperature-tower.png)

| Section | Layers | Target |
| --- | ---: | --- |
| Base | 1–10 | Profile |
| Bottom | 11–60 | High |
| Middle | 61–110 | Midpoint |
| Top | 111–160 | Low |

The job report identifies the three M104 commands by line number. **Review native toolpaths** shows the target on each test layer. Omega checks the layer heights, active tool, explicit temperature targets at deposition and final nozzle shutdown. M104 does not wait for the nozzle to reach its target. The printer display or independent measurement is needed to confirm actual temperature.

Review all warnings, especially print stability and bridging. The unsupported spans are intentional. Check adhesion and cooling before testing and stop if a section detaches. Compare sagging, stringing, surface finish and layer bonding across sections. Confirm the preferred temperature on a separate print before updating your material profile. No setting is automatically transferred from the tower to a production plate.

### Dimensional calibration

Use **Calibrate printer** to add a 20 mm cube. Print with the intended material and profile. Measure the cooled cube along each printer axis. The app stores readings between 19 and 21 mm per printer. Recheck larger errors, belt tension and extrusion before trying to compensate.

Choose one correction method.

- **Production & cost → Apply cube correction to this slice** uses the saved readings for native FDM. Check all three measurements and edit them for this job if needed. The option starts off each time you open Production. It leaves the design, mates, history and ordinary model exports unchanged.
- **Apply to selected part** changes the outer dimensions of an unrotated part directly. Hole dimensions and independent design features retain their settings. Do not follow this with a second correction in Production.

![Production panel with a 19.8 mm X reading and a 101.010 percent X correction](docs/job-calibration.png)

The job correction multiplies each printer axis by 20 divided by the reading. A 19.8 mm X measurement yields 101.010% X scale. Omega scales the entire plate about the bed centre in XY and the bed surface in Z. This includes holes, gaps, positions and rotated geometry. Shared colour boundaries stay aligned. The preview, solid cost estimate, build volume checks and purge tower placement use the adjusted geometry. Editing a measurement invalidates the previous slice.

Use the same material and profile across the plate. Omega rejects nonzero PrusaSlicer filament shrinkage settings when this option is on. Check other slicer or firmware corrections separately. Verify the result with a second print. One cube cannot distinguish proportional shrinkage from a fixed dimensional offset. This tool never writes firmware settings.

### Integration verification

Set `OMEGA_LINEAR_RUNS` to repeat the two-cylinder linear slicing test up to 100 times. See [the audit notes](BENCHMARK.md) for the repeatability findings.

Run `npm run test:native -- /absolute/path/to/prusa-slicer` for synthetic two-tool XL, single-tool, process override and relocated tower tests. The two-tool test checks actual G-code against the reserved tower rectangle. Optionally append a trusted XL 2T exported INI path. The test never sends output to hardware. On Linux after building, run `python production_test.py /absolute/path/to/prusa-slicer` to exercise the UI with a test bridge to the bundled native adapter. Windows dialogs, firmware and actual printers require separate verification.

## Model import and automatic repair

Choose **Import model**. Start with **New** for an empty plate. Imported geometry becomes editable triangular solids. Keep the original CAD files for parametric edits.

| Format | Handling |
|---|---|
| STL | ASCII or binary geometry in millimetres |
| OBJ | Combined mesh geometry in millimetres. External textures and MTL files are ignored. |
| STEP / STP | Local Open Cascade tessellation in millimetres with 0.08 mm linear deflection. Mesh colours are used where available. Conversion times out after 60 seconds. |
| 3MF | Single Core model, build items, component transforms, units and object-level base colours. Per-face paints, textures, multi-file assemblies and vendor print settings are unsupported. |

The standard repair path welds vertices on a 0.001 mm grid, removes repeated and collapsed triangles, patches isolated three-edge gaps with sides up to 1 mm, reconciles neighbouring face orientation and reverses overall negative volume. It rejects unresolved open or non-manifold edges. Check small features and nested shells after import. Limits include a 24 MB file, 100,000 triangles, 50 bodies and 50,000 unique vertices per body. Multiple imported parts retain their relative placement and are centred as a group. Check for overlap with existing parts.

### Dense binary STL in 1.2

Closed binary STL files with 100,001–2,000,000 triangles use a separate worker and indexed storage. This path joins exactly matching float32 vertices, checks for degenerate faces and opposite edge pairs, and corrects overall reversed winding. It cannot repair gaps, detect every self-intersection or check each nested shell independently. Keep the source STL. Save a project manually when the autosave warning appears. Older versions cannot open packed bodies.

Colour 3MF export and the native slicer accept up to two million triangles per plate. The smaller import limits still apply to reading 3MF. Editing tools that rebuild meshes still have their own size limits. Very large models can pause the interface during validation, saving and export. For dense parts, start with placement, layer inspection and export.

Run `npm run benchmark` for the synthetic 1,997,568-triangle cube import, project reload, volume check and binary STL export. For optional native slicing, append `-- /path/to/prusa-slicer`. See [benchmark observations](BENCHMARK.md). `npm run test:native -- /path/to/prusa-slicer` separately checks the native handoff with a 101,568-triangle mesh and a synthetic profile. Neither test certifies hardware.

### Placement and measurements

Select **Centre & fit to bed** to move the selected solid to the centre at Z zero. Oversized models shrink uniformly with 1 mm clearance at the edges and top. Check the resulting dimensions before manufacturing. Undo restores the previous placement and scale. The command may reposition a solid over other objects, so check the plate status.

The properties panel reports triangle count, enclosed mesh volume and surface area. These geometric measurements exclude process settings such as infill and supports. Body dimensions must be 1–1000 mm. The project limit is 96 million characters, with a 96 MB file limit on reopen.

## Sculpt and hollow

![Voxel remeshed box with the Inflate brush and front face protection](docs/remesh.png)

Open **Sculpt & hollow**. Raise and Carve move the surface along the sampled normal. Flatten projects towards the local tangent plane. Crease pinches and cuts, Pinch draws vertices together and Smooth averages neighbouring vertices. Drag across one body. The amber ring shows the radius on the tangent plane. A worker previews the evolving surface during the stroke and coalesces samples when the mesh is expensive. The preview uses the original surface for picking. Release to apply up to 128 samples as one undoable stroke. If the preview is still computing, a worker finishes the latest sample set. Press Escape while dragging or choose Cancel while waiting to discard the stroke. A pending commit times out after 60 seconds. Switch Off to orbit. Mirror X reflects samples across the world X plane through the part centre.

The orange shading shows the current brush footprint and its mirrored position. Its intensity follows falloff and pressure. The shader uses the visible surface, so its shading is approximate where the original mesh and evolving preview diverge. The underlying edit uses the nearest sampled point on the original surface. The visual overlay never enters exported geometry.

**Pen pressure** multiplies strength by the pressure reported by a pen. Turn it off for constant strength. Mouse input always uses the full selected strength. The brush samples after movement of one fifth of its radius, so changing pressure while stationary does not add a new sample.

![Mirrored sculpt footprint and live preview](docs/brush.png)

**Inflate and Deflate** move each vertex along its own area-weighted normal. Front faces only skips vertices whose normal points away from the nearest brush sample. It helps protect thin backs but cannot distinguish hidden surfaces facing the same way. Smooth falloff softens the centre and edge. Linear gives an even ramp and Sharp concentrates the effect near the centre.

**Voxel remesh** samples the volume from three directions and reconstructs a closed surface. For a 36 mm part, start at 2 mm. Smaller spacing preserves more detail and uses more memory. The padded grid is limited to 1.2 million samples and the output must fit 50,000 vertices and 100,000 triangles. Increase spacing if a grid or output is too large. The command converts the selected part to a mesh, replacing any editable CAD history. Save the original first. Inspect critical dimensions, drains and internal cavities in the layer preview. Use Undo if detail has disappeared. For dense binary STL, use Remesh or Simplify before brushing.

**Dynamic topology** subdivides triangles touching the brush footprint and splits shared edges on neighbouring faces. Detail controls target edge length in millimetres. Start near one quarter of the brush radius. Smaller values use more triangles. Refinement runs during the stroke and only adds detail. Use gentle strengths and inspect for folds or self-intersections.

**Mesh engineering** reports welded vertex count, triangle count, area, boundary edges, edges shared by more than two faces and degenerate triangles. Simplify reduces detail within a selected tolerance. Convex hull encloses all vertices and fills openings and concavities. Both convert the part into a mesh. A zero boundary count alone does not establish printability.

Hollow selected subtracts an interior formed by eroding the body with a faceted sphere of the requested radius. A positive drain diameter cuts centrally from below towards mid-height. Zero creates a sealed shell. The calculation runs in a worker with a 30-second limit. Inspect cross-sections for trapped cavities, adequate vents and wall thickness. Additional drain holes can be cut with Boolean subtraction. Never print a sealed resin cavity. Mesh edits bake the transformed geometry into a Solid.

## Multicolour preparation

Assign a body colour in Appearance. **Export colour 3MF** writes the plate as separate build items with a shared base material palette. In a compatible slicer, confirm that each colour has the intended filament assignment and configure purging. Some slicers ignore base colours. STL has no colour assignments.

For MK4S simulation, enter an increasing list such as 5, 10 before exporting. The preview changes segment colours and the output inserts a manual M600 pause before each specified one-based layer. These are independent of body colours. Use Production for automatic routing and purge towers on supported multi-tool printers.

## CAD and slicing preview

Select Plate for a corner-rounded plate with four mounting holes. Inset measures the distance from each adjacent edge to the hole centre. Bushing adds a centred circular bore. Flange repeats holes around a pitch circle. Diameter and count changes that would touch or overlap other holes are rejected. Edit dimensions before setting a larger bolt circle. Versions 0.1 and 0.2 share the project format, but 0.1 cannot open the new shapes.

Choose a printer and select Preview layers. Each part must sit on the bed with its bounding box separated from other parts. The worker rounds each part height to the nearest layer, intersects transformed triangles at layer midpoints and joins contours at 0.0001 mm resolution. Drag the layer slider to inspect paths. Close the dialog to cancel generation. Layer height resets when reopening. Process settings are session-only. Downloads are capped at 128 MB of generated layer data.

### Boolean CAD

Position two parts so they overlap, select the base part and scroll down the properties panel. Choose Union, Subtract tool or Intersection, choose a second body and click Combine bodies. Manifold evaluates both transformed meshes. The resulting Solid replaces both operands. Undo restores them. The result retains its triangle mesh, position and dimensions in the saved project, without a parametric feature tree. Earlier versions cannot reopen solids. Save large projects manually because local recovery storage is limited.

### Automatic supports

Orange posts mark bed-accessible undersides sampled every 4 mm at 45 degrees or steeper from vertical. FDM uses single-wall columns with a nominal one-layer gap. Resin uses tapered tips. The toggle affects both preview and export. This simple grid can miss narrow features, obstacles near the post edges, internal bridges and islands. Inspect every layer. Posts are independent of the design STL.

### Built-in simulation compatibility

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

## Native resin export

Choose **Prusa SL1** or **Prusa SL1S SPEED**, then open **Native resin export** in the Windows app. Geometry comes from the `resources/profiles/PrusaResearchSLA.ini` printer presets distributed with the bundled slicer. The usable plate is inset from the screen. Omega translates centred coordinates to the LCD once and disables automatic rearrangement.

| Model | Usable XYZ in mm | Portrait masks | Archive |
| --- | --- | --- | --- |
| Prusa SL1 | 118 × 66 × 150 | 1440 × 2560 | .sl1 |
| Prusa SL1S SPEED | 127 × 80 × 150 | 1620 × 2560 | .sl1s |

1. Select 0.025, 0.05 or 0.1 mm layers. Enter normal and initial exposure times calibrated for the actual resin, layer height and printer. Fade layers control the transition to normal exposure. The PNG inspection settings and supports are separate.
2. Optional branching supports use the native slicer with 5 mm elevation and a 2 mm pad. Leave 10 mm at every bed edge and 7 mm above the model. Check for detached islands, pad conflicts, suction cups and blocked drains. Motion and other material parameters use slicer defaults.
3. Select **Slice archive**. Review the estimated resin usage, layers and time. Changing any setting invalidates the result. **Save archive** enforces the selected model's suffix. The limit is 256 MB per archive.
4. Open the saved file in an independent compatible viewer before printing. Inspect masks, supports, exposure and printer settings. Physical qualification remains pending. Do not rename these files for other machines. Elegoo profiles still provide inspection images only.

![Native resin export](docs/native-resin.png)

### Review resin islands

After slicing an SL1 or SL1S archive, review the island and blank-layer counts. The scan reads the actual portrait LCD masks, including native supports and the pad. It treats pixels with a grayscale value of at least 128 as exposed. Pixels must share an edge to form a region. After the plate layer, a region with no exposed pixel directly beneath it is an island candidate.

![SL1 island review with one candidate on layer 21](docs/islands.png)

Use the one-based layer number to locate each candidate in an independent viewer. Z is the top of that layer. XY locates one pixel inside the region in bed-centred millimetres. The table shows up to 100 candidates and **Export island CSV** includes up to 10,000. Counts cover the whole archive. Changing settings clears the report.

Inspect any blank layers, add supports or change orientation where needed, then slice again. A one-pixel overlap counts as contact even if it would be too weak to print. An island that continues into later layers is flagged at its first unsupported layer. This check cannot predict adhesion, peeling, suction or successful printing. It does not modify masks or start a print.

## Compatibility and signing

Run `npm run test:printers -- /path/to/prusa-slicer-console.exe` to exercise all ten built-in presets with synthetic geometry. Without an executable this command checks profiles and previews only. The four Prusa FDM configurations run native single-tool tests. The MMU3 and both XL configurations additionally exercise all tools with a 90 mm tower. A 45 mm tower exceeded the reserved depth in the five-material MMU3 fixture. Review actual purge and material settings independently. Ender and Kobra checks cover simulation G-code. Mars and Saturn checks cover contours and timing. Both SL1 series models exercise archive export with and without supports. These tests do not qualify hardware.

Append `--report new-file.json` to the native command to save the results. Run `npm run test:printers -- --report preview.json` for preview checks alone. Both commands refuse to overwrite an existing report.

[Recorded 1.59.0 results under Wine](docs/printer-checks-1.59.0.json) cover ten presets. Never print the synthetic fixtures.

| Configurations | Software evidence |
| --- | --- |
| MK4S, MK4S MMU3, XL 2T and XL 5T | Eight native jobs passed without upload holds. Both deliberately incomplete XL shutdown sequences triggered holds. |
| SL1 and SL1S SPEED | Four native archives passed mask checks, including supported jobs. |
| Ender-3 V3 SE and Kobra S1 | Simulation only |
| Mars 5 Ultra and Saturn 4 Ultra 16K | Contours and timing only |

The test-signed build uses a short-lived self-signed Authenticode certificate for the app and installer. Windows does not trust it by default. The public PEM is for independent inspection. Do not add it to a trusted root store. The preview has no trusted timestamp. For local reproduction, stage the unpacked build as below, then run `bash sign-preview.sh` with OpenSSL and osslsigncode installed. The script generates a temporary key, verifies signatures against the test certificate, writes separate SHA-256 sums for the signed output and removes the key.

## Development

Use Node 24 and npm ci in this directory. Use Python 3.11+ and run `python bundle_slicer.py` to stage the verified Windows dependency for local slicing. Pass an existing official 2.9.8 Windows zip as the optional first argument for offline staging. Run npm start for Electron, npm test for geometry tests and npm run dist on Windows for an NSIS build. For browser smoke tests run npm run build followed by python smoke.py, python workflow.py, python design_test.py and python advanced_test.py on Linux with Pillow, Playwright and /usr/bin/chromium.

### Windows publisher verification

Use a Windows x64 host configured with electron-builder signing credentials. Obtain the expected SHA-256 fingerprint of the approved publisher's **leaf signing certificate** from a separate trusted source, such as the certificate administrator. Use the 64 hexadecimal digits of the SHA-256 digest of the DER certificate. The installer hash and the usual Windows SHA-1 thumbprint are different values. Never copy the expected value from an unverified candidate or its report. When a certificate is renewed, confirm its new fingerprint independently.

The publisher certificate must explicitly include the Code Signing extended key usage (1.3.6.1.5.5.7.3.3). The timestamp certificate must explicitly include Time Stamping (1.3.6.1.5.5.7.3.8). A missing, duplicate or incompatible usage extension fails the release check. Windows still validates the embedded signature and the script checks the publisher fingerprint independently.

Run these commands from the matching checkout in PowerShell. The fingerprint is public. Keep the private key and signing credentials in the configured signing provider.

```powershell
$env:OMEGA_PUBLISHER_SHA256 = Read-Host 'Approved certificate SHA-256 fingerprint'
./release-windows.ps1
```

The release script runs policy fixtures, builds into a unique directory with publishing disabled and requires a valid embedded Authenticode signature with a timestamp on the app and installer. Both must match the approved certificate. It checks their hashes and those of the application archive and slicer executable before and after package and slicing tests. The script inventories every file in win-unpacked before running tests and compares the tree again at the end. Keep `SHA256.txt`, `payload.json`, `printer-checks.json` and `acceptance.json` alongside the candidate. The schema 3 acceptance record includes the version, check time, expected publisher fingerprint, four package hashes and hashes of the printer report and file inventory. Verification requires a Windows report from this version with six native profiles and ten software checks. Keep the acceptance record in trusted storage. The unsigned records cannot independently establish trust if the entire evidence set is replaced. Use the matching earlier checkout to inspect older candidates.

Before acceptance, recheck the intact build directory with the same approved fingerprint using Node 24 and the trusted matching checkout. The verifier compares each machine, build volume, tool sequence counts, shutdown targets and mask results against the checked-in 1.56.0 reference. Review any intentional fixture or slicer changes before updating the reference. The verifier does not run the installer.

```powershell
$candidate = Read-Host 'Full path to the release directory'
./verify-windows.ps1 -Directory $candidate
```

After installing on a disposable Windows host, close Omega. Select the application directory containing its executable, separate from the build directory. Run this again after upgrading.

```powershell
$installed = Read-Host 'Full path to the installed application directory'
./verify-windows.ps1 -Directory $candidate -InstalledDirectory $installed
```

The installed check compares paths, byte lengths and SHA-256 hashes with the verified unpacked tree. It rejects missing or unexpected files and symbolic links. The only expected additional file is the installer-generated uninstaller. Both installed executables must pass timestamp and publisher checks. This does not verify the uninstaller byte for byte, running processes, shortcuts, registry entries or user data. The verifier never launches either executable.

Test clean installation, upgrade with a saved project, offline slicing, uninstall and preservation of user files on Windows before distribution. Confirm publisher trust on a clean Windows host. The scripts do not publish artifacts.

For repeatable physical measurements, use the [printer trial procedure and blank records](docs/trials/README.md). It checks the Windows candidate, job and settings again during review. Physical observations stay separate from the automated compatibility report.

Run `./test-release-policy.ps1` in PowerShell for isolated policy tests using synthetic signature records. Windows supplies the trust decision during real verification. Internal preview builds remain reproducible without signing credentials using the separate preview script.

For a locally built Windows candidate, run `node verify-package.mjs dist/win-unpacked/resources` after packaging. This checks the app version and compares the bundled application files to the local build. It runs the native slicing suite through a temporary copy of the packaged engine. On a Linux test host, pass the absolute path to a Wine launcher for the bundled PrusaSlicer as a second argument. Only run this check on your own trusted builds. The Windows release script includes it before writing the checksum.

For unsigned cross-packaging without Wine run `python bundle_slicer.py`, `npm run build`, `npx electron-builder --win --dir --x64 --config.win.signAndEditExecutable=false` then python setup.py with NSIS 3 installed. Set MAKENSIS to its executable path if outside PATH. This installer runs per user with a fixed destination. Check installation, project round trips, STL export and uninstallation on a disposable Windows machine before distribution.

After running setup.py, use Python 3.11 or later to run `python verify_setup.py`. This compares the staged PrusaSlicer files with the packaged engine, checks the unsigned zlib NSIS checksum and matches each unpacked file's contents against installer blocks. It writes a SHA-256 sidecar in dist. It does not verify installed paths, shortcut creation or Windows launch behavior.
For the test-signed preview, see [independent archive comparison and Windows Sandbox lifecycle testing](docs/preview-lifecycle.md).


The STEP worker uses [occt-import-js 0.0.23](https://github.com/kovacsv/occt-import-js) and Open CASCADE. See the bundled licence files and npm lockfile. Rebuild the worker with npm run build after replacing the package. The STEP workflow test uses the package’s cube fixture.

## Pressure advance trial in 1.32

Select **Prusa MK4S**, then **Production & cost → Calibration tests → Pressure advance · M572**. Use a single-tool profile with an explicit startup M572 S value and confirm that your printer firmware supports that command. Choose a step of 0.002, 0.005 or 0.01 seconds. All three values must fit within 0–0.1 seconds. This software limit does not establish suitability for your hardware.

**Slice pressure tower** temporarily replaces the design with a 36 × 36 × 22 mm open square tower. Compare the corners under the same light. Look for a clean turn without a bulge or a gap. The example uses a synthetic profile for testing only.

| Height above bed | Layers | Setting with a 0.035 s baseline and 0.005 s step |
| --- | --- | --- |
| 0–2 mm | 1–10 | Profile baseline |
| 2–8 mm | 11–40 | 0.030 s |
| 8–14 mm | 41–70 | 0.035 s |
| 14–20 mm | 71–100 | 0.040 s |
| 20–22 mm | 101–110 | Return to 0.035 s |

![MK4S pressure advance controls and verified G-code lines](docs/pressure.png)

Check the job report and native toolpaths before use. Omega checks the commands in the file. It cannot confirm that firmware applied them. The profile may disable pressure advance at shutdown. **An interrupted print can skip the reset.** Restore the original setting using your printer’s documented procedure before the next job. The trial leaves your saved profile unchanged.
