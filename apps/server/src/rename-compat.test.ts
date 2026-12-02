// SPDX-License-Identifier: AGPL-3.0-only
// Upgrade test for the rename from OpenCorpoChat to OpenChat: an install set up before the
// rename keeps working after it, with its old variables, database file, cookies and headers.
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig, sqliteFile, withLegacyEnv } from './config.js';
import { signatureHeaders } from './modules/integrations/routes.js';

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'ochat-rename-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('environment variables', () => {
  it('accepts the old OCPC_ names, prefers the new ones, and reports what to rename', () => {
    const { env, deprecated } = withLegacyEnv({
      OCPC_PUBLIC_URL: 'https://old.example.com',
      OCPC_LOG_LEVEL: 'warn',
      OCHAT_LOG_LEVEL: 'error',
    });
    expect(env.OCHAT_PUBLIC_URL).toBe('https://old.example.com');
    expect(env.OCHAT_LOG_LEVEL).toBe('error');
    expect(deprecated.sort()).toEqual(['OCPC_LOG_LEVEL', 'OCPC_PUBLIC_URL']);

    const dir = tempDir();
    const config = loadConfig({ OCPC_DATA_DIR: dir, OCPC_PUBLIC_URL: 'https://chat.example.com' });
    expect(config.dataDir).toBe(dir);
    expect(config.publicUrl).toBe('https://chat.example.com');
    expect(config.deprecatedEnv).toContain('OCPC_DATA_DIR');
  });
});

describe('an install from before the rename', () => {
  it('keeps its database, sessions and API clients', async () => {
    if (process.env.DATABASE_URL) return; // the SQLite file fallback is what's under test
    const dir = tempDir();

    // 1. "Before": set up an organization, then put the database where the old version kept it.
    const before = await buildApp(
      loadConfig({ NODE_ENV: 'test', OCHAT_DATA_DIR: dir, OCHAT_LOG_LEVEL: 'silent' }),
      { scheduler: false, logger: false },
    );
    const setup = await before.app.inject({
      method: 'POST',
      url: '/api/v1/setup',
      headers: { 'x-suite-csrf': '1' },
      payload: {
        orgName: 'Acme',
        email: 'owner@acme.test',
        username: 'owner',
        displayName: 'Olive Owner',
        password: 'correct-horse-battery',
      },
    });
    expect(setup.statusCode).toBe(200);
    const cookie = String(setup.headers['set-cookie']).match(/ochat_session=([^;]+)/)![1]!;
    await before.stop();
    for (const ext of ['', '-wal', '-shm'])
      if (existsSync(path.join(dir, `ochat.db${ext}`)))
        renameSync(path.join(dir, `ochat.db${ext}`), path.join(dir, `ocpc.db${ext}`));
    expect(sqliteFile(dir)).toBe(path.join(dir, 'ocpc.db'));

    // 2. "After": the new version starts with the old variables and finds the old file.
    const config = loadConfig({ NODE_ENV: 'test', OCPC_DATA_DIR: dir, OCPC_LOG_LEVEL: 'silent' });
    expect(config.database).toMatchObject({ kind: 'sqlite', file: path.join(dir, 'ocpc.db') });
    const after = await buildApp(config, { scheduler: false, logger: false });
    try {
      // A browser that signed in before the rename still sends the old cookie and header.
      const me = await after.app.inject({
        method: 'PATCH',
        url: '/api/v1/me',
        headers: { cookie: `ocpc_session=${cookie}`, 'x-ocpc-csrf': '1' },
        payload: { displayName: 'Olive O.' },
      });
      expect(me.statusCode).toBe(200);
      const set = ([] as string[]).concat(me.headers['set-cookie'] ?? []);
      expect(set.some((c) => c.startsWith(`ochat_session=${cookie}`))).toBe(true);
      expect(set.some((c) => c.startsWith('ocpc_session=;'))).toBe(true);

      // Without any CSRF header, cookie requests are still refused.
      const blocked = await after.app.inject({
        method: 'PATCH',
        url: '/api/v1/me',
        headers: { cookie: `ocpc_session=${cookie}` },
        payload: { displayName: 'x' },
      });
      expect(blocked.statusCode).toBe(403);
    } finally {
      await after.stop();
    }
  });
});

describe('outgoing webhooks', () => {
  it('sign with the new and the old header names', () => {
    const h = signatureHeaders('s3cret', { text: 'hi' });
    expect(h['x-suite-signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(h['x-ocpc-signature']).toBe(h['x-suite-signature']);
    expect(h['x-ocpc-timestamp']).toBe(h['x-suite-timestamp']);
  });
});
