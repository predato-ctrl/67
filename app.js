'use strict';

/* Запуск приложения, главный экран, лобби, геолокация и socket-сессия. */

/* ————— Socket ————— */

function socketRequest(event, payload = {}, options = {}) {
  return new Promise((resolve, reject) => {
    if (!App.socket || !App.socket.connected) {
      const error = new Error('Нет соединения с сервером. Подождите немного и попробуйте снова.');
      if (!options.silent) toast(error.message, 'danger');
      reject(error);
      return;
    }
    let settled = false;
    const timeout = Number(options.timeout) || 9000;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const error = new Error('Сервер не ответил. Проверьте соединение и попробуйте ещё раз.');
      if (!options.silent) toast(error.message, 'danger');
      reject(error);
    }, timeout);
    App.socket.emit(event, payload, (reply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (reply && reply.ok) {
        resolve(reply);
        return;
      }
      const error = new Error(reply?.error || 'Не получилось выполнить действие.');
      if (!options.silent) toast(error.message, 'danger');
      reject(error);
    });
  });
}

function connectSocket() {
  const socket = io({
    reconnection: true,
    reconnectionAttempts: Infinity,
    timeout: 12000
  });
  App.socket = socket;

  socket.on('connect', () => {
    App.connected = true;
    if (App.session) {
      attemptRejoin();
    } else {
      hideConnection();
    }
  });

  socket.on('disconnect', (reason) => {
    App.connected = false;
    showConnection(
      reason === 'io server disconnect' ? 'Сервер закрыл соединение' : 'Переподключение…',
      true
    );
    if (reason === 'io server disconnect') {
      setTimeout(() => {
        if (!App.socket?.connected) App.socket?.connect();
      }, 1400);
    }
  });

  socket.on('connect_error', () => {
    App.connected = false;
    showConnection('Нет связи с сервером. Пробуем…', true);
  });

  socket.on('state', (nextState) => {
    App.connected = true;
    hideConnection();
    receiveState(nextState);
  });

  socket.on('session:replaced', () => {
    toast('Эта комната открыта в другой вкладке. Здесь сессия закрыта.', 'warning', 6000);
    // Не удаляем сохранённый токен: им пользуется активная вкладка.
    App.session = null;
    stopGeo({ notifyServer: false, clearPref: false });
    closeModal();
    App.state = null;
    App.feedRoom = null;
    App.feedKnown.clear();
    App.roleSeen.clear();
    renderHome();
  });
}

async function attemptRejoin() {
  if (App.rejoinInFlight) return;
  if (!App.session) {
    hideConnection();
    return;
  }
  App.rejoinInFlight = true;
  showConnection('Восстанавливаем комнату…');
  try {
    await socketRequest(
      'room:rejoin',
      { code: App.session.code, token: App.session.token },
      { silent: true }
    );
    hideConnection();
    if (App.geo.watching) sendGeo(true);
  } catch (error) {
    const message = String(error?.message || '');
    if (/не существует|восстановить|найти|Нет ключа|занят/i.test(message)) {
      clearSession();
      stopGeo({ notifyServer: false, clearPref: false });
      closeModal();
      App.state = null;
      App.feedRoom = null;
      App.feedKnown.clear();
      App.roleSeen.clear();
      renderHome();
      toast('Комната больше недоступна. Создайте новую или войдите по коду.', 'warning', 6000);
    } else {
      showConnection('Не удалось восстановить комнату. Ждём…', true);
    }
  } finally {
    App.rejoinInFlight = false;
  }
}

function showConnection(text, offline = false) {
  const badge = $('#connectionBadge');
  const label = $('#connectionText');
  if (badge) {
    badge.hidden = false;
    badge.classList.toggle('is-offline', offline);
  }
  if (label) label.textContent = text;
}

function hideConnection() {
  const badge = $('#connectionBadge');
  if (badge) badge.hidden = true;
}

/* ————— Главный экран ————— */

