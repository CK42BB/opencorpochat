// SPDX-License-Identifier: AGPL-3.0-only
// GIF search, the organization's GIF library, and the media proxy.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { GifLibraryInput, GifSearchQuery, type GifSearchResult } from '@opensuite/chat-shared';
import type { Ctx } from '../../context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { ulid } from '../../lib/ids.js';
import { route } from '../../lib/route.js';
import { safeFetch } from '../../lib/safe-fetch.js';
import { nowIso } from '../../lib/time.js';
import { audit } from '../admin/audit.js';
import { isProviderMediaUrl, searchProvider } from './providers.js';
import { libraryItems, providerConfig, toClientGif, verifyMedia } from './service.js';

const MEDIA_TYPES = /^(image\/(gif|webp|png|jpeg)|video\/mp4)$/;
const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const MAX_LIBRARY_BYTES = 10 * 1024 * 1024;
const LIBRARY_TYPES = /^image\/(gif|webp|png)$/;

/** Small in-memory cache of proxied media (provider media never changes at a given URL). */
class MediaCache {
  private map = new Map<string, { type: string; body: Buffer }>();
  private bytes = 0;
  constructor(private maxBytes = 64 * 1024 * 1024) {}
  get(k: string) {
    const v = this.map.get(k);
    if (v) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: string, v: { type: string; body: Buffer }) {
    if (v.body.length > this.maxBytes / 8) return;
    this.map.set(k, v);
    this.bytes += v.body.length;
    while (this.bytes > this.maxBytes) {
      const [oldKey, old] = this.map.entries().next().value!;
      this.map.delete(oldKey);
      this.bytes -= old.body.length;
    }
  }
}

