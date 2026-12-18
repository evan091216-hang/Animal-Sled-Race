// 품질 프리셋 3단계와 자동 해상도 조절.
// 프리셋을 바꾸면 페이지를 다시 불러온다(안티앨리어싱 등은 렌더러를 새로 만들어야 해서).

export const PRESETS = {
  low: {
    label: '낮음 (모바일)', maxPixelRatio: 1.5, antialias: true, shadows: false, shadowMapSize: 1024,
    terrainSpacing: 5, treeDensity: 0.5, treeSegments: 7, viewDistance: 420, particles: 220,
    lodNear: 60, lodDetail: 40, crowdDensity: 0.45, crowdNear: 20, crowdMid: 60, shadowDist: 0, post: 'none',
  },
  medium: {
    label: '보통 (노트북)', maxPixelRatio: 2, antialias: true, shadows: true, shadowMapSize: 2048,
    terrainSpacing: 4, treeDensity: 1, treeSegments: 10, viewDistance: 620, particles: 480,
    lodNear: 110, lodDetail: 70, crowdDensity: 0.72, crowdNear: 24, crowdMid: 95, shadowDist: 70, post: 'basic',
  },
  high: {
    label: '높음 (고성능 PC)', maxPixelRatio: 2.5, antialias: true, shadows: true, shadowMapSize: 4096,
    terrainSpacing: 2.5, treeDensity: 1.5, treeSegments: 14, viewDistance: 900, particles: 720,
    lodNear: 170, lodDetail: 110, crowdDensity: 1, crowdNear: 50, crowdMid: 160, shadowDist: 110, post: 'full',
  },
};

const KEY = 'asr.quality';

export function loadQualityName(defaultName) {
  try {
    const url = new URL(location.href).searchParams.get('quality');
    if (url && PRESETS[url]) return url;
    const v = localStorage.getItem(KEY);
    if (v && PRESETS[v]) return v;
  } catch { /* 저장소를 못 쓰는 환경 */ }
  return defaultName;
}

export function saveQualityName(name) {
  try { localStorage.setItem(KEY, name); } catch { /* 무시 */ }
}

/**
 * 프레임이 목표보다 낮으면 해상도 배율을 낮추고, 여유가 있으면 다시 올린다.
 */
export class DynamicResolution {
  constructor(renderer, maxPixelRatio, targetFps = 50) {
    this.renderer = renderer;
    this.max = Math.min(devicePixelRatio || 1, maxPixelRatio);
    this.scale = 1;
    this.min = 0.75; // 이보다 낮추면 화면이 흐려진다
    this.target = targetFps;
    this.acc = 0; this.frames = 0;
    this.enabled = true;
    this.fps = 60;
    this.apply();
  }
  apply() { this.renderer.setPixelRatio(this.max * this.scale); if (this.onChange) this.onChange(); }
  tick(dt) {
    this.acc += dt; this.frames++;
    if (this.acc < 1.5) return;
    this.fps = this.frames / this.acc;
    this.acc = 0; this.frames = 0;
    if (!this.enabled) return;
    if (this.fps < this.target * 0.85 && this.scale > this.min) {
      this.scale = Math.max(this.min, this.scale - 0.05); this.apply();
    } else if (this.fps > 55 && this.scale < 1) {
      this.scale = Math.min(1, this.scale + 0.05); this.apply();
    }
  }
}
