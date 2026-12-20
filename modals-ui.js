'use strict';

/* Модальные окна: роль, правила, подтверждения, слив и карта компании. */

function modalRoot() {
  return $('#modalRoot');
}

function openModal(type, options = {}) {
  App.modal = { type, ...options };
  renderModal();
  syncBodyLock();
}

function closeModal() {
  if (!App.modal) return;
  const type = App.modal.type;
  App.modal = null;
  if (type === 'map') destroyGroupMap();
  const root = modalRoot();
  if (root) root.innerHTML = '';
  syncBodyLock();
}

function syncBodyLock() {
  const locked =
    Boolean(App.modal) ||
    Boolean($('.meeting-overlay')) ||
    Boolean($('.gameover-overlay'));
  document.body.classList.toggle('modal-open', locked);
}

function renderModal() {
  const root = modalRoot();
  if (!root) return;
  if (!App.modal) {
    root.innerHTML = '';
    return;
  }
  let html = '';
  switch (App.modal.type) {
    case 'role':
      html = roleModalHtml();
      break;
    case 'help':
      html = helpModalHtml();
      break;
    case 'confirm':
      html = confirmModalHtml();
      break;
    case 'leak':
      html = leakModalHtml();
      break;
    case 'map':
      html = mapModalHtml();
      break;
    case 'tasks':
      html = tasksModalHtml();
      break;
    default:
      App.modal = null;
      root.innerHTML = '';
      return;
  }
  if (!html) {
    App.modal = null;
    root.innerHTML = '';
    return;
  }
  root.innerHTML = `<div class="modal-backdrop" data-modal-backdrop>${html}</div>`;
  if (App.modal && App.modal.type === 'map') {
    requestAnimationFrame(() => initGroupMap());
  }
  if (App.modal && App.modal.type === 'tasks') {
    updateTasksEditorHints();
  }
  requestAnimationFrame(() => {
    const modal = root.querySelector('.modal');
    if (!modal) return;
    const focusTarget =
      modal.querySelector('[data-autofocus]') ||
      modal.querySelector('[data-action="close-modal"]') ||
      modal.querySelector('button');
    focusTarget?.focus({ preventScroll: true });
    if (focusTarget instanceof HTMLTextAreaElement) {
      const end = focusTarget.value.length;
      focusTarget.setSelectionRange(end, end);
      focusTarget.scrollTop = focusTarget.scrollHeight;
    }
  });
}

/* ————— Роль ————— */

function openRoleModal() {
  const state = App.state;
  if (!state || !state.you || !state.you.role) return;
  if (state.phase !== 'game' && state.phase !== 'meeting' && state.phase !== 'meeting_result') {
    return;
  }
  if (App.modal && App.modal.type === 'role') return;
  openModal('role');
}

