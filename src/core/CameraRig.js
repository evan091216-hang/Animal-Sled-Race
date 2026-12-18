import * as THREE from 'three';

/** 썰매 뒤를 부드럽게 따라가는 카메라. 빠를수록 시야가 넓어지고, 부딪히면 흔들린다. */
export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.dir = 0; // 카메라가 바라보는 방향(각도)
    this.shake = 0;
    this.baseFov = 62;
    this.inited = false;
  }

  bump(amount) { this.shake = Math.min(1, this.shake + amount); }

  update(ph, dt, groundAt) {
    // 진행 방향 = 썰매 방향과 속도 방향의 중간 (드리프트 각도가 보이게)
    const sp = ph.speed;
    const velDir = sp > 2 ? Math.atan2(ph.vx, ph.vz) : ph.yaw;
    let target = ph.yaw + angleDiff(velDir, ph.yaw) * 0.5;
    if (!this.inited) this.dir = target;
    this.dir += angleDiff(target, this.dir) * (1 - Math.exp(-5 * dt));

    const fx = Math.sin(this.dir), fz = Math.cos(this.dir);
    const dist = 5.6 + Math.min(sp, 40) * 0.03; // 썰매에 바짝 붙은 시점
    const height = 2.3 + Math.min(sp, 40) * 0.01;
    const want = new THREE.Vector3(ph.x - fx * dist, ph.y + height, ph.z - fz * dist);
    // 카메라가 언덕에 파묻히지 않게
    const gy = groundAt(want.x, want.z) + 1.4;
    if (want.y < gy) want.y = gy;
    if (!this.inited) { this.pos.copy(want); this.inited = true; }
    const k = 1 - Math.exp(-8 * dt);
    this.pos.x += (want.x - this.pos.x) * k;
    this.pos.z += (want.z - this.pos.z) * k;
    this.pos.y += (want.y - this.pos.y) * (1 - Math.exp(-5 * dt));
    this.look.set(ph.x + fx * 6, ph.y + 1.0, ph.z + fz * 6);

    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      const s = this.shake * 0.25;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    // 속도가 높을수록 미세한 떨림, 코너에서는 안쪽으로 기울어진다
    if (sp > 12) { const j = Math.min(1, (sp - 12) / 30) * 0.035; this.camera.position.y += (Math.random() - 0.5) * j; this.camera.position.x += (Math.random() - 0.5) * j; }
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.look);
    const roll = THREE.MathUtils.clamp(angleDiff(this.dir, ph.yaw) * -0.5 - (ph.steer || 0) * 0.04, -0.12, 0.12) * Math.min(1, sp / 25);
    this.rollS = (this.rollS || 0) + (roll - (this.rollS || 0)) * (1 - Math.exp(-5 * dt));
    this.camera.rotateZ(this.rollS);
    const fov = this.baseFov + Math.min(1, sp / 38) * 18 + (ph.boostTime > 0 ? 9 : 0);
    this.speedK = Math.min(1, Math.max(0, (sp - 14) / 26)) * 0.7 + (ph.boostTime > 0 ? 0.4 : 0);
    this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-4 * dt));
    this.camera.updateProjectionMatrix();
  }
}

export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
