# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Horizon Tiers is a password-protected PvP ranking site for the Minecraft server Horizon SMP. It is a static site in plain HTML/CSS/JS, hosted on GitHub Pages from a **public** repository (`emspack/Horizon-tiers`). There is no build step, package.json, linter or test suite. UI text and code comments are German; keep it that way.

## Commands

```sh
# Serve locally. file:// does not work: the pages use fetch(), and crypto.subtle needs localhost or HTTPS
python -m http.server 8000

# Encrypt a plaintext data.json to data.enc (prompts for the shared password twice)
node tools/encrypt-data.mjs [input.json] [output.enc]
```

Opening the site past the gate requires the shared password. To test without it, encrypt a sample `data.json` with a throwaway password, and do not commit the resulting `data.enc`. There is no decrypt script; the admin menu's "data.json herunterladen" exports the plaintext.

## Architecture

**Access flow:** `index.html` (gate) → `app.html` (the whole app).

1. `index.html` asks for the shared password and consent, showing the `<main>` of `datenschutz.html` inline (single source for the privacy text). It decrypts `data.enc` to verify the password, then stores the derived key and consent time in `sessionStorage.horizonAccess`.
2. `app.html` redirects back to the gate if that entry is missing. `load()` decrypts `data.enc` with the stored key; if that fails (e.g. the password was changed), it logs the user out.

`crypto.js` (AES-256-GCM, PBKDF2) is shared by the browser (`window.HC`) and Node (`require` from the encrypt tool). It must stay a CommonJS-compatible classic script, so do not add a package.json with `"type": "module"`.

**`app.html`** has two inline scripts sharing global scope: the first holds rank data, rendering, admin and saving; the second holds the start page, Stats, Players and the hash router (`#home`, `#tiers`, `#stats`, `#players`).

**Two separate passwords:** the shared password encrypts the data. The admin password only reveals the admin UI, checked against `hash` inside the decrypted data; it is not a security boundary. Actual write access comes from the GitHub token entered when saving.

**Saving:** "Online speichern" writes `data.enc` straight to `main` through the GitHub contents API, even when running locally or on a branch. It refuses if the online plaintext differs from what was loaded. Consequently `data.enc` on `main` changes independently of feature branches. It cannot be merged as text, so on conflict normally keep `main`'s version.

### Data model

The decrypted JSON has `hash`, `server`, `about`, `prime`, `retired` and `players`.

- `build()` serialises these fields by hand. A new top-level field must be added to both `load()` and `build()`, or the next admin save silently drops it.
- A `players` row is `[name, rank, rank, ...]`, positional by the `modes` array. Append new modes at the end only; reordering or inserting shifts everyone's ranks. Rows may be shorter than `modes` or contain `null`.
- A new mode also needs an entry in `groups` (tab and sub-tabs) and in `ICONS`. Overall points count only the best rank per group.
- `R` defines each rank's points, Overall threshold and colours. Champion is unique per mode, and first place in Overall is always shown as Champion.
- Retired ranks count only in the Legacy view (`view()`); prime ranks are shown only there.

Stats are separate: `stats-<season>.json` (e.g. `stats-horizon-4.json`), written by the HorizonStats server plugin as `{name: [blocksMined, kills, deaths]}`. None are in the repository yet, and they are loaded unencrypted.

## Privacy constraints

- Never commit plaintext `data.json`; there is no `.gitignore` to catch it.
- `index.html` must load nothing from third parties. External requests (mc-heads.net, minotar.net, mcsrvstat.us) are allowed only in `app.html`, after consent.
- Fonts and libraries are self-hosted in `fonts/` and `vendor/` with their licence files; do not use CDNs.
- When adding an external service or changing what is stored in the browser, update `datenschutz.html` and, for services, the consent text in `index.html`.
