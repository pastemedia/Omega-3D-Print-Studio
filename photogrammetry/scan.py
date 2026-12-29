"""CPU object scanning. Input shots share a lens and a clean background."""

import json
import sys
from pathlib import Path

import cv2 as cv
import numpy as np
import pycolmap as col
from PIL import Image, ImageOps
from scipy import ndimage as ndi
from skimage.measure import marching_cubes

cv.setNumThreads(2)
Image.MAX_IMAGE_PIXELS = 50000000


def auto_mask(rgba):
    """Estimate the background from a clear border, then refine the foreground."""
    if (rgba[:, :, 3] < 128).mean() > 0.02:
        return rgba[:, :, 3] >= 128
    rgb = np.ascontiguousarray(rgba[:, :, :3])
    h, w = rgb.shape[:2]
    scale = min(1, 512 / max(h, w))
    small = cv.resize(
        rgb, (round(w * scale), round(h * scale)), interpolation=cv.INTER_AREA
    )
    H, W = small.shape[:2]
    margin = max(2, min(H, W) // 30)
    rim = np.ones((H, W), bool)
    rim[margin:-margin, margin:-margin] = False
    lab = cv.cvtColor(cv.GaussianBlur(small, (5, 5), 0), cv.COLOR_RGB2LAB).astype(
        np.float32
    )
    samples = lab[rim]
    center = np.median(samples, axis=0)
    spread = np.maximum(np.median(np.abs(samples - center), axis=0) * 1.4826, [6, 4, 4])
    contrast = np.linalg.norm((lab - center) / spread, axis=2)
    probable = contrast > max(3.0, np.percentile(contrast[rim], 97))
    probable[rim] = False
    if probable.mean() < 0.01:
        raise ValueError(
            "No distinct subject. Use a contrasting backdrop or transparent PNG."
        )
    labels = np.where(probable, cv.GC_PR_FGD, cv.GC_PR_BGD).astype(np.uint8)
    labels[rim] = cv.GC_BGD
    cv.setRNGSeed(17)
    cv.grabCut(small, labels, None, None, None, 3, cv.GC_INIT_WITH_MASK)
    # Keep the main connected subject. Do not close genuine openings.
    groups, count = ndi.label((labels & 1) > 0)
    if not count:
        raise ValueError("Foreground lost. Use a cleaner background.")
    keep = groups == np.argmax(np.bincount(groups.ravel())[1:]) + 1
    keep = cv.resize(
        keep.astype(np.uint8), (w, h), interpolation=cv.INTER_NEAREST
    ).astype(bool)
    # On a slowly varying background, a global colour match can cut a
    # similarly coloured patch from the subject. Check the local colour
    # prediction before accepting that cut, keeping true openings clear.
    yy, xx = np.nonzero(rim)
    design = np.column_stack((np.ones(len(xx)), xx / W, yy / H))
    coeff = np.linalg.lstsq(design, small[rim], rcond=None)[0]
    deviations = np.percentile(np.abs(design @ coeff - small[rim]), 99, axis=0)
    if deviations.max() < 18:
        prediction = (coeff[0] + (np.arange(w) / w)[:, None] * coeff[1])[None, :, :] + (
            np.arange(h) / h
        )[:, None, None] * coeff[2]
        different = (np.abs(rgb - prediction) > deviations + 6).any(axis=2)
        # Refine only in the neighbourhood of the recovered subject.
        near = cv.dilate(
            keep.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=max(h, w) // 20
        )
        refined = different & (near > 0)
        parts, n = ndi.label(refined)
        if n:
            largest = parts == np.argmax(np.bincount(parts.ravel())[1:]) + 1
            if (
                keep & largest
            ).sum() > 0.9 * keep.sum() and largest.sum() < keep.sum() * 1.15:
                keep = largest
    return keep


def reference_mask(rgb, empty):
    """Subtract a registered empty scene with robust border exposure correction."""
    if rgb.shape != empty.shape:
        raise ValueError("Match the reference and subject framing and resolution.")
    h, w = rgb.shape[:2]
    rim = np.ones((h, w), bool)
    border = max(3, min(h, w) // 30)
    rim[border:-border, border:-border] = False
    # Reject framing changes rather than converting background edges to geometry.
    a = rgb.astype(np.float32)
    b = empty.astype(np.float32)
    shift = np.median(a[rim] - b[rim], axis=0)
    residual = np.abs(a - b - shift)
    noise = np.percentile(residual[rim], 95)
    if noise > 30 or np.max(np.abs(shift)) > 45:
        raise ValueError("Background moved. Lock the camera, lighting and exposure.")
    delta = residual.max(axis=2)
    changed = delta > max(14, noise * 1.6)
    # Close isolated colour coincidences, but preserve holes revealing the scene.
    kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, (5, 5))
    changed = cv.morphologyEx(changed.astype(np.uint8), cv.MORPH_CLOSE, kernel)
    changed = cv.morphologyEx(changed, cv.MORPH_OPEN, kernel)
    groups, count = ndi.label(changed)
    if not count:
        raise ValueError("No foreground found against the reference.")
    keep = groups == np.argmax(np.bincount(groups.ravel())[1:]) + 1
    if keep[rim].any() or keep.mean() < 0.02 or np.mean(changed[~keep]) > 0.1:
        raise ValueError("Check the reference, margins and moving background objects.")
    return keep


def reject_glare(scores, brightness, gains):
    """Reject moving highlights only where several cameras see the same face."""
    seen = scores > 0.35
    supported = np.flatnonzero(seen.sum(axis=0) >= 3)
    if not len(supported):
        return 0
    samples = brightness[:, supported] * gains[:, None]
    valid = seen[:, supported]
    baseline = np.nanmedian(np.where(valid, samples, np.nan), axis=0)
    spread = np.nanmedian(np.where(valid, np.abs(samples - baseline), np.nan), axis=0)
    glare = (
        valid & (samples > 190) & ((samples - baseline) > np.maximum(32, 3 * spread))
    )
    # Preserve a white surface when it is bright in every view.
    affected = np.any(glare, axis=0)
    if affected.any():
        cam, face = np.nonzero(glare)
        scores[cam, supported[face]] = -np.inf
    return int(affected.sum())


def prepare(files, folder, background, reference=None):
    if reference is not None:
        with Image.open(reference) as source:
            if source.width * source.height > 50000000:
                raise ValueError("Resize the reference to 50 MP or less.")
            source = ImageOps.exif_transpose(source)
            source.thumbnail((1024, 1024))
            empty = np.asarray(source.convert("RGB"))

    shape = None
    for i, file in enumerate(files):
        with Image.open(file) as source:
            if source.width * source.height > 50000000:
                raise ValueError("Resize photos to 50 MP or less.")
            source = ImageOps.exif_transpose(source)
            source.thumbnail((1024, 1024))
            if min(source.size) < 240 or shape and shape != source.size:
                raise ValueError(
                    "Use matching photo sizes with at least 240 pixels per side."
                )
            shape = source.size
            rgba = np.asarray(source.convert("RGBA"))
        rgb = rgba[:, :, :3].copy()
        gray = cv.cvtColor(rgb, cv.COLOR_RGB2GRAY)
        if background == "reference":
            try:
                mask = reference_mask(rgb, empty)
            except ValueError as exc:
                raise ValueError(f"View {i + 1} · {exc}") from exc
        elif background == "auto":
            try:
                mask = auto_mask(rgba)
            except ValueError as exc:
                raise ValueError(f"View {i + 1} · {exc}") from exc
        elif background == "alpha":
            mask = rgba[:, :, 3] >= 128
        elif background == "white":
            mask = gray < 240
        else:
            mask = gray > 15
        # Fill enclosed bright/dark texture patches on opaque backgrounds.
        if background in ("white", "black"):
            mask = ndi.binary_fill_holes(mask)
        if mask.mean() < 0.02 or mask.mean() > 0.93:
            raise ValueError(f"Check background selection and framing in view {i + 1}.")
        rgb[~mask] = 0
        Image.fromarray(rgb).save(folder / f"{i:03}.png")
        cv.imwrite(str(folder.parent / f"{i:03}.png"), mask.astype(np.uint8) * 255)


def calibrate(folder, total):
    db = str(folder.parent / "features.db")
    cpu = col.Device.cpu
    features = col.FeatureExtractionOptions()
    features.num_threads = 3
    features.sift.max_num_features = 2200
    col.extract_features(
        db,
        str(folder),
        camera_mode=col.CameraMode.SINGLE,
        extraction_options=features,
        device=cpu,
    )
    match = col.FeatureMatchingOptions()
    match.num_threads = 3
    col.match_exhaustive(db, matching_options=match, device=cpu)
    output = folder.parent / "poses"
    output.mkdir()
    opts = col.IncrementalPipelineOptions()
    opts.min_model_size = 5
    opts.num_threads = 3
    opts.mapper.init_min_num_inliers = 55
    opts.mapper.abs_pose_min_num_inliers = 18
    opts.mapper.max_reg_trials = 5
    opts.mapper.random_seed = 1
    models = col.incremental_mapping(db, str(folder), str(output), options=opts)
    model = max(models.values(), key=lambda m: m.num_reg_images(), default=None)
    if model is None or model.num_reg_images() < total * 0.9:
        # Planar patches can destabilize early radial estimates. Seed a second
        # solution with the lens fixed, then release it during joint refinement.
        print("Retrying registration with a constrained lens", flush=True)
        retry = folder.parent / "retry"
        retry.mkdir()
        opts.ba_refine_extra_params = False
        opts.mapper.abs_pose_min_num_inliers = 14
        opts.mapper.abs_pose_min_inlier_ratio = 0.12
        opts.mapper.max_reg_trials = 6
        alternatives = col.incremental_mapping(
            db, str(folder), str(retry), options=opts
        )
        candidate = max(
            alternatives.values(), key=lambda m: m.num_reg_images(), default=None
        )
        if candidate is not None and (
            model is None or candidate.num_reg_images() > model.num_reg_images()
        ):
            col.bundle_adjustment(candidate)
            model = candidate
    if (
        model is None
        or model.num_reg_images() < max(6, total * 0.75)
        or model.num_points3D() < 80
    ):
        raise ValueError(
            "Camera registration incomplete. Add overlapping, sharply textured views."
        )
    if model.compute_mean_reprojection_error() > 2:
        raise ValueError(
            "Camera fit exceeds 2 px. Use sharper views and one fixed lens."
        )
    camera = next(iter(model.cameras.values()))
    K = camera.calibration_matrix()
    distortion = np.array([camera.params[3], 0.0, 0.0, 0.0, 0.0])
    views = []
    for image in sorted(model.images.values(), key=lambda item: item.name):
        pose = image.cam_from_world().matrix()
        color = cv.imread(str(folder / image.name))
        mask = cv.imread(str(folder.parent / image.name), 0)
        color = cv.undistort(color, K, distortion)
        mask = cv.undistort(mask, K, distortion)
        views.append((pose, color, mask, image.name))
    points = np.array([p.xyz for p in model.points3D.values() if p.error < 2])
    if len(points) < 80:
        raise ValueError("Too few reliable feature tracks.")
    return (
        views,
        K,
        points,
        float(distortion[0]),
        model.compute_mean_reprojection_error(),
    )


def project(xyz, matrix):
    q = xyz @ matrix[:, :3].T + matrix[:, 3]
    return q[:, :2] / np.maximum(q[:, 2:], 1e-9), q[:, 2]


def stereo(views, K, points):
    # Find a nearby overlapping camera on the right of each reference.
    for pose, color, mask, _ in views:
        h, w = mask.shape
        choices = []
        for j, (other, _, _, _) in enumerate(views):
            R = other[:, :3] @ pose[:, :3].T
            t = other[:, 3] - R @ pose[:, 3]
            angle = np.arccos(np.clip(R[2, 2], -1, 1))
            if 0.05 < angle < 0.65 and -t[0] > abs(t[1]) and abs(t[2]) < abs(t[0]):
                choices.append((abs(angle - 0.22), j, R, t))
        if not choices:
            continue
        _, j, R, t = min(choices, key=lambda x: x[0])
        a, b, p, q, *_ = cv.stereoRectify(K, None, K, None, (w, h), R, t, alpha=1)
        if q[0, 3] >= 0 or p[0, 0] < w * 0.2:
            continue
        M = p[:, :3] @ a @ pose
        uv, depth = project(points, M)
        disparity = -q[0, 3] / np.maximum(depth, 1e-6)
        lo, hi = np.percentile(disparity, [2, 98])
        start = max(0, int(lo * 0.7))
        count = min(w // 32 * 16, int((hi * 1.3 - start) / 16 + 1) * 16)
        if start + count >= w or count < 16:
            continue
        maps = [
            cv.initUndistortRectifyMap(K, None, r, m, (w, h), cv.CV_32FC1)
            for r, m in [(a, p), (b, q)]
        ]
        left, right = [
            cv.remap(cv.cvtColor(c, cv.COLOR_BGR2GRAY), *mapping, cv.INTER_LINEAR)
            for c, mapping in zip([color, views[j][1]], maps)
        ]
        matcher = cv.StereoSGBM_create(
            start,
            count,
            5,
            P1=200,
            P2=800,
            uniquenessRatio=12,
            disp12MaxDiff=1,
            speckleWindowSize=80,
            speckleRange=2,
        )
        disp = matcher.compute(left, right) / 16.0
        good = (disp > max(start, lo * 0.7)) & (disp < hi * 1.3) & (left > 0)
        if good.sum() > 500:
            yield (
                M,
                np.where(good, -q[0, 3] / np.maximum(disp, 0.1), 0).astype(np.float32),
            )


def reconstruct(views, K, points, n=80):
    center = np.median(points, axis=0)
    radius = np.percentile(np.linalg.norm(points - center, axis=1), 98) * 1.35
    # Align vertical to the mean camera up vector. First camera faces +Y.
    z = -np.mean([v[0][1, :3] for v in views], axis=0)
    # Horizontal image axes constrain gravity even with incomplete azimuth coverage.
    _, singular, vt = np.linalg.svd([v[0][0, :3] for v in views])
    if singular[1] > singular[0] * 0.25 and singular[2] < singular[1] * 0.2:
        z = vt[-1] if z @ vt[-1] > 0 else -vt[-1]
    z /= np.linalg.norm(z)
    x = np.cross(views[0][0][2, :3], z)
    x /= np.linalg.norm(x)
    basis = np.array([x, np.cross(z, x), z])
    step = 2 * radius / (n - 1)
    # Project slabs so the high-detail grid does not multiply peak memory.
    # Discard samples as soon as too many views exclude them.
    field = np.zeros(n**3, bool)
    allowed = len(views) // 20
    for start in range(0, n**3, 131072):
        indices = np.arange(start, min(n**3, start + 131072))
        grid = np.column_stack(np.unravel_index(indices, (n, n, n)))
        xyz = (grid * step - radius) @ basis + center
        misses = np.zeros(len(grid), np.uint8)
        for pose, _, mask, _ in views:
            if not len(indices):
                break
            uv, depth = project(xyz, K @ pose)
            # OpenCV remap requires each dimension below 32767.
            padded = np.zeros(((len(uv) + 255) // 256, 256, 2), np.float32)
            padded.reshape(-1, 2)[: len(uv)] = uv
            hits = cv.remap(mask, padded, None, cv.INTER_LINEAR).ravel()[: len(uv)]
            misses += (hits < 128) | (depth <= 0)
            keep = misses <= allowed
            if not keep.all():
                indices, xyz, misses = indices[keep], xyz[keep], misses[keep]
        field[indices] = True
    ids = np.flatnonzero(field)
    grid = np.column_stack(np.unravel_index(ids, (n, n, n)))
    xyz = (grid * step - radius) @ basis + center
    votes = np.zeros(len(ids), np.int16)
    measured = np.zeros(len(ids), np.int16)
    pairs = 0
    for M, depthmap in stereo(views, K, points):
        pairs += 1
        uv, depth = project(xyz, M)
        u, v = np.rint(uv).astype(int).T
        ok = (u >= 0) & (v >= 0) & (u < depthmap.shape[1]) & (v < depthmap.shape[0])
        observed = np.zeros_like(depth)
        observed[ok] = depthmap[v[ok], u[ok]]
        votes += observed > depth + step * 0.35
        measured += observed > 0
    if pairs < 3 or (measured >= 3).sum() < 100:
        raise ValueError(
            "Insufficient stereo overlap. Use closer camera intervals and surface texture."
        )
    # A surface can be hidden from most cameras. Require three stereo pairs
    # to agree on free space without treating occlusion as a negative vote.
    field[ids[(votes >= 3) & (votes * 6 > measured)]] = False
    # Limit extrapolation beneath an unseen base using triangulated features.
    heights = (points - center) @ z
    lower, upper = np.percentile(heights, [0.1, 99.9])
    vertical = grid[:, 2] * step - radius
    field[ids] &= (vertical >= lower - (step * 0.5 if n == 80 else 0)) & (
        vertical <= upper + step * 0.5
    )
    labels, num = ndi.label(field.reshape(n, n, n))
    if not num:
        raise ValueError("No shared object. Check masks and camera coverage.")
    obj = labels == np.argmax(np.bincount(labels.ravel())[1:]) + 1
    if obj.sum() < 300 or any(np.take(obj, [0, -1], axis=i).any() for i in range(3)):
        raise ValueError(
            "Incomplete object bounds. Capture the entire object from more angles."
        )
    obj = ndi.binary_fill_holes(obj)
    vertices, faces, *_ = marching_cubes(
        ndi.gaussian_filter(obj.astype(float), 0.9),
        0.5,
        gradient_direction="ascent",
        allow_degenerate=False,
    )
    if len(vertices) > 50000 or len(faces) > 100000:
        raise ValueError("Scan exceeds the project mesh limit.")
    edges = np.vstack((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]))
    _, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    if np.any(counts != 2) or len(np.unique(edges, axis=0)) != len(edges):
        raise ValueError(
            "Surface failed the closed mesh check. Improve photo coverage."
        )
    return vertices * step - radius, faces, basis, center, pairs


def exposure_gains(scores, brightness):
    # Solve relative log exposure from the same faces in overlapping views.
    count = len(scores)
    system = np.eye(count) * 0.05
    rhs = np.zeros(count)
    valid = (scores > 0.55) & (brightness > 20) & (brightness < 235)
    for i in range(count):
        for j in range(i):
            common = valid[i] & valid[j]
            overlap = common.sum()
            if overlap < 40:
                continue
            weight = min(1.0, overlap / 300)
            difference = np.median(
                np.log(brightness[j, common] / brightness[i, common])
            )
            system[i, i] += weight
            system[j, j] += weight
            system[i, j] -= weight
            system[j, i] -= weight
            rhs[i] += difference * weight
            rhs[j] -= difference * weight
    return np.clip(np.exp(np.linalg.solve(system, rhs)), 0.8, 1.25)


def coherent_labels(scores, faces):
    # Pair edges of the already verified closed mesh. Prefer the neighbours'
    # cameras only where they are visible and close to the best viewing angle.
    edges = np.sort(faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1)
    order = np.lexsort(edges.T)
    paired = order // 3
    a, b = paired[::2], paired[1::2]
    neighbours = np.empty(len(paired), int)
    neighbours[order] = paired.reshape(-1, 2)[:, ::-1].ravel()
    neighbours = neighbours.reshape(-1, 3)
    labels = scores.argmax(axis=0)
    best = scores.max(axis=0)
    visible = best > 0
    rows = np.arange(len(faces))

    def seams(ids):
        return int(np.count_nonzero(visible[a] & visible[b] & (ids[a] != ids[b])))

    before = after = seams(labels)
    for _ in range(6):
        votes = scores.copy()
        for other in neighbours.T:
            votes[labels[other], rows] += 0.085 * visible[other]
            # Vote across two edges to reduce isolated camera patches.
            for adjacent in neighbours[other].T:
                votes[labels[adjacent], rows] += 0.035 * (
                    visible[adjacent] & visible[other] & (adjacent != rows)
                )
        votes[(scores <= 0) | (scores < best - 0.12)] = -np.inf
        candidate = votes.argmax(axis=0)
        candidate[~visible] = labels[~visible]
        cost = seams(candidate)
        if cost >= after:
            break
        labels, after = candidate, cost
    return labels, before, after


def feather_seams(atlas, faces, labels, visible, uv):
    """Blend matching sides of chart edges with a short, tapered colour correction."""
    corners = np.array([[0, 1], [1, 2], [2, 0]])
    edges = faces[:, corners].reshape(-1, 2)
    order = np.lexsort(np.sort(edges, axis=1).T)
    left, right = order[::2], order[1::2]
    a, b = left // 3, right // 3
    seam = visible[a] & visible[b] & (labels[a] != labels[b])
    if not seam.any():
        return dict(samples=0, before=None, after=None)
    # Neighbouring triangles traverse their shared edge in opposite directions.
    lines = uv[:, corners].reshape(-1, 2, 2)
    t = np.array([0.15, 0.38, 0.62, 0.85])[None, :, None]
    side = atlas.shape[0]

    def pixels(indices, reverse):
        p = lines[indices[seam]]
        if reverse:
            p = p[:, ::-1]
        return (
            np.rint(((1 - t) * p[:, 0:1] + t * p[:, 1:2]) * side - 0.5)
            .astype(int)
            .reshape(-1, 2)
        )

    l = pixels(left, False)
    r = pixels(right, True)

    def diff():
        return atlas[r[:, 1], r[:, 0]].astype(np.float32) - atlas[l[:, 1], l[:, 0]]

    delta = diff()
    original = float(np.abs(delta).mean())
    # Splat into half-resolution tiles. Normalized filtering averages conflicts
    # and fades the correction to zero outside a narrow seam band.
    coords = np.vstack([l, r]) // 2
    correction = np.vstack([delta, -delta]).clip(-80, 80) * 0.5
    for x0, y0 in np.unique(coords // 320, axis=0) * 320:
        x, y = (coords - [x0, y0]).T
        hit = (x >= 0) & (y >= 0) & (x < 320) & (y < 320)
        acc = np.zeros((320, 320, 4), np.float32)
        np.add.at(
            acc,
            (y[hit], x[hit]),
            np.column_stack([correction[hit], np.ones(hit.sum())]),
        )
        blur = cv.GaussianBlur(acc, (7, 7), 1.15)
        offset = blur[:, :, :3] / (blur[:, :, 3:] + 0.025)
        tile = atlas[y0 * 2 : y0 * 2 + 640, x0 * 2 : x0 * 2 + 640]
        tile[:] = np.clip(np.rint(tile + cv.resize(offset, (640, 640))), 0, 255)
    return dict(samples=len(delta), before=original, after=float(np.abs(diff()).mean()))


def texture(views, K, xyz, faces, output):
    # Attribute each triangle to the best facing corrected camera.
    # A coarse depth buffer suppresses faces hidden by nearer surfaces.
    triangles = xyz[faces]
    mid = triangles.mean(axis=1)
    normal = np.cross(
        triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]
    )
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    cols = int(np.ceil(np.sqrt(len(views) + 1)))
    tile = 640
    atlas = np.zeros((tile * cols, tile * cols, 3), np.uint8)
    scores = np.empty((len(views), len(faces)), np.float32)
    brightness = np.zeros_like(scores)
    uv = np.zeros((len(faces), 3, 2))
    for i, (pose, color, mask, name) in enumerate(views):
        row, col_idx = divmod(i, cols)
        h, w = mask.shape
        atlas[row * tile : (row + 1) * tile, col_idx * tile : (col_idx + 1) * tile] = (
            cv.resize(color, (tile, tile))
        )
        pos = -pose[:, :3].T @ pose[:, 3]
        direction = pos - mid
        direction /= np.linalg.norm(direction, axis=1, keepdims=True)
        score = (normal * direction).sum(axis=1)
        coords, depth = project(mid, K @ pose)
        x, y = np.rint(coords).astype(int).T
        inside = (x >= 0) & (x < w) & (y >= 0) & (y < h) & (depth > 0)
        x, y = x.clip(0, w - 1), y.clip(0, h - 1)
        zbuf = np.full(((h + 7) // 8, (w + 7) // 8), np.inf)
        np.minimum.at(zbuf, (y[inside] // 8, x[inside] // 8), depth[inside])
        score -= 2 * (depth > zbuf[y // 8, x // 8] + np.median(depth) * 0.025)
        score -= 3 * (mask[y, x] < 128)
        score[~inside] = -np.inf
        scores[i] = score
        # Sample broad luminance, avoiding local high-frequency texture.
        gray = cv.GaussianBlur(cv.cvtColor(color, cv.COLOR_BGR2GRAY), (0, 0), 2)
        brightness[i] = gray[y, x]
    gains = exposure_gains(scores, brightness)
    glare = reject_glare(scores, brightness, gains)
    labels, before, after = coherent_labels(scores, faces)
    best = scores[labels, np.arange(len(faces))]
    for i, (pose, color, _, _) in enumerate(views):
        row, col_idx = divmod(i, cols)
        h, w = color.shape[:2]
        patch = atlas[
            row * tile : (row + 1) * tile, col_idx * tile : (col_idx + 1) * tile
        ]
        patch[:] = cv.convertScaleAbs(patch, alpha=float(gains[i]))
        use = labels == i
        pixel, _ = project(triangles[use].reshape(-1, 3), K @ pose)
        tile_uv = np.clip((pixel + 0.5) / [w, h], 0.002, 0.998)
        uv[use] = (tile_uv.reshape(-1, 3, 2) + [col_idx, row]) / cols
    residual = feather_seams(atlas, faces, labels, best > 0, uv)
    # Reserve a neutral swatch for unobserved triangles instead of copying
    # an unrelated image from the opposite side of the object.
    atlas[-tile:, -tile:] = [161, 154, 148]
    uv[best <= 0] = 1 - 0.5 / cols
    uv[:, :, 1] = 1 - uv[:, :, 1]
    if not cv.imwrite(str(output / "atlas.jpg"), atlas, [cv.IMWRITE_JPEG_QUALITY, 94]):
        raise IOError("Cannot write texture atlas.")
    return (
        uv,
        dict(
            glareFaces=glare,
            residual=residual,
            rawSeams=before,
            seams=after,
            exposureGains=gains.tolist(),
        ),
        float(
            np.average(
                best > 0,
                weights=np.linalg.norm(
                    np.cross(
                        triangles[:, 1] - triangles[:, 0],
                        triangles[:, 2] - triangles[:, 0],
                    ),
                    axis=1,
                ),
            )
        ),
    )


def run(files, output, background, detail="standard"):
    n = {"standard": 80, "fine": 128}[detail]
    reference = None
    if background == "reference":
        if not files:
            raise ValueError("Choose an empty scene first.")
        reference, files = files[0], files[1:]
    if not 8 <= len(files) <= 48 or background not in (
        "alpha",
        "white",
        "black",
        "auto",
        "reference",
    ):
        raise ValueError("Choose 8–48 photographs and a supported background.")
    folder = output / "images"
    folder.mkdir()
    print("Preparing masks", flush=True)
    prepare(files, folder, background, reference)
    print("Matching features and solving camera positions", flush=True)
    views, K, points, k, error = calibrate(folder, len(files))
    print(f"{len(views)} cameras registered. Fusing stereo depth", flush=True)
    v, f, basis, center, pairs = reconstruct(views, K, points, n)
    # Align the minimum footprint to the plate before setting physical size.
    # Apply the same yaw to camera coordinates and retain the original UVs.
    angle = cv.minAreaRect(v[:, :2].astype(np.float32))[2]
    yaw = np.deg2rad((angle + 45) % 90 - 45)
    cs, sn = np.cos(yaw), np.sin(yaw)
    axes = np.array([[cs, sn, 0], [-sn, cs, 0], [0, 0, 1]])
    v = v @ axes.T
    basis = axes @ basis
    a, b, c = v[f].transpose(1, 0, 2)
    if (a * np.cross(b, c)).sum() < 0:
        f = f[:, ::-1]
    print("Projecting corrected photographs onto the mesh", flush=True)
    uv, blending, coverage = texture(views, K, v @ basis + center, f, output)
    origin = (v.max(axis=0) + v.min(axis=0)) / 2
    scale = float(np.ptp(v, axis=0).max())
    cameras = []
    for pose, _, _, name in views:
        R = pose[:, :3]
        cameras.append(
            dict(
                file=Path(files[int(Path(name).stem)]).name,
                position=(
                    ((-R.T @ pose[:, 3] - center) @ basis.T - origin) / scale
                ).tolist(),
                worldToCameraRotation=(R @ basis.T).tolist(),
            )
        )
    report = dict(
        blending=blending,
        background=background,
        grid=n,
        imageSize=list(views[0][1].shape[1::-1]),
        cameras=cameras,
        total=len(files),
        focalPx=float(K[0, 0]),
        principalPoint=K[:2, 2].tolist(),
        radial=k,
        reprojectionPx=error,
        tracks=len(points),
        pairs=pairs,
        coverage=coverage,
    )
    result = dict(
        vertices=((v - origin) / scale).ravel().tolist(),
        faces=f.ravel().tolist(),
        uv=uv.ravel().tolist(),
        report=report,
    )
    (output / "scan.json").write_text(
        json.dumps(result, allow_nan=False, separators=(",", ":")), encoding="utf8"
    )
    return result


if __name__ == "__main__":
    root = Path(sys.argv[1])
    try:
        run(
            json.loads((root / "input.json").read_text(encoding="utf8")),
            root,
            sys.argv[2],
            sys.argv[3] if len(sys.argv) > 3 else "standard",
        )
    except Exception as exc:
        (root / "error.txt").write_text(str(exc)[:400], encoding="utf8")
        sys.exit(1)