function renderHome() {
  const home = App.home;
  const activeTab = home.tab === 'join' ? 'join' : 'create';
  const nameValue = esc(home.name);
  const codeValue = esc(home.code);
  const tasks = clamp(Number(home.tasks) || 5, 1, 20);
  home.tasks = tasks;

  const createForm = `
    <form id="createForm" class="form-stack" autocomplete="off" novalidate>
      <label class="field">
        <span class="field-label">Ваше имя <small>до 20 символов</small></span>
        <input class="input" type="text" name="name" data-home-name maxlength="20"
          placeholder="Например, Аня" value="${nameValue}" required>
      </label>
      <div class="setting-row">
        <div class="setting-label">
          <strong>Количество заданий</strong>
          <span>Заданий получит команда в этом раунде</span>
        </div>
        <div class="stepper">
          <button class="stepper-btn" type="button" data-action="tasks-step" data-delta="-1"
            aria-label="Меньше заданий"${tasks <= 1 ? ' disabled' : ''}>−</button>
          <span class="stepper-value" aria-live="polite">${tasks}</span>
          <button class="stepper-btn" type="button" data-action="tasks-step" data-delta="1"
            aria-label="Больше заданий"${tasks >= 20 ? ' disabled' : ''}>+</button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-label">
          <strong>Скрытая роль предателя</strong>
          <span>${home.hidden ? 'Имя предателя узнаёт только он сам' : 'Предателя покажет колесо фортуны'}</span>
        </div>
        <label class="switch" aria-label="Скрытая роль предателя">
          <input type="checkbox" id="hiddenRoleToggle"${home.hidden ? ' checked' : ''}>
          <span class="switch-track"></span>
        </label>
      </div>
      <button class="btn btn-primary btn-block" type="submit">Создать комнату</button>
      <p class="form-hint">Минимум ${RULES.minPlayers} игрока. Код из 5 символов появится в лобби — отправьте его друзьям.</p>
    </form>
  `;

  const joinForm = `
    <form id="joinForm" class="form-stack" autocomplete="off" novalidate>
      <label class="field">
        <span class="field-label">Ваше имя <small>до 20 символов</small></span>
        <input class="input" type="text" name="name" data-home-name maxlength="20"
          placeholder="Например, Аня" value="${nameValue}" required>
      </label>
      <label class="field">
        <span class="field-label">Код комнаты <small>5 символов</small></span>
        <input class="input code-input" type="text" name="code" data-home-code maxlength="5"
          inputmode="text" autocapitalize="characters" spellcheck="false"
          placeholder="ABC12" value="${codeValue}" required>
      </label>
      <button class="btn btn-primary btn-block" type="submit">Войти по коду</button>
      <p class="form-hint">Попросите код у хоста комнаты. Если вам прислали ссылку — код уже подставится сам.</p>
    </form>
  `;

  const html = `
    <div class="app-shell home-shell">
      <header class="topbar">
        ${brandHtml()}
        <div class="topbar-actions">
          <button class="icon-btn" type="button" data-action="open-help">
            <span class="icon">?</span><span class="icon-label">Правила</span>
          </button>
        </div>
      </header>

      <section class="home-hero">
        <div class="hero-copy">
          <span class="eyebrow"><span class="dot"></span>Онлайн-вечеринка для компании</span>
          <h1 class="hero-title">КТО СРЕДИ ВАС<br><span class="accent">ПРЕДАТЕЛЬ?</span></h1>
          <p class="hero-sub">
            Соберите друзей в одной комнате, раскрутите колесо фортуны и выясните, кто ведёт
            двойную игру. Выполняйте задания, созывайте собрания и следите за картой компании.
          </p>
          <div class="feature-grid">
            <div class="feature"><span class="feature-icon">🎡</span>Честное колесо фортуны</div>
            <div class="feature"><span class="feature-icon">📋</span>Задания для всей команды</div>
            <div class="feature"><span class="feature-icon">🚨</span>Собрания и голосования</div>
            <div class="feature"><span class="feature-icon">📍</span>Карта с геолокацией</div>
          </div>
          <details class="rules-details">
            <summary>Как проходит игра</summary>
            <ol>
              <li><strong>Комната.</strong> Хост создаёт комнату, выбирает число заданий и отправляет друзьям код. В лобби хост может вписать свои задания.</li>
              <li><strong>Жеребьёвка.</strong> Колесо случайно выбирает предателя. Остальные — мирные жители.</li>
              <li><strong>Задания.</strong> Мирные отмечают выполненные задания. Задание закрыто, когда его подтвердили все живые мирные.</li>
              <li><strong>Собрание.</strong> Любой мирный может созвать голосование раз в 20 секунд. Большинство голосов изгоняет игрока.</li>
              <li><strong>Предатель.</strong> Саботирует задания, сливает игроков и побеждает, если доживёт до конца таймера.</li>
              <li><strong>Победа.</strong> Мирные побеждают, изгнав предателя или закрыв все задания. Предатель — если время вышло или мирных не осталось.</li>
            </ol>
          </details>
          <p class="geo-note">
            📍 Геолокация — по желанию. Позицию видят только участники вашей комнаты, и только пока вы
            сами включили показ на карте. На телефоне браузер спросит разрешение.
          </p>
        </div>

        <div class="home-play">
          <div class="panel play-card">
            <div class="play-card-head">
              <div class="mini-wheel"><span>?</span></div>
              <div>
                <span class="kicker">Соберите компанию</span>
                <h2>Начать игру</h2>
              </div>
            </div>
            <div class="tabs" role="tablist" aria-label="Создать комнату или войти">
              <button class="tab ${activeTab === 'create' ? 'is-active' : ''}" type="button"
                role="tab" aria-selected="${activeTab === 'create'}" data-action="home-tab" data-tab="create">
                Создать комнату
              </button>
              <button class="tab ${activeTab === 'join' ? 'is-active' : ''}" type="button"
                role="tab" aria-selected="${activeTab === 'join'}" data-action="home-tab" data-tab="join">
                Войти по коду
              </button>
            </div>
            ${activeTab === 'create' ? createForm : joinForm}
            <p class="privacy-note">
              Без регистрации. Комнаты живут в памяти сервера, а данные игроков не сохраняются на диск.
              Для игры нужен интернет и браузер с поддержкой WebSocket.
            </p>
          </div>
        </div>
      </section>

      <footer class="site-footer">
        <span class="footer-brand">◉ Предатель · party game</span>
        <span>Геолокация — только по согласию · сделано для игры с друзьями</span>
      </footer>
    </div>
  `;
  renderRoot(html, 'home');
}

