'use strict';

/* Отрисовка игровых экранов, колесо, собрание и финал. */

function renderRoot(html, screenKey) {
  const root = $('#app');
  if (!root) return;
  const scrollPositions = {};
  for (const selector of ['.task-list', '.feed-list', '.players-list']) {
    const element = $(selector);
    if (element) scrollPositions[selector] = element.scrollTop;
  }
  const changed = App.renderedScreen !== screenKey;
  root.innerHTML = html;
  App.screen = screenKey;
  App.renderedScreen = screenKey;
  for (const [selector, top] of Object.entries(scrollPositions)) {
    const element = $(selector);
    if (element) element.scrollTop = top;
  }
  if (changed) {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  syncBodyLock();
  updateLiveClocks();
}

function receiveState(nextState) {
  if (!nextState || typeof nextState !== 'object' || !nextState.code) return;
  const previous = App.state;
  const previousPhase = previous?.phase;
  App.offset = Number(nextState.serverNow || Date.now()) - Date.now();
  App.state = nextState;

  const roomChanged = !previous || previous.code !== nextState.code;
  if (App.feedRoom !== nextState.code) {
    App.feedRoom = nextState.code;
    App.feedKnown = new Set();
    for (const item of nextState.feed || []) App.feedKnown.add(item.id);
  }

  const newFeed = [];
  for (const item of nextState.feed || []) {
    if (!App.feedKnown.has(item.id)) {
      App.feedKnown.add(item.id);
      newFeed.push(item);
    }
  }

  if (previous?.you && nextState.you.leakedUntil > 0) {
    const leakKey = `${nextState.code}:${nextState.gameNumber}:${nextState.you.leakedUntil}`;
    if (nextState.you.leakedUntil !== previous.you.leakedUntil && App.lastLeakKey !== leakKey) {
      App.lastLeakKey = leakKey;
      toast('Вас слили! Остальные видят, где вы находитесь.', 'danger', 5200);
    }
  }

  const phaseChanged = !previous || previousPhase !== nextState.phase;
  if (phaseChanged) {
    if (App.modal && App.modal.type !== 'help') closeModal();
    if (nextState.phase !== 'spinning') stopWheel();
  }

  if (nextState.phase === 'spinning') {
    const skipRender =
      previous &&
      previous.phase === 'spinning' &&
      previous.gameNumber === nextState.gameNumber &&
      App.renderedScreen === 'spin';
    if (!skipRender) renderSpinScreen();
  } else if (nextState.phase === 'lobby') {
    renderLobbyScreen();
  } else {
    renderGameScreen();
  }

  if (!roomChanged && previous && nextState.phase !== 'spinning') {
    const fresh = newFeed
      .filter((item) => item.notify)
      .slice()
      .reverse()
      .slice(-3);
    for (const item of fresh) {
      const tone = ['danger', 'warning', 'success'].includes(item.type)
        ? item.type
        : 'info';
      toast(item.text, tone, item.type === 'danger' ? 5600 : 4300);
    }
  }

  if (App.modal?.type === 'map') refreshMapMarkers();

  if (
    nextState.phase === 'game' &&
    nextState.you?.role &&
    previousPhase !== 'game' &&
    !App.roleSeen.has(`${nextState.code}:${nextState.gameNumber}`)
  ) {
    App.roleSeen.add(`${nextState.code}:${nextState.gameNumber}`);
    openRoleModal();
  }

  if (nextState.phase === 'gameover' && App.modal?.type === 'role') closeModal();

  if (typeof maybeResumeGeo === 'function') maybeResumeGeo();
}

function renderLobbyScreen() {
  renderLobby();
}

function renderGameScreen() {
  const state = App.state;
  if (!state) return;
  const html = `${buildGameScreen(state)}`;
  renderRoot(html, 'game');
  syncBodyLock();
}

function renderSpinScreen() {
  const state = App.state;
  if (!state) return;
  const players = state.players || [];
  const chips = players
    .map(
      (player) =>
        `<span class="roster-chip ${player.isSelf ? 'is-you' : ''}">${esc(player.name)}${player.isSelf ? ' · вы' : ''}</span>`
    )
    .join('');
  const html = `
    <div class="app-shell spin-shell">
      <header class="topbar">
        ${brandHtml()}
        <div class="topbar-actions">
          <span class="chip">🎡 Жеребьёвка</span>
          <span class="code-pill"><span class="code-label">код</span><span class="code-value">${esc(state.code)}</span></span>
        </div>
      </header>
      <section class="spin-stage">
        <span class="eyebrow"><span class="dot"></span>Игра начинается</span>
        <h1 class="spin-title">Колесо фортуны</h1>
        <p class="spin-sub">Сервер случайно выбирает предателя среди ${players.length} ${playerWord(players.length)}. Это честный жребий.</p>
        <div class="wheel-shell">
          <canvas id="wheelCanvas" class="wheel-canvas" width="560" height="560" aria-label="Колесо фортуны"></canvas>
          <span class="wheel-pointer" aria-hidden="true"></span>
        </div>
        <p id="wheelStatus" class="wheel-status" aria-live="polite">Крутим имена…</p>
        <div class="spin-roster">${chips}</div>
        <p class="spin-foot">${state.hiddenRole ? 'Роль скрыта: имя предателя узнает только он сам.' : 'Открытая роль: имя предателя увидят все.'}</p>
      </section>
    </div>
  `;
  renderRoot(html, 'spin');
  requestAnimationFrame(() => startWheel(state));
}

function truncateLabel(text, maxLength) {
  const characters = Array.from(String(text ?? ''));
  if (characters.length <= maxLength) return characters.join('');
  return `${characters.slice(0, Math.max(1, maxLength - 1)).join('')}…`;
}

function stopWheel() {
  if (App.wheel.raf) cancelAnimationFrame(App.wheel.raf);
  App.wheel.raf = 0;
  App.wheel.canvas = null;
  App.wheel.key = '';
}

function startWheel(state) {
  stopWheel();
  const canvas = $('#wheelCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const players = state.players || [];
  if (!players.length) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = 560;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  App.wheel.canvas = canvas;

  const targetId = state.spin?.targetId || null;
  const targetIndex = targetId ? players.findIndex((player) => player.id === targetId) : -1;
  const step = (Math.PI * 2) / players.length;
  const hidden = Boolean(state.hiddenRole);
  const finalRotation =
    targetIndex >= 0
      ? Math.PI * 12 - (targetIndex + 0.5) * step
      : Math.PI * 12 + 1.31 + Math.random() * 1.1;

  const duration = Math.max(
    350,
    Math.min(9000, Number(state.spin?.endsAt || 0) - serverNow())
  );
  const startAt = performance.now();
  let finished = false;

  const colors = [
    '#0f766e',
    '#0b5f59',
    '#9f1239',
    '#811331',
    '#6d28d9',
    '#4c1d95',
    '#b45309',
    '#854d0e',
    '#1d4ed8',
    '#1e3a8a',
    '#047857',
    '#065f46'
  ];

  function draw(rotation) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const center = size / 2;
    const radius = size / 2 - 20;
    const gap = 0.016;

    ctx.save();
    ctx.translate(center, center);

    // soft outer glow
    const glow = ctx.createRadialGradient(0, 0, radius * 0.65, 0, 0, radius * 1.03);
    glow.addColorStop(0, 'rgba(45, 212, 191, 0)');
    glow.addColorStop(0.85, 'rgba(45, 212, 191, 0.08)');
    glow.addColorStop(1, 'rgba(45, 212, 191, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.04, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(rotation);

    for (let index = 0; index < players.length; index += 1) {
      const start = -Math.PI / 2 + index * step + gap;
      const end = -Math.PI / 2 + (index + 1) * step - gap;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = colors[index % colors.length];
      ctx.fill();
      ctx.strokeStyle = 'rgba(7, 10, 18, 0.9)';
      ctx.lineWidth = 3;
      ctx.stroke();

      const mid = -Math.PI / 2 + (index + 0.5) * step;
      ctx.save();
      ctx.rotate(mid);
      if (hidden) {
        ctx.fillStyle = 'rgba(241, 245, 249, 0.82)';
        ctx.font = '800 27px Manrope, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', radius * 0.66, 0);
      } else {
        const fontSize = Math.max(14, Math.min(22, 340 / Math.max(2, players.length)));
        ctx.fillStyle = '#f8fafc';
        ctx.font = `700 ${fontSize}px Manrope, system-ui, sans-serif`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = 5;
        ctx.fillText(truncateLabel(players[index].name, 16), radius - 22, 0);
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    }

    ctx.restore();

    // outer rim
    ctx.save();
    ctx.translate(center, center);
    const rim = ctx.createLinearGradient(-radius, -radius, radius, radius);
    rim.addColorStop(0, '#2dd4bf');
    rim.addColorStop(0.52, '#fbbf24');
    rim.addColorStop(1, '#fb5171');
    ctx.beginPath();
    ctx.arc(0, 0, radius + 8, 0, Math.PI * 2);
    ctx.strokeStyle = rim;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius + 13, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // center hub
    ctx.beginPath();
    ctx.arc(0, 0, 70, 0, Math.PI * 2);
    ctx.fillStyle = '#0a101d';
    ctx.fill();
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 60, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.font = '800 43px Manrope, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 2);
    ctx.restore();
  }

  function completeWheel() {
    if (finished) return;
    finished = true;
    App.wheel.raf = 0;
    const status = $('#wheelStatus');
    if (!status) return;
    status.classList.add('is-result');
    if (hidden) {
      status.textContent = 'Предатель выбран. Имя останется тайной.';
    } else {
      const winner = targetIndex >= 0 ? players[targetIndex] : null;
      status.textContent = winner ? `${winner.name} — предатель!` : 'Предатель выбран!';
      status.classList.add('is-traitor-result');
    }
  }

  function frame(now) {
    const progress = clamp((now - startAt) / duration, 0, 1);
    const eased = 1 - (1 - progress) ** 3;
    draw(finalRotation * eased);
    if (progress < 1) {
      App.wheel.raf = requestAnimationFrame(frame);
    } else {
      draw(finalRotation);
      completeWheel();
    }
  }

  draw(duration > 0 ? 0 : finalRotation);
  if (duration > 0) {
    App.wheel.raf = requestAnimationFrame(frame);
  } else {
    completeWheel();
  }
}

function buildGameScreen(state) {
  const you = state.you || {};
  const isTraitor = you.role === 'traitor';
  const self = state.players.find((player) => player.isSelf) || null;
  const alivePlayers = state.players.filter((player) => player.alive);
  const onlinePlayers = state.players.filter((player) => player.connected);
  const mapCount = state.players.filter((player) => player.location).length;
  const publicTraitor = state.publicTraitorId
    ? state.players.find((player) => player.id === state.publicTraitorId)
    : null;
  const tasksDone = state.progress?.done || 0;
  const tasksTotal = state.progress?.total || 0;
  const progressPercent = tasksTotal ? Math.round((tasksDone / tasksTotal) * 100) : 0;
  const roleDead = !you.alive;
  const canUseActions = state.phase === 'game' && you.alive;
  const cooldowns = you.cooldowns || {};

  const publicBanner = publicTraitor
    ? `
      <div class="public-traitor-banner">
        <span class="banner-icon">🕵️</span>
        <span>Предатель раскрыт: <b>${esc(publicTraitor.name)}</b>. Роль открыта, но предатель всё ещё может мешать.</span>
      </div>
    `
    : '';

  const spectatorBanner = roleDead
    ? `
      <div class="spectator-banner">
        <span>👁️</span>
        <span><b>Вы изгнаны.</b> Наблюдайте за игрой и ждите финала — голосовать и выполнять задания больше нельзя.</span>
      </div>
    `
    : '';

  const meetingButton = canUseActions && !isTraitor
    ? renderMeetingAction(cooldowns.meetingUntil)
    : '';
  const abilities = canUseActions && isTraitor
    ? renderTraitorActions(cooldowns)
    : '';

  const overviewDescription = roleDead
    ? 'Вы изгнаны и наблюдаете. Карта и лента событий остаются доступными.'
    : isTraitor
      ? state.hiddenRole
        ? 'Никто не знает, кто ты. Саботируй задания и запутывай команду.'
        : 'Все знают, кто ты. Успей помешать мирным до конца таймера.'
      : 'Выполняйте задания всей командой и найдите предателя на собрании.';

  const taskTitle = isTraitor ? 'Задания мирных' : roleDead ? 'Задания команды' : 'Твои задания';
  const taskHint = isTraitor
    ? 'Ты не выполняешь задания, но видишь прогресс. Саботаж добавит мирным новое испытание.'
    : roleDead
      ? 'Вы наблюдаете. Задания выполняют оставшиеся мирные.'
      : 'Отмечай задание, когда выполнишь его ты. Оно закроется, когда его подтвердят все мирные.';

  return `
    <div class="app-shell">
      <header class="topbar topbar-game">
        ${brandHtml()}
        <div class="game-top-meta">
          <span class="role-chip ${isTraitor ? 'traitor' : 'innocent'}">
            ${isTraitor ? '🕵️ Ты предатель' : '🛡️ Ты мирный'}
          </span>
          <span class="code-mini">#${esc(state.code)}</span>
          ${state.hiddenRole ? '<span class="chip">скрытая роль</span>' : '<span class="chip">открытая роль</span>'}
        </div>
        <div class="topbar-actions">
          <button class="icon-btn" type="button" data-action="open-map">
            <span class="icon">📍</span><span class="icon-label">Карта</span><span class="count-badge">${mapCount}</span>
          </button>
          <button class="icon-btn" type="button" data-action="open-help" aria-label="Правила игры">
            <span class="icon">?</span><span class="icon-label">Правила</span>
          </button>
          <div class="game-clock" id="gameTimer" data-until="${state.game?.endsAt || 0}">${formatDurationMs(roomTimeLeft())}</div>
        </div>
      </header>

      <div class="game-grid">
        <div class="game-main">
          ${publicBanner}
          ${spectatorBanner}

          <section class="panel game-overview ${isTraitor ? 'is-traitor' : ''}">
            <div class="overview-left">
              <span class="overview-icon">${isTraitor ? '🕵️' : '🛡️'}</span>
              <div class="overview-copy">
                <span class="kicker">Твоя роль</span>
                <div class="overview-title">
                  ${isTraitor ? 'Предатель' : 'Мирный житель'}
                  ${publicTraitor && isTraitor ? '<span class="chip">все знают</span>' : ''}
                </div>
                <p class="overview-desc">${overviewDescription}</p>
              </div>
            </div>
            <div class="overview-progress">
              <div class="progress-title"><span>Задания мирных</span><b>${tasksDone} / ${tasksTotal}</b></div>
              <div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progressPercent}">
                <div class="progress-fill" style="width:${progressPercent}%"></div>
              </div>
              <div class="progress-sub">${state.progress?.required || 0} ${playerWord(state.progress?.required || 0)} в игре · ${alivePlayers.length} из ${state.players.length} не изгнаны</div>
            </div>
          </section>

          ${meetingButton}
          ${abilities}

          <section class="panel tasks-panel">
            <div class="panel-heading">
              <div>
                <span class="kicker">Командная работа</span>
                <h2 class="panel-title">${taskTitle}</h2>
              </div>
              <span class="chip">${tasksDone} / ${tasksTotal}</span>
            </div>
            <p class="task-hint">${taskHint}</p>
            <div class="task-list">
              ${renderTaskList(state)}
            </div>
          </section>

          <section class="panel feed-panel">
            <div class="panel-heading">
              <h2 class="panel-title">Лента событий</h2>
              <span class="live-dot">LIVE</span>
            </div>
            <div class="feed-list">
              ${renderFeed(state)}
            </div>
          </section>
        </div>

        <aside class="game-side">
          <section class="panel players-panel">
            <div class="panel-heading">
              <h2 class="panel-title">Игроки</h2>
              <span class="chip">${alivePlayers.length} в игре</span>
            </div>
            <div class="players-list">
              ${renderGamePlayers(state, self)}
            </div>
          </section>

          <section class="panel map-teaser">
            <span class="kicker">Геолокация</span>
            <h3>Карта компании</h3>
            <p>${mapCount ? `${mapCount} ${playerWord(mapCount)} на карте` : 'Пока никто не поделился геопозицией'}</p>
            <div class="geo-mini-status ${you.shareLocation ? 'is-on' : ''}">
              <span class="status-dot"></span>
              ${you.shareLocation ? 'Ты на карте' : 'Ты скрыт с карты'}
            </div>
            <div class="geo-actions">
              <button class="btn btn-soft" type="button" data-action="open-map">
                <span>🗺️</span> Открыть карту
              </button>
              ${
                you.shareLocation
                  ? '<button class="btn btn-ghost btn-sm" type="button" data-action="geo-stop">Скрыть меня с карты</button>'
                  : '<button class="btn btn-ghost btn-sm" type="button" data-action="geo-start">Поделиться геолокацией</button>'
              }
            </div>
          </section>

          <div class="panel round-info">
            <span class="chip">Раунд #${state.gameNumber}</span>
            <span class="chip">${state.hiddenRole ? '🔒 Скрытая роль' : '👁️ Открытая роль'}</span>
            ${onlinePlayers.length < state.players.length ? `<span class="chip">${state.players.length - onlinePlayers.length} не в сети</span>` : ''}
            <span class="chip">⏱ 15 минут</span>
          </div>
        </aside>
      </div>
    </div>
    ${state.phase === 'meeting' || state.phase === 'meeting_result' ? renderMeetingOverlay(state) : ''}
    ${state.phase === 'gameover' ? renderGameoverOverlay(state) : ''}
  `;
}

function renderMeetingAction(meetingUntil) {
  const label = 'Собрать собрание';
  const left = secondsUntil(meetingUntil);
  return `
    <section class="panel meeting-panel">
      <div class="action-head">
        <span class="action-icon">🚨</span>
        <div class="action-copy">
          <h2>Собрание</h2>
          <p>Созови всех на голосование. Изгнание предателя принесёт победу мирным. Перезарядка — 20 секунд.</p>
        </div>
      </div>
      <button class="btn btn-danger btn-meeting ${left === 0 ? 'is-ready' : ''}" type="button"
        data-action="meeting-request" data-cooldown-until="${meetingUntil}" data-idle-label="${label}"${left > 0 ? ' disabled' : ''}>
        <span>🚨</span><span class="js-cd-label">${left > 0 ? `${label} · ${left} с` : label}</span>
      </button>
    </section>
  `;
}

function renderTraitorActions(cooldowns) {
  const sabotageLeft = secondsUntil(cooldowns.sabotageUntil);
  const leakLeft = secondsUntil(cooldowns.leakUntil);
  return `
    <section class="panel abilities-panel">
      <div class="panel-heading">
        <div>
          <span class="kicker">Арсенал предателя</span>
          <h2 class="panel-title">Мешай мирным</h2>
        </div>
        <span class="danger-tag">Секретные способности</span>
      </div>
      <div class="ability-grid">
        <article class="ability-card">
          <div class="ability-top">
            <span class="ability-icon">⚡</span>
            <span class="ability-name">Саботаж</span>
          </div>
          <p class="ability-desc">Добавляет всем мирным ещё одно задание. Перезарядка 30 секунд.</p>
          <button class="btn btn-danger" type="button" data-action="sabotage"
            data-cooldown-until="${cooldowns.sabotageUntil || 0}" data-idle-label="Саботаж"${sabotageLeft > 0 ? ' disabled' : ''}>
            <span>⚡</span><span class="js-cd-label">${sabotageLeft > 0 ? `Саботаж · ${sabotageLeft} с` : 'Саботаж'}</span>
          </button>
        </article>
        <article class="ability-card">
          <div class="ability-top">
            <span class="ability-icon">🫵</span>
            <span class="ability-name">Слив</span>
          </div>
          <p class="ability-desc">Помечает игрока и раскрывает его геопозицию на 30 секунд. Перезарядка 15 секунд.</p>
          <button class="btn btn-danger" type="button" data-action="leak-open"
            data-cooldown-until="${cooldowns.leakUntil || 0}" data-idle-label="Слить игрока"${leakLeft > 0 ? ' disabled' : ''}>
            <span>🫵</span><span class="js-cd-label">${leakLeft > 0 ? `Слить игрока · ${leakLeft} с` : 'Слить игрока'}</span>
          </button>
        </article>
      </div>
    </section>
  `;
}

function renderTaskList(state) {
  const you = state.you || {};
  const canCheck = state.phase === 'game' && you.alive && you.role !== 'traitor';
  const tasks = state.tasks || [];
  if (!tasks.length) {
    return '<div class="feed-empty">Список заданий пока пуст.</div>';
  }
  return tasks
    .map((task) => {
      const checked = Boolean(task.myChecked);
      const meta = task.completed
        ? 'выполнено командой'
        : `${task.checkedCount}/${task.requiredCount} подтвердили`;
      const checkMarkup = canCheck
        ? `<button class="task-check ${checked ? 'is-checked' : ''}" type="button"
             data-action="toggle-task" data-task-id="${esc(task.id)}"
             aria-pressed="${checked ? 'true' : 'false'}" aria-label="Отметить задание: ${esc(task.text)}">✓</button>`
        : `<span class="task-check is-readonly ${checked ? 'is-checked' : ''}" aria-hidden="true">${checked ? '✓' : ''}</span>`;
      return `
        <div class="task-row ${task.completed ? 'is-done' : ''} ${task.sabotage ? 'is-sabotage' : ''}">
          ${checkMarkup}
          <div class="task-body">
            <p class="task-text">${esc(task.text)}</p>
            <div class="task-meta">
              <span>${meta}</span>
              ${task.sabotage ? '<span class="task-badge">саботаж</span>' : ''}
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderFeed(state) {
  const items = (state.feed || []).slice(0, 40);
  if (!items.length) {
    return '<div class="feed-empty">Пока тихо. События появятся здесь.</div>';
  }
  return items
    .map((item) => {
      const tone = ['info', 'success', 'warning', 'danger', 'muted'].includes(item.type)
        ? item.type
        : 'info';
      return `
        <div class="feed-item tone-${tone}">
          <span class="feed-ico">${feedIcon(tone)}</span>
          <span class="feed-text">${esc(item.text)}</span>
          <time class="feed-time">${formatClock(item.ts)}</time>
        </div>
      `;
    })
    .join('');
}

function renderGamePlayers(state, self) {
  return state.players
    .map((player) => {
      const leaked = player.leakedUntil > serverNow();
      const distance = distanceTextTo(player);
      const roleTag = player.role
        ? `<span class="role-tag ${player.role}">${player.role === 'traitor' ? 'предатель' : 'мирный'}</span>`
        : '';
      const badges = [];
      if (!player.alive) badges.push('изгнан');
      else if (!player.connected) badges.push('не в сети');
      if (leaked) badges.push('<span class="leaked-tag">слит</span>');
      if (distance) badges.push(`<span class="geo-distance">◉ ${esc(distance)}</span>`);
      const geoFlag = player.location
        ? `<span class="player-geo-flag ${leaked ? 'is-leaked' : 'is-visible'}" title="${leaked ? 'Геопозиция раскрыта' : 'На карте'}">${leaked ? '◉' : '◎'}</span>`
        : `<span class="player-geo-flag" title="Геопозиция скрыта">·</span>`;
      return `
        <div class="game-player ${player.isSelf ? 'is-self' : ''} ${!player.alive ? 'is-dead' : ''} ${leaked ? 'is-leaked' : ''}">
          ${avatarHtml(player.name, { sm: true, host: player.isHost })}
          <div class="player-info">
            <div class="player-name">
              <span>${esc(player.name)}</span>
              ${player.isSelf ? '<span class="you-mark">вы</span>' : ''}
            </div>
            <div class="player-badges">
              ${roleTag}
              ${badges.join(' · ')}
              ${!player.connected && player.alive ? '<span class="disconnected-tag">офлайн</span>' : ''}
            </div>
          </div>
          ${geoFlag}
        </div>
      `;
    })
    .join('');
}

function renderMeetingOverlay(state) {
  const meeting = state.meeting;
  if (!meeting) return '';
  const you = state.you || {};
  const finished = Boolean(meeting.finished) || state.phase === 'meeting_result';
  const targets = state.players.filter((player) => player.alive && !player.isSelf);
  const votedText = `${meeting.votedCount} / ${meeting.totalVoters}`;
  const timer = finished
    ? `<div class="meeting-timer" data-live-timer data-until="${meeting.resumeAt}">${formatDurationMs(meeting.resumeAt - serverNow())}</div>`
    : `<div class="meeting-timer" data-live-timer data-until="${meeting.endsAt}">${formatDurationMs(meeting.endsAt - serverNow())}</div>`;

  const head = `
    <div class="meeting-head">
      <span class="meeting-siren">${finished ? '⚖️' : '🚨'}</span>
      <div class="meeting-head-copy">
        <span class="kicker">${finished ? 'Итоги собрания' : 'Экстренное собрание'}</span>
        <h2 class="meeting-title">${finished ? 'Кого изгнали?' : 'Собрание'}</h2>
        <p class="meeting-sub">${
          finished
            ? 'Голосование завершено. Проверьте вердикт и возвращайтесь к заданиям.'
            : `${esc(meeting.startedBy)} созывает всех. Обсудите, кто ведёт себя подозрительно.`
        }</p>
      </div>
      ${timer}
    </div>
  `;

  if (finished) {
    const tallies = (meeting.tallies || [])
      .map((row) => {
        const maxVotes = Math.max(1, ...(meeting.tallies || []).map((item) => item.votes));
        const width = Math.max(4, Math.round((row.votes / maxVotes) * 100));
        const isOut = row.id !== 'skip' && row.id === meeting.ejected?.id;
        return `
          <div class="tally ${isOut ? 'is-out' : ''}">
            <span class="tally-name">${esc(row.name)}</span>
            <div class="tally-bar"><div class="tally-fill" style="width:${width}%"></div></div>
            <span class="tally-votes">${row.votes}</span>
          </div>
        `;
      })
      .join('');
    const verdict = meeting.ejected
      ? `<div class="meeting-verdict is-ejected">
           <span class="verdict-icon">🚪</span>
           <div class="verdict-copy">
             <b>${esc(meeting.ejected.name)} изгнан.</b>
             <span class="verdict-role ${esc(meeting.ejected.role)}">${roleWord(meeting.ejected.role)}</span>
             ${meeting.ejected.role === 'traitor' ? ' — мирные победили!' : ' — игра продолжается.'}
           </div>
         </div>`
      : `<div class="meeting-verdict is-skip">
           <span class="verdict-icon">🌫️</span>
           <div class="verdict-copy"><b>Никто не изгнан.</b> Голоса разделились или команда выбрала «Пропустить».</div>
         </div>`;
    return `
      <div class="meeting-overlay" role="dialog" aria-modal="true" aria-label="Итоги собрания">
        <div class="meeting-card">
          ${head}
          <div class="tally-list">${tallies || '<div class="feed-empty">Никто не проголосовал.</div>'}</div>
          ${verdict}
          <p class="auto-continue">Игра продолжится через <b data-live-countdown data-until="${meeting.resumeAt}">${Math.max(0, secondsUntil(meeting.resumeAt))} с</b></p>
          ${!you.alive ? '<div class="dead-note">Вы изгнаны. Наблюдаете за собранием со стороны.</div>' : ''}
        </div>
      </div>
    `;
  }

  const voteCards = targets
    .map((player) => {
      const selected = meeting.myVote === player.id;
      return `
        <button class="vote-card ${selected ? 'is-selected' : ''}" type="button"
          data-action="cast-vote" data-vote-target="${esc(player.id)}"
          aria-pressed="${selected ? 'true' : 'false'}"${!you.alive ? ' disabled' : ''}>
          ${avatarHtml(player.name, { sm: true })}
          <span class="vote-name">${esc(player.name)}</span>
          <span class="vote-mark">✓</span>
        </button>
      `;
    })
    .join('');

  return `
    <div class="meeting-overlay" role="dialog" aria-modal="true" aria-label="Собрание">
      <div class="meeting-card">
        ${head}
        <div class="meeting-bar">
          <span>Проголосовали <b>${votedText}</b></span>
          <span class="vote-note">Голоса анонимны до конца собрания</span>
        </div>
        ${!you.alive ? '<div class="dead-note">Вы изгнаны и не можете голосовать. Наблюдайте за решением команды.</div>' : ''}
        <div class="vote-grid">
          ${voteCards || '<div class="feed-empty">Не за кого голосовать.</div>'}
          <button class="vote-card vote-skip ${meeting.myVote === 'skip' ? 'is-selected' : ''}" type="button"
            data-action="cast-vote" data-vote-target="skip"
            aria-pressed="${meeting.myVote === 'skip' ? 'true' : 'false'}"${!you.alive ? ' disabled' : ''}>
            <span class="vote-name">Пропустить голосование</span>
            <span class="vote-mark">✓</span>
          </button>
        </div>
        <div class="meeting-footer">
          <span class="voted-count">Голосов: <b>${votedText}</b></span>
          <span class="vote-status">${
            !you.alive
              ? 'Вы наблюдаете'
              : meeting.hasVoted
                ? 'Голос принят — можно изменить до конца таймера'
                : 'Выберите игрока или пропустите'
          }</span>
        </div>
      </div>
    </div>
  `;
}

function renderGameoverOverlay(state) {
  const result = state.result;
  if (!result) return '';
  const winnerInnocents = result.winner === 'innocents';
  const reasons = {
    tasks: 'Все задания выполнены. Команда справилась с саботажем.',
    ejected: 'Предателя изгнали на собрании. Мирные разгадали его план.',
    time: 'Время вышло. Предатель дождался своего часа.',
    'no-innocents': 'Все мирные изгнаны. Предатель остался последним.'
  };
  const reason = reasons[result.reason] || 'Игра завершена.';
  const traitor = state.players.find((player) => player.id === result.traitorId);
  const finalPlayers = state.players
    .map((player) => {
      const role = player.role || (player.id === result.traitorId ? 'traitor' : 'innocent');
      return `
        <span class="final-player ${role === 'traitor' ? 'is-traitor' : ''}">
          ${avatarHtml(player.name, { sm: true })}
          <span>${esc(player.name)}</span>
          <span>${role === 'traitor' ? 'предатель' : 'мирный'}</span>
        </span>
      `;
    })
    .join('');

  const confetti = winnerInnocents
    ? `<div class="confetti" aria-hidden="true">${Array.from({ length: 30 }, (_, index) => {
        const colors = ['#2dd4bf', '#5eead4', '#fbbf24', '#fb5171', '#a78bfa'];
        const x = (index * 37 + (index % 4) * 11) % 100;
        const rotate = (index * 53) % 360;
        const time = 5 + (index % 6);
        const delay = -((index * 0.37) % 5);
        const drift = ((index * 29) % 100) - 50;
        return `<i class="confetti-bit" style="--x:${x}%;--c:${colors[index % colors.length]};--r:${rotate}deg;--t:${time}s;--d:${delay}s;--dx:${drift}px"></i>`;
      }).join('')}</div>`
    : '';

  return `
    <div class="gameover-overlay ${winnerInnocents ? 'is-innocents' : 'is-traitors'}" role="dialog" aria-modal="true" aria-label="Игра окончена">
      ${confetti}
      <div class="gameover-card ${winnerInnocents ? 'win-innocents' : 'win-traitors'}">
        <span class="kicker">Игра окончена</span>
        <div class="gameover-emoji">${winnerInnocents ? '🏆' : '🔪'}</div>
        <h2 class="gameover-title">${winnerInnocents ? 'Мирные победили' : 'Предатель победил'}</h2>
        <p class="gameover-reason">${reason}</p>
        <div class="traitor-reveal">
          ${avatarHtml(result.traitorName, { lg: false })}
          <div class="traitor-reveal-copy">
            <span>Предателем был</span>
            <strong>${esc(result.traitorName)}</strong>
            <small>${result.reason === 'ejected' ? 'изгнан на собрании' : 'оставался среди вас до конца'}</small>
          </div>
          <span class="role-tag traitor">предатель</span>
        </div>
        <div class="final-players">${finalPlayers}</div>
        <div class="result-actions">
          ${
            state.you.isHost
              ? '<button class="btn btn-primary" type="button" data-action="play-again">Сыграть ещё раз</button>'
              : '<div class="wait-host">Ждём, пока хост запустит новый раунд…</div>'
          }
          <button class="btn btn-ghost" type="button" data-action="leave-room">Покинуть комнату</button>
        </div>
      </div>
    </div>
  `;
}

function updateLiveClocks() {
  if (!App.state) return;
  const now = serverNow();

  const gameClock = $('#gameTimer');
  if (gameClock) {
    const until = Number(gameClock.dataset.until || 0);
    const left = until - now;
    gameClock.textContent = formatSeconds(Math.max(0, left) / 1000);
    gameClock.classList.toggle('is-warning', left > 0 && left < 60000);
  }

  for (const element of $all('[data-live-timer]')) {
    const until = Number(element.dataset.until || 0);
    element.textContent = formatSeconds(Math.max(0, until - now) / 1000);
  }

  for (const element of $all('[data-live-countdown]')) {
    const until = Number(element.dataset.until || 0);
    element.textContent = `${Math.max(0, Math.ceil((until - now) / 1000))} с`;
  }

  for (const element of $all('[data-cooldown-until]')) {
    const until = Number(element.dataset.cooldownUntil || 0);
    const left = Math.max(0, Math.ceil((until - now) / 1000));
    const base = element.dataset.idleLabel || '';
    const label = element.querySelector('.js-cd-label');
    if (label) label.textContent = left > 0 ? `${base} · ${left} с` : base;
    element.disabled = left > 0;
    element.classList.toggle('is-ready', left === 0);
    element.classList.toggle('is-cooling', left > 0);
  }

  const meetingOverlay = $('.meeting-overlay');
  if (meetingOverlay) {
    const auto = meetingOverlay.querySelector('.auto-continue');
    if (auto) auto.hidden = !auto.querySelector('[data-live-countdown]') || secondsUntil(auto.querySelector('[data-live-countdown]').dataset.until) <= 0;
  }
}
