// SPDX-License-Identifier: AGPL-3.0-only
// One-time move of this browser's saved settings (drafts, collapsed sections, recent emoji,
// last channel) from the pre-rename `ocpc.*` keys to `ochat.*`. Safe to run on every load.

export function migrateLegacyStorage(storage: Storage = localStorage) {
  try {
    if (storage.getItem('ochat.migrated') === '1') return 0;
    let moved = 0;
    for (const key of Object.keys(storage)) {
      if (!key.startsWith('ocpc.')) continue;
      const next = `ochat.${key.slice('ocpc.'.length)}`;
      const value = storage.getItem(key);
      if (value !== null && storage.getItem(next) === null) storage.setItem(next, value);
      storage.removeItem(key);
      moved++;
    }
    storage.setItem('ochat.migrated', '1');
    return moved;
  } catch {
    return 0; // storage disabled or full: nothing to migrate
  }
}
