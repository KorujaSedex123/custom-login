# 🔮 Custom Login (Tarot)

Replace Foundry VTT's boring default login page with a **visual character screen** — your players click their portrait to join, no menus, no confusion.

[![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-Donate-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/mestredigital) [![More Modules](https://img.shields.io/badge/Foundry%20VTT-More%20Modules-red?style=for-the-badge&logo=gamepad)](https://mestredigital.online/pages/projetos-en)

> **Fork attribution:** Based on the original [**Custom Login**](https://github.com/brunocalado/custom-login) module created by [**Mestre Digital (Bruno Calado)**](https://www.youtube.com/@mestredigital). This edition adds classic Tarot card layouts (`Tarot Spread`, `Tarot Altar`, `Arcana Wheel`, and `Tarot Triad`), Tarot themes & customization, ambient music, active-user login locking, and an in-session 3D Tarot Reveal tool.

---

## ✨ Why use this?

The default Foundry login page is a plain text form. This module replaces it with a full-screen experience designed for players who don't care about the technical side — they just want to click their character and play.

<p align="center">
  <img width="900" src="docs/preview.webp" alt="Login screen">
</p>

<p align="center">
  <img width="900" src="docs/preview-sleek.webp" alt="Sleek Phantom layout">
</p>

<p align="center">
  <img width="900" src="docs/preview-summon.webp" alt="Summoning Circle layout">
</p>

---

## 🎯 What it does

- 🖼️ **Visual login** — Players see a beautiful screen with their character portrait. One click and they're in.
- 🔑 **Password support** — Optionally require a password for specific players. The prompt appears right on the login screen.
- 🔒 **Active-user lock** — Automatically detects users already connected to the world, marks them as `ONLINE`, and blocks duplicate logins. Choose how occupied Tarot cards appear: **Dimmed**, **Reversed Card (180°)**, or **Candlelight Aura**.
- 👁️ **Show/hide players** — Choose which characters appear on the screen. Hide the GM, hide inactive players.
- 🎨 **12 layouts to choose from** — Pick the style that fits your game's mood (see below).
- 🌙 **Tarot customization** — Choose from 4 Tarot color palettes (**Amethyst & Gold**, **Crimson Velvet**, **Arcane Emerald**, **Abyssal Silver**), set a **Custom Card Back** (or use the built-in ornate SVG back), and add per-character **Arcana / Subtitles** plus a mystic ritual entry transition.
- 🌄 **Custom background** — Set any image or video as the background. You can even use your world's existing background automatically.
- 🔊 **Video background audio** — Optionally enable audio on video backgrounds, triggered on first user interaction.
- 🎵 **Custom sounds & Ambient music** — Choose hover and join sound effects, plus optional looping **Ambient Music** with volume control and an on-screen mute button.
- 🔮 **In-session 3D Tarot Reveal** — Reveal any character card or custom omen card in 3D on all connected players' screens via **Module Settings → Reveal Tarot Card** or a macro.
- 🏷️ **Custom title & favicon** — Set the browser tab title and icon so it looks like your own game portal.
- 🔗 **Shareable link** — The module generates a single URL. Share it with your players and they're ready to go.
- 🌍 **Multi-world support** — Works correctly when you run multiple worlds on the same Foundry server.
- 🔀 **Reverse-proxy compatible** — URL generation works correctly when Foundry runs under a subpath (e.g. `yoursite.com/foundry`).
- 🚫 **"No World Active" fallback** — If no world is running, players see a styled page instead of a broken screen.

---

## 🗂️ Layouts

| Layout | Aspect Ratio | Description |
|---|---|---|
| 🃏 **Card Hand** | 9:16 | Characters arranged like cards in a hand |
| 🎠 **Carousel** | 9:16 | Horizontal scrolling between portraits |
| 🧍 **Portrait Row** | 9:16 | Players lined up in a row |
| 👻 **Sleek Phantom** | 9:16 | Minimal dark style; shows character attribute bars (HP, Stress, etc.) when supported by the system |
| 📷 **Photo Grid** | 1:1 | Gallery-style square portrait grid |
| 🪐 **Solar System** | 1:1 | Portraits orbiting a center point |
| 📋 **Sidebar** | 1:1 | Glass panel on the left listing all players as rows |
| 🔮 **Summoning Circle** | 1:1 | Players as mystical orbs around a magic circle; each orb bears a unique arcane symbol in the player's color |
| 🃏 **Tarot Spread** | 2:3 / 7:12 | Characters laid out in an interactive arc on a mystic table with 3D tilt and holographic shimmer |
| 🕯️ **Tarot Altar** | 2:3 / 7:12 | Featured hero tarot card on a sacred altar with a miniature dock below |
| 🎡 **Arcana Wheel** | 2:3 / 7:12 | Celestial Wheel of Fortune ring with a featured apex card, drag/scroll rotation, and 3D tilt |
| 🌒 **Tarot Triad** | 2:3 / 7:12 | Three-card reading spread (**Past · Present · Future**) with a prominent center card and flanking slots |

> **Image tip:** 9:16 layouts expect portrait-oriented images. 1:1 layouts expect square images. Tarot layouts preserve classic tarot proportions (2:3 / 7:12) without border cropping. See the [Image Format Guide](https://github.com/brunocalado/custom-login/wiki/Image-Format-Guide) for details.

---

## ⚙️ Setup (GM only — takes about 2 minutes)

1. Install the module and enable it in Foundry
2. Go to **Settings → Module Settings → Custom Login (Tarot)**
3. Click **Open Welcome Editor**
4. For each player, pick their portrait image, optionally add an **Arcana / Subtitle**, set a password if you want, and choose whether to show them on screen
5. (Optional) Click **Open Appearance Editor** to choose a layout, **Tarot Theme**, **Occupied Card** style, **Custom Card Back**, background, title, and favicon
6. (Optional) Click **Open Sound Settings** to configure hover/join audio and looping **Ambient Music** (with volume slider)
7. Click **Save and Close**
8. Copy the URL shown and share it with your players — that's it

---

## 🔮 In-Session Tarot Reveal (GM Tool & Macro API)

Once inside Foundry VTT, GMs can broadcast a dramatic 3D card-flip reveal to all connected players:

- **UI Dialog:** Go to **Settings → Module Settings → Custom Login (Tarot) → Reveal Tarot Card** to pick a configured player card, browse any custom omen image, draw a random card, toggle **Reversed (180°)**, and broadcast to everyone.
- **Macro / Script API:**

```js
game.modules.get("custom-login").api.revealTarotCard({
  imageUrl: "worlds/my-world/cards/the-tower.webp",
  title: "XVI · The Tower",
  subtitle: "Sudden Upheaval",
  reversed: false,
  theme: "crimson", // "amethyst" | "crimson" | "emerald" | "abyssal"
  broadcast: true
});
```

---

## 🎮 How players use it

1. Open the URL the GM shared in any browser
2. Click your character portrait
3. Enter your password if prompted
4. You're in

---

## 📚 Guides

- [🖼️ Image Format Guide](https://github.com/brunocalado/custom-login/wiki/Image-Format-Guide)
- [🔗 Shortening the Login URL](https://github.com/brunocalado/custom-login/wiki/Shortening-the-Login-URL)

---

## ⚠️ Foundry VTT 14.361+ — Required Patch

Foundry VTT 14.361 changed how `.html` files are served from the `Data` folder: they now display as plain text instead of rendering. **This module requires a one-time patch to Foundry's server file to work.**

The patch scripts are included in the module (`patch-foundry/` folder) and take about a minute to apply.

📖 **Setup guides:**
- 🇺🇸 [Setting Up Custom Login for Foundry VTT (English)](https://github.com/brunocalado/custom-login/wiki/Setting-Up-Custom-Login-for-Foundry-VTT)
- 🇧🇷 [Configurando o Custom Login para o Foundry VTT (Português)](https://github.com/brunocalado/custom-login/wiki/Configurando-o-Custom-Login-para-o-Foundry-VTT)

> The patch must be re-applied after each Foundry update.

---

## ☁️ Oracle Cloud + Jarbas (Mestre Digital)

Because this fork keeps `"id": "custom-login"`, it works out-of-the-box with **Jarbas** (`./jarbas customlogin ativar`):

1. Remove any existing `~/data/modules/custom-login/` folder on the server and upload this module to `~/data/modules/custom-login/`.
2. Restart Foundry (`./jarbas reiniciar`) and enable **Custom Login (Tarot)** in **Manage Modules**.
3. Run `./jarbas customlogin ativar` (for Foundry `14.364`–`14.367`), **or** configure Caddy in `/etc/caddy/Caddyfile` to force `Content-Type: text/html; charset=utf-8` on `/modules/custom-login/assets/screens/*.html` (which also works on `14.370+` without patching `express.mjs`).

---

## 📦 Install

### Option 1 — Foundry Manifest URL (after publishing a GitHub Release)
Once you push a `v*` tag to your GitHub repository, GitHub Actions builds `module.zip` and `module.json` automatically:

```
https://github.com/KorujaSedex123/custom-login/releases/latest/download/module.json
```

### Option 2 — Local ZIP / Manual Install
Run `powershell -ExecutionPolicy Bypass -File .\build-zip.ps1` to generate `dist/module.zip` with POSIX `/` paths, or copy this folder into Foundry VTT's `Data/modules/custom-login/`, restart Foundry VTT, and enable **Custom Login (Tarot)** in **Manage Modules**.

---

## 🙌 Credits / Créditos

This project is a Tarot-focused fork of [**Custom Login**](https://github.com/brunocalado/custom-login), originally created by **Bruno Calado ([Mestre Digital](https://www.youtube.com/@mestredigital))**, who also created the **Jarbas** automation tooling for hosting Foundry VTT on Oracle Cloud.

- **Original Module:** [brunocalado/custom-login](https://github.com/brunocalado/custom-login)
- **YouTube Channel:** [Mestre Digital (@mestredigital)](https://www.youtube.com/@mestredigital)
- **More Foundry VTT Projects:** [mestredigital.online](https://mestredigital.online/pages/projetos-en)
- **Support the Original Creator:** [Buy Me a Coffee](https://buymeacoffee.com/mestredigital)

---

# 📜 Changelog

Full history of changes in the [CHANGELOG](CHANGELOG.md).

# ⚖️ License

* Code license at [LICENSE](LICENSE).
* https://pixabay.com/sound-effects/film-special-effects-game-start-317318/
* https://pixabay.com/sound-effects/technology-ui-tap-light-513023/
* [favicon.ico](https://game-icons.net/1x1/lorc/cultist.html)
