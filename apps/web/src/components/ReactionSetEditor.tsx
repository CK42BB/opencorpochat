// SPDX-License-Identifier: AGPL-3.0-only
// Edit a set of reactions: start from a preset, add any emoji (including custom ones),
// remove or reorder.
import { useState } from 'react';
import { ChevronLeft, Plus, X } from 'lucide-react';
import { REACTION_PRESETS, type ReactionPreset } from '@opensuite/chat-shared';
import { t } from '../lib/i18n';
import { EmojiGlyph, EmojiPicker } from './EmojiPicker';

export function presetFor(emoji: string[]): ReactionPreset | undefined {
  return REACTION_PRESETS.find(
    (p) => p.emoji.length === emoji.length && p.emoji.every((e, i) => e === emoji[i]),
  );
}

export function ReactionSetEditor({
  value,
  onChange,
  max = 16,
  label,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  max?: number;
  label: string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const active = presetFor(value);
  const move = (i: number) => {
    if (i <= 0) return;
    const next = [...value];
    [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
    onChange(next);
  };
  return (
    <div className="reaction-set-editor">
      <div className="reaction-presets" role="radiogroup" aria-label={t('Presets')}>
        {REACTION_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={active?.id === p.id}
            className={`reaction-preset ${active?.id === p.id ? 'active' : ''}`}
            onClick={() => onChange(p.emoji.slice(0, max))}
            title={t(p.description)}
          >
            <span className="name">{t(p.name)}</span>
            <span className="sample" aria-hidden="true">
              {p.emoji.slice(0, 6).join('')}
              {p.emoji.length > 6 ? '…' : ''}
            </span>
          </button>
        ))}
      </div>
      <ul className="reaction-chips" aria-label={label}>
        {value.map((e, i) => (
          <li key={e} className="reaction-chip">
            {i > 0 && (
              <button
                type="button"
                className="icon-btn icon-btn-sm move"
                onClick={() => move(i)}
                aria-label={t('Move {emoji} earlier', { emoji: e })}
              >
                <ChevronLeft size={12} />
              </button>
            )}
            <span className="glyph">
              <EmojiGlyph value={e} />
            </span>
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              onClick={() => onChange(value.filter((x) => x !== e))}
              aria-label={t('Remove {emoji}', { emoji: e })}
              disabled={value.length <= 1}
            >
              <X size={12} />
            </button>
          </li>
        ))}
        {value.length < max && (
          <li>
            <button
              type="button"
              className="btn btn-sm"
              onClick={(ev) => setAnchor(ev.currentTarget)}
              aria-label={t('Add a reaction')}
            >
              <Plus size={14} /> {t('Add')}
            </button>
          </li>
        )}
      </ul>
      {anchor && (
        <EmojiPicker
          anchor={anchor}
          onClose={() => setAnchor(null)}
          quick={[]}
          onPick={(e) => !value.includes(e) && onChange([...value, e].slice(0, max))}
        />
      )}
    </div>
  );
}
