import * as THREE from 'three';
import animalsData from '../../data/animals.json';
import coursesData from '../../data/courses.json';
import sledData from '../../data/sled.json';
import { PRESETS, loadQualityName, saveQualityName, DynamicResolution } from './Quality.js';
import { Input } from './Input.js';
import { PostFx, buildEnvironment } from './PostFx.js';
import { CameraRig } from './CameraRig.js';
import { Course } from '../world/Course.js';
import { buildTerrain } from '../world/Terrain.js';
import { buildProps } from '../world/Props.js';
import { buildSky } from '../world/Sky.js';
import { buildGate } from '../world/Gate.js';
import { buildStadium } from '../world/Stadium.js';
import { buildTrackDressing } from '../world/TrackDressing.js';
import { SledPhysics } from '../sled/SledPhysics.js';
import { SledView } from '../sled/SledModel.js';
import { SledFx } from '../sled/SledFx.js';
import { teamStats, physicsParams } from '../sled/Stats.js';
import { Hud } from '../ui/Hud.js';
import { isTouchDevice, setupTouchControls } from '../ui/TouchControls.js';

const STEP = 1 / 120;
const BEST_KEY = 'asr.best.forest.stage1';

export class Game {
  constructor(root) {
    this.root = root;
    this.isTouch = isTouchDevice();
    this.qualityName = loadQualityName(this.isTouch ? 'low' : 'medium');
    this.quality = PRESETS[this.qualityName];
    this.animals = animalsData.animals;
    this.sledData = sledData;
    this.debug = new URL(location.href).searchParams.has('debug');

    // ---- 렌더러 ----
    const r = new THREE.WebGLRenderer({ antialias: this.quality.antialias, powerPreference: 'high-performance' });
    r.setSize(innerWidth, innerHeight);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = this.quality.shadows;
    r.shadowMap.type = THREE.PCFShadowMap; // 가장자리 부드러움은 sun.shadow.radius로
    root.appendChild(r.domElement);
    this.renderer = r;
    r.info.autoReset = false; // 화면 효과가 여러 번 그리므로 프레임마다 직접 초기화
    this.dynRes = new DynamicResolution(r, this.quality.maxPixelRatio, 45);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, this.quality.viewDistance);
    addEventListener('resize', () => this.resize());

    // ---- 코스 ----
    const def = coursesData.courses.find((c) => c.id === 'forest');
    this.course = new Course(def, coursesData.surfaces);
    this.sky = buildSky(this.scene, this.course, def.palette, this.quality);
    this.scene.environment = buildEnvironment(r, def.palette);
    this.scene.environmentIntensity = 0.7;
    this.scene.add(buildTerrain(this.course, def.palette, this.quality));
    this.props = buildProps(this.course, this.quality);
    this.scene.add(this.props.group);
    this.scene.add(buildGate(this.course, def.startLine, '출발', { pillar: '#f2e3c6', arch: '#ff8a5b', accent: '#ffd93d', banner: '#3aa47a' }));
    this.scene.add(buildGate(this.course, def.finishLine, '구간 끝', { pillar: '#f2e3c6', arch: '#5b9bff', accent: '#ff6b9d', banner: '#5a6cd8' }));
    this.stadium = buildStadium(this.course, animalsData.animals, this.quality);
    this.scene.add(this.stadium.group);
    this.dressing = buildTrackDressing(this.course);
    this.scene.add(this.dressing.group);
    this.startSlot = this.dressing.slots[0] || { s: def.startLine - 12, d: 0 };

    // ---- 팀 (단계 5 전까지는 설정 화면에서 고른다) ----
    this.sel = { animal: Math.max(0, this.animals.findIndex((a) => a.id === 'puppy')), driver: 0, companion: 1 };
    try { Object.assign(this.sel, JSON.parse(localStorage.getItem('asr.team') || '{}')); } catch { /* 무시 */ }

