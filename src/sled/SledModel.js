import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { makeAnimal } from '../characters/AnimalModels.js';

// Blender로 만든 썰매 모델 (tools/blender/build_sled.py → public/models/sled/racer.glb)
let sledTemplate = null;
export async function preloadSledModel() {
  try {
    const gltf = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'models/sled/racer.glb');
    sledTemplate = gltf.scene;
  } catch (e) {
    console.warn('썰매 모델을 불러오지 못해 단순한 썰매를 씁니다', e);
  }
}

function numberTexture(n, color) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
  g.strokeStyle = color; g.lineWidth = 10; g.beginPath(); g.arc(64, 64, 54, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#1f2833';
  g.font = 'bold 72px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * 레이싱 머신형 썰매 (오리지널 디자인). 앞이 +z.
 * 강철 날(러너) 2개 위에 유선형 차체, 2인승 좌석, 앞 범퍼와 번호판, 뒤 부스터 분사구 2개, 뒷날개.
 */
export function makeRacingSled(teamColor = '#ff7a59', number = 1) {
  return sledTemplate ? makeModelSled(teamColor, number) : makeSimpleSled(teamColor, number);
}

/** Blender 모델 썰매: 재질 이름에 따라 팀 색·광택 재질을 끼우고, 번호판과 부스터 불꽃을 붙인다 */
function makeModelSled(teamColor, number) {
  const team = new THREE.Color(teamColor);
  const teamDark = team.clone().multiplyScalar(0.55);
  const white = new THREE.Color('#f7f7f2'), black = new THREE.Color('#1c2229');
  const M = {
    paint: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.06 }),
    paintSolid: new THREE.MeshPhysicalMaterial({ color: team, roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.06 }),
    paintDark: new THREE.MeshPhysicalMaterial({ color: teamDark, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.2 }),
    trim: new THREE.MeshPhysicalMaterial({ color: white, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
    dark: new THREE.MeshStandardMaterial({ color: '#232a33', roughness: 0.6, metalness: 0.15 }),
    chrome: new THREE.MeshStandardMaterial({ color: '#e8eef2', roughness: 0.14, metalness: 1 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff8a3d') }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4cc').multiplyScalar(2.5) }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#d7f1ff', roughness: 0.03, transparent: true, opacity: 0.3, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false }),
  };
  const g = sledTemplate.clone(true);
  const tmp = new THREE.Color();
  g.traverse((o) => {
    if (!o.isMesh) return;
    const name = o.material.name;
    o.material = M[name] || M.dark;
    // 마스크가 없는 도장 부품(뒷날개 등)은 그냥 팀 색
    if (name === 'paint' && !o.geometry.attributes.color) o.material = M.paintSolid;
    o.castShadow = name !== 'glass' && name !== 'glow' && name !== 'lamp';
    o.receiveShadow = true;
    if (name === 'paint' && o.geometry.attributes.color) {
      // 정점 색 마스크(R 흰 줄, G 어두운 띠, B 검정 흡입구)를 팀 색과 섞어 실제 색으로 바꾼다
      o.geometry = o.geometry.clone();
      const src = o.geometry.attributes.color;
      const out = new Float32Array(src.count * 3);
      for (let i = 0; i < src.count; i++) {
        tmp.copy(team).lerp(white, src.getX(i)).lerp(teamDark, src.getY(i)).lerp(black, src.getZ(i));
        out[i * 3] = tmp.r; out[i * 3 + 1] = tmp.g; out[i * 3 + 2] = tmp.b;
      }
      o.geometry.setAttribute('color', new THREE.BufferAttribute(out, 3));
    }
  });
  // 번호판
  const plateMat = new THREE.MeshStandardMaterial({ map: numberTexture(number, teamColor), roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2 });
  const plate = (node, r, face) => {
    const e = g.getObjectByName(node);
    if (!e) return;
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 32), plateMat);
    m.position.copy(e.position);
    m.rotation.set(face.x, face.y, 0);
    g.add(m);
  };
  plate('plate_L', 0.24, { x: 0, y: Math.PI / 2 });
  plate('plate_R', 0.24, { x: 0, y: -Math.PI / 2 });
  plate('plate_nose', 0.17, { x: -1.1, y: 0 });
  // 부스터 불꽃
  const nozzles = [];
  for (const n of ['nozzle_L', 'nozzle_R']) {
    const e = g.getObjectByName(n);
    if (!e) continue;
    // 바깥 주황 불꽃 + 안쪽 하얗게 달아오른 심지 (가산 혼합으로 블룸이 잘 먹는다)
    const flame = new THREE.Group();
    const cone = (r, h, col, k, op) => {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 16, 1, true),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(k), transparent: true, opacity: op,
          depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      m.position.y = h / 2 - 0.6; // 넓은 쪽이 분사구에 붙고, 뾰족한 끝이 뒤로 간다
      flame.add(m);
    };
    cone(0.2, 1.9, '#ff7a2a', 2.5, 0.55);
    cone(0.11, 1.1, '#fff4c8', 5, 0.9);
    flame.rotation.x = -Math.PI / 2;
    flame.position.copy(e.position).add(new THREE.Vector3(0, 0, -0.6));
    flame.visible = false;
    g.add(flame);
    nozzles.push({ core: { material: M.glow }, flame });
  }
  g.userData.nozzles = nozzles;
  const seat = (n, fb) => { const e = g.getObjectByName(n); return e ? e.position.clone() : fb; };
  g.userData.seats = { front: seat('seat_front_pos', new THREE.Vector3(0, 0.86, 0.34)), rear: seat('seat_rear_pos', new THREE.Vector3(0, 0.86, -0.62)) };
  return g;
}

