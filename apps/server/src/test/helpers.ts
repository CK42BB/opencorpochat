// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp, type BuiltApp } from '../app.js';
import { loadConfig } from '../config.js';

export interface TestServer extends BuiltApp {
  dir: string;
  close(): Promise<void>;
}

/** On Postgres, give every test server its own fresh database so test files can run in parallel. */
async function isolatedPostgres(baseUrl: string) {
  const pg = (await import('pg')).default;
  const name = `ochat_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    async drop() {
      const c = new pg.Client({ connectionString: baseUrl });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
      await c.end();
    },
  };
}

export async function startTestServer(env: Record<string, string> = {}): Promise<TestServer> {
  const dir = mkdtempSync(path.join(tmpdir(), 'ochat-test-'));
  const pgdb =
    process.env.DATABASE_URL && !process.env.OCHAT_TEST_SHARED_DB
      ? await isolatedPostgres(process.env.DATABASE_URL)
      : null;
  const config = loadConfig({
    NODE_ENV: 'test',
    OCHAT_DATA_DIR: dir,
    OCHAT_PUBLIC_URL: 'http://localhost:8080',
    OCHAT_LOG_LEVEL: 'silent',
    // Allow running the suite against Postgres in CI.
    ...(process.env.DATABASE_URL ? { DATABASE_URL: pgdb?.url ?? process.env.DATABASE_URL } : {}),
    ...(process.env.DATABASE_POOL_MAX ? { DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX } : {}),
    ...env,
  });
  const built = await buildApp(config, { scheduler: false, logger: false });
  await built.app.ready();
  return {
    ...built,
    dir,
    async close() {
      await built.stop();
      await pgdb?.drop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A tiny API client with cookie session handling for app.inject. */
export class Client {
  cookie = '';
  constructor(private srv: TestServer) {}

  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await this.srv.app.inject({
      method: method as 'GET',
      url: `/api/v1${url}`,
      payload: body === undefined ? undefined : (body as object),
      headers: {
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(method !== 'GET' ? { 'x-suite-csrf': '1' } : {}),
        ...headers,
      },
    });
    const set = res.headers['set-cookie'];
    const cookies = Array.isArray(set) ? set : set ? [set] : [];
    for (const c of cookies) {
      const [pair] = c.split(';');
      if (pair?.startsWith('ochat_session=')) this.cookie = pair.endsWith('=') ? '' : pair;
    }
    let json: any;
    try {
      json = res.body ? JSON.parse(res.body) : null;
    } catch {
      json = res.body;
    }
    return { status: res.statusCode, body: json, raw: res };
  }
  get = (url: string) => this.req('GET', url);
  post = (url: string, body: unknown = {}) => this.req('POST', url, body);
  patch = (url: string, body: unknown = {}) => this.req('PATCH', url, body);
  put = (url: string, body: unknown = {}) => this.req('PUT', url, body);
  del = (url: string) => this.req('DELETE', url);
}

export async function setupOrg(srv: TestServer) {
  const owner = new Client(srv);
  const r = await owner.post('/setup', {
    orgName: 'Acme',
    email: 'owner@acme.test',
    username: 'owner',
    displayName: 'Olive Owner',
    password: 'correct-horse-battery',
  });
  if (r.status !== 200) throw new Error(`setup failed: ${JSON.stringify(r.body)}`);
  return owner;
}

export async function invite(
  owner: Client,
  srv: TestServer,
  username: string,
  role = 'member',
  channelIds: string[] = [],
) {
  const inv = await owner.post('/invites', { role, channelIds });
  if (inv.status !== 200) throw new Error(`invite failed: ${JSON.stringify(inv.body)}`);
  const c = new Client(srv);
  const r = await c.post('/auth/register', {
    inviteCode: inv.body.code,
    email: `${username}@acme.test`,
    username,
    displayName: username[0]!.toUpperCase() + username.slice(1),
    password: 'correct-horse-battery',
  });
  if (r.status !== 200) throw new Error(`register failed: ${JSON.stringify(r.body)}`);
  return { client: c, me: r.body.me };
}
