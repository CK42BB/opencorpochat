// SPDX-License-Identifier: AGPL-3.0-only
// Admin: GIF search provider, content rating, privacy proxy and the organization's GIF library.
import { useEffect, useState } from 'react';
import { ExternalLink, Trash2 } from 'lucide-react';
import type { GifLibraryItem, GifSearchResult, OrgSettings } from '@opensuite/chat-shared';
import { api } from '../lib/api';
import { displayName, toast, toastError, useStore } from '../lib/store';
import { t } from '../lib/i18n';
import { confirmDialog, EmptyState, Spinner } from '../components/ui';
import { fitGif, GifMedia } from '../components/Gif';
import { SectionTitle, type ServerInfoFlags } from './common';

type KeySource = 'env' | 'settings' | null;
type Provider = OrgSettings['gifProvider'];

const PROVIDERS: { id: Provider; name: string; docs?: string; keyHint?: string }[] = [
  { id: 'off', name: 'No search (library only)' },
  {
    id: 'giphy',
    name: 'GIPHY',
    docs: 'https://developers.giphy.com/',
    keyHint: 'Create an app in the GIPHY Developers dashboard to get an API key.',
  },
  {
    id: 'tenor',
    name: 'Tenor',
    docs: 'https://developers.google.com/tenor',
    keyHint: 'Enable the Tenor API in a Google Cloud project and create an API key.',
  },
];

const RATINGS: { id: OrgSettings['gifRating']; label: string }[] = [
  { id: 'g', label: 'G: suitable for everyone (recommended for workplaces)' },
  { id: 'pg', label: 'PG' },
  { id: 'pg-13', label: 'PG-13' },
  { id: 'r', label: 'R' },
];

