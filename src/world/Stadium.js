import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './noise.js';
import { makeAnimal, getCrowdGeometries } from '../characters/AnimalModels.js';

// 스타디움: 트랙을 따라 늘어선 계단식 관중석, 지붕, 조명탑, 전광판, 팀 깃발, 현수막, 동물 관중.
// 관중은 40m 구간(청크)마다 세 가지로 그린다.
//   가까이: 자세한 동물(hi) / 중간: 단순한 동물(lo) / 멀리: 관중을 그린 그림(띠)
// 귀 모양 4종은 한 도형에 다 넣고, 인스턴스마다 하나만 남긴다(나머지는 셰이더에서 접는다).
// 관중석 위치는 data/courses.json 의 stands 에 있다.

const EAR_TYPE = {
  fox: 1, wolf: 1, cat: 1, raccoon: 1, deer: 1, zebra: 1, squirrel: 1,
  bear: 2, panda: 2, polar_bear: 2, tiger: 2, lion: 2, otter: 2, camel: 2, pig: 2, puppy: 2, frog: 2,
  rabbit: 3, penguin: 4, duck: 4,
};

const ROW_DEPTH = 1.3, ROW_RISE = 0.62, SEAT_GAP = 1.1, FRONT_RISE = 2.9;

/* ---------- 관중 도형 ---------- */

function part(geo, color, { keep = 0, arm = 0, type = 0 } = {}) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  const n = geo.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3), k = new Float32Array(n), a = new Float32Array(n), ty = new Float32Array(n);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; k[i] = keep; a[i] = arm; ty[i] = type; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aKeep', new THREE.BufferAttribute(k, 1));
  geo.setAttribute('aArm', new THREE.BufferAttribute(a, 1));
  geo.setAttribute('aType', new THREE.BufferAttribute(ty, 1));
  return geo;
}

function spectatorGeometry(lo) {
  // hi: 약 450 삼각형, lo: 약 100 삼각형
  const P = [];
  P.push(part(new THREE.SphereGeometry(0.36, lo ? 6 : 9, lo ? 4 : 6).scale(1, 1.12, 0.92).translate(0, 0.42, 0), '#ffffff'));
  P.push(part(new THREE.SphereGeometry(0.31, lo ? 6 : 10, lo ? 4 : 7).translate(0, 0.98, 0.02), '#ffffff'));
  if (!lo) {
    P.push(part(new THREE.SphereGeometry(0.26, 6, 4).scale(1, 1.15, 0.55).translate(0, 0.38, 0.2), '#fff7ea', { keep: 1 }));
    P.push(part(new THREE.SphereGeometry(0.14, 6, 4).scale(1.2, 0.85, 0.8).translate(0, 0.9, 0.26), '#fff7ea', { keep: 1 }));
    for (const sx of [-1, 1]) {
      P.push(part(new THREE.SphereGeometry(0.062, 5, 3).translate(sx * 0.12, 1.03, 0.27), '#231c18', { keep: 1 }));
      P.push(part(new THREE.SphereGeometry(0.02, 3, 2).translate(sx * 0.12 + 0.02, 1.06, 0.32), '#ffffff', { keep: 1 }));
    }
  } else {
    for (const sx of [-1, 1]) P.push(part(new THREE.CircleGeometry(0.06, 4).translate(sx * 0.12, 1.03, 0.31), '#231c18', { keep: 1 }));
  }
  for (const sx of [-1, 1]) {
    P.push(part(new THREE.ConeGeometry(0.1, 0.24, lo ? 3 : 6).rotateZ(-sx * 0.35).translate(sx * 0.19, 1.27, 0), '#ffffff', { type: 1 }));
    P.push(part(new THREE.SphereGeometry(0.095, lo ? 4 : 6, lo ? 3 : 4).translate(sx * 0.22, 1.22, 0), '#ffffff', { type: 2 }));
    P.push(part(new THREE.CapsuleGeometry(0.065, 0.34, 1, lo ? 4 : 6).rotateZ(-sx * 0.15).translate(sx * 0.12, 1.45, 0), '#ffffff', { type: 3 }));
  }
  P.push(part(new THREE.ConeGeometry(0.08, 0.2, lo ? 4 : 7).rotateX(Math.PI / 2).translate(0, 0.94, 0.36), '#ffa62b', { keep: 1, type: 4 }));
  for (const sx of [-1, 1]) {
    const arm = lo ? new THREE.ConeGeometry(0.08, 0.4, 3) : new THREE.CapsuleGeometry(0.07, 0.3, 1, 5);
    arm.rotateZ(-sx * 0.55).translate(sx * 0.42, 0.8, 0.05);
    P.push(part(arm, '#ffffff', { arm: 1 }));
  }
  return mergeGeometries(P); // 각 도형의 부드러운 법선을 그대로 쓴다
}

