// 키보드와 터치 입력을 하나의 상태로 합친다.
// steer: -1(왼쪽) ~ 1(오른쪽), throttle/brake: 0~1
// *Pressed는 그 프레임에 막 눌렸을 때만 true (consume()으로 지움)

export class Input {
  constructor() {
    this.keys = new Set();
    this.state = {
      steer: 0, throttle: 0, brake: 0, jumpHeld: false,
      jumpPressed: false, boostPressed: false, abilityPressed: false, resetPressed: false,
    };
    this.touch = { steer: 0, throttle: 0, brake: 0, jump: false, active: false };
    this.autoThrottle = false; // 모바일 기본: 자동 전진
    this._pressed = new Set();
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this._pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  /** 터치 버튼이 눌렸을 때 호출 */
  press(name) { this._pressed.add('touch:' + name); }

  update() {
    const k = this.keys, s = this.state, t = this.touch;
    const left = k.has('KeyA') || k.has('ArrowLeft');
    const right = k.has('KeyD') || k.has('ArrowRight');
    let steer = (right ? 1 : 0) - (left ? 1 : 0);
    let throttle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    let brake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    if (t.active) {
      if (Math.abs(t.steer) > Math.abs(steer)) steer = t.steer;
      throttle = Math.max(throttle, t.throttle, this.autoThrottle && t.brake < 0.3 ? 1 : 0);
      brake = Math.max(brake, t.brake);
    }
    s.steer = steer;
    s.throttle = throttle;
    s.brake = brake;
    s.jumpHeld = k.has('Space') || t.jump;
    const p = this._pressed;
    s.jumpPressed = p.has('Space') || p.has('touch:jump');
    s.boostPressed = p.has('ShiftLeft') || p.has('ShiftRight') || p.has('touch:boost');
    s.abilityPressed = p.has('KeyE') || p.has('touch:ability');
    s.resetPressed = p.has('KeyR') || p.has('touch:reset');
    s.helpPressed = p.has('KeyH');
    p.clear();
    return s;
  }

  /** 고정 스텝을 여러 번 돌 때, 첫 스텝 뒤에 '막 눌림'을 지운다 */
  consume() {
    const s = this.state;
    s.jumpPressed = s.boostPressed = s.abilityPressed = s.resetPressed = s.helpPressed = false;
  }
}