function roleModalHtml() {
  const state = App.state;
  if (!state || !state.you || !state.you.role) return '';
  const isTraitor = state.you.role === 'traitor';
  const perks = isTraitor
    ? [
        ['⚡', '<b>Саботаж.</b> Добавляет всем мирным новое задание. Перезарядка 30 секунд.'],
        ['🫵', '<b>Слив.</b> Раскрывает геопозицию игрока на 30 секунд. Перезарядка 15 секунд.'],
        [
          state.hiddenRole ? '🔒' : '👁️',
          state.hiddenRole
            ? '<b>Ты скрыт.</b> Никто не знает, кто предатель, пока ты не выдашь себя.'
            : '<b>Ты раскрыт.</b> Все знают, кто ты, но способности всё ещё работают.'
        ]
      ]
    : [
        ['✅', '<b>Задания.</b> Отмечай выполненные задания — команда закрывает их вместе.'],
        ['🚨', '<b>Собрание.</b> Созывай всех на голосование. Перезарядка 20 секунд.'],
        ['📍', '<b>Карта.</b> Включи геолокацию, чтобы видеть компанию и показывать себя.']
      ];
  const note = state.hiddenRole
    ? ''
    : '<p class="role-public-note">Открытая роль: твоё имя уже знают все игроки.</p>';
  return `
    <div class="modal role-modal ${isTraitor ? 'traitor' : ''}" role="dialog" aria-modal="true" aria-labelledby="roleTitle">
      <button class="modal-close" type="button" data-action="close-modal" aria-label="Закрыть">×</button>
      <div class="role-reveal">
        <div class="role-icon">${isTraitor ? '🕵️' : '🛡️'}</div>
        <span class="kicker">Ваша роль в этом раунде</span>
        <h2 class="role-title ${isTraitor ? 'traitor' : 'innocent'}" id="roleTitle">
          ${isTraitor ? 'Предатель' : 'Мирный житель'}
        </h2>
        <p class="role-copy">
          ${
            isTraitor
              ? 'Твоя цель — помешать команде выполнить задания и дожить до конца таймера. Действуй тихо.'
              : 'Твоя цель — выполнить все задания команды. На собрании вычисли предателя и изгони его.'
          }
        </p>
        <div class="role-perks">
          ${perks
            .map(
              ([icon, text]) =>
                `<div class="perk"><span class="perk-icon">${icon}</span><span>${text}</span></div>`
            )
            .join('')}
        </div>
        ${note}
        <button class="btn ${isTraitor ? 'btn-danger' : 'btn-primary'}" type="button" data-action="close-modal" data-autofocus>
          ${isTraitor ? 'Начать мешать' : 'Приступить к заданиям'}
        </button>
      </div>
    </div>
  `;
}

/* ————— Правила ————— */

function helpModalHtml() {
  const steps = [
    ['Соберите комнату', 'Создайте комнату и отправьте друзьям код из 5 символов или ссылку-приглашение.'],
    ['Настройте раунд', 'Хост выбирает количество заданий, при желании вписывает свои задания для мирных и саботажа, а также решает, будет ли роль предателя скрытой.'],
    ['Крутите колесо', 'Сервер случайно выбирает одного предателя. Колесо — это жеребьёвка, результат неизменен.'],
    ['Выполняйте задания', 'Каждый мирный отмечает задание у себя. Задание закрыто, когда его подтвердили все живые мирные.'],
    ['Созывайте собрания', 'Кнопка собрания доступна мирным с перезарядкой 20 секунд. Голосование длится 20 секунд.'],
    ['Ищите предателя', 'Изгоните предателя — мирные победители. Если время выйдет или все мирные падут — побеждает предатель.']
  ];
  return `
    <div class="modal modal-help" role="dialog" aria-modal="true" aria-labelledby="helpTitle">
      <div class="modal-head">
        <div class="modal-head-copy">
          <span class="kicker">Как играть</span>
          <h2 class="modal-title" id="helpTitle">Правила «Предателя»</h2>
        </div>
        <button class="modal-close" type="button" data-action="close-modal" aria-label="Закрыть">×</button>
      </div>
      <div class="modal-body">
        <div class="help-steps">
          ${steps
            .map(
              ([title, text]) =>
                `<div class="help-step"><div><h4>${title}</h4><p>${text}</p></div></div>`
            )
            .join('')}
        </div>
        <div class="help-roles">
          <div class="help-role is-innocent">
            <strong>🛡️ Мирные</strong>
            Выполняют задания, созывают собрания и голосуют. Победа — изгнать предателя или закрыть все задания.
          </div>
          <div class="help-role is-traitor">
            <strong>🕵️ Предатель</strong>
            Саботирует задания, сливает игроков и скрывается. Победа — дожить до конца таймера или оставить только себя.
          </div>
        </div>
        <p class="form-hint" style="margin-top:13px">
          Геолокация включается только по желанию. Её видят лишь участники комнаты. Предатель может раскрыть
          геопозицию игрока на 30 секунд способностью «Слив».
        </p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-primary" type="button" data-action="close-modal" data-autofocus>Понятно</button>
      </div>
    </div>
  `;
}

/* ————— Подтверждение ————— */

function openConfirm(options = {}) {
  openModal('confirm', options);
}

