// SPDX-License-Identifier: AGPL-3.0-only
// Admin: the organization's quick reactions, custom emoji and emoji packs.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, PackageOpen, Trash2, Upload } from 'lucide-react';
import {
  DEFAULT_QUICK_REACTIONS,
  EMOJI_NAME_RE,
  type CustomEmoji,
  type OrgSettings,
} from '@opensuite/chat-shared';
import { api, uploadFile } from '../lib/api';
import { displayName, toast, toastError, useStore } from '../lib/store';
import { t } from '../lib/i18n';
import { confirmDialog, EmptyState } from '../components/ui';
import { ReactionSetEditor } from '../components/ReactionSetEditor';
import { SectionTitle } from './common';

function QuickReactions() {
  const current = useStore((s) => s.settings?.quickReactions ?? DEFAULT_QUICK_REACTIONS);
  const [draft, setDraft] = useState(current);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(current);
  const save = async () => {
    setBusy(true);
    try {
      const settings = await api.patch<OrgSettings>('/admin/settings', { quickReactions: draft });
      useStore.setState({ settings });
      toast(t('Quick reactions saved'), 'success');
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <h3>{t('Quick reactions')}</h3>
      <p className="faint small">
        {t(
          'The reactions everyone sees first, and the first three on hover. People can choose their own in their preferences, and channel managers can limit which reactions a channel accepts.',
        )}
      </p>
      <ReactionSetEditor value={draft} onChange={setDraft} label={t('Quick reactions')} />
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button
          className="btn btn-ghost"
          disabled={!dirty || busy}
          onClick={() => setDraft(current)}
        >
          {t('Reset')}
        </button>
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>
          {t('Save')}
        </button>
      </div>
    </div>
  );
}

interface ImportResult {
  added: string[];
  replaced: string[];
  skipped: { file: string; reason: string }[];
}

const SKIP_REASONS: Record<string, string> = {
  name: 'no usable name',
  duplicate: 'duplicate name',
  too_large: 'over 256 KB',
  exists: 'already exists',
  not_image: 'not a PNG, GIF, WebP or JPEG image',
};

function ImportPack() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pack, setPack] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const run = async () => {
    if (!file) return;
    setBusy(true);
    setResult(null);
    try {
      const info = await uploadFile(file).promise;
      const r = await api.post<ImportResult & { emoji: CustomEmoji[] }>('/emoji/import', {
        fileId: info.id,
        pack: pack.trim(),
        overwrite,
      });
      useStore.setState({ emoji: r.emoji });
      setResult(r);
      setFile(null);
      toast(
        t('{n} emoji added', { n: r.added.length + r.replaced.length }),
        r.added.length + r.replaced.length ? 'success' : 'info',
      );
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <h3>{t('Import an emoji pack')}</h3>
      <p className="faint small">
        {t(
          'Upload a ZIP of PNG, GIF, WebP or JPEG images, each under 256 KB. File names become emoji names, so "party parrot.gif" becomes :party_parrot:. Only import images you have the rights to use.',
        )}
      </p>
      <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <button className="btn" onClick={() => input.current?.click()}>
          <Upload size={15} /> {file ? file.name : t('Choose ZIP')}
        </button>
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => (setFile(e.target.files?.[0] ?? null), (e.target.value = ''))}
        />
        <div className="field" style={{ margin: 0, flex: 1, minWidth: 160 }}>
          <label htmlFor="pack-name">{t('Pack name (optional)')}</label>
          <input
            id="pack-name"
            className="input"
            value={pack}
            maxLength={40}
            onChange={(e) => setPack(e.target.value)}
            placeholder={t('e.g. Team mascots')}
          />
        </div>
        <button className="btn btn-primary" disabled={!file || busy} onClick={run}>
          <PackageOpen size={15} /> {t('Import')}
        </button>
      </div>
      <label className="checkbox" style={{ marginTop: 8 }}>
        <input
          type="checkbox"
          checked={overwrite}
          onChange={(e) => setOverwrite(e.target.checked)}
        />
        {t('Replace existing emoji with the same name')}
      </label>
      {result && (
        <div className="small" role="status" style={{ marginTop: 8 }}>
          {t('{a} added, {r} replaced, {s} skipped.', {
            a: result.added.length,
            r: result.replaced.length,
            s: result.skipped.length,
          })}
          {result.skipped.length > 0 && (
            <details>
              <summary>{t('Skipped files')}</summary>
              <ul className="faint">
                {result.skipped.slice(0, 200).map((s) => (
                  <li key={s.file}>
                    <code>{s.file}</code>: {t(SKIP_REASONS[s.reason] ?? s.reason)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

/** Draws a chosen image file onto a canvas (no file-derived URL ever reaches the DOM). */
function ImagePreview({ file, size }: { file: File; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    createImageBitmap(file)
      .then((bmp) => {
        const c = ref.current;
        const ctx = c?.getContext('2d');
        if (cancelled || !c || !ctx) return bmp.close();
        const scale = Math.min(size / bmp.width, size / bmp.height);
        const w = bmp.width * scale;
        const h = bmp.height * scale;
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(bmp, (size - w) / 2, (size - h) / 2, w, h);
        bmp.close();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [file, size]);
  return <canvas ref={ref} width={size} height={size} aria-hidden="true" />;
}

function AddEmoji({ packs }: { packs: string[] }) {
  const [name, setName] = useState('');
  const [pack, setPack] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const valid = EMOJI_NAME_RE.test(name) && !!file;

  const choose = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) return toast(t('Choose an image file'), 'error');
    if (f.size > 256 * 1024) return toast(t('Emoji images must be under 256 KB'), 'error');
    setFile(f);
    if (!name)
      setName(
        f.name
          .replace(/\.[^.]+$/, '')
          .toLowerCase()
          .replace(/[^a-z0-9_+-]/g, '_')
          .slice(0, 64),
      );
  };

  const add = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const info = await uploadFile(file).promise;
      const list = await api.post<CustomEmoji[]>('/emoji', {
        name,
        fileId: info.id,
        pack: pack.trim(),
      });
      useStore.setState({ emoji: list });
      toast(t(':{name}: added', { name }), 'success');
      setName('');
      setFile(null);
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>{t('Add emoji')}</h3>
      <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <button className="btn" onClick={() => input.current?.click()}>
          {file ? <ImagePreview file={file} size={24} /> : <Upload size={15} />}{' '}
          {file ? t('Change image') : t('Choose image')}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/png,image/gif,image/webp,image/jpeg"
          hidden
          onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ''))}
        />
        <div className="field" style={{ margin: 0, flex: 1, minWidth: 160 }}>
          <label htmlFor="emoji-name">{t('Name')}</label>
          <input
            id="emoji-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            placeholder="party_parrot"
          />
        </div>
        <div className="field" style={{ margin: 0, minWidth: 140 }}>
          <label htmlFor="emoji-pack">{t('Pack')}</label>
          <input
            id="emoji-pack"
            className="input"
            value={pack}
            maxLength={40}
            list="emoji-packs"
            onChange={(e) => setPack(e.target.value)}
            placeholder={t('None')}
          />
          <datalist id="emoji-packs">
            {packs.filter(Boolean).map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
        <button className="btn btn-primary" onClick={add} disabled={!valid || busy}>
          {t('Add')}
        </button>
      </div>
      <p className="hint small faint" style={{ marginBottom: 0 }}>
        {t(
          'Square PNG, GIF or WebP under 256 KB. Names use lowercase letters, numbers, _ + and -. Only upload images you have the rights to use.',
        )}
      </p>
    </div>
  );
}

export function Emoji() {
  const emoji = useStore((s) => s.emoji);
  const users = useStore((s) => s.users);
  const groups = useMemo(() => {
    const m = new Map<string, CustomEmoji[]>();
    for (const e of emoji) m.set(e.pack ?? '', [...(m.get(e.pack ?? '') ?? []), e]);
    return [...m.entries()].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  }, [emoji]);

  const remove = async (e: CustomEmoji) => {
    if (
      !(await confirmDialog({
        title: t('Remove :{name}:?', { name: e.name }),
        body: t('Messages that used it will show the text :{name}: instead.', { name: e.name }),
        confirmLabel: t('Remove'),
        danger: true,
      }))
    )
      return;
    try {
      await api.del(`/emoji/${encodeURIComponent(e.name)}`);
    } catch (err) {
      toastError(err);
    }
  };

  const removePack = async (pack: string, count: number) => {
    if (
      !(await confirmDialog({
        title: t('Remove the {pack} pack?', { pack }),
        body: t('This removes {n} emoji. Messages that used them will show their names instead.', {
          n: count,
        }),
        confirmLabel: t('Remove pack'),
        danger: true,
      }))
    )
      return;
    try {
      await api.del(`/emoji/packs/${encodeURIComponent(pack)}`);
    } catch (err) {
      toastError(err);
    }
  };

  return (
    <>
      <SectionTitle title={t('Emoji & reactions')}>
        {emoji.length > 0 && (
          <a className="btn btn-sm" href="/api/v1/emoji/export" download>
            <Download size={14} /> {t('Export all')}
          </a>
        )}
      </SectionTitle>
      <QuickReactions />
      <AddEmoji packs={groups.map(([p]) => p)} />
      <ImportPack />
      {emoji.length === 0 ? (
        <EmptyState title={t('No custom emoji yet')} />
      ) : (
        groups.map(([pack, list]) => (
          <section key={pack || '-'} className="emoji-pack">
            <div className="row" style={{ margin: '16px 0 8px' }}>
              <h4 className="grow" style={{ margin: 0 }}>
                {pack || t('No pack')} <span className="faint small">({list.length})</span>
              </h4>
              {pack && (
                <>
                  <a
                    className="btn btn-sm btn-ghost"
                    href={`/api/v1/emoji/export?pack=${encodeURIComponent(pack)}`}
                    download
                  >
                    <Download size={14} /> {t('Export')}
                  </a>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() => removePack(pack, list.length)}
                  >
                    <Trash2 size={14} /> {t('Remove pack')}
                  </button>
                </>
              )}
            </div>
            <div className="admin-emoji-grid">
              {list.map((e) => (
                <div key={e.name} className="admin-emoji">
                  <img src={e.url} alt={`:${e.name}:`} loading="lazy" />
                  <code className="small">:{e.name}:</code>
                  <span className="faint small ellipsis" style={{ maxWidth: '100%' }}>
                    {displayName(users[e.createdBy])}
                  </span>
                  <button
                    className="icon-btn icon-btn-sm del"
                    onClick={() => remove(e)}
                    aria-label={t('Remove :{name}:', { name: e.name })}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}
