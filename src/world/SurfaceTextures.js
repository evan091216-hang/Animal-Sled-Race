import * as THREE from 'three';
import { rng } from './noise.js';

/**
 * 트랙 눈 표면 텍스처 (캔버스로 직접 그린다, 외부 이미지 없음).
 * 고운 눈 알갱이 + 진행 방향으로 난 옅은 썰매 자국 + 반짝이는 점.
 * 흰색 근처 값이라 정점 색(지면 색)에 곱해져도 색이 바뀌지 않는다.
 * u = 옆 방향, v = 진행 방향.
 */
export function makeSnowTexture(size = 512) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  const R = rng(7);
  const img = g.createImageData(size, size);
  // 바둑판 무늬가 생기지 않도록 이어지는(타일링) 값 노이즈
  const cell = (n, x, y) => { const xi = ((x % n) + n) % n, yi = ((y % n) + n) % n; return hash(xi * 7919 + yi * 104729 + n * 31); };
  const hash = (i) => { let h = (i ^ 0x9e3779b9) >>> 0; h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
  const smooth = (t) => t * t * (3 - 2 * t);
  const vnoise = (x, y, n) => {
    const fx = (x / size) * n, fy = (y / size) * n;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = smooth(fx - x0), ty = smooth(fy - y0);
    const a = cell(n, x0, y0), b = cell(n, x0 + 1, y0), cc = cell(n, x0, y0 + 1), d = cell(n, x0 + 1, y0 + 1);
    return a + (b - a) * tx + (cc - a) * ty + (a - b - cc + d) * tx * ty;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 큰 얼룩 + 중간 + 고운 알갱이
      let v = 0.55 * vnoise(x, y, 4) + 0.3 * vnoise(x, y, 16) + 0.15 * vnoise(x, y, 64);
      v += (R() - 0.5) * 0.12;
      const k = (y * size + x) * 4;
      const l = 228 + v * 27;
      img.data[k] = l - 3; img.data[k + 1] = l - 1; img.data[k + 2] = Math.min(255, l + 4); img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // 썰매 자국: 진행 방향(세로)으로 길게 난 옅은 홈
  for (let i = 0; i < 26; i++) {
    const x0 = R() * size, w = 1 + R() * 2.5, a = 0.04 + R() * 0.07;
    g.strokeStyle = `rgba(120,150,180,${a})`;
    g.lineWidth = w;
    g.beginPath();
    for (let y = -10; y <= size + 10; y += 16) {
      const x = x0 + Math.sin((y / size) * Math.PI * 2 + i) * 3;
      if (y < 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
    // 홈 옆의 밝은 턱
    g.strokeStyle = `rgba(255,255,255,${a * 1.4})`;
    g.lineWidth = 1;
    g.beginPath();
    for (let y = -10; y <= size + 10; y += 16) {
      const x = x0 + w + 0.5 + Math.sin((y / size) * Math.PI * 2 + i) * 3;
      if (y < 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  // 반짝이는 눈 결정
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(255,255,255,${0.5 + R() * 0.5})`;
    const s = R() < 0.85 ? 1 : 2;
    g.fillRect(Math.floor(R() * size), Math.floor(R() * size), s, s);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
