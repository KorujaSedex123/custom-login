// shared.js — functions common to all layouts

let _resolvedJsonPath = null;
let _resolvedWorldId  = null;
let _activeUserIds    = new Set();
let _lastActiveFetchAt = 0;
let _activeFetchPromise = null;
let _welcomeMetaCache = null;
const _activeListeners = new Set();
let _socketIoLoadPromise = null;
let _blockedToastTimer = null;

/**
 * Fetches /api/status (2s timeout) and caches worldId.
 * Returns the parsed status object or null on failure.
 * @returns {Promise<object|null>}
 */
async function fetchWorldStatus() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch('/api/status', { cache: 'no-cache', signal: controller.signal });
    if (res.ok) {
      const status = await res.json();
      if (status?.world) {
        _resolvedWorldId = status.world;
        _resolvedJsonPath = '/modules/custom-login/storage/welcome-' + status.world + '.json';
      }
      return status;
    }
  } catch (e) {
    console.warn('custom-login | Could not read /api/status:', e);
  } finally {
    clearTimeout(timer);
  }
  return null;
}

/**
 * Resolves the per-world JSON path by querying /api/status for the active world ID.
 * Caches the result to avoid repeated fetches during a single page load.
 * Returns null if /api/status is unavailable or no world is active.
 * @returns {Promise<string|null>}
 */
async function resolveJsonPath() {
  if (_resolvedJsonPath) return _resolvedJsonPath;
  await fetchWorldStatus();
  return _resolvedJsonPath;
}

function _notifyActiveListeners(activeSet) {
  for (const fn of _activeListeners) {
    try { fn(activeSet); } catch (err) { console.warn('custom-login | active listener error:', err); }
  }
}

function _setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const v of a) { if (!b.has(v)) return false; }
  return true;
}

