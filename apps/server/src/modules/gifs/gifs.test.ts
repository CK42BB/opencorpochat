// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client, invite, setupOrg, startTestServer, type TestServer } from '../../test/helpers.js';
import { openZip, ZipWriter } from '../../lib/zip.js';
import { clearGifCaches } from './providers.js';

// ----- A fake GIPHY + Tenor API -----

const giphyGif = (id: string, rating = 'g', host = 'media.giphy.com') => ({
  id,
  title: `GIF ${id}`,
  rating,
  images: {
    fixed_height: {
      url: `https://${host}/media/${id}/200.gif`,
      webp: `https://${host}/media/${id}/200.webp`,
      mp4: `https://${host}/media/${id}/200.mp4`,
      width: '356',
      height: '200',
    },
    fixed_height_still: { url: `https://${host}/media/${id}/200_s.gif` },
  },
});

const tenorGif = (id: string) => ({
  id,
  content_description: `Tenor ${id}`,
  media_formats: {
    tinygif: { url: `https://media.tenor.com/${id}/tiny.gif`, dims: [220, 124] },
    tinymp4: { url: `https://media.tenor.com/${id}/tiny.mp4`, dims: [220, 124] },
    tinygifpreview: { url: `https://media.tenor.com/${id}/tiny.png`, dims: [220, 124] },
  },
});

const requests: URL[] = [];
let api: Server;
let apiUrl = '';

beforeAll(async () => {
  api = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    requests.push(u);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (u.searchParams.get('api_key') === 'bad' || u.searchParams.get('key') === 'bad')
      return send(403, { message: 'Invalid key' });
    if (u.pathname === '/v1/gifs/search' || u.pathname === '/v1/gifs/trending') {
      const offset = Number(u.searchParams.get('offset'));
      return send(200, {
        data: [
          giphyGif(`cat${offset}`),
          giphyGif('spicy', 'r'),
          giphyGif('elsewhere', 'g', 'evil.example.com'),
        ],
        pagination: { offset, count: 3, total_count: 30 },
      });
    }
    const one = /^\/v1\/gifs\/([\w-]+)$/.exec(u.pathname);
    if (one) return one[1] === 'missing' ? send(404, {}) : send(200, { data: giphyGif(one[1]!) });
    if (u.pathname === '/v2/search' || u.pathname === '/v2/featured')
      return send(200, { results: [tenorGif('t1'), tenorGif('t2')], next: 'CAgQAA' });
    if (u.pathname === '/v2/posts')
      return send(200, { results: [tenorGif(u.searchParams.get('ids')!)] });
    send(404, {});
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  apiUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((r) => api.close(() => r())));

// ----- Test org -----

let srv: TestServer;
let owner: Client;
let alice: Client;
let general: any;

beforeAll(async () => {
  srv = await startTestServer({ OCPC_GIPHY_API_URL: apiUrl, OCPC_TENOR_API_URL: apiUrl });
  owner = await setupOrg(srv);
  ({ client: alice } = await invite(owner, srv, 'alice'));
  general = (await owner.get('/bootstrap')).body.channels.find((c: any) => c.name === 'general');
});
afterAll(async () => srv?.close());
beforeEach(() => {
  clearGifCaches();
  requests.length = 0;
});

async function upload(c: Client, name: string, mime: string, data: Buffer) {
  const boundary = '----ocpcgif';
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const r = await c.req('POST', '/files?width=120&height=90', payload, {
    'content-type': `multipart/form-data; boundary=${boundary}`,
  });
  expect(r.status).toBe(200);
  return r.body;
}

const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40, 1)]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(40, 2),
]);

