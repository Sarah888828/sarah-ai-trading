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
