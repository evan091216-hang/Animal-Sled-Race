import * as THREE from 'three';

/** 썰매 효과: 드리프트 흙먼지/불꽃, 부스터 꼬리, 착지 먼지. 고정 개수 풀을 돌려 쓴다. */
export class SledFx {
  constructor(scene, max) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life0 = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, vertexColors: true,
      vertexShader: `attribute float size; attribute float alpha; varying vec3 vC; varying float vA;
        void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
        gl_PointSize = size * 260.0 / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vC; varying float vA;
        void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard;
        gl_FragColor = vec4(vC, smoothstep(0.5, 0.15, r) * vA); }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.c = new THREE.Color();
    this.acc = 0;
  }

  emit(x, y, z, vx, vy, vz, color, life, size, grow = -1.2, glow = 1) {
    const i = this.next; this.next = (this.next + 1) % this.max;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.c.set(color);
    this.col.set([this.c.r * glow, this.c.g * glow, this.c.b * glow], i * 3);
    this.life[i] = life; this.life0[i] = life;
    this.size[i] = size; this.grow[i] = grow; this.alpha[i] = 1;
  }

  update(ph, dt, surfaceColor) {
    const fx = Math.sin(ph.yaw), fz = Math.cos(ph.yaw), rx = -fz, rz = fx;
    const sp = ph.speed;
    this.acc += dt;
    const rate = 1 / 60;
    while (this.acc > rate) {
      this.acc -= rate;
      // 달리는 동안 러너 뒤로 흙먼지
      if (ph.grounded && sp > 6) {
        const n = Math.min(5, 1 + Math.floor(sp / 9) + (ph.drifting ? 2 : 0) + (Math.abs(ph.yawRate) > 0.5 ? 1 : 0));
        for (let k = 0; k < n; k++) {
          const side = Math.random() < 0.5 ? -0.6 : 0.6;
          const bx = ph.x - fx * 1.3 - rx * side, bz = ph.z - fz * 1.3 - rz * side;
          this.emit(bx, ph.y + 0.1, bz,
            -fx * sp * 0.15 + (Math.random() - 0.5) * 2 + rx * ph.driftDir * (ph.drifting ? 3 : 0),
            1 + Math.random() * 2,
            -fz * sp * 0.15 + (Math.random() - 0.5) * 2 + rz * ph.driftDir * (ph.drifting ? 3 : 0),
            surfaceColor, 0.5 + Math.random() * 0.4, 0.25 + Math.random() * 0.25 + sp * 0.006, 1.6 + Math.random());
        }
      }
      // 드리프트 불꽃: 오래 할수록 색이 바뀐다 (미니 터보 단계)
      if (ph.drifting) {
        let color = null;
        ph.p.miniTurbo.forEach((t) => { if (ph.driftTime >= t.time) color = t.color; });
        if (color) {
          for (const side of [-0.62, 0.62]) {
            this.emit(ph.x - fx * 1.2 - rx * side, ph.y + 0.1, ph.z - fz * 1.2 - rz * side,
              (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 3, color, 0.25, 0.35);
          }
        }
      }
      // 부스터 꼬리
      if (ph.boostTime > 0) {
        for (let k = 0; k < 2; k++) {
          this.emit(ph.x - fx * 1.6 + (Math.random() - 0.5) * 0.6, ph.y + 0.5 + Math.random() * 0.3, ph.z - fz * 1.6 + (Math.random() - 0.5) * 0.6,
            -fx * 4 + (Math.random() - 0.5), Math.random(), -fz * 4 + (Math.random() - 0.5),
            Math.random() < 0.5 ? '#ffb347' : '#fff1a8', 0.35, 0.7, -1.2, 4);
        }
      }
    }
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.size[i] = 0; continue; }
      this.life[i] -= dt;
      const k = i * 3;
      this.vel[k + 1] -= 6 * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] = Math.max(0, this.size[i] * (1 + this.grow[i] * dt));
      const t = this.life[i] / this.life0[i];
      this.alpha[i] = Math.min(1, t * 2.2) * 0.85; // 끝으로 갈수록 옅어진다
      if (this.life[i] <= 0) this.size[i] = 0;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
    g.attributes.alpha.needsUpdate = true;
  }

  burst(x, y, z, color, n = 16) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.emit(x, y + 0.2, z, Math.cos(a) * 4, 2 + Math.random() * 3, Math.sin(a) * 4, color, 0.6, 0.7);
    }
  }
}
