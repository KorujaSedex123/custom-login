/**
 * tarot-reveal.js
 * In-session 3D Tarot Card Reveal overlay and GM dialog.
 * Lets the GM draw/select a character or omen card and reveal it in 3D
 * locally or across all connected players via Foundry sockets.
 */

const MODULE_ID = "custom-login";
const SOCKET_NAME = "module.custom-login";
const FP = () => foundry.applications.apps.FilePicker.implementation;

const TAROT_THEMES = {
  amethyst: {
    deep: "#07040e",
    mid: "#150b26",
    accent: "#d4af37",
    accentRgb: "212, 175, 55",
    bright: "#f6e2a2",
    glowRgb: "138, 86, 214"
  },
  crimson: {
    deep: "#0d0407",
    mid: "#240912",
    accent: "#e0a35a",
    accentRgb: "224, 163, 90",
    bright: "#f9dfb8",
    glowRgb: "185, 32, 68"
  },
  emerald: {
    deep: "#030c08",
    mid: "#0a2217",
    accent: "#67dca7",
    accentRgb: "103, 220, 167",
    bright: "#cffae4",
    glowRgb: "28, 150, 102"
  },
  abyssal: {
    deep: "#040814",
    mid: "#0c1833",
    accent: "#a8c8f0",
    accentRgb: "168, 200, 240",
    bright: "#e4f0ff",
    glowRgb: "58, 114, 210"
  }
};

let _activeCleanup = null;
let _socketRegistered = false;

/**
 * Safely retrieves a module setting without throwing if uninitialized.
 * @param {string} key
 * @returns {*}
 */
function safeGetSetting(key) {
  try {
    return game?.settings?.get(MODULE_ID, key);
  } catch {
    return undefined;
  }
}

/**
 * Normalizes a relative Foundry asset path so it loads reliably from any route.
 * @param {string} url
 * @returns {string}
 */
function toAssetUrl(url) {
  const s = String(url ?? "").trim();
  if (!s) return "";
  if (/^(https?:|data:|blob:|\/)/i.test(s)) return s;
  return `/${s}`;
}

/**
 * Resolves a theme key into one of the four supported tarot palettes.
 * @param {string} themeKey
 * @returns {{ key: string, palette: object }}
 */
function resolveTheme(themeKey) {
  const key = Object.hasOwn(TAROT_THEMES, themeKey) ? themeKey : "amethyst";
  return { key, palette: TAROT_THEMES[key] };
}

/**
 * Lazily injects Google Font Cinzel so tarot titles render cleanly inside Foundry.
 */
function ensureCinzelFont() {
  if (typeof document === "undefined") return;
  if (document.getElementById("cl-tarot-cinzel-font")) return;
  const link = document.createElement("link");
  link.id = "cl-tarot-cinzel-font";
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700&display=swap";
  document.head.appendChild(link);
}

/**
 * Creates the built-in ornate SVG tarot card back DOM element.
 * Styled via CSS custom properties so it adapts to the active tarot theme.
 * @param {string} [caption]
 * @returns {HTMLElement}
 */
