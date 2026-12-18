import * as THREE from 'three';

function bannerTexture(text, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 192;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  // 물결 무늬 테두리
  g.fillStyle = 'rgba(255,255,255,0.25)';
  for (let x = 0; x < c.width; x += 64) { g.beginPath(); g.arc(x + 32, 0, 26, 0, Math.PI); g.fill(); g.beginPath(); g.arc(x, c.height, 26, Math.PI, 0); g.fill(); }
  g.fillStyle = fg;
  g.font = 'bold 110px system-ui, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function lineTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 32;
  const g = c.getContext('2d');
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
    g.fillStyle = (i + j) % 2 ? '#2b2b2b' : '#ffffff';
    g.fillRect(i * 16, j * 16, 16, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 출발/도착 아치: 두 기둥 + 둥근 아치 + 현수막 + 바닥 줄무늬 선 */
export function buildGate(course, s, text, colors) {
  const f = course.frameAt(s);
  const hw = f.width / 2 + course.wallOuter + 0.9; // 벽 바깥에 기둥
  const g = new THREE.Group();
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
  const pillarGeo = new THREE.CylinderGeometry(0.6, 0.75, 9, 16);
  for (const side of [-1, 1]) {
    const p = new THREE.Mesh(pillarGeo, lam(colors.pillar));
    p.position.set(side * hw, 4.5, 0);
    p.castShadow = true;
    g.add(p);
    // 기둥 위 공 장식
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.9, 20, 14), lam(colors.accent));
    ball.position.set(side * hw, 9.4, 0);
    g.add(ball);
  }
  const arch = new THREE.Mesh(new THREE.TorusGeometry(hw, 0.45, 12, 48, Math.PI), lam(colors.arch));
  arch.position.y = 9;
  arch.scale.y = 0.35;
  arch.castShadow = true;
  g.add(arch);
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(hw * 1.5, 26), 3.2),
    new THREE.MeshBasicMaterial({ map: bannerTexture(text, colors.banner, '#ffffff'), side: THREE.DoubleSide }),
  );
  banner.position.y = 8.2;
  g.add(banner);
  // 줄줄이 삼각 깃발
  const pennant = new THREE.ConeGeometry(0.35, 0.8, 3);
  const pc = ['#ff6b6b', '#ffd93d', '#4dabf7', '#69db7c', '#f783ac'];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const x = -hw + 2 * hw * t;
    const m = new THREE.Mesh(pennant, lam(pc[i % pc.length]));
    m.position.set(x, 6.2 - Math.sin(t * Math.PI) * 0.5, 0.3);
    m.rotation.x = Math.PI;
    g.add(m);
  }
  // 바닥 선
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(f.width, 1.6),
    new THREE.MeshLambertMaterial({ map: lineTexture() }),
  );
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.06;
  line.receiveShadow = true;
  g.add(line);

  g.position.set(f.x, f.y, f.z);
  // 그룹의 +x가 코스의 오른쪽을 향하게: right = (-tz, tx) → 회전각 = atan2(tx, tz) + π
  g.rotation.y = Math.atan2(f.tx, f.tz) + Math.PI;
  return g;
}
