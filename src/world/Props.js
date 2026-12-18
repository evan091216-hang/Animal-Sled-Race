import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './noise.js';

// 숲: 침엽수, 둥근 활엽수, 덤불, 바위, 쓰러진 통나무, 풀, 꽃, 코스 깃발.
// 코스를 60m 구간(청크)으로 나눠 InstancedMesh로 그린다.
// 가까운 청크는 자세한 모델(hi), 먼 청크는 단순한 모델(lo), 아주 먼 청크는 그리지 않는다.

/* ---------- 도형 도우미 ---------- */

function nonIndexed(g) { return g.index ? g.toNonIndexed() : g; }

/** 정점 색: 아래(a) → 위(b) 그라데이션 */
function paint(geo, a, b = a) {
  geo = nonIndexed(geo);
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  const ca = new THREE.Color(a), cb = new THREE.Color(b), c = new THREE.Color();
  const p = geo.attributes.position;
  const arr = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) - min.y) / Math.max(1e-4, max.y - min.y);
    c.copy(ca).lerp(cb, t);
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  return geo;
}

/** 구를 울퉁불퉁하게 (잎 뭉치) */
function lumpy(geo, seed, amt = 0.12) {
  // 같은 위치의 정점을 합쳐서 울퉁불퉁하게 만든 뒤 부드러운 법선을 계산한다
  geo.deleteAttribute('normal');
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  geo = mergeVertices(geo);
  const p = geo.attributes.position, r = rng(seed);
  for (let i = 0; i < p.count; i++) {
    const s = 1 + (r() - 0.5) * 2 * amt;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s, p.getZ(i) * s);
  }
  geo.computeVertexNormals();
  return geo;
}

// 각 도형의 부드러운 법선을 그대로 유지한 채 합친다
const merge = (parts) => mergeGeometries(parts);

function conifer(seg, lo) {
  const parts = [paint(new THREE.CylinderGeometry(0.2, 0.32, 1.6, lo ? 5 : 8).translate(0, 0.8, 0), '#6b4528', '#8a5c36')];
  const tiers = lo
    ? [[2.2, 3.6, 1.2], [1.4, 2.8, 3.4]]
    : [[2.3, 2.4, 1.1], [1.95, 2.2, 2.3], [1.55, 2.0, 3.4], [1.05, 1.8, 4.4]];
  for (const [r, h, y] of tiers) {
    const cone = new THREE.ConeGeometry(r, h, lo ? 7 : seg, lo ? 1 : 2);
    cone.translate(0, y + h / 2 - 0.2, 0);
    parts.push(paint(cone, '#2f6a3c', '#5fa95f'));
  }
  return merge(parts);
}

function roundTree(seg, lo) {
  const parts = [paint(new THREE.CylinderGeometry(0.18, 0.3, 2.4, lo ? 5 : 8).translate(0, 1.2, 0), '#6b4528', '#8a5c36')];
  const blobs = lo ? [[0, 3.4, 0, 1.9]] : [[0, 3.3, 0, 1.55], [0.9, 2.9, 0.3, 1.1], [-0.8, 3.0, -0.4, 1.15], [0.1, 4.2, -0.2, 1.1], [-0.3, 2.8, 0.9, 1.0]];
  blobs.forEach(([x, y, z, r], i) => {
    const g = lumpy(new THREE.IcosahedronGeometry(r, lo ? 1 : 2), 11 + i, lo ? 0.05 : 0.12);
    parts.push(paint(g.translate(x, y, z), '#4f8f3e', '#9bcf6a'));
  });
  return merge(parts);
}

function bush(lo) {
  const parts = [];
  const blobs = lo ? [[0, 0.5, 0, 0.9]] : [[0, 0.55, 0, 0.75], [0.6, 0.45, 0.2, 0.55], [-0.55, 0.45, -0.1, 0.6], [0.1, 0.45, 0.6, 0.5]];
  blobs.forEach(([x, y, z, r], i) => {
    const g = lumpy(new THREE.IcosahedronGeometry(r, 1), 40 + i, lo ? 0.05 : 0.15);
    parts.push(paint(g.translate(x, y, z), '#3f7a37', '#7fbf5a'));
  });
  return merge(parts);
}

function rock(lo) {
  const g = lumpy(new THREE.IcosahedronGeometry(1, lo ? 1 : 2), 7, 0.18);
  g.scale(1, 0.7, 1);
  return merge([paint(g, '#7f817c', '#b2b3ab')]);
}

function fallenLog() {
  const body = new THREE.CylinderGeometry(0.35, 0.4, 4, 12).rotateZ(Math.PI / 2).translate(0, 0.35, 0);
  const moss = lumpy(new THREE.IcosahedronGeometry(0.35, 1), 5).scale(1.6, 0.5, 1).translate(0.4, 0.7, 0);
  return merge([paint(body, '#6b4528', '#946640'), paint(moss, '#5c9a45', '#86c25e')]);
}

