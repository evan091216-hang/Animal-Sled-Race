import * as THREE from 'three';
import { valueNoise2 } from './noise.js';
import { makeSnowTexture } from './SurfaceTextures.js';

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
  const cEdge = new THREE.Color('#a9906a');
  const cSnow = new THREE.Color(palette.snow || '#f3f7fb');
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
          // 트랙 벽 바로 바깥은 치워 둔 눈더미
          const wo = course.wallOuter;
          if (xEdge < wo + 5) tmp.lerp(cSnow, 0.85 * (1 - Math.max(0, xEdge - wo) / 5));
          // 관중석 자리는 밟아 다진 흙
          const sm = course.standMask(q.s, q.d, xEdge);
          if (sm > 0) tmp.lerp(cEdge, sm * 0.55);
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
  // 단면 (한쪽): 레인 → 뱅크(곡면) → 난간 안쪽 턱 → 난간 위 → 바깥면(아래로)
  const st = course.style;
  const rowStep = 2;
  const inner = 12; // 레인을 나누는 칸 수
  const bankSteps = 6;
  const rows = Math.floor(course.length / rowStep) + 1;
  const outward = []; // {u, h, kind}
  for (let k = 1; k <= bankSteps; k++) { const u = (st.bankWidth * k) / bankSteps; outward.push({ u, h: st.bankHeight * (u / st.bankWidth) ** 2, kind: 'bank' }); }
  outward.push({ u: st.bankWidth, h: st.bankHeight + st.railHeight, kind: 'rail' });
  outward.push({ u: course.wallOuter, h: st.bankHeight + st.railHeight, kind: 'rail' });
  outward.push({ u: course.wallOuter, h: -0.5, kind: 'outer' });
  const prof = [];
  for (let i = outward.length - 1; i >= 0; i--) prof.push({ ...outward[i], side: -1 });
  for (let i = 0; i <= inner; i++) prof.push({ lane: -1 + (2 * i) / inner, kind: 'lane' });
  for (const o of outward) prof.push({ ...o, side: 1 });
  const cols = prof.length;
  const pos = new Float32Array(rows * cols * 3);
  const col = new Float32Array(rows * cols * 3);
  const uv = new Float32Array(rows * cols * 2);
  const TILE = 7; // 텍스처 한 장이 덮는 길이(m)
  const surfaces = course.surfaces;
  const bank = new THREE.Color(st.bankColor || '#cfe6f2');
  const wall = new THREE.Color('#e9eef2'), outer = new THREE.Color('#c9d3da');
  const line = new THREE.Color(st.laneLine || '#7cb7e0');
  const tmp = new THREE.Color(), sc = new THREE.Color();
  for (let r = 0; r < rows; r++) {
    const f = course.frameAt(r * rowStep);
    const hw = f.width / 2;
    sc.set(surfaces[f.surface]?.color || '#f3f7fb');
    for (let c = 0; c < cols; c++) {
      const P = prof[c];
      let d, y;
      if (P.kind === 'lane') { d = P.lane * hw; y = f.y + 0.02; } else { d = P.side * (hw + P.u); y = f.y + P.h; }
      const px = f.x + f.rx * d, pz = f.z + f.rz * d;
      const k = (r * cols + c) * 3;
      pos[k] = px; pos[k + 1] = y; pos[k + 2] = pz;
      uv[(r * cols + c) * 2] = d / TILE; uv[(r * cols + c) * 2 + 1] = (r * rowStep) / TILE;
      const n = valueNoise2(px * 0.35, pz * 0.35);
      if (P.kind === 'lane') {
        tmp.copy(sc).multiplyScalar(0.97 + n * 0.04);
        // 썰매 자국처럼 보이는 옅은 줄 + 가장자리 파란 선
        if (Math.abs(P.lane) > 0.97) tmp.lerp(line, 0.75);
        else if (Math.abs(Math.abs(P.lane) - 0.5) < 0.05) tmp.multiplyScalar(0.96);
      } else if (P.kind === 'bank') tmp.copy(bank).lerp(sc, 0.35).multiplyScalar(0.96 + n * 0.06);
      else if (P.kind === 'rail') tmp.copy(wall);
      else tmp.copy(outer);
      col[k] = tmp.r; col[k + 1] = tmp.g; col[k + 2] = tmp.b;
    }
  }
  const idx = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  // 모서리(난간, 바깥면)가 각지게 보이도록 면 법선을 쓴다
  g = g.toNonIndexed();
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, map: makeSnowTexture(), roughness: 0.62, metalness: 0, envMapIntensity: 0.6 }));
  m.receiveShadow = true;
  m.name = 'track';
  return m;
}
