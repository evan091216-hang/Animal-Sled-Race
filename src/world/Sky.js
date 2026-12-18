import * as THREE from 'three';
import { rng } from './noise.js';

/** 하늘(그라데이션 돔), 빛, 안개, 먼 산, 구름 */
export function buildSky(scene, course, palette, quality) {
  const group = new THREE.Group();
  group.name = 'sky';
  const sky = new THREE.Color(palette.sky), horizon = new THREE.Color(palette.horizon);

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(quality.viewDistance * 0.95, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: sky }, bottom: { value: horizon } },
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying vec3 vP;
        void main(){ float h = clamp(vP.y*1.6+0.08,0.0,1.0); gl_FragColor = vec4(mix(bottom, top, pow(h,0.7)),1.0); }`,
    }),
  );
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  group.add(dome);

  scene.fog = new THREE.Fog(horizon, quality.viewDistance * 0.35, quality.viewDistance * 0.9);
  scene.background = horizon;

  const hemi = new THREE.HemisphereLight('#dff2ff', '#6b7f5a', 1.15);
  group.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1d6', 2.4);
  sun.position.set(60, 120, 40);
  if (quality.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    const cam = sun.shadow.camera;
    cam.left = -50; cam.right = 50; cam.top = 50; cam.bottom = -50; cam.near = 1; cam.far = 320;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 3; // 그림자 가장자리를 부드럽게
  }
  group.add(sun);
  group.add(sun.target);

  // 먼 산맥: 코스를 빙 둘러싼 하나로 이어진 능선. 높이는 능선 노이즈, 색은 숲 → 바위 → 눈 순서
  const b = course.bounds;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const rad = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 240;
  const R = rng(99);
  let mountains = null;
  {
    const NA = 320, NR = 14;
    const vd = quality.viewDistance, hs = vd / 620; // 시야 거리에 맞춘 배경 크기
    const haze = new THREE.Color(palette.horizon).lerp(new THREE.Color(palette.sky), 0.5);
    const pos = new Float32Array((NA + 1) * NR * 3), col = new Float32Array((NA + 1) * NR * 3);
    const cForest = new THREE.Color('#3f6b4a'), cRock = new THREE.Color('#7b8c99'), cSnow = new THREE.Color('#f4f8fb'), c = new THREE.Color();
    const ridge = (a) => {
      // 여러 겹의 사인파를 접어서 뾰족한 능선
      let h = 0, amp = 1, f = 3;
      for (let o = 0; o < 5; o++) {
        const v = 1 - Math.abs(Math.sin(a * f + o * 1.7 + Math.sin(a * f * 0.37 + o) * 1.3));
        h += v * v * amp; amp *= 0.5; f *= 2.1;
      }
      return h;
    };
    for (let i = 0; i <= NA; i++) {
      const a = (i / NA) * Math.PI * 2;
      const peak = 70 + ridge(a) * 150;
      for (let j = 0; j < NR; j++) {
        const t = j / (NR - 1);              // 0 = 앞쪽 기슭, 1 = 뒤쪽
        const prof = Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5); // 앞에서 솟아올라 능선
        const r = vd * (0.68 + t * 0.24);
        const jitter = (Math.sin(a * 41 + j * 3.1) + Math.sin(a * 97 + j * 1.3)) * 4;
        const h = Math.max(0, peak * prof * (1 - Math.max(0, t - 0.75) * 1.6) + jitter * prof);
        const k = (i * NR + j) * 3;
        pos[k] = Math.cos(a) * r; pos[k + 1] = h * hs; pos[k + 2] = Math.sin(a) * r;
        const snowLine = 128 + Math.sin(a * 7) * 18 - (Math.sin(a * 53 + j) * 0.5 + 0.5) * 12;
        if (h < 30) c.copy(cForest).lerp(cRock, h / 30 * 0.4);
        else if (h < snowLine) c.copy(cRock).lerp(cForest, Math.max(0, (50 - h) / 50) * 0.5);
        else c.copy(cRock).lerp(cSnow, Math.min(1, (h - snowLine) / 18));
        c.lerp(haze, 0.28 + t * 0.2); // 멀수록 하늘색에 묻힌다 (공기 원근)
        col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
      }
    }
    const idx = [];
    for (let i = 0; i < NA; i++) for (let j = 0; j < NR - 1; j++) {
      const a0 = i * NR + j, a1 = a0 + NR;
      idx.push(a0, a1, a0 + 1, a1, a1 + 1, a0 + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const range = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, fog: false }));
    range.position.y = b.minY - 30;
    mountains = range;
    range.frustumCulled = false;
    range.name = 'mountains';
    group.add(range);
  }
  const m4 = new THREE.Matrix4();

  // 구름: 납작한 공 여러 개
  const cGeo = new THREE.SphereGeometry(1, 12, 8);
  const cMat = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#bcd6e6', emissiveIntensity: 0.35, fog: false });
  const clouds = new THREE.InstancedMesh(cGeo, cMat, 60);
  for (let i = 0; i < 60; i++) {
    const g = Math.floor(i / 4);
    const a = g * 0.42 + R() * 0.2, r = rad * 0.7 + R() * 80;
    m4.makeScale(18 + R() * 14, 7 + R() * 4, 12 + R() * 8)
      .setPosition(cx + Math.cos(a) * r + R() * 30, b.maxY + 110 + R() * 30, cz + Math.sin(a) * r + R() * 20);
    clouds.setMatrixAt(i, m4);
  }
  clouds.frustumCulled = false;
  group.add(clouds);

  scene.add(group);
  return {
    sun, dome,
    /** 그림자 영역과 하늘 돔을 썰매(카메라) 주변으로 옮긴다 */
    follow(target, camPos) {
      sun.position.set(target.x + 50, target.y + 110, target.z + 35);
      sun.target.position.copy(target);
      dome.position.copy(camPos);
      // 먼 산맥은 배경이라 카메라를 따라 수평으로만 움직인다
      if (mountains) { mountains.position.x = camPos.x; mountains.position.z = camPos.z; }
    },
  };
}
