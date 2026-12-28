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
