// SPDX-License-Identifier: AGPL-3.0-only
// GIFs on messages: resolving a picked GIF, the organization's GIF library, and the
// client-facing URLs (signed, server-proxied provider media by default).
import type { Gif, GifLibraryItem, GifRef } from '@opensuite/chat-shared';
import type { Ctx } from '../../context.js';
import { json } from '../../db/index.js';
import type { GifLibraryTable } from '../../db/schema.js';
import { hmacSha256, safeEqual } from '../../lib/crypto.js';
import { badRequest } from '../../lib/errors.js';
import { fileUrl } from '../messages/service.js';
import {
  getProviderGif,
  isProviderMediaUrl,
  type ProviderConfig,
  type ProviderName,
  type StoredGif,
} from './providers.js';

export function providerConfig(ctx: Ctx, provider: ProviderName): ProviderConfig | null {
  const s = ctx.settings.get();
  const apiKey = ctx.settings.gifKey(provider);
  if (!apiKey || s.gifProvider !== provider) return null;
  return {
    apiKey,
    baseUrl: provider === 'giphy' ? ctx.config.gifs.giphyApiUrl : ctx.config.gifs.tenorApiUrl,
    rating: s.gifRating,
  };
}

export function signMedia(ctx: Ctx, url: string) {
  return hmacSha256(ctx.config.secret, `gif-media:${url}`, 'base64url').slice(0, 32);
}

export function verifyMedia(ctx: Ctx, url: string, sig: string) {
  return safeEqual(signMedia(ctx, url), sig);
}

/** A URL the browser can load: proxied through this server (default) or the provider's own. */
function clientMediaUrl(ctx: Ctx, url: string | null, proxy: boolean): string | null {
  if (!url || !isProviderMediaUrl(url)) return null;
  if (!proxy) return url;
  return `/api/v1/gifs/media?u=${encodeURIComponent(url)}&s=${signMedia(ctx, url)}`;
}

export function toClientGif(ctx: Ctx, g: StoredGif): Gif | null {
  if (g.source === 'library') {
    if (!g.fileId) return null;
    return {
      source: 'library',
      id: g.id,
      title: g.title,
      url: fileUrl({ id: g.fileId, name: `${g.id}.gif` }),
      mp4: null,
      still: null,
      width: g.width,
      height: g.height,
    };
  }
  const proxy = ctx.settings.get().gifProxy;
  const url = clientMediaUrl(ctx, g.url, proxy);
  if (!url) return null;
  return {
    source: g.source,
    id: g.id,
    title: g.title,
    url,
    // Without the proxy, video would come from another origin, which the page's
    // Content-Security-Policy doesn't allow; the animated image is used instead.
    mp4: proxy ? clientMediaUrl(ctx, g.mp4, true) : null,
    still: clientMediaUrl(ctx, g.still, proxy),
    width: g.width,
    height: g.height,
  };
}

export function messageGif(ctx: Ctx, stored: string | null): Gif | null {
  const g = json<StoredGif | null>(stored, null);
  return g ? toClientGif(ctx, g) : null;
}

export function libraryToStored(
  row: GifLibraryTable,
  file: { width: number | null; height: number | null },
): StoredGif {
  return {
    source: 'library',
    id: row.id,
    title: row.title,
    url: '',
    mp4: null,
    still: null,
    width: file.width ?? 240,
    height: file.height ?? 240,
    fileId: row.file_id,
  };
}

export async function libraryItems(
  ctx: Ctx,
  opts: { q?: string; offset?: number; limit?: number; ids?: string[] } = {},
): Promise<GifLibraryItem[]> {
  let q = ctx.db
    .selectFrom('gif_library as g')
    .innerJoin('files as f', 'f.id', 'g.file_id')
    .select([
      'g.id',
      'g.file_id',
      'g.title',
      'g.tags',
      'g.created_by',
      'g.created_at',
      'f.width',
      'f.height',
    ]);
  if (opts.ids) q = q.where('g.id', 'in', opts.ids.length ? opts.ids : ['']);
  const words = (opts.q ?? '')
    .toLowerCase()
    .replace(/[%_\\]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  for (const w of words)
    q = q.where((eb) =>
      eb.or([eb('g.tags', 'like', `%${w}%`), eb(eb.fn('lower', ['g.title']), 'like', `%${w}%`)]),
    );
  const rows = await q
    .orderBy('g.created_at', 'desc')
    .orderBy('g.id', 'desc')
    .offset(opts.offset ?? 0)
    .limit(opts.limit ?? 200)
    .execute();
  return rows.map((r) => ({
    ...(toClientGif(ctx, libraryToStored({ ...r, title: r.title }, r)) as Gif & {
      source: 'library';
    }),
    tags: r.tags.split(' ').filter(Boolean),
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

/** Resolve a GIF the user picked into what is stored on the message. Never trusts client URLs. */
export async function resolveGif(ctx: Ctx, ref: GifRef): Promise<StoredGif> {
  const s = ctx.settings.get();
  if (ref.source === 'library') {
    if (!s.gifLibrary) throw badRequest('The GIF library is turned off');
    const row = await ctx.db
      .selectFrom('gif_library as g')
      .innerJoin('files as f', 'f.id', 'g.file_id')
      .select([
        'g.id',
        'g.file_id',
        'g.title',
        'g.tags',
        'g.created_by',
        'g.created_at',
        'f.width',
        'f.height',
      ])
      .where('g.id', '=', ref.id)
      .executeTakeFirst();
    if (!row) throw badRequest('That GIF is no longer in the library');
    return libraryToStored(row, row);
  }
  const cfg = providerConfig(ctx, ref.source);
  if (!cfg) throw badRequest('GIF search is not available');
  let g: StoredGif | null;
  try {
    g = await getProviderGif(ref.source, cfg, ref.id);
  } catch (err) {
    throw badRequest((err as Error).message);
  }
  if (!g) throw badRequest('That GIF is not available');
  return g;
}
