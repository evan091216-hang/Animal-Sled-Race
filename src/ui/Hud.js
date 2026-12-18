import { STAT_KEYS, STAT_NAMES, PASSIVES_ACTIVE_IN_STAGE1 } from '../sled/Stats.js';
import { PRESETS } from '../core/Quality.js';

const fmt = (t) => {
  if (t == null || !isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
};

export class Hud {
  constructor(root, { animals, qualityName, isTouch }) {
    this.root = root;
    this.animals = animals;
    const el = document.createElement('div');
    el.className = 'hud';
    el.innerHTML = `
      <div class="hud-tl">
        <div class="timer"><span class="lbl">기록</span><span class="v t-now">--:--.--</span></div>
        <div class="best"><span class="lbl">최고</span><span class="v t-best">--:--.--</span></div>
        <div class="team"></div>
      </div>
      <div class="hud-tr">
        <div class="speed"><span class="v sp">0</span><span class="u">km/h</span></div>
        <button class="gear" title="설정" aria-label="설정"><svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1l.4 2.6h4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5zM13 15.5A3.5 3.5 0 1 1 13 8.5a3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg></button>
      </div>
      <div class="hud-bc">
        <div class="boost"><span class="lbl">부스터</span><div class="slots"></div></div>
      </div>
      <div class="progress"><div class="bar"></div><div class="flag"></div></div>
      <div class="toast"></div>
      <div class="banner"></div>
      <div class="help ${isTouch ? 'touch-help' : ''}">
        <h3>조작법</h3>
        ${isTouch ? `
        <p><b>왼쪽 스틱</b> 좌우로 조향 · 아래로 당기면 브레이크 (전진은 자동)</p>
        <p><b>점프</b> 누르면 점프 · 방향을 넣고 계속 누르면 드리프트</p>
        <p><b>부스터</b> 게이지 한 칸을 써서 가속</p>` : `
        <p><b>W / ↑</b> 앞으로 밀기 · <b>S / ↓</b> 브레이크</p>
        <p><b>A D / ← →</b> 조향</p>
        <p><b>Space</b> 점프 · 방향키와 함께 계속 누르면 드리프트</p>
        <p><b>Shift</b> 부스터 (게이지 한 칸)</p>
        <p><b>E</b> 동료 능력 (단계 4) · <b>R</b> 트랙으로 복귀 · <b>H</b> 도움말</p>`}
        <p class="tip">드리프트를 오래 하면 불꽃 색이 <span style="color:#7fd3ff">파랑</span> → <span style="color:#ffa94d">주황</span> → <span style="color:#c78bff">보라</span>로 바뀌고, 놓는 순간 미니 터보가 나가요.
        드리프트, 큰 점프 착지로 부스터 게이지가 찹니다.</p>
        <button class="close-help">시작하기</button>
      </div>
      <div class="settings hidden">
        <h3>설정</h3>
        <label>그래픽 품질</label>
        <div class="q-btns">${Object.entries(PRESETS).map(([k, p]) => `<button data-q="${k}" class="${k === qualityName ? 'on' : ''}">${p.label}</button>`).join('')}</div>
        <label>테스트할 팀 (단계 5에서 팀 선택 화면으로 바뀜)</label>
        <select class="sel-animal">${animals.map((a, i) => `<option value="${i}">${a.name}</option>`).join('')}</select>
        <div class="row2">
          <div><label>조종수</label><select class="sel-driver"></select></div>
          <div><label>동료</label><select class="sel-companion"></select></div>
        </div>
        <div class="stats"></div>
        <div class="passive"></div>
        ${isTouch ? '<label class="chk"><input type="checkbox" class="auto-thr" checked> 자동 전진</label>' : ''}
        <button class="close-settings">닫기</button>
      </div>`;
    root.appendChild(el);
    this.el = el;
    this.$ = (s) => el.querySelector(s);
    this.slots = this.$('.slots');
    this.lastSlots = -1;
    this.$('.close-help').onclick = () => this.toggleHelp(false);
    this.$('.gear').onclick = () => this.$('.settings').classList.toggle('hidden');
    this.$('.close-settings').onclick = () => this.$('.settings').classList.add('hidden');
    this.toastTimer = 0;
    this.bannerTimer = 0;
  }

  toggleHelp(show) {
    const h = this.$('.help');
    h.classList.toggle('hidden', show === undefined ? !h.classList.contains('hidden') : !show);
  }
  get helpOpen() { return !this.$('.help').classList.contains('hidden'); }

  /** 팀 선택 UI 연결 */
  bindTeam(sel, onChange) {
    const a = this.$('.sel-animal'), d = this.$('.sel-driver'), c = this.$('.sel-companion');
    const fillVariants = () => {
      const animal = this.animals[sel.animal];
      const opts = animal.variants.map((v, i) => `<option value="${i}">${v.accessory} (${STAT_NAMES[v.driverBonus]} +1 / ${v.abilityName})</option>`).join('');
      d.innerHTML = opts; c.innerHTML = opts;
      d.value = sel.driver; c.value = sel.companion;
    };
    a.value = sel.animal;
    fillVariants();
    a.onchange = () => { sel.animal = +a.value; sel.driver = 0; sel.companion = 1; fillVariants(); onChange(); };
    d.onchange = () => { sel.driver = +d.value; if (sel.companion === sel.driver) { sel.companion = (sel.driver + 1) % 3; c.value = sel.companion; } onChange(); };
    c.onchange = () => { sel.companion = +c.value; if (sel.companion === sel.driver) { sel.driver = (sel.companion + 1) % 3; d.value = sel.driver; } onChange(); };
  }

  showTeam(animal, stats, sel) {
    const v = animal.variants;
    this.$('.team').innerHTML = `<b>${animal.name} 팀</b> · 조종수 ${v[sel.driver].accessory} · 동료 ${v[sel.companion].accessory}`;
    this.$('.stats').innerHTML = STAT_KEYS.map((k) => {
      const base = animal.stats[k], val = stats[k];
      return `<div class="stat"><span>${STAT_NAMES[k]}</span><div class="pips">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= base ? 'on' : i <= val ? 'bonus' : ''}"></i>`).join('')}</div></div>`;
    }).join('');
    const active = PASSIVES_ACTIVE_IN_STAGE1.has(animal.passive.id);
    this.$('.passive').innerHTML = `<b>보조 스킬 · ${animal.passive.name}</b><br>${animal.passive.description}${active ? '' : '<br><small>(이 스킬은 해당 시스템이 생기는 단계에서 작동해요)</small>'}`;
  }

  onQuality(fn) {
    this.el.querySelectorAll('.q-btns button').forEach((b) => { b.onclick = () => fn(b.dataset.q); });
  }
  onAutoThrottle(fn) {
    const c = this.$('.auto-thr');
    if (c) c.onchange = () => fn(c.checked);
  }

  toast(msg, sec = 2) {
    const t = this.$('.toast');
    t.textContent = msg;
    t.classList.add('on');
    this.toastTimer = sec;
  }

  banner(html, sec = 2.5) {
    const b = this.$('.banner');
    b.innerHTML = html;
    b.classList.add('on');
    this.bannerTimer = sec;
  }

  update(dt, s) {
    this.$('.t-now').textContent = fmt(s.lapTime);
    this.$('.t-best').textContent = fmt(s.best);
    this.$('.sp').textContent = Math.round(s.speed * 3.6);
    // 부스터 칸
    if (this.lastSlots !== s.slots) {
      this.slots.innerHTML = Array.from({ length: s.slots }, () => '<div class="slot"><div class="fill"></div></div>').join('');
      this.lastSlots = s.slots;
    }
    const fills = this.slots.querySelectorAll('.fill');
    fills.forEach((f, i) => { f.style.width = `${Math.max(0, Math.min(1, s.boost - i)) * 100}%`; });
    this.slots.classList.toggle('active', s.boosting);
    this.$('.progress .bar').style.width = `${Math.max(0, Math.min(1, s.progress)) * 100}%`;
    if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) this.$('.toast').classList.remove('on');
    if (this.bannerTimer > 0 && (this.bannerTimer -= dt) <= 0) this.$('.banner').classList.remove('on');
  }
}