async function createRoom(form) {
  if (form.dataset.busy) return;
  const formData = new FormData(form);
  const name = String(formData.get('name') || '').trim();
  if (!name) {
    toast('Введите имя.', 'warning');
    form.querySelector('[name="name"]')?.focus();
    return;
  }
  const button = form.querySelector('[type="submit"]');
  form.dataset.busy = '1';
  setButtonBusy(button, true, 'Создаём комнату…');
  try {
    const reply = await socketRequest('room:create', {
      name,
      taskCount: App.home.tasks,
      hiddenRole: App.home.hidden
    });
    saveSession(reply.code, reply.token);
    rememberName(name);
    clearRoomQuery();
    toast(`Комната ${reply.code} создана. Пригласите друзей!`, 'success', 5600);
  } catch {
    /* ошибка уже показана */
  } finally {
    delete form.dataset.busy;
    setButtonBusy(button, false);
  }
}

async function joinRoom(form) {
  if (form.dataset.busy) return;
  const formData = new FormData(form);
  const name = String(formData.get('name') || '').trim();
  const code = String(formData.get('code') || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5);
  if (!name) {
    toast('Введите имя.', 'warning');
    form.querySelector('[name="name"]')?.focus();
    return;
  }
  if (code.length !== 5) {
    toast('Код комнаты должен состоять из 5 символов.', 'warning');
    form.querySelector('[name="code"]')?.focus();
    return;
  }
  App.home.code = code;
  const button = form.querySelector('[type="submit"]');
  form.dataset.busy = '1';
  setButtonBusy(button, true, 'Входим в комнату…');
  try {
    const reply = await socketRequest('room:join', { code, name });
    saveSession(reply.code, reply.token);
    rememberName(name);
    clearRoomQuery();
    toast(`Вы вошли в комнату ${reply.code}.`, 'success');
  } catch {
    /* ошибка уже показана */
  } finally {
    delete form.dataset.busy;
    setButtonBusy(button, false);
  }
}

function rememberName(name) {
  App.home.name = name;
  try {
    localStorage.setItem(STORAGE.name, name);
  } catch {
    /* хранилище может быть недоступно */
  }
}

function updateHomeTaskStepper() {
  const form = $('#createForm');
  if (!form) return;
  const value = form.querySelector('.stepper-value');
  if (value) value.textContent = String(App.home.tasks);
  const minus = form.querySelector('[data-action="tasks-step"][data-delta="-1"]');
  const plus = form.querySelector('[data-action="tasks-step"][data-delta="1"]');
  if (minus) minus.disabled = App.home.tasks <= 1;
  if (plus) plus.disabled = App.home.tasks >= 20;
}

function updateHomeHiddenHint() {
  const input = $('#hiddenRoleToggle');
  const row = input?.closest('.setting-row');
  const hint = row?.querySelector('.setting-label span');
  if (hint) {
    hint.textContent = App.home.hidden
      ? 'Имя предателя узнаёт только он сам'
      : 'Предателя покажет колесо фортуны';
  }
}

function clearRoomQuery() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('room')) return;
    url.searchParams.delete('room');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch {
    /* ignore */
  }
}

/* ————— Лобби ————— */

