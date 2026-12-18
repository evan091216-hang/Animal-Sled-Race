import * as THREE from 'three';
import { makePlaceholderAnimal } from '../characters/PlaceholderAnimal.js';

/**
 * 통나무 썰매 (숲 코스용). 앞이 +z.
 * 동물은 조종수가 앞, 동료가 뒤에 앉는다.
 */
export function makeLogSled() {
  const g = new THREE.Group();
  const wood = new THREE.MeshLambertMaterial({ color: '#a8743f' });
  const woodDark = new THREE.MeshLambertMaterial({ color: '#7b512a' });
  const metal = new THREE.MeshLambertMaterial({ color: '#d7dde2' });
  const red = new THREE.MeshLambertMaterial({ color: '#e5533d' });

  // 활주부(러너): 앞쪽이 말려 올라간 관
  for (const sx of [-0.62, 0.62]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx, 0.08, -1.45),
      new THREE.Vector3(sx, 0.05, -0.6),
      new THREE.Vector3(sx, 0.05, 0.7),
      new THREE.Vector3(sx, 0.16, 1.35),
      new THREE.Vector3(sx, 0.55, 1.62),
      new THREE.Vector3(sx, 0.85, 1.42),
    ]);
    const runner = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.065, 10), metal);
    runner.castShadow = true;
    g.add(runner);
    // 기둥 (러너와 바닥을 잇는)
    for (const z of [-1.0, 0, 0.9]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.28, 8), woodDark);
      post.position.set(sx, 0.2, z);
      g.add(post);
    }
  }
  // 바닥: 가로로 누운 통나무들
  const logGeo = new THREE.CylinderGeometry(0.13, 0.13, 1.5, 14);
  logGeo.rotateZ(Math.PI / 2);
  for (let i = 0; i < 9; i++) {
    const log = new THREE.Mesh(logGeo, i % 2 ? wood : woodDark);
    log.position.set(0, 0.42, -1.2 + i * 0.27);
    log.castShadow = true; log.receiveShadow = true;
    g.add(log);
    // 나이테 단면
    for (const sx of [-0.75, 0.75]) {
      const ring = new THREE.Mesh(new THREE.CircleGeometry(0.11, 14), new THREE.MeshLambertMaterial({ color: '#e2bd84' }));
      ring.position.set(sx + Math.sign(sx) * 0.002, 0.42, -1.2 + i * 0.27);
      ring.rotation.y = Math.sign(sx) * Math.PI / 2;
      g.add(ring);
    }
  }
  // 옆 난간
  const railGeo = new THREE.CylinderGeometry(0.07, 0.07, 2.5, 10);
  railGeo.rotateX(Math.PI / 2);
  for (const sx of [-0.72, 0.72]) {
    const rail = new THREE.Mesh(railGeo, woodDark);
    rail.position.set(sx, 0.68, -0.1);
    g.add(rail);
  }
  // 앞 손잡이 + 빨간 장식 줄
  const bar = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.06, 10, 28, Math.PI), wood);
  bar.position.set(0, 0.62, 1.2);
  bar.rotation.x = -0.25;
  g.add(bar);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.04, 8, 16), red);
  band.position.set(0, 1.22, 1.1);
  g.add(band);
  // 뒤 등받이
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.45, 0.12, 4, 2, 1), wood);
  back.position.set(0, 0.75, -1.32);
  back.castShadow = true;
  g.add(back);
  return g;
}

export class SledView {
  constructor(driverAnimal, companionAnimal) {
    this.root = new THREE.Group();
    this.body = new THREE.Group(); // 기울기·흔들림용
    this.root.add(this.body);
    this.sled = makeLogSled();
    this.body.add(this.sled);
    this.setRiders(driverAnimal, companionAnimal);
    this._q = new THREE.Quaternion();
    this._m = new THREE.Matrix4();
    this.lean = 0; this.pitch = 0; this.bob = 0; this.visualDrift = 0;
  }

  setRiders(driverAnimal, companionAnimal) {
    if (this.driver) this.body.remove(this.driver);
    if (this.companion) this.body.remove(this.companion);
    this.driver = makePlaceholderAnimal(driverAnimal, 0.82);
    this.driver.position.set(0, 0.48, 0.42);
    this.companion = makePlaceholderAnimal(companionAnimal, 0.78);
    this.companion.position.set(0, 0.48, -0.62);
    this.body.add(this.driver, this.companion);
  }

  /** 물리 상태를 화면에 반영 */
  update(ph, dt, time) {
    this.root.position.set(ph.x, ph.y, ph.z);
    // 지면 기울기에 맞춰 앞뒤로 숙이기
    const fx = Math.sin(ph.yaw), fz = Math.cos(ph.yaw);
    const slopeF = ph.grounded ? ((ph.slopeX || 0) * fx + (ph.slopeZ || 0) * fz) : this.pitch;
    const k = 1 - Math.exp(-10 * dt);
    this.pitch += (slopeF - this.pitch) * k;
    // 회전 쪽으로 몸 기울이기
    const targetLean = THREE.MathUtils.clamp(ph.yawRate * ph.speed * 0.012, -0.35, 0.35);
    this.lean += (targetLean - this.lean) * k;
    // 드리프트 중에는 썰매가 옆으로 비스듬히
    const targetDrift = ph.drifting ? ph.driftDir * 0.38 : 0;
    this.visualDrift += (targetDrift - this.visualDrift) * (1 - Math.exp(-6 * dt));

    this.root.rotation.set(0, 0, 0);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.y = ph.yaw - this.visualDrift;
    this.root.rotation.x = -Math.atan(this.pitch);
    this.root.rotation.z = this.lean;

    // 동물이 살짝 들썩이기
    const sp = Math.min(1, ph.speed / 25);
    this.bob = Math.sin(time * 14) * 0.02 * sp + (ph.grounded ? 0 : 0.05);
    this.driver.position.y = 0.48 + this.bob;
    this.companion.position.y = 0.48 + Math.sin(time * 14 + 1.3) * 0.02 * sp;
    this.driver.rotation.z = -this.lean * 0.6;
    this.companion.rotation.z = -this.lean * 0.8;
    const hd = this.driver.userData.head;
    if (hd) hd.rotation.y = -ph.steer * 0.35;
  }
}
