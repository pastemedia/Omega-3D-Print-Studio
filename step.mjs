import {
  ShapeUtils,
  Vector2,
  Vector3,
} from "three";

const fmtNum = (n) => {
  const v = Math.abs(n) < 1e-9 ? 0 : n;
  return Number.isInteger(v) ? `${v}.` : v.toFixed(6).replace(/\.?0+$/, "");
};
const escStep = (s) => String(s || "Part").replaceAll("'", "''").slice(0, 64);

function vecSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function vecCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function vecNorm(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
}
function vecLen(a) {
  return Math.hypot(a[0], a[1], a[2]);
}
function orthonormalBasis(n) {
  const ref = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = vecNorm(vecCross(ref, n));
  const v = vecCross(n, u);
  return [u, v];
}

function weldMeshTriangles(meshObj, xyScale) {
  meshObj.updateMatrixWorld(true);
  const g = meshObj.geometry;
  const posAttr = g.attributes.position;
  const idxAttr = g.index;
  const count = idxAttr ? idxAttr.count : posAttr.count;
  const tmp = new Vector3();
  const map = new Map();
  const verts = [];
  const faces = [];

  const getV = (x, y, z) => {
    const key =
      Math.round(x * 10000) +
      "," +
      Math.round(y * 10000) +
      "," +
      Math.round(z * 10000);
    let id = map.get(key);
    if (id === undefined) {
      id = verts.length;
      map.set(key, id);
      verts.push([x, y, z]);
    }
    return id;
  };

  for (let i = 0; i < count; i += 3) {
    const ids = [0, 1, 2].map((k) => {
      const vi = idxAttr ? idxAttr.getX(i + k) : i + k;
      tmp.fromBufferAttribute(posAttr, vi).applyMatrix4(meshObj.matrixWorld);
      return getV(tmp.x * xyScale, tmp.y * xyScale, tmp.z);
    });
    if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) {
      const a = verts[ids[0]],
        b = verts[ids[1]],
        c = verts[ids[2]];
      const n = vecCross(vecSub(b, a), vecSub(c, a));
      if (vecLen(n) > 1e-8) faces.push(ids);
    }
  }
  return { verts, faces };
}

/**
 * Exports scene objects as ISO-10303-21 STEP AP214 faceted solid B-Rep assembly.
 * Respects global XY shrinkage compensation without mutating scene geometry.
 */