function customTasksFilled(state) {
  const custom = Array.isArray(state.customTasks) ? state.customTasks : [];
  const count = Math.max(0, Number(state.taskCount) || 0);
  let filled = 0;
  for (let index = 0; index < Math.min(count, custom.length); index += 1) {
    if (String(custom[index] ?? '').trim()) filled += 1;
  }
  return filled;
}

function customTasksSummary(state) {
  const sabotage = Array.isArray(state.customSabotageTasks)
    ? state.customSabotageTasks
    : [];
  const count = Math.max(0, Number(state.taskCount) || 0);
  const filled = customTasksFilled(state);
  const parts = [];
  if (!filled) {
    parts.push('Стандартные задания игры');
  } else if (filled === count) {
    parts.push(`Заполнено ${filled} из ${count} · все свои`);
  } else {
    parts.push(`Заполнено ${filled} из ${count} · пустые — стандартные`);
  }
  if (sabotage.length) {
    parts.push('саботаж: своё задание');
  }
  return parts.join(' · ');
}

function renderLobby() {
  const state = App.state;
  if (!state || state.phase !== 'lobby') return;
  const players = state.players || [];
  const you = state.you || {};
  const isHost = Boolean(you.isHost);
  const connectedCount = players.filter((player) => player.connected).length;
  const share = Boolean(you.shareLocation);
  const secure = secureGeoContext();
  const canStart = connectedCount >= RULES.minPlayers;
  const customFilled = customTasksFilled(state);

  const cards = players.map((player) => lobbyPlayerCard(player)).join('');
  const emptyCount = Math.max(0, 4 - players.length);
  const emptySeats = Array.from({ length: emptyCount }, () => `
    <div class="empty-seat"><span>+</span>Свободное место</div>
  `).join('');

  const settingsRows = `
    <div class="setting-row">
      <div class="setting-label">
        <strong>Количество заданий</strong>
        <span>Сколько заданий получит команда</span>
      </div>
      ${
        isHost
          ? `<div class="stepper">
               <button class="stepper-btn" type="button" data-action="room-tasks-step" data-delta="-1"
                 aria-label="Меньше заданий"${state.taskCount <= 1 ? ' disabled' : ''}>−</button>
               <span class="stepper-value" aria-live="polite">${state.taskCount}</span>
               <button class="stepper-btn" type="button" data-action="room-tasks-step" data-delta="1"
                 aria-label="Больше заданий"${state.taskCount >= 20 ? ' disabled' : ''}>+</button>
             </div>`
          : `<span class="settings-readonly">${state.taskCount}</span>`
      }
    </div>
    <div class="setting-row">
      <div class="setting-label">
        <strong>Скрытая роль предателя</strong>
        <span>${state.hiddenRole ? 'Имя предателя узнаёт только он сам' : 'Предателя покажет колесо фортуны'}</span>
      </div>
      ${
        isHost
          ? `<label class="switch" aria-label="Скрытая роль предателя">
               <input type="checkbox" id="lobbyHiddenRole"${state.hiddenRole ? ' checked' : ''}>
               <span class="switch-track"></span>
             </label>`
          : `<span class="settings-readonly">${state.hiddenRole ? 'скрытая' : 'открытая'}</span>`
      }
    </div>
    <div class="setting-row">
      <div class="setting-label">
        <strong>Свои задания</strong>
        <span>${esc(customTasksSummary(state))}</span>
      </div>
      ${
        isHost
          ? `<button class="btn btn-soft btn-sm setting-action" type="button" data-action="open-tasks-editor">✎ Изменить</button>`
          : `<span class="settings-readonly">${customFilled ? `своих: ${customFilled} из ${state.taskCount}` : 'стандартные'}</span>`
      }
    </div>
  `;

  const startBlock = isHost
    ? `<button class="btn btn-primary btn-block start-btn" type="button" data-action="start-game"${canStart ? '' : ' disabled'}>
         🎡 Запустить колесо
       </button>
       <div class="host-hint ${canStart ? '' : 'is-warn'}">
         ${
           canStart
             ? 'Колесо случайно выберет предателя. Проверьте, что все друзья уже в комнате.'
             : `Нужно минимум ${RULES.minPlayers} игрока в сети. Сейчас онлайн: ${connectedCount}.`
         }
       </div>`
    : `<div class="host-hint">Ждём, пока хост запустит игру. Настройки раунда меняет только хост.</div>`;

  const html = `
    <div class="app-shell">
      <header class="topbar">
        ${brandHtml()}
        <div class="topbar-actions">
          <button class="icon-btn" type="button" data-action="open-help">
            <span class="icon">?</span><span class="icon-label">Правила</span>
          </button>
          <span class="code-pill">
            <span class="code-label">код</span>
            <span class="code-value">${esc(state.code)}</span>
            <button class="copy-mini" type="button" data-action="copy-code" aria-label="Скопировать код комнаты">⧉</button>
          </span>
          <button class="btn btn-ghost btn-sm" type="button" data-action="leave-room">Выйти</button>
        </div>
      </header>

      <div class="lobby-grid">
        <section class="panel lobby-main">
          <div class="lobby-heading">
            <div>
              <span class="eyebrow"><span class="dot"></span>Лобби комнаты</span>
              <h1>Комната ${esc(state.code)}</h1>
              <p>Пригласите друзей по коду или ссылке. Когда все соберутся, хост запустит колесо фортуны.</p>
            </div>
            <div class="online-count" title="Игроков онлайн">
              <strong>${connectedCount}</strong>
              <span>онлайн</span>
            </div>
          </div>

          <div class="lobby-actions">
            <button class="btn btn-primary" type="button" data-action="copy-invite">
              <span>🔗</span> Пригласить друзей
            </button>
            <button class="btn btn-ghost" type="button" data-action="copy-code">
              Скопировать код
            </button>
            <div class="invite-code">
              <span>код</span>
              <strong>${esc(state.code)}</strong>
            </div>
          </div>

          <div class="lobby-section-label">
            <h2>Игроки</h2>
            <span>${players.length} / ${RULES.maxPlayers} · ${connectedCount} ${playerWord(connectedCount)} онлайн</span>
          </div>
          <div class="player-grid">${cards}${emptySeats}</div>
          <div class="lobby-tip">
            <span>💡</span>
            <span><strong>Совет:</strong> включите геолокацию в панели справа, чтобы на карте было видно,
            кто рядом. Это необязательно — игра работает и без неё.</span>
          </div>
        </section>

        <aside class="lobby-side">
          <section class="panel setup-panel">
            <span class="kicker">Настройки раунда</span>
            <h2>${isHost ? 'Подготовьте игру' : 'Настройки хоста'}</h2>
            <div class="setup-rows">${settingsRows}</div>
            ${startBlock}
          </section>

          <section class="panel geo-panel">
            <div class="geo-head">
              <span class="geo-icon">📍</span>
              <div>
                <span class="kicker">По желанию</span>
                <h2>Геолокация</h2>
              </div>
            </div>
            <div class="geo-status ${share ? 'is-on' : ''}">
              <span class="status-dot"></span>
              ${share ? 'Вы на карте — позицию видят участники' : 'Вы скрыты с карты'}
            </div>
            <button class="btn ${share ? 'btn-ghost' : 'btn-soft'}" type="button"
              data-action="${share ? 'geo-stop' : 'geo-start'}">
              ${share ? 'Скрыть меня с карты' : 'Поделиться геолокацией'}
            </button>
            <p class="geo-note-small">
              ${
                secure
                  ? 'Точка обновляется, пока вы не выключите показ. Позиция видна только этой комнате.'
                  : '⚠ Браузер разрешает геолокацию только на HTTPS-сайте (или на localhost). На этом адресе она недоступна.'
              }
            </p>
          </section>

          <section class="panel cooldown-panel">
            <h3>Тайминги раунда</h3>
            <div class="cooldown-list">
              <div class="cooldown-item"><span class="cooldown-ico">🚨</span>Собрание<b>20 с</b></div>
              <div class="cooldown-item"><span class="cooldown-ico">⚡</span>Саботаж<b>30 с</b></div>
              <div class="cooldown-item"><span class="cooldown-ico">🫵</span>Слив<b>15 с</b></div>
              <div class="cooldown-item"><span class="cooldown-ico">⏱</span>Длительность раунда<b>15:00</b></div>
            </div>
          </section>
        </aside>
      </div>
    </div>
  `;
  renderRoot(html, 'lobby');
}

