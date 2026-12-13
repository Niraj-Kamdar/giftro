# Changelog

All notable changes to Giftro are documented here.

The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- CI on GitHub Actions: lint, typecheck, test and build on every push and pull request.
- Dependabot updates for bun dependencies and GitHub Actions.
- Issue forms, a pull request template, `.env.example`, EditorConfig and Prettier.
- A husky + lint-staged pre-commit hook.

## [2.0.0] - 2026-12-13

Giftro v2: from a GIF generator to a shareable identity sheet.

### Added

- A public RPG-character-sheet profile at `/<handle>` for people and orgs, rendered
  server-side from D1.
- Sign in with Solana: wallet-based sessions, with editing gated by ownership of the profile.
- Quests: create, edit, pin and delete the work a profile posts.
- An animated banner built on the v1 typing-effect engine, configurable per profile.
- Optional soulbound Metaplex Core mint on Solana: quote, sign, verify on-chain, record.
  The profile is free first; minting never gates the sheet.
- Org requests, and an admin dashboard behind Cloudflare Access to approve them.
- A blog, OG images, mint metadata, a sitemap and a JSON API.
- 454 tests across unit, integration (real workerd + D1) and component projects.

### Changed

- The v1 GIF generator is now the sheet's banner rather than the product.

### Removed

- The v1 single-page app entry point.

[Unreleased]: https://github.com/Niraj-Kamdar/giftro/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/Niraj-Kamdar/giftro/releases/tag/v2.0.0
