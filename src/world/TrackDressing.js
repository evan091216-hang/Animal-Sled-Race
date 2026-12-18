import * as THREE from 'three';

// 트랙 꾸밈: 난간 위 빨강·흰 쿠션, 출발 그리드(8칸)와 번호.

function numberTexture(n) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.font = 'bold 96px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildTrackDressing(course) {
  const group = new THREE.Group();
  group.name = 'trackDressing';
  const st = course.style;
  const colors = (st.railColors || ['#e8453c', '#ffffff']).map((c) => new THREE.Color(c));
  const seg = 2;
  const n = Math.floor(course.length / seg);
  // 쿠션: 둥근 모서리 느낌으로 캡슐을 눕혀서
  const geo = new THREE.CapsuleGeometry(0.28, seg - 0.6, 2, 7);
  geo.rotateX(Math.PI / 2);
  // 50칸(100m)씩 나눠서 화면 밖 구간은 그리지 않게 한다
  const cushionMat = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0 }); // 비닐 쿠션 광택
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  const per = 50;
  for (let k0 = 0; k0 < n; k0 += per) {
    const cnt = Math.min(per, n - k0);
    const cushions = new THREE.InstancedMesh(geo, cushionMat, cnt * 2);
    let i = 0;
    for (let k = k0; k < k0 + cnt; k++) {
      const f = course.frameAt(k * seg + seg / 2);
      qt.setFromAxisAngle(up, Math.atan2(f.tx, f.tz));
      for (const side of [-1, 1]) {
        const d = side * (f.width / 2 + st.bankWidth + st.railWidth / 2);
        ps.set(f.x + f.rx * d, f.y + st.bankHeight + st.railHeight + 0.22, f.z + f.rz * d);
        cushions.setMatrixAt(i, m4.compose(ps, qt, sc));
        cushions.setColorAt(i, colors[k % colors.length]);
        i++;
      }
    }
    cushions.receiveShadow = true; // 그림자는 드리우지 않는다 (작고 많아서 비싸다)
    cushions.computeBoundingSphere();
    group.add(cushions);
  }

  // 출발 그리드: 2열 4행 칸, 번호
  const grid = course.def.startGrid;
  const slots = [];
  if (grid) {
    const lineMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 });
    let num = 1;
    for (let r = grid.rows - 1; r >= 0; r--) {
      for (let c = 0; c < grid.cols; c++) {
        // 두 열은 앞뒤로 반 칸 엇갈린다
        const s = grid.firstRowS + r * grid.spacing - c * grid.spacing * 0.5;
        const f = course.frameAt(s);
        const d = (c === 0 ? -1 : 1) * f.width * 0.22;
        const yaw = Math.atan2(f.tx, f.tz);
        const box = new THREE.Group();
        box.position.set(f.x + f.rx * d, f.y + 0.04, f.z + f.rz * d);
        box.rotation.y = yaw;
        const w = 3.2, l = 5.2, t = 0.18;
        for (const [x, z, sx, sz] of [[0, l / 2, w, t], [-w / 2, 0, t, l], [w / 2, 0, t, l]]) {
          const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), lineMat);
          m.rotation.x = -Math.PI / 2;
          m.position.set(x, 0, z);
          box.add(m);
        }
        const label = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: numberTexture(num), transparent: true }));
        label.rotation.x = -Math.PI / 2;
        label.rotation.z = Math.PI;
        label.position.set(0, 0.01, l / 2 + 1.1);
        box.add(label);
        group.add(box);
        slots.push({ number: num, s, d });
        num++;
      }
    }
  }
  return { group, slots };
}