function confirmModalHtml() {
  const modal = App.modal;
  if (!modal) return '';
  const danger = modal.tone === 'danger';
  return `
    <div class="modal modal-confirm" role="dialog" aria-modal="true" aria-labelledby="confirmTitle">
      <div class="modal-body">
        <span class="confirm-icon">${esc(modal.icon || '⚠️')}</span>
        <h2 class="confirm-title" id="confirmTitle">${esc(modal.title || 'Подтвердите действие')}</h2>
        <p class="confirm-text">${esc(modal.text || '')}</p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-ghost" type="button" data-action="close-modal" data-autofocus>
          ${esc(modal.cancelLabel || 'Отмена')}
        </button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-action="modal-confirm">
          ${esc(modal.confirmLabel || 'Подтвердить')}
        </button>
      </div>
    </div>
  `;
}

async function handleModalConfirm(button) {
  const modal = App.modal;
  if (!modal) return;
  if (typeof modal.onConfirm !== 'function') {
    closeModal();
    return;
  }
  setButtonBusy(button, true, 'Секунду…');
  try {
    await modal.onConfirm();
    if (App.modal === modal) closeModal();
  } catch {
    /* socketRequest уже показал понятную ошибку */
  } finally {
    setButtonBusy(button, false);
  }
}

/* ————— Слив ————— */

function openLeakModal() {
  const state = App.state;
  if (!state || !state.you) return;
  if (state.phase !== 'game') {
    toast('Слив доступен только во время игры.', 'warning');
    return;
  }
  if (state.you.role !== 'traitor' || !state.you.alive) return;
  if (secondsUntil(state.you.cooldowns?.leakUntil) > 0) {
    toast('Способность «Слив» ещё перезаряжается.', 'warning');
    return;
  }
  openModal('leak', { selected: null });
}

function leakModalHtml() {
  const state = App.state;
  if (!state) return '';
  const targets = state.players.filter((player) => player.alive && !player.isSelf);
  const cards = targets
    .map((player) => {
      const distance = distanceTextTo(player);
      const leaked = player.leakedUntil > serverNow();
      const badges = [];
      if (leaked) badges.push('уже слит');
      if (distance) badges.push(distance);
      return `
        <button class="leak-card" type="button" data-action="leak-pick"
          data-target-id="${esc(player.id)}" aria-pressed="false">
          ${avatarHtml(player.name, { sm: true })}
          <span class="player-info">
            <span class="vote-name">${esc(player.name)}</span>
            ${badges.length ? `<span class="player-badges">${badges.join(' · ')}</span>` : ''}
          </span>
          <span class="vote-mark">✓</span>
        </button>
      `;
    })
    .join('');
  const selectedName = App.modal?.selected
    ? playerById(App.modal.selected)?.name || ''
    : '';
  return `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="leakTitle">
      <div class="modal-head">
        <div class="modal-head-copy">
          <span class="kicker">Способность предателя</span>
          <h2 class="modal-title" id="leakTitle">Слить игрока</h2>
        </div>
        <button class="modal-close" type="button" data-action="close-modal" aria-label="Закрыть">×</button>
      </div>
      <div class="modal-body">
        <p class="form-hint" style="margin-bottom:12px">
          Выберите живого игрока. Если у него включена геолокация, вся комната увидит его точку на карте
          в течение 30 секунд. Перезарядка способности — 15 секунд.
        </p>
        <div class="leak-list">
          ${
            cards ||
            '<div class="leak-targets-empty">Нет доступных целей. Все остальные уже изгнаны.</div>'
          }
        </div>
        <p class="form-hint" id="leakSelected" style="margin-top:12px">
          ${selectedName ? `Выбран: <b>${esc(selectedName)}</b>` : 'Игрок пока не выбран.'}
        </p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-ghost" type="button" data-action="close-modal">Отмена</button>
        <button class="btn btn-danger" type="button" data-action="leak-confirm"${App.modal?.selected ? '' : ' disabled'}>
          🫵 Слить игрока
        </button>
      </div>
    </div>
  `;
}

