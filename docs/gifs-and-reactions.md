# GIFs, reactions and emoji packs

OpenCorpoChat lets people send GIFs and react with emoji, while admins keep control over what's allowed and where data goes.

- **GIF search** through GIPHY or Tenor, using your organization's own API key. Searches and media go through your server by default, so the provider doesn't see who is searching or viewing.
- **An organization GIF library** that works with no third party at all: members upload GIFs, tag them, and find them in the same picker.
- **Quick reaction sets.** Choose the reactions everyone sees first: one of the presets (for example the six classics familiar from mobile messengers) or your own, including custom emoji. Each person can pick a personal set.
- **Per-channel reaction rules.** Allow any emoji, only a chosen set, or turn reactions off for a channel.
- **Emoji packs.** Import a ZIP of images as a named pack, export packs to move them to another instance, and remove a whole pack at once.

## Sending a GIF

Select the **GIF** button in the message box. Search, or browse what's trending, then select a GIF to send it. If both a provider and the library are on, switch between them with the tabs at the top of the picker.

GIFs play automatically unless your device asks for reduced motion, or you turned off **Settings → Appearance → Play GIFs automatically**. In those cases you see a still frame; select it to play.

## GIF search (GIPHY or Tenor)

GIF search is off until an admin sets it up in **Admin → GIFs**.

1. Get an API key from the provider:
   - **GIPHY:** create an app in the [GIPHY Developers dashboard](https://developers.giphy.com/). New keys start with a low hourly request limit; GIPHY can raise it when you apply for a production key.
   - **Tenor:** enable the Tenor API in a Google Cloud project and create an API key ([Tenor documentation](https://developers.google.com/tenor)).
2. In **Admin → GIFs**, choose the provider, paste the key, and save.

You can set the key on the server instead, which keeps it out of the database and out of backups:

```bash
OCPC_GIPHY_API_KEY=...   # or
OCPC_TENOR_API_KEY=...
```

A key in the environment takes precedence over one entered in the admin console. Either way, keys are never sent to browsers, never included in exports, and never written to the audit log (it records only that a key was set or removed).

You are responsible for following the provider's terms of service, including its attribution requirements. The picker shows "Powered by GIPHY" or "Powered by Tenor", and GIFs in messages show "via GIPHY" or "via Tenor".

### Content rating

**Highest content rating** filters search results. **G** is the default and is recommended for workplaces. GIPHY returns a rating for each GIF and the server re-checks it when a GIF is sent. Tenor applies its content filter to searches.

### Privacy: loading GIFs through your server

With **Load GIFs through this server** on (the default):

- Searches are made by the server, so the provider sees your server's address, not each person's, and can't link searches to people.
- GIF images and videos are fetched by the server and cached briefly in memory, so viewers' IP addresses and browser details aren't shared with the provider either.
- Media links are signed by the server and only work for signed-in people. The server fetches only from the provider's own media hosts, never from any other address.

Turning it off saves server bandwidth: GIFs then load straight from the provider in each viewer's browser, and the animated image is used instead of the smaller video.

### How a sent GIF is stored

When someone picks a GIF, the client sends only the provider and the GIF's id. The server looks the GIF up itself, from its own recent search results or from the provider's API. It never trusts a URL sent by a client. The message stores the GIF's id, title, size and the provider's media URLs. It doesn't store a copy of the GIF, so if the provider removes it, the message shows "GIF unavailable".

## The organization's GIF library

The library is on by default and needs no provider. Members (not guests) can add GIFs from the picker's **Library** tab with **Add a GIF**. Tags help people find them. GIF, animated WebP and animated PNG files up to 10 MB are accepted. Only add GIFs you have the rights to share.

Admins manage the library in **Admin → GIFs**. Removing a GIF from the library doesn't remove it from messages that already used it. Library GIFs are stored with your other files and are included in exports (`gif` records).

## Reactions

### Quick reactions

The quick reactions appear first in the reaction picker, and the first three appear when you hover over a message. Admins set the organization's default set in **Admin → Emoji & reactions**:

| Preset           | Reactions                      |
| ---------------- | ------------------------------ |
| **Classic**      | 👍 ❤️ 😂 🎉 👀 ✅ 🙏 🔥        |
| **Six classics** | 👍 ❤️ 😂 😮 😢 🙏              |
| **Expressive**   | A wide palette of 16 reactions |
| **Work**         | ✅ 👀 👍 🙏 🎉 ❓ 🚀 ➕        |

Or build your own set of up to 16, including custom emoji. Each person can override the set in **Settings → Appearance → Quick reactions**.

### Reaction rules for a channel

Channel managers choose which reactions a channel accepts in **Channel details → Settings → Reactions**:

- **Any emoji** (the default).
- **Only a chosen set**: the picker offers only those reactions, and the server refuses others. Useful for announcement channels (for example, just ✅ and 👀) or for a calm, focused channel.
- **Off**: no new reactions.

Existing reactions stay visible, and people can always remove their own.

## Emoji packs

In **Admin → Emoji & reactions → Import an emoji pack**, upload a ZIP of PNG, GIF, WebP or JPEG images:

- Each image becomes an emoji named after its file: `Party Parrot.gif` becomes `:party_parrot:`. Folders inside the ZIP are ignored.
- Images must be under 256 KB. The server checks each file's contents, not its extension, and skips anything that isn't an image.
- Emoji whose name already exists are skipped, unless you choose **Replace existing emoji with the same name**.
- The result lists everything that was skipped, and why.

Packs appear as their own section in the emoji picker. Admins can **Export** a pack (or everything) as a ZIP in the same format, to import into another instance, or **Remove pack** to delete all of its emoji. Messages that used a removed emoji show its name as text.

Only import images you have the rights to use.

## API

| Endpoint                                                        | What it does                                                               |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /api/v1/gifs/search`                                       | Search (`q`), page (`pos`), choose `source` (`giphy`, `tenor`, `library`). |
| `POST /api/v1/channels/:id/messages` with `gif: { source, id }` | Send a GIF.                                                                |
| `POST /api/v1/gifs/library`                                     | Add an uploaded file to the library (`fileId`, `title`, `tags`).           |
| `DELETE /api/v1/gifs/library/:id`                               | Remove a library GIF (admins, or whoever added it).                        |
| `PATCH /api/v1/channels/:id` with `reactions: { mode, emoji }`  | Set a channel's reaction rules.                                            |
| `POST /api/v1/emoji/import`                                     | Import a pack (`fileId` of an uploaded ZIP, `pack`, `overwrite`).          |
| `GET /api/v1/emoji/export?pack=`                                | Download a pack, or every custom emoji, as a ZIP.                          |
| `DELETE /api/v1/emoji/packs/:pack`                              | Remove every emoji in a pack.                                              |

The full reference is at `/api/v1/openapi.json` on your instance.

---

"GIPHY" and "Tenor" are trademarks of their respective owners. They are named here only to describe compatibility; OpenCorpoChat is not affiliated with either. OpenCorpoChat ships no third-party emoji or GIF artwork: emoji are drawn by your device's emoji font, and GIFs come from the provider or your own library.
