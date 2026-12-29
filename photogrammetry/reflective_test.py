"""Repeat the clutter and moving-highlight test without a physical printer."""

import tempfile
from pathlib import Path
import numpy as np
import cv2 as cv
from scan import run, reference_mask
from test_scan import fixture, verify


def exercise(root):
    centers = fixture(root)
    rng = np.random.default_rng(101)
    y, x = np.indices((640, 640))
    bg = cv.resize(rng.integers(0, 255, (24, 24, 3), dtype=np.uint8), (640, 640))
    for _ in range(70):
        cv.rectangle(
            bg,
            tuple(map(int, rng.integers(0, 600, 2))),
            (int(rng.integers(0, 640)), int(rng.integers(0, 640))),
            tuple(map(int, rng.integers(0, 255, 3))),
            3,
        )
    files = sorted(root.glob("*.png"))
    ref = root / "empty.png"
    cv.imwrite(str(ref), bg)
    scores = []
    for i, file in enumerate(files):
        rgba = cv.imread(str(file), -1)
        mask = rgba[:, :, 3] > 127
        spec = 0.96 * np.exp(
            -((x - 320 - 80 * np.sin(i)) ** 2 + (y - 300 - 60 * np.cos(i)) ** 2)
            / (2 * 24**2)
        )
        img = bg.copy()
        img[mask] = (
            rgba[mask, :3] * (1 - spec[mask, None]) + 255 * spec[mask, None]
        ).astype(np.uint8)
        cv.imwrite(str(file), img)
        actual = reference_mask(img, bg)
        scores.append((mask & actual).sum() / (mask | actual).sum())
    assert min(scores) > 0.98
    print("Reference mask mean IoU", np.mean(scores), flush=True)
    output = root / "result"
    output.mkdir()
    result = run([ref, *files], output, "reference", "fine")
    verify(result, centers)
    stats = result["report"]["blending"]
    assert stats["glareFaces"] > 0
    assert stats["residual"]["after"] < stats["residual"]["before"]
    print(
        "Highlight candidates rejected on",
        stats["glareFaces"],
        "faces",
        stats["residual"],
    )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        exercise(Path(tmp))
