# 저장소 규칙

- 구조: `apps/market-studio`(시세 읽기 전용 로컬 대시보드), `apps/store`(Market Studio 일별 기록용 Worker + D1, API만), `apps/worker`(Cloudflare Worker + D1). Market Studio만 `apps/store`를 호출하고, 나머지는 서로 연결되어 있지 않습니다. 외부 API 키(나무·키움·한투·OpenDART)는 로컬 `.env`에만 두고 Worker·D1·`wrangler.toml`에 넣지 않습니다. `apps/store`의 비밀값은 `STORE_TOKEN` 하나입니다. 자세한 내용은 `README.md`.
- 앱 명령은 각 앱 폴더에서 실행합니다. wrangler 설정의 경로는 toml 파일 기준입니다.
- 인증키, 토큰, 계좌번호를 코드, 커밋, 로그, 문서, 스크린샷에 남기지 않습니다. 루트 `.env`와 `apps/worker/.dev.vars`는 열거나 출력하지 않습니다.
- 시세는 읽기만 합니다. 나무 PLUG **잔고 조회**(계좌 목록 `/n2/acctinfo`, 국내·해외 잔고, 해외 예수금)는 사용자 요청(2026-11-29)으로 Market Studio에서 허용합니다. **주문·정정·취소 API는 코드로 만들지도 호출하지도 않습니다.** 계좌번호는 화면·응답에 끝 4자리만 보이고 `.env`에 넣지 않습니다. 예전 `legacy/python-trader`(키움 실주문 경로)는 2026-12-16 삭제했고 git 기록에서 되살리거나 실행하지 않습니다.
- 실제 키 없이 검증할 때는 `MOCK=1`(가짜 응답)과 8766이 아닌 `PORT`로 Market Studio를 띄웁니다.
- `wrangler deploy`(실제 배포)와 원격 D1 쓰기는 사용자 승인 후에만 합니다. 확인은 `--dry-run`과 `--local`로 합니다.
- 테스트: 루트에서 `npm test`.
- 이 규칙 중 일부는 `.claude/settings.json`과 `.claude/hooks/`가 실제로 막는다.