function createOrnateCardBackNode(caption = "") {
  const wrap = document.createElement("div");
  wrap.className = "cl-tr-ornate-back";
  wrap.innerHTML = `
    <svg class="cl-tr-back-svg" viewBox="0 0 200 300" aria-hidden="true">
      <defs>
        <radialGradient id="clTrBackGlow" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stop-color="currentColor" stop-opacity="0.22" />
          <stop offset="70%" stop-color="currentColor" stop-opacity="0.04" />
          <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect x="8" y="8" width="184" height="284" rx="10" fill="url(#clTrBackGlow)" stroke="currentColor" stroke-width="1.3" stroke-opacity="0.6" />
      <rect x="15" y="15" width="170" height="270" rx="7" fill="none" stroke="currentColor" stroke-width="0.7" stroke-opacity="0.35" stroke-dasharray="3 3" />
      <circle cx="100" cy="150" r="56" fill="none" stroke="currentColor" stroke-width="1" stroke-opacity="0.45" />
      <circle cx="100" cy="150" r="42" fill="none" stroke="currentColor" stroke-width="0.75" stroke-opacity="0.3" />
      <polygon points="100,82 117,133 168,150 117,167 100,218 83,167 32,150 83,133" fill="none" stroke="currentColor" stroke-width="1" stroke-opacity="0.55" />
      <polygon points="100,104 139,150 100,196 61,150" fill="none" stroke="currentColor" stroke-width="0.8" stroke-opacity="0.4" />
      <circle cx="100" cy="150" r="8" fill="currentColor" fill-opacity="0.45" />
      <circle cx="100" cy="48" r="10" fill="none" stroke="currentColor" stroke-width="0.8" stroke-opacity="0.4" />
      <circle cx="100" cy="252" r="10" fill="none" stroke="currentColor" stroke-width="0.8" stroke-opacity="0.4" />
    </svg>
  `;
  if (caption) {
    const label = document.createElement("span");
    label.className = "cl-tr-back-caption";
    label.textContent = caption;
    wrap.appendChild(label);
  }
  return wrap;
}

/**
 * Populates a card back face with a custom image (falling back to ornate SVG on error).
 * @param {HTMLElement} container
 * @param {string} cardBackUrl
 */
function populateCardBack(container, cardBackUrl) {
  const absBack = toAssetUrl(cardBackUrl);
  if (!absBack) {
    container.appendChild(createOrnateCardBackNode());
    return;
  }
  const img = document.createElement("img");
  img.className = "cl-tr-back-img";
  img.src = absBack;
  img.alt = "Tarot Card Back";
  img.draggable = false;
  img.addEventListener("error", () => {
    container.replaceChildren(createOrnateCardBackNode());
  }, { once: true });
  container.appendChild(img);
}

/**
 * Clamps natural image aspect ratio to [0.50, 0.80] so tarot card borders are never cropped.
 * @param {HTMLImageElement} img
 * @param {HTMLElement} frameEl
 */
function syncCardAspectRatio(img, frameEl) {
  const apply = () => {
    if (!img.naturalWidth || !img.naturalHeight) return;
    const ar = Math.min(0.80, Math.max(0.50, img.naturalWidth / img.naturalHeight));
    frameEl.style.setProperty("--tr-ar", ar.toFixed(4));
  };
  if (img.complete && img.naturalWidth > 0) apply();
  else img.addEventListener("load", apply, { once: true });
}

/**
 * Creates rising golden dust motes inside the reveal backdrop.
 * @param {HTMLElement} host
 */
function populateDustMotes(host) {
  const count = 18;
  for (let i = 0; i < count; i++) {
    const mote = document.createElement("span");
    mote.className = "cl-tr-mote";
    const size = 2 + (i % 3) * 1.1;
    mote.style.width = `${size}px`;
    mote.style.height = `${size}px`;
    mote.style.left = `${(i * 5.7 + (i % 4) * 3) % 98}%`;
    mote.style.setProperty("--dur", `${9 + (i % 6) * 2.1}s`);
    mote.style.setProperty("--del", `${-((i * 1.3) % 10)}s`);
    mote.style.setProperty("--drift", `${((i % 2 === 0 ? 1 : -1) * (12 + (i % 5) * 8))}px`);
    mote.style.setProperty("--alpha", `${(0.32 + (i % 4) * 0.14).toFixed(2)}`);
    host.appendChild(mote);
  }
}

/**
 * Renders the full-screen 3D Tarot Reveal overlay on document.body.
 * Only one overlay is active at a time; calling again replaces the previous one.
 * @param {object} [payload]
 * @param {string} [payload.imageUrl]
 * @param {string} [payload.cardBackUrl]
 * @param {string} [payload.title]
 * @param {string} [payload.subtitle]
 * @param {boolean} [payload.reversed]
 * @param {string} [payload.theme]
 * @param {string} [payload.soundUrl]
 * @returns {Function} Dismiss function
 */