function lobbyPlayerCard(player) {
  return `
    <div class="player-card ${player.isSelf ? 'is-self' : ''} ${player.connected ? '' : 'is-offline'}">
      ${avatarHtml(player.name, { host: player.isHost })}
      <div class="player-info">
        <div class="player-name">
          <span>${esc(player.name)}</span>
          ${player.isSelf ? '<span class="you-mark">вы</span>' : ''}
        </div>
        <div class="player-sub">
          <span class="status-dot ${player.connected ? '' : 'offline'}"></span>
          ${player.connected ? 'онлайн' : 'не в сети'}
        </div>
      </div>
      <div class="player-flags">
        ${player.isHost ? '<span class="flag-host">♛ хост</span>' : ''}
        ${player.location ? '<span class="flag-pin has-geo">📍 на карте</span>' : ''}
      </div>
    </div>
  `;
}

/* ————— Действия в лобби и на главной ————— */

async function handleStartGame(button) {
  const state = App.state;
  if (!state || !state.you?.isHost || state.phase !== 'lobby') return;
  const connected = (state.players || []).filter((player) => player.connected).length;
  if (connected < RULES.minPlayers) {
    toast(`Нужно минимум ${RULES.minPlayers} игрока в сети.`, 'warning');
    return;
  }
  setButtonBusy(button, true, 'Запускаем колесо…');
  try {
    await socketRequest('game:start');
  } catch {
    /* ошибка уже показана */
  } finally {
    setButtonBusy(button, false);
  }
}

