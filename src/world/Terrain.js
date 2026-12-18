import * as THREE from 'three';
import { valueNoise2 } from './noise.js';

/**
 * 지형(타일로 나눈 높이맵)과 트랙 바닥(띠 메시)을 만든다.
 * 타일로 나눠야 화면 밖 타일을 그리지 않는다(컬링).
 */
export function buildTerrain(course, palette, quality) {
  const group = new THREE.Group();
  group.name = 'terrain';
  const spacing = quality.terrainSpacing;
  const margin = 170;
  const b = course.bounds;
  const x0 = Math.floor((b.minX - margin) / spacing) * spacing;
  const z0 = Math.floor((b.minZ - margin) / spacing) * spacing;
  const x1 = b.maxX + margin, z1 = b.maxZ + margin;
  const tile = 120;
  const per = Math.round(tile / spacing);

  const cGrass = new THREE.Color(palette.grass);
  const cDark = new THREE.Color(palette.grassDark);
  const cRock = new THREE.Color(palette.rock);
  const cEdge = new THREE.Color('#a9864f');
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const q = {};
  const tmp = new THREE.Color();

  for (let tz = z0; tz < z1; tz += tile) {
    for (let tx = x0; tx < x1; tx += tile) {
      const cols = per + 1, rows = per + 1;
      const pos = new Float32Array(cols * rows * 3);
      const col = new Float32Array(cols * rows * 3);
      let hint = -1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const px = tx + c * spacing, pz = tz + r * spacing;
          course.query(px, pz, hint, q);
          hint = q.dist < 100 ? q.index : -1;
          const y = course.terrainRenderHeight(px, pz, q);
          const k = (r * cols + c) * 3;
          pos[k] = px; pos[k + 1] = y; pos[k + 2] = pz;
          // 색: 풀 → 짙은 풀 노이즈, 높은 비탈은 바위색 살짝
          const xEdge = Math.abs(q.d) - q.width / 2;
          const n = valueNoise2(px * 0.05, pz * 0.05);
          tmp.copy(cGrass).lerp(cDark, n * 0.7);
          const high = Math.min(1, Math.max(0, (y - q.cy - 18) / 30));
          tmp.lerp(cRock, high * 0.45);
          if (xEdge < 2.5) tmp.lerp(cEdge, 0.5 * (1 - Math.max(0, xEdge) / 2.5));
          col[k] = tmp.r; col[k + 1] = tmp.g; col[k + 2] = tmp.b;
        }
      }
      const idx = [];
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = r * cols + c, b2 = a + 1, d = a + cols, e = d + 1;
          idx.push(a, d, b2, b2, d, e);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      group.add(m);
    }
  }

  group.add(buildTrackRibbon(course, palette));
  return group;
}

function buildTrackRibbon(course, palette) {
  const rowStep = 2;
  const inner = 10; // 트랙 폭을 나누는 칸 수
  const surfaces = course.surfaces;
  const rows = Math.floor(course.length / rowStep) + 1;
  const offsetsFor = (hw) => {
    const o = [-hw - 1.6, -hw - 0.7];
    for (let i = 0; i <= inner; i++) o.push(-hw + (2 * hw * i) / inner);
    o.push(hw + 0.7, hw + 1.6);
    return o;
  };
  const cols = inner + 5;
  const pos = new Float32Array(rows * cols * 3);
  const col = new Float32Array(rows * cols * 3);
  const grass = new THREE.Color(palette.grass);
  const tmp = new THREE.Color(), sc = new THREE.Color(), edge = new THREE.Color('#f3ead8');
  const q = {};
  for (let r = 0; r < rows; r++) {
    const f = course.frameAt(r * rowStep);
    const hw = f.width / 2;
    const offs = offsetsFor(hw);
    sc.set(surfaces[f.surface]?.color || '#b48a5a');
    for (let c = 0; c < cols; c++) {
      const d = offs[c];
      const px = f.x + f.rx * d, pz = f.z + f.rz * d;
      q.d = d; q.width = f.width; q.cy = f.y;
      const outside = Math.abs(d) > hw + 0.01;
      const y = outside ? course.terrainHeight(px, pz, q) + 0.03 : f.y + 0.02;
      const k = (r * cols + c) * 3;
      pos[k] = px; pos[k + 1] = y; pos[k + 2] = pz;
      const n = valueNoise2(px * 0.3, pz * 0.3);
      if (outside) {
        tmp.copy(grass).lerp(sc, Math.abs(d) < hw + 1 ? 0.45 : 0.1);
      } else {
        tmp.copy(sc).multiplyScalar(0.92 + n * 0.14);
        // 트랙 가장자리 선 (속도감과 길 구분)
        if (Math.abs(Math.abs(d) - hw) < 0.01) tmp.lerp(edge, 0.55);
        // 썰매 자국처럼 보이는 옅은 줄
        if (c === 5 || c === cols - 6) tmp.multiplyScalar(0.93);
      }
      col[k] = tmp.r; col[k + 1] = tmp.g; col[k + 2] = tmp.b;
    }
  }
  const idx = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      // 오른쪽이 -x 방향이라 감는 순서를 맞춘다
      idx.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
  m.receiveShadow = true;
  m.name = 'track';
  return m;
}