function handleLeakPick(button) {
  if (!App.modal || App.modal.type !== 'leak') return;
  const targetId = button.dataset.targetId || '';
  if (!targetId) return;
  App.modal.selected = targetId;
  for (const card of $all('.leak-card', modalRoot())) {
    const active = card.dataset.targetId === targetId;
    card.classList.toggle('is-selected', active);
    card.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  const confirm = $('[data-action="leak-confirm"]', modalRoot());
  if (confirm) confirm.disabled = false;
  const target = playerById(targetId);
  const hint = $('#leakSelected');
  if (hint && target) {
    hint.innerHTML = `Выбран: <b>${esc(target.name)}</b>`;
  }
}

async function handleLeakConfirm(button) {
  if (!App.modal || App.modal.type !== 'leak') return;
  const targetId = App.modal.selected;
  if (!targetId) {
    toast('Сначала выберите игрока.', 'warning');
    return;
  }
  const target = playerById(targetId);
  setButtonBusy(button, true, 'Сливаем…');
  try {
    await socketRequest('traitor:leak', { targetId });
    if (target?.location || target?.shareLocation) {
      toast(`Геопозиция ${target.name} раскрыта на 30 секунд.`, 'danger', 5200);
    } else {
      toast(`${target?.name || 'Игрок'} слит. Геопозиция цели неизвестна.`, 'warning', 5200);
    }
    if (App.modal?.type === 'leak') closeModal();
  } catch {
    /* ошибка уже показана */
  } finally {
    setButtonBusy(button, false);
  }
}

/* ————— Карта ————— */

function openMapModal() {
  openModal('map');
}

function mapCountHtml() {
  const count = visibleMapPlayers(serverNow()).length;
  if (!count) return 'Пока никто не поделился геопозицией';
  return `<b>${count}</b> ${playerWord(count)} на карте`;
}

function mapGeoButtonHtml() {
  const sharing = Boolean(App.state?.you?.shareLocation);
  return sharing
    ? '<button class="btn btn-ghost btn-sm" type="button" data-action="geo-stop">Скрыть меня</button>'
    : '<button class="btn btn-soft btn-sm" type="button" data-action="geo-start">Поделиться геолокацией</button>';
}

function mapModalHtml() {
  const secure = secureGeoContext();
  return `
    <div class="modal modal-wide map-modal" role="dialog" aria-modal="true" aria-labelledby="mapTitle">
      <div class="modal-head">
        <div class="modal-head-copy">
          <span class="kicker">Геолокация компании</span>
          <h2 class="modal-title" id="mapTitle">Карта игроков</h2>
        </div>
        <button class="modal-close" type="button" data-action="close-modal" aria-label="Закрыть">×</button>
      </div>
      <div class="modal-body">
        <div class="map-toolbar">
          <div class="map-toolbar-copy" id="mapCountText">${mapCountHtml()}</div>
          <div class="map-toolbar-actions">
            <div class="map-geo-action" id="mapGeoAction">${mapGeoButtonHtml()}</div>
            <button class="btn btn-soft btn-sm" type="button" data-action="map-fit">Показать всех</button>
          </div>
        </div>
        <div class="map-canvas" id="groupMap">
          <div class="map-empty" id="mapEmpty">
            <span class="map-empty-icon">📍</span>
            <span>На карте пока никого.<br>Включите геолокацию, чтобы показать себя команде.</span>
          </div>
        </div>
        <div class="map-legend">
          <span><i class="legend-dot" style="background:#2dd4bf"></i> вы</span>
          <span><i class="legend-dot" style="background:#fbbf24"></i> участник</span>
          <span><i class="legend-dot" style="background:#fb5171"></i> слит предателем</span>
        </div>
        <p class="map-note">
          📍 Геопозиция видна только участникам этой комнаты. Она обновляется, пока вы не нажмёте
          «Скрыть меня» или не закроете вкладку. Точность зависит от устройства и браузера.
          ${secure ? '' : '<br>⚠ Для геолокации вне localhost нужен HTTPS-адрес сайта.'}
        </p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-ghost" type="button" data-action="close-modal">Закрыть карту</button>
      </div>
    </div>
  `;
}

function visibleMapPlayers(now) {
  return (App.state?.players || []).filter((player) => {
    if (!player.location) return false;
    if (player.isSelf) return true;
    if (player.leakedUntil && player.leakedUntil > now) return true;
    return Boolean(player.shareLocation);
  });
}

function initGroupMap() {
  if (!App.modal || App.modal.type !== 'map') return;
  const container = document.getElementById('groupMap');
  if (!container) return;

  if (!window.L) {
    const empty = document.getElementById('mapEmpty');
    if (empty) {
      empty.hidden = false;
      empty.innerHTML =
        '<span class="map-empty-icon">⚠️</span><span>Карта не загрузилась.<br>Проверьте соединение и обновите страницу.</span>';
    }
    return;
  }

  if (App.map.instance) {
    App.map.instance.invalidateSize();
    refreshMapMarkers(true);
    return;
  }

  const map = window.L.map(container, {
    zoomControl: true,
    attributionControl: true,
    worldCopyJump: true,
    minZoom: 2
  }).setView([25, 15], 2);

  window.L.tileLayer(
    'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    {
      subdomains: 'abcd',
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap &copy; CARTO'
    }
  ).addTo(map);

  App.map.instance = map;
  App.map.layer = window.L.layerGroup().addTo(map);
  App.map.signature = '';
  App.map.autoFit = true;

  map.on('dragstart', () => {
    App.map.autoFit = false;
  });
  map.on('zoomstart', () => {
    if (!App.map.fitting) App.map.autoFit = false;
  });
  map.whenReady(() => {
    setTimeout(() => {
      if (App.map.instance === map) map.invalidateSize();
    }, 60);
  });
  refreshMapMarkers(true);
}

