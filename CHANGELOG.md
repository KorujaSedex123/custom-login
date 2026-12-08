# 0.5.0

- [Added] Two new classic Tarot layouts (`12` total): **Arcana Wheel** (`tarot-wheel`) celestial Wheel of Fortune ring and **Tarot Triad** (`tarot-triad`) Past · Present · Future 3-card reading spread.
- [Added] **Tarot Themes** (`amethyst`, `crimson`, `emerald`, `abyssal`) configurable in the Appearance Editor and applied across all 4 Tarot layouts and in-session reveals.
- [Added] **Custom Card Back** setting (with fallback to an ornate built-in SVG arcane card back) for players without portrait art and the reverse face of 3D reveals.
- [Added] Per-entry **Arcana / Subtitle** field in the Welcome Editor, rendered below the character name across Tarot layouts.
- [Added] **Occupied Card Style** selector (`dimmed`, `reversed`, `candle`) to customize how `ONLINE` players' cards appear while still locking duplicate logins.
- [Added] **Ritual Entry** transition overlay when joining through Tarot layouts, automatically cleared if login fails or is cancelled.
- [Added] **Ambient Music** support in the Sound Editor (enable toggle, audio file picker, and 0–100% volume slider) with a floating mute/unmute button on the login screen.
- [Added] In-session **Tarot Reveal** (`TarotRevealDialog` + `game.modules.get("custom-login").api.revealTarotCard(...)`) using Foundry sockets (`"socket": true`) to flip and reveal a character or omen tarot card in 3D on all connected players' screens.

# 0.4.2

- [Fixed] Active-user detection no longer stops on client-hydrated `/join` pages that omit server-side `disabled` attributes: when `/join` HTML finds 0 disabled options and `/api/status` reports `users > 0`, detection now continues through Socket.IO `getJoinData` (with `session` cookie handshake), GM-synced `active-<worldId>.json`, and a single/full-world pigeonhole fallback (`totalUsers`).
- [Fixed] `FilePicker.upload` call in `scripts/active-users.js` now passes `{}` as body and `{ notify: false }` as options (5th arg), and immediately reflects `userConnected` hook state.

# 0.4.1

- [Added] Active-user login lock: detects currently connected Foundry VTT users (via `/api/status`, `/join` HTML, Socket.IO `getJoinData`, and GM-synced `active-<worldId>.json` fallback), visually dims/badges online players (`ONLINE`), blocks duplicate login attempts before password/audio/join, and refreshes live every 5 seconds.

# 0.4.0

- [Added] **Tarot Spread** (`tarot-spread`) and **Tarot Altar** (`tarot-altar`) welcome layouts tailored for classic tarot character cards (`2:3` / `7:12`) with zero border cropping, 3D tilt, and minimalist gold/holographic foil finish.
- [Added] `.github/workflows/release.yml` to automatically build `module.zip` + release `module.json` and publish a GitHub Release on `v*` tags or manual dispatch, plus `build-zip.ps1` for local POSIX-path ZIP packaging.
- [Changed] Display title set to `Custom Login (Tarot)` while keeping `"id": "custom-login"` (with `manifest`/`download` omitted from the source manifest to prevent upstream auto-updates).

# 0.3.4

14.367 ok

# 0.3.2

- [Changed] Summoning Circle — replaced procedurally generated mandala SVGs with a curated library of 30 arcane/mystical symbols (runes, alchemical glyphs, elder signs, and more); each symbol is rendered in the player's color.
- [Changed] Summoning Circle — symbol assignment is now non-repeating: a globally shuffled pool guarantees every player gets a unique symbol until all 30 are exhausted, then wraps. Assignment is stable across page loads (hash-sorted by userId).
- [Changed] Summoning Circle — center login button cursor changed from `crosshair` to `pointer` when the button is active.
- [Changed] Summoning Circle — animated dashed connector line now travels from the player orb toward the center (was center toward orb).
- [Changed] README updated: added Summoning Circle to the layouts table, added `preview-summon.webp` screenshot, replaced local patch guide link with the EN and PT-BR wiki pages, added emojis.

# 0.3.1

- [Added] Summoning Circle layout — decorative magic circle with player orbs positioned in a ring; features deterministic mandala symbols (generated uniquely per player), animated starfield background, and two-step login: click orb to select + click center to enter (or press Escape to deselect).
- [Changed] Summoning Circle and Solar System layouts are now marked as self-contained; the Appearance Editor prevents setting custom backgrounds for both, and the generator forces `backgroundUrl: ""` to preserve their built-in animated effects.
- [Changed] Appearance Editor background section hint updated to reflect both self-contained layouts.

# 0.3.0

- [Added] `AppearanceSettingsModel` and `SoundSettingsModel` — `foundry.abstract.DataModel` with typed `foundry.data.fields` replacing raw `Object` settings; field types and defaults are now centralised and validated automatically.
- [Fixed] Solar System layout no longer allows setting a custom background in the Appearance Editor; the editor shows a note explaining the layout has a built-in starfield. The generator also forces `backgroundUrl: ""` for this template regardless of stored settings, so the canvas animation is never suppressed.
- [Changed] Solar System planets now render with a 3D sphere effect: specular highlight via `::after` radial gradient, stronger directional inset shadow, and a preserved depth shadow on hover.
- [Fixed] "Use Template Default" (clear background) now works correctly for all templates; a regression introduced by the DataModel migration caused the world background to be re-applied instead of clearing.
- [Added] `docs/SetupFoundryVTT.md` — full setup guide for Foundry VTT 14.361+ HTML hosting restriction, including step-by-step instructions for the patch scripts in `patch-foundry/`.
- [Changed] `templates/welcome-link.hbs` — added a succinct notice about the Foundry 14.361+ HTML restriction and how to apply the patch.

# 0.2.0

- https://github.com/brunocalado/custom-login/issues/1

# 0.1.9

- [Fixed] "Show on Screen" toggle now correctly hides users from the welcome page; disabled users were being re-added by the fallback loop in `welcome-generator.js`.
