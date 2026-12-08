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
    #cl-blocked-toast {
      position: fixed; top: 1.25rem; left: 50%;
      transform: translate(-50%, -18px);
      z-index: 200;
      padding: 0.7rem 1.35rem;
      border-radius: 999px;
      background: rgba(12, 9, 20, 0.92);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(212, 175, 55, 0.55);
      box-shadow: 0 12px 36px rgba(0,0,0,0.75), 0 0 20px rgba(212,175,55,0.2);
      color: #f6e7c1;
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
    .cl-occupied-badge {
      position: absolute; top: 0.5rem; left: 50%;
      transform: translateX(-50%);
      z-index: 30;
      display: inline-flex; align-items: center; gap: 0.35rem;
      padding: 0.22rem 0.55rem;
      border-radius: 999px;
      background: rgba(8, 6, 15, 0.86);
      border: 1px solid rgba(212, 175, 55, 0.48);
      box-shadow: 0 4px 14px rgba(0,0,0,0.75);
      color: #f4d88c;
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
  `;
  document.head.appendChild(style);
}