function destroyGroupMap() {
  if (App.map.instance) {
    try {
      App.map.instance.remove();
    } catch {
      /* карта уже удалена */
    }
  }
  App.map.instance = null;
  App.map.layer = null;
  App.map.signature = '';
  App.map.toolbarSignature = '';
  App.map.fitting = false;
  App.map.autoFit = true;
}

function mapPinIcon(player, leaked) {
  return window.L.divIcon({
    className: 'map-pin-wrap',
    html: mapPinHtml(player.name, { self: player.isSelf, leaked }),
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -19]
  });
}

function mapPopupHtml(player, leaked) {
  const rows = [];
  if (player.isSelf) {
    rows.push('<span class="map-popup-row">Это вы</span>');
  } else {
    const distance = distanceTextTo(player);
    if (distance) {
      rows.push(`<span class="map-popup-row">Примерно ${esc(distance)}</span>`);
    }
  }
  if (leaked) {
    rows.push('<span class="map-popup-row is-danger">Геопозиция раскрыта предателем</span>');
  } else if (!player.shareLocation && !player.isSelf) {
    rows.push('<span class="map-popup-row">Делится геопозицией</span>');
  }
  if (!player.alive) {
    rows.push('<span class="map-popup-row">Изгнан из игры</span>');
  } else if (!player.connected) {
    rows.push('<span class="map-popup-row">Не в сети</span>');
  }
  return `<div class="map-popup"><strong>${esc(player.name)}</strong>${rows.join('')}</div>`;
}