function _getSessionCookie() {
  const m = document.cookie.match(/(?:^|;\s*)session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

/**
 * Source A: Fetches /join HTML (which also ensures a session cookie is issued)
 * and parses active/disabled users from select[name="userid" i] options or
 * [data-userid]/[data-user-id] elements.
 * @returns {Promise<Set<string>|null>}
 */
async function _fetchActiveFromJoinHtml() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('/join', {
      cache: 'no-cache',
      credentials: 'same-origin',
      signal: controller.signal
    });
    if (!res.ok) return null;
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const active = new Set();

    const options = [...doc.querySelectorAll('select[name="userid" i] option')];
    for (const opt of options) {
      const uid = (opt.getAttribute('value') ?? opt.value ?? '').trim();
      if (!uid) continue;
      if (
        opt.disabled ||
        opt.hasAttribute('disabled') ||
        opt.classList.contains('active') ||
        opt.dataset.active === 'true' ||
        opt.getAttribute('aria-disabled') === 'true'
      ) {
        active.add(uid);
      }
    }

    const userEls = doc.querySelectorAll('[data-userid], [data-user-id]');
    for (const el of userEls) {
      const uid = (el.getAttribute('data-userid') || el.getAttribute('data-user-id') || '').trim();
      if (!uid) continue;
      if (
        el.classList.contains('active') ||
        el.hasAttribute('disabled') ||
        el.getAttribute('aria-disabled') === 'true'
      ) {
        active.add(uid);
      }
    }

    return active;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function _loadScript(src) {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve(typeof window.io === 'function');
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

function _ensureSocketIoLoaded() {
  if (typeof window.io === 'function') return Promise.resolve(true);
  if (_socketIoLoadPromise) return _socketIoLoadPromise;
  _socketIoLoadPromise = (async () => {
    if (await _loadScript('/socket.io/socket.io.js')) return true;
    return await _loadScript('/scripts/socket.io.min.js');
  })();
  return _socketIoLoadPromise;
}

/**
 * Source B: Fallback via Socket.IO getJoinData using the session cookie.
 * @returns {Promise<Set<string>|null>}
 */
async function _fetchActiveFromSocket() {
  const hasIo = await _ensureSocketIoLoaded();
  if (!hasIo) return null;

  return new Promise((resolve) => {
    let settled = false;
    let socket = null;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.disconnect(); } catch {}
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 2500);
    try {
      const session = _getSessionCookie();
      socket = window.io({
        path: '/socket.io',
        query: session ? { session } : undefined,
        reconnection: false,
        timeout: 2500
      });
      socket.on('connect_error', () => finish(null));
      socket.on('connect', () => {
        try {
          socket.emit('getJoinData', (data) => {
            const active = new Set();
            let parsedAny = false;
            if (Array.isArray(data?.users)) {
              parsedAny = true;
              for (const u of data.users) {
                const uid = u?._id || u?.id;
                if (uid && u?.active === true) active.add(String(uid));
              }
            }
            if (Array.isArray(data?.activeUsers)) {
              parsedAny = true;
              for (const uid of data.activeUsers) {
                if (uid) active.add(String(uid));
              }
            }
            finish(parsedAny ? active : null);
          });
        } catch {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
}

/**
 * Source C: Fallback to GM-synced storage/active-<worldId>.json (2-minute freshness window).
 * @returns {Promise<Set<string>|null>}
 */
async function _fetchActiveFromStorage() {
  if (!_resolvedWorldId) await fetchWorldStatus();
  if (!_resolvedWorldId) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch('/modules/custom-login/storage/active-' + _resolvedWorldId + '.json', {
      cache: 'no-cache',
      signal: controller.signal
    });
    if (!res.ok) return null;
    const payload = await res.json();
    if (
      typeof payload?.updatedAt !== 'number' ||
      (Date.now() - payload.updatedAt) > 120000 ||
      !Array.isArray(payload.activeUserIds)
    ) {
      return null;
    }
    return new Set(payload.activeUserIds.map(String).filter(Boolean));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pigeonhole fallback when /api/status reports users >= totalUsers in the world
 * (e.g., 1-user Gamemaster-only world) and Sources A/B/C returned empty/null.
 * @param {number} statusUsers
 * @returns {Promise<Set<string>|null>}
 */
async function _fetchPigeonholeFallback(statusUsers) {
  if (!(statusUsers > 0)) return null;
  if (!_resolvedJsonPath) await fetchWorldStatus();
  if (!_resolvedJsonPath) return null;

  try {
    if (!_welcomeMetaCache) {
      const res = await fetch(_resolvedJsonPath, { cache: 'no-cache' });
      if (!res.ok) return null;
      _welcomeMetaCache = await res.json();
    }
    const raw = _welcomeMetaCache;
    const entries = Array.isArray(raw) ? raw : (raw?.entries ?? []);
    const totalUsers = typeof raw?.totalUsers === 'number' ? raw.totalUsers : null;
    if (
      (totalUsers !== null && totalUsers > 0 && statusUsers >= totalUsers) ||
      (totalUsers === null && entries.length === 1 && statusUsers >= 1)
    ) {
      return new Set(entries.map(e => e.userId).filter(Boolean));
    }
  } catch {}
  return null;
}

/**
 * Fetches the authoritative set of currently active/connected Foundry user IDs.
 * Short-circuits when /api/status reports users === 0; otherwise combines
 * /join HTML, Socket.IO getJoinData, GM-synced storage JSON, and pigeonhole fallback.
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<Set<string>>}
 */
async function fetchActiveUserIds({ force = false } = {}) {
  const now = Date.now();
  if (!force && (now - _lastActiveFetchAt) < 1500) {
    return _activeUserIds;
  }
  if (_activeFetchPromise) return _activeFetchPromise;

  _activeFetchPromise = (async () => {
    try {
      const status = await fetchWorldStatus();
      if (status && status.users === 0) {
        const empty = new Set();
        const changed = !_setsEqual(_activeUserIds, empty);
        _activeUserIds = empty;
        _lastActiveFetchAt = Date.now();
        console.debug('custom-login | active-users check:', { source: 'status-zero', count: 0 });
        if (changed) _notifyActiveListeners(_activeUserIds);
        return _activeUserIds;
      }

      let source = 'none';
      let active = await _fetchActiveFromJoinHtml();
      if (active && active.size > 0) {
        source = 'join-html';
      } else {
        const [activeC, activeB] = await Promise.all([
          _fetchActiveFromStorage(),
          _fetchActiveFromSocket()
        ]);
        if (activeB && activeB.size > 0) {
          active = activeB;
          source = 'socket-getJoinData';
        } else if (activeC && activeC.size > 0) {
          active = activeC;
          source = 'storage-json';
        } else if (status && status.users > 0) {
          const pigeon = await _fetchPigeonholeFallback(status.users);
          if (pigeon && pigeon.size > 0) {
            active = pigeon;
            source = 'pigeonhole';
          } else {
            active = new Set();
          }
        } else {
          active = new Set();
        }
      }

      const changed = !_setsEqual(_activeUserIds, active);
      _activeUserIds = active;
      _lastActiveFetchAt = Date.now();
      console.debug('custom-login | active-users check:', {
        source,
        statusUsers: status?.users ?? null,
        activeIds: [..._activeUserIds]
      });
      if (changed) _notifyActiveListeners(_activeUserIds);
      return _activeUserIds;
    } finally {
      _activeFetchPromise = null;
    }
  })();

  return _activeFetchPromise;
}

/**
 * Returns true if the given userId is currently known to be connected.
 * @param {string} userId
 * @returns {boolean}
 */
function isUserActive(userId) {
  return !!userId && _activeUserIds.has(userId);
}

/**
 * Polls active user IDs periodically and notifies onChange immediately + on any change.
 * Returns a stop() function.
 * @param {function(Set<string>): void} onChange
 * @param {number} [intervalMs=5000]
 * @returns {function(): void}
 */
function startActiveUserPolling(onChange, intervalMs = 5000) {
  let lastNotified = null;
  const wrapped = (activeSet) => {
    if (lastNotified && _setsEqual(lastNotified, activeSet)) return;
    lastNotified = new Set(activeSet);
    try { onChange(activeSet); } catch (err) { console.warn('custom-login | onChange error:', err); }
  };

  _activeListeners.add(wrapped);
  fetchActiveUserIds({ force: true }).then(wrapped);

  const timer = setInterval(() => {
    if (document.hidden) return;
    fetchActiveUserIds({ force: true }).then(wrapped);
  }, intervalMs);

  const onVis = () => {
    if (!document.hidden) fetchActiveUserIds({ force: true }).then(wrapped);
  };
  document.addEventListener('visibilitychange', onVis);

  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVis);
    _activeListeners.delete(wrapped);
  };
}

/**
 * Updates all elements tagged with [data-cl-uid] to reflect occupied/online status.
 * Adds/removes .cl-user-occupied, aria-disabled, and a compact .cl-occupied-badge.
 * @param {Set<string>} [activeSet]
 */
function syncOccupiedElements(activeSet = _activeUserIds) {
  document.querySelectorAll('[data-cl-uid]').forEach((el) => {
    const uid = el.dataset.clUid;
    const occupied = !!uid && activeSet.has(uid);
    el.classList.toggle('cl-user-occupied', occupied);
    if (occupied) {
      el.setAttribute('aria-disabled', 'true');
      let badge = el.querySelector(':scope > .cl-occupied-badge');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'cl-occupied-badge';
        badge.innerHTML = '<span class="cl-occupied-dot" aria-hidden="true"></span>ONLINE';
        el.appendChild(badge);
      }
    } else {
      el.removeAttribute('aria-disabled');
      el.querySelector(':scope > .cl-occupied-badge')?.remove();
    }
  });
}

/**
 * Displays a sleek dark/gold toast banner informing the player why login was blocked.
 * @param {string} [message]
 */
function showBlockedNotice(message = 'Este usuário já está conectado / This user is already logged in.') {
  let toast = document.getElementById('cl-blocked-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'cl-blocked-toast';
    toast.setAttribute('role', 'alert');
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(_blockedToastTimer);
  _blockedToastTimer = setTimeout(() => {
    toast.classList.remove('is-visible');
  }, 3500);
}

/**
 * Posts login credentials to /join and redirects on success.
 * Re-checks active users immediately before posting to block duplicate logins.
 * @param {string} userId
 * @param {string} [password]
 * @returns {Promise<boolean>}
 */
async function loginAs(userId, password = '') {
  try {
    const active = await fetchActiveUserIds({ force: true });
    if (active.has(userId)) {
      _notifyActiveListeners(active);
      clearRitualEntry();
      showBlockedNotice();
      return false;
    }

    const res = await fetch('/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'join', userId, password }),
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.status === 'error' || data.error) {
      clearRitualEntry();
      showBlockedNotice(data.message || data.error || ('Login failed (HTTP ' + res.status + ')'));
      return false;
    }
    if (data.redirect) {
      window.location.href = data.redirect;
      return true;
    }
    window.location.href = '/game';
    return true;
  } catch (err) {
    console.error('custom-login | login error:', err);
    clearRitualEntry();
    showBlockedNotice('Login failed. See browser console for details.');
    return false;
  }
}

/**
 * Ensures a URL is absolute (starts with / or http).
 * @param {string} url
 * @returns {string}
 */
function toAbsolute(url) {
  if (!url) return url;
  if (/^https?:\/\//.test(url) || url.startsWith('/')) return url;
  return '/' + url;
}

/**
 * Returns true if the URL points to a video file by extension.
 * @param {string} url
 * @returns {boolean}
 */
function isVideo(url) {
  return /\.(mp4|webm|ogv|m4v)(\?.*)?$/i.test(url ?? '');
}

/**
 * Mounts an invisible full-screen overlay that waits for the first user interaction
 * before unmuting the video, satisfying browser autoplay policies.
 * @param {HTMLVideoElement} video
 */
function mountAudioOverlay(video) {
  const overlay = document.createElement('div');
  overlay.id = 'cl-audio-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:transparent;cursor:default;';
  document.body.appendChild(overlay);
  function unlock() {
    video.muted = false;
    video.play().catch(() => { video.muted = true; });
    overlay.remove();
  }
  overlay.addEventListener('mousemove', unlock, { once: true });
  overlay.addEventListener('click', unlock, { once: true });
}

/**
 * Applies a background image or video to the body.
 * @param {string} url
 * @param {{ videoAudio?: boolean }} [options]
 */
function applyBackground(url, options) {
  if (!url) return;
  const abs = toAbsolute(url);
  if (isVideo(url)) {
    const video = document.createElement('video');
    video.className = 'cl-bg-video';
    video.autoplay = true;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    const src = document.createElement('source');
    src.src = abs;
    video.appendChild(src);
    document.body.prepend(video);
    if (options?.videoAudio) mountAudioOverlay(video);
  } else {
    document.body.style.backgroundImage = "url('" + abs.replace(/'/g, "\\'") + "')";
    document.body.style.backgroundSize = 'cover';
    document.body.style.backgroundPosition = 'center center';
  }
}

/**
 * Escapes a string for safe insertion into HTML.
 * @param {string} str
 * @returns {string}
 */
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Returns the display name for a player entry (character name preferred over user name).
 * @param {{ characterName?: string, userName?: string }} entry
 * @returns {string}
 */
function displayName(entry) {
  return entry.characterName || entry.userName;
}

/**
 * Injects the password dialog into the body if not already present.
 * Called lazily so layouts that never need a password pay no cost.
 */
function injectPasswordDialog() {
  if (document.getElementById('cl-pw-dialog')) return;
  const dialog = document.createElement('div');
  dialog.id = 'cl-pw-dialog';
  dialog.setAttribute('hidden', '');
  dialog.innerHTML = `
    <div class="cl-pw-panel">
      <p class="cl-pw-label">Enter your password</p>
      <input type="password" id="cl-pw-input" class="cl-pw-input" placeholder="Password" autocomplete="current-password" />
      <div class="cl-pw-buttons">
        <button type="button" class="cl-pw-cancel">Cancel</button>
        <button type="button" class="cl-pw-submit">Continue</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);
}

/**
 * Shows the password dialog and calls onConfirm with the entered password.
 * @param {function(string): void} onConfirm
 */
function showPasswordDialog(onConfirm) {
  injectPasswordDialog();
  const dialog = document.getElementById('cl-pw-dialog');
  const input = document.getElementById('cl-pw-input');
  const submitBtn = dialog.querySelector('.cl-pw-submit');
  const cancelBtn = dialog.querySelector('.cl-pw-cancel');

  input.value = '';
  dialog.removeAttribute('hidden');
  input.focus();

  function cleanup() {
    dialog.setAttribute('hidden', '');
    submitBtn.removeEventListener('click', handleSubmit);
    cancelBtn.removeEventListener('click', handleCancel);
    input.removeEventListener('keydown', handleKey);
  }
  function handleSubmit() { const pw = input.value; cleanup(); onConfirm(pw); }
  function handleCancel() { cleanup(); }
  function handleKey(e) {
    if (e.key === 'Enter') handleSubmit();
    if (e.key === 'Escape') handleCancel();
  }

  submitBtn.addEventListener('click', handleSubmit);
  cancelBtn.addEventListener('click', handleCancel);
  input.addEventListener('keydown', handleKey);
}

let audioCtx = null;

/** @returns {AudioContext} */
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}

/**
 * Plays a brief two-tone chime via Web Audio API. Silent on failure.
 */
function playHoverChime() {
  try {
    const ctx  = getAudioCtx();
    const now  = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    [[523.25, 0.10], [783.99, 0.06]].forEach(([freq, vol], i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.004, now + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.02 + i * 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.connect(g);
      g.connect(gain);
      osc.start(now);
      osc.stop(now + 0.5);
    });
  } catch (e) {}
}

const TAROT_THEMES = {
  amethyst: {
    deep: '#07040e',
    mid: '#150b26',
    accent: '#d4af37',
    accentRgb: '212, 175, 55',
    bright: '#f6e2a2',
    glowRgb: '138, 86, 214'
  },
  crimson: {
    deep: '#0d0407',
    mid: '#240912',
    accent: '#e0a35a',
    accentRgb: '224, 163, 90',
    bright: '#f9dfb8',
    glowRgb: '185, 32, 68'
  },
  emerald: {
    deep: '#030c08',
    mid: '#0a2217',
    accent: '#67dca7',
    accentRgb: '103, 220, 167',
    bright: '#cffae4',
    glowRgb: '28, 150, 102'
  },
  abyssal: {
    deep: '#040814',
    mid: '#0c1833',
    accent: '#a8c8f0',
    accentRgb: '168, 200, 240',
    bright: '#e4f0ff',
    glowRgb: '58, 114, 210'
  }
};

/**
 * Applies a tarot color palette to :root CSS variables and body[data-tarot-theme].
 * Falls back to 'amethyst' for unknown keys.
 * @param {string} [themeKey='amethyst']
 */
function applyTarotTheme(themeKey = 'amethyst') {
  const raw = typeof themeKey === 'string' ? themeKey.trim().toLowerCase() : '';
  const key = Object.prototype.hasOwnProperty.call(TAROT_THEMES, raw) ? raw : 'amethyst';
  const palette = TAROT_THEMES[key];
  if (document.body) {
    document.body.dataset.tarotTheme = key;
  }
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--cl-bg-deep', palette.deep);
  rootStyle.setProperty('--cl-bg-mid', palette.mid);
  rootStyle.setProperty('--cl-accent', palette.accent);
  rootStyle.setProperty('--cl-accent-rgb', palette.accentRgb);
  rootStyle.setProperty('--cl-accent-bright', palette.bright);
  rootStyle.setProperty('--cl-glow-rgb', palette.glowRgb);
}

/**
 * Normalizes and sets body[data-occupied-style] to 'dimmed' | 'reversed' | 'candle'.
 * @param {string} [styleKey='dimmed']
 */
function applyTarotOccupiedStyle(styleKey = 'dimmed') {
  const raw = typeof styleKey === 'string' ? styleKey.trim().toLowerCase() : '';
  const normalized = (raw === 'reversed' || raw === 'candle' || raw === 'dimmed') ? raw : 'dimmed';
  if (document.body) {
    document.body.dataset.occupiedStyle = normalized;
  }
}

function _renderSvgArcaneBack(wrap, labelText) {
  wrap.innerHTML = `
    <svg class="cl-card-back-svg" viewBox="0 0 200 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs>
        <radialGradient id="clArcaneGlow" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stop-color="var(--cl-accent, #d4af37)" stop-opacity="0.22" />
          <stop offset="65%" stop-color="var(--cl-bg-mid, #150b26)" stop-opacity="0.35" />
          <stop offset="100%" stop-color="var(--cl-bg-deep, #07040e)" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width="200" height="300" fill="url(#clArcaneGlow)" />
      <rect x="10" y="10" width="180" height="280" rx="8" fill="none" stroke="var(--cl-accent, #d4af37)" stroke-width="1.2" stroke-opacity="0.55" />
      <rect x="17" y="17" width="166" height="266" rx="5" fill="none" stroke="var(--cl-accent, #d4af37)" stroke-width="0.7" stroke-opacity="0.32" stroke-dasharray="4 3" />
      <g stroke="var(--cl-accent, #d4af37)" fill="none" stroke-opacity="0.55">
        <path d="M18 34 L34 18 M182 34 L166 18 M18 266 L34 282 M182 266 L166 282" stroke-width="1" />
        <polygon points="100,28 106,38 100,48 94,38" stroke-width="1" />
        <polygon points="100,252 106,262 100,272 94,262" stroke-width="1" />
        <circle cx="100" cy="150" r="54" stroke-width="1" stroke-opacity="0.48" />
        <circle cx="100" cy="150" r="44" stroke-width="0.75" stroke-dasharray="2 4" stroke-opacity="0.45" />
        <circle cx="100" cy="150" r="24" stroke-width="0.9" stroke-opacity="0.52" />
        <polygon points="100,88 115,135 162,150 115,165 100,212 85,165 38,150 85,135" stroke-width="0.9" stroke-opacity="0.5" />
        <polygon points="100,104 139,150 100,196 61,150" stroke-width="0.7" stroke-opacity="0.36" />
        <line x1="100" y1="54" x2="100" y2="246" stroke-width="0.65" stroke-opacity="0.28" />
        <line x1="30" y1="150" x2="170" y2="150" stroke-width="0.65" stroke-opacity="0.28" />
        <path d="M88 64 A12 12 0 1 0 112 64 A9 9 0 1 1 88 64 Z" stroke-width="0.85" />
        <path d="M88 236 A12 12 0 1 1 112 236 A9 9 0 1 0 88 236 Z" stroke-width="0.85" />
      </g>
    </svg>
  `;
  const text = (labelText ?? '').trim();
  if (text) {
    const title = document.createElement('span');
    title.className = 'cl-card-back-title';
    title.textContent = text;
    wrap.appendChild(title);
  }
}

/**
 * Renders either a custom card-back image (with bottom label ribbon and SVG fallback on error)
 * or a built-in ornate SVG arcane card back inside container.
 * @param {HTMLElement} container
 * @param {string} [labelText='']
 * @param {string} [cardBackUrl='']
 * @returns {HTMLDivElement}
 */
function renderCardBackOrPlaceholder(container, labelText = '', cardBackUrl = '') {
  const wrap = document.createElement('div');
  wrap.className = 'cl-tarot-card-back';
  const text = (labelText ?? '').trim();
  const cleanUrl = typeof cardBackUrl === 'string' ? cardBackUrl.trim() : '';

  if (cleanUrl) {
    const img = document.createElement('img');
    img.className = 'cl-card-back-img';
    img.src = toAbsolute(cleanUrl);
    img.alt = text || 'Tarot Card Back';
    img.draggable = false;
    img.addEventListener('error', () => {
      _renderSvgArcaneBack(wrap, text);
    }, { once: true });
    wrap.appendChild(img);

    if (text) {
      const ribbon = document.createElement('span');
      ribbon.className = 'cl-card-back-label';
      ribbon.textContent = text;
      wrap.appendChild(ribbon);
    }
  } else {
    _renderSvgArcaneBack(wrap, text);
  }

  if (container) container.appendChild(wrap);
  return wrap;
}

/**
 * Removes #cl-ritual-overlay if present.
 */
function clearRitualEntry() {
  document.getElementById('cl-ritual-overlay')?.remove();
}

/**
 * Plays a ~620ms ritual entry transition overlay before login redirect.
 * Resolves immediately when prefers-reduced-motion is enabled.
 * @param {HTMLElement|null} sourceEl
 * @param {object} entry
 * @param {string} [labelText='']
 * @returns {Promise<void>}
 */
function playRitualEntry(sourceEl, entry, labelText = '') {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return Promise.resolve();
  }

  clearRitualEntry();

  const overlay = document.createElement('div');
  overlay.id = 'cl-ritual-overlay';
  overlay.setAttribute('aria-hidden', 'true');

  const halo = document.createElement('div');
  halo.className = 'cl-ritual-halo';
  halo.innerHTML = `
    <svg viewBox="0 0 320 320" width="100%" height="100%">
      <circle cx="160" cy="160" r="144" fill="none" stroke="rgba(var(--cl-accent-rgb, 212, 175, 55), 0.36)" stroke-width="1.2" stroke-dasharray="6 6" />
      <circle cx="160" cy="160" r="118" fill="none" stroke="rgba(var(--cl-accent-rgb, 212, 175, 55), 0.25)" stroke-width="1" />
      <polygon points="160,18 192,128 302,160 192,192 160,302 128,192 18,160 128,128" fill="none" stroke="rgba(var(--cl-accent-rgb, 212, 175, 55), 0.28)" stroke-width="1" />
    </svg>
  `;
  overlay.appendChild(halo);

  const sparks = document.createElement('div');
  sparks.className = 'cl-ritual-sparks';
  for (let i = 0; i < 14; i++) {
    const spark = document.createElement('span');
    spark.className = 'cl-ritual-spark';
    const angle = (i / 14) * Math.PI * 2;
    const dist = 110 + (i % 3) * 45;
    spark.style.setProperty('--cl-sx', `${Math.cos(angle) * dist}px`);
    spark.style.setProperty('--cl-sy', `${Math.sin(angle) * dist}px`);
    spark.style.setProperty('--cl-sd', `${(i % 4) * 55}ms`);
    sparks.appendChild(spark);
  }
  overlay.appendChild(sparks);

  const card = document.createElement('div');
  card.className = 'cl-ritual-card';
  card.style.aspectRatio = '0.6667';

  const srcImg = sourceEl?.querySelector?.('img');
  if (srcImg && srcImg.naturalWidth > 0 && srcImg.naturalHeight > 0) {
    const ar = Math.min(0.80, Math.max(0.50, srcImg.naturalWidth / srcImg.naturalHeight));
    card.style.aspectRatio = String(ar);
  }

  const trimmedLabel = (labelText ?? '').trim();
  const imgUrl = typeof entry?.imageUrl === 'string' ? entry.imageUrl.trim() : '';

  if (imgUrl) {
    const img = document.createElement('img');
    img.className = 'cl-ritual-card-img';
    img.src = toAbsolute(imgUrl);
    img.alt = trimmedLabel || 'Character Card';
    img.draggable = false;
    const syncAr = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const ar = Math.min(0.80, Math.max(0.50, img.naturalWidth / img.naturalHeight));
        card.style.aspectRatio = String(ar);
      }
    };
    if (img.complete && img.naturalWidth > 0) syncAr();
    else img.addEventListener('load', syncAr, { once: true });
    img.addEventListener('error', () => {
      img.remove();
      renderCardBackOrPlaceholder(card, trimmedLabel, '');
    }, { once: true });
    card.appendChild(img);
  } else {
    const fallbackBackSrc = sourceEl?.querySelector?.('.cl-card-back-img')?.getAttribute('src') || '';
    renderCardBackOrPlaceholder(card, trimmedLabel, fallbackBackSrc);
  }

  overlay.appendChild(card);

  const subtitle = typeof entry?.subtitle === 'string' ? entry.subtitle.trim() : '';
  if (trimmedLabel || (trimmedLabel && subtitle)) {
    const meta = document.createElement('div');
    meta.className = 'cl-ritual-meta';
    if (trimmedLabel) {
      const titleEl = document.createElement('div');
      titleEl.className = 'cl-ritual-title';
      titleEl.textContent = trimmedLabel;
      meta.appendChild(titleEl);
    }
    if (trimmedLabel && subtitle) {
      const subEl = document.createElement('div');
      subEl.className = 'cl-ritual-subtitle';
      subEl.textContent = subtitle;
      meta.appendChild(subEl);
    }
    overlay.appendChild(meta);
  }

  document.body.appendChild(overlay);

  return new Promise((resolve) => {
    setTimeout(resolve, 620);
  });
}

let _ambientMusicCleanup = null;

/**
 * Initializes optional looping ambient music with a discreet floating toggle button (#cl-music-toggle).
 * Only activates when soundCfg?.ambientMusicEnabled && soundCfg?.ambientMusic.
 * @param {object} soundCfg
 */
function initAmbientMusic(soundCfg) {
  if (_ambientMusicCleanup) {
    _ambientMusicCleanup();
    _ambientMusicCleanup = null;
  }
  if (!soundCfg?.ambientMusicEnabled || !soundCfg?.ambientMusic) return;

  const audio = new Audio(toAbsolute(soundCfg.ambientMusic));
  audio.loop = true;
  const rawVol = Number(soundCfg.ambientMusicVolume);
  audio.volume = Number.isFinite(rawVol) ? Math.min(1, Math.max(0, rawVol)) : 0.35;

  let userMuted = false;
  let isPlaying = false;
  let unlockAttached = false;

  const btn = document.createElement('button');
  btn.id = 'cl-music-toggle';
  btn.type = 'button';
  btn.innerHTML = `
    <svg class="cl-music-icon-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
    <svg class="cl-music-icon-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  `;

  function syncToggleState() {
    btn.classList.toggle('is-playing', isPlaying);
    btn.classList.toggle('is-muted', !isPlaying);
    btn.setAttribute('aria-pressed', String(isPlaying));
    const label = isPlaying ? 'Mute ambient music' : 'Play ambient music';
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }

  function removeUnlockListeners() {
    if (!unlockAttached) return;
    unlockAttached = false;
    window.removeEventListener('pointerdown', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);
  }

  function attachUnlockListeners() {
    if (unlockAttached) return;
    unlockAttached = true;
    window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
  }

  function onFirstGesture(e) {
    if (userMuted) return;
    if (e?.target?.closest?.('#cl-music-toggle')) return;
    removeUnlockListeners();
    audio.play().then(() => {
      if (userMuted) {
        audio.pause();
        return;
      }
      isPlaying = true;
      syncToggleState();
    }).catch(() => {
      if (!userMuted && !isPlaying) attachUnlockListeners();
    });
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isPlaying) {
      userMuted = true;
      isPlaying = false;
      audio.pause();
      removeUnlockListeners();
      syncToggleState();
    } else {
      userMuted = false;
      removeUnlockListeners();
      audio.play().then(() => {
        isPlaying = true;
        syncToggleState();
      }).catch(() => {
        isPlaying = false;
        syncToggleState();
      });
    }
  });

  audio.addEventListener('error', () => {
    isPlaying = false;
    syncToggleState();
  });

  syncToggleState();
  document.body.appendChild(btn);
  attachUnlockListeners();

  // Attempt immediate playback when browser autoplay policy permits it
  audio.play().then(() => {
    if (userMuted) {
      audio.pause();
      return;
    }
    isPlaying = true;
    removeUnlockListeners();
    syncToggleState();
  }).catch(() => {});

  _ambientMusicCleanup = () => {
    removeUnlockListeners();
    try { audio.pause(); } catch {}
    btn.remove();
  };
}

/**
 * Fetches no-world.html and injects it into the body, replacing the status spinner.
 * Falls back to plain text if the fetch fails.
 * @returns {Promise<void>}
 */
async function showNoWorldPage() {
  const statusEl = document.getElementById('cl-status');
  try {
    const res = await fetch('no-world.html', { cache: 'no-cache' });
    if (res.ok) {
      const html = await res.text();
      const container = document.createElement('div');
      container.innerHTML = html;
      document.body.appendChild(container);
      if (statusEl) statusEl.remove();
      return;
    }
  } catch (e) {
    console.warn('custom-login | Could not load no-world.html:', e);
  }
  if (statusEl) statusEl.textContent = 'No world is active. Ask your GM to start a session.';
}

/**
 * Injects shared CSS (password dialog, video background, status overlay, card shared styles)
 * into <head> once per page load. Called at the start of each layout's init().
 */
function injectSharedStyles() {
  if (document.getElementById('cl-shared-styles')) return;
  const style = document.createElement('style');
  style.id = 'cl-shared-styles';
  style.textContent = `
    :root {
      --cl-bg-deep: #07040e;
      --cl-bg-mid: #150b26;
      --cl-accent: #d4af37;
      --cl-accent-rgb: 212, 175, 55;
      --cl-accent-bright: #f6e2a2;
      --cl-glow-rgb: 138, 86, 214;
    }
    .cl-bg-video {
      position: fixed; inset: 0; width: 100%; height: 100%;
      object-fit: cover; z-index: 0; pointer-events: none;
    }
    #cl-pw-dialog {
      position: fixed; inset: 0; z-index: 100;
      display: flex; align-items: center; justify-content: center;
      background: rgba(0,0,0,0.72);
    }
    #cl-pw-dialog[hidden] { display: none; }
    .cl-pw-panel {
      background: #1a1a2e; border: 1px solid rgba(255,255,255,0.12);
      border-radius: 0.75rem; padding: 1.75rem 2rem;
      display: flex; flex-direction: column; gap: 1rem;
      min-width: 280px; max-width: 360px; width: 90%;
      box-shadow: 0 8px 40px rgba(0,0,0,0.8);
    }
    .cl-pw-label { color: rgba(255,255,255,0.8); font-size: 0.95rem; text-align: center; }
    .cl-pw-input {
      background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.18);
      border-radius: 0.4rem; color: #fff; font-size: 1rem;
      padding: 0.5rem 0.75rem; outline: none; width: 100%;
    }
    .cl-pw-input:focus { border-color: rgba(255,255,255,0.4); }
    .cl-pw-buttons { display: flex; gap: 0.75rem; justify-content: flex-end; }
    .cl-pw-cancel, .cl-pw-submit {
      border: none; border-radius: 0.4rem; padding: 0.45rem 1.2rem;
      font-size: 0.9rem; cursor: pointer;
    }
    .cl-pw-cancel { background: rgba(255,255,255,0.1); color: rgba(255,255,255,0.7); }
    .cl-pw-cancel:hover { background: rgba(255,255,255,0.18); }
    .cl-pw-submit { background: rgba(90,70,190,0.75); color: #fff; }
    .cl-pw-submit:hover { background: rgba(110,90,210,0.9); }
    #cl-status {
      position: fixed; inset: 0; display: flex; align-items: center;
      justify-content: center; font-size: 1rem;
      color: rgba(255,255,255,0.45); letter-spacing: 0.05em; z-index: 10;
    }
    .cl-card-placeholder {
      width: 100%; height: 100%;
      display: flex; align-items: center; justify-content: center;
      background: #1e1e2e;
      font-family: 'Cinzel', serif;
      font-size: clamp(0.8rem, 1.5vw, 1.1rem);
      color: rgba(255,255,255,0.5);
      text-align: center;
      padding: 1rem;
    }
    .cl-card-label {
      position: absolute; bottom: 0; left: 0; right: 0;
      padding: 2.5rem 0.6rem 0.65rem;
      background: linear-gradient(to top, rgba(0,0,0,0.9) 0%, transparent 100%);
      font-family: 'Cinzel', serif;
      font-size: clamp(0.6rem, 0.9vw, 0.78rem);
      color: rgba(255,255,255,0.9);
      text-align: center;
      letter-spacing: 0.04em;
      text-shadow: 0 0 10px rgba(0,0,0,0.8);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      pointer-events: none;
      transition: opacity 200ms;
    }
    .cl-tarot-card-back {
      position: relative;
      width: 100%; height: 100%;
      display: flex; align-items: center; justify-content: center;
      overflow: hidden;
      background: radial-gradient(ellipse at 50% 45%, var(--cl-bg-mid, #150b26) 0%, var(--cl-bg-deep, #07040e) 100%);
    }
    .cl-card-back-img {
      width: 100%; height: 100%;
      object-fit: contain;
      display: block;
    }
    .cl-card-back-svg {
      width: 100%; height: 100%;
      display: block;
      pointer-events: none;
    }
    .cl-card-back-label {
      position: absolute; bottom: 0; left: 0; right: 0;
      padding: 2rem 0.6rem 0.6rem;
      background: linear-gradient(to top, rgba(4, 2, 10, 0.92) 0%, rgba(4, 2, 10, 0.52) 55%, transparent 100%);
      font-family: 'Cinzel', Georgia, serif;
      font-size: clamp(0.62rem, 1vw, 0.82rem);
      color: var(--cl-accent-bright, #f6e2a2);
      text-align: center;
      letter-spacing: 0.08em;
      text-shadow: 0 2px 8px rgba(0,0,0,0.9);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      pointer-events: none;
    }
    .cl-card-back-label:empty { display: none; }
    .cl-card-back-title {
      position: absolute; left: 50%; top: 50%;
      transform: translate(-50%, -50%);
      max-width: 78%;
      padding: 0.36rem 0.78rem;
      border-radius: 999px;
      background: rgba(7, 4, 14, 0.84);
      border: 1px solid rgba(var(--cl-accent-rgb, 212, 175, 55), 0.44);
      box-shadow: 0 4px 18px rgba(0,0,0,0.75), 0 0 14px rgba(var(--cl-glow-rgb, 138, 86, 214), 0.25);
      font-family: 'Cinzel', Georgia, serif;
      font-size: clamp(0.68rem, 1.15vw, 0.92rem);
      font-weight: 600;
      color: var(--cl-accent-bright, #f6e2a2);
      text-align: center;
      letter-spacing: 0.09em;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      pointer-events: none;
    }
    .cl-card-back-title:empty { display: none; }
    #cl-blocked-toast {
      position: fixed; top: 1.25rem; left: 50%;
      transform: translate(-50%, -18px);
      z-index: 200;
      padding: 0.7rem 1.35rem;
      border-radius: 999px;
      background: rgba(12, 9, 20, 0.92);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(var(--cl-accent-rgb, 212, 175, 55), 0.55);
      box-shadow: 0 12px 36px rgba(0,0,0,0.75), 0 0 20px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.2);
      color: var(--cl-accent-bright, #f6e2a2);
      font-family: 'Cinzel', 'Segoe UI', system-ui, sans-serif;
      font-size: 0.85rem; letter-spacing: 0.05em;
      text-align: center; max-width: min(92vw, 540px);
      pointer-events: none;
      opacity: 0;
      transition: opacity 220ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    #cl-blocked-toast.is-visible {
      opacity: 1;
      transform: translate(-50%, 0);
    }
    .cl-user-occupied {
      cursor: not-allowed !important;
      filter: grayscale(0.75) brightness(0.48) !important;
    }
    .cl-user-occupied:hover {
      filter: grayscale(0.75) brightness(0.55) !important;
    }
    [data-occupied-style="reversed"] .is-occupied,
    [data-occupied-style="reversed"] .cl-user-occupied {
      filter: none !important;
      cursor: not-allowed !important;
    }
    [data-occupied-style="reversed"] .is-occupied img,
    [data-occupied-style="reversed"] .is-occupied .cl-tarot-card-back,
    [data-occupied-style="reversed"] .cl-user-occupied img,
    [data-occupied-style="reversed"] .cl-user-occupied .cl-tarot-card-back {
      transform: rotate(180deg);
    }
    [data-occupied-style="reversed"] .is-occupied .cl-tarot-card-back img,
    [data-occupied-style="reversed"] .cl-user-occupied .cl-tarot-card-back img {
      transform: none;
    }
    [data-occupied-style="reversed"] .cl-occupied-badge {
      transform: translateX(-50%) rotate(0deg);
    }
    @keyframes clCandleFlicker {
      0%, 100% {
        box-shadow:
          0 0 14px rgba(255, 176, 68, 0.52),
          0 0 34px rgba(245, 128, 32, 0.30),
          inset 0 0 18px rgba(255, 196, 92, 0.18);
      }
      28% {
        box-shadow:
          0 0 20px rgba(255, 194, 88, 0.66),
          0 0 46px rgba(245, 140, 38, 0.38),
          inset 0 0 24px rgba(255, 208, 112, 0.24);
      }
      55% {
        box-shadow:
          0 0 11px rgba(255, 162, 54, 0.44),
          0 0 26px rgba(235, 114, 24, 0.24),
          inset 0 0 14px rgba(255, 184, 80, 0.14);
      }
      78% {
        box-shadow:
          0 0 22px rgba(255, 200, 98, 0.70),
          0 0 48px rgba(248, 148, 44, 0.40),
          inset 0 0 26px rgba(255, 214, 122, 0.26);
      }
    }
    [data-occupied-style="candle"] .is-occupied,
    [data-occupied-style="candle"] .cl-user-occupied {
      filter: saturate(1.08) brightness(0.98) !important;
      cursor: not-allowed !important;
      animation: clCandleFlicker 2.8s ease-in-out infinite;
    }
    [data-occupied-style="candle"] .is-occupied:hover,
    [data-occupied-style="candle"] .cl-user-occupied:hover {
      filter: saturate(1.12) brightness(1.02) !important;
    }
    .cl-occupied-badge {
      position: absolute; top: 0.5rem; left: 50%;
      transform: translateX(-50%);
      z-index: 30;
      display: inline-flex; align-items: center; gap: 0.35rem;
      padding: 0.22rem 0.55rem;
      border-radius: 999px;
      background: rgba(8, 6, 15, 0.86);
      border: 1px solid rgba(var(--cl-accent-rgb, 212, 175, 55), 0.48);
      box-shadow: 0 4px 14px rgba(0,0,0,0.75);
      color: var(--cl-accent-bright, #f4d88c);
      font-family: 'Cinzel', 'Segoe UI', system-ui, sans-serif;
      font-size: 0.62rem; font-weight: 600; letter-spacing: 0.12em;
      white-space: nowrap; pointer-events: none;
    }
    .cl-occupied-dot {
      width: 6px; height: 6px; border-radius: 50%;
      background: #f5b942;
      box-shadow: 0 0 8px rgba(245, 185, 66, 0.9);
      flex-shrink: 0;
    }
    @keyframes clRitualBackdropIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @keyframes clRitualCardIn {
      0% { opacity: 0; transform: scale(0.84) translateY(18px); }
      65% { opacity: 1; transform: scale(1.03) translateY(-2px); }
      100% { opacity: 1; transform: scale(1) translateY(0); }
    }
    @keyframes clRitualHaloPulse {
      0% { opacity: 0; transform: scale(0.72) rotate(0deg); }
      55% { opacity: 0.95; transform: scale(1.05) rotate(22deg); }
      100% { opacity: 0.8; transform: scale(1) rotate(36deg); }
    }
    @keyframes clRitualSparkOut {
      0% { opacity: 0; transform: translate(-50%, -50%) scale(0.3); }
      25% { opacity: 1; }
      100% { opacity: 0; transform: translate(calc(-50% + var(--cl-sx, 0px)), calc(-50% + var(--cl-sy, -80px))) scale(1.1); }
    }
    #cl-ritual-overlay {
      position: fixed; inset: 0; z-index: 180;
      display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 1.15rem;
      background:
        radial-gradient(circle at 50% 48%, rgba(var(--cl-glow-rgb, 138, 86, 214), 0.34) 0%, rgba(var(--cl-accent-rgb, 212, 175, 55), 0.12) 28%, rgba(4, 2, 10, 0.94) 70%);
      backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
      animation: clRitualBackdropIn 620ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .cl-ritual-halo {
      position: absolute;
      width: min(76vw, 76vh, 520px);
      height: min(76vw, 76vh, 520px);
      pointer-events: none;
      filter: drop-shadow(0 0 22px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.45));
      animation: clRitualHaloPulse 620ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .cl-ritual-sparks {
      position: absolute; inset: 0; pointer-events: none; overflow: hidden;
    }
    .cl-ritual-spark {
      position: absolute; left: 50%; top: 48%;
      width: 6px; height: 6px; border-radius: 50%;
      background: radial-gradient(circle, var(--cl-accent-bright, #f6e2a2) 0%, rgba(var(--cl-accent-rgb, 212, 175, 55), 0.65) 55%, transparent 100%);
      box-shadow: 0 0 12px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.85);
      opacity: 0;
      animation: clRitualSparkOut 620ms cubic-bezier(0.16, 1, 0.3, 1) var(--cl-sd, 0ms) forwards;
    }
    .cl-ritual-card {
      position: relative; z-index: 2;
      height: clamp(220px, 46vh, 420px);
      border-radius: 0.6rem;
      overflow: hidden;
      background: var(--cl-bg-deep, #07040e);
      box-shadow:
        0 26px 64px rgba(0, 0, 0, 0.92),
        0 0 0 1px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.62),
        0 0 46px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.42);
      animation: clRitualCardIn 620ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .cl-ritual-card-img {
      width: 100%; height: 100%;
      object-fit: contain;
      display: block;
    }
    .cl-ritual-meta {
      position: relative; z-index: 2;
      text-align: center;
      display: flex; flex-direction: column; align-items: center; gap: 0.28rem;
      max-width: min(90vw, 520px);
      animation: clRitualBackdropIn 520ms ease forwards;
    }
    .cl-ritual-title {
      font-family: 'Cinzel', Georgia, serif;
      font-size: clamp(1rem, 2.2vw, 1.45rem);
      font-weight: 600;
      letter-spacing: 0.14em;
      color: var(--cl-accent-bright, #f6e2a2);
      text-shadow: 0 2px 16px rgba(0,0,0,0.9), 0 0 22px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.45);
    }
    .cl-ritual-subtitle {
      font-family: Georgia, 'Times New Roman', serif;
      font-style: italic;
      font-size: clamp(0.82rem, 1.4vw, 1rem);
      letter-spacing: 0.06em;
      color: var(--cl-accent, #d4af37);
      opacity: 0.92;
      text-shadow: 0 2px 10px rgba(0,0,0,0.9);
    }
    #cl-music-toggle {
      position: fixed; right: 1.15rem; bottom: 1.15rem; z-index: 90;
      width: 2.65rem; height: 2.65rem;
      border-radius: 999px;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer;
      background: rgba(10, 7, 18, 0.65);
      backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
      border: 1px solid rgba(var(--cl-accent-rgb, 212, 175, 55), 0.42);
      box-shadow: 0 6px 22px rgba(0,0,0,0.65), 0 0 14px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.16);
      color: var(--cl-accent-bright, #f6e2a2);
      transition: transform 180ms ease, border-color 200ms ease, box-shadow 200ms ease, opacity 200ms ease;
    }
    #cl-music-toggle:hover {
      transform: translateY(-2px);
      border-color: rgba(var(--cl-accent-rgb, 212, 175, 55), 0.78);
      box-shadow: 0 8px 26px rgba(0,0,0,0.75), 0 0 20px rgba(var(--cl-accent-rgb, 212, 175, 55), 0.34);
    }
    #cl-music-toggle svg {
      width: 1.15rem; height: 1.15rem;
      pointer-events: none;
    }
    #cl-music-toggle.is-playing .cl-music-icon-off { display: none; }
    #cl-music-toggle.is-muted .cl-music-icon-on { display: none; }
    #cl-music-toggle.is-muted {
      opacity: 0.68;
      border-color: rgba(var(--cl-accent-rgb, 212, 175, 55), 0.25);
    }
  `;
  document.head.appendChild(style);
}
