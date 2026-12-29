"""Triangulate held-out checkerboards. Supply paired leftNN.jpg/rightNN.jpg files."""

import argparse
import json
from pathlib import Path
import cv2 as cv
import numpy as np

cv.setNumThreads(2)


def corners(image):
    found, p = cv.findChessboardCorners(image, (9, 6))
    if found:
        return cv.cornerSubPix(
            image,
            p,
            (7, 7),
            (-1, -1),
            (cv.TERM_CRITERIA_EPS | cv.TERM_CRITERIA_COUNT, 40, 0.001),
        )
    found, p = cv.findChessboardCornersSB(image, (9, 6), cv.CALIB_CB_EXHAUSTIVE)
    return p if found else None


def measure(root, pitch):
    if not np.isfinite(pitch) or pitch <= 0:
        raise ValueError("Square pitch must be positive.")
    training, held, skipped = [], [], []
    size = None
    for i, left in enumerate(sorted(root.glob("left*.jpg"))):
        right = left.with_name("right" + left.name[4:])
        images = [cv.imread(str(path), 0) for path in (left, right)]
        if any(image is None for image in images):
            raise ValueError("Missing or unreadable pair for " + left.name)
        size = size or images[0].shape[::-1]
        if any(im.shape[::-1] != size for im in images):
            raise ValueError("Use one image size.")
        a, b = map(corners, images)
        if a is None or b is None:
            skipped.append(left.name)
            continue
        if np.dot((a[0] - a[-1]).ravel(), (b[0] - b[-1]).ravel()) < 0:
            b = b[::-1].copy()
        (held if i % 3 == 2 else training).append((left.name, a, b))
    if len(training) < 6 or len(held) < 2:
        raise ValueError(
            "Need six calibration and two independent test pairs with detected corners."
        )
    board = np.zeros((54, 3), np.float32)
    board[:, :2] = np.mgrid[:9, :6].T.reshape(-1, 2) * pitch
    objects = [board] * len(training)
    _, l, r = zip(*training)
    flags = cv.CALIB_FIX_K3
    _, k1, d1, *_ = cv.calibrateCamera(objects, l, size, None, None, flags=flags)
    _, k2, d2, *_ = cv.calibrateCamera(objects, r, size, None, None, flags=flags)
    rms, k1, d1, k2, d2, R, t, _, _ = cv.stereoCalibrate(
        objects, l, r, k1, d1, k2, d2, size, flags=flags | cv.CALIB_USE_INTRINSIC_GUESS
    )
    rows = []
    for name, a, b in held:
        u = cv.undistortPoints(a, k1, d1).reshape(-1, 2).T
        v = cv.undistortPoints(b, k2, d2).reshape(-1, 2).T
        q = cv.triangulatePoints(np.eye(3, 4), np.hstack([R, t]), u, v)
        p = (q[:3] / q[3]).T
        if not np.isfinite(p).all() or np.any(p[:, 2] <= 0):
            raise ValueError("Invalid triangulation in " + name)
        for label, start, end in [
            ("width", 0, 8),
            ("height", 0, 45),
            ("diagonal", 0, 53),
        ]:
            actual = float(np.linalg.norm(p[start] - p[end]))
            ref = float(np.linalg.norm(board[start] - board[end]))
            rows.append(
                dict(
                    pair=name,
                    span=label,
                    reference_mm=ref,
                    measured_mm=actual,
                    error_mm=actual - ref,
                )
            )
    errors = np.abs([row["error_mm"] for row in rows])
    return dict(
        pitch_mm=pitch,
        calibration_pairs=[x[0] for x in training],
        skipped=skipped,
        held_out_pairs=len(held),
        calibration_rms_px=rms,
        mean_absolute_mm=float(errors.mean()),
        maximum_absolute_mm=float(errors.max()),
        measurements=rows,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--pitch-mm", required=True, type=float)
    args = parser.parse_args()
    print(json.dumps(measure(args.folder, args.pitch_mm), indent=2, allow_nan=False))