function refreshMapMarkers(force = false) {
  if (!App.modal || App.modal.type !== 'map') return;
  if (!App.map.instance || !App.map.layer || !window.L) return;

  const now = serverNow();
  const visible = visibleMapPlayers(now);

  const toolbarSignature = `${visible.length}:${Boolean(App.state?.you?.shareLocation)}`;
  if (toolbarSignature !== App.map.toolbarSignature) {
    App.map.toolbarSignature = toolbarSignature;
    const countText = document.getElementById('mapCountText');
    if (countText) countText.innerHTML = mapCountHtml();
    const geoAction = document.getElementById('mapGeoAction');
    if (geoAction) geoAction.innerHTML = mapGeoButtonHtml();
  }

  const empty = document.getElementById('mapEmpty');
  if (empty) empty.hidden = visible.length > 0;

  const signature = visible
    .map((player) => {
      const leaked = player.leakedUntil > now;
      return `${player.id}:${player.location.lat.toFixed(5)}:${player.location.lng.toFixed(5)}:${leaked ? 1 : 0}`;
    })
    .join('|');
  if (!force && signature === App.map.signature) return;
  App.map.signature = signature;

  App.map.layer.clearLayers();
  for (const player of visible) {
    const leaked = player.leakedUntil > now;
    const latlng = [player.location.lat, player.location.lng];
    const self = Boolean(player.isSelf);

    if (self && player.location.accuracy && player.location.accuracy > 15) {
      window.L.circle(latlng, {
        radius: Math.min(Math.max(15, player.location.accuracy), 600),
        color: '#2dd4bf',
        weight: 1,
        opacity: 0.6,
        fillColor: '#2dd4bf',
        fillOpacity: 0.08,
        className: 'self-accuracy'
      }).addTo(App.map.layer);
    }

    const marker = window.L.marker(latlng, {
      icon: mapPinIcon(player, leaked),
      riseOnHover: true,
      zIndexOffset: self ? 500 : 0,
      title: player.name
    });
    marker.bindPopup(mapPopupHtml(player, leaked));
    marker.addTo(App.map.layer);
  }

  if (visible.length > 0 && App.map.autoFit) fitMapToPlayers();
}

function fitMapToPlayers() {
  const map = App.map.instance;
  if (!map) return;
  const points = visibleMapPlayers(serverNow()).map((player) => [
    player.location.lat,
    player.location.lng
  ]);
  App.map.autoFit = true;
  App.map.fitting = true;
  if (!points.length) {
    map.setView([25, 15], 2, { animate: false });
  } else if (points.length === 1) {
    map.setView(points[0], 14, { animate: false });
  } else {
    map.fitBounds(points, { padding: [45, 45], maxZoom: 15, animate: false });
  }
  App.map.fitting = false;
}

/* ————— Игровые действия ————— */

async function handleSabotage(button) {
  const state = App.state;
  if (!state || state.phase !== 'game' || !state.you?.alive || state.you.role !== 'traitor') return;
  if (secondsUntil(state.you.cooldowns?.sabotageUntil) > 0) return;
  setButtonBusy(button, true, 'Саботаж…');
  try {
    await socketRequest('traitor:sabotage');
    toast('Саботаж запущен: у мирных появилось новое задание.', 'danger', 5200);
  } catch {
    /* ошибка уже показана */
  } finally {
    setButtonBusy(button, false);
  }
}

function handleMeetingRequest() {
  const state = App.state;
  if (!state || state.phase !== 'game' || !state.you?.alive || state.you.role === 'traitor') return;
  if (secondsUntil(state.you.cooldowns?.meetingUntil) > 0) {
    toast('Собрание ещё перезаряжается.', 'warning');
    return;
  }
  openConfirm({
    title: 'Созвать собрание?',
    text: 'Все игроки прервутся и получат 20 секунд на голосование. Если изгнать предателя, мирные победят. Перезарядка собрания — 20 секунд.',
    confirmLabel: '🚨 Созвать всех',
    cancelLabel: 'Не сейчас',
    tone: 'danger',
    icon: '🚨',
    onConfirm: async () => {
      await socketRequest('meeting:call');
      toast('Собрание созвано. Голосование началось.', 'warning', 5000);
    }
  });
}

async function handleCastVote(button) {
  const state = App.state;
  if (!state || state.phase !== 'meeting' || !state.you?.alive) return;
  const targetId = button.dataset.voteTarget || 'skip';
  try {
    await socketRequest('meeting:vote', { targetId });
  } catch {
    /* ошибка уже показана */
  }
}

async function handleToggleTask(button) {
  const state = App.state;
  if (!state || state.phase !== 'game' || !state.you?.alive || state.you.role === 'traitor') return;
  const taskId = button.dataset.taskId;
  if (!taskId || App.taskPending.has(taskId)) return;
  const task = (state.tasks || []).find((item) => item.id === taskId);
  if (!task) return;
  const nextChecked = !task.myChecked;
  App.taskPending.add(taskId);
  button.disabled = true;
  try {
    await socketRequest('task:toggle', { taskId, checked: nextChecked });
  } catch {
    /* ошибка уже показана */
  } finally {
    App.taskPending.delete(taskId);
    button.disabled = false;
  }
}

