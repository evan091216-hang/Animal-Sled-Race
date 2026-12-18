// 코스 = 중심선(1m 간격 샘플) + 폭 + 지면 종류.
// 모든 위치는 트랙 좌표 (s: 출발점에서의 거리, d: 중심선에서 옆으로 떨어진 거리)로 다룬다.
// 방향 규칙: forward = (sin h, cos h) (x, z), right = (-cos h, sin h). 오른쪽으로 돌면 h가 줄어든다.

import { valueNoise2 } from './noise.js';

const DEG = Math.PI / 180;

export class Course {
  constructor(def, surfaces) {
    this.def = def;
    this.surfaces = surfaces;
    this.step = 1; // m
    this.#build();
  }

  #build() {
    const segs = this.def.segments;
    const xs = [], zs = [], hs = [], grades = [], widths = [], surf = [], segIdx = [];
    let x = 0, z = 0, h = Math.PI; // 출발 방향: -z
    let width = this.def.startWidth ?? segs[0].width;
    segs.forEach((seg, si) => {
      const n = Math.max(1, Math.round(seg.length / this.step));
      const dh = (-(seg.turn || 0) * DEG) / n;
      const w0 = width;
      for (let i = 0; i < n; i++) {
        xs.push(x); zs.push(z); hs.push(h);
        grades.push(seg.grade || 0);
        // 폭은 구간 앞쪽 30m 동안 부드럽게 바뀐다
        const t = Math.min(1, (i * this.step) / 30);
        widths.push(w0 + (seg.width - w0) * (t * t * (3 - 2 * t)));
        surf.push(seg.surface || 'dirt');
        segIdx.push(si);
        h += dh;
        x += Math.sin(h) * this.step;
        z += Math.cos(h) * this.step;
      }
      width = seg.width;
    });
    // 마지막 점
    xs.push(x); zs.push(z); hs.push(h); grades.push(grades.at(-1)); widths.push(width); surf.push(surf.at(-1)); segIdx.push(segs.length - 1);

    const N = xs.length;
    // 경사 변화를 부드럽게 (이동 평균) 한 뒤 적분해서 높이를 만든다
    const sm = new Float32Array(N);
    const W = 20;
    for (let i = 0; i < N; i++) {
      let acc = 0, c = 0;
      for (let k = -W; k <= W; k++) {
        const j = Math.min(N - 1, Math.max(0, i + k));
        acc += grades[j]; c++;
      }
      sm[i] = acc / c;
    }
    const ys = new Float32Array(N);
    for (let i = 1; i < N; i++) ys[i] = ys[i - 1] + sm[i - 1] * this.step;

    // 점프 둔덕: 올라가다가 끝에서 뚝 떨어진다
    for (const f of this.def.features || []) {
      if (f.type !== 'kicker') continue;
      const a = Math.round(f.at / this.step), L = Math.round(f.length / this.step);
      for (let k = 0; k <= L; k++) {
        const i = a + k;
        if (i < N) ys[i] += f.height * Math.pow(k / L, 1.4);
      }
    }