export function gifRoutes(app: FastifyInstance, ctx: Ctx) {
  const cache = new MediaCache();
  const inflight = new Map<string, Promise<{ type: string; body: Buffer }>>();

  route(app, ctx, {
    method: 'GET',
    url: '/gifs/search',
    summary:
      'Search GIFs (trending or featured when q is empty) from the configured provider or the organization library',
    tags: ['gifs'],
    query: GifSearchQuery,
    rateLimit: { max: 120, timeWindow: '1 minute' },
    handler: async ({ query }): Promise<GifSearchResult> => {
      const s = ctx.settings.get();
      const source = query.source ?? (s.gifSearch ? s.gifProvider : 'library');
      if (source === 'library') {
        if (!s.gifLibrary) throw badRequest('The GIF library is turned off');
        const offset = Math.min(Number(query.pos) || 0, 10_000);
        const items = await libraryItems(ctx, { q: query.q, offset, limit: query.limit + 1 });
        return {
          source,
          items: items.slice(0, query.limit),
          next: items.length > query.limit ? String(offset + query.limit) : null,
        };
      }
      if (source === 'off') throw badRequest('GIF search is not available');
      const cfg = providerConfig(ctx, source);
      if (!cfg) throw badRequest('GIF search is not available');
      try {
        const page = await searchProvider(source, cfg, query.q, query.pos, query.limit);
        return {
          source,
          items: page.items.map((g) => toClientGif(ctx, g)!).filter(Boolean),
          next: page.next,
        };
      } catch (err) {
        ctx.log.warn({ err }, 'gif search failed');
        throw badRequest((err as Error).message);
      }
    },
  });

  route(app, ctx, {
    method: 'GET',
    url: '/gifs/media',
    summary: 'Load GIF media through the server (signed URLs from search results and messages)',
    tags: ['gifs'],
    query: z.object({ u: z.string().max(2000), s: z.string().max(64) }),
    rateLimit: { max: 1200, timeWindow: '1 minute' },
    handler: async ({ query, reply }) => {
      if (!isProviderMediaUrl(query.u) || !verifyMedia(ctx, query.u, query.s))
        throw notFound('GIF');
      let media = cache.get(query.u);
      if (!media) {
        let p = inflight.get(query.u);
        if (!p) {
          p = (async () => {
            const res = await safeFetch(query.u, {
              maxBytes: MAX_MEDIA_BYTES,
              rejectTooLarge: true,
              timeoutMs: 15_000,
              accept: 'image/webp,image/gif,video/mp4,image/*;q=0.8',
              userAgent: 'OpenChat/1.0',
            });
            // Redirects must stay on the provider's media hosts.
            if (!isProviderMediaUrl(res.url)) throw new Error('Unexpected redirect');
            const type = res.contentType.split(';')[0]!.trim().toLowerCase();
            if (res.status !== 200 || !MEDIA_TYPES.test(type))
              throw new Error(`Unexpected response ${res.status} ${type}`);
            const m = { type, body: res.body };
            cache.set(query.u, m);
            return m;
          })().finally(() => inflight.delete(query.u));
          inflight.set(query.u, p);
        }
        try {
          media = await p;
        } catch (err) {
          ctx.log.debug({ err, url: query.u }, 'gif media fetch failed');
          throw notFound('GIF');
        }
      }
      reply.header('Content-Type', media.type);
      reply.header('Content-Length', media.body.length);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
      reply.header('Cache-Control', 'private, max-age=604800, immutable');
      return reply.send(media.body);
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/gifs/library',
    summary: "Add an uploaded GIF (or animated WebP/PNG) to the organization's GIF library",
    tags: ['gifs'],
    auth: 'member',
    body: GifLibraryInput,
    handler: async ({ user, body, ip }) => {
      if (!ctx.settings.get().gifLibrary) throw badRequest('The GIF library is turned off');
      const f = await ctx.db
        .selectFrom('files')
        .selectAll()
        .where('id', '=', body.fileId)
        .executeTakeFirst();
      if (!f || f.uploader_id !== user.id || f.message_id || f.purpose !== 'attachment')
        throw badRequest('Upload the GIF first');
      if (!LIBRARY_TYPES.test(f.mime)) throw badRequest('Use a GIF, WebP or PNG image');
      if (Number(f.size) > MAX_LIBRARY_BYTES) throw badRequest('GIFs must be under 10 MB');
      const id = ulid();
      const title = body.title || f.name.replace(/\.[^.]+$/, '').slice(0, 120);
      const tags = [...new Set(body.tags.map((t) => t.replace(/\s+/g, '-')))];
      await ctx.db.updateTable('files').set({ purpose: 'gif' }).where('id', '=', f.id).execute();
      await ctx.db
        .insertInto('gif_library')
        .values({
          id,
          file_id: f.id,
          title,
          tags: tags.join(' '),
          created_by: user.id,
          created_at: nowIso(),
        })
        .execute();
      await audit(ctx, {
        actorId: user.id,
        action: 'gif.added',
        targetType: 'gif',
        targetId: id,
        ip,
        metadata: { title, tags },
      });
      return (await libraryItems(ctx, { ids: [id] }))[0]!;
    },
  });

  route(app, ctx, {
    method: 'DELETE',
    url: '/gifs/library/:id',
    summary:
      'Remove a GIF from the library (messages that already used it keep it). Admins, or whoever added it.',
    tags: ['gifs'],
    auth: 'member',
    handler: async ({ user, params, ip }) => {
      const row = await ctx.db
        .selectFrom('gif_library')
        .selectAll()
        .where('id', '=', params.id!)
        .executeTakeFirst();
      if (!row) throw notFound('GIF');
      if (row.created_by !== user.id && user.role !== 'admin' && user.role !== 'owner')
        throw forbidden();
      await ctx.db.deleteFrom('gif_library').where('id', '=', row.id).execute();
      await audit(ctx, {
        actorId: user.id,
        action: 'gif.removed',
        targetType: 'gif',
        targetId: row.id,
        ip,
        metadata: { title: row.title },
      });
    },
  });
}
