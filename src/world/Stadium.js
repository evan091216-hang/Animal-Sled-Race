import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './noise.js';
import { makePlaceholderAnimal } from '../characters/PlaceholderAnimal.js';

// 경기장 분위기: 관중석(지붕 있는 계단식), 서서 보는 응원 구역(울타리), 현수막, 풍선, 동물 관중.
// 관중은 귀 모양별 InstancedMesh로 그리고, 색은 인스턴스마다 동물 종 색을 쓴다.
// 정점 셰이더에서 들썩이고 팔을 흔든다. 플레이어 썰매가 가까우면 더 신나게 응원한다.
// 관중석 위치는 data/courses.json 의 stands 에 있다.

const EAR_GROUP = {
  fox: 'pointy', wolf: 'pointy', cat: 'pointy', raccoon: 'pointy', deer: 'pointy', zebra: 'pointy', squirrel: 'pointy',
  bear: 'round', panda: 'round', polar_bear: 'round', tiger: 'round', lion: 'round', otter: 'round', camel: 'round',
  pig: 'round', puppy: 'round', frog: 'round', rabbit: 'long', penguin: 'beak', duck: 'beak',
};

/* ---------- 관중 도형 ---------- */

/** 정점마다 색, '종 색을 받지 않음(aKeep)', '팔(aArm)' 값을 붙인다 */
function part(geo, color, keep = 0, arm = 0) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  const n = geo.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3), k = new Float32Array(n), a = new Float32Array(n);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; k[i] = keep; a[i] = arm; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aKeep', new THREE.BufferAttribute(k, 1));
  geo.setAttribute('aArm', new THREE.BufferAttribute(a, 1));
  return geo;
}

function spectatorGeometry(type, lo) {
  // hi: 약 550 삼각형 (가까이), lo: 약 90 삼각형 (멀리)
  const P = [];
  const body = lo ? [6, 4] : [10, 7], head = lo ? [6, 4] : [10, 8];
  P.push(part(new THREE.SphereGeometry(0.36, ...body).scale(1, 1.12, 0.92).translate(0, 0.42, 0), '#ffffff'));
  P.push(part(new THREE.SphereGeometry(0.31, ...head).translate(0, 0.98, 0.02), '#ffffff'));
  if (!lo) {
    P.push(part(new THREE.SphereGeometry(0.26, 7, 5).scale(1, 1.15, 0.55).translate(0, 0.38, 0.2), '#fff7ea', 1));
    P.push(part(new THREE.SphereGeometry(0.14, 6, 4).scale(1.2, 0.85, 0.8).translate(0, 0.9, 0.26), '#fff7ea', 1));
    for (const sx of [-1, 1]) {
      P.push(part(new THREE.SphereGeometry(0.062, 5, 3).translate(sx * 0.12, 1.03, 0.27), '#231c18', 1));
      P.push(part(new THREE.SphereGeometry(0.02, 3, 2).translate(sx * 0.12 + 0.02, 1.06, 0.32), '#ffffff', 1));
    }
  } else {
    // 멀리서도 얼굴 방향이 보이게 눈 두 개만 (납작한 판)
    for (const sx of [-1, 1]) P.push(part(new THREE.CircleGeometry(0.06, 4).translate(sx * 0.12, 1.03, 0.31), '#231c18', 1));
  }
  for (const sx of [-1, 1]) {
    if (type === 'pointy') P.push(part(new THREE.ConeGeometry(0.1, 0.24, lo ? 3 : 6).rotateZ(-sx * 0.35).translate(sx * 0.19, 1.27, 0), '#ffffff'));
    if (type === 'round') P.push(part(new THREE.SphereGeometry(0.095, lo ? 4 : 6, lo ? 3 : 4).translate(sx * 0.22, 1.22, 0), '#ffffff'));
    if (type === 'long') P.push(part(new THREE.CapsuleGeometry(0.065, 0.34, lo ? 1 : 2, lo ? 4 : 6).rotateZ(-sx * 0.15).translate(sx * 0.12, 1.45, 0), '#ffffff'));
  }
  if (type === 'beak') P.push(part(new THREE.ConeGeometry(0.08, 0.2, lo ? 4 : 7).rotateX(Math.PI / 2).translate(0, 0.94, 0.36), '#ffa62b', 1));
  for (const sx of [-1, 1]) {
    const arm = lo ? new THREE.ConeGeometry(0.08, 0.4, 3) : new THREE.CapsuleGeometry(0.07, 0.3, 2, 5);
    arm.rotateZ(-sx * 0.55).translate(sx * 0.42, 0.8, 0.05);
    P.push(part(arm, '#ffffff', 0, 1));
  }
  // 정점 법선은 각 도형의 부드러운 법선을 그대로 쓴다 (다시 계산하면 각져 보인다)
  return mergeGeometries(P);
}