function makeSimpleSled(teamColor = '#ff7a59', number = 1) {
  const g = new THREE.Group();
  const team = new THREE.Color(teamColor);
  // 자동차 도장처럼 투명 코팅이 있는 광택 재질
  const mTeam = new THREE.MeshPhysicalMaterial({ color: team, roughness: 0.38, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08 });
  const mTeamDark = new THREE.MeshPhysicalMaterial({ color: team.clone().multiplyScalar(0.62), roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.2 });
  const mWhite = new THREE.MeshPhysicalMaterial({ color: '#f7f7f4', roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
  const mSteel = new THREE.MeshStandardMaterial({ color: '#dfe6ec', roughness: 0.18, metalness: 1 });
  const mDark = new THREE.MeshStandardMaterial({ color: '#2a323b', roughness: 0.55, metalness: 0.2 });
  const glow = new THREE.MeshBasicMaterial({ color: '#ff9b3d', toneMapped: false });

  // 날(러너): 앞이 말려 올라간 강철 날
  for (const sx of [-0.68, 0.68]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx, 0.07, -1.7), new THREE.Vector3(sx, 0.05, -0.8), new THREE.Vector3(sx, 0.05, 0.9),
      new THREE.Vector3(sx, 0.14, 1.6), new THREE.Vector3(sx, 0.48, 1.95), new THREE.Vector3(sx, 0.72, 1.82),
    ]);
    const runner = new THREE.Mesh(new THREE.TubeGeometry(curve, 56, 0.06, 10), mSteel);
    runner.castShadow = true;
    g.add(runner);
    for (const z of [-1.2, 0.1, 1.15]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.34, 8), mDark);
      strut.position.set(sx * 0.92, 0.22, z);
      strut.rotation.z = sx > 0 ? 0.35 : -0.35;
      g.add(strut);
    }
  }

  // 차체: 회전체로 만든 유선형 몸통을 눕힌다
  const prof = [];
  const L = 3.6;
  for (let i = 0; i <= 24; i++) {
    const t = i / 24; // 0 = 뒤, 1 = 앞
    const r = Math.sin(Math.PI * Math.pow(t, 0.85)) * 0.62 * (t < 0.12 ? 0.75 + t * 2 : 1);
    prof.push(new THREE.Vector2(Math.max(0.001, r), (t - 0.5) * L));
  }
  const bodyGeo = new THREE.LatheGeometry(prof, 32);
  bodyGeo.rotateX(Math.PI / 2); // y축 → z축 (앞이 +z)
  bodyGeo.scale(1.2, 0.62, 1);
  const body = new THREE.Mesh(bodyGeo, mTeam);
  body.position.set(0, 0.55, 0);
  body.castShadow = true; body.receiveShadow = true;
  g.add(body);
  // 아래 받침 (어두운 색)
  const belly = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 2.4, 6, 16), mTeamDark);
  belly.rotation.x = Math.PI / 2;
  belly.scale.set(1.5, 1, 0.5);
  belly.position.set(0, 0.34, -0.05);
  g.add(belly);
  // 가운데 흰 줄
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 3.1, 1, 1, 8), mWhite);
  stripe.position.set(0, 0.93, 0.05);
  g.add(stripe);

  // 좌석 2개 (조종수 앞, 동료 뒤)
  for (const z of [0.38, -0.62]) {
    const seat = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 10, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), mDark);
    seat.scale.set(1, 0.7, 1.05);
    seat.position.set(0, 0.98, z);
    g.add(seat);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.05, 8, 28), mWhite);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(0, 0.98, z);
    g.add(rim);
  }
  // 앞 유리 (바람막이)
  const shield = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 0.34, 20, 1, true, -Math.PI * 0.42, Math.PI * 0.84),
    new THREE.MeshPhysicalMaterial({ color: '#cfeeff', roughness: 0.05, transparent: true, opacity: 0.35, side: THREE.DoubleSide, clearcoat: 1 }),
  );
  shield.position.set(0, 1.12, 0.62);
  shield.rotation.x = -0.35;
  g.add(shield);

  // 앞 범퍼 + 번호판
  const bumper = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 1.1, 4, 12), mWhite);
  bumper.rotation.z = Math.PI / 2;
  bumper.position.set(0, 0.42, 1.78);
  g.add(bumper);
  const plateMat = new THREE.MeshBasicMaterial({ map: numberTexture(number, teamColor) });
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.CircleGeometry(0.28, 24), plateMat);
    plate.position.set(side * 0.735, 0.6, 0.35);
    plate.rotation.y = side * Math.PI / 2;
    g.add(plate);
  }
  const nosePlate = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24), plateMat);
  nosePlate.position.set(0, 0.78, 1.55);
  nosePlate.rotation.x = -0.9;
  g.add(nosePlate);
  // 전조등
  for (const sx of [-0.38, 0.38]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), new THREE.MeshBasicMaterial({ color: '#fff6c8' }));
    lamp.position.set(sx, 0.62, 1.62);
    g.add(lamp);
  }

  // 옆 날개
  for (const sx of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.9, 1, 1, 2), mTeamDark);
    fin.position.set(sx * 0.82, 0.55, -0.6);
    fin.rotation.z = sx * -0.25;
    g.add(fin);
  }

  // 뒤 부스터 분사구 2개 (부스터를 쓰면 안쪽이 빛난다)
  const nozzles = [];
  for (const sx of [-0.3, 0.3]) {
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.7, 18, 1, true), mSteel);
    can.rotation.x = Math.PI / 2;
    can.position.set(sx, 0.74, -1.75);
    can.material = mSteel;
    g.add(can);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.04, 8, 20), mSteel);
    ring.position.set(sx, 0.74, -2.1);
    g.add(ring);
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.16, 18), glow.clone());
    core.position.set(sx, 0.74, -2.08);
    core.rotation.y = Math.PI;
    g.add(core);
    // 불꽃 (부스터 때만 보임)
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.1, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.85, toneMapped: false }));
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(sx, 0.74, -2.65);
    flame.visible = false;
    g.add(flame);
    nozzles.push({ core, flame });
  }
  // 뒷날개
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.42, 4, 1, 1), mTeam);
  wing.position.set(0, 1.3, -1.45);
  wing.rotation.x = 0.12;
  wing.castShadow = true;
  g.add(wing);
  for (const sx of [-0.55, 0.55]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.2), mDark);
    post.position.set(sx, 1.08, -1.45);
    g.add(post);
    const end = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.26, 0.42), mTeamDark);
    end.position.set(sx * 1.55, 1.3, -1.45);
    g.add(end);
  }
  g.userData.nozzles = nozzles;
  return g;
}

