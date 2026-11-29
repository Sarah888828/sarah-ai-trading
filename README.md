# sarah-ai-trading

서로 연결되지 않은 세 부분이 한 저장소에 있습니다. 서로 호출하지 않고, 데이터도 공유하지 않습니다.

| 폴더 | 무엇인가 | 상태 (2026-11-29) |
| --- | --- | --- |
| [`apps/market-studio`](apps/market-studio/README.md) | 나무 PLUG·키움 REST 시세와 나무 잔고를 **조회만** 하는 로컬 대시보드 (Node, 127.0.0.1:8766, 주문 기능 없음) | 지금 실제로 쓰는 부분 |
| [`apps/worker`](apps/worker/local/README.md) | Cloudflare Worker + D1 대시보드 (`sarah-ai-v2`) | 화면은 동작. 잔고·현재가·백테스트는 샘플 값 |
| [`legacy/python-trader`](legacy/python-trader/README.md) | 키움 OpenAPI+ Python 자동매매 (실제 주문 경로 있음) | 실행 불가. 보관만 함 |

결정 근거와 삭제 목록은 [`docs/audit-2026-11-29.md`](docs/audit-2026-11-29.md)에 있습니다.

## 구조

```
apps/
  market-studio/   server.mjs, app.js, index.html, master.json ...
  worker/          src/, static/, migrations/, local/, wrangler.toml, wrangler.local.toml
legacy/
  python-trader/   main.py, kiwoom/, trader/, data/, db/, utils/, backtest/
docs/              감사 보고서
.env.example       루트 .env 키 이름 (Market Studio가 읽음)
package.json       npm workspaces (apps/*)
```

앱마다 자기 폴더와 설정 파일을 가집니다([Cloudflare Workers monorepo 방식](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/)). Cloudflare Workers Builds를 연결한다면 루트 디렉터리를 `apps/worker`로 지정합니다.

## 실행

Node.js 22.13 이상이 필요합니다. 처음 한 번 저장소 루트에서 `npm ci`를 실행합니다.

**Market Studio**

```powershell
cd apps\market-studio
node .\start.mjs                         # 키를 터미널에서 가려 입력
node --env-file=../../.env server.mjs    # 또는 루트 .env 사용 (.env.example 참고)
```

브라우저에서 http://127.0.0.1:8766/ 을 엽니다. 자세한 내용은 [Market Studio README](apps/market-studio/README.md).

**Worker (로컬)**

```powershell
cd apps\worker
npm run db:local    # 로컬 D1 마이그레이션 + 가상 데이터 시드
npm run dev         # http://127.0.0.1:8787/
```

로컬 D1은 `apps/worker/.wrangler/`에 생깁니다. 예전 루트의 `.wrangler/`는 더 이상 쓰지 않으므로 위 명령을 다시 실행해야 합니다.

**쓰기 API 토큰**: `POST/DELETE /api/positions`, `POST /api/trades`는 `Authorization: Bearer <API_TOKEN>` 헤더가 맞을 때만 받습니다. `API_TOKEN`이 없으면 항상 403입니다. 배포 환경은 `apps/worker`에서 `npx wrangler secret put API_TOKEN`, 로컬은 `apps/worker/.dev.vars`에 `API_TOKEN=...`을 사용자가 직접 넣습니다(둘 다 Git에 올리지 않음).

**테스트**: 루트에서 `npm test` (Market Studio 키움 모의 테스트 + Worker 쓰기 인증 테스트).

## 상태와 한계

- Worker의 잔고(10,000,000원 고정), 현재가(매수가와 같음), 수익률(0)은 실제 값이 아닙니다.
- Worker의 백테스트는 내장 30개 봉 샘플에 모든 전략을 같은 파라미터로 돌린 결과입니다. API는 `sample: true`를, 화면은 "샘플·미구현"을 표시합니다. 랜덤 값을 저장하던 야간 cron은 지웠습니다. 다음 배포 때 cron trigger도 사라집니다.
- Python 자동매매는 `config.py`가 없고 코드 오류도 있어 실행되지 않습니다. [legacy README](legacy/python-trader/README.md)에 이유가 있습니다.
- 인증키·토큰·계좌 값은 Git, 로그, 문서에 남기지 않습니다. 시세와 잔고는 조회만 하고 주문 API는 만들지 않습니다(`AGENTS.md`).