export function showTarotRevealOverlay(payload = {}) {
  if (_activeCleanup) {
    _activeCleanup(true);
    _activeCleanup = null;
  }

  ensureCinzelFont();

  const { key: themeKey, palette } = resolveTheme(payload.theme);
  const imageUrl = String(payload.imageUrl ?? "").trim();
  const cardBackUrl = String(payload.cardBackUrl ?? "").trim();
  const title = String(payload.title ?? "").trim();
  const subtitle = String(payload.subtitle ?? "").trim();
  const reversed = Boolean(payload.reversed);
  const soundUrl = String(payload.soundUrl ?? "").trim();

  const overlay = document.createElement("div");
  overlay.id = "cl-foundry-tarot-reveal";
  overlay.dataset.theme = themeKey;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", title || "Tarot Card Reveal");
  overlay.style.setProperty("--cl-tr-bg-deep", palette.deep);
  overlay.style.setProperty("--cl-tr-bg-mid", palette.mid);
  overlay.style.setProperty("--cl-tr-accent", palette.accent);
  overlay.style.setProperty("--cl-tr-accent-rgb", palette.accentRgb);
  overlay.style.setProperty("--cl-tr-accent-bright", palette.bright);
  overlay.style.setProperty("--cl-tr-glow-rgb", palette.glowRgb);

  const backdrop = document.createElement("div");
  backdrop.className = "cl-tr-backdrop";

  const halo = document.createElement("div");
  halo.className = "cl-tr-halo";
  halo.innerHTML = `
    <svg class="cl-tr-halo-svg" viewBox="0 0 400 400" aria-hidden="true">
      <circle cx="200" cy="200" r="184" fill="none" stroke="currentColor" stroke-width="0.9" stroke-dasharray="4 6" stroke-opacity="0.45" />
      <circle cx="200" cy="200" r="154" fill="none" stroke="currentColor" stroke-width="0.7" stroke-opacity="0.3" />
      <polygon points="200,18 232,168 382,200 232,232 200,382 168,232 18,200 168,168" fill="none" stroke="currentColor" stroke-width="0.65" stroke-opacity="0.22" />
    </svg>
  `;

  const motes = document.createElement("div");
  motes.className = "cl-tr-motes";
  populateDustMotes(motes);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "cl-tr-close";
  closeBtn.setAttribute("aria-label", "Dismiss tarot reveal");
  closeBtn.innerHTML = `<i class="fas fa-times" aria-hidden="true"></i>`;

  const stage = document.createElement("div");
  stage.className = "cl-tr-stage";

  const cardFrame = document.createElement("div");
  cardFrame.className = "cl-tr-card-frame";
  cardFrame.style.setProperty("--tr-ar", "0.6667");

  const aura = document.createElement("div");
  aura.className = "cl-tr-card-aura";

  const perspective = document.createElement("div");
  perspective.className = "cl-tr-perspective";

  const tilt = document.createElement("div");
  tilt.className = "cl-tr-tilt";

  const flipper = document.createElement("div");
  flipper.className = "cl-tr-flipper";

  // Back face (shown initially before 3D flip)
  const backFace = document.createElement("div");
  backFace.className = "cl-tr-face cl-tr-face--back";
  populateCardBack(backFace, cardBackUrl);

  // Front face (revealed after 180deg Y flip)
  const frontFace = document.createElement("div");
  frontFace.className = "cl-tr-face cl-tr-face--front";

  const artWrap = document.createElement("div");
  artWrap.className = reversed ? "cl-tr-art-wrap is-reversed" : "cl-tr-art-wrap";

  if (imageUrl) {
    const img = document.createElement("img");
    img.className = "cl-tr-front-img";
    img.src = toAssetUrl(imageUrl);
    img.alt = title || "Tarot Card";
    img.draggable = false;
    syncCardAspectRatio(img, cardFrame);
    img.addEventListener("error", () => {
      artWrap.replaceChildren(createOrnateCardBackNode(title));
    }, { once: true });
    artWrap.appendChild(img);
  } else {
    artWrap.appendChild(createOrnateCardBackNode(title));
  }

  const foil = document.createElement("div");
  foil.className = "cl-tr-foil";

  frontFace.appendChild(artWrap);
  frontFace.appendChild(foil);

  if (reversed) {
    const revTag = document.createElement("span");
    revTag.className = "cl-tr-reversed-tag";
    revTag.textContent = "REVERSED";
    frontFace.appendChild(revTag);
  }

  flipper.appendChild(backFace);
  flipper.appendChild(frontFace);
  tilt.appendChild(flipper);
  perspective.appendChild(tilt);
  cardFrame.appendChild(aura);
  cardFrame.appendChild(perspective);

  const meta = document.createElement("div");
  meta.className = "cl-tr-meta";

  if (title) {
    const titleEl = document.createElement("h2");
    titleEl.className = "cl-tr-title";
    titleEl.textContent = title;
    meta.appendChild(titleEl);
  }

  if (subtitle) {
    const subEl = document.createElement("p");
    subEl.className = "cl-tr-subtitle";
    subEl.textContent = subtitle;
    meta.appendChild(subEl);
  }

  const hintEl = document.createElement("span");
  hintEl.className = "cl-tr-dismiss-hint";
  hintEl.textContent = "Click backdrop or press Esc to dismiss";
  meta.appendChild(hintEl);

  stage.appendChild(cardFrame);
  stage.appendChild(meta);

  overlay.appendChild(backdrop);
  overlay.appendChild(halo);
  overlay.appendChild(motes);
  overlay.appendChild(closeBtn);
  overlay.appendChild(stage);
  document.body.appendChild(overlay);

  // Optional audio playback
  let audio = null;
  if (soundUrl) {
    try {
      audio = new Audio(toAssetUrl(soundUrl));
      audio.volume = 0.7;
      audio.play().catch(() => {});
    } catch {
      audio = null;
    }
  }

  // Stationary outer perspective wrapper handles 3D pointer-tracking tilt & foil shimmer
  const onPointerMove = (e) => {
    const rect = perspective.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const rx = (0.5 - ny) * 20;
    const ry = (nx - 0.5) * 22;
    tilt.classList.add("is-tilting");
    tilt.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
    foil.style.setProperty("--mx", `${(nx * 100).toFixed(1)}%`);
    foil.style.setProperty("--my", `${(ny * 100).toFixed(1)}%`);
    foil.style.setProperty("--fx", `${(nx * 100).toFixed(1)}%`);
    foil.style.setProperty("--fy", `${(ny * 100).toFixed(1)}%`);
    foil.style.setProperty("--foil-angle", `${(110 + (nx - 0.5) * 55).toFixed(1)}deg`);
  };

  const onPointerLeave = () => {
    tilt.classList.remove("is-tilting");
    tilt.style.transform = "";
  };

  perspective.addEventListener("mousemove", onPointerMove);
  perspective.addEventListener("mouseleave", onPointerLeave);

  let flipTimer = null;
  let removeTimer = null;
  let dismissed = false;

  const dismiss = (immediate = false) => {
    if (dismissed) return;
    dismissed = true;
    if (flipTimer) clearTimeout(flipTimer);
    if (removeTimer) clearTimeout(removeTimer);
    document.removeEventListener("keydown", onKeyDown, true);
    perspective.removeEventListener("mousemove", onPointerMove);
    perspective.removeEventListener("mouseleave", onPointerLeave);
    if (audio) {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {}
    }
    if (_activeCleanup === dismiss) _activeCleanup = null;

    if (immediate) {
      overlay.remove();
      return;
    }
    overlay.classList.add("is-closing");
    removeTimer = setTimeout(() => overlay.remove(), 240);
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss(false);
    }
  };

  document.addEventListener("keydown", onKeyDown, true);
  closeBtn.addEventListener("click", () => dismiss(false));
  backdrop.addEventListener("click", () => dismiss(false));
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay || e.target === stage) dismiss(false);
  });

  _activeCleanup = dismiss;

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  requestAnimationFrame(() => {
    overlay.classList.add("is-visible");
    if (reducedMotion) {
      overlay.classList.add("is-flipped");
    } else {
      flipTimer = setTimeout(() => {
        if (!dismissed) overlay.classList.add("is-flipped");
      }, 170);
    }
  });

  return dismiss;
}

