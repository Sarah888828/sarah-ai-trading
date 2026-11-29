# 저장소 규칙

- 구조: `apps/market-studio`(시세 읽기 전용 로컬 대시보드), `apps/worker`(Cloudflare Worker + D1), `legacy/python-trader`(실행 불가, 보관만). 세 부분은 서로 연결되어 있지 않습니다. 자세한 내용은 `README.md`.
- 앱 명령은 각 앱 폴더에서 실행합니다. wrangler 설정의 경로는 toml 파일 기준입니다.
- 인증키, 토큰, 계좌번호를 코드, 커밋, 로그, 문서, 스크린샷에 남기지 않습니다. 루트 `.env`와 `apps/worker/.dev.vars`는 열거나 출력하지 않습니다.
- 시세는 읽기만 합니다. 주문, 계좌, 잔고 API는 사용자가 따로 요청하지 않으면 호출하지 않습니다. `legacy/python-trader`를 실행하지 않습니다(실주문 경로).
- `wrangler deploy`(실제 배포)와 원격 D1 쓰기는 사용자 승인 후에만 합니다. 확인은 `--dry-run`과 `--local`로 합니다.
- 테스트: 루트에서 `npm test`.
