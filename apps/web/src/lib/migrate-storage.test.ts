// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { migrateLegacyStorage } from './migrate-storage';

describe('migrateLegacyStorage', () => {
  it('moves ocpc.* keys to ochat.* once, keeping newer values', () => {
    localStorage.clear();
    localStorage.setItem('ocpc.draft.c1.', 'hello');
    localStorage.setItem('ocpc.lastChannel', 'old');
    localStorage.setItem('ochat.lastChannel', 'new');
    localStorage.setItem('unrelated', 'x');
    expect(migrateLegacyStorage()).toBe(2);
    expect(localStorage.getItem('ochat.draft.c1.')).toBe('hello');
    expect(localStorage.getItem('ochat.lastChannel')).toBe('new');
    expect(localStorage.getItem('ocpc.draft.c1.')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('x');
    localStorage.setItem('ocpc.recentEmoji', '[]');
    expect(migrateLegacyStorage()).toBe(0);
  });
});