describe('GIF search', () => {
  it('is off until a provider and key are configured, and never exposes the key', async () => {
    const boot = await alice.get('/bootstrap');
    expect(boot.body.settings.gifSearch).toBe(false);
    expect((await alice.get('/gifs/search?source=giphy')).status).toBe(400);

    // Members can't configure it.
    expect((await alice.patch('/admin/settings', { gifProvider: 'giphy' })).status).toBe(403);
    const r = await owner.patch('/admin/settings', {
      gifProvider: 'giphy',
      giphyApiKey: 'secret-giphy-key',
      gifRating: 'pg',
    });
    expect(r.status).toBe(200);
    expect(r.body.gifSearch).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain('secret-giphy-key');
    const admin = await owner.get('/admin/settings');
    expect(JSON.stringify(admin.body)).not.toContain('secret-giphy-key');
    expect(admin.body.server.gifKeys).toEqual({ giphy: 'settings', tenor: null });
    expect(JSON.stringify((await alice.get('/bootstrap')).body)).not.toContain('secret-giphy-key');
    const audit = await owner.get('/admin/audit?action=settings.updated');
    expect(JSON.stringify(audit.body)).not.toContain('secret-giphy-key');
    expect(audit.body[0].metadata.giphyApiKey).toBe('set');
  });

  it('searches through the server and proxies media by default', async () => {
    const r = await alice.get('/gifs/search?q=cats&limit=3');
    expect(r.status).toBe(200);
    expect(r.body.source).toBe('giphy');
    // The R-rated result and the one hosted elsewhere are dropped.
    expect(r.body.items.map((g: any) => g.id)).toEqual(['cat0']);
    const g = r.body.items[0];
    expect(g.url).toMatch(/^\/api\/v1\/gifs\/media\?u=https%3A%2F%2Fmedia\.giphy\.com/);
    expect(g.mp4).toMatch(/^\/api\/v1\/gifs\/media\?u=.*200\.mp4/);
    expect(g.still).toContain('200_s.gif');
    expect(g).toMatchObject({ width: 356, height: 200, title: 'GIF cat0' });
    expect(r.body.next).toBe('3');
    const sent = requests.find((u) => u.pathname === '/v1/gifs/search')!;
    expect(sent.searchParams.get('api_key')).toBe('secret-giphy-key');
    expect(sent.searchParams.get('rating')).toBe('pg');
    expect(sent.searchParams.get('q')).toBe('cats');

    // Paging, and trending when there's no query.
    expect((await alice.get('/gifs/search?q=cats&pos=3')).body.items[0].id).toBe('cat3');
    await alice.get('/gifs/search');
    expect(requests.some((u) => u.pathname === '/v1/gifs/trending')).toBe(true);

    // Repeat searches are served from the cache.
    const before = requests.length;
    await alice.get('/gifs/search?q=cats&limit=3');
    expect(requests.length).toBe(before);
  });

  it('posts a GIF resolved by the server, not from client-supplied URLs', async () => {
    await alice.get('/gifs/search?q=cats');
    const msg = await alice.post(`/channels/${general.id}/messages`, {
      body: '',
      gif: { source: 'giphy', id: 'cat0', url: 'https://evil.example.com/x.gif' },
    });
    expect(msg.status).toBe(200);
    expect(msg.body.gif).toMatchObject({ source: 'giphy', id: 'cat0', title: 'GIF cat0' });
    expect(msg.body.gif.url).not.toContain('evil');
    // Not in recent results: looked up by id.
    const other = await alice.post(`/channels/${general.id}/messages`, {
      body: 'look',
      gif: { source: 'giphy', id: 'dog42' },
    });
    expect(other.body.gif.id).toBe('dog42');
    expect(requests.some((u) => u.pathname === '/v1/gifs/dog42')).toBe(true);
    const missing = await alice.post(`/channels/${general.id}/messages`, {
      body: '',
      gif: { source: 'giphy', id: 'missing' },
    });
    expect(missing.status).toBe(400);
    // A provider that isn't configured is refused.
    const tenor = await alice.post(`/channels/${general.id}/messages`, {
      body: '',
      gif: { source: 'tenor', id: 't1' },
    });
    expect(tenor.status).toBe(400);

    // It survives a reload, and deleting the message removes it.
    const list = await alice.get(`/channels/${general.id}/messages?limit=5`);
    expect(list.body.messages.find((m: any) => m.id === msg.body.id).gif.id).toBe('cat0');
    await alice.del(`/messages/${msg.body.id}`);
    expect((await alice.get(`/messages/${msg.body.id}`)).body.gif).toBeNull();
  });

  it('only proxies signed URLs on the provider media hosts', async () => {
    const g = (await alice.get('/gifs/search?q=cats')).body.items[0];
    const u = new URL(g.url, 'http://x');
    const media = u.searchParams.get('u')!;
    const bad = await alice.get(`/gifs/media?u=${encodeURIComponent(media)}&s=forged`);
    expect(bad.status).toBe(404);
    const other = await alice.get(
      `/gifs/media?u=${encodeURIComponent('https://evil.example.com/x.gif')}&s=${u.searchParams.get('s')}`,
    );
    expect(other.status).toBe(404);
    // Signed-in users only.
    const anon = new Client(srv);
    expect((await anon.get(g.url.replace('/api/v1', ''))).status).toBe(401);
  });

  it('can hand out direct URLs instead of proxying', async () => {
    await owner.patch('/admin/settings', { gifProxy: false });
    const g = (await alice.get('/gifs/search?q=cats')).body.items[0];
    expect(g.url).toBe('https://media.giphy.com/media/cat0/200.webp');
    expect(g.mp4).toBeNull();
    await owner.patch('/admin/settings', { gifProxy: true });
  });

  it('reports a rejected API key', async () => {
    await owner.patch('/admin/settings', { giphyApiKey: 'bad' });
    const r = await alice.get('/gifs/search?q=nope');
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/API key/);
    await owner.patch('/admin/settings', { giphyApiKey: 'secret-giphy-key' });
  });

  it('supports Tenor', async () => {
    await owner.patch('/admin/settings', {
      gifProvider: 'tenor',
      tenorApiKey: 'tenor-key',
      gifRating: 'g',
    });
    const r = await alice.get('/gifs/search?q=hello');
    expect(r.body.source).toBe('tenor');
    expect(r.body.items.map((g: any) => g.id)).toEqual(['t1', 't2']);
    expect(r.body.items[0]).toMatchObject({ width: 220, height: 124, title: 'Tenor t1' });
    expect(r.body.next).toBe('CAgQAA');
    const sent = requests.find((u) => u.pathname === '/v2/search')!;
    expect(sent.searchParams.get('key')).toBe('tenor-key');
    expect(sent.searchParams.get('contentfilter')).toBe('high');
    expect(sent.searchParams.get('client_key')).toBe('opencorpochat');
    const msg = await alice.post(`/channels/${general.id}/messages`, {
      body: '',
      gif: { source: 'tenor', id: 't9' },
    });
    expect(msg.body.gif).toMatchObject({ source: 'tenor', id: 't9' });
    // Removing the key turns search off.
    const off = await owner.patch('/admin/settings', { tenorApiKey: '' });
    expect(off.body.gifSearch).toBe(false);
  });
});

