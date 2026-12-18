// 동물 스탯(1~5) → 썰매 물리 수치.
// 실제 값 = base + (스탯 - 3) x perStatPoint (data/sled.json)

export const STAT_KEYS = ['speed', 'accel', 'handling', 'cornering', 'stability'];
export const STAT_NAMES = { speed: '속도', accel: '가속', handling: '조향', cornering: '코너링', stability: '안정' };

/** 조종수 변형의 보정(+1, 최대 5)을 더한 최종 스탯 */
export function teamStats(animal, driverVariantIndex, bonusAmount = 1) {
  const s = { ...animal.stats };
  const v = animal.variants[driverVariantIndex];
  if (v) s[v.driverBonus] = Math.min(5, s[v.driverBonus] + bonusAmount);
  return s;
}

export function physicsParams(sledData, stats, passive) {
  const p = structuredClone(sledData.base);
  for (const key of STAT_KEYS) {
    const per = sledData.perStatPoint[key] || {};
    const delta = (stats[key] ?? 3) - 3;
    for (const [param, amount] of Object.entries(per)) p[param] += delta * amount;
  }
  // 단계 1에서 바로 체감되는 보조 보너스 스킬만 적용 (나머지는 해당 시스템이 생길 때)
  const e = passive?.effect || {};
  if (e.jumpHeightMul) p.jumpVy *= Math.sqrt(e.jumpHeightMul);
  if (e.collisionLossMul) p.collisionLoss *= e.collisionLossMul;
  if (e.landingLossMul) p.landingLoss *= e.landingLossMul;
  if (e.driftChargeMul) p.driftCharge *= e.driftChargeMul;
  if (e.boostSlotsBonus) p.boostSlots += e.boostSlotsBonus;
  if (e.airTimeMul) p.airGravity /= e.airTimeMul;
  if (e.driftLossMul) p.driftLossMul = e.driftLossMul;
  if (e.startAccelMul) { p.startAccelMul = e.startAccelMul; p.startAccelTime = e.durationSeconds ?? 5; }
  if (e.cruiseTopSpeedMul) { p.cruiseTopSpeedMul = e.cruiseTopSpeedMul; p.cruiseHold = e.holdSeconds ?? 3; }
  if (e.recoverRateMul) p.recoverRateMul = e.recoverRateMul;
  if (e.chargeJumpMaxMul) p.chargeJumpMaxMul = e.chargeJumpMaxMul;
  return p;
}

/** 이번 단계에서 실제로 작동하는 보조 스킬인지 (HUD 안내용) */
export const PASSIVES_ACTIVE_IN_STAGE1 = new Set([
  'hop', 'sturdy', 'soft_landing', 'happy_tail', 'acorn_stash', 'wind_ride', 'light_curve',
  'royal_start', 'endurance', 'easy_recover', 'power_jump',
]);