function updateLobbyTaskStepper(state) {
  const panel = $('.setup-panel');
  if (!panel || !state) return;
  const value = panel.querySelector('.stepper-value');
  if (value) value.textContent = String(state.taskCount);
  const minus = panel.querySelector('[data-action="room-tasks-step"][data-delta="-1"]');
  const plus = panel.querySelector('[data-action="room-tasks-step"][data-delta="1"]');
  if (minus) minus.disabled = state.taskCount <= 1;
  if (plus) plus.disabled = state.taskCount >= 20;
}

function handleLobbyTasksStep(button) {
  const state = App.state;
  if (!state || state.phase !== 'lobby' || !state.you?.isHost) return;
  const delta = Number(button.dataset.delta) || 0;
  const next = clamp(state.taskCount + delta, 1, 20);
  if (next === state.taskCount) return;
  const previous = state.taskCount;
  state.taskCount = next;
  updateLobbyTaskStepper(state);
  socketRequest('room:settings', {
    taskCount: next,
    hiddenRole: state.hiddenRole
  }).catch(() => {
    if (App.state && App.state.phase === 'lobby') {
      App.state.taskCount = previous;
      updateLobbyTaskStepper(App.state);
    }
  });
}

async function handleLobbyHiddenChange(input) {
  const state = App.state;
  if (!state || state.phase !== 'lobby' || !state.you?.isHost) {
    if (state) input.checked = state.hiddenRole;
    return;
  }
  const previous = state.hiddenRole;
  state.hiddenRole = Boolean(input.checked);
  try {
    await socketRequest('room:settings', {
      taskCount: state.taskCount,
      hiddenRole: state.hiddenRole
    });
  } catch {
    if (App.state) {
      App.state.hiddenRole = previous;
      if (App.state.phase === 'lobby') renderLobby();
    }
  }
}

function handleLeaveRoomRequest() {
  const state = App.state;
  if (!state) {
    clearSession();
    renderHome();
    return;
  }
  if (state.phase === 'game' || state.phase === 'meeting' || state.phase === 'meeting_result' || state.phase === 'spinning') {
    toast('Нельзя выйти посреди игры. Дождитесь финала или закройте вкладку.', 'warning', 5200);
    return;
  }
  const code = state.code;
  openConfirm({
    title: 'Покинуть комнату?',
    text: `Вы выйдете из комнаты ${code}. Если вы хост, игра продолжится с новым хостом.`,
    confirmLabel: 'Выйти из комнаты',
    cancelLabel: 'Остаться',
    tone: 'danger',
    icon: '🚪',
    onConfirm: async () => {
      await socketRequest('room:leave');
      clearSession();
      stopGeo({ notifyServer: false, clearPref: true });
      App.state = null;
      App.feedRoom = null;
      App.feedKnown.clear();
      App.roleSeen.clear();
      App.taskPending.clear();
      closeModal();
      renderHome();
      toast('Вы покинули комнату.', 'info');
    }
  });
}

async function handleCopyCode() {
  const code = App.state?.code;
  if (!code) return;
  const ok = await copyText(code);
  toast(ok ? `Код ${code} скопирован.` : `Не удалось скопировать. Код: ${code}`, ok ? 'success' : 'warning');
}

async function handleCopyInvite() {
  const code = App.state?.code;
  if (!code) return;
  const url = inviteUrl(code);
  const ok = await copyText(url);
  toast(
    ok ? 'Ссылка-приглашение скопирована. Отправьте её друзьям.' : `Не удалось скопировать ссылку. Код комнаты: ${code}`,
    ok ? 'success' : 'warning',
    5200
  );
}

/* ————— Геолокация ————— */

