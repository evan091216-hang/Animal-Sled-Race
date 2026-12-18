import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { makePlaceholderAnimal, makeHelmet } from './PlaceholderAnimal.js';

// Blender로 만든 동물 모델 (tools/blender/build_animals.py → public/models/animals/<id>.glb).
// 모델이 아직 없는 종은 임시 도형 동물을 쓴다.
// 모델 구성: body / head(목 위치가 원점, 눈·코 포함) + 멀리용 body_lo / head_lo

const templates = new Map();
const crowdGeos = new Map(); // id -> { hi, lo } 관중용 작은 도형
const SKULL_Y = 0.22;   // 목(머리 원점)에서 머리 중심까지
const LOD_DIST = 22;    // 이보다 멀면 단순한 모델

export async function preloadAnimalModels(animals) {
  const loader = new GLTFLoader();
  const base = import.meta.env.BASE_URL;
  await Promise.all(animals.filter((a) => a.model).map(async (a) => {
    try {
      const gltf = await loader.loadAsync(base + a.model);
      const crowd = extractCrowd(gltf.scene);
      if (crowd) crowdGeos.set(a.id, crowd);
      templates.set(a.id, prepare(gltf.scene));
    } catch (e) {
      console.warn(`동물 모델을 불러오지 못해 임시 모델을 씁니다: ${a.id}`, e);
    }
  }));
}

export function hasAnimalModel(id) { return templates.has(id); }

/** 재질을 장면 조명에 맞는 가벼운 재질로 바꾼다: 털은 정점 색 Lambert, 눈·코는 광택 */
function prepare(root) {
  const mats = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.material;
    const key = src.name;
    if (!mats.has(key)) {
      let m;
      // 털: 봉제인형 같은 부드러운 솜털 광택(sheen). 눈: 유리알처럼 투명 코팅. 코·부리: 살짝 광택
      if (key === 'fur') m = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.78, sheen: 0.6, sheenRoughness: 0.45, sheenColor: new THREE.Color('#ffffff') });
      else if (key === 'eye') m = new THREE.MeshPhysicalMaterial({ color: src.color, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.02 });
      else m = new THREE.MeshPhysicalMaterial({ color: src.color, roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.2 });
      m.name = key;
      mats.set(key, m);
    }
    o.material = mats.get(key);
  });
  const get = (n) => root.getObjectByName(n);
  return { body: get('body'), head: get('head'), bodyLo: get('body_lo'), headLo: get('head_lo') };
}

/** 동물 하나 만들기. 결과의 userData.head를 돌리면 고개를 돌린다 */
export function makeAnimal(animal, scale = 1, opts = {}) {
  const t = templates.get(animal.id);
  if (!t) return makePlaceholderAnimal(animal, scale, opts);
  const g = new THREE.Group();
  const bodyLod = new THREE.LOD();
  const body = t.body.clone(), bodyLo = t.bodyLo.clone();
  body.position.set(0, 0, 0); bodyLo.position.set(0, 0, 0);
  body.castShadow = true;
  bodyLod.addLevel(body, 0);
  bodyLod.addLevel(bodyLo, LOD_DIST / scale);
  g.add(bodyLod);

  // 머리: 목 위치의 그룹 안에 LOD를 넣어 고개를 돌려도 두 단계가 같이 돈다
  const head = new THREE.Group();
  head.position.copy(t.head.position);
  const headLod = new THREE.LOD();
  const hHi = t.head.clone(), hLo = t.headLo.clone();
  hHi.position.set(0, 0, 0); hLo.position.set(0, 0, 0);
  hHi.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  headLod.addLevel(hHi, 0);
  headLod.addLevel(hLo, LOD_DIST / scale);
  head.add(headLod);
  if (opts.helmet) {
    const helmet = makeHelmet(opts.helmet);
    helmet.position.y = SKULL_Y;
    helmet.scale.setScalar(1.04);
    head.add(helmet);
  }
  g.add(head);
  g.scale.setScalar(scale);
  g.userData.head = head;
  return g;
}

/** 관중용 도형: 정점 색 + 팔 가중치(aArm, 팔을 흔드는 데 쓴다) */
function extractCrowd(root) {
  const get = (n) => {
    const m = root.getObjectByName(n);
    if (!m) return null;
    const mesh = m.isMesh ? m : m.children.find((c) => c.isMesh);
    if (!mesh) return null;
    const g = mesh.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
    // 색 속성을 Float32로 통일 (BatchedMesh는 모든 도형의 속성 형식이 같아야 한다)
    const c = g.attributes.color;
    if (c && !(c.array instanceof Float32Array)) {
      const out = new Float32Array(c.count * 3);
      for (let i = 0; i < c.count; i++) { out[i * 3] = c.getX(i); out[i * 3 + 1] = c.getY(i); out[i * 3 + 2] = c.getZ(i); }
      g.setAttribute('color', new THREE.BufferAttribute(out, 3));
    } else if (c && c.itemSize === 4) {
      const out = new Float32Array(c.count * 3);
      for (let i = 0; i < c.count; i++) { out[i * 3] = c.getX(i); out[i * 3 + 1] = c.getY(i); out[i * 3 + 2] = c.getZ(i); }
      g.setAttribute('color', new THREE.BufferAttribute(out, 3));
    }
    const pos = g.attributes.position;
    const arm = new Float32Array(pos.count);
    const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    for (let i = 0; i < pos.count; i++) {
      const x = Math.abs(pos.getX(i)), y = pos.getY(i), z = pos.getZ(i);
      arm[i] = ss(0.17, 0.23, x) * ss(0.42, 0.5, y) * (1 - ss(0.82, 0.9, y)) * ss(-0.02, 0.1, z);
    }
    g.setAttribute('aArm', new THREE.BufferAttribute(arm, 1));
    if (!g.index) {
      const idx = new Uint32Array(pos.count); for (let i = 0; i < pos.count; i++) idx[i] = i;
      g.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    return g;
  };
  const hi = get('crowd'), lo = get('crowd_lo');
  return hi && lo ? { hi, lo } : null;
}

export function getCrowdGeometries() { return crowdGeos; }
