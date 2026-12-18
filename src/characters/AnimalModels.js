import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { makePlaceholderAnimal, makeHelmet } from './PlaceholderAnimal.js';

// Blender로 만든 동물 모델 (tools/blender/build_animals.py → public/models/animals/<id>.glb).
// 모델이 아직 없는 종은 임시 도형 동물을 쓴다.
// 모델 구성: body / head(목 위치가 원점, 눈·코 포함) + 멀리용 body_lo / head_lo

const templates = new Map();
const SKULL_Y = 0.22;   // 목(머리 원점)에서 머리 중심까지
const LOD_DIST = 22;    // 이보다 멀면 단순한 모델

export async function preloadAnimalModels(animals) {
  const loader = new GLTFLoader();
  const base = import.meta.env.BASE_URL;
  await Promise.all(animals.filter((a) => a.model).map(async (a) => {
    try {
      const gltf = await loader.loadAsync(base + a.model);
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
