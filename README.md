# sarah-ai-trading

두 부분과 Market Studio용 기록 저장소가 한 저장소에 있습니다. Market Studio만 기록 저장소(`apps/store`)를 호출하고, 나머지는 서로 호출하지 않습니다.

| 폴더 | 무엇인가 | 상태 (2026-11-29) |
| --- | --- | --- |
| [`apps/market-studio`](apps/market-studio/README.md) | 나무 PLUG·키움 REST 시세와 나무 잔고를 **조회만** 하는 로컬 대시보드 (Node, 127.0.0.1:8766, 주문 기능 없음) | 지금 실제로 쓰는 부분 |
| [`apps/store`](#기록-저장소-appsstore) | Market Studio의 일별 기록(시세 지표, 재무, 업종, 총자산·종목별 평가)을 받는 Cloudflare Worker + D1 (`market-studio-store`, `market-studio-db`). API만 있음 | 코드 완료, 배포 전 |
| [`apps/worker`](apps/worker/local/README.md) | Cloudflare Worker + D1 대시보드 (`sarah-ai-v2`) | 화면은 동작. 잔고·현재가·백테스트는 샘플 값 |

결정 근거와 삭제 목록은 [`docs/audit-2026-11-29.md`](docs/audit-2026-11-29.md)에 있습니다.

## 구조

```
apps/
  market-studio/   server.mjs, app.js, index.html, master.json ...
  store/           src/, migrations/, test/, wrangler.toml (market-studio-store)
  worker/          src/, static/, migrations/, local/, wrangler.toml, wrangler.local.toml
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

**휴대폰에서 보기 (Tailscale)**

서버는 계속 `127.0.0.1`에만 열고, 같은 tailnet 기기에는 `tailscale serve`가 HTTPS로 전달합니다. Funnel(인터넷 공개)은 쓰지 않습니다.

```powershell
tailscale serve --bg --https=443 http://127.0.0.1:8766
tailscale funnel status    # 공개가 꺼져 있는지 확인
```

루트 `.env`에 `TS_HOSTNAME`(이 PC의 ts.net 이름)과 `TS_ALLOWED_LOGIN`(들어올 수 있는 Tailscale 로그인 하나)을 넣고 서버를 다시 시작합니다. ts.net 주소로 온 요청은 `tailscale serve`가 붙이는 `Tailscale-User-Login` 헤더가 이 값과 같을 때만 통과하고, 없거나 다르면 403입니다(`apps/market-studio/access.mjs`). 둘 중 하나라도 비어 있으면 예전처럼 `127.0.0.1`에서만 열립니다. 서버는 PC를 재부팅하면 위 Market Studio 명령으로 다시 실행해야 합니다.

**Worker (로컬)**

```powershell
cd apps\worker
npm run db:local    # 로컬 D1 마이그레이션 + 가상 데이터 시드
npm run dev         # http://127.0.0.1:8787/
```

로컬 D1은 `apps/worker/.wrangler/`에 생깁니다. 예전 루트의 `.wrangler/`는 더 이상 쓰지 않으므로 위 명령을 다시 실행해야 합니다.

**API 토큰**: `POST/DELETE /api/positions`, `POST /api/trades`와 보유종목·거래내역·투자금 조회(`GET /api/positions`, `/api/trades`, `/api/account`)는 `Authorization: Bearer <API_TOKEN>` 헤더가 맞을 때만 받고, 이 조회 응답에는 CORS 헤더가 없어 다른 사이트가 읽지 못합니다(2026-12-16). 대시보드는 이 화면을 열 때 토큰을 한 번 묻고 그 탭의 sessionStorage에만 둡니다. `API_TOKEN`이 없으면 항상 403입니다. 배포 환경은 `apps/worker`에서 `npx wrangler secret put API_TOKEN`, 로컬은 `apps/worker/.dev.vars`에 `API_TOKEN=...`을 사용자가 직접 넣습니다(둘 다 Git에 올리지 않음).

**테스트**: 루트에서 `npm test` (Market Studio 모의 테스트, Tailscale 접속 판정, 기록 저장소 인증·업서트·계좌번호 미저장, Worker 쓰기·조회 인증, 공시가 OpenDART로만 가는지, 부수효과 GET 차단).

## 기록 저장소 (apps/store)

Market Studio가 모은 값을 날짜별로 쌓는 API 전용 Worker입니다. 수집은 지금처럼 PC 서버가 하고, Worker는 받은 값을 D1에 저장하고 돌려주기만 합니다.

- **외부 API 키는 로컬 `.env`에만 둡니다. 예외는 없습니다.** 나무·키움·한투·OpenDART 키는 Worker 코드, `wrangler.toml`, Worker 비밀값, D1, 로그, 커밋 어디에도 가지 않습니다. Worker의 비밀값은 `STORE_TOKEN` 하나뿐입니다.
- 모든 경로는 `Authorization: Bearer <STORE_TOKEN>`이 맞아야 하고, 아니면 401입니다(비교는 `apps/worker/src/auth.js`의 타이밍 안전 비교를 공유). CORS 헤더와 정적 화면은 없습니다.
- 계좌번호는 저장하지 않습니다. 테이블에 해당 열이 없고, 요청에 섞여 온 필드는 버립니다(`apps/store/src/tables.js`에 적힌 열만 씀). 잔고는 그날 합계와 종목별 평가만 남기고, 두 계좌에 같은 종목이 있으면 한 행으로 합칩니다.
- 테이블: `quotes_daily`, `fundamentals`, `sectors`, `portfolio_daily`, `holdings_daily` (`apps/store/migrations/`). 쓰기 한 번에 최대 500행이고 D1 batch 하나로 넣습니다.
- API: `POST /v1/quotes`, `/v1/fundamentals`, `/v1/sectors`, `/v1/portfolio`, `GET /v1/portfolio/history?days=90`, `GET /v1/quotes?code=005930&days=60`.

**Market Studio 연동**: 루트 `.env`에 `STORE_URL`과 `STORE_TOKEN`이 있을 때만 씁니다. 없으면 예전과 똑같이 동작합니다. 저장소가 응답하지 않아도 화면은 그대로이고, 내 자산 탭의 "자산 추이" 카드에 상태 한 줄만 나옵니다.
- 전 종목 수집: 200종목씩(남은 것은 30초 뒤) `quotes_daily`로 보냅니다.
- 내 자산: 잔고 조회에 성공할 때마다 그날 `portfolio_daily`·`holdings_daily` 행을 덮어씁니다.
- `update-fundamentals.mjs`, `update-sectors.mjs`: 파일을 만든 뒤 보냅니다. 실패해도 파일은 남습니다.
- 자산 추이 카드는 로컬 서버의 `/api/history`가 저장소를 대신 읽어 그립니다. 토큰은 브라우저로 가지 않습니다.
- `MOCK=1`일 때는 `http://127.0.0.1`·`localhost` 저장소에만 씁니다. 가짜 값이 배포된 저장소로 가지 않습니다.

**로컬 확인**

```powershell
cd apps\store
npm run db:local                                    # 로컬 D1 마이그레이션 (.wrangler/)
npx wrangler dev --local --var STORE_TOKEN:local-test-only   # http://127.0.0.1:8788/
```

다른 창에서 `MOCK=1`, `PORT=8793`, `STORE_URL=http://127.0.0.1:8788`, `STORE_TOKEN=local-test-only`로 Market Studio를 띄우면 화면까지 확인할 수 있습니다.

**배포 순서 (사용자 승인 후, `apps/store`에서)**

1. `npx wrangler d1 create market-studio-db` → 출력된 `database_id`를 `wrangler.toml`의 자리표시자(`00000000-…-000000000023`) 대신 넣습니다.
2. `npx wrangler d1 migrations apply market-studio-db --remote`
3. 토큰: 무작위 32바이트를 만들어 화면에 출력하지 않고 `npx wrangler secret put STORE_TOKEN`과 루트 `.env`의 `STORE_TOKEN`에 넣습니다. `STORE_URL`(배포된 workers.dev 주소)도 `.env`에 넣습니다.
4. `npx wrangler deploy` (먼저 `npm run check`로 dry-run)
5. Market Studio 서버를 다시 시작합니다.

## 상태와 한계

- Worker의 잔고(10,000,000원 고정), 현재가(매수가와 같음), 수익률(0)은 실제 값이 아닙니다.
- Worker의 백테스트는 내장 30개 봉 샘플에 모든 전략을 같은 파라미터로 돌린 결과입니다. API는 `sample: true`를, 화면은 "샘플·미구현"을 표시합니다. 랜덤 값을 저장하던 야간 cron은 지웠습니다. 다음 배포 때 cron trigger도 사라집니다.
- 예전 Python 자동매매(`legacy/python-trader`, 키움 실주문 경로와 계좌번호를 가리지 않는 로그가 있었음)는 2026-12-16 보안 점검 후 저장소에서 삭제했습니다. git 기록에만 남아 있고 되살리지 않습니다.
- 인증키·토큰·계좌 값은 Git, 로그, 문서에 남기지 않습니다. 시세와 잔고는 조회만 하고 주문 API는 만들지 않습니다(`AGENTS.md`).
