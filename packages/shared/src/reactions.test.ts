// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUICK_REACTIONS,
  isReactionAllowed,
  quickReactionsFor,
  REACTION_PRESETS,
} from './reactions.js';
import { OrgSettingsInput, PreferencesInput, ReactionPolicyInput } from './schemas.js';

describe('reaction policies', () => {
  it('allows any emoji by default', () => {
    expect(isReactionAllowed(null, '🎉')).toBe(true);
    expect(isReactionAllowed({ mode: 'all', emoji: [] }, ':parrot:')).toBe(true);
  });
  it('limits to a set, or turns reactions off', () => {
    const set = { mode: 'set' as const, emoji: ['👍', ':ship_it:'] };
    expect(isReactionAllowed(set, '👍')).toBe(true);
    expect(isReactionAllowed(set, ':ship_it:')).toBe(true);
    expect(isReactionAllowed(set, '🎉')).toBe(false);
    expect(isReactionAllowed({ mode: 'none', emoji: ['👍'] }, '👍')).toBe(false);
  });
});

describe('quick reactions', () => {
  it('prefers the personal set, then the org set, then the default', () => {
    expect(quickReactionsFor(null, null)).toEqual(DEFAULT_QUICK_REACTIONS);
    expect(quickReactionsFor(['👍', '❤️'], null)).toEqual(['👍', '❤️']);
    expect(quickReactionsFor(['👍', '❤️'], ['🔥'])).toEqual(['🔥']);
  });
  it('stays within the channel rules', () => {
    const set = { mode: 'set' as const, emoji: ['✅', '❤️', '👀'] };
    expect(quickReactionsFor(['👍', '❤️'], null, set)).toEqual(['❤️']);
    // Nothing in common: offer the channel's own set.
    expect(quickReactionsFor(['🔥'], null, set)).toEqual(['✅', '❤️', '👀']);
    expect(quickReactionsFor(['👍'], null, { mode: 'none', emoji: [] })).toEqual([]);
  });
  it('ships presets made of distinct emoji', () => {
    for (const p of REACTION_PRESETS) {
      expect(new Set(p.emoji).size).toBe(p.emoji.length);
      expect(OrgSettingsInput.safeParse({ quickReactions: p.emoji }).success).toBe(true);
    }
  });
  it('validates sets', () => {
    expect(OrgSettingsInput.safeParse({ quickReactions: [] }).success).toBe(false);
    expect(OrgSettingsInput.safeParse({ quickReactions: Array(17).fill('👍') }).success).toBe(
      false,
    );
    expect(PreferencesInput.safeParse({ quickReactions: null }).success).toBe(true);
    expect(ReactionPolicyInput.safeParse({ mode: 'sometimes' }).success).toBe(false);
    expect(ReactionPolicyInput.parse({ mode: 'none' })).toEqual({ mode: 'none', emoji: [] });
  });
});
