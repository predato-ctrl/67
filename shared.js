'use strict';

/* Общие состояние, утилиты и константы клиента. */

const STORAGE = {
  name: 'traitor.name.v1',
  session: 'traitor.session.v1',
  shareGeo: 'traitor.shareGeo.v1'
};

const RULES = {
  minPlayers: 2,
  maxPlayers: 16,
  maxCustomTasks: 50,
  maxTaskLength: 180,
  sabotageCooldown: 30,
  leakCooldown: 15,
  meetingCooldown: 20,
  meetingDuration: 20,
  gameDuration: 15 * 60,
  leakDuration: 30
};

const App = {
  socket: null,
  state: null,
  session: null,
  offset: 0,
  screen: 'home',
  renderedScreen: null,
  connected: false,
  rejoinInFlight: false,
  roomLeaveInFlight: false,
  feedKnown: new Set(),
  feedRoom: null,
  roleSeen: new Set(),
  modal: null,
  lastLeakKey: '',
  geo: {
    watchId: null,
    watching: false,
    autoTried: false,
    position: null,
    lastSentAt: 0,
    lastSentPoint: null,
    permissionError: false
  },
  wheel: {
    raf: 0,
    canvas: null,
    finalRotation: 0,
    startAt: 0,
    duration: 0,
    ended: false,
    key: '',
    targetId: null
  },
  map: {
    instance: null,
    layer: null,
    signature: '',
    toolbarSignature: '',
    autoFit: true,
    fitting: false
  },
  home: {
    tab: 'create',
    name: '',
    code: '',
    tasks: 5,
    hidden: true
  },
  taskPending: new Set()
};

const ACTION_HANDLERS = Object.create(null);

function registerActions(handlers) {
  for (const [name, fn] of Object.entries(handlers)) {
    ACTION_HANDLERS[name] = fn;
  }
}

function $(selector, root) {
  return (root || document).querySelector(selector);
}