    this.N = N;
    this.length = (N - 1) * this.step;
    this.x = Float32Array.from(xs);
    this.z = Float32Array.from(zs);
    this.y = ys;
    this.heading = Float32Array.from(hs);
    this.width = Float32Array.from(widths);
    this.surface = surf;
    this.segIndex = segIdx;
    // 실제 진행 방향(인접 점 차이)으로 접선과 오른쪽 벡터를 다시 계산
    this.tx = new Float32Array(N); this.tz = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
      const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.tz[i] = dz / l;
    }

    // 대략적 탐색용 (5m 간격)
    this.coarseStep = 5;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, this.x[i]); maxX = Math.max(maxX, this.x[i]);
      minZ = Math.min(minZ, this.z[i]); maxZ = Math.max(maxZ, this.z[i]);
      minY = Math.min(minY, this.y[i]); maxY = Math.max(maxY, this.y[i]);
    }
    this.bounds = { minX, maxX, minZ, maxZ, minY, maxY };
  }

  /** s(거리)에서의 중심점과 방향 */
  frameAt(s) {
    const f = Math.min(this.N - 1.001, Math.max(0, s / this.step));
    const i = Math.floor(f), t = f - i;
    const lerp = (arr) => arr[i] + (arr[i + 1] - arr[i]) * t;
    const tx = lerp(this.tx), tz = lerp(this.tz);
    const l = Math.hypot(tx, tz) || 1;
    return {
      x: lerp(this.x), y: lerp(this.y), z: lerp(this.z),
      tx: tx / l, tz: tz / l, rx: -tz / l, rz: tx / l, // right = (-tz, tx)
      width: lerp(this.width), surface: this.surface[i], index: i,
    };
  }

  /** 월드 좌표 → 트랙 좌표. hint(이전 인덱스)를 주면 주변만 찾는다. */
  query(px, pz, hint = -1, out = {}) {
    let best = hint;
    if (hint < 0 || hint >= this.N) {
      best = this.#globalNearest(px, pz);
    } else {
      // 근처에서 가장 가까운 점으로 이동
      let bd = this.#d2(best, px, pz);
      for (let k = Math.max(0, hint - 25); k <= Math.min(this.N - 1, hint + 25); k++) {
        const d = this.#d2(k, px, pz);
        if (d < bd) { bd = d; best = k; }
      }
      if (bd > 120 * 120) best = this.#globalNearest(px, pz);
    }
    // best와 이웃 구간에 투영
    let i = best;
    const ax = px - this.x[i], az = pz - this.z[i];
    let along = ax * this.tx[i] + az * this.tz[i];
    if (along < 0 && i > 0) i -= 1;
    if (i >= this.N - 1) i = this.N - 2;
    const sx = this.x[i + 1] - this.x[i], sz = this.z[i + 1] - this.z[i];
    const sl2 = sx * sx + sz * sz;
    // t를 0~1로 자르지 않는다: 커브 바깥쪽에서 s와 높이가 계단처럼 멈췄다 튀는 것을 막는다
    const tRaw = Math.min(1.5, Math.max(-0.5, ((px - this.x[i]) * sx + (pz - this.z[i]) * sz) / sl2));
    const t = Math.min(1, Math.max(0, tRaw));
    const tx = this.tx[i] + (this.tx[i + 1] - this.tx[i]) * t;
    const tz = this.tz[i] + (this.tz[i + 1] - this.tz[i]) * t;
    const tl = Math.hypot(tx, tz) || 1;
    const cx = this.x[i] + sx * tRaw, cz = this.z[i] + sz * tRaw;
    out.index = i;
    out.s = Math.min(this.length, Math.max(0, (i + tRaw) * this.step));
    out.d = (px - cx) * (-tz / tl) + (pz - cz) * (tx / tl);
    out.cy = this.#lerpAt(this.y, out.s / this.step);
    out.width = this.width[i] + (this.width[i + 1] - this.width[i]) * t;
    out.surface = this.surface[t < 0.5 ? i : i + 1];
    out.tx = tx / tl; out.tz = tz / tl;
    out.dist = Math.hypot(px - cx, pz - cz);
    return out;
  }

  #lerpAt(arr, f) {
    const i = Math.min(this.N - 2, Math.max(0, Math.floor(f)));
    const t = f - i;
    return arr[i] + (arr[i + 1] - arr[i]) * t;
  }

  #d2(i, px, pz) {
    const dx = px - this.x[i], dz = pz - this.z[i];
    return dx * dx + dz * dz;
  }

  #globalNearest(px, pz) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < this.N; i += this.coarseStep) {
      const d = this.#d2(i, px, pz);
      if (d < bd) { bd = d; best = i; }
    }
    for (let k = Math.max(0, best - this.coarseStep); k <= Math.min(this.N - 1, best + this.coarseStep); k++) {
      const d = this.#d2(k, px, pz);
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  /** 트랙 단면 설정 (courses.json trackStyle) */
  get style() {
    return this._style ||= Object.assign({ bankWidth: 2.4, bankHeight: 1.5, railWidth: 0.6, railHeight: 0.35 }, this.def.trackStyle || {});
  }

  /** 레인 가장자리에서 벽 바깥면까지의 거리 */
  get wallOuter() { return this.style.bankWidth + this.style.railWidth; }

  /**
   * 지형 높이 (x = 트랙 레인 가장자리에서 떨어진 거리)
   * 레인(평평) → 뱅크(휘어 올라감) → 난간 위 → 바깥: 관중석 자리는 평평, 그 뒤로 언덕.
   */
  terrainHeight(px, pz, q) {
    const x = Math.abs(q.d) - q.width / 2;
    if (x <= 0) return q.cy;
    const st = this.style;
    if (x <= st.bankWidth) return q.cy + st.bankHeight * (x / st.bankWidth) ** 2;
    if (x <= this.wallOuter) return q.cy + st.bankHeight + st.railHeight;
    const xo = x - this.wallOuter;
    const far = Math.max(0, xo - 3);
    const valley = 0.1 * far + 0.0016 * far * far;
    const n = valueNoise2(px * 0.025, pz * 0.025) * 0.65 + valueNoise2(px * 0.08, pz * 0.08) * 0.35;
    const hills = (n - 0.5) * 7 * smoothstep(4, 40, xo);
    const flat = 1 - this.standMask(q.s, q.d, x);
    return q.cy + (valley + Math.max(-0.5, hills)) * flat;
  }

  /**
   * 관중석 자리 (courses.json의 stands). 0~1: 1이면 관중석이라
   * 지형을 평평하게 하고 나무를 심지 않는다.
   */
  standMask(s, d, x) {
    if (s === undefined || !this.def.stands) return 0;
    let m = 0;
    for (const st of this.def.stands) {
      const side = d >= 0 ? 'right' : 'left';
      if (st.side !== 'both' && st.side !== side) continue;
      const a = smoothstep(st.s - 14, st.s - 2, s) * (1 - smoothstep(st.s + st.length + 2, st.s + st.length + 14, s));
      if (a <= 0) continue;
      const depth = this.standDepth(st);
      const b = 1 - smoothstep(depth + 2, depth + 12, x);
      m = Math.max(m, a * b);
    }
    return m;
  }

  /** 관중석이 레인 가장자리에서 차지하는 깊이 */
  standDepth(st) {
    return this.wallOuter + 1.0 + st.rows * 1.3 + 1.5;
  }

  /** 렌더링용: 트랙·벽 아래는 지형을 내려서 트랙 메시와 겹치지 않게 */
  terrainRenderHeight(px, pz, q) {
    const x = Math.abs(q.d) - q.width / 2;
    if (x <= this.wallOuter + 0.3) return q.cy - 0.5;
    return this.terrainHeight(px, pz, q);
  }
}

export function smoothstep(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