/**
 * Normalizes a tarot reveal payload, shows it locally, and broadcasts via socket
 * when triggered by a GM with `broadcast !== false`.
 * @param {object} [options]
 * @param {string} [options.imageUrl]
 * @param {string} [options.cardBackUrl]
 * @param {string} [options.title]
 * @param {string} [options.subtitle]
 * @param {boolean} [options.reversed=false]
 * @param {string} [options.theme]
 * @param {string} [options.soundUrl]
 * @param {boolean} [options.broadcast=true]
 * @returns {object} Normalized payload
 */
export function revealTarotCard(options = {}) {
  const appearance = safeGetSetting("appearanceSettings");
  const { key: theme } = resolveTheme(options.theme ?? appearance?.tarotTheme ?? "amethyst");
  const broadcast = options.broadcast !== false;

  const payload = {
    imageUrl: String(options.imageUrl ?? "").trim(),
    cardBackUrl: String(options.cardBackUrl ?? appearance?.cardBackUrl ?? "").trim(),
    title: String(options.title ?? "").trim(),
    subtitle: String(options.subtitle ?? "").trim(),
    reversed: Boolean(options.reversed),
    theme,
    soundUrl: String(options.soundUrl ?? "").trim()
  };

  showTarotRevealOverlay(payload);

  if (broadcast && game?.user?.isGM && game?.socket) {
    game.socket.emit(SOCKET_NAME, { action: "tarotReveal", payload });
  }

  return payload;
}

