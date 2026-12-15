import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessAllowed, ownOrigin } from './access.mjs';

const cfg = {port: 8766, tsHost: 'pc.tail1234.ts.net', allowedLogin: 'me@example.com'};

test('loopback Hosts pass as before, other Hosts never do', () => {
  assert.equal(accessAllowed({host: '127.0.0.1:8766'}, cfg), true);
  assert.equal(accessAllowed({host: 'localhost:8766'}, cfg), true);
  assert.equal(accessAllowed({host: '127.0.0.1:8767'}, cfg), false);
  assert.equal(accessAllowed({host: 'evil.example', 'tailscale-user-login': 'me@example.com'}, cfg), false);
  assert.equal(accessAllowed({}, cfg), false);
});

test('the ts.net Host passes only for the allowed Tailscale login', () => {
  assert.equal(accessAllowed({host: cfg.tsHost}, cfg), false); // no header
  assert.equal(accessAllowed({host: cfg.tsHost, 'tailscale-user-login': 'other@example.com'}, cfg), false);
  assert.equal(accessAllowed({host: cfg.tsHost, 'tailscale-user-login': ''}, cfg), false);
  assert.equal(accessAllowed({host: cfg.tsHost, 'tailscale-user-login': 'me@example.com'}, cfg), true);
  assert.equal(accessAllowed({host: cfg.tsHost, 'tailscale-user-login': 'Me@Example.com'}, cfg), true); // logins ignore case
});

test('a proxied request needs the login even when its Host is loopback', () => {
  assert.equal(accessAllowed({host: '127.0.0.1:8766', 'x-forwarded-for': '100.64.0.2'}, cfg), false);
  assert.equal(accessAllowed({host: '127.0.0.1:8766', 'x-forwarded-for': '100.64.0.2', 'tailscale-user-login': 'other@example.com'}, cfg), false);
  assert.equal(accessAllowed({host: '127.0.0.1:8766', 'x-forwarded-for': '100.64.0.2', 'tailscale-user-login': 'me@example.com'}, cfg), true);
  assert.equal(accessAllowed({host: '127.0.0.1:8766', 'tailscale-user-login': 'me@example.com'}, {...cfg, allowedLogin: ''}), false);
});

test('without TS_HOSTNAME or TS_ALLOWED_LOGIN only loopback works', () => {
  for (const c of [{...cfg, tsHost: ''}, {...cfg, allowedLogin: ''}]) {
    assert.equal(accessAllowed({host: cfg.tsHost, 'tailscale-user-login': 'me@example.com'}, c), false);
    assert.equal(accessAllowed({host: '', 'tailscale-user-login': ''}, {...c, tsHost: '', allowedLogin: ''}), false);
    assert.equal(accessAllowed({host: '127.0.0.1:8766'}, c), true);
  }
});

test('the setup origin is https on the ts.net Host', () => {
  assert.equal(ownOrigin(cfg.tsHost, cfg.tsHost), 'https://pc.tail1234.ts.net');
  assert.equal(ownOrigin('127.0.0.1:8766', cfg.tsHost), 'http://127.0.0.1:8766');
});

import { sideEffectGetAllowed, SIDE_EFFECT_GETS } from './access.mjs';

test('side-effecting GETs pass only from our own page, the address bar, or a marked local script', () => {
  const own = 'http://127.0.0.1:8766';
  assert.equal(sideEffectGetAllowed({'sec-fetch-site': 'same-origin'}, own), true);
  assert.equal(sideEffectGetAllowed({'sec-fetch-site': 'none'}, own), true);
  assert.equal(sideEffectGetAllowed({'sec-fetch-site': 'same-site'}, own), false); // e.g. http://localhost:3000
  assert.equal(sideEffectGetAllowed({'sec-fetch-site': 'cross-site'}, own), false);
  assert.equal(sideEffectGetAllowed({'sec-fetch-site': 'same-site', 'x-market-studio': '1'}, own), false);
  // no Fetch Metadata: the Origin decides, and with no Origin the script header does
  assert.equal(sideEffectGetAllowed({origin: own}, own), true);
  assert.equal(sideEffectGetAllowed({origin: 'http://localhost:3000'}, own), false);
  assert.equal(sideEffectGetAllowed({origin: 'http://localhost:3000', 'x-market-studio': '1'}, own), false);
  assert.equal(sideEffectGetAllowed({}, own), false); // an <img> from an old browser
  assert.equal(sideEffectGetAllowed({'x-market-studio': '1'}, own), true);
  for (const p of ['/api/snap', '/api/portfolio', '/api/research/export-momentum', '/api/research/bars', '/api/replay-bars']) assert.ok(SIDE_EFFECT_GETS.has(p), p);
});

test('the server refuses a same-site or unmarked side-effecting GET before doing any work', async () => {
  const { spawn } = await import('node:child_process');
  const port = 18000 + Math.floor(Math.random() * 1000);
  const env = {PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, MOCK: '1', PORT: String(port)};
  const child = spawn(process.execPath, ['server.mjs'], {cwd: new URL('.', import.meta.url), env, stdio: 'ignore'});
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/status'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
    // an invalid code answers 400 once the request is let through, so nothing is fetched or written
    const get = headers => fetch(base + '/api/replay-bars?code=bad', {headers}).then(r => r.status);
    assert.equal(await get({'sec-fetch-site': 'same-site'}), 403);
    assert.equal(await get({}), 403);
    assert.equal(await get({origin: 'http://localhost:3000'}), 403);
    assert.equal(await get({'sec-fetch-site': 'same-origin'}), 400);
    assert.equal(await get({'x-market-studio': '1'}), 400);
    assert.equal(await fetch(base + '/api/snap?code=bad', {headers: {'sec-fetch-site': 'same-site'}}).then(r => r.status), 403);
    assert.equal(await fetch(base + '/api/status').then(r => r.status), 200); // plain reads are unchanged
  } finally { child.kill(); }
});
