# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **OpenCorpoChat is now OpenChat.** The repository moved to `github.com/CK42BB/open-chat` (the old address redirects). New names: environment variables `OCHAT_*`, the `ochat` command, the `ghcr.io/ck42bb/ochat` image, the `ochat_session` cookie, the `X-Suite-CSRF` / `X-Suite-Signature` / `X-Suite-Timestamp` headers, the `ochat-export` format, `ochat_` API tokens and `ochat.db`. **Nothing breaks on upgrade:** every old name still works (old variables are read with a start-up warning; old cookies, headers, tokens and database files are accepted; webhooks are signed under both header names; images are published under both names). See [Upgrading from OpenCorpoChat](docs/admin-guide.md#upgrading-from-opencorpochat).

### Added

- GIFs: search GIPHY or Tenor from the message box with your organization's API key, or use the organization's own GIF library (no third party needed). Searches and media go through the server by default, so providers don't see who is searching or viewing. Admins choose the provider, the highest content rating, and whether to proxy media in **Admin → GIFs**. API keys can be set with `OCHAT_GIPHY_API_KEY` / `OCHAT_TENOR_API_KEY` and are never sent to browsers, exported or logged. GIFs respect reduced motion and a new "Play GIFs automatically" preference. See `docs/gifs-and-reactions.md`.
- Quick-reaction sets: admins choose the organization's set from presets (Classic, Six classics, Expressive, Work) or build their own, including custom emoji; each person can choose a personal set.
- Per-channel reaction rules: allow any emoji, only a chosen set, or turn reactions off. The server enforces them.
- Emoji packs: import a ZIP of images as a named pack (file contents are checked, not just extensions), export packs as ZIP to move them between instances, and remove a pack at once. The emoji picker groups custom emoji by pack.

- Guided migration from Slack-format exports and Microsoft Teams in **Admin → Migrate** and the new `ochat import` command. Every import starts with a preview. Private channels and direct messages are opt-in and need a recorded confirmation. You can limit an import by channel and date range. Each import is checksummed and audited, can be downloaded as a report, re-run for cut-over, and undone. See `docs/migration.md`.
- `ochat collect-teams` collects Microsoft Teams channels, chats, inline images and (optionally) files through the Microsoft Graph API into a reviewable archive.
- Imported people can claim their account and history with an email-bound invite or single sign-on.

### Fixed

- Reacting with a custom emoji that doesn't exist is now refused instead of storing a reaction that can't be displayed.

- People imported from an export can now claim their accounts. Before, invites for their email address were rejected as "account already exists", and they were never added to their channels.
- Large ZIP archives are read from disk on demand instead of being loaded into memory.

### Security

- Upgraded nodemailer from 7 to 10.3, fixing several high- and moderate-severity advisories in outgoing email handling.
- Upgraded fast-uri (via fastify), glob (via @fastify/static) and minimatch (via eslint) to patched versions.

### Changed

- Updated dependencies, including better-sqlite3 13, marked 18, vitest 5, jsdom 31, eslint 10 and @vitejs/plugin-react 6.
- Upgraded web-push from 3 to 4, which is now an ES module.
- Moved CodeQL analysis to github/codeql-action v4.

## [0.1.0] - 2026-10-09

### Added

- Product Requirements Document (`docs/PRD.md`) and architecture decision records.
- Monorepo foundation: TypeScript server (Fastify), React web client, shared schema package.
- First-run setup wizard, email/password accounts, invites, roles (owner, admin, member, guest).
- Public and private channels, direct and group messages, threads, reactions, mentions, edits and deletes, pins, saved items, unread tracking, typing indicators and presence.
- File uploads to local disk or S3-compatible storage.
- Full-text message search with filters, and a quick switcher.
- In-app and Web Push notifications, custom status and Do Not Disturb.
- Voice/video calls and screen sharing over WebRTC, with a built-in STUN server (UDP 3478), optional TURN and LiveKit SFU support, a call diagnostics page and an `ocpcCallDebug()` console helper.
- REST API, realtime WebSocket API, bot accounts, API tokens, incoming/outgoing webhooks and slash commands.
- OpenID Connect single sign-on and TOTP two-factor authentication.
- Admin console, audit log, retention policies, export, and an importer for Slack-format export archives.
- `ocpc` admin CLI (migrate, create-admin, reset-password, backup, restore, export, import-slack, generate-vapid).
- Docker image, Docker Compose examples (minimal and full), and nginx, Caddy, coturn, LiveKit and systemd examples.
- End-to-end tests (Playwright): setup, invites, realtime messaging, threads, unread badges, search and a two-person call.
- Open-source governance: AGPL-3.0 license, NOTICE, Code of Conduct, contributing guide with DCO, security policy, CI with license allowlist, CodeQL and OpenSSF Scorecard.

[Unreleased]: https://github.com/CK42BB/opencorpochat/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/CK42BB/opencorpochat/releases/tag/v0.1.0