/** Blender 관중용 재질: 인스턴스마다 다르게 들썩이고, 내 썰매가 가까우면 팔을 번쩍 든다 */
function batchedCrowdMaterial(uniforms) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uPlayer = uniforms.uPlayer;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aArm;\nuniform float uTime;\nuniform vec3 uPlayer;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_BATCHING
          float bid = getIndirectIndex( gl_DrawID );
          vec3 ip = batchingMatrix[3].xyz;
        #else
          float bid = 0.0; vec3 ip = vec3(0.0);
        #endif
        float ph = fract(sin(bid * 12.9898 + 1.7) * 43758.5453);
        float nearP = 1.0 - smoothstep(12.0, 55.0, distance(ip, uPlayer));
        float hop = abs(sin(uTime * (3.5 + ph * 3.0) + ph * 6.2831));
        float raise = aArm * (0.3 + 1.0 * nearP + 0.3 * sin(uTime * 7.0 + ph * 6.2831));
        vec3 pv = vec3(sign(transformed.x) * 0.27, 0.74, 0.03);
        vec3 rv = transformed - pv;
        float ca = cos(-raise), sa = sin(-raise);
        rv = vec3(rv.x, rv.y * ca - rv.z * sa, rv.y * sa + rv.z * ca);
        transformed = pv + rv;
        transformed.y += hop * (0.04 + 0.3 * nearP);`);
  };
  m.customProgramCacheKey = () => 'crowd-batched-v1';
  return m;
}

function crowdMaterial(uniforms) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uPlayer = uniforms.uPlayer;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aKeep;\nattribute float aArm;\nattribute float aType;\nattribute float iType;\nuniform float uTime;\nuniform vec3 uPlayer;')
      .replace('#include <color_vertex>', `#include <color_vertex>
        #ifdef USE_INSTANCING_COLOR
          vColor.xyz = color.xyz * mix(instanceColor.xyz, vec3(1.0), aKeep);
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float ph = fract(sin(dot(ip.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float nearP = 1.0 - smoothstep(12.0, 55.0, distance(ip, uPlayer));
        float hop = abs(sin(uTime * (3.5 + ph * 3.0) + ph * 6.2831));
        transformed.y += hop * (0.04 + 0.32 * nearP);
        transformed.y += aArm * (0.05 + 0.2 * nearP) * sin(uTime * 9.0 + ph * 6.2831);
        transformed.x += aArm * sign(transformed.x) * 0.08 * nearP * sin(uTime * 9.0 + ph * 6.2831);
        if (aType > 0.5 && abs(aType - iType) > 0.5) transformed = vec3(0.0, 1.0, 0.0);`);
  };
  m.customProgramCacheKey = () => 'crowd-v2';
  return m;
}

/** 멀리 보이는 관중석에 씌우는 그림: 동물 관중이 줄지어 앉은 모습 */
function crowdTexture(animals) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const R = rng(55);
  const rows = 8, rh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    g.fillStyle = r % 2 ? '#ddd6c6' : '#f1ede4';
    g.fillRect(0, r * rh, 512, rh);
    for (let x = 4; x < 512; x += 14) {
      if (R() > 0.88) continue;
      const a = animals[Math.floor(R() * animals.length)];
      const cx = x + R() * 4, cy = r * rh + rh * 0.5;
      g.fillStyle = a.color;
      g.beginPath(); g.ellipse(cx, cy + 9, 7, 9, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(cx, cy - 4, 6.5, 0, Math.PI * 2); g.fill();
      if (R() < 0.5) { g.fillRect(cx - 9, cy - 10, 3, 9); g.fillRect(cx + 6, cy - 10, 3, 9); }
      g.fillStyle = '#2a211c';
      g.fillRect(cx - 3, cy - 5, 1.6, 1.6); g.fillRect(cx + 1.6, cy - 5, 1.6, 1.6);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** 광고판 그림 묶음: 가로로 N칸, 칸마다 가짜(오리지널) 상표 문구 */
function adTexture(list) {
  const W = 512, H = 144;
  const c = document.createElement('canvas');
  c.width = W * list.length; c.height = H;
  const g = c.getContext('2d');
  list.forEach((a, i) => {
    const x = i * W;
    g.fillStyle = a.bg; g.fillRect(x, 0, W, H);
    // 밝은 띠와 둥근 무늬로 꾸미기
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(x, 0, W, 18); g.fillRect(x, H - 14, W, 14);
    for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(x + 40 + k * 140, H / 2, 46, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = a.fg;
    g.font = 'bold 64px system-ui, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(a.text, x + W / 2, H / 2 + 4, W - 40);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + W - 3, 0, 3, H);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function bannerTexture(text, bg) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  for (let x = -40; x < 560; x += 48) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 24, 0); g.lineTo(x - 40, 128); g.lineTo(x - 64, 128); g.fill(); }
  g.fillStyle = '#ffffff';
  g.font = 'bold 66px system-ui, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,0.18)';
  g.strokeText(text, 256, 68); g.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* ---------- 스타디움 ---------- */

export function buildStadium(course, animals, quality) {
  const def = course.def;
  const group = new THREE.Group();
  group.name = 'stadium';
  const R = rng(777);
  const uniforms = { uTime: { value: 0 }, uPlayer: { value: new THREE.Vector3() } };
  const baseGeo = { hi: spectatorGeometry(false), lo: spectatorGeometry(true) };
  const crowdMat = crowdMaterial(uniforms);
  const stripMat = new THREE.MeshLambertMaterial({ map: crowdTexture(animals), side: THREE.DoubleSide });
  const boards = { pos: [], uv: [], idx: [] }; // 관중석 앞 벽의 광고판
  const adList = def.adBoards || [];
  const boxes = [], balloons = [], banners = [], flags = [], lights = [], crowdChunks = [], waitingSpots = [];
  const seatColors = ['#f1ede4', '#ddd6c6'];
  const bannerColors = ['#3aa47a', '#ff8a5b', '#5b9bff', '#f06595', '#f2a516', '#7c6ce0'];
  const texts = def.crowdBanners || ['힘내라!'];
  const textures = texts.map((t, i) => bannerTexture(t, bannerColors[i % bannerColors.length]));
  const pool = animals.map((a) => ({ id: a.id, color: a.color, type: EAR_TYPE[a.id] || 2, team: a.team?.color || a.color }));
  const crowdGeos = getCrowdGeometries();
  const useModels = crowdGeos.size > 0; // Blender 관중 모델이 있으면 그것을 쓴다
  const W0 = course.wallOuter + 1.0; // 관중석 앞면 (레인 가장자리에서)

  const at = (s, side, off) => {
    const f = course.frameAt(s);
    const d = side * (f.width / 2 + off);
    return { f, x: f.x + f.rx * d, z: f.z + f.rz * d, y: f.y, yaw: Math.atan2(f.tx, f.tz), face: Math.atan2(-side * f.rx, -side * f.rz) };
  };

  for (const st of def.stands || []) {
    const sides = st.side === 'both' ? [-1, 1] : [st.side === 'right' ? 1 : -1];
    const rows = st.rows;
    const roofY = (base) => base + FRONT_RISE + rows * ROW_RISE + 2.8;
    for (const side of sides) {
      const s0 = Math.max(0, st.s), s1 = Math.min(course.length, st.s + st.length);
      if (s1 <= s0) continue;
      for (let c0 = s0; c0 < s1; c0 += 40) {
        const c1 = Math.min(s1, c0 + 40);
        const people = [];
        const strip = { pos: [], uv: [], idx: [] };
        for (let s = c0; s < c1; s += 4) {
          const len = Math.min(4, c1 - s);
          const mid = s + len / 2;
          const base = at(mid, side, W0).y;
          // 계단 좌석
          for (let r = 0; r < rows; r++) {
            const p = at(mid, side, W0 + r * ROW_DEPTH + ROW_DEPTH / 2);
            const top = base + FRONT_RISE + r * ROW_RISE;
            boxes.push({ x: p.x, y: top - 3, z: p.z, sx: ROW_DEPTH + 0.02, sy: 6, sz: len + 0.05, rot: p.yaw, color: seatColors[r % 2] });
          }
          // 앞 벽(트랙 쪽), 뒤 벽
          const fw = at(mid, side, W0 - 0.15);
          boxes.push({ x: fw.x, y: base + 1.6, z: fw.z, sx: 0.3, sy: 3.2, sz: len + 0.05, rot: fw.yaw, color: '#3b4a5a' });
          if (adList.length) {
            // 광고판: 8m마다 하나씩, 앞 벽의 트랙 쪽 면에 붙인다
            const N = adList.length;
            const y0 = base + 2.3, y1 = base + 3.15; // 레일 쿠션 위로 보이는 높이
            // 8m 광고판 경계에서 잘라야 한 조각에 두 광고가 섞이지 않는다
            for (let a = s; a < s + len - 1e-3;) {
              const b = Math.min(s + len, (Math.floor(a / 8 + 1e-6) + 1) * 8);
              const ai = Math.floor(a / 8 + 1e-6) % N;
              const ua = (ai + (a / 8 - Math.floor(a / 8 + 1e-6))) / N, ub = (ai + (b / 8 - Math.floor(a / 8 + 1e-6))) / N;
              const a0 = at(a, side, W0 - 0.32), a1 = at(b, side, W0 - 0.32);
              const v = boards.pos.length / 3;
              boards.pos.push(a0.x, y0, a0.z, a1.x, y0, a1.z, a0.x, y1, a0.z, a1.x, y1, a1.z);
              // 양쪽 관중석 모두 트랙에서 바로 읽히도록 u 방향을 맞춘다 (y0 아래 = v 0, flipY 캔버스)
              if (side === -1) boards.uv.push(ua, 0, ub, 0, ua, 1, ub, 1);
              else boards.uv.push(1 / N * (2 * ai + 1) - ua, 0, 1 / N * (2 * ai + 1) - ub, 0, 1 / N * (2 * ai + 1) - ua, 1, 1 / N * (2 * ai + 1) - ub, 1);
              boards.idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
              a = b;
            }
          }
          const backOff = W0 + rows * ROW_DEPTH + 0.2;
          const bw = at(mid, side, backOff);
          const topY = st.roof ? roofY(base) : base + FRONT_RISE + rows * ROW_RISE + 1.4;
          boxes.push({ x: bw.x, y: (base + topY) / 2 - 1, z: bw.z, sx: 0.4, sy: topY - base + 2, sz: len + 0.05, rot: bw.yaw, color: '#c9c1b0' });
          const k4 = Math.round((s - s0) / 4);
          if (st.roof) {
            const rf = at(mid, side, W0 + (rows * ROW_DEPTH) / 2 - 0.4);
            boxes.push({ x: rf.x, y: roofY(base), z: rf.z, sx: rows * ROW_DEPTH + 1.8, sy: 0.3, sz: len + 0.05, rot: rf.yaw, color: k4 % 2 ? '#ffffff' : st.roof });
            if (k4 % 3 === 0) {
              const pp = at(s, side, W0 + 0.1);
              boxes.push({ x: pp.x, y: (base + roofY(base)) / 2 + 1, z: pp.z, sx: 0.25, sy: roofY(base) - base, sz: 0.25, rot: pp.yaw, color: '#ffffff' });
            }
            if (k4 % 4 === 0 && R() < 0.6) balloons.push({ x: rf.x, y: roofY(base) + 1.4 + R() * 0.8, z: rf.z, n: 3 });
          }
          // 팀 깃발 (뒤 벽 위)
          if (k4 % 3 === 1) {
            const fp = at(mid, side, backOff);
            flags.push({ x: fp.x, y: topY + 0.1, z: fp.z, rot: fp.face + Math.PI / 2, color: pool[Math.floor(R() * pool.length)].team });
          }
          // 관중
          for (let r = 0; r < rows; r++) {
            for (let a = 0.5; a < len; a += SEAT_GAP) {
              if (R() > 0.88 * quality.crowdDensity) continue;
              if (r === 0 && side === 1 && Math.abs(s + a - (def.startLine + 6)) < 1.3) continue; // 우리 팀 대기 동물 자리
              const p = at(s + a, side, W0 + r * ROW_DEPTH + ROW_DEPTH / 2 + (R() - 0.5) * 0.15);
              const sp = pool[Math.floor(R() * pool.length)];
              people.push({ x: p.x, y: base + FRONT_RISE + r * ROW_RISE - 0.02, z: p.z, rot: p.face + (R() - 0.5) * 0.4, scale: 0.92 + R() * 0.22, color: sp.color, type: sp.type, id: sp.id });
            }
          }
          // 멀리서 볼 관중 그림 띠 (좌석 경사면 위)
          for (const end of [s, s + len]) {
            const pa = at(end, side, W0 + 0.3), pb = at(end, side, W0 + rows * ROW_DEPTH - 0.3);
            strip.pos.push(pa.x, base + FRONT_RISE + 0.9, pa.z, pb.x, base + FRONT_RISE + (rows - 1) * ROW_RISE + 0.9, pb.z);
            strip.uv.push(end / 7, 0, end / 7, rows / 8);
          }
          const v = strip.pos.length / 3 - 4;
          strip.idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
        }
        // 현수막 (뒤 벽 위, 트랙을 향해)
        for (let s = c0 + 10; s < c1 - 3; s += 26) {
          const base = at(s, side, W0).y;
          const p = at(s, side, W0 + rows * ROW_DEPTH - 0.1);
          const y = st.roof ? roofY(base) - 0.9 : base + FRONT_RISE + rows * ROW_RISE + 0.7;
          banners.push({ x: p.x, y, z: p.z, rot: p.face, w: 5.4, h: 1.35, i: Math.floor(R() * textures.length) });
        }
        if (def.startLine >= c0 && def.startLine < c1 && side === 1) {
          const p = at(def.startLine + 6, side, W0 + ROW_DEPTH / 2);
          waitingSpots.push({ x: p.x, y: p.y + FRONT_RISE, z: p.z, rot: p.face });
        }
        crowdChunks.push(makeCrowdChunk(people, strip));
      }
    }
    // 큰 스타디움 양끝 조명탑
    if (st.big) {
      for (const side of sides) for (const s of [Math.max(2, st.s + 4), Math.min(course.length - 2, st.s + st.length - 4)]) {
        const p = at(s, side, W0 + rows * ROW_DEPTH + 2);
        const h = roofY(0) + 7;
        boxes.push({ x: p.x, y: p.y + h / 2, z: p.z, sx: 0.6, sy: h, sz: 0.6, rot: p.yaw, color: '#9aa5b1' });
        boxes.push({ x: p.x, y: p.y + h + 0.8, z: p.z, sx: 1.2, sy: 2.2, sz: 4.4, rot: p.yaw, color: '#4d5967' });
        lights.push({ x: p.x, y: p.y + h + 0.8, z: p.z, rot: p.face });
      }
    }
  }

  function makeCrowdChunk(people, strip) {
    const chunk = { hi: null, lo: null, strip: null, center: new THREE.Vector3(), count: people.length };
    if (strip.idx.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(strip.pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(strip.uv, 2));
      g.setIndex(strip.idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      chunk.strip = new THREE.Mesh(g, stripMat);
      chunk.center.copy(g.boundingSphere.center);
      group.add(chunk.strip);
    }
    chunk.people = people;
    chunk.ids = { hi: [], lo: [] };
    chunk.tier = -1;
    if (!people.length || useModels) return chunk;
    const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (const lod of ['hi', 'lo']) {
      // 정점 데이터는 공유하고, 인스턴스별 귀 종류(iType)만 따로 둔다
      const src = baseGeo[lod];
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(src.attributes)) g.setAttribute(name, attr);
      g.setAttribute('iType', new THREE.InstancedBufferAttribute(new Float32Array(people.map((p) => p.type)), 1));
      const im = new THREE.InstancedMesh(g, crowdMat, people.length);
      people.forEach((o, i) => {
        qt.setFromAxisAngle(up, o.rot); sc.setScalar(o.scale); ps.set(o.x, o.y, o.z);
        im.setMatrixAt(i, m4.compose(ps, qt, sc));
        im.setColorAt(i, col.set(o.color));
      });
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.boundingSphere.radius += 1.5;
      im.visible = false;
      group.add(im);
      chunk[lod] = im;
    }
    return chunk;
  }

  // ---- Blender 관중 모델: 20종을 한 번에 그리는 BatchedMesh (가까이 hi, 중간 lo) ----
  const batched = {};
  if (useModels) {
    const mat = batchedCrowdMaterial(uniforms);
    const total = crowdChunks.reduce((a, c) => a + (c.people ? c.people.length : 0), 0);
    const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (const lod of ['hi', 'lo']) {
      let nv = 0, ni = 0;
      for (const g of crowdGeos.values()) { nv += g[lod].attributes.position.count; ni += g[lod].index.count; }
      const bm = new THREE.BatchedMesh(Math.max(1, total), nv, ni, mat);
      const gid = new Map();
      for (const [id, g] of crowdGeos) gid.set(id, bm.addGeometry(g[lod]));
      const anyId = gid.values().next().value;
      for (const c of crowdChunks) {
        for (const o of c.people || []) {
          const iid = bm.addInstance(gid.has(o.id) ? gid.get(o.id) : anyId);
          qt.setFromAxisAngle(up, o.rot); sc.setScalar(o.scale * 0.95); ps.set(o.x, o.y, o.z);
          bm.setMatrixAt(iid, m4.compose(ps, qt, sc));
          const v = 0.9 + R() * 0.2;
          bm.setColorAt(iid, col.setRGB(v, v, v));
          bm.setVisibleAt(iid, false);
          c.ids[lod].push(iid);
        }
      }
      bm.receiveShadow = true;
      bm.sortObjects = false;
      bm.name = 'crowd_' + lod;
      group.add(bm);
      batched[lod] = bm;
    }
  }

  // ---- 광고판 (모든 관중석 앞 벽을 한 번에) ----
  if (boards.idx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(boards.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(boards.uv, 2));
    g.setIndex(boards.idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: adTexture(adList), roughness: 0.35, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.12, emissiveMap: null }));
    m.material.emissiveMap = m.material.map;
    m.name = 'adBoards';
    m.receiveShadow = true;
    group.add(m);
  }

  // ---- 구조물 상자 (한 번에) ----
  if (boxes.length) {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), boxes.length);
    const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    boxes.forEach((b, i) => {
      qt.setFromAxisAngle(up, b.rot); sc.set(b.sx, b.sy, b.sz); ps.set(b.x, b.y, b.z);
      im.setMatrixAt(i, m4.compose(ps, qt, sc));
      im.setColorAt(i, col.set(b.color));
    });
    im.castShadow = true; im.receiveShadow = true;
    im.computeBoundingSphere();
    group.add(im);
  }

  // ---- 팀 깃발 ----
  if (flags.length) {
    const pole = new THREE.CylinderGeometry(0.06, 0.06, 3.2, 5).translate(0, 1.6, 0);
    const cloth = new THREE.PlaneGeometry(1.6, 1.0).translate(0.82, 2.65, 0);
    const pm = new THREE.InstancedMesh(pole, new THREE.MeshLambertMaterial({ color: '#f4f4f4' }), flags.length);
    const cm = new THREE.InstancedMesh(cloth, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), flags.length);
    const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
    flags.forEach((f, i) => {
      qt.setFromAxisAngle(up, f.rot); ps.set(f.x, f.y, f.z);
      m4.compose(ps, qt, one);
      pm.setMatrixAt(i, m4); cm.setMatrixAt(i, m4);
      cm.setColorAt(i, col.set(f.color));
    });
    pm.computeBoundingSphere(); cm.computeBoundingSphere();
    group.add(pm, cm);
  }

  // ---- 현수막 ----
  for (const b of banners) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.h), new THREE.MeshLambertMaterial({ map: textures[b.i], side: THREE.DoubleSide }));
    m.position.set(b.x, b.y, b.z);
    m.rotation.y = b.rot;
    group.add(m);
  }

  // ---- 조명탑 불빛 ----
  for (const l of lights) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4, 1.8), new THREE.MeshBasicMaterial({ color: '#fff8d6' }));
    m.position.set(l.x + Math.sin(l.rot) * 0.65, l.y, l.z + Math.cos(l.rot) * 0.65);
    m.rotation.y = l.rot;
    group.add(m);
  }

  // ---- 풍선 ----
  const bal = [];
  for (const b of balloons) for (let i = 0; i < b.n; i++) bal.push({ x: b.x + (R() - 0.5) * 1.4, y: b.y + (R() - 0.3) * 0.9, z: b.z + (R() - 0.5) * 1.4 });
  if (bal.length) {
    const im = new THREE.InstancedMesh(new THREE.SphereGeometry(0.42, 12, 9).scale(1, 1.18, 1), new THREE.MeshLambertMaterial({ emissive: '#331a00', emissiveIntensity: 0.15 }), bal.length);
    const str = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.015, 0.015, 1.4, 3), new THREE.MeshLambertMaterial(), bal.length);
    const m4 = new THREE.Matrix4(), col = new THREE.Color();
    const cs = ['#ff6b6b', '#ffd93d', '#4dabf7', '#69db7c', '#f783ac', '#b197fc', '#ffa94d'];
    bal.forEach((b, i) => {
      im.setMatrixAt(i, m4.makeTranslation(b.x, b.y, b.z));
      im.setColorAt(i, col.set(cs[i % cs.length]));
      str.setMatrixAt(i, m4.makeTranslation(b.x, b.y - 1.15, b.z));
    });
    im.computeBoundingSphere(); str.computeBoundingSphere();
    group.add(im, str);
  }

  // ---- 전광판 (관중석 뒤, 트랙을 향해) ----
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 512; screenCanvas.height = 256;
  const screenTex = new THREE.CanvasTexture(screenCanvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  for (const sc of def.screens || []) {
    const side = sc.side === 'right' ? 1 : -1;
    const st = (def.stands || []).find((x) => sc.s >= x.s && sc.s <= x.s + x.length && (x.side === 'both' || x.side === sc.side));
    const rows = st ? st.rows : 6;
    const p = at(sc.s, side, W0 + rows * ROW_DEPTH + 3);
    const h = FRONT_RISE + rows * ROW_RISE + (st?.roof ? 5 : 3);
    const g = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(12.6, 6.8, 0.6), new THREE.MeshLambertMaterial({ color: '#2b333d' }));
    frame.position.y = h + 3.4;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }));
    panel.position.set(0, h + 3.4, 0.31);
    g.add(frame, panel);
    for (const lx of [-4.5, 4.5]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.5, h, 0.5), new THREE.MeshLambertMaterial({ color: '#8b96a3' }));
      leg.position.set(lx, h / 2, -0.2);
      g.add(leg);
    }
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = p.face;
    group.add(g);
  }
  let lastScreen = '';
  const drawScreen = (info) => {
    const key = JSON.stringify(info);
    if (key === lastScreen) return;
    lastScreen = key;
    const g = screenCanvas.getContext('2d');
    g.fillStyle = '#0d1b2a'; g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#ff4d6d'; g.fillRect(0, 0, 512, 46);
    g.fillStyle = '#fff'; g.font = 'bold 30px system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText('● 실시간 중계', 16, 24);
    g.textAlign = 'right'; g.fillText(info.course || '', 496, 24); g.textAlign = 'left';
    g.font = 'bold 34px system-ui, sans-serif';
    g.fillStyle = info.teamColor || '#ffd93d';
    g.fillRect(16, 70, 18, 40);
    g.fillStyle = '#fff';
    g.fillText(info.team || '', 46, 92);
    g.font = 'bold 64px system-ui, sans-serif'; g.fillStyle = '#ffe066';
    g.fillText(info.time || '--:--.--', 16, 162);
    g.font = 'bold 34px system-ui, sans-serif'; g.fillStyle = '#9ad1ff';
    g.fillText(info.speed || '', 16, 224);
    g.textAlign = 'right'; g.fillStyle = '#fff'; g.fillText(info.extra || '', 496, 224); g.textAlign = 'left';
    screenTex.needsUpdate = true;
  };
  drawScreen({});

  // ---- 우리 팀 대기 동물 ----
  let waiting = null;
  if (waitingSpots.length) {
    const w = waitingSpots[0];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), new THREE.MeshLambertMaterial({ map: bannerTexture('우리 팀!', '#ff6b9d'), side: THREE.DoubleSide }));
    m.position.set(w.x + Math.sin(w.rot) * 0.9, w.y + 0.25, w.z + Math.cos(w.rot) * 0.9);
    m.rotation.y = w.rot;
    group.add(m);
  }
  const setWaiting = (animal) => {
    if (!waitingSpots.length) return;
    if (waiting) group.remove(waiting);
    const w = waitingSpots[0];
    waiting = makeAnimal(animal, 1.05, { helmet: animal.team?.color });
    waiting.position.set(w.x, w.y, w.z);
    waiting.rotation.y = w.rot;
    group.add(waiting);
  };

  let clock = 0;
  const update = (dt, camPos, playerPos) => {
    clock += dt;
    uniforms.uTime.value = clock;
    uniforms.uPlayer.value.copy(playerPos);
    for (const c of crowdChunks) {
      const d = camPos.distanceTo(c.center);
      const hi = d < quality.crowdNear, lo = !hi && d < quality.crowdMid;
      if (c.hi) c.hi.visible = hi;
      if (c.lo) c.lo.visible = lo;
      const tier = hi ? 0 : lo ? 1 : 2;
      if (useModels && tier !== c.tier) {
        c.tier = tier;
        for (const id of c.ids.hi) batched.hi.setVisibleAt(id, tier === 0);
        for (const id of c.ids.lo) batched.lo.setVisibleAt(id, tier === 1);
      }
      if (c.strip) c.strip.visible = !hi && !lo && d < quality.viewDistance;
    }
    if (waiting) waiting.position.y = waitingSpots[0].y + Math.abs(Math.sin(clock * 6)) * 0.25;
  };

  const spectators = crowdChunks.reduce((a, c) => a + c.count, 0);
  return { group, update, setWaiting, drawScreen, spectators };
}
