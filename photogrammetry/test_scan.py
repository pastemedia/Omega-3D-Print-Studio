"""Generate a calibrated textured box with 32 known perspective cameras."""

import tempfile
from pathlib import Path

import cv2 as cv
import numpy as np
from scan import (
    run,
    exposure_gains,
    coherent_labels,
    auto_mask,
    reference_mask,
    reject_glare,
)


def fixture(root):
    rng = np.random.default_rng(113)
    faces = []
    for axis in range(3):
        for sign in [-1, 1]:
            xyz = np.roll(
                [[sign, -1.0, -1], [sign, 1, -1], [sign, 1, 1], [sign, -1, 1]],
                axis,
                axis=1,
            )
            tex = rng.integers(40, 240, (55, 55, 3), np.uint8)
            tex = cv.resize(tex, (512, 512), interpolation=cv.INTER_CUBIC)
            for _ in range(115):
                cv.circle(
                    tex,
                    tuple(rng.integers(0, 512, 2)),
                    int(rng.integers(5, 26)),
                    tuple(map(int, rng.integers(20, 255, 3))),
                    -1,
                )
            faces.append((xyz, tex))
    centers = []
    for i in range(32):
        theta = i * np.pi / 12 + 0.24
        pos = np.array(
            [5 * np.sin(theta), -5 * np.cos(theta), 1.9 + 0.7 * np.cos(2 * theta)]
        )
        if i >= 24:
            theta = (i - 24) * np.pi / 4 + 0.24
            pos = np.array([3.5 * np.sin(theta), -3.5 * np.cos(theta), 4.2])
        centers.append(pos)
        forward = -pos / np.linalg.norm(pos)
        right = np.cross(forward, [0, 0, 1])
        right /= np.linalg.norm(right)
        R = np.array([right, np.cross(forward, right), forward])
        canvas = np.zeros((640, 640, 4), np.uint8)
        for xyz, tex in faces:
            normal = xyz.mean(axis=0)
            if normal @ pos <= 1:
                continue
            q = (xyz - pos) @ R.T
            uv = (q[:, :2] / q[:, 2:] * 800 + 320).astype(np.float32)
            H = cv.getPerspectiveTransform(
                np.float32([[0, 0], [511, 0], [511, 511], [0, 511]]), uv
            )
            cv.warpPerspective(
                cv.cvtColor(tex, cv.COLOR_BGR2BGRA),
                H,
                (640, 640),
                dst=canvas,
                borderMode=cv.BORDER_TRANSPARENT,
            )
        cv.imwrite(str(root / f"{i:02}.png"), canvas)

    return np.array(centers)


def verify(result, centers):
    report = result["report"]
    cameras = report["cameras"]
    assert len(cameras) >= 24 and report["pairs"] >= 2
    assert abs(report["focalPx"] - 800) < 40 and report["reprojectionPx"] < 1
    expected = centers[[int(Path(c["file"]).stem) for c in cameras]]
    actual = np.array([c["position"] for c in cameras])
    # SfM has a free similarity transform. Compare all pairwise distances.
    from scipy.spatial.distance import pdist

    a, b = pdist(actual), pdist(expected)
    scale = np.median(b / a)
    rms = np.sqrt(np.mean((scale * a - b) ** 2))
    assert rms < 0.15, rms
    f = np.array(result["faces"]).reshape(-1, 3)
    v = np.array(result["vertices"]).reshape(-1, 3)
    edges = np.vstack((f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]))
    pairs, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    assert np.all(counts == 2)
    assert len(np.unique(edges, axis=0)) == len(edges)
    a, b, c = v[f].transpose(1, 0, 2)
    volume = (a * np.cross(b, c)).sum() / 6 * scale**3
    assert 5.5 < volume < 11, volume
    assert len(result["uv"]) == f.size * 2
    assert 0 <= min(result["uv"]) <= max(result["uv"]) <= 1
    assert report["coverage"] > 0.55
    print(
        "Registered",
        len(cameras),
        "camera distance RMS",
        rms,
        "volume",
        volume,
        "target 8",
        "triangles",
        len(f),
        "coverage",
        report["coverage"],
    )


