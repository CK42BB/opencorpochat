// SPDX-License-Identifier: AGPL-3.0-only
// Org-level settings stored in the database, cached in memory.
import { DEFAULT_QUICK_REACTIONS, type OrgSettings } from '@opensuite/chat-shared';
import type { DB } from '../../db/index.js';

export const DEFAULT_SETTINGS: OrgSettings = {
  name: 'OpenChat',
  iconUrl: null,
  allowSignupDomains: [],
  require2fa: false,
  ssoOnly: false,
  guestsEnabled: true,
  retentionDays: null,
  linkPreviews: true,
  readReceipts: false,
  maxUploadMb: 100,
  allowedMimePrefixes: [],
  defaultChannelIds: [],
  messageEditWindowMinutes: null,
  quickReactions: DEFAULT_QUICK_REACTIONS,
  gifProvider: 'off',
  gifRating: 'g',
  gifLibrary: true,
  gifProxy: true,
  gifSearch: false,
};

/** API keys can come from the environment (preferred) or be set by an admin. */
export interface GifKeys {
  giphy?: string;
  tenor?: string;
}

type Stored = OrgSettings & {
  iconFileId: string | null;
  setupComplete: boolean;
  giphyApiKey: string | null;
  tenorApiKey: string | null;
};

const HIDDEN = { iconFileId: null, setupComplete: false, giphyApiKey: null, tenorApiKey: null };

export class SettingsStore {
  private cache: Stored = { ...DEFAULT_SETTINGS, ...HIDDEN };

  constructor(
    private db: DB,
    private maxUploadCapMb: number,
    private envGifKeys: GifKeys = {},
  ) {}

  async load() {
    const rows = await this.db.selectFrom('org_settings').selectAll().execute();
    const next: Stored = {
      ...DEFAULT_SETTINGS,
      maxUploadMb: this.maxUploadCapMb,
      ...HIDDEN,
    };
    for (const r of rows) {
      try {
        (next as unknown as Record<string, unknown>)[r.key] = JSON.parse(r.value);
      } catch {
        /* ignore corrupt values */
      }
    }
    next.maxUploadMb = Math.min(next.maxUploadMb, this.maxUploadCapMb);
    next.iconUrl = next.iconFileId ? `/api/v1/files/${next.iconFileId}/icon` : null;
    this.cache = next;
    next.gifSearch = next.gifProvider !== 'off' && !!this.gifKey(next.gifProvider);
  }

  /** The API key for a GIF provider: the environment wins over the stored one. */
  gifKey(provider: 'giphy' | 'tenor'): string | null {
    const stored = provider === 'giphy' ? this.cache.giphyApiKey : this.cache.tenorApiKey;
    return this.envGifKeys[provider] || stored || null;
  }

  /** Where each provider's key comes from, for the admin console (never the key itself). */
  gifKeySources() {
    const src = (p: 'giphy' | 'tenor') =>
      this.envGifKeys[p]
        ? 'env'
        : (p === 'giphy' ? this.cache.giphyApiKey : this.cache.tenorApiKey)
          ? 'settings'
          : null;
    return { giphy: src('giphy'), tenor: src('tenor') };
  }

  get(): Stored {
    return this.cache;
  }

  /** Public, client-facing view. */
  public(): OrgSettings {
    const {
      iconFileId: _i,
      setupComplete: _s,
      giphyApiKey: _g,
      tenorApiKey: _t,
      ...rest
    } = this.cache;
    return rest;
  }

  async update(patch: Partial<Stored>) {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || key === 'gifSearch') continue;
      const v = JSON.stringify(value);
      await this.db
        .insertInto('org_settings')
        .values({ key, value: v })
        .onConflict((oc) => oc.column('key').doUpdateSet({ value: v }))
        .execute();
    }
    await this.load();
  }
}
