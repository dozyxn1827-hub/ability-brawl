# 듀얼 포인트 — 1대1 브라우저 FPS

친구와 각자 컴퓨터에서 1대1로 붙는 3D FPS입니다. 추가 설치 없이 Node 서버 하나로 돌아갑니다.

- 맵 4종(40×28m, 엄폐물 촘촘): 항구 야드 · 도시 골목 · 정글 유적 · 저택 안 (랜덤 가능)
- 블록 캐릭터 꾸미기: 피부·상의·하의 색, 모자, 얼굴 — 상대에게도 내 모습이 보여요
- 무기 12종: 소총 3 · 저격 3 · 근접 3 · 투척 3
- 방 만들기 → 4글자 코드 → 친구가 입력하면 시작, 먼저 5라운드 승리

## Render에 올리기
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/dozyxn1827-hub/ability-brawl/tree/duel-point)

이 브랜치(`duel-point`)는 능력 난투(`main`)와 따로 있는 1대1 FPS 게임입니다.
이 저장소에는 `render.yaml`이 있어서 Render가 설정을 자동으로 읽습니다.
- 지역: 싱가포르 (한국에서 핑이 가장 낮은 Render 지역)
- 무료 서버는 한동안 안 쓰면 잠들어서 첫 접속에 30~60초 걸릴 수 있어요.

## 친구와 연결이 안 될 때
서버 주소 뒤에 `/check` 를 붙여 열면(예: `https://duel-point.onrender.com/check`) 실시간 연결이 되는지 바로 알려 줘요.

## 내 컴퓨터에서 실행
```
node server.js
```
→ http://localhost:3000

## 숫자 바꾸기
- `server.js` 맨 위: `WIN`(승리 점수), `ROUND_SEC`(라운드 시간)
- `public/index.html` 안: `const GUNS = [`(무기 성능), `kick`(반동)
