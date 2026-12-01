// SPDX-License-Identifier: AGPL-3.0-only
// GIFs and reaction sets: a GIF attached to a message, a per-channel reaction policy,
// emoji packs, and the organization's own GIF library.
import type { Kysely } from 'kysely';
import type { Dialect } from '../index.js';

export async function up(db: Kysely<any>, _dialect: Dialect): Promise<void> {
  const s = db.schema;
  // JSON: { source, id, title, url, mp4, still, width, height } with provider URLs or a file id.
  await s.alterTable('messages').addColumn('gif', 'text').execute();
  // JSON ReactionPolicy; null means any emoji.
  await s.alterTable('channels').addColumn('reactions', 'text').execute();
  await s
    .alterTable('custom_emoji')
    .addColumn('pack', 'text', (c) => c.notNull().defaultTo(''))
    .execute();
  await s
    .createTable('gif_library')
    .addColumn('id', 'text', (c) => c.primaryKey())
    .addColumn('file_id', 'text', (c) => c.notNull())
    .addColumn('title', 'text', (c) => c.notNull().defaultTo(''))
    .addColumn('tags', 'text', (c) => c.notNull().defaultTo(''))
    .addColumn('created_by', 'text', (c) => c.notNull())
    .addColumn('created_at', 'text', (c) => c.notNull())
    .execute();
}