async function handlePlayAgain(button) {
  const state = App.state;
  if (!state || !state.you?.isHost || state.phase !== 'gameover') return;
  setButtonBusy(button, true, 'Готовим лобби…');
  try {
    await socketRequest('game:reset');
    toast('Комната вернулась в лобби. Можно играть снова.', 'success');
  } catch {
    /* ошибка уже показана */
  } finally {
    setButtonBusy(button, false);
  }
}

/* ————— Свои задания ————— */

function cleanTaskInput(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function tasksEditorValues() {
  return $all('#taskSlots [data-task-slot]').map((input) =>
    cleanTaskInput(input.value)
  );
}

function updateTasksEditorHints() {
  const values = tasksEditorValues();
  const filled = values.filter(Boolean).length;
  const slotsHint = $('#tasksSlotsHint');
  if (slotsHint) {
    const tooLongIndex = values.findIndex(
      (value) => value.length > RULES.maxTaskLength
    );
    let text;
    let warn = false;
    if (tooLongIndex >= 0) {
      text = `Задание ${tooLongIndex + 1} длиннее ${RULES.maxTaskLength} символов.`;
      warn = true;
    } else if (!filled) {
      text = 'Поля пустые — будут использованы стандартные задания игры.';
    } else if (filled === values.length) {
      text = `Заполнено: ${filled} из ${values.length} · все задания свои.`;
    } else {
      text = `Заполнено: ${filled} из ${values.length} · пустые поля получат стандартные задания.`;
    }
    slotsHint.textContent = text;
    slotsHint.classList.toggle('is-warn', warn);
  }

  const sabotageInput = $('#customSabotageInput');
  const sabotage = cleanTaskInput(sabotageInput ? sabotageInput.value : '');
  const sabotageHint = $('#customSabotageHint');
  if (sabotageHint) {
    let text;
    let warn = false;
    if (sabotage.length > RULES.maxTaskLength) {
      text = `Задание саботажа длиннее ${RULES.maxTaskLength} символов.`;
      warn = true;
    } else if (!sabotage) {
      text = 'Пусто — предатель получит стандартное задание саботажа.';
    } else {
      text = 'Это задание выпадет предателю при саботаже.';
    }
    sabotageHint.textContent = text;
    sabotageHint.classList.toggle('is-warn', warn);
  }
}

function tasksModalHtml() {
  const state = App.state;
  if (!state) return '';
  const custom = Array.isArray(state.customTasks) ? state.customTasks : [];
  const sabotage = Array.isArray(state.customSabotageTasks)
    ? state.customSabotageTasks
    : [];
  const count = Math.max(1, Math.min(20, Number(state.taskCount) || 5));
  const slots = Array.from({ length: count }, (_, index) =>
    String(custom[index] ?? '')
  );
  const slotFields = slots
    .map(
      (text, index) => `
        <label class="task-slot">
          <span class="task-slot-label">Задание ${index + 1}</span>
          <input class="input task-slot-input" type="text" maxlength="${RULES.maxTaskLength}"
            data-task-slot="${index}" value="${esc(text)}"
            placeholder="${index === 0 ? 'Например: Спой припев любимой песни' : 'Своё задание или оставьте пустым'}"
            ${index === 0 ? 'data-autofocus' : ''}>
        </label>
      `
    )
    .join('');
  return `
    <div class="modal modal-tasks" role="dialog" aria-modal="true" aria-labelledby="tasksTitle">
      <div class="modal-head">
        <div class="modal-head-copy">
          <span class="kicker">Настройки раунда</span>
          <h2 class="modal-title" id="tasksTitle">Свои задания</h2>
        </div>
        <button class="modal-close" type="button" data-action="close-modal" aria-label="Закрыть">×</button>
      </div>
      <div class="modal-body tasks-editor">
        <p class="tasks-editor-intro">
          Выбрано заданий: <b>${count}</b>. Впишите свои задания в нужные поля, а пустые оставьте —
          для них сервер подберёт случайные стандартные задания.
        </p>
        <div class="tasks-editor-block">
          <div class="task-slots" id="taskSlots">${slotFields}</div>
          <span class="tasks-editor-hint" id="tasksSlotsHint" aria-live="polite"></span>
        </div>
        <div class="tasks-editor-block">
          <label class="tasks-editor-label" for="customSabotageInput">
            Задание саботажа <small>необязательно</small>
          </label>
          <input id="customSabotageInput" class="input" type="text" maxlength="${RULES.maxTaskLength}"
            value="${esc(sabotage[0] || '')}"
            placeholder="Например: ПАНИКА: все показывают большой палец вверх">
          <span class="tasks-editor-hint" id="customSabotageHint" aria-live="polite"></span>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-ghost" type="button" data-action="close-modal">Отмена</button>
        <button class="btn btn-primary" type="button" data-action="save-tasks">Сохранить задания</button>
      </div>
    </div>
  `;
}

function openTasksEditor() {
  const state = App.state;
  if (!state || state.phase !== 'lobby') {
    toast('Свои задания можно настроить только в лобби.', 'warning');
    return;
  }
  if (!state.you?.isHost) {
    toast('Настройки раунда меняет только хост.', 'warning');
    return;
  }
  openModal('tasks');
}

async function handleSaveTasks(button) {
  const state = App.state;
  if (!state || state.phase !== 'lobby' || !state.you?.isHost) {
    closeModal();
    toast('Настройки раунда доступны только хосту в лобби.', 'warning');
    return;
  }
  const slotInputs = $all('#taskSlots [data-task-slot]');
  const customTasks = slotInputs.map((input) => cleanTaskInput(input.value));
  const sabotageInput = $('#customSabotageInput');
  const sabotage = cleanTaskInput(sabotageInput ? sabotageInput.value : '');
  const customSabotageTasks = sabotage ? [sabotage] : [];

  const tooLongSlot = customTasks.findIndex(
    (task) => task.length > RULES.maxTaskLength
  );
  if (tooLongSlot >= 0) {
    toast(
      `Задание ${tooLongSlot + 1} длиннее ${RULES.maxTaskLength} символов.`,
      'warning',
      5200
    );
    slotInputs[tooLongSlot]?.focus();
    return;
  }
  if (sabotage.length > RULES.maxTaskLength) {
    toast(
      `Задание саботажа длиннее ${RULES.maxTaskLength} символов.`,
      'warning',
      5200
    );
    sabotageInput?.focus();
    return;
  }

  setButtonBusy(button, true, 'Сохраняем…');
  try {
    await socketRequest('room:settings', {
      taskCount: state.taskCount,
      hiddenRole: state.hiddenRole,
      customTasks,
      customSabotageTasks
    });
  } catch {
    setButtonBusy(button, false);
    return;
  }
  closeModal();
  const filled = customTasks.filter(Boolean).length;
  const parts = [
    filled ? `своих заданий: ${filled} из ${customTasks.length}` : 'задания стандартные',
    sabotage ? 'саботаж: своё задание' : 'саботаж: стандартный'
  ];
  toast(`Сохранено · ${parts.join(' · ')}.`, 'success', 4800);
}

registerActions({
  'open-help': () => openModal('help'),
  'close-modal': () => closeModal(),
  'modal-confirm': (button) => handleModalConfirm(button),
  'open-map': () => openMapModal(),
  'map-fit': () => fitMapToPlayers(),
  sabotage: (button) => handleSabotage(button),
  'leak-open': () => openLeakModal(),
  'leak-pick': (button) => handleLeakPick(button),
  'leak-confirm': (button) => handleLeakConfirm(button),
  'meeting-request': () => handleMeetingRequest(),
  'cast-vote': (button) => handleCastVote(button),
  'toggle-task': (button) => handleToggleTask(button),
  'play-again': (button) => handlePlayAgain(button),
  'open-tasks-editor': () => openTasksEditor(),
  'save-tasks': (button) => handleSaveTasks(button)
});
