// Hook tests: feed hook input JSON to the scripts and check block (exit 2) or allow (exit 0). Paths only, no file is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkCommand, checkEdit } from './guard.mjs';
import { editedCodeThisTurn } from './stop-tests.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const run = (script, event) => spawnSync(process.execPath, [path.join(here, script)], {
  input: JSON.stringify(event), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root },
});
const bash = command => run('guard.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: root });

test('printing .env or .dev.vars from the shell is blocked, .env.example and process.env are not', () => {
  for (const c of ['cat .env', 'type .env', 'Get-Content .\\.env', 'head -5 apps/market-studio/.env', 'cat .env.local',
    'cp .env.example .env', 'cat apps/worker/.dev.vars', 'less "C:/repo/.env"', 'grep KEY .env*']) {
    const r = bash(c);
    assert.equal(r.status, 2, c);
    assert.match(r.stderr, /AGENTS\.md/);
  }
  for (const c of ['cat .env.example', 'node -e "console.log(process.env.PORT)"', 'npm start', 'echo $env:PORT', 'ls -a'])
    assert.equal(bash(c).status, 0, c);
});

test('wrangler deploy and remote writes are blocked, --dry-run and --local pass', () => {
  for (const c of ['npx wrangler deploy', 'wrangler deploy --env production', 'cd apps/store && npx wrangler deploy',
    'npx wrangler d1 execute market-studio-db --remote --command "DELETE FROM journal"', 'wrangler secret put STORE_TOKEN',
    'npx wrangler versions deploy', 'wrangler d1 migrations apply market-studio-db --remote',
    'npx wrangler deploy --dry-run && npx wrangler deploy']) {
    const r = bash(c);
    assert.equal(r.status, 2, c);
    assert.match(r.stderr, /사용자 승인/);
  }
  for (const c of ['npx wrangler deploy --dry-run', 'npm run check', 'wrangler dev --local',
    'npx wrangler d1 execute sarah-ai-local --local --file local/seed.sql', 'npx wrangler d1 migrations apply market-studio-db --local'])
    assert.equal(bash(c).status, 0, c);
});

test('running legacy/python-trader is blocked, reading it is not', () => {
  assert.ok(checkCommand('python legacy/python-trader/main.py'));
  assert.ok(checkCommand('cd legacy/python-trader && python main.py'));
  assert.ok(checkCommand('py run_backtest.py', 'C:\\repo\\legacy\\python-trader'));
  assert.equal(checkCommand('cat legacy/python-trader/README.md'), null);
  assert.equal(checkCommand('python -m http.server'), null);
});

test('PowerShell tool commands go through the same check', () => {
  const r = run('guard.mjs', { tool_name: 'PowerShell', tool_input: { command: 'Get-Content .env' }, cwd: root });
  assert.equal(r.status, 2);
});

const write = (file, content) => run('guard.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(root, file), content }, cwd: root });

test('writing broker order APIs into code is blocked', () => {
  for (const content of ["await nh('/krstock/order/v1/cashBuy', body)", "fetch(base+'/gbstock/order/v1/buy')",
    "headers['api-id']='kt10000'", "tr('kt10003',{})", "request('/api/dostk/ordr')",
    "url='/uapi/domestic-stock/v1/trading/order-cash'", "tr_id: 'TTTC0012U'", "'/uapi/overseas-stock/v1/trading/order-rvsecncl'",
    'self.kiwoom.SendOrder("rq", "0101")']) {
    const r = write('apps/market-studio/orders.mjs', content);
    assert.equal(r.status, 2, content);
    assert.match(r.stderr, /주문·정정·취소/);
  }
  assert.ok(checkEdit('Edit', { file_path: path.join(root, 'apps/market-studio/portfolio.mjs'), new_string: "'/krstock/order/v1/cashSell'" }, root));
  assert.ok(checkEdit('MultiEdit', { file_path: path.join(root, 'a.mjs'), edits: [{ new_string: 'x' }, { new_string: "'kt10001'" }] }, root));
});

test('balance and quote lookups, tests and docs are allowed', () => {
  for (const content of ["nh('/n2/acctinfo')", "nh('/krstock/inquiry/v1/balance')", "nh('/gbstock/inquiry/v1/balance')",
    "nh('/krstock/quote/v1/currentPrice')", "KIWOOM_READ_TRS={ka20001:'/api/dostk/sect'}", "'/uapi/domestic-stock/v1/trading/inquire-balance'"])
    assert.equal(write('apps/market-studio/portfolio.mjs', content).status, 0, content);
  assert.equal(write('apps/market-studio/macro.test.mjs', "client.tr('kt10000', {})").status, 0);
  assert.equal(write('docs/notes.md', '주문 경로 /krstock/order/v1/cashBuy 는 쓰지 않는다').status, 0);
  assert.equal(write('.claude/hooks/guard.mjs', "/krstock/order/").status, 0);
});

test('stop hook runs tests only when this turn edited a code file', () => {
  const line = o => JSON.stringify(o);
  const prompt = line({ type: 'user', message: { content: 'fix it' } });
  const edit = f => line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: f } }] } });
  const result = line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } });
  assert.equal(editedCodeThisTurn([prompt, edit('/r/a.mjs'), result].join('\n')), true);
  assert.equal(editedCodeThisTurn([prompt, edit('/r/README.md'), result].join('\n')), false);
  assert.equal(editedCodeThisTurn([prompt, edit('/r/a.mjs'), result, prompt].join('\n')), false);
  assert.equal(run('stop-tests.mjs', { hook_event_name: 'Stop', stop_hook_active: true, transcript_path: 'nope' }).status, 0);
});