function startGeo(options = {}) {
  if (!App.state) {
    toast('Сначала войдите в комнату.', 'warning');
    return;
  }
  if (!secureGeoContext()) {
    toast(
      'Геолокация доступна только на HTTPS-сайте (или на localhost). Откройте игру по защищённому адресу.',
      'warning',
      7000
    );
    return;
  }
  if (!navigator.geolocation) {
    toast('Этот браузер не поддерживает геолокацию.', 'warning');
    return;
  }
  if (App.geo.watching) return;

  App.geo.autoTried = true;
  App.geo.watching = true;
  App.geo.permissionError = false;
  if (!options.silent) {
    toast('Запрашиваем доступ к геолокации. Разрешите его в браузере.', 'info', 5000);
  }
  try {
    App.geo.watchId = navigator.geolocation.watchPosition(
      onGeoSuccess,
      onGeoError,
      { enableHighAccuracy: true, maximumAge: 12000, timeout: 20000 }
    );
  } catch {
    App.geo.watching = false;
    App.geo.watchId = null;
    toast('Не удалось запустить геолокацию. Проверьте разрешения браузера.', 'danger');
  }
}

function stopGeo(options = {}) {
  if (App.geo.watchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(App.geo.watchId);
  }
  App.geo.watchId = null;
  App.geo.watching = false;
  App.geo.position = null;
  App.geo.lastSentAt = 0;
  App.geo.lastSentPoint = null;
  App.geo.autoTried = true;
  if (options.clearPref) {
    try {
      localStorage.removeItem(STORAGE.shareGeo);
    } catch {
      /* ignore */
    }
  }
  if (options.notifyServer && App.socket?.connected && App.state) {
    socketRequest('location:update', { share: false }).catch(() => {});
  }
}

function onGeoSuccess(position) {
  const coords = position.coords;
  App.geo.position = {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : null
  };
  App.geo.permissionError = false;
  try {
    localStorage.setItem(STORAGE.shareGeo, '1');
  } catch {
    /* ignore */
  }
  if (!App.state) return;
  sendGeo(App.geo.lastSentAt === 0);
}

function onGeoError(error) {
  const now = Date.now();
  if (now - (App.geo.lastErrorAt || 0) < 7000) return;
  App.geo.lastErrorAt = now;
  if (App.geo.watchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(App.geo.watchId);
  }
  App.geo.watchId = null;
  App.geo.watching = false;
  App.geo.autoTried = true;

  let message = 'Не удалось определить геопозицию.';
  if (error?.code === 1) {
    message = 'Доступ к геолокации запрещён. Разрешите его в настройках браузера.';
    App.geo.permissionError = true;
    try {
      localStorage.removeItem(STORAGE.shareGeo);
    } catch {
      /* ignore */
    }
  } else if (error?.code === 2) {
    message = 'Геопозиция недоступна. Проверьте GPS или интернет.';
  } else if (error?.code === 3) {
    message = 'Геолокация не ответила вовремя. Попробуйте ещё раз.';
  }
  toast(message, 'warning', 6500);
}

function shouldSendGeo(force) {
  if (!App.geo.position) return false;
  const now = Date.now();
  if (force) return true;
  if (now - App.geo.lastSentAt < 5000) return false;
  if (App.geo.lastSentPoint) {
    const moved = distanceMeters(App.geo.lastSentPoint, App.geo.position);
    if (moved !== null && moved < 8) return false;
  }
  return true;
}

async function sendGeo(force = false) {
  if (!App.geo.watching || !App.geo.position) return;
  if (!App.socket?.connected || !App.state) return;
  if (!shouldSendGeo(force)) return;
  const point = { lat: App.geo.position.lat, lng: App.geo.position.lng };
  const sentAt = Date.now();
  try {
    await socketRequest(
      'location:update',
      {
        share: true,
        lat: point.lat,
        lng: point.lng,
        accuracy: App.geo.position.accuracy
      },
      { silent: true }
    );
    App.geo.lastSentAt = sentAt;
    App.geo.lastSentPoint = point;
  } catch {
    /* повторим при следующем обновлении позиции или состоянии */
  }
}

function maybeResumeGeo() {
  if (!App.state?.you?.shareLocation) return;
  if (App.geo.watching || App.geo.autoTried) return;
  let remembered = false;
  try {
    remembered = localStorage.getItem(STORAGE.shareGeo) === '1';
  } catch {
    remembered = false;
  }
  if (!remembered) return;
  App.geo.autoTried = true;
  startGeo({ silent: true });
}

function handleGeoStart() {
  startGeo();
}

function handleGeoStop() {
  if (!App.geo.watching && !App.state?.you?.shareLocation) {
    toast('Геолокация уже выключена.', 'info');
    return;
  }
  stopGeo({ notifyServer: true, clearPref: true });
  toast('Вы скрыты с карты. Позиция больше не передаётся.', 'info');
}

/* ————— Живые обновления ————— */

