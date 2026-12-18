import * as THREE from 'three';

// 단계 1용 임시 동물: 둥근 도형만으로 만든 귀여운 형태.
// 단계 5에서 동물 모델 생성기(종 특징 + 액세서리)로 바꾼다.

const EAR = {
  rabbit: 'long', fox: 'pointy', wolf: 'pointy', cat: 'pointy', tiger: 'round', lion: 'round',
  bear: 'round', panda: 'round', polar_bear: 'round', raccoon: 'pointy', otter: 'small', pig: 'floppy',
  puppy: 'floppy', deer: 'pointy', camel: 'small', zebra: 'pointy', squirrel: 'pointy',
  penguin: 'none', frog: 'none', duck: 'none',
};
const BEAK = new Set(['penguin', 'duck']);

export function makePlaceholderAnimal(animal, scale = 1, opts = {}) {
  const g = new THREE.Group();
  const body = new THREE.Color(animal.color);
  const belly = body.clone().lerp(new THREE.Color('#ffffff'), 0.55);
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
  const mBody = lam(body), mBelly = lam(belly), mDark = lam('#2a2320'), mWhite = lam('#ffffff');

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.36, 0.34, 8, 20), mBody);
  torso.position.y = 0.55;
  torso.castShadow = true;
  g.add(torso);
  const tummy = new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 14), mBelly);
  tummy.position.set(0, 0.5, 0.17);
  tummy.scale.set(1, 1.15, 0.6);
  g.add(tummy);

  const head = new THREE.Group();
  head.position.set(0, 1.12, 0.05);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.36, 24, 18), mBody);
  skull.castShadow = true;
  head.add(skull);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), mBelly);
  muzzle.position.set(0, -0.08, 0.28);
  muzzle.scale.set(1.2, 0.85, 0.8);
  head.add(muzzle);
  // 큰 눈 + 하이라이트
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), mDark);
    eye.position.set(sx * 0.14, 0.05, 0.31);
    head.add(eye);
    const hi = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 6), mWhite);
    hi.position.set(sx * 0.14 + 0.025, 0.08, 0.375);
    head.add(hi);
  }
  if (BEAK.has(animal.id)) {
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 12), lam('#ff9f1c'));
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, -0.05, 0.42);
    head.add(beak);
  } else {
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), mDark);
    nose.position.set(0, -0.03, 0.42);
    head.add(nose);
  }
  const type = EAR[animal.id] || 'round';
  for (const sx of [-1, 1]) {
    let ear;
    if (type === 'long') {
      ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.42, 6, 12), mBody);
      ear.position.set(sx * 0.14, 0.52, -0.02); ear.rotation.z = -sx * 0.15;
    } else if (type === 'pointy') {
      ear = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.26, 12), mBody);
      ear.position.set(sx * 0.22, 0.33, 0); ear.rotation.z = -sx * 0.35;
    } else if (type === 'round') {
      ear = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10), animal.id === 'panda' ? mDark : mBody);
      ear.position.set(sx * 0.25, 0.27, 0);
    } else if (type === 'floppy') {
      ear = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), mBody);
      ear.scale.set(0.6, 1.3, 0.5);
      ear.position.set(sx * 0.33, 0.05, 0);
    } else if (type === 'small') {
      ear = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), mBody);
      ear.position.set(sx * 0.27, 0.22, 0);
    }
    if (ear) head.add(ear);
  }
  if (opts.helmet) head.add(makeHelmet(opts.helmet));
  g.add(head);

  // 팔 (썰매 손잡이를 잡는 자세)
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.22, 4, 10), mBody);
    arm.position.set(sx * 0.33, 0.62, 0.16);
    arm.rotation.x = -1.0;
    arm.castShadow = true;
    g.add(arm);
  }
  g.scale.setScalar(scale);
  g.userData.head = head;
  return g;
}

/** 레이싱 헬멧 (팀 색 + 흰 줄무늬 + 이마 위로 올린 어두운 바이저). 원점 = 머리 중심, 반지름 약 0.4 */
export function makeHelmet(color) {
  const g = new THREE.Group();
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.4, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 }));
  shell.position.y = 0.02;
  shell.rotation.x = -0.12;
  shell.castShadow = true;
  g.add(shell);
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.035, 8, 32, Math.PI), lam('#ffffff'));
  stripe.rotation.set(0, Math.PI / 2, 0);
  stripe.position.y = 0.02;
  g.add(stripe);
  const visor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.405, 0.405, 0.13, 32, 1, true, -Math.PI * 0.38, Math.PI * 0.76),
    new THREE.MeshPhysicalMaterial({ color: '#16222e', roughness: 0.05, metalness: 0.3, clearcoat: 1, emissive: '#0b2a4a', emissiveIntensity: 0.25, side: THREE.DoubleSide }),
  );
  visor.position.set(0, 0.17, 0.0);
  g.add(visor);
  return g;
}
