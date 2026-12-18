// 아케이드 썰매 물리. 고정 시간 간격(step)으로 호출한다.
// 좌표: y가 위. forward = (sin yaw, cos yaw), right = (-cos yaw, sin yaw). 오른쪽으로 돌면 yaw가 줄어든다.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class SledPhysics {
  constructor(course, props, params, surfaces) {
    this.course = course;
    this.props = props;
    this.surfaces = surfaces;
    this.setParams(params);
    this.events = []; // 'jump' | 'land' | 'bump' | 'boost' | 'miniturbo' | 'drift_start' ...
    this.q = {};
    this.reset(course.def.startLine - 12, 0);
  }

  setParams(p) {
    this.p = p;
    if (this.boost !== undefined) this.boost = Math.min(this.boost, p.boostSlots);
  }

  reset(s, d = 0) {
    const f = this.course.frameAt(s);
    this.x = f.x + f.rx * d; this.z = f.z + f.rz * d; this.y = f.y;
    this.vx = 0; this.vz = 0; this.vy = 0;
    this.yaw = Math.atan2(f.tx, f.tz);
    this.yawRate = 0;
    this.steer = 0;
    this.grounded = true;
    this.gvy = undefined;
    this.airTime = 0;
    this.hint = f.index;
    this.drifting = false; this.driftDir = 0; this.driftTime = 0;
    this.boost = this.boost ?? 0; this.boostTime = 0;
    this.jumpHold = 0;
    this.time = 0;
    this.cruise = 0;
    this.recover = 0;
    this.offTrack = false;
    this.course.query(this.x, this.z, this.hint, this.q);
  }

  get speed() { return Math.hypot(this.vx, this.vz); }

  /** 지면 높이 (트랙 위는 평평, 밖은 지형) */
  groundAt(x, z) {
    const q = this.course.query(x, z, this.hint, this._gq || (this._gq = {}));
    return this.course.terrainHeight(x, z, q);
  }

  step(dt, input) {
    const p = this.p, ev = this.events;
    this.time += dt;
    const q = this.course.query(this.x, this.z, this.hint, this.q);
    this.hint = q.index;
    const hw = q.width / 2;
    // 뱅크 위도 트랙이다. 벽 너머(점프로 넘어간 경우 등)만 코스 밖
    this.offTrack = Math.abs(q.d) > hw + this.course.style.bankWidth;
    const surf = this.surfaces[this.offTrack ? 'offroad' : q.surface] || this.surfaces.dirt;

    let fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let rx = -fz, rz = fx;
    let vf = this.vx * fx + this.vz * fz;
    let vl = this.vx * rx + this.vz * rz;
    const speed = Math.hypot(vf, vl);

    // ---- 조향 ----
    const resp = 1 - Math.exp(-p.steerResponse * dt);
    this.steer += (input.steer - this.steer) * resp;
    let yawRate;
    if (this.drifting) {
      // 드리프트: 기본으로 한쪽으로 돌고, 입력으로 크게/작게 조절
      yawRate = this.driftDir * p.driftYaw * (1 + this.steer * this.driftDir * p.driftSteerRange);
    } else {
      const low = clamp(speed / 5, 0.25, 1);
      const high = 1 / (1 + Math.pow(speed / p.cornerSpeedRef, 2) * p.highSpeedSteerLoss);
      yawRate = this.steer * p.steerRate * low * high;
    }
    if (!this.grounded) yawRate *= p.airSteerMul;
    if (vf < -0.5) yawRate = -yawRate; // 뒤로 밀릴 때
    this.yawRate = yawRate;
    this.yaw -= yawRate * dt;
    fx = Math.sin(this.yaw); fz = Math.cos(this.yaw); rx = -fz; rz = fx;
    vf = this.vx * fx + this.vz * fz;
    vl = this.vx * rx + this.vz * rz;

    // ---- 부스터 ----
    if (input.boostPressed && this.boost >= 1) {
      this.boost -= 1;
      this.boostTime = Math.max(0, this.boostTime) + p.boostDuration;
      ev.push('boost');
    }
    const boosting = this.boostTime > 0;
    if (boosting) this.boostTime -= dt;

    // ---- 최고 속도 (보조 스킬 포함) ----
    let top = p.topSpeed * surf.topSpeedMul;
    if (p.cruiseTopSpeedMul) {
      this.cruise = vf > p.topSpeed * 0.92 ? this.cruise + dt : Math.max(0, this.cruise - dt * 2);
      if (this.cruise > p.cruiseHold) top *= p.cruiseTopSpeedMul;
    }
    if (boosting) top += p.boostTopSpeed;

    if (this.grounded) {
      // 옆 미끄러짐 → 그립. 옆 속도가 사라지며 잃는 속력 중 redirect 비율만큼을
      // 앞 방향으로 되살린다(코너링). 원래 속력보다 빨라지지는 않는다.
      let grip = p.grip * surf.grip;
      if (this.drifting) grip *= p.driftGripMul;
      const vl2 = vl * Math.exp(-grip * dt);
      let redirect = p.redirect;
      if (this.drifting && p.driftLossMul) redirect = 1 - (1 - redirect) * p.driftLossMul;
      const before = Math.hypot(vf, vl);
      const after = Math.hypot(vf, vl2);
      const target = after + (before - after) * clamp(redirect, 0, 1);
      const vfAbs = Math.sqrt(Math.max(0, target * target - vl2 * vl2));
      vf = Math.sign(vf || 1) * vfAbs;
      vl = vl2;

      // 앞으로 미는 힘
      let accel = p.accel;
      if (p.startAccelMul && this.time < p.startAccelTime) accel *= p.startAccelMul;
      if (this.recover > 0) { accel *= p.recoverRateMul || 1; this.recover -= dt; }
      if (input.throttle > 0 && vf < top) {
        const k = Math.max(0, 1 - vf / top);
        vf += accel * input.throttle * Math.pow(k, 0.6) * dt;
      }
      if (boosting) vf += p.boostAccel * dt * (vf < top ? 1 : 0.35);
      if (input.brake > 0) {
        if (vf > 0.5) vf -= p.brake * input.brake * dt;
        else vf = Math.max(vf - 3 * input.brake * dt, -4); // 살짝 뒤로
      }
      // 마찰 (지면)
      const fr = surf.friction * dt;
      if (Math.abs(vf) <= fr) vf = 0; else vf -= Math.sign(vf) * fr;
      // 코스 밖에서는 최고 속도를 넘으면 빠르게 줄어든다 (트랙 위 내리막 가속은 공기 저항만 받는다)
      if (vf > top && !boosting && this.offTrack) vf -= (vf - top) * 1.8 * dt;
    }
    // 공기 저항
    vf -= p.drag * vf * Math.abs(vf) * dt;

    this.vx = fx * vf + rx * vl;
    this.vz = fz * vf + rz * vl;

    // ---- 경사 중력 (지면 기울기 방향으로) ----
    if (this.grounded) {
      const e = 0.6;
      const hx1 = this.groundAt(this.x + e, this.z), hx0 = this.groundAt(this.x - e, this.z);
      const hz1 = this.groundAt(this.x, this.z + e), hz0 = this.groundAt(this.x, this.z - e);
      const gx = (hx1 - hx0) / (2 * e), gz = (hz1 - hz0) / (2 * e);
      const k = p.slopeGravity / (1 + gx * gx + gz * gz);
      this.vx -= gx * k * dt;
      this.vz -= gz * k * dt;
      this.slopeX = gx; this.slopeZ = gz;
    }

    // ---- 이동 ----
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // ---- 충돌 (나무, 바위, 트랙 벽) ----
    this.#collide(q.s);
    this.#wall();

    // ---- 높이: 땅에 붙기 / 점프 / 착지 ----
    const g = this.groundAt(this.x, this.z);
    if (this.grounded) {
      if (input.jumpPressed) {
        this.vy = p.jumpVy;
        this.grounded = false;
        this.airTime = 0;
        this.jumpHold = 0;
        this.hopForDrift = true;
        ev.push('jump');
      } else {
        const groundVy = (g - this.y) / dt;
        // 땅이 중력보다 빨리 꺼지면(둔덕 끝) 공중으로 뜬다.
        // 직전 스텝의 지면 속도(gvy)와 비교한다. 착지 직후 한 스텝은 비교하지 않는다.
        if (this.gvy !== undefined && groundVy < this.gvy - Math.max(p.airGravity * dt * 1.15, 1.0) && vf > 8 && Math.abs(q.d) < q.width / 2) { // 뱅크(벽 비탈)에서는 뜨지 않는다
          this.grounded = false;
          this.airTime = 0;
          this.hopForDrift = false;
        } else {
          this.vy = groundVy;
          this.gvy = groundVy;
          this.y = g;
        }
      }
    }
    if (!this.grounded) {
      // 개구리: 조향 없이 점프 버튼을 누르고 있으면 더 높이
      if (p.chargeJumpMaxMul && input.jumpHeld && this.hopForDrift && this.jumpHold < 0.25 && Math.abs(input.steer) < 0.3 && this.vy > 0) {
        this.jumpHold += dt;
        this.vy += p.jumpVy * (Math.sqrt(p.chargeJumpMaxMul) - 1) * (dt / 0.25);
      }
      this.vy -= p.airGravity * dt;
      this.y += this.vy * dt;
      this.airTime += dt;
      if (this.y <= g) {
        this.y = g;
        const air = this.airTime;
        this.grounded = true;
        this.vy = 0;
        this.gvy = undefined;
        if (air > 0.25) {
          const loss = p.landingLoss * clamp(air / 1.2, 0, 1);
          this.vx *= 1 - loss; this.vz *= 1 - loss;
        }
        if (air > p.landingMinAir && !this.hopForDrift) {
          this.addBoost(p.landingCharge * clamp(air, 0.5, 1.5));
          ev.push('land_big');
        } else ev.push('land');
        // 홉 뒤 착지할 때 점프를 누르고 방향키가 들어가 있으면 드리프트 시작
        if (this.hopForDrift && input.jumpHeld && Math.abs(input.steer) > 0.3 && this.speed > p.driftMinSpeed) {
          this.drifting = true;
          this.driftDir = Math.sign(input.steer);
          this.driftTime = 0;
          ev.push('drift_start');
        }
      }
    }

    // ---- 드리프트 유지 / 끝 ----
    if (this.drifting) {
      this.driftTime += dt;
      this.addBoost(p.driftCharge * dt);
      if (!input.jumpHeld || this.speed < p.driftMinSpeed * 0.7 || this.offTrack) {
        // 미니 터보: 오래 드리프트할수록 강한 가속
        let tier = -1;
        p.miniTurbo.forEach((t, i) => { if (this.driftTime >= t.time) tier = i; });
        if (tier >= 0 && !this.offTrack) {
          this.boostTime = Math.max(this.boostTime, p.miniTurbo[tier].boost);
          ev.push('miniturbo:' + tier);
        }
        this.drifting = false;
        this.driftTime = 0;
      }
    }

    // ---- 코스 밖으로 너무 멀리 나가면 트랙으로 되돌림 ----
    const q2 = this.course.query(this.x, this.z, this.hint, this.q);
    if (Math.abs(q2.d) - q2.width / 2 > 45 || input.resetPressed) {
      const keep = Math.max(0, q2.s - 5);
      this.respawn(keep);
    }
  }

  respawn(s) {
    const b = this.boost, t = this.time;
    this.reset(s, 0);
    this.boost = b; this.time = t;
    this.recover = 2;
    this.events.push('respawn');
  }

  addBoost(v) {
    this.boost = Math.min(this.p.boostSlots, this.boost + v);
  }

  /** 트랙 양옆 벽: 뱅크는 타고 올라갈 수 있지만 난간은 넘지 못한다 */
  #wall() {
    const c = this.course;
    const q = c.query(this.x, this.z, this.hint, this._wq || (this._wq = {}));
    const limit = q.width / 2 + c.style.bankWidth - this.p.wallMargin;
    const over = Math.abs(q.d) - limit;
    if (over <= 0) return;
    const side = Math.sign(q.d);
    const rx = -q.tz, rz = q.tx; // 오른쪽
    this.x -= rx * side * over;
    this.z -= rz * side * over;
    // 벽 쪽으로 향하는 속도는 튕겨 내고, 긁힌 만큼 조금 느려진다
    const vn = (this.vx * rx + this.vz * rz) * side;
    if (vn > 0) {
      this.vx -= rx * side * vn * (1 + this.p.wallBounce);
      this.vz -= rz * side * vn * (1 + this.p.wallBounce);
      // 뱅크를 타고 오르던 위 방향 속도로 하늘로 튀지 않도록 다음 스텝의 이륙 판정을 건너뛴다
      if (this.grounded) this.gvy = undefined;
      const keep = 1 - Math.min(0.5, (vn / 25) * this.p.wallLoss);
      this.vx *= keep; this.vz *= keep;
      // 썰매 머리를 벽과 나란하게 조금 돌려서 튕겨 나가게 한다
      const ty = Math.atan2(q.tx, q.tz);
      let dy = ty - this.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      if (Math.abs(dy) < Math.PI / 2) this.yaw += dy * Math.min(0.5, vn / 30);
      if (vn > 5) { this.events.push('wall'); this.drifting = false; }
      else if (vn > 1.5) this.events.push('scrape');
    }
  }

  #collide(s) {
    const r0 = this.p.sledRadius;
    for (const c of this.props.nearby(s)) {
      const dx = this.x - c.x, dz = this.z - c.z;
      const rr = r0 + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, nz = dz / d;
      this.x = c.x + nx * rr; this.z = c.z + nz * rr;
      const vn = this.vx * nx + this.vz * nz;
      if (vn < 0) {
        // 부딪히는 방향 속도는 튕기고, 전체 속도를 잃는다
        this.vx -= vn * nx * 1.3; this.vz -= vn * nz * 1.3;
        const impact = Math.min(1, -vn / 20);
        const keep = 1 - this.p.collisionLoss * (0.4 + impact);
        this.vx *= keep; this.vz *= keep;
        if (-vn > 4) { this.events.push('bump'); this.recover = 1.2; this.drifting = false; }
      }
    }
  }
}