function grassTuft() {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const blade = new THREE.ConeGeometry(0.05, 0.55 + (i % 2) * 0.2, 3).translate(0, 0.3, 0);
    blade.rotateZ(Math.cos(a) * 0.35).rotateX(Math.sin(a) * 0.35);
    parts.push(paint(blade, '#4f8a3a', '#a6d46a'));
  }
  return merge(parts);
}

function flower() {
  const stem = paint(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 3).translate(0, 0.2, 0), '#4f8a3a');
  const head = paint(new THREE.SphereGeometry(0.09, 6, 4).scale(1, 0.6, 1).translate(0, 0.42, 0), '#ffffff');
  const core = paint(new THREE.SphereGeometry(0.04, 5, 3).translate(0, 0.46, 0), '#ffe066');
  return merge([stem, head, core]);
}

function courseFlag() {
  const pole = paint(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6).translate(0, 1.1, 0), '#f6f1e6');
  const flag = paint(new THREE.ConeGeometry(0.45, 0.9, 4).rotateZ(-Math.PI / 2).translate(0.42, 1.85, 0), '#ffffff');
  return merge([pole, flag]);
}

/* ---------- 배치 ---------- */

export function buildProps(course, quality) {
  const group = new THREE.Group();
  group.name = 'props';
  const R = rng(1234);
  const D = quality.treeDensity;
  const seg = quality.treeSegments;
  const G = {
    conifer: [conifer(seg, false), conifer(seg, true)],
    round: [roundTree(seg, false), roundTree(seg, true)],
    bush: [bush(false), bush(true)],
    rock: [rock(false), rock(true)],
    log: [fallenLog(), fallenLog()],
    grass: [grassTuft(), null],
    flower: [flower(), null],
    flag: [courseFlag(), courseFlag()],
  };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const colliders = [];
  const q = {};
  const up = new THREE.Vector3(0, 1, 0);
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const col = new THREE.Color();
  const chunks = [];
  const chunkLen = 60;
  const flagColors = ['#ff6b6b', '#ffd93d', '#4dabf7', '#69db7c', '#f783ac'];
  const flowerColors = ['#ffffff', '#ffd6e7', '#fff3a3', '#c9b6ff', '#ff9fb2'];

  /** 코스 옆 위치 하나를 뽑는다. 트랙·관중석과 겹치면 null */
  const spot = (s0, s1, minEdge, maxEdge, pow = 1) => {
    const s = s0 + R() * (s1 - s0);
    const f = course.frameAt(s);
    const side = R() < 0.5 ? -1 : 1;
    const edge = minEdge + Math.pow(R(), pow) * (maxEdge - minEdge);
    const d = side * (f.width / 2 + edge);
    const x = f.x + f.rx * d, z = f.z + f.rz * d;
    course.query(x, z, f.index, q);
    const xe = Math.abs(q.d) - q.width / 2;
    if (xe < minEdge * 0.8) return null; // 커브 안쪽에서 다른 트랙 구간과 겹침
    if (course.standMask(q.s, q.d, xe) > 0.05) return null;
    return { x, y: course.terrainHeight(x, z, q), z, edge: xe, s: q.s };
  };

  for (let s0 = 0; s0 < course.length; s0 += chunkLen) {
    const s1 = Math.min(course.length, s0 + chunkLen);
    const L = {}; for (const k of Object.keys(G)) L[k] = { near: [], far: [] };
    const k = (s1 - s0) / chunkLen;

    // 가까운 숲 (트랙에서 2.5~38m): 침엽수와 활엽수 섞어서 빽빽하게
    for (let i = 0; i < Math.round(95 * D * k); i++) {
      const p = spot(s0, s1, 2.5, 38, 1.5);
      if (!p) continue;
      const type = R() < 0.65 ? 'conifer' : 'round';
      const scale = (type === 'conifer' ? 0.8 : 0.75) + R() * 0.8;
      L[type].near.push({ ...p, y: p.y - 0.15, scale, rot: R() * 6.28, shade: 0.82 + R() * 0.32 });
      if (p.edge < 14) colliders.push({ x: p.x, z: p.z, r: 0.5 * scale, s: p.s });
    }
    // 먼 숲 (38~170m): 언덕을 빈틈없이 덮는 단순한 나무
    for (let i = 0; i < Math.round(150 * D * k); i++) {
      const p = spot(s0, s1, 38, 170, 1.2);
      if (!p) continue;
      const type = R() < 0.72 ? 'conifer' : 'round';
      L[type].far.push({ ...p, y: p.y - 0.2, scale: 0.9 + R() * 0.9, rot: R() * 6.28, shade: 0.78 + R() * 0.3 });
    }
    // 덤불
    for (let i = 0; i < Math.round(30 * D * k); i++) {
      const p = spot(s0, s1, 1.8, 30, 1.6);
      if (!p) continue;
      L.bush.near.push({ ...p, y: p.y - 0.1, scale: 0.7 + R() * 0.9, rot: R() * 6.28, shade: 0.85 + R() * 0.3 });
    }
    // 바위
    for (let i = 0; i < Math.round(7 * D * k) + 1; i++) {
      const p = spot(s0, s1, 1.5, 40, 1.4);
      if (!p) continue;
      const scale = 0.5 + R() * 1.2;
      L.rock.near.push({ ...p, y: p.y - 0.2 * scale, scale, sx: 1.25, rot: R() * 6.28, shade: 0.9 + R() * 0.2 });
      if (p.edge < 12) colliders.push({ x: p.x, z: p.z, r: 0.9 * scale, s: p.s });
    }
    // 쓰러진 통나무
    if (R() < 0.6) {
      const p = spot(s0, s1, 5, 25);
      if (p) L.log.near.push({ ...p, y: p.y, scale: 0.9 + R() * 0.4, rot: R() * 6.28, shade: 1 });
    }
    // 풀과 꽃 (가까울 때만 보임)
    for (let i = 0; i < Math.round(170 * D * k); i++) {
      const p = spot(s0, s1, 0.8, 22, 1.8);
      if (!p) continue;
      L.grass.near.push({ ...p, y: p.y - 0.05, scale: 0.7 + R() * 0.8, rot: R() * 6.28, shade: 0.85 + R() * 0.3 });
    }
    for (let i = 0; i < Math.round(80 * D * k); i++) {
      const p = spot(s0, s1, 0.8, 16, 1.6);
      if (!p) continue;
      L.flower.near.push({ ...p, y: p.y - 0.05, scale: 0.8 + R() * 0.7, rot: R() * 6.28, color: flowerColors[Math.floor(R() * flowerColors.length)] });
    }
    // 코스 깃발 (20m마다 양쪽)
    for (let s = Math.ceil(Math.max(s0, 10) / 20) * 20; s < s1; s += 20) {
      const f = course.frameAt(s);
      for (const side of [-1, 1]) {
        const d = side * (f.width / 2 + 1.0);
        const x = f.x + f.rx * d, z = f.z + f.rz * d;
        q.d = d; q.width = f.width; q.cy = f.y; q.s = s;
        L.flag.near.push({ x, y: course.terrainHeight(x, z, q), z, scale: 1, rot: Math.atan2(f.tx, f.tz) + (side > 0 ? Math.PI : 0), color: flagColors[(s / 20) % flagColors.length] });
      }
    }

    // ---- 청크의 메시 만들기 ----
    const chunk = { hi: [], lo: [], detail: [], far: [], center: new THREE.Vector3(), radius: 0 };
    const all = [];
    const make = (geo, list, cast) => {
      if (!geo || !list.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((o, i) => {
        qt.setFromAxisAngle(up, o.rot);
        sc.set(o.scale * (o.sx || 1), o.scale, o.scale);
        ps.set(o.x, o.y, o.z);
        im.setMatrixAt(i, m4.compose(ps, qt, sc));
        im.setColorAt(i, o.color ? col.set(o.color) : col.setScalar(o.shade ?? 1));
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = cast; im.receiveShadow = true;
      im.userData.shadow = cast;
      im.computeBoundingSphere();
      group.add(im);
      return im;
    };
    for (const type of ['conifer', 'round', 'bush', 'rock', 'log', 'flag']) {
      const near = L[type].near;
      if (near.length) {
        all.push(...near);
        const hi = make(G[type][0], near, type !== 'flag');
        const lo = make(G[type][1], near, false);
        if (hi) chunk.hi.push(hi);
        if (lo) chunk.lo.push(lo);
      }
      const far = L[type].far;
      if (far.length) {
        const m = make(G[type][1], far, false);
        if (m) chunk.far.push(m);
      }
    }
    for (const type of ['grass', 'flower']) {
      const m = make(G[type][0], L[type].near, false);
      if (m) { chunk.detail.push(m); all.push(...L[type].near); }
    }
    if (all.length) {
      for (const o of all) chunk.center.add(ps.set(o.x, o.y, o.z));
      chunk.center.divideScalar(all.length);
      for (const o of all) chunk.radius = Math.max(chunk.radius, chunk.center.distanceTo(ps.set(o.x, o.y, o.z)));
      chunks.push(chunk);
    }
  }

  // 충돌 검사용: 코스 거리(s) 5m 단위 버킷
  const buckets = new Map();
  for (const c of colliders) {
    const k = Math.floor(c.s / 5);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(c);
  }
  const nearby = (s) => {
    const k = Math.floor(s / 5), out = [];
    for (let j = k - 4; j <= k + 4; j++) { const b = buckets.get(j); if (b) out.push(...b); }
    return out;
  };

  /** 카메라 거리에 따라 자세한/단순한 모델을 바꿔 그린다 */
  const update = (camPos) => {
    for (const c of chunks) {
      const d = Math.max(0, camPos.distanceTo(c.center) - c.radius * 0.5);
      const vis = d < quality.viewDistance;
      const near = d < quality.lodNear;
      for (const m of c.hi) { m.visible = vis && near; if (m.userData.shadow) m.castShadow = d < quality.shadowDist; }
      for (const m of c.lo) m.visible = vis && !near;
      for (const m of c.far) m.visible = d - 120 < quality.viewDistance; // 먼 숲은 넓게 퍼져 있다
      for (const m of c.detail) m.visible = d < quality.lodDetail;
    }
  };

  return { group, colliders, nearby, update, chunks };
}