function ProviderSettings() {
  const [settings, setSettings] = useState<(OrgSettings & { server: ServerInfoFlags }) | null>(
    null,
  );
  const [provider, setProvider] = useState<Provider>('off');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .get<OrgSettings & { server: ServerInfoFlags }>('/admin/settings')
      .then((s) => {
        setSettings(s);
        setProvider(s.gifProvider);
      })
      .catch(toastError);
  useEffect(() => {
    load();
  }, []);
  if (!settings) return <Spinner />;
  const keySource: KeySource =
    provider === 'off' ? null : (settings.server.gifKeys?.[provider] ?? null);

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      const s = await api.patch<OrgSettings>('/admin/settings', patch);
      useStore.setState({ settings: s });
      setKey('');
      await load();
      toast(t('Saved'), 'success');
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  const info = PROVIDERS.find((p) => p.id === provider)!;
  const keyField = provider === 'giphy' ? 'giphyApiKey' : 'tenorApiKey';
  return (
    <>
      <div className="card">
        <h3>{t('GIF search')}</h3>
        <p className="faint small">
          {t(
            'Searches go through this server, so the provider never sees who is searching. You need your own API key from the provider, and you are responsible for following its terms.',
          )}
        </p>
        {PROVIDERS.map((p) => (
          <label key={p.id} className="checkbox">
            <input
              type="radio"
              name="gif-provider"
              checked={provider === p.id}
              onChange={() => setProvider(p.id)}
            />
            {t(p.name)}
          </label>
        ))}
        {provider !== 'off' && (
          <div className="field" style={{ marginTop: 8 }}>
            <label htmlFor="gif-key">{t('{name} API key', { name: info.name })}</label>
            {keySource === 'env' ? (
              <p className="small">
                {t('Set on the server with {var}.', {
                  var: provider === 'giphy' ? 'OCHAT_GIPHY_API_KEY' : 'OCHAT_TENOR_API_KEY',
                })}
              </p>
            ) : (
              <div className="row">
                <input
                  id="gif-key"
                  className="input"
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={keySource ? t('Saved. Enter a new key to replace it.') : ''}
                  maxLength={200}
                />
                {keySource === 'settings' && (
                  <button
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => save({ [keyField]: '' })}
                  >
                    {t('Remove key')}
                  </button>
                )}
              </div>
            )}
            <p className="hint small faint">
              {t(info.keyHint!)}{' '}
              <a href={info.docs} target="_blank" rel="noopener noreferrer">
                {t('Developer documentation')} <ExternalLink size={11} />
              </a>
            </p>
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <span className="grow small">
            {settings.gifSearch
              ? t('GIF search is on.')
              : provider !== 'off' && !keySource && !key
                ? t('Add an API key to turn on search.')
                : ''}
          </span>
          <button
            className="btn btn-primary"
            disabled={busy || (provider === settings.gifProvider && !key)}
            onClick={() =>
              save({
                gifProvider: provider,
                ...(key && provider !== 'off' ? { [keyField]: key } : {}),
              })
            }
          >
            {t('Save')}
          </button>
        </div>
      </div>

      <div className="card">
        <h3>{t('Content & privacy')}</h3>
        <div className="field">
          <label htmlFor="gif-rating">{t('Highest content rating')}</label>
          <select
            id="gif-rating"
            className="input"
            value={settings.gifRating}
            disabled={busy}
            onChange={(e) => save({ gifRating: e.target.value })}
          >
            {RATINGS.map((r) => (
              <option key={r.id} value={r.id}>
                {t(r.label)}
              </option>
            ))}
          </select>
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={settings.gifProxy}
            disabled={busy}
            onChange={(e) => save({ gifProxy: e.target.checked })}
          />
          <span>
            <strong>{t('Load GIFs through this server')}</strong>
            <div className="faint small">
              {t(
                "Recommended. Viewers' IP addresses and browsers aren't shared with the provider. Turn off to save server bandwidth; GIFs then load straight from the provider.",
              )}
            </div>
          </span>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={settings.gifLibrary}
            disabled={busy}
            onChange={(e) => save({ gifLibrary: e.target.checked })}
          />
          <span>
            <strong>{t("Organization's GIF library")}</strong>
            <div className="faint small">
              {t(
                'GIFs your members upload, stored on this server. Works without any provider. Members can add GIFs from the GIF picker.',
              )}
            </div>
          </span>
        </label>
      </div>
    </>
  );
}

function Library() {
  const users = useStore((s) => s.users);
  const enabled = useStore((s) => s.settings?.gifLibrary ?? true);
  const [items, setItems] = useState<GifLibraryItem[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    api
      .get<GifSearchResult>('/gifs/search?source=library&limit=50')
      .then((r) => setItems(r.items as GifLibraryItem[]))
      .catch(toastError);
  }, [enabled]);
  if (!enabled) return null;
  const remove = async (g: GifLibraryItem) => {
    if (
      !(await confirmDialog({
        title: t('Remove "{title}" from the library?', { title: g.title || t('GIF') }),
        body: t('Messages that already use it keep it.'),
        confirmLabel: t('Remove'),
        danger: true,
      }))
    )
      return;
    try {
      await api.del(`/gifs/library/${g.id}`);
      setItems((prev) => prev?.filter((x) => x.id !== g.id) ?? null);
    } catch (err) {
      toastError(err);
    }
  };
  return (
    <div className="card">
      <h3>{t('GIF library')}</h3>
      {!items ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState title={t('No GIFs in the library yet')}>
          {t('Members can add GIFs from the GIF button in the message box.')}
        </EmptyState>
      ) : (
        <div className="admin-gif-grid">
          {items.map((g) => {
            const { width, height } = fitGif(g, 160, 120);
            return (
              <div key={g.id} className="admin-gif">
                <GifMedia gif={g} width={width} height={height} playing={false} />
                <div className="small ellipsis">{g.title || t('Untitled')}</div>
                <div className="faint small ellipsis">
                  {g.tags.length ? g.tags.join(', ') : displayName(users[g.createdBy])}
                </div>
                <button
                  className="icon-btn icon-btn-sm del"
                  onClick={() => remove(g)}
                  aria-label={t('Remove {title}', { title: g.title || t('GIF') })}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Gifs() {
  return (
    <>
      <SectionTitle title={t('GIFs')} />
      <ProviderSettings />
      <Library />
    </>
  );
}
