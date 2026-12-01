// SPDX-License-Identifier: AGPL-3.0-only
// Quick-reaction sets and per-channel reaction rules.
// Presets use standard Unicode emoji only (rendered with the platform's emoji font).

export interface ReactionPreset {
  id: string;
  name: string;
  description: string;
  emoji: string[];
}

export const REACTION_PRESETS: ReactionPreset[] = [
  {
    id: 'classic',
    name: 'Classic',
    description: 'A balanced set for everyday team chat.',
    emoji: ['👍', '❤️', '😂', '🎉', '👀', '✅', '🙏', '🔥'],
  },
  {
    id: 'six',
    name: 'Six classics',
    description: 'The six quick reactions familiar from popular mobile messengers.',
    emoji: ['👍', '❤️', '😂', '😮', '😢', '🙏'],
  },
  {
    id: 'expressive',
    name: 'Expressive',
    description: 'A wide palette for lively communities.',
    emoji: [
      '👍',
      '👎',
      '❤️',
      '🔥',
      '🥰',
      '👏',
      '😁',
      '🤔',
      '🤯',
      '😱',
      '😢',
      '🎉',
      '🤩',
      '🙏',
      '👌',
      '💯',
    ],
  },
  {
    id: 'work',
    name: 'Work',
    description: 'Acknowledge, review and approve at a glance.',
    emoji: ['✅', '👀', '👍', '🙏', '🎉', '❓', '🚀', '➕'],
  },
];

export const MAX_QUICK_REACTIONS = 16;

/** The org default before an admin picks one. */
export const DEFAULT_QUICK_REACTIONS = REACTION_PRESETS[0]!.emoji;

/**
 * Which reactions a channel accepts:
 * - `all`: any emoji (the default),
 * - `set`: only the listed emoji,
 * - `none`: reactions are turned off.
 */
export interface ReactionPolicy {
  mode: 'all' | 'set' | 'none';
  emoji: string[];
}

export const DEFAULT_REACTION_POLICY: ReactionPolicy = { mode: 'all', emoji: [] };

export function isReactionAllowed(policy: ReactionPolicy | null | undefined, emoji: string) {
  const p = policy ?? DEFAULT_REACTION_POLICY;
  if (p.mode === 'none') return false;
  if (p.mode === 'set') return p.emoji.includes(emoji);
  return true;
}

/** The quick reactions to offer a user: their own choice, else the org's, filtered by the channel. */
export function quickReactionsFor(
  orgDefault: string[] | null | undefined,
  personal: string[] | null | undefined,
  policy?: ReactionPolicy | null,
): string[] {
  const base = personal?.length
    ? personal
    : orgDefault?.length
      ? orgDefault
      : DEFAULT_QUICK_REACTIONS;
  if (!policy || policy.mode === 'all') return base;
  if (policy.mode === 'none') return [];
  const allowed = base.filter((e) => policy.emoji.includes(e));
  return allowed.length ? allowed : policy.emoji.slice(0, 8);
}
