// SPDX-License-Identifier: AGPL-3.0-only
// GIF search through the publicly documented GIPHY API (v1) and Tenor API (v2).
// Searches run on the server, so API keys never reach browsers and providers see the
// server's address rather than each person's. Results are normalized to StoredGif.
// "GIPHY" and "Tenor" are trademarks of their respective owners; they are named here only
// to identify the services this integrates with.

export type ProviderName = 'giphy' | 'tenor';
export type Rating = 'g' | 'pg' | 'pg-13' | 'r';

/** A GIF as stored on a message: provider URLs, or a library file id. */
export interface StoredGif {
  source: 'giphy' | 'tenor' | 'library';
  id: string;
  title: string;
  url: string;
  mp4: string | null;
  still: string | null;
  width: number;
  height: number;
  fileId?: string;
}

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  rating: Rating;
  /** Injected in tests. */
  fetch?: typeof fetch;
}

export interface ProviderPage {
  items: StoredGif[];
  next: string | null;
}

const RATING_ORDER: Rating[] = ['g', 'pg', 'pg-13', 'r'];
export function ratingAllowed(rating: string | undefined, max: Rating) {
  const i = RATING_ORDER.indexOf((rating ?? 'r') as Rating);
  return i >= 0 && i <= RATING_ORDER.indexOf(max);
}

/** Media hosts each provider serves from. Anything else is dropped (and never proxied). */
const MEDIA_HOSTS: Record<ProviderName, RegExp> = {
  giphy: /(^|\.)giphy\.com$/,
  tenor: /(^|\.)tenor\.com$/,
};

export function isProviderMediaUrl(url: string): ProviderName | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    for (const [name, re] of Object.entries(MEDIA_HOSTS))
      if (re.test(u.hostname)) return name as ProviderName;
  } catch {
    /* not a URL */
  }
  return null;
}

function mediaUrl(provider: ProviderName, url: unknown): string | null {
  return typeof url === 'string' && isProviderMediaUrl(url) === provider ? url : null;
}

// The parts of the providers' responses we read. Everything is treated as untrusted.
interface GiphyImage {
  url?: string;
  webp?: string;
  mp4?: string;
  width?: string | number;
  height?: string | number;
}
interface GiphyGif {
  id?: unknown;
  title?: unknown;
  rating?: string;
  images?: Record<string, GiphyImage | undefined>;
}
interface GiphyList {
  data?: GiphyGif[];
  pagination?: { offset?: number; count?: number; total_count?: number };
}
interface TenorMedia {
  url?: string;
  dims?: number[];
}
interface TenorResult {
  id?: unknown;
  title?: string;
  content_description?: string;
  media_formats?: Record<string, TenorMedia | undefined>;
}
interface TenorList {
  results?: TenorResult[];
  next?: unknown;
}

