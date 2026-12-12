import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';

test('health, honest feature status and API 404', async t => {
  const app = await buildApp(); t.after(() => app.close());
  assert.equal((await app.inject('/api/health')).json().status, 'ok');
  const status = await app.inject('/api/system/status');
  assert.equal(status.json().learningDataConnected, false);
  assert.equal(status.headers['cache-control'], 'no-store');
  assert.equal((await app.inject('/api/missing')).statusCode, 404);
});
test('serves only known SPA entries and real assets', async t => {
  const root = await mkdtemp(join(tmpdir(), 'practice-static-'));
  await writeFile(join(root, 'index.html'), '<h1>学习概览</h1>');
  const app = await buildApp({ staticRoot: root });
  t.after(async () => { await app.close(); await rm(root, { recursive: true }); });
  for (const route of ['/', '/manage', '/libraries', '/admin', '/public', '/contributions', '/admin/reviews']) {
    const response = await app.inject(route);
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /学习概览/);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
  }
  for (const route of ['/api/no', '/assets/missing.js', '/unknown']) {
    assert.equal((await app.inject(route)).statusCode, 404);
  }
});
