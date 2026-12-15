# Windows 로컬 대시보드

Node.js와 npm이 필요합니다. 패키지는 저장소 루트에서 한 번 설치하고, 나머지 명령은 PowerShell에서 `apps\worker` 폴더로 이동한 다음 실행합니다.

```powershell
npm.cmd ci                # 저장소 루트에서
cd apps\worker
npx.cmd wrangler d1 migrations apply sarah-ai-local --local --config wrangler.local.toml
npx.cmd wrangler d1 execute sarah-ai-local --local --config wrangler.local.toml --file local/seed.sql
npx.cmd wrangler dev --local --config wrangler.local.toml
```

브라우저에서 http://127.0.0.1:8787/ 을 엽니다. 종료하려면 서버를 실행한 터미널에서 Ctrl+C를 누릅니다. 초기화 명령은 로컬 D1(`apps\worker\.wrangler\`)에만 적용되며, 시드에는 가상 데이터가 들어 있습니다. 계좌 잔고와 현재가도 실제 증권사 데이터가 아닙니다. 백테스트도 내장 샘플 데이터를 사용합니다. 로컬 대시보드에는 증권사 계정이나 비밀키가 필요하지 않습니다.

이 서버는 Python 자동매매 프로그램을 실행하지 않습니다. 예전 `legacy/python-trader`(키움 실주문 경로)는 2026-12-16 저장소에서 삭제했습니다.