async function getJson<T>(cfg: ProviderConfig, url: string): Promise<T | undefined> {
  const res = await (cfg.fetch ?? fetch)(url, {
    headers: { accept: 'application/json', 'user-agent': 'OpenCorpoChat/1.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('The GIF provider rejected the API key');
  if (res.status === 429) throw new Error('The GIF provider is rate limiting requests; try again');
  if (!res.ok) throw new Error(`The GIF provider returned an error (${res.status})`);
  return (await res.json()) as T | undefined;
}

// ----- GIPHY: https://developers.giphy.com/docs/api/ -----

function fromGiphy(g: GiphyGif | undefined, maxRating: Rating): StoredGif | null {
  if (!g || typeof g.id !== 'string' || !ratingAllowed(g.rating, maxRating)) return null;
  const img = g.images ?? {};
  const main = img.fixed_height ?? img.downsized ?? img.original;
  const url = mediaUrl('giphy', main?.webp) ?? mediaUrl('giphy', main?.url);
  if (!url) return null;
  return {
    source: 'giphy',
    id: g.id,
    title: String(g.title ?? '').slice(0, 120),
    url,
    mp4: mediaUrl('giphy', main?.mp4),
    still: mediaUrl('giphy', img.fixed_height_still?.url),
    width: Number(main?.width) || 200,
    height: Number(main?.height) || 200,
  };
}

async function giphySearch(cfg: ProviderConfig, q: string, pos: string | undefined, limit: number) {
  const offset = Math.min(Number(pos) || 0, 4999);
  const params = new URLSearchParams({
    api_key: cfg.apiKey,
    limit: String(limit),
    offset: String(offset),
    rating: cfg.rating,
  });
  if (q) params.set('q', q);
  const data = await getJson<GiphyList>(
    cfg,
    `${cfg.baseUrl}/v1/gifs/${q ? 'search' : 'trending'}?${params}`,
  );
  const items = (Array.isArray(data?.data) ? data.data : [])
    .map((g) => fromGiphy(g, cfg.rating))
    .filter((g): g is StoredGif => !!g);
  const p = data?.pagination ?? {};
  const end = offset + (Number(p.count) || 0);
  const total = Number(p.total_count) || 0;
  return { items, next: end < total && end < 4999 && p.count ? String(end) : null };
}

async function giphyGet(cfg: ProviderConfig, id: string) {
  const params = new URLSearchParams({ api_key: cfg.apiKey });
  const data = await getJson<{ data?: GiphyGif }>(
    cfg,
    `${cfg.baseUrl}/v1/gifs/${encodeURIComponent(id)}?${params}`,
  );
  return fromGiphy(data?.data, cfg.rating);
}

// ----- Tenor: https://developers.google.com/tenor/guides/quickstart -----

const TENOR_FILTER: Record<Rating, string> = { g: 'high', pg: 'medium', 'pg-13': 'low', r: 'off' };
const TENOR_MEDIA = 'tinygif,gif,tinymp4,mp4,tinygifpreview,gifpreview';

function fromTenor(r: TenorResult | undefined): StoredGif | null {
  if (!r || typeof r.id !== 'string') return null;
  const m = r.media_formats ?? {};
  const main = m.tinygif ?? m.gif;
  const url = mediaUrl('tenor', main?.url);
  if (!url) return null;
  const [w, h] = Array.isArray(main?.dims) ? main.dims : [];
  return {
    source: 'tenor',
    id: r.id,
    title: String(r.content_description || r.title || '').slice(0, 120),
    url,
    mp4: mediaUrl('tenor', (m.tinymp4 ?? m.mp4)?.url),
    still: mediaUrl('tenor', (m.tinygifpreview ?? m.gifpreview)?.url),
    width: Number(w) || 220,
    height: Number(h) || 220,
  };
}

function tenorParams(cfg: ProviderConfig) {
  return new URLSearchParams({
    key: cfg.apiKey,
    client_key: 'opencorpochat',
    contentfilter: TENOR_FILTER[cfg.rating],
    media_filter: TENOR_MEDIA,
  });
}

async function tenorSearch(cfg: ProviderConfig, q: string, pos: string | undefined, limit: number) {
  const params = tenorParams(cfg);
  params.set('limit', String(limit));
  if (pos) params.set('pos', pos);
  if (q) params.set('q', q);
  const data = await getJson<TenorList>(
    cfg,
    `${cfg.baseUrl}/v2/${q ? 'search' : 'featured'}?${params}`,
  );
  const items = (Array.isArray(data?.results) ? data.results : [])
    .map(fromTenor)
    .filter((g): g is StoredGif => !!g);
  const next = typeof data?.next === 'string' && data.next && items.length ? data.next : null;
  return { items, next: next && next !== '0' ? next.slice(0, 200) : null };
}

async function tenorGet(cfg: ProviderConfig, id: string) {
  const params = tenorParams(cfg);
  params.set('ids', id);
  const data = await getJson<TenorList>(cfg, `${cfg.baseUrl}/v2/posts?${params}`);
  return fromTenor(Array.isArray(data?.results) ? data.results[0] : undefined);
}

// ----- Caching -----
// Short-lived caches keep within providers' rate limits and let the server resolve a picked
// GIF from its own recent results instead of trusting anything the client sends.

const SEARCH_TTL = 10 * 60_000;
const searchCache = new Map<string, { at: number; page: ProviderPage }>();
const known = new Map<string, StoredGif>();

function remember(g: StoredGif) {
  const k = `${g.source}:${g.id}`;
  known.delete(k);
  known.set(k, g);
  if (known.size > 5000) known.delete(known.keys().next().value!);
}

export async function searchProvider(
  provider: ProviderName,
  cfg: ProviderConfig,
  q: string,
  pos: string | undefined,
  limit: number,
): Promise<ProviderPage> {
  const key = JSON.stringify([provider, cfg.rating, q.toLowerCase(), pos ?? '', limit]);
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < SEARCH_TTL) return hit.page;
  const page =
    provider === 'giphy'
      ? await giphySearch(cfg, q, pos, limit)
      : await tenorSearch(cfg, q, pos, limit);
  page.items.forEach(remember);
  searchCache.set(key, { at: Date.now(), page });
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value!);
  return page;
}

/** Look up a GIF by id: from recent results, else from the provider. */
export async function getProviderGif(
  provider: ProviderName,
  cfg: ProviderConfig,
  id: string,
): Promise<StoredGif | null> {
  const cached = known.get(`${provider}:${id}`);
  if (cached) return cached;
  const g = provider === 'giphy' ? await giphyGet(cfg, id) : await tenorGet(cfg, id);
  if (g) remember(g);
  return g;
}

export function clearGifCaches() {
  searchCache.clear();
  known.clear();
}
