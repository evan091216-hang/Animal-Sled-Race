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

  const hemi = new THREE.HemisphereLight('#dff2ff', '#5b7a3a', 1.35);
  group.add(hemi);
  const sun = new THREE.DirectionalLight('#fff4dc', 2.1);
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

  // 먼 산: 코스를 둘러싼 둥근 산봉우리 (안개에 묻혀 보인다)
  const b = course.bounds;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const rad = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 260;
  const R = rng(99);
  const mGeo = new THREE.ConeGeometry(1, 1, 9, 3);
  const mMat = new THREE.MeshLambertMaterial({ color: '#7d9fa8', flatShading: false });
  const peaks = new THREE.InstancedMesh(mGeo, mMat, 46);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + R() * 0.1;
    const r = rad + R() * 120;
    const h = 90 + R() * 140, w = 110 + R() * 90;
    m4.makeScale(w, h, w).setPosition(cx + Math.cos(a) * r, b.minY - 30 + h / 2, cz + Math.sin(a) * r);
    peaks.setMatrixAt(i, m4);
  }
  peaks.frustumCulled = false;
  group.add(peaks);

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
    },
  };
}
