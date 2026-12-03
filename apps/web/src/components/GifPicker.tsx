// SPDX-License-Identifier: AGPL-3.0-only
// GIF picker: search the configured provider (through the server) or the organization's
// own GIF library, and add to the library.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, Upload } from 'lucide-react';
import type { Gif, GifLibraryItem, GifSearchResult, GifSource } from '@opensuite/chat-shared';
import { api, imageSize, uploadFile } from '../lib/api';
import { toast, toastError, useStore } from '../lib/store';
import { useAutoplayGifs } from '../lib/reactions';
import { t } from '../lib/i18n';
import { Popover, Spinner } from './ui';
import { fitGif, GifMedia } from './Gif';

const ATTRIBUTION: Record<GifSource, string> = {
  giphy: 'Powered by GIPHY',
  tenor: 'Powered by Tenor',
  library: "Your organization's GIFs",
};

export function useGifSources(): GifSource[] {
  const s = useStore((st) => st.settings);
  if (!s) return [];
  const out: GifSource[] = [];
  if (s.gifSearch && s.gifProvider !== 'off') out.push(s.gifProvider);
  if (s.gifLibrary) out.push('library');
  return out;
}

function LibraryUpload({ onAdded }: { onAdded: (g: GifLibraryItem) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const choose = (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(gif|webp|png)$/.test(f.type))
      return toast(t('Choose a GIF, WebP or PNG image'), 'error');
    if (f.size > 10 * 1024 * 1024) return toast(t('GIFs must be under 10 MB'), 'error');
    setFile(f);
  };
  const add = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const info = await uploadFile(file, undefined, await imageSize(file)).promise;
      const list = tags
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 20);
      onAdded(await api.post<GifLibraryItem>('/gifs/library', { fileId: info.id, tags: list }));
      toast(t('Added to the GIF library'), 'success');
      setFile(null);
      setTags('');
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };
  if (file)
    return (
      <form
        className="row gif-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          className="input"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder={t('Tags, separated by commas')}
          aria-label={t('Tags for {name}', { name: file.name })}
          autoFocus
          maxLength={400}
        />
        <button className="btn btn-sm btn-primary" disabled={busy}>
          {t('Add')}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFile(null)}>
          {t('Cancel')}
        </button>
      </form>
    );
  return (
    <>
      <button
        className="btn btn-sm btn-ghost"
        onClick={() => input.current?.click()}
        title={t('Only add GIFs you have the rights to share')}
      >
        <Upload size={14} /> {t('Add a GIF')}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/gif,image/webp,image/png"
        hidden
        onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ''))}
      />
    </>
  );
}

export function GifPicker({
  anchor,
  onPick,
  onClose,
}: {
  anchor: HTMLElement | null;
  onPick: (gif: Gif) => void;
  onClose: () => void;
}) {
  const sources = useGifSources();
  const role = useStore((s) => s.me?.role);
  const autoplay = useAutoplayGifs();
  const [source, setSource] = useState<GifSource>(sources[0] ?? 'library');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Gif[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);

  const load = useCallback(
    async (query: string, pos: string | null) => {
      const id = ++reqId.current;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ source, q: query, limit: '24' });
        if (pos) params.set('pos', pos);
        const r = await api.get<GifSearchResult>(`/gifs/search?${params}`);
        if (id !== reqId.current) return;
        setItems((prev) => {
          const merged = pos ? [...prev, ...r.items] : r.items;
          return merged.filter((g, i) => merged.findIndex((x) => x.id === g.id) === i);
        });
        setNext(r.next);
      } catch (err) {
        if (id === reqId.current) setError((err as Error).message);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [source],
  );

  useEffect(() => {
    const h = setTimeout(() => load(q.trim(), null), q ? 300 : 0);
    return () => clearTimeout(h);
  }, [q, load]);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (next && !loading && el.scrollTop + el.clientHeight > el.scrollHeight - 200)
      load(q.trim(), next);
  };

  const pick = (g: Gif) => {
    onPick(g);
    onClose();
  };

  const placeholder =
    source === 'library'
      ? t('Search your GIF library')
      : t('Search {source}', { source: source === 'giphy' ? 'GIPHY' : 'Tenor' });

  return (
    <Popover anchor={anchor} onClose={onClose} placement="top-start">
      <div className="gif-picker" role="dialog" aria-label={t('Choose a GIF')}>
        {sources.length > 1 && (
          <div className="tabs" role="tablist">
            {sources.map((s) => (
              <button
                key={s}
                role="tab"
                aria-selected={s === source}
                className={`tab ${s === source ? 'active' : ''}`}
                onClick={() => (setSource(s), setItems([]), setNext(null))}
              >
                {s === 'library' ? t('Library') : s === 'giphy' ? 'GIPHY' : 'Tenor'}
              </button>
            ))}
          </div>
        )}
        <div className="gif-search">
          <Search size={15} className="faint" />
          <input
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            autoFocus
            maxLength={100}
          />
        </div>
        <div className="gif-results" onScroll={onScroll} role="listbox" aria-busy={loading}>
          {error ? (
            <div className="gif-empty error-text small">{error}</div>
          ) : items.length === 0 && !loading ? (
            <div className="gif-empty faint small">
              {source === 'library' && !q
                ? t('No GIFs in your library yet.')
                : t('No GIFs found. Try another search.')}
            </div>
          ) : (
            <div className="gif-columns">
              {items.map((g) => {
                const { width, height } = fitGif(g, 150, 400);
                return (
                  <button
                    key={`${g.source}:${g.id}`}
                    className="gif-item"
                    role="option"
                    aria-selected={false}
                    onClick={() => pick(g)}
                    title={g.title || undefined}
                  >
                    <GifMedia gif={g} width={width} height={height} playing={autoplay} />
                  </button>
                );
              })}
            </div>
          )}
          {loading && (
            <div className="gif-empty">
              <Spinner />
            </div>
          )}
        </div>
        <div className="gif-footer faint small">
          <span className="grow">{t(ATTRIBUTION[source])}</span>
          {source === 'library' && role && role !== 'guest' && (
            <LibraryUpload onAdded={(g) => setItems((prev) => [g, ...prev])} />
          )}
        </div>
      </div>
    </Popover>
  );
}
