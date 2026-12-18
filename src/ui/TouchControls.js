// 모바일 터치 조작: 왼쪽 가상 스틱(조향, 아래로 당기면 브레이크), 오른쪽 버튼(점프·드리프트, 부스터, 능력)

export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

export function setupTouchControls(input, root) {
  const wrap = document.createElement('div');
  wrap.className = 'touch';
  wrap.innerHTML = `
    <div class="stick-zone"><div class="stick-base"><div class="stick-knob"></div></div></div>
    <div class="btns">
      <button class="tbtn ability" data-b="ability">능력</button>
      <button class="tbtn boost" data-b="boost">부스터</button>
      <button class="tbtn jump" data-b="jump">점프<small>길게: 드리프트</small></button>
    </div>`;
  root.appendChild(wrap);
  input.touch.active = true;
  input.autoThrottle = true;

  const zone = wrap.querySelector('.stick-zone');
  const base = wrap.querySelector('.stick-base');
  const knob = wrap.querySelector('.stick-knob');
  let stickId = null, cx = 0, cy = 0;
  const R = 55;
  const setKnob = (dx, dy) => { knob.style.transform = `translate(${dx}px, ${dy}px)`; };

  zone.addEventListener('pointerdown', (e) => {
    stickId = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    const r = zone.getBoundingClientRect();
    cx = e.clientX; cy = e.clientY;
    base.style.left = `${cx - r.left}px`; base.style.top = `${cy - r.top}px`;
    base.classList.add('on');
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const l = Math.hypot(dx, dy);
    if (l > R) { dx *= R / l; dy *= R / l; }
    setKnob(dx, dy);
    const sx = dx / R, sy = dy / R;
    input.touch.steer = Math.abs(sx) < 0.12 ? 0 : sx;
    input.touch.brake = sy > 0.45 ? Math.min(1, (sy - 0.45) / 0.4) : 0;
    input.touch.throttle = sy < -0.3 ? 1 : 0;
  });
  const end = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    setKnob(0, 0);
    base.classList.remove('on');
    input.touch.steer = 0; input.touch.brake = 0; input.touch.throttle = 0;
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);

  wrap.querySelectorAll('.tbtn').forEach((b) => {
    const name = b.dataset.b;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      b.classList.add('down');
      input.press(name);
      if (name === 'jump') input.touch.jump = true;
    });
    const up = () => {
      b.classList.remove('down');
      if (name === 'jump') input.touch.jump = false;
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  });
  return wrap;
}