describe('GIF library', () => {
  it('stores GIFs the organization uploads and finds them by tag', async () => {
    const f = await upload(alice, 'Ship it.gif', 'image/gif', GIF);
    const add = await alice.post('/gifs/library', { fileId: f.id, tags: ['ship', 'Launch Day'] });
    expect(add.status).toBe(200);
    expect(add.body).toMatchObject({
      source: 'library',
      title: 'Ship it',
      tags: ['ship', 'launch-day'],
      width: 120,
      height: 90,
    });
    // Text files and other people's uploads are refused.
    const txt = await upload(alice, 'a.txt', 'text/plain', Buffer.from('hi'));
    expect((await alice.post('/gifs/library', { fileId: txt.id })).status).toBe(400);
    const mine = await upload(alice, 'b.gif', 'image/gif', GIF);
    expect((await owner.post('/gifs/library', { fileId: mine.id })).status).toBe(400);

    const found = await owner.get('/gifs/search?source=library&q=launch');
    expect(found.body.items.map((g: any) => g.id)).toEqual([add.body.id]);
    expect((await owner.get('/gifs/search?source=library&q=nothing')).body.items).toEqual([]);

    const msg = await owner.post(`/channels/${general.id}/messages`, {
      body: '',
      gif: { source: 'library', id: add.body.id },
    });
    expect(msg.body.gif).toMatchObject({ source: 'library', title: 'Ship it' });
    const img = await owner.get(msg.body.gif.url.replace('/api/v1', ''));
    expect(img.status).toBe(200);
    expect(img.raw.headers['content-type']).toBe('image/gif');

    // Removing it from the library keeps it on messages that used it.
    expect((await owner.del(`/gifs/library/${add.body.id}`)).status).toBe(204);
    expect((await owner.get(`/messages/${msg.body.id}`)).body.gif.id).toBe(add.body.id);
    const again = await owner.post(`/channels/${general.id}/messages`, {
      body: '',
      gif: { source: 'library', id: add.body.id },
    });
    expect(again.status).toBe(400);
  });

  it('can be turned off', async () => {
    await owner.patch('/admin/settings', { gifLibrary: false });
    expect((await alice.get('/gifs/search?source=library')).status).toBe(400);
    await owner.patch('/admin/settings', { gifLibrary: true });
  });
});