export class SledView {
  constructor(driverAnimal, companionAnimal) {
    this.root = new THREE.Group();
    this.body = new THREE.Group(); // 기울기·흔들림용
    this.root.add(this.body);
    this.setRiders(driverAnimal, companionAnimal);
    this.lean = 0; this.pitch = 0; this.roll = 0; this.bob = 0; this.visualDrift = 0;
  }

  setRiders(driverAnimal, companionAnimal) {
    const team = driverAnimal.team || { color: '#ff7a59', number: 1 };
    if (this.sled) this.body.remove(this.sled);
    this.sled = makeRacingSled(team.color, team.number);
    this.body.add(this.sled);
    if (this.driver) this.body.remove(this.driver);
    if (this.companion) this.body.remove(this.companion);
    this.driver = makeAnimal(driverAnimal, 0.8, { helmet: team.color });
    const seats = this.sled.userData.seats;
    this.seatY = seats ? seats.front.y - 0.3 : 0.78; // 좌석 구멍 안에 허리까지 들어가 앉는다
    this.driver.position.set(0, this.seatY, seats ? seats.front.z : 0.38);
    this.companion = makeAnimal(companionAnimal, 0.76, { helmet: team.color });
    this.companion.position.set(0, this.seatY, seats ? seats.rear.z : -0.62);
    this.body.add(this.driver, this.companion);
    this.root.traverse((o) => { if (o.isMesh && !o.material.transparent) o.castShadow = true; });
  }

