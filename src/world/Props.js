import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './noise.js';

/** 정점 색을 한 가지로 칠한다 (여러 도형을 하나로 합칠 때 쓰는 색) */
function paint(geo, color) {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function nonIndexed(g) { return g.index ? g.toNonIndexed() : g; }

/** 둥글둥글한 침엽수 (원뿔 3단 + 줄기) */
export function makeConiferGeometry(seg = 12) {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.22, 0.32, 1.6, Math.max(6, seg - 4));
  trunk.translate(0, 0.8, 0);
  parts.push(paint(nonIndexed(trunk), '#7a5232'));
  const tiers = [[2.1, 2.6, 1.3, '#3f7d46'], [1.7, 2.2, 2.7, '#4a8c4f'], [1.2, 1.9, 3.9, '#58a05a']];
  for (const [r, h, y, c] of tiers) {
    const cone = new THREE.ConeGeometry(r, h, seg, 2);
    cone.translate(0, y + h / 2 - 0.3, 0);
    parts.push(paint(nonIndexed(cone), c));
  }
  const g = mergeGeometries(parts);
  g.computeVertexNormals();
  return g;
}

function makeRockGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const r = rng(7);
  for (let i = 0; i < p.count; i++) {
    const s = 0.85 + r() * 0.25;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.7, p.getZ(i) * s);
  }
  g.computeVertexNormals();
  return paint(nonIndexed(g), '#9a9b94');
}

function makeFlagGeometry() {
  const pole = paint(nonIndexed(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6).translate(0, 1.1, 0)), '#f6f1e6');
  const flag = paint(nonIndexed(new THREE.ConeGeometry(0.45, 0.9, 4).rotateZ(-Math.PI / 2).translate(0.42, 1.85, 0)), '#ffffff');
  return mergeGeometries([pole, flag]);
}

/**
 * 나무, 바위, 깃발을 코스를 따라 배치한다. 구간(청크)마다 InstancedMesh를 따로 만들어
 * 화면 밖 청크는 그리지 않게 한다. 썰매가 부딪히는 물체는 colliders에 넣는다.
 */
export function buildProps(course, quality) {
  const group = new THREE.Group();
  group.name = 'props';
  const R = rng(1234);
  const chunkLen = 150;
  const chunks = Math.ceil(course.length / chunkLen);
  const treeGeo = makeConiferGeometry(quality.treeSegments);
  const rockGeo = makeRockGeometry();
  const flagGeo = makeFlagGeometry();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const colliders = []; // {x, z, r, s}
  const q = {};
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  const flagColors = ['#ff6b6b', '#ffd93d', '#4dabf7', '#69db7c', '#f783ac'];

  for (let ci = 0; ci < chunks; ci++) {
    const s0 = ci * chunkLen, s1 = Math.min(course.length, s0 + chunkLen);
    const trees = [], rocks = [], flags = [];
    // 나무: 트랙 가장자리 가까이 촘촘하게, 멀리 갈수록 듬성듬성
    const count = Math.round(70 * quality.treeDensity * ((s1 - s0) / chunkLen));
    for (let i = 0; i < count; i++) {
      const s = s0 + R() * (s1 - s0);
      const f = course.frameAt(s);
      const side = R() < 0.5 ? -1 : 1;
      const edgeDist = 2.5 + Math.pow(R(), 1.8) * 75;
      const d = side * (f.width / 2 + edgeDist);
      const x = f.x + f.rx * d, z = f.z + f.rz * d;
      course.query(x, z, f.index, q);
      // 다른 곳(커브 안쪽)에서 트랙에 너무 가까우면 건너뛴다
      if (Math.abs(q.d) < q.width / 2 + 2) continue;
      const y = course.terrainHeight(x, z, q);
      const scale = 0.8 + R() * 0.9;
      trees.push({ x, y: y - 0.15, z, scale, rot: R() * Math.PI * 2, shade: 0.85 + R() * 0.3 });
      if (edgeDist < 14) colliders.push({ x, z, r: 0.55 * scale, s: q.s });
    }
    // 바위
    const rc = Math.round(10 * quality.treeDensity);
    for (let i = 0; i < rc; i++) {
      const s = s0 + R() * (s1 - s0);
      const f = course.frameAt(s);
      const side = R() < 0.5 ? -1 : 1;
      const edgeDist = 1.2 + R() * 30;
      const d = side * (f.width / 2 + edgeDist);
      const x = f.x + f.rx * d, z = f.z + f.rz * d;
      course.query(x, z, f.index, q);
      if (Math.abs(q.d) < q.width / 2 + 0.8) continue;
      const y = course.terrainHeight(x, z, q);
      const scale = 0.5 + R() * 1.1;
      rocks.push({ x, y: y - 0.2 * scale, z, scale, rot: R() * Math.PI * 2 });
      if (edgeDist < 12) colliders.push({ x, z, r: 0.9 * scale, s: q.s });
    }
    // 코스 깃발 (20m마다 양쪽) — 속도감과 길 안내
    for (let s = Math.max(s0, 10); s < s1; s += 20) {
      const f = course.frameAt(s);
      for (const side of [-1, 1]) {
        const d = side * (f.width / 2 + 1.0);
        const x = f.x + f.rx * d, z = f.z + f.rz * d;
        q.d = d; q.width = f.width; q.cy = f.y;
        const y = course.terrainHeight(x, z, q);
        flags.push({ x, y, z, rot: Math.atan2(f.tx, f.tz) + (side > 0 ? Math.PI : 0), color: flagColors[Math.floor(s / 20) % flagColors.length] });
      }
    }

    const make = (geo, list, fn, cast) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((o, i) => { fn(o, i, im); });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = cast; im.receiveShadow = true;
      im.computeBoundingSphere();
      group.add(im);
    };
    make(treeGeo, trees, (o, i, im) => {
      qt.setFromAxisAngle(up, o.rot); sc.setScalar(o.scale); ps.set(o.x, o.y, o.z);
      im.setMatrixAt(i, m4.compose(ps, qt, sc));
      im.setColorAt(i, tint.setScalar(o.shade));
    }, true);
    make(rockGeo, rocks, (o, i, im) => {
      qt.setFromAxisAngle(up, o.rot); sc.set(o.scale * 1.2, o.scale, o.scale); ps.set(o.x, o.y, o.z);
      im.setMatrixAt(i, m4.compose(ps, qt, sc));
    }, true);
    make(flagGeo, flags, (o, i, im) => {
      qt.setFromAxisAngle(up, o.rot); sc.setScalar(1); ps.set(o.x, o.y, o.z);
      im.setMatrixAt(i, m4.compose(ps, qt, sc));
      im.setColorAt(i, tint.set(o.color));
    }, false);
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
  return { group, colliders, nearby };
}