export function exportSTEP(project, objects) {
  if (!project?.parts?.length || !objects?.length)
    throw Error("Nothing to export.");
  const shrinkPct = Number(project.shrinkage) || 0;
  const xyScale = 1 + shrinkPct / 100;
  const lines = [];
  let nextId = 1;
  const add = (entity) => {
    const id = nextId++;
    lines.push(`#${id}=${entity};`);
    return id;
  };

  // Shared context & millimeter units
  const appCtx = add(
    "APPLICATION_CONTEXT('automotive design')",
  );
  add(
    `APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appCtx})`,
  );
  const prodCtx = add(`PRODUCT_CONTEXT('',#${appCtx},'mechanical')`);
  const defCtx = add(
    `PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`,
  );
  const unitLen = add(
    "(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))",
  );
  const unitAng = add("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))");
  const unitSol = add("(NAMED_UNIT(*) SOLID_ANGLE_UNIT() SI_UNIT($,.STERADIAN.))");
  const uncert = add(
    `UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#${unitLen},'distance_accuracy_value','confusion accuracy')`,
  );
  const geomCtx = add(
    `(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncert})) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${unitLen},#${unitAng},#${unitSol})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`,
  );
  const originPt = add("CARTESIAN_POINT('',(0.,0.,0.))");
  const dirZ = add("DIRECTION('',(0.,0.,1.))");
  const dirX = add("DIRECTION('',(1.,0.,0.))");
  const worldAxis = add(`AXIS2_PLACEMENT_3D('',#${originPt},#${dirZ},#${dirX})`);

  const solidIds = [];
  objects.forEach((meshObj, idx) => {
    const p = project.parts[idx];
    const label = escStep(p?.name || `${p?.kind || "Part"} ${idx + 1}`);
    const { verts, faces } = weldMeshTriangles(meshObj, xyScale);
    if (faces.length < 4) return;

    const cpIds = verts.map(([x, y, z]) =>
      add(`CARTESIAN_POINT('',(${fmtNum(x)},${fmtNum(y)},${fmtNum(z)}))`),
    );
    const vpIds = cpIds.map((cp) => add(`VERTEX_POINT('',#${cp})`));

    // Deduplicate undirected EDGE_CURVE entities per solid
    const edgeCache = new Map();
    const getEdge = (u, v) => {
      const a = Math.min(u, v),
        b = Math.max(u, v);
      const key = a + "|" + b;
      let id = edgeCache.get(key);
      if (id !== undefined) return { id, forward: u === a };
      const dVec = vecSub(verts[b], verts[a]);
      const dLen = vecLen(dVec);
      const dUnit = vecNorm(dVec);
      const dId = add(
        `DIRECTION('',(${fmtNum(dUnit[0])},${fmtNum(dUnit[1])},${fmtNum(dUnit[2])}))`,
      );
      const vId = add(`VECTOR('',#${dId},${fmtNum(dLen)})`);
      const lId = add(`LINE('',#${cpIds[a]},#${vId})`);
      id = add(`EDGE_CURVE('',#${vpIds[a]},#${vpIds[b]},#${lId},.T.)`);
      edgeCache.set(key, id);
      return { id, forward: u === a };
    };

    const faceIds = [];
    for (const [a, b, c] of faces) {
      const n = vecNorm(vecCross(vecSub(verts[b], verts[a]), vecSub(verts[c], verts[a])));
      const [uAxis] = orthonormalBasis(n);
      const nId = add(
        `DIRECTION('',(${fmtNum(n[0])},${fmtNum(n[1])},${fmtNum(n[2])}))`,
      );
      const uId = add(
        `DIRECTION('',(${fmtNum(uAxis[0])},${fmtNum(uAxis[1])},${fmtNum(uAxis[2])}))`,
      );
      const axId = add(`AXIS2_PLACEMENT_3D('',#${cpIds[a]},#${nId},#${uId})`);
      const plId = add(`PLANE('',#${axId})`);

      const oeIds = [
        [a, b],
        [b, c],
        [c, a],
      ].map(([u, v]) => {
        const e = getEdge(u, v);
        return add(
          `ORIENTED_EDGE('',*,*,#${e.id},${e.forward ? ".T." : ".F."})`,
        );
      });
      const loopId = add(`EDGE_LOOP('',(${oeIds.map((id) => "#" + id).join(",")}))`);
      const boundId = add(`FACE_OUTER_BOUND('',#${loopId},.T.)`);
      faceIds.push(add(`ADVANCED_FACE('${label}',(#${boundId}),#${plId},.T.)`));
    }

    const shellId = add(
      `CLOSED_SHELL('${label}',(${faceIds.map((id) => "#" + id).join(",")}))`,
    );
    const brepId = add(`MANIFOLD_SOLID_BREP('${label}',#${shellId})`);
    solidIds.push(brepId);
  });

  if (!solidIds.length) throw Error("No solid geometry available to export.");

  const repId = add(
    `ADVANCED_BREP_SHAPE_REPRESENTATION('Omega 3D',(${[...solidIds, worldAxis].map((id) => "#" + id).join(",")}),#${geomCtx})`,
  );
  const prod = add(
    `PRODUCT('OMEGA_ASM','Omega 3D Print Studio Pro','',(#${prodCtx}))`,
  );
  const form = add(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
  const pdef = add(`PRODUCT_DEFINITION('design','',#${form},#${defCtx})`);
  const pds = add(`PRODUCT_DEFINITION_SHAPE('','',#${pdef})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${repId})`);

  const stamp = new Date().toISOString().replace(/\.\d{3}Z$/, "");
  const header = [
    "ISO-10303-21;",
    "HEADER;",
    `FILE_DESCRIPTION(('Omega 3D Print Studio Pro 1.0.0${shrinkPct > 0 ? ` XY-Shrinkage=${shrinkPct}%` : ""}'),'2;1');`,
    `FILE_NAME('omega-model.step','${stamp}',(''),(''),'Omega 3D Print Studio Pro 1.0.0','Omega 3D','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));",
    "ENDSEC;",
    "DATA;",
  ].join("\n");

  const stepText = `${header}\n${lines.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
  return new TextEncoder().encode(stepText);
}

function splitTopLevelArgs(str) {
  const out = [];
  let depth = 0;
  let inStr = false;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "'") {
      if (inStr && str[i + 1] === "'") {
        i++;
        continue;
      }
      inStr = !inStr;
    } else if (!inStr) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) {
        out.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  const last = str.slice(start).trim();
  if (last.length || out.length) out.push(last);
  return out;
}

function parseRef(tok) {
  const m = tok?.match(/^#(\d+)$/);
  return m ? Number(m[1]) : null;
}

function parseRefList(tok) {
  if (!tok) return [];
  const inner = tok.replace(/^\(|\)$/g, "").trim();
  if (!inner) return [];
  return splitTopLevelArgs(inner)
    .map(parseRef)
    .filter((n) => n !== null);
}

function parseNumList(tok) {
  if (!tok) return [];
  const inner = tok.replace(/^\(|\)$/g, "").trim();
  if (!inner) return [];
  return splitTopLevelArgs(inner).map((s) => Number(s));
}

function newellNormal(pts) {
  let nx = 0,
    ny = 0,
    nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return vecNorm([nx, ny, nz]);
}

function triangulateFaceLoops(outerPts, holeLoops) {
  if (outerPts.length < 3) return [];
  if (outerPts.length === 3 && holeLoops.length === 0) {
    return [outerPts[0], outerPts[1], outerPts[2]];
  }
  const n = newellNormal(outerPts);
  const [u, v] = orthonormalBasis(n);
  const origin = outerPts[0];
  const to2D = (p) => {
    const d = vecSub(p, origin);
    return new Vector2(
      d[0] * u[0] + d[1] * u[1] + d[2] * u[2],
      d[0] * v[0] + d[1] * v[1] + d[2] * v[2],
    );
  };
  const contour = outerPts.map(to2D);
  const holes = holeLoops.map((loop) => loop.map(to2D));
  const allPts3 = [...outerPts, ...holeLoops.flat()];
  const tris = ShapeUtils.triangulateShape(contour, holes);
  const out = [];
  for (const [ia, ib, ic] of tris) {
    const p0 = allPts3[ia],
      p1 = allPts3[ib],
      p2 = allPts3[ic];
    if (!p0 || !p1 || !p2) continue;
    const tn = vecCross(vecSub(p1, p0), vecSub(p2, p0));
    if (tn[0] * n[0] + tn[1] * n[1] + tn[2] * n[2] >= 0) {
      out.push(p0, p1, p2);
    } else {
      out.push(p0, p2, p1);
    }
  }
  return out;
}

/**
 * Parses ISO-10303-21 STEP AP203/AP214 planar/faceted B-Rep solids into Omega parts.
 */
export function parseSTEP(arrayBuffer, fallbackName, { weldGeometry, buildSolidPart }) {
  const raw = new TextDecoder().decode(arrayBuffer);
  if (!raw.includes("ISO-10303-21")) {
    throw Error("Invalid STEP file: missing ISO-10303-21 header.");
  }
  const cleaned = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  const dataMatch = cleaned.match(/DATA\s*;([\s\S]*?)ENDSEC\s*;/i);
  if (!dataMatch) throw Error("Invalid STEP file: missing DATA section.");

  // Detect length unit scale (mm default, m -> 1000)
  let unitScale = 1;
  if (/SI_UNIT\s*\(\s*\$\s*,\s*\.METRE\.\s*\)/i.test(dataMatch[1]) &&
      !/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/i.test(dataMatch[1])) {
    unitScale = 1000;
  }

  const entities = new Map();
  // Split statements on ';' outside single-quoted strings
  const dataText = dataMatch[1];
  let stmtStart = 0;
  let inStr = false;
  for (let i = 0; i < dataText.length; i++) {
    const ch = dataText[i];
    if (ch === "'") {
      if (inStr && dataText[i + 1] === "'") {
        i++;
        continue;
      }
      inStr = !inStr;
    } else if (ch === ";" && !inStr) {
      const stmt = dataText.slice(stmtStart, i).trim();
      stmtStart = i + 1;
      const m = stmt.match(/^#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(([\s\S]*)\)$/i);
      if (m) {
        entities.set(Number(m[1]), {
          type: m[2].toUpperCase(),
          args: m[3],
        });
      }
    }
  }

  const getPoint = (cpId) => {
    const e = entities.get(cpId);
    if (!e || e.type !== "CARTESIAN_POINT") return null;
    const args = splitTopLevelArgs(e.args);
    const coords = parseNumList(args[1]);
    if (coords.length < 3 || coords.some((c) => !Number.isFinite(c))) return null;
    return [coords[0] * unitScale, coords[1] * unitScale, coords[2] * unitScale];
  };

  const getVertexPoint = (vpId) => {
    const e = entities.get(vpId);
    if (!e) return null;
    if (e.type === "CARTESIAN_POINT") return getPoint(vpId);
    if (e.type !== "VERTEX_POINT") return null;
    const args = splitTopLevelArgs(e.args);
    return getPoint(parseRef(args[1]));
  };

  const getLoopPoints = (loopId) => {
    const e = entities.get(loopId);
    if (!e) return [];
    const args = splitTopLevelArgs(e.args);
    if (e.type === "POLY_LOOP") {
      return parseRefList(args[1])
        .map(getPoint)
        .filter(Boolean);
    }
    if (e.type === "EDGE_LOOP") {
      const oeIds = parseRefList(args[1]);
      const pts = [];
      for (const oeId of oeIds) {
        const oe = entities.get(oeId);
        if (!oe || oe.type !== "ORIENTED_EDGE") continue;
        const oeArgs = splitTopLevelArgs(oe.args);
        const ecId = parseRef(oeArgs[3]);
        const oeSame = oeArgs[4]?.toUpperCase() !== ".F.";
        const ec = entities.get(ecId);
        if (!ec || ec.type !== "EDGE_CURVE") continue;
        const ecArgs = splitTopLevelArgs(ec.args);
        const startVp = parseRef(oeSame ? ecArgs[1] : ecArgs[2]);
        const pt = getVertexPoint(startVp);
        if (pt) pts.push(pt);
      }
      return pts;
    }
    return [];
  };

  const collectFacePositions = (faceIds) => {
    const positions = [];
    for (const fId of faceIds) {
      const f = entities.get(fId);
      if (!f || (f.type !== "ADVANCED_FACE" && f.type !== "FACE_SURFACE"))
        continue;
      const fArgs = splitTopLevelArgs(f.args);
      const boundIds = parseRefList(fArgs[1]);
      const faceSame = (fArgs[3] || ".T.").toUpperCase() !== ".F.";
      let outer = null;
      const holes = [];
      for (const bId of boundIds) {
        const b = entities.get(bId);
        if (!b || (b.type !== "FACE_OUTER_BOUND" && b.type !== "FACE_BOUND"))
          continue;
        const bArgs = splitTopLevelArgs(b.args);
        const loopId = parseRef(bArgs[1]);
        const bSame = (bArgs[2] || ".T.").toUpperCase() !== ".F.";
        let pts = getLoopPoints(loopId);
        if (pts.length < 3) continue;
        if (bSame !== faceSame) pts = pts.slice().reverse();
        if (b.type === "FACE_OUTER_BOUND" && !outer) outer = pts;
        else holes.push(pts);
      }
      if (!outer && holes.length) outer = holes.shift();
      if (!outer) continue;
      const triPts = triangulateFaceLoops(outer, holes);
      for (const pt of triPts) positions.push(pt[0], pt[1], pt[2]);
    }
    return positions;
  };

  const parts = [];
  const usedFaces = new Set();
  for (const [, e] of entities) {
    if (e.type !== "MANIFOLD_SOLID_BREP" && e.type !== "FACETED_BREP") continue;
    const args = splitTopLevelArgs(e.args);
    const nameMatch = args[0]?.match(/^'([\s\S]*)'$/);
    const label = nameMatch ? nameMatch[1].replaceAll("''", "'").trim() : "";
    const shell = entities.get(parseRef(args[1]));
    if (!shell || (shell.type !== "CLOSED_SHELL" && shell.type !== "OPEN_SHELL"))
      continue;
    const faceIds = parseRefList(splitTopLevelArgs(shell.args)[1]);
    faceIds.forEach((id) => usedFaces.add(id));
    const positions = collectFacePositions(faceIds);
    if (positions.length >= 36) {
      const welded = weldGeometry(positions, null);
      parts.push(
        buildSolidPart(
          welded.vertices,
          welded.faces,
          label || fallbackName,
        ),
      );
    }
  }

  // Fallback for loose faces without a BREP wrapper
  if (!parts.length) {
    const looseFaceIds = [];
    for (const [id, e] of entities) {
      if (
        !usedFaces.has(id) &&
        (e.type === "ADVANCED_FACE" || e.type === "FACE_SURFACE")
      ) {
        looseFaceIds.push(id);
      }
    }
    const positions = collectFacePositions(looseFaceIds);
    if (positions.length >= 36) {
      const welded = weldGeometry(positions, null);
      parts.push(buildSolidPart(welded.vertices, welded.faces, fallbackName));
    }
  }

  if (!parts.length) {
    throw Error(
      "No supported planar/faceted B-Rep faces found in STEP file. Export NURBS solids as faceted STEP or STL/3MF.",
    );
  }
  return parts;
}
