import GUI from 'lil-gui';

/**
 * 주소 끝에 ?debug 를 붙이면 켜진다.
 * FPS, 삼각형 수, 드로우 콜을 보여 주고 물리 수치를 그 자리에서 바꿀 수 있다.
 */
export function setupDebug(game) {
  const info = document.createElement('div');
  info.className = 'debug-info';
  document.body.appendChild(info);

  const gui = new GUI({ title: '조작감 조정 (sled.json base)' });
  gui.close();
  const base = game.sledData.base;
  const ranges = {
    topSpeed: [10, 50, 0.5], accel: [2, 30, 0.5], brake: [2, 40, 0.5], drag: [0, 0.003, 0.0001],
    steerRate: [0.5, 4, 0.05], steerResponse: [2, 30, 0.5], highSpeedSteerLoss: [0, 2, 0.05], cornerSpeedRef: [10, 50, 1],
    grip: [1, 20, 0.25], redirect: [0, 1, 0.01],
    driftYaw: [0.3, 3, 0.05], driftSteerRange: [0, 1, 0.05], driftGripMul: [0.02, 1, 0.01], driftMinSpeed: [0, 20, 0.5],
    slopeGravity: [0, 25, 0.2], airGravity: [5, 40, 0.5], jumpVy: [1, 15, 0.1], airSteerMul: [0, 1, 0.05],
    landingLoss: [0, 0.5, 0.01], collisionLoss: [0, 0.9, 0.01],
    boostDuration: [0.2, 4, 0.1], boostAccel: [0, 40, 0.5], boostTopSpeed: [0, 25, 0.5],
    driftCharge: [0, 2, 0.05], landingCharge: [0, 1, 0.05],
  };
  for (const [k, [a, b, s]] of Object.entries(ranges)) {
    gui.add(base, k, a, b, s).onChange(() => game.applyTeam());
  }
  gui.add({ copy: () => {
    const txt = JSON.stringify(base, null, 2);
    navigator.clipboard?.writeText(txt).then(() => game.hud.toast('수치를 클립보드에 복사했어요'), () => console.log(txt));
  } }, 'copy').name('현재 수치 복사');
  gui.add(game.dynRes, 'enabled').name('자동 해상도');

  return (dt) => {
    const r = game.renderer.info.render;
    const ph = game.physics;
    info.textContent =
      `FPS ${game.dynRes.fps.toFixed(0)} · 해상도 ${(game.dynRes.scale * 100).toFixed(0)}% · 삼각형 ${(r.triangles / 1000).toFixed(0)}k · 드로우 ${r.calls}\n` +
      `s ${game.physics.q.s?.toFixed(1)}m  d ${game.physics.q.d?.toFixed(1)}  지면 ${ph.offTrack ? '코스 밖' : ph.q.surface}  ${ph.grounded ? '지면' : '공중'}${ph.drifting ? ' 드리프트 ' + ph.driftTime.toFixed(1) + 's' : ''}`;
  };
}