describe('reactions', () => {
  let msgId: string;
  beforeAll(async () => {
    msgId = (await alice.post(`/channels/${general.id}/messages`, { body: 'react to me' })).body.id;
  });

  it('follows the channel reaction policy', async () => {
    expect(general.reactions).toEqual({ mode: 'all', emoji: [] });
    // Only channel managers change it.
    expect(
      (await alice.patch(`/channels/${general.id}`, { reactions: { mode: 'none' } })).status,
    ).toBe(403);
    expect(
      (await owner.patch(`/channels/${general.id}`, { reactions: { mode: 'set', emoji: [] } }))
        .status,
    ).toBe(400);
    await owner.patch(`/channels/${general.id}`, {
      reactions: { mode: 'set', emoji: ['👍', '❤️', '👍'] },
    });
    const ch = (await alice.get('/bootstrap')).body.channels.find((c: any) => c.id === general.id);
    expect(ch.reactions).toEqual({ mode: 'set', emoji: ['👍', '❤️'] });
    expect((await alice.post(`/messages/${msgId}/reactions`, { emoji: '👍' })).status).toBe(200);
    const no = await alice.post(`/messages/${msgId}/reactions`, { emoji: '🎉' });
    expect(no.status).toBe(400);

    await owner.patch(`/channels/${general.id}`, { reactions: { mode: 'none' } });
    expect((await alice.post(`/messages/${msgId}/reactions`, { emoji: '👍' })).status).toBe(400);
    // Removing your own reaction still works.
    expect(
      (await alice.del(`/messages/${msgId}/reactions/${encodeURIComponent('👍')}`)).status,
    ).toBe(200);

    await owner.patch(`/channels/${general.id}`, { reactions: { mode: 'all' } });
    expect((await alice.post(`/messages/${msgId}/reactions`, { emoji: '🎉' })).status).toBe(200);
  });

  it('rejects unknown custom emoji', async () => {
    const r = await alice.post(`/messages/${msgId}/reactions`, { emoji: ':no_such_emoji:' });
    expect(r.status).toBe(400);
  });

  it('has org and personal quick reaction sets', async () => {
    const boot = await alice.get('/bootstrap');
    expect(boot.body.settings.quickReactions).toHaveLength(8);
    await owner.patch('/admin/settings', { quickReactions: ['👍', '❤️', '😂', '😮', '😢', '🙏'] });
    expect((await alice.get('/bootstrap')).body.settings.quickReactions).toEqual([
      '👍',
      '❤️',
      '😂',
      '😮',
      '😢',
      '🙏',
    ]);
    expect((await owner.patch('/admin/settings', { quickReactions: [] })).status).toBe(400);
    const me = await alice.patch('/me/preferences', {
      quickReactions: ['🔥', '🚀'],
      autoplayGifs: false,
    });
    expect(me.body.preferences).toMatchObject({
      quickReactions: ['🔥', '🚀'],
      autoplayGifs: false,
    });
    const reset = await alice.patch('/me/preferences', { quickReactions: null });
    expect(reset.body.preferences.quickReactions).toBeNull();
  });
});