function expireClientLeaks() {
  const state = App.state;
  if (!state) return;
  const now = serverNow();
  let changed = false;
  for (const player of state.players || []) {
    if (player.leakedUntil && player.leakedUntil <= now) {
      player.leakedUntil = 0;
      if (!player.shareLocation && !player.isSelf && player.location) {
        player.location = null;
      }
      changed = true;
    }
  }
  if (state.you?.leakedUntil && state.you.leakedUntil <= now) {
    state.you.leakedUntil = 0;
    changed = true;
  }
  if (changed && state.phase === 'game' && !App.modal) {
    renderGameScreen();
  }
}

function liveTick() {
  if (typeof updateLiveClocks === 'function') updateLiveClocks();
  expireClientLeaks();
  if (App.geo.watching) sendGeo(false);
  if (App.modal && App.modal.type === 'map') refreshMapMarkers();
}

/* ————— События ————— */

function registerAppActions() {
  registerActions({
    'home-tab': (button) => {
      const tab = button.dataset.tab;
      if (tab !== 'create' && tab !== 'join') return;
      if (App.home.tab === tab) return;
      App.home.tab = tab;
      renderHome();
    },
    'tasks-step': (button) => {
      const delta = Number(button.dataset.delta) || 0;
      App.home.tasks = clamp(App.home.tasks + delta, 1, 20);
      updateHomeTaskStepper();
    },
    'start-game': (button) => handleStartGame(button),
    'room-tasks-step': (button) => handleLobbyTasksStep(button),
    'leave-room': () => handleLeaveRoomRequest(),
    'copy-code': () => handleCopyCode(),
    'copy-invite': () => handleCopyInvite(),
    'geo-start': () => handleGeoStart(),
    'geo-stop': () => handleGeoStop()
  });
}

function bindGlobalEvents() {
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.classList.contains('modal-backdrop')) {
      closeModal();
      return;
    }
    const element = target ? target.closest('[data-action]') : null;
    if (!element) return;
    const handler = ACTION_HANDLERS[element.dataset.action];
    if (!handler) return;
    event.preventDefault();
    try {
      const result = handler(element, event);
      if (result && typeof result.catch === 'function') {
        result.catch((error) => console.error('[action]', error));
      }
    } catch (error) {
      console.error('[action]', error);
    }
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === 'createForm') {
      event.preventDefault();
      createRoom(form);
    } else if (form.id === 'joinForm') {
      event.preventDefault();
      joinRoom(form);
    }
  });

  document.addEventListener('input', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.matches('[data-task-slot]') || input.id === 'customSabotageInput') {
      updateTasksEditorHints();
      return;
    }
    if (input.matches('[data-home-name]')) {
      App.home.name = input.value;
      try {
        localStorage.setItem(STORAGE.name, input.value);
      } catch {
        /* ignore */
      }
    } else if (input.matches('[data-home-code]')) {
      App.home.code = input.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 5);
    }
  });

  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.id === 'hiddenRoleToggle') {
      App.home.hidden = input.checked;
      updateHomeHiddenHint();
    } else if (input.id === 'lobbyHiddenRole') {
      handleLobbyHiddenChange(input);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && App.modal) {
      closeModal();
      return;
    }
    if (
      event.key === 'Enter' &&
      event.target instanceof HTMLInputElement &&
      (event.target.matches('[data-task-slot]') ||
        event.target.id === 'customSabotageInput')
    ) {
      event.preventDefault();
      if (event.target.matches('[data-task-slot]')) {
        const slots = $all('#taskSlots [data-task-slot]');
        const index = slots.indexOf(event.target);
        if (index >= 0 && index < slots.length - 1) {
          slots[index + 1].focus();
          return;
        }
      }
      document.querySelector('[data-action="save-tasks"]')?.click();
    }
  });

  window.addEventListener('offline', () => {
    showConnection('Интернет пропал. Ждём восстановления…', true);
  });
  window.addEventListener('online', () => {
    if (!App.socket?.connected) App.socket?.connect();
  });
}

function boot() {
  App.session = readSession();
  try {
    App.home.name = (localStorage.getItem(STORAGE.name) || '').slice(0, 20);
  } catch {
    App.home.name = '';
  }

  const params = new URLSearchParams(window.location.search);
  const roomCode = String(params.get('room') || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5);
  if (roomCode.length === 5) {
    App.home.tab = 'join';
    App.home.code = roomCode;
  }

  registerAppActions();
  bindGlobalEvents();
  renderHome();
  if (App.session) showConnection('Восстанавливаем комнату…');
  connectSocket();
  setInterval(liveTick, 500);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
