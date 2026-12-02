// SPDX-License-Identifier: AGPL-3.0-only
// User groups (@handles), custom emoji and emoji packs.
import { createWriteStream, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CustomEmojiInput,
  EMOJI_NAME_RE,
  EmojiPackImportInput,
  UserGroupInput,
  type CustomEmoji,
  type UserGroup,
} from '@opensuite/chat-shared';
import type { Ctx } from '../../context.js';
import { openZip, ZipWriter } from '../../lib/zip.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { ulid } from '../../lib/ids.js';
import { route } from '../../lib/route.js';
import { nowIso } from '../../lib/time.js';
import { isUsernameTaken } from '../users/service.js';
import { audit } from './audit.js';

export async function listGroups(ctx: Ctx): Promise<UserGroup[]> {
  const groups = await ctx.db.selectFrom('user_groups').selectAll().orderBy('handle').execute();
  const members = await ctx.db.selectFrom('user_group_members').selectAll().execute();
  return groups.map((g) => ({
    id: g.id,
    handle: g.handle,
    name: g.name,
    description: g.description,
    memberIds: members.filter((m) => m.group_id === g.id).map((m) => m.user_id),
  }));
}

export async function listCustomEmoji(ctx: Ctx): Promise<CustomEmoji[]> {
  const rows = await ctx.db
    .selectFrom('custom_emoji')
    .selectAll()
    .orderBy('pack')
    .orderBy('name')
    .execute();
  return rows.map((e) => ({
    name: e.name,
    url: `/api/v1/files/${e.file_id}/${e.name}`,
    createdBy: e.created_by,
    pack: e.pack,
  }));
}

const MAX_EMOJI_BYTES = 256 * 1024;
const MAX_PACK_ENTRIES = 2000;

