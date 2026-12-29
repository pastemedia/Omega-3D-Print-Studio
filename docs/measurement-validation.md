# Checking scan dimensions

Measure the original object in the same orientation as the reconstructed bounding box. Use a known longest span to set scale. In **Caliper check**, enter a different measurement and select the matching X, Y or Z axis. A positive result means the scan is larger than the reference. The selected comparison is recorded in cameras.json when you save the textured ZIP. A scale-axis reading is flagged because it cannot independently verify the scale.

For a physical trial, measure the object several times, note instrument resolution and keep each reading. Print the STL at 100% without compensating for shrinkage during this test. Measure the cooled print in the same directions. Record scan minus original, print minus scan and print minus original separately. Printer calibration and material shrinkage can contribute to the latter two differences.

## Real-image benchmark

[OpenCV stereo photographs](https://github.com/opencv/opencv/blob/c88a05074307ca2d9e74aa720bde86207390da87/samples/data/stereo_calib.xml) show a physical checkerboard. The [published calibration](https://github.com/opencv/opencv/blob/c88a05074307ca2d9e74aa720bde86207390da87/samples/data/left_intrinsics.yml) gives 9 × 6 inner corners and 0.025 square size. We use the nominal 25 mm pitch. The target's actual manufacturing tolerance is unknown.

The test uses the photographs in filename order, holds out every third pair before fitting and calibrates from the remaining nine. It detects corners, estimates stereo intrinsics and relative pose, undistorts observations, triangulates the held-out corners and compares three spans from one corner of each board. The spans are 200 mm, 125 mm and the 235.85 mm diagonal. No individual held-out board is rescaled. The 12 spans share four pairs and are correlated.

This checks stereo dimensional recovery on a known target. The desktop object workflow additionally solves camera positions from features, estimates masks, fuses depth and generates a mesh. The checkerboard result does not establish those stages' accuracy or physical print tolerance.

## Reproduction

Use Python 3.12 with the dependencies in photogrammetry/requirements.txt. In a local OpenCV source checkout at commit c88a05074307ca2d9e74aa720bde86207390da87, use the samples/data directory or copy just the stereo pairs in stereo_calib.xml to a separate folder. The script reads leftNN.jpg and rightNN.jpg. Exclude any additional pairs. From the Omega source root run

```sh
python photogrammetry/check_dimensions.py /path/to/pairs --pitch-mm 25
```

[Recorded measurements](dimension-check.json) include calibration files, skipped pairs, per-span signed errors and aggregate errors. The local run used OpenCV 4.12.0. No photographs are redistributed.