def add_backdrop(file):
    rgba = cv.cvtColor(cv.imread(str(file), cv.IMREAD_UNCHANGED), cv.COLOR_BGRA2RGBA)
    expected = rgba[:, :, 3] >= 128
    assert np.array_equal(auto_mask(rgba), expected)
    y, x = np.indices(expected.shape)
    background = np.stack(
        [80 + 10 * np.sin(x / 15), 120 + y * 0.07, 170 + x * 0.07], axis=2
    )
    rgba[~expected, :3] = background[~expected]
    rgba[:, :, 3] = 255
    assert cv.imwrite(str(file), cv.cvtColor(rgba, cv.COLOR_RGBA2BGR))
    return expected


def check_masks():
    rgba = np.full((360, 360, 4), 255, np.uint8)
    rgba[:, :, :3] = [140, 170, 210]
    cv.circle(rgba, (180, 180), 126, (130, 20, 40, 255), -1)
    cv.circle(rgba, (180, 180), 49, (140, 170, 210, 255), -1)
    mask = auto_mask(rgba)
    assert mask[180, 80] and not mask[180, 180]
    try:
        auto_mask(np.full_like(rgba, 255))
    except ValueError:
        return
    raise AssertionError("Blank frame must fail")


def check_reference():
    rng = np.random.default_rng(101)
    empty = rng.integers(25, 220, (360, 360, 3), dtype=np.uint8)
    scene = empty + 5
    cv.circle(scene, (180, 180), 110, (232, 142, 37), -1)
    scene[145:215, 145:215] = empty[145:215, 145:215] + 5
    scene[20:35, 30:50] = 0
    mask = reference_mask(scene, empty)
    assert mask[100, 180] and not mask[180, 180] and not mask[25, 40]
    for frame, reference in (
        (scene, np.roll(empty, 30, axis=1)),
        (scene, empty[:200]),
        (empty, empty + 5),
    ):
        try:
            reference_mask(frame, reference)
        except ValueError:
            continue
        raise AssertionError("Invalid reference accepted")


def check_blending():
    scores = np.ones((4, 3))
    brightness = np.array(
        [[251, 254, 241], [105, 253, 226], [110, 248, 40], [98, 245, 55]]
    )
    assert reject_glare(scores, brightness, np.ones(4)) == 1
    assert scores[0, 0] == -np.inf and np.isfinite(scores[:, 1:]).all()
    brightness = np.tile(np.array([[80.0], [100.0], [120.0]]), (1, 300))
    gains = exposure_gains(np.ones_like(brightness), brightness)
    corrected = brightness[:, 0] * gains
    assert np.ptp(corrected) < 2
    assert np.allclose(exposure_gains(np.zeros_like(brightness), brightness), 1)
    faces = np.array([[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]])
    scores = np.array([[0.9, 0.9, 0.9, 0.89], [0.1, 0.1, 0.1, 0.91]])
    labels, before, after = coherent_labels(scores, faces)
    assert before == 3 and after == 0
    scores[0, 3] = -np.inf
    assert coherent_labels(scores, faces)[0][3] == 1


if __name__ == "__main__":
    check_reference()
    check_blending()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        centers = fixture(root)
        files = sorted(root.glob("*.png"))
        check_masks()
        expected = [add_backdrop(file) for file in files]
        output = root / "reconstruction"
        output.mkdir()
        result = run(files, output, "auto", "fine")
        ious = []
        for i, ref in enumerate(expected):
            actual = cv.imread(str(output / f"{i:03}.png"), 0) > 127
            ious.append((actual & ref).sum() / (actual | ref).sum())
        print(
            "Automatic foreground mean IoU",
            float(np.mean(ious)),
            "minimum",
            float(min(ious)),
        )
        assert min(ious) > 0.98
        assert result["report"]["grid"] == 128
        stats = result["report"]["blending"]
        assert stats["seams"] < stats["rawSeams"]
        assert stats["residual"]["samples"] > 0
        assert stats["residual"]["after"] < stats["residual"]["before"]
        assert cv.imread(str(output / "atlas.jpg")) is not None
        verify(result, centers)