/** Identify an emoji image by its content, not its file name. */
export function sniffImage(b: Buffer): string | null {
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (b.length >= 6 && b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

/** "Party Parrot!.gif" → "party_parrot" (or null if nothing usable is left). */
export function emojiNameFromFile(file: string): string | null {
  const base = path.posix.basename(file.replace(/\\/g, '/')).replace(/\.[^.]+$/, '');
  const name = base
    .toLowerCase()
    .replace(/[^a-z0-9_+-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return EMOJI_NAME_RE.test(name) ? name : null;
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), 'ochat-emoji-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function publishGroup(ctx: Ctx, id: string) {
  const g = (await listGroups(ctx)).find((x) => x.id === id);
  if (g) ctx.hub.broadcast('group.updated', { group: g });
  return g;
}

export function directoryRoutes(app: FastifyInstance, ctx: Ctx) {
  route(app, ctx, {
    method: 'GET',
    url: '/groups',
    summary: 'List user groups',
    tags: ['groups'],
    handler: () => listGroups(ctx),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/groups',
    summary: 'Create a user group (mentionable as @handle)',
    tags: ['groups'],
    auth: 'admin',
    body: UserGroupInput,
    handler: async ({ user, body, ip }) => {
      if (await isUsernameTaken(ctx, body.handle)) throw conflict('That handle is already in use');
      const id = ulid();
      await ctx.db
        .insertInto('user_groups')
        .values({
          id,
          handle: body.handle,
          name: body.name,
          description: body.description,
          created_by: user.id,
          created_at: nowIso(),
        })
        .execute();
      if (body.memberIds.length) {
        await ctx.db
          .insertInto('user_group_members')
          .values(body.memberIds.map((uid) => ({ group_id: id, user_id: uid })))
          .onConflict((oc) => oc.doNothing())
          .execute();
      }
      await audit(ctx, {
        actorId: user.id,
        action: 'group.created',
        targetType: 'group',
        targetId: id,
        ip,
      });
      return publishGroup(ctx, id);
    },
  });

  route(app, ctx, {
    method: 'PATCH',
    url: '/groups/:id',
    summary: 'Update a user group',
    tags: ['groups'],
    auth: 'admin',
    body: UserGroupInput.partial(),
    handler: async ({ user, body, params, ip }) => {
      const g = await ctx.db
        .selectFrom('user_groups')
        .selectAll()
        .where('id', '=', params.id!)
        .executeTakeFirst();
      if (!g) throw notFound('Group');
      if (body.handle && body.handle !== g.handle && (await isUsernameTaken(ctx, body.handle)))
        throw conflict('That handle is already in use');
      await ctx.db
        .updateTable('user_groups')
        .set({ handle: body.handle, name: body.name, description: body.description })
        .where('id', '=', g.id)
        .execute();
      if (body.memberIds) {
        await ctx.db.deleteFrom('user_group_members').where('group_id', '=', g.id).execute();
        if (body.memberIds.length) {
          await ctx.db
            .insertInto('user_group_members')
            .values(body.memberIds.map((uid) => ({ group_id: g.id, user_id: uid })))
            .onConflict((oc) => oc.doNothing())
            .execute();
        }
      }
      await audit(ctx, {
        actorId: user.id,
        action: 'group.updated',
        targetType: 'group',
        targetId: g.id,
        ip,
      });
      return publishGroup(ctx, g.id);
    },
  });

  route(app, ctx, {
    method: 'DELETE',
    url: '/groups/:id',
    summary: 'Delete a user group',
    tags: ['groups'],
    auth: 'admin',
    handler: async ({ user, params, ip }) => {
      await ctx.db.deleteFrom('user_groups').where('id', '=', params.id!).execute();
      ctx.hub.broadcast('group.deleted', { groupId: params.id! });
      await audit(ctx, {
        actorId: user.id,
        action: 'group.deleted',
        targetType: 'group',
        targetId: params.id!,
        ip,
      });
    },
  });

  route(app, ctx, {
    method: 'GET',
    url: '/emoji',
    summary: 'List custom emoji',
    tags: ['emoji'],
    handler: () => listCustomEmoji(ctx),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/emoji',
    summary: 'Add a custom emoji from an uploaded image',
    tags: ['emoji'],
    auth: 'member',
    body: CustomEmojiInput,
    handler: async ({ user, body }) => {
      const f = await ctx.db
        .selectFrom('files')
        .selectAll()
        .where('id', '=', body.fileId)
        .executeTakeFirst();
      if (!f || f.uploader_id !== user.id || !f.mime.startsWith('image/'))
        throw badRequest('Upload an image first');
      if (Number(f.size) > 256 * 1024) throw badRequest('Emoji images must be under 256 KB');
      const exists = await ctx.db
        .selectFrom('custom_emoji')
        .select('name')
        .where('name', '=', body.name)
        .executeTakeFirst();
      if (exists) throw conflict(`:${body.name}: already exists`);
      await ctx.db.updateTable('files').set({ purpose: 'emoji' }).where('id', '=', f.id).execute();
      await ctx.db
        .insertInto('custom_emoji')
        .values({
          name: body.name,
          file_id: f.id,
          created_by: user.id,
          created_at: nowIso(),
          pack: body.pack,
        })
        .execute();
      const emoji = await listCustomEmoji(ctx);
      ctx.hub.broadcast('emoji.updated', { emoji });
      return emoji;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/emoji/import',
    summary:
      'Import an emoji pack from an uploaded ZIP of PNG, GIF, WebP or JPEG images (file names become emoji names)',
    tags: ['emoji'],
    auth: 'admin',
    rateLimit: { max: 10, timeWindow: '1 minute' },
    body: EmojiPackImportInput,
    handler: async ({ user, body, ip }) => {
      const f = await ctx.db
        .selectFrom('files')
        .selectAll()
        .where('id', '=', body.fileId)
        .executeTakeFirst();
      if (!f || f.uploader_id !== user.id || f.message_id) throw badRequest('Upload the ZIP first');
      const added: string[] = [];
      const replaced: string[] = [];
      const skipped: { file: string; reason: string }[] = [];
      await withTempDir(async (dir) => {
        const zipPath = path.join(dir, 'pack.zip');
        await pipeline(await ctx.storage.get(f.storage_key), createWriteStream(zipPath));
        let zip;
        try {
          zip = openZip(zipPath);
        } catch {
          throw badRequest('That file is not a ZIP archive');
        }
        try {
          const entries = zip.entries.filter(
            (e) =>
              !e.name.endsWith('/') &&
              !e.name.split('/').some((part) => part.startsWith('.') || part === '__MACOSX'),
          );
          if (entries.length > MAX_PACK_ENTRIES)
            throw badRequest(`A pack can have at most ${MAX_PACK_ENTRIES} images`);
          const existing = new Map(
            (await ctx.db.selectFrom('custom_emoji').selectAll().execute()).map((e) => [e.name, e]),
          );
          const seen = new Set<string>();
          for (const entry of entries) {
            const name = emojiNameFromFile(entry.name);
            if (!name) {
              skipped.push({ file: entry.name, reason: 'name' });
              continue;
            }
            if (seen.has(name)) {
              skipped.push({ file: entry.name, reason: 'duplicate' });
              continue;
            }
            if (entry.size > MAX_EMOJI_BYTES) {
              skipped.push({ file: entry.name, reason: 'too_large' });
              continue;
            }
            const prev = existing.get(name);
            if (prev && !body.overwrite) {
              skipped.push({ file: entry.name, reason: 'exists' });
              continue;
            }
            const data = entry.read();
            const mime = sniffImage(data);
            if (!mime) {
              skipped.push({ file: entry.name, reason: 'not_image' });
              continue;
            }
            seen.add(name);
            const id = ulid();
            const key = `${id.slice(0, 2)}/${id}`;
            await ctx.storage.put(key, Readable.from([data]), data.length, mime);
            await ctx.db
              .insertInto('files')
              .values({
                id,
                uploader_id: user.id,
                purpose: 'emoji',
                channel_id: null,
                message_id: null,
                name: `${name}.${mime.split('/')[1]}`,
                mime,
                size: data.length,
                storage_key: key,
                width: null,
                height: null,
                created_at: nowIso(),
              })
              .execute();
            if (prev) {
              await ctx.db
                .updateTable('custom_emoji')
                .set({ file_id: id, pack: body.pack, created_by: user.id })
                .where('name', '=', name)
                .execute();
              replaced.push(name);
            } else {
              await ctx.db
                .insertInto('custom_emoji')
                .values({
                  name,
                  file_id: id,
                  created_by: user.id,
                  created_at: nowIso(),
                  pack: body.pack,
                })
                .execute();
              added.push(name);
            }
          }
        } finally {
          zip.close();
        }
      });
      // The uploaded ZIP itself is no longer needed.
      await ctx.db.deleteFrom('files').where('id', '=', f.id).execute();
      await ctx.storage.delete(f.storage_key).catch(() => {});
      const emoji = await listCustomEmoji(ctx);
      ctx.hub.broadcast('emoji.updated', { emoji });
      await audit(ctx, {
        actorId: user.id,
        action: 'emoji.pack_imported',
        targetType: 'org',
        ip,
        metadata: {
          pack: body.pack,
          added: added.length,
          replaced: replaced.length,
          skipped: skipped.length,
        },
      });
      return { added, replaced, skipped, emoji };
    },
  });

  route(app, ctx, {
    method: 'GET',
    url: '/emoji/export',
    summary: 'Download custom emoji as a ZIP (one pack, or all), ready to import elsewhere',
    tags: ['emoji'],
    auth: 'admin',
    query: z.object({ pack: z.string().max(40).optional() }),
    handler: async ({ query, reply }) => {
      let q = ctx.db
        .selectFrom('custom_emoji as e')
        .innerJoin('files as f', 'f.id', 'e.file_id')
        .select(['e.name', 'f.storage_key', 'f.mime']);
      if (query.pack !== undefined) q = q.where('e.pack', '=', query.pack);
      const rows = await q.orderBy('e.name').execute();
      if (!rows.length) throw notFound('Emoji');
      const body = await withTempDir(async (dir) => {
        const file = path.join(dir, 'emoji.zip');
        const zip = new ZipWriter(file);
        for (const r of rows) {
          const chunks: Buffer[] = [];
          for await (const c of await ctx.storage.get(r.storage_key)) chunks.push(c as Buffer);
          const ext = r.mime.split('/')[1] === 'jpeg' ? 'jpg' : r.mime.split('/')[1];
          await zip.add(`${r.name}.${ext}`, Buffer.concat(chunks));
        }
        await zip.close();
        return readFileSync(file);
      });
      const label = (query.pack || 'emoji').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 40) || 'emoji';
      reply.header('Content-Type', 'application/zip');
      reply.header('Content-Disposition', `attachment; filename="${label}.zip"`);
      return reply.send(body);
    },
  });

  route(app, ctx, {
    method: 'DELETE',
    url: '/emoji/packs/:pack',
    summary: 'Remove every custom emoji in a pack',
    tags: ['emoji'],
    auth: 'admin',
    handler: async ({ user, params, ip }) => {
      const pack = decodeURIComponent(params.pack!);
      const res = await ctx.db
        .deleteFrom('custom_emoji')
        .where('pack', '=', pack)
        .executeTakeFirst();
      ctx.hub.broadcast('emoji.updated', { emoji: await listCustomEmoji(ctx) });
      await audit(ctx, {
        actorId: user.id,
        action: 'emoji.pack_removed',
        targetType: 'org',
        ip,
        metadata: { pack, removed: Number(res.numDeletedRows) },
      });
    },
  });

  route(app, ctx, {
    method: 'DELETE',
    url: '/emoji/:name',
    summary: 'Remove a custom emoji',
    tags: ['emoji'],
    auth: 'member',
    handler: async ({ user, params }) => {
      const e = await ctx.db
        .selectFrom('custom_emoji')
        .selectAll()
        .where('name', '=', params.name!)
        .executeTakeFirst();
      if (!e) throw notFound('Emoji');
      if (e.created_by !== user.id && user.role !== 'admin' && user.role !== 'owner')
        throw forbidden();
      await ctx.db.deleteFrom('custom_emoji').where('name', '=', e.name).execute();
      ctx.hub.broadcast('emoji.updated', { emoji: await listCustomEmoji(ctx) });
    },
  });
}