/**
 * ApplicationV2 GM dialog to pick, draw, or customize a tarot card reveal
 * and broadcast it to connected players.
 */
export class TarotRevealDialog extends foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.api.ApplicationV2
) {
  #draft = null;

  static DEFAULT_OPTIONS = {
    id: "custom-login-tarot-reveal-dialog",
    tag: "form",
    classes: ["custom-login", "tarot-reveal-dialog"],
    window: {
      title: "Tarot Card Reveal",
      resizable: false,
      minimizable: true
    },
    position: {
      width: 480,
      height: "auto"
    },
    form: {
      handler: TarotRevealDialog.#onSubmit,
      submitOnChange: false,
      closeOnSubmit: false
    },
    actions: {
      selectPreset: TarotRevealDialog.#onSelectPreset,
      pickRevealImage: TarotRevealDialog.#onPickRevealImage,
      drawRandom: TarotRevealDialog.#onDrawRandom,
      revealCard: TarotRevealDialog.#onRevealCard
    }
  };

  static PARTS = {
    form: {
      template: "modules/custom-login/templates/tarot-reveal-dialog.hbs"
    }
  };

  /**
   * Builds the list of preset entries from welcomeEntries and Foundry users.
   * @returns {Array<object>}
   */
  #buildPresets() {
    const saved = safeGetSetting("welcomeEntries") ?? [];
    const presets = [];
    for (const entry of saved) {
      const user = game?.users?.get(entry.userId);
      const userName = String(user?.name ?? entry.userName ?? "").trim();
      const characterName = String(user?.character?.name ?? entry.characterName ?? "").trim();
      const title = characterName || userName;
      const imageUrl = String(entry.imageUrl ?? "").trim();
      if (!imageUrl && !title) continue;

      const label = characterName && userName && characterName !== userName
        ? `${characterName} (${userName})`
        : (title || imageUrl);

      presets.push({
        userId: entry.userId,
        label,
        title: title || "Unnamed Arcana",
        subtitle: String(entry.subtitle ?? "").trim(),
        imageUrl,
        hasImage: Boolean(imageUrl)
      });
    }
    return presets;
  }

  /**
   * Resolves the optional sound cue from SoundSettings.
   * @returns {string}
   */
  #getConfiguredSoundUrl() {
    const sounds = safeGetSetting("soundSettings");
    if (!sounds || sounds.joinSoundEnabled === false) return "";
    return String(sounds.joinSound ?? "").trim();
  }

  /**
   * Captures current form inputs into #draft so FilePicker re-renders preserve edits.
   * @param {HTMLElement|null} container
   */
  #syncDraftFromDom(container) {
    if (!container) return;
    this.#draft = {
      presetId: container.querySelector("select[name='presetId']")?.value ?? "",
      imageUrl: container.querySelector("input[name='imageUrl']")?.value ?? "",
      title: container.querySelector("input[name='title']")?.value ?? "",
      subtitle: container.querySelector("input[name='subtitle']")?.value ?? "",
      reversed: Boolean(container.querySelector("input[name='reversed']")?.checked),
      broadcast: container.querySelector("input[name='broadcast']")?.checked ?? true
    };
  }

  /**
   * Updates the dialog's preview image/empty state to match a URL.
   * @param {HTMLElement|null} container
   * @param {string} url
   */
  #updatePreview(container, url) {
    const wrap = container?.querySelector(".cl-reveal-preview-wrap");
    if (!wrap) return;
    const clean = String(url ?? "").trim();
    if (clean) {
      const img = document.createElement("img");
      img.className = "cl-reveal-preview";
      img.src = toAssetUrl(clean);
      img.alt = "Tarot card preview";
      wrap.replaceChildren(img);
    } else {
      const empty = document.createElement("div");
      empty.className = "cl-reveal-preview--empty";
      empty.innerHTML = `<i class="fas fa-hat-wizard"></i><p>No card image selected</p>`;
      wrap.replaceChildren(empty);
    }
  }

  /**
   * Applies a preset object onto both #draft and live DOM fields.
   * @param {object|null} preset
   */
  #applyPresetToDom(preset) {
    const el = this.element;
    if (!el) return;
    const imageUrl = preset?.imageUrl ?? "";
    const title = preset?.title ?? "";
    const subtitle = preset?.subtitle ?? "";

    const urlInput = el.querySelector("input[name='imageUrl']");
    const titleInput = el.querySelector("input[name='title']");
    const subInput = el.querySelector("input[name='subtitle']");
    if (urlInput) urlInput.value = imageUrl;
    if (titleInput) titleInput.value = title;
    if (subInput) subInput.value = subtitle;

    this.#updatePreview(el, imageUrl);
    this.#syncDraftFromDom(el);
  }

  /** @override */
  async _prepareContext(options) {
    const presets = this.#buildPresets();
    const appearance = safeGetSetting("appearanceSettings");
    const sounds = safeGetSetting("soundSettings");

    if (!this.#draft) {
      this.#draft = {
        presetId: "",
        imageUrl: "",
        title: "",
        subtitle: "",
        reversed: false,
        broadcast: true
      };
    }

    const mappedPresets = presets.map(p => ({
      ...p,
      selected: p.userId === this.#draft.presetId
    }));

    return {
      presets: mappedPresets,
      hasPresets: mappedPresets.length > 0,
      presetId: this.#draft.presetId,
      imageUrl: this.#draft.imageUrl,
      hasImage: Boolean(this.#draft.imageUrl),
      title: this.#draft.title,
      subtitle: this.#draft.subtitle,
      reversed: this.#draft.reversed,
      broadcast: this.#draft.broadcast,
      tarotTheme: appearance?.tarotTheme ?? "amethyst",
      cardBackUrl: appearance?.cardBackUrl ?? "",
      joinSound: sounds?.joinSound ?? ""
    };
  }

  /** @override */
  _onRender(context, options) {
    const el = this.element;
    if (!el) return;

    const presetSelect = el.querySelector(".cl-reveal-preset");
    presetSelect?.addEventListener("change", () => {
      const userId = presetSelect.value;
      if (!userId) {
        this.#syncDraftFromDom(el);
        return;
      }
      const preset = this.#buildPresets().find(p => p.userId === userId);
      if (preset) this.#applyPresetToDom(preset);
    });

    const urlInput = el.querySelector("input[name='imageUrl']");
    urlInput?.addEventListener("input", () => {
      this.#updatePreview(el, urlInput.value);
      this.#syncDraftFromDom(el);
    });
  }

  /**
   * Action handler for selecting a preset (supports button/option action bindings).
   * @param {Event} event
   * @param {HTMLElement} target
   */
  static #onSelectPreset(event, target) {
    const select = this.element?.querySelector(".cl-reveal-preset");
    const userId = target?.dataset?.userId ?? select?.value ?? "";
    if (!userId) return;
    const preset = this.#buildPresets().find(p => p.userId === userId);
    if (preset) this.#applyPresetToDom(preset);
  }

  /**
   * Opens Foundry FilePicker to choose any custom tarot/omen image.
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onPickRevealImage(event, target) {
    this.#syncDraftFromDom(this.element);
    const current = this.#draft?.imageUrl ?? "";
    const app = this;

    new (FP())({
      type: "image",
      current,
      callback: (path) => {
        app.#draft.imageUrl = path ?? "";
        app.#draft.presetId = "";
        app.render();
      }
    }).browse();
  }

  /**
   * Draws a random card from configured entries (preferring entries with imageUrl),
   * populates the form fields, and immediately reveals it.
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onDrawRandom(event, target) {
    const presets = this.#buildPresets();
    if (!presets.length) {
      ui.notifications?.warn("No configured character entries found in Welcome Editor.");
      return;
    }

    const withImages = presets.filter(p => p.hasImage);
    const pool = withImages.length ? withImages : presets;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const reversed = Math.random() < 0.30;

    const el = this.element;
    const presetSelect = el?.querySelector(".cl-reveal-preset");
    const reversedInput = el?.querySelector("input[name='reversed']");
    const broadcastInput = el?.querySelector("input[name='broadcast']");

    if (presetSelect) presetSelect.value = chosen.userId;
    if (reversedInput) reversedInput.checked = reversed;
    this.#applyPresetToDom(chosen);

    const appearance = safeGetSetting("appearanceSettings");
    revealTarotCard({
      imageUrl: chosen.imageUrl,
      cardBackUrl: appearance?.cardBackUrl ?? "",
      title: chosen.title,
      subtitle: chosen.subtitle,
      reversed,
      theme: appearance?.tarotTheme ?? "amethyst",
      soundUrl: this.#getConfiguredSoundUrl(),
      broadcast: broadcastInput ? broadcastInput.checked : true
    });
  }

  /**
   * Reads form fields and triggers the 3D tarot reveal.
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onRevealCard(event, target) {
    this.#syncDraftFromDom(this.element);
    const { imageUrl, title, subtitle, reversed, broadcast } = this.#draft;

    if (!imageUrl.trim() && !title.trim()) {
      ui.notifications?.warn("Select a card image or enter a title before revealing.");
      return;
    }

    const appearance = safeGetSetting("appearanceSettings");
    revealTarotCard({
      imageUrl,
      cardBackUrl: appearance?.cardBackUrl ?? "",
      title,
      subtitle,
      reversed,
      theme: appearance?.tarotTheme ?? "amethyst",
      soundUrl: this.#getConfiguredSoundUrl(),
      broadcast
    });
  }

  /**
   * Form submit handler (triggered if user presses Enter inside an input).
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   */
  static #onSubmit(event, form) {
    TarotRevealDialog.#onRevealCard.call(this, event, form);
  }
}

/**
 * Convenience helper to open the GM Tarot Card Reveal dialog.
 * @returns {Promise<TarotRevealDialog>}
 */
export function openTarotRevealDialog() {
  return new TarotRevealDialog().render(true);
}

/**
 * Registers the Foundry socket listener for incoming tarot reveal broadcasts.
 * Safe to call during Hooks.once("init").
 */
export function registerTarotReveal() {
  if (_socketRegistered) return;
  _socketRegistered = true;

  const attachSocket = () => {
    game?.socket?.on(SOCKET_NAME, (msg) => {
      if (msg?.action === "tarotReveal" && msg.payload) {
        showTarotRevealOverlay(msg.payload);
      }
    });
  };

  if (game?.ready && game?.socket) {
    attachSocket();
  } else {
    Hooks.once("ready", attachSocket);
  }
}
