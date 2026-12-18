# 동물 썰매 레이스 (가칭)

게임 설계는 `docs/DESIGN.md`를 따른다.

## 작업 규칙
- 언어는 JavaScript(ES 모듈), 렌더링은 Three.js, 빌드는 Vite.
- 동물 스탯, 코스, 날씨, 트랙 변형, 중계 대사, 썰매 물리 수치는 코드에 박지 않고 `data/*.json`에 둔다.
- 기존 작품의 캐릭터, 썰매, 경기장, 대사, 음악을 복제하지 않는다. 모든 디자인은 오리지널.
- 외부 에셋(3D 모델, 음성, 음악, 이미지)이 필요하면 임의로 구하지 말고 사용자에게 먼저 요청한다.
- `docs/DESIGN.md`의 "단계별 작업 순서"대로 진행하고, 단계마다 사용자가 직접 해 본 뒤 다음으로 넘어간다.
- 그래픽 품질 예산(4장)을 지킨다. `?debug`로 삼각형 수와 FPS를 확인할 수 있다.

## 명령
- `npm install` 후 `npm run dev` (같은 와이파이의 폰에서도 접속 가능)
- `npm run build` → `dist/`
- main 브랜치에 푸시하면 GitHub Actions가 GitHub Pages로 배포한다.

## 구조 메모
- 코스는 1m 간격 중심선 샘플 + 폭. 모든 위치는 트랙 좌표 (s: 진행 거리, d: 옆 거리). `src/world/Course.js`
- 방향 규칙: forward = (sin yaw, cos yaw), 오른쪽으로 돌면 yaw가 줄어든다.
- 물리는 1/120초 고정 간격. `src/sled/SledPhysics.js`
- 스탯 → 물리 수치: `실제 값 = base + (스탯 - 3) × perStatPoint` (`data/sled.json`, `src/sled/Stats.js`)