  /** 실시간 그림자를 끈 품질(모바일)에서도 썰매가 땅에 붙어 보이도록 둥근 그림자를 깐다 */
  addBlobShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, 'rgba(40,60,80,0.55)'); gr.addColorStop(1, 'rgba(40,60,80,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 4.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.05;
    m.renderOrder = 1;
    this.blob = m;
    this.root.add(m);
  }

  /** 물리 상태를 화면에 반영 */
  update(ph, dt, time) {
    this.root.position.set(ph.x, ph.y, ph.z);
    const fx = Math.sin(ph.yaw), fz = Math.cos(ph.yaw), rx = -fz, rz = fx;
    const k = 1 - Math.exp(-10 * dt);
    // 지면 기울기에 맞춰 앞뒤로 숙이기, 뱅크에서는 옆으로 눕기
    const slopeF = ph.grounded ? ((ph.slopeX || 0) * fx + (ph.slopeZ || 0) * fz) : this.pitch;
    const slopeR = ph.grounded ? ((ph.slopeX || 0) * rx + (ph.slopeZ || 0) * rz) : this.roll * 0.9;
    this.pitch += (slopeF - this.pitch) * k;
    this.roll += (slopeR - this.roll) * k;
    const targetLean = THREE.MathUtils.clamp(ph.yawRate * ph.speed * 0.012, -0.35, 0.35);
    this.lean += (targetLean - this.lean) * k;
    const targetDrift = ph.drifting ? ph.driftDir * 0.38 : 0;
    this.visualDrift += (targetDrift - this.visualDrift) * (1 - Math.exp(-6 * dt));

    this.root.rotation.order = 'YXZ';
    this.root.rotation.y = ph.yaw - this.visualDrift;
    this.root.rotation.x = -Math.atan(this.pitch);
    // 오른쪽이 높으면(slopeR > 0) 왼쪽으로 기운다: 로컬 +x가 왼쪽이므로 z 회전은 -atan
    this.root.rotation.z = this.lean - Math.atan(this.roll);

    const sp = Math.min(1, ph.speed / 25);
    this.bob = Math.sin(time * 14) * 0.02 * sp + (ph.grounded ? 0 : 0.05);
    this.driver.position.y = this.seatY + this.bob;
    this.companion.position.y = this.seatY + Math.sin(time * 14 + 1.3) * 0.02 * sp;
    this.driver.rotation.z = -this.lean * 0.6;
    this.companion.rotation.z = -this.lean * 0.8;
    const hd = this.driver.userData.head;
    if (hd) hd.rotation.y = -ph.steer * 0.35;

    if (this.blob) this.blob.material.opacity = ph.grounded ? 1 : 0.5;
    // 부스터 분사구
    const boosting = ph.boostTime > 0;
    for (const n of this.sled.userData.nozzles) {
      n.flame.visible = boosting;
      if (boosting) { const s = 0.85 + Math.random() * 0.4; n.flame.scale.set(1, s, 1); }
      n.core.material.color.set(boosting ? '#ffe08a' : '#ff8a3d');
      if (boosting) n.core.material.color.multiplyScalar(4); // 부스터 중에는 번쩍 (블룸)
    }
  }
}