describe('emoji packs', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'ocpc-pack-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function packZip(entries: Record<string, Buffer>) {
    const file = path.join(dir, `${Math.random().toString(36).slice(2)}.zip`);
    const zip = new ZipWriter(file);
    for (const [name, data] of Object.entries(entries)) await zip.add(name, data);
    await zip.close();
    return readFileSync(file);
  }

  it('imports a ZIP of images as a pack, exports it, and removes it', async () => {
    const zip = await packZip({
      'office/Party Parrot.gif': GIF,
      'office/thumbs-up.png': PNG,
      'office/readme.txt': Buffer.from('not an image'),
      'office/sneaky.png': Buffer.from('<svg onload=alert(1)>'),
      'office/huge.png': Buffer.concat([PNG, Buffer.alloc(300 * 1024)]),
      '__MACOSX/office/._thumbs-up.png': PNG,
      'office/.DS_Store': Buffer.from('x'),
    });
    const f = await upload(owner, 'office.zip', 'application/zip', zip);
    // Admins only.
    expect((await alice.post('/emoji/import', { fileId: f.id, pack: 'Office' })).status).toBe(403);
    const r = await owner.post('/emoji/import', { fileId: f.id, pack: 'Office' });
    expect(r.status).toBe(200);
    expect(r.body.added.sort()).toEqual(['party_parrot', 'thumbs-up']);
    expect(Object.fromEntries(r.body.skipped.map((s: any) => [s.file, s.reason]))).toEqual({
      'office/readme.txt': 'not_image',
      'office/sneaky.png': 'not_image',
      'office/huge.png': 'too_large',
    });
    const emoji = (await alice.get('/emoji')).body;
    expect(emoji.find((e: any) => e.name === 'party_parrot')).toMatchObject({ pack: 'Office' });
    // The images are served with the type detected from their content.
    const parrot = emoji.find((e: any) => e.name === 'party_parrot');
    expect((await alice.get(parrot.url.replace('/api/v1', ''))).raw.headers['content-type']).toBe(
      'image/gif',
    );
    // Now usable as a reaction.
    const m = await alice.post(`/channels/${general.id}/messages`, { body: 'party' });
    expect(
      (await alice.post(`/messages/${m.body.id}/reactions`, { emoji: ':party_parrot:' })).status,
    ).toBe(200);

    // Re-importing skips existing names unless asked to replace them.
    const f2 = await upload(owner, 'office.zip', 'application/zip', zip);
    const again = await owner.post('/emoji/import', { fileId: f2.id, pack: 'Office' });
    expect(again.body.added).toEqual([]);
    expect(again.body.skipped.filter((s: any) => s.reason === 'exists')).toHaveLength(2);
    const f3 = await upload(owner, 'office.zip', 'application/zip', zip);
    const over = await owner.post('/emoji/import', {
      fileId: f3.id,
      pack: 'Office',
      overwrite: true,
    });
    expect(over.body.replaced.sort()).toEqual(['party_parrot', 'thumbs-up']);

    const exp = await owner.get('/emoji/export?pack=Office');
    expect(exp.status).toBe(200);
    expect(exp.raw.headers['content-type']).toBe('application/zip');
    const out = path.join(dir, 'export.zip');
    (await import('node:fs')).writeFileSync(out, exp.raw.rawPayload);
    const reader = openZip(out);
    expect(reader.entries.map((e) => e.name).sort()).toEqual(['party_parrot.gif', 'thumbs-up.png']);
    reader.close();

    expect((await owner.del('/emoji/packs/Office')).status).toBe(204);
    expect((await alice.get('/emoji')).body.some((e: any) => e.pack === 'Office')).toBe(false);
  });

  it('rejects something that is not a ZIP', async () => {
    const f = await upload(owner, 'x.zip', 'application/zip', Buffer.from('not a zip at all'));
    expect((await owner.post('/emoji/import', { fileId: f.id })).status).toBe(400);
  });
});