    // ---- 썰매 ----
    this.input = new Input();
    const animal = this.animals[this.sel.animal];
    this.physics = new SledPhysics(this.course, this.props, physicsParams(sledData, teamStats(animal, this.sel.driver), animal.passive), coursesData.surfaces);
    this.physics.reset(this.startSlot.s, this.startSlot.d);
    this.view = new SledView(animal, animal);
    this.scene.add(this.view.root);
    if (!this.quality.shadows) this.view.addBlobShadow();
    this.fx = new SledFx(this.scene, this.quality.particles);
    this.rig = new CameraRig(this.camera);

    // ---- 화면 ----
    this.hud = new Hud(root, { animals: this.animals, qualityName: this.qualityName, isTouch: this.isTouch });
    if (this.isTouch) setupTouchControls(this.input, root);
    this.hud.bindTeam(this.sel, () => this.applyTeam());
    this.hud.onQuality((name) => { saveQualityName(name); location.reload(); });
    this.hud.onAutoThrottle((v) => { this.input.autoThrottle = v; });
    this.applyTeam();

    this.best = null;
    try { const b = parseFloat(localStorage.getItem(BEST_KEY)); if (isFinite(b)) this.best = b; } catch { /* 무시 */ }
    this.lap = { running: false, start: 0, time: null, finished: false, finishTimer: 0 };
    this.clock = 0;
    this.acc = 0;
    this.last = performance.now();
    this.screenTimer = 0;

    this.debugTick = null;
    if (this.debug) import('./Debug.js').then((m) => { this.debugTick = m.setupDebug(this); });