function $all(selector, root) {
  return Array.from((root || document).querySelectorAll(selector));
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return character;
    }
  });
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function plural(n, one, few, many) {
  const abs = Math.abs(Number(n)) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function playerWord(n) {
  return plural(n, 'игрок', 'игрока', 'игроков');
}

function taskWord(n) {
  return plural(n, 'задание', 'задания', 'заданий');
}

function formatSeconds(totalSeconds) {
  const safe = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatDurationMs(ms) {
  return formatSeconds(Math.max(0, Number(ms) || 0) / 1000);
}

function formatClock(timestamp) {
  if (!timestamp) return '--:--';
  try {
    return new Date(timestamp).toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '--:--';
  }
}

function serverNow() {
  return Date.now() + (Number(App.offset) || 0);
}

function secondsUntil(timestamp) {
  return Math.max(0, Math.ceil((Number(timestamp || 0) - serverNow()) / 1000));
}

function cooldownLabel(base, until) {
  const left = secondsUntil(until);
  return left > 0 ? `${base} · ${left} с` : base;
}

function cooldownDisabled(until) {
  return secondsUntil(until) > 0 ? ' disabled' : '';
}

const AVATAR_PALETTES = [
  ['#2dd4bf', '#0f766e'],
  ['#fb7185', '#9f1239'],
  ['#a78bfa', '#5b21b6'],
  ['#fbbf24', '#b45309'],
  ['#60a5fa', '#1d4ed8'],
  ['#34d399', '#047857'],
  ['#f472b6', '#9d174d'],
  ['#22d3ee', '#0e7490'],
  ['#c084fc', '#7e22ce'],
  ['#f97316', '#9a3412'],
  ['#84cc16', '#4d7c0f'],
  ['#94a3b8', '#334155']
];

function hashString(value) {
  const text = String(value ?? '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function paletteFor(name) {
  return AVATAR_PALETTES[hashString(name) % AVATAR_PALETTES.length];
}

function firstLetter(name) {
  return Array.from(String(name ?? '').trim())[0] || '?';
}

function avatarHtml(name, options = {}) {
  const palette = paletteFor(name);
  const classes = ['avatar'];
  if (options.sm) classes.push('avatar-sm');
  if (options.lg) classes.push('avatar-lg');
  if (options.className) classes.push(options.className);
  const crown = options.host
    ? '<span class="host-crown" aria-label="Хост">♛</span>'
    : '';
  return `<span class="${classes.join(' ')}" style="--avatar-a:${palette[0]};--avatar-b:${palette[1]}" aria-hidden="true">${esc(firstLetter(name))}${crown}</span>`;
}

function mapPinHtml(name, options = {}) {
  const palette = paletteFor(name);
  const classes = ['map-pin'];
  if (options.self) classes.push('is-self');
  if (options.leaked) classes.push('is-leaked');
  return `<div class="${classes.join(' ')}" style="--pin-a:${palette[0]};--pin-b:${palette[1]}">${esc(firstLetter(name))}</div>`;
}

function brandHtml() {
  return `
    <div class="brand" aria-label="Предатель">
      <span class="brand-mark" aria-hidden="true"><span>◉</span></span>
      <span class="brand-text">
        <span class="brand-name">ПРЕДАТЕЛЬ</span>
        <span class="brand-tag">party game · online</span>
      </span>
    </div>
  `;
}

function playerById(id) {
  if (!App.state || !id) return null;
  return App.state.players.find((player) => player.id === id) || null;
}

function selfPlayer() {
  if (!App.state) return null;
  return App.state.players.find((player) => player.isSelf) || null;
}

function myCoords() {
  if (App.geo.position) {
    return { lat: App.geo.position.lat, lng: App.geo.position.lng };
  }
  const self = selfPlayer();
  if (self && self.location) {
    return { lat: self.location.lat, lng: self.location.lng };
  }
  return null;
}

function distanceMeters(a, b) {
  if (!a || !b) return null;
  const earth = 6371000;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const deltaLat = ((b.lat - a.lat) * Math.PI) / 180;
  const deltaLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

function formatDistance(meters) {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '';
  if (meters < 25) return 'рядом';
  if (meters < 1000) return `${Math.round(meters)} м`;
  return `${(meters / 1000).toFixed(1)} км`;
}

function distanceTextTo(player) {
  if (!player || !player.location || player.isSelf) return '';
  const selfCoords = myCoords();
  if (!selfCoords) return '';
  const meters = distanceMeters(selfCoords, player.location);
  return meters === null ? '' : formatDistance(meters);
}

function readJsonStorage(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be disabled */
  }
}

function removeStorage(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function readSession() {
  const session = readJsonStorage(STORAGE.session);
  if (
    session &&
    typeof session.code === 'string' &&
    session.code.length === 5 &&
    typeof session.token === 'string' &&
    session.token.length > 10
  ) {
    return { code: session.code.toUpperCase(), token: session.token };
  }
  return null;
}

function saveSession(code, token) {
  App.session = { code: String(code).toUpperCase(), token: String(token) };
  writeJsonStorage(STORAGE.session, App.session);
}

function clearSession() {
  App.session = null;
  removeStorage(STORAGE.session);
}

function inviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', String(code).toUpperCase());
  return url.toString();
}

const TOAST_ICONS = {
  info: 'ℹ',
  success: '✓',
  warning: '!',
  danger: '⚠'
};

function toast(message, tone = 'info', duration = 4300) {
  const root = $('#toasts');
  if (!root) return;
  const icons = TOAST_ICONS[tone] || TOAST_ICONS.info;
  const element = document.createElement('div');
  element.className = `toast tone-${tone}`;
  element.innerHTML = `<span class="toast-icon">${icons}</span><div class="toast-text"></div>`;
  const text = element.querySelector('.toast-text');
  if (text) text.textContent = String(message);
  root.appendChild(element);
  const existing = Array.from(root.children);
  if (existing.length > 4) {
    existing.slice(0, existing.length - 4).forEach((node) => node.remove());
  }
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    element.classList.add('is-leaving');
    setTimeout(() => element.remove(), 230);
  };
  element.addEventListener('click', remove);
  setTimeout(remove, duration);
}

function setButtonBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    if (!button.dataset.previousHtml) {
      button.dataset.previousHtml = button.innerHTML;
    }
    button.disabled = true;
    button.dataset.wasBusy = '1';
    if (busyText) button.textContent = busyText;
  } else {
    button.disabled = false;
    if (button.dataset.previousHtml) {
      button.innerHTML = button.dataset.previousHtml;
      delete button.dataset.previousHtml;
    }
    delete button.dataset.wasBusy;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      return copied;
    } catch {
      return false;
    }
  }
}

function secureGeoContext() {
  return (
    window.isSecureContext ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '::1'
  );
}

function roleWord(role) {
  return role === 'traitor' ? 'предатель' : 'мирный';
}

function feedIcon(type) {
  switch (type) {
    case 'danger': return '⚠';
    case 'warning': return '🚨';
    case 'success': return '✓';
    case 'muted': return '·';
    default: return '›';
  }
}

function roomTimeLeft() {
  if (!App.state) return 0;
  return Math.max(0, Number(App.state.game?.endsAt || 0) - serverNow());
}