function crowdMaterial(uniforms) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uPlayer = uniforms.uPlayer;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aKeep;\nattribute float aArm;\nuniform float uTime;\nuniform vec3 uPlayer;')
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
        transformed.x += aArm * sign(transformed.x) * 0.08 * nearP * sin(uTime * 9.0 + ph * 6.2831);`);
  };
  m.customProgramCacheKey = () => 'crowd-v1';
  return m;
}

/* ---------- 구조물 ---------- */

function bannerTexture(text, bg) {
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

export function buildStadium(course, animals, quality) {
  const def = course.def;
  const group = new THREE.Group();
  group.name = 'stadium';
  const R = rng(777);
  const uniforms = { uTime: { value: 0 }, uPlayer: { value: new THREE.Vector3() } };
  const types = ['pointy', 'round', 'long', 'beak'];
  const geo = { hi: {}, lo: {} };
  for (const t of types) { geo.hi[t] = spectatorGeometry(t, false); geo.lo[t] = spectatorGeometry(t, true); }
  const crowdMat = crowdMaterial(uniforms);
  const lam = new THREE.MeshLambertMaterial({ vertexColors: false });
  const boxMat = new THREE.MeshLambertMaterial();
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const boxes = []; // {x,y,z, sx,sy,sz, rot, color}
  const balloons = [];
  const banners = [];
  const crowdChunks = [];
  const q = {};
  const seatColors = ['#f4f1ea', '#e9e3d6'];
  const bannerColors = ['#3aa47a', '#ff8a5b', '#5b9bff', '#f06595', '#f2a516', '#7c6ce0'];
  const texts = def.crowdBanners || ['힘내라!'];
  const textures = texts.map((t, i) => bannerTexture(t, bannerColors[i % bannerColors.length]));
  const animalPool = animals.map((a) => ({ color: a.color, type: EAR_GROUP[a.id] || 'round' }));
  const waitingSpots = [];

  const frameSide = (s, side, dOff) => {
    const f = course.frameAt(s);
    const d = side * (f.width / 2 + dOff);
    const x = f.x + f.rx * d, z = f.z + f.rz * d;
    q.d = d; q.width = f.width; q.cy = f.y; q.s = s;
    return { f, x, z, y: course.terrainHeight(x, z, q), yaw: Math.atan2(f.tx, f.tz), face: Math.atan2(-side * f.rx, -side * f.rz) };
  };

  for (const st of def.stands || []) {
    const sides = st.side === 'both' ? [-1, 1] : [st.side === 'right' ? 1 : -1];
    for (const side of sides) {
      const s0 = Math.max(1, st.s), s1 = Math.min(course.length - 1, st.s + st.length);
      if (s1 <= s0) continue;
      // 20m 구간마다 관중 청크 (거리별 단순화 단위)
      for (let c0 = s0; c0 < s1; c0 += 20) {
        const c1 = Math.min(s1, c0 + 20);
        const people = [];
        if (st.type === 'grandstand') {
          const rowDepth = 1.4, rowRise = 0.62, seatGap = 1.15;
          const front = 4.2;
          for (let s = c0; s < c1; s += 4) {
            const base = frameSide(s + 2, side, front).y;
            for (let r = 0; r < st.rows; r++) {
              const p = frameSide(s + 2, side, front + r * rowDepth + rowDepth / 2);
              const top = base + 0.35 + r * rowRise;
              boxes.push({ x: p.x, y: top - 2, z: p.z, sx: rowDepth + 0.02, sy: 4, sz: 4.05, rot: p.yaw, color: seatColors[r % 2] });
            }
            // 앞 벽(광고판 자리), 뒤 벽, 지붕
            const fw = frameSide(s + 2, side, front - 0.25);
            boxes.push({ x: fw.x, y: base + 0.2, z: fw.z, sx: 0.3, sy: 1.6, sz: 4.05, rot: fw.yaw, color: '#ffffff' });
            const backD = front + st.rows * rowDepth + 0.2;
            const bw = frameSide(s + 2, side, backD);
            const roofY = base + 0.35 + st.rows * rowRise + 2.6;
            boxes.push({ x: bw.x, y: (base + roofY) / 2 - 1, z: bw.z, sx: 0.35, sy: roofY - base + 2, sz: 4.05, rot: bw.yaw, color: '#d9d2c3' });
            const rf = frameSide(s + 2, side, front + (st.rows * rowDepth) / 2 - 0.3);
            const stripe = Math.floor((s - s0) / 4) % 2 === 0;
            boxes.push({ x: rf.x, y: roofY, z: rf.z, sx: st.rows * rowDepth + 1.6, sy: 0.25, sz: 4.05, rot: rf.yaw, color: stripe ? (st.roof || '#ff8a5b') : '#ffffff' });
            // 지붕 앞 기둥 (8m마다)
            if (Math.floor((s - s0) / 4) % 2 === 0) {
              const pp = frameSide(s, side, front - 0.1);
              boxes.push({ x: pp.x, y: (pp.y + roofY) / 2, z: pp.z, sx: 0.22, sy: roofY - pp.y, sz: 0.22, rot: pp.yaw, color: '#ffffff' });
              if (R() < 0.7) balloons.push({ x: pp.x, y: roofY + 1.2 + R() * 0.8, z: pp.z, n: 3 });
            }
            // 좌석의 관중
            for (let r = 0; r < st.rows; r++) {
              for (let a = 0.6; a < 4; a += seatGap) {
                if (R() > 0.86 * quality.crowdDensity) continue;
                // 우리 팀 대기 동물 자리는 비워 둔다
                if (r === 0 && side === 1 && Math.abs(s + a - (def.startLine + 6)) < 1.3) continue;
                const p = frameSide(s + a, side, front + r * rowDepth + rowDepth / 2);
                people.push({ x: p.x, y: base + 0.35 + r * rowRise - 0.02, z: p.z, rot: p.face + (R() - 0.5) * 0.4, scale: 0.92 + R() * 0.22 });
              }
            }
          }
          for (let s = c0 + 6; s < c1; s += 14) {
            const p = frameSide(s, side, front - 0.45);
            banners.push({ x: p.x, y: p.y + 0.45, z: p.z, rot: p.face, w: 5.2, h: 1.3, i: Math.floor(R() * textures.length) });
          }
          if (def.startLine >= c0 && def.startLine < c1 && side === 1) {
            const p = frameSide(def.startLine + 6, side, front + rowDepth / 2);
            waitingSpots.push({ x: p.x, y: frameSide(def.startLine + 6, side, front).y + 0.35, z: p.z, rot: p.face });
          }
        } else {
          // 서서 보는 응원 구역: 낮은 울타리 + 3줄 관중
          for (let s = c0; s < c1; s += 3) {
            const p = frameSide(s + 1.5, side, 2.4);
            boxes.push({ x: p.x, y: p.y + 0.45, z: p.z, sx: 0.12, sy: 0.12, sz: 3.05, rot: p.yaw, color: '#f4f1ea' });
            boxes.push({ x: p.x, y: p.y + 0.85, z: p.z, sx: 0.14, sy: 0.14, sz: 3.05, rot: p.yaw, color: '#ff8a5b' });
            const pp = frameSide(s, side, 2.4);
            boxes.push({ x: pp.x, y: pp.y + 0.5, z: pp.z, sx: 0.16, sy: 1.0, sz: 0.16, rot: pp.yaw, color: '#ffffff' });
            for (let r = 0; r < st.rows; r++) {
              for (let a = 0.4; a < 3; a += 0.95) {
                if (R() > 0.8 * quality.crowdDensity) continue;
                const q2 = frameSide(s + a + (r % 2) * 0.45, side, 3.4 + r * 1.05 + R() * 0.3);
                people.push({ x: q2.x, y: q2.y + r * 0.12, z: q2.z, rot: q2.face + (R() - 0.5) * 0.5, scale: 1.0 + R() * 0.25 });
              }
            }
            if (R() < 0.25) balloons.push({ x: p.x, y: p.y + 2.6 + R(), z: p.z, n: 2 });
          }
          for (let s = c0 + 8; s < c1; s += 22) {
            const p = frameSide(s, side, 2.3);
            banners.push({ x: p.x, y: p.y + 1.55, z: p.z, rot: p.face, w: 4.2, h: 1.05, i: Math.floor(R() * textures.length) });
            // 현수막 기둥
            for (const o of [-2.1, 2.1]) {
              const pp = frameSide(s + o, side, 2.3);
              boxes.push({ x: pp.x, y: pp.y + 1.1, z: pp.z, sx: 0.1, sy: 2.2, sz: 0.1, rot: pp.yaw, color: '#8a5c36' });
            }
          }
        }
        if (!people.length) continue;
        crowdChunks.push(makeCrowdChunk(people));
      }
    }
  }

  function makeCrowdChunk(people) {
    const byType = {};
    for (const p of people) {
      const a = animalPool[Math.floor(R() * animalPool.length)];
      (byType[a.type] ||= []).push({ ...p, color: a.color });
    }
    const chunk = { hi: [], lo: [], center: new THREE.Vector3(), count: people.length };
    for (const p of people) chunk.center.add(new THREE.Vector3(p.x, p.y, p.z));
    chunk.center.divideScalar(people.length);
    const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (const [type, list] of Object.entries(byType)) {
      for (const lod of ['hi', 'lo']) {
        const im = new THREE.InstancedMesh(geo[lod][type], crowdMat, list.length);
        list.forEach((o, i) => {
          qt.setFromAxisAngle(up, o.rot); sc.setScalar(o.scale); ps.set(o.x, o.y, o.z);
          im.setMatrixAt(i, m4.compose(ps, qt, sc));
          im.setColorAt(i, col.set(o.color));
        });
        im.receiveShadow = true;
        im.computeBoundingSphere();
        // 들썩이는 높이만큼 경계를 키워 화면 끝에서 잘리지 않게
        im.boundingSphere.radius += 1;
        group.add(im);
        chunk[lod].push(im);
      }
    }
    return chunk;
  }

  // ---- 구조물 상자 (한 번에) ----
  if (boxes.length) {
    const im = new THREE.InstancedMesh(unitBox, boxMat, boxes.length);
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

  // ---- 현수막 ----
  for (const b of banners) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.h), new THREE.MeshLambertMaterial({ map: textures[b.i], side: THREE.DoubleSide }));
    m.position.set(b.x, b.y, b.z);
    m.rotation.y = b.rot;
    group.add(m);
  }

  // ---- 풍선 (끈 + 공) ----
  const bal = [];
  for (const b of balloons) for (let i = 0; i < b.n; i++) bal.push({ x: b.x + (R() - 0.5) * 1.2, y: b.y + (R() - 0.3) * 0.9, z: b.z + (R() - 0.5) * 1.2 });
  if (bal.length) {
    const g = new THREE.SphereGeometry(0.42, 14, 10).scale(1, 1.18, 1);
    const im = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ emissive: '#331a00', emissiveIntensity: 0.15 }), bal.length);
    const str = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.015, 0.015, 1.4, 3), lam, bal.length);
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

  // ---- 우리 팀 대기 동물 (응원석 맨 앞줄) ----
  let waiting = null;
  const sign = waitingSpots.length ? (() => {
    const w = waitingSpots[0];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), new THREE.MeshLambertMaterial({ map: bannerTexture('우리 팀!', '#ff6b9d'), side: THREE.DoubleSide }));
    const fx = Math.sin(w.rot), fz = Math.cos(w.rot);
    m.position.set(w.x + fx * 1.5, w.y + 0.1, w.z + fz * 1.5);
    m.rotation.y = w.rot;
    group.add(m);
    return m;
  })() : null;
  const setWaiting = (animal) => {
    if (!waitingSpots.length) return;
    if (waiting) group.remove(waiting);
    const w = waitingSpots[0];
    waiting = makePlaceholderAnimal(animal, 1.05);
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
      const vis = d < Math.min(quality.viewDistance, 360);
      const near = d < quality.crowdNear;
      for (const m of c.hi) m.visible = vis && near;
      for (const m of c.lo) m.visible = vis && !near;
    }
    if (waiting) waiting.position.y = waitingSpots[0].y + Math.abs(Math.sin(clock * 6)) * 0.25;
  };

  const spectators = crowdChunks.reduce((a, c) => a + c.count, 0);
  return { group, update, setWaiting, spectators, sign };
}