    this.sharpenTextures();
    this.post = new PostFx(r, this.scene, this.camera, this.quality);
    this.dynRes.onChange = () => this.post.setSize(innerWidth, innerHeight);
    window.__game = this; // 테스트와 디버깅용
    this.resize();
    r.setAnimationLoop(() => this.frame());
  }

  applyTeam() {
    const animal = this.animals[this.sel.animal];
    const stats = teamStats(animal, this.sel.driver, animalsData.driverBonusAmount);
    this.physics.setParams(physicsParams(sledData, stats, animal.passive));
    this.view.setRiders(animal, animal);
    this.stadium.setWaiting(animal); // 남은 1마리는 응원석에서 응원
    this.hud.showTeam(animal, stats, this.sel);
    try { localStorage.setItem('asr.team', JSON.stringify(this.sel)); } catch { /* 무시 */ }
  }

  /** 비스듬히 보이는 글씨와 눈 표면이 흐려지지 않게 모든 텍스처에 비등방성 필터링을 켠다 */
  sharpenTextures() {
    const max = Math.min(this.qualityName === 'low' ? 4 : 8, this.renderer.capabilities.getMaxAnisotropy());
    this.scene.traverse((o) => {
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) if (m.map && m.map.anisotropy < max) { m.map.anisotropy = max; m.map.needsUpdate = true; }
    });
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
    if (this.post) this.post.setSize(innerWidth, innerHeight);
  }

  frame() {
    const now = performance.now();
    let dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.dynRes.tick(dt);

    const input = this.input.update();
    if (input.helpPressed) this.hud.toggleHelp();
    if (input.abilityPressed) this.hud.toast('동료 능력(트랙 변형)은 단계 4에서 추가돼요');
    const paused = this.hud.helpOpen;
    if (paused) dt = 0;

    // 고정 간격 물리
    this.acc += dt;
    const ph = this.physics;
    const frozen = this.lap.finished;
    while (this.acc >= STEP) {
      const inp = frozen ? { steer: 0, throttle: 0, brake: 1, jumpHeld: false } : input;
      ph.step(STEP, inp);
      this.input.consume();
      this.acc -= STEP;
    }
    this.clock += dt;
    this.handleEvents();
    this.updateLap(dt);

    this.view.update(ph, dt, this.clock);
    this.rig.update(ph, dt, (x, z) => ph.groundAt(x, z));
    this.sky.follow(this.view.root.position, this.camera.position);
    this.props.update(this.camera.position);
    this.stadium.update(dt || 1 / 60, this.camera.position, this.view.root.position);
    const surf = this.course.surfaces[ph.offTrack ? 'offroad' : ph.q.surface];
    this.fx.update(ph, dt, surf?.color || '#b48a5a');
    this.updateScreens(dt);

    const progress = (ph.q.s - this.course.def.startLine) / (this.course.def.finishLine - this.course.def.startLine);
    this.hud.update(dt, {
      lapTime: this.lap.running ? this.clock - this.lap.start : this.lap.time,
      best: this.best, speed: ph.speed, boost: ph.boost, slots: ph.p.boostSlots,
      boosting: ph.boostTime > 0, progress,
    });
    this.renderer.info.reset();
    this.post.setSpeed(this.rig.speedK || 0);
    this.post.render(this.scene, this.camera, dt);
    if (this.debugTick) this.debugTick(dt);
  }

  handleEvents() {
    const ph = this.physics;
    for (const e of ph.events) {
      if (e === 'bump') { this.rig.bump(0.8); this.fx.burst(ph.x, ph.y, ph.z, '#c9b38a', 12); }
      else if (e === 'land_big') { this.rig.bump(0.25); this.fx.burst(ph.x, ph.y, ph.z, '#e8dcc4', 14); this.hud.toast('멋진 착지! 부스터 충전', 1.2); }
      else if (e.startsWith('miniturbo:')) {
        const tier = +e.split(':')[1];
        this.hud.toast(['미니 터보!', '슈퍼 터보!', '울트라 터보!'][tier], 1);
      } else if (e === 'respawn') this.hud.toast('트랙으로 돌아왔어요', 1.2);
      else if (e === 'wall') { this.rig.bump(0.55); this.fx.burst(ph.x, ph.y + 0.4, ph.z, '#ffffff', 18); this.hud.toast('쿵! 벽에 부딪혔어요', 0.8); }
      else if (e === 'scrape') { this.rig.bump(0.12); this.fx.burst(ph.x, ph.y + 0.3, ph.z, '#ffe08a', 6); }
    }
    ph.events.length = 0;
  }

  /** 경기장 대형 전광판: 0.25초마다 다시 그린다 */
  updateScreens(dt) {
    this.screenTimer -= dt;
    if (this.screenTimer > 0) return;
    this.screenTimer = 0.25;
    const animal = this.animals[this.sel.animal];
    const L = this.lap;
    const t = L.running ? this.clock - L.start : L.time;
    const fmt = (v) => (v == null ? '--.--' : `${Math.floor(v / 60)}:${(v % 60).toFixed(2).padStart(5, '0')}`);
    this.stadium.drawScreen({
      course: this.course.def.name,
      team: `${animal.team?.number ?? ''}번 ${animal.name} 팀`,
      teamColor: animal.team?.color,
      time: fmt(t),
      speed: `${Math.round(this.physics.speed * 3.6)} km/h`,
      extra: this.best != null ? `최고 ${fmt(this.best)}` : '',
    });
  }

  updateLap(dt) {
    const ph = this.physics, def = this.course.def, L = this.lap;
    if (!L.running && !L.finished && ph.q.s >= def.startLine && ph.q.s < def.startLine + 30) {
      L.running = true; L.start = this.clock; ph.time = 0;
    }
    if (L.running && ph.q.s >= def.finishLine) {
      L.running = false; L.finished = true; L.time = this.clock - L.start; L.finishTimer = 3;
      const newBest = this.best == null || L.time < this.best;
      if (newBest) { this.best = L.time; try { localStorage.setItem(BEST_KEY, String(L.time)); } catch { /* 무시 */ } }
      const t = L.time.toFixed(2);
      this.hud.banner(`구간 완주! <b>${t}초</b>${newBest ? '<br><span class="nb">최고 기록!</span>' : ''}`, 3);
    }
    if (L.finished) {
      L.finishTimer -= dt;
      if (L.finishTimer <= 0) {
        L.finished = false;
        ph.boost = 0;
        ph.reset(this.startSlot.s, this.startSlot.d);
        this.rig.inited = false;
      }
    }
  }
}
