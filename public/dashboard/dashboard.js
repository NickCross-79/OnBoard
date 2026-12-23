/* ═══════════════════════════════════════════════════════════
   ONBOARD — Dashboard
   ═══════════════════════════════════════════════════════════ */

(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  let me = null;

  /* ─── API ─────────────────────────────────────────────── */
  class ApiError extends Error {
    constructor(message, status, details) { super(message); this.status = status; this.details = details; }
  }

  async function api(method, path, body) {
    const opts = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
    if (body !== undefined) {
      opts.body = JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
    }
    let res;
    try {
      res = await fetch(`/api/app/${path}`, opts);
    } catch {
      throw new ApiError('Couldn\'t reach OnBoard. Check your connection.', 0);
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && me) {
      signedOut();
      showAuth('login', 'You\'ve been logged out. Please log in again.');
    }
    if (!res.ok) throw new ApiError(data.error || 'Something went wrong. Please try again.', res.status, data.details);
    return data;
  }

  /* ─── Small helpers ───────────────────────────────────── */
  let toastTimer;
  function toast(msg, isError = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.toggle('error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 6000 : 3000);
  }

  /** Submit handler: disables the button, marks bad fields, shows the error. */
  function onSubmit(form, fn) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', form);
      if (btn.disabled) return;
      clearErrors(form);
      btn.disabled = true;
      try {
        await fn(Object.fromEntries(new FormData(form)));
      } catch (err) {
        showErrors(form, err);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function clearErrors(form) {
    $$('[aria-invalid]', form).forEach(el => el.removeAttribute('aria-invalid'));
    $('[data-form-error]', form).hidden = true;
  }

  function showErrors(form, err) {
    const box = $('[data-form-error]', form);
    const messages = Object.values(err.details || {});
    box.textContent = messages.length ? messages.join(' ') : err.message;
    box.hidden = false;
    const bad = Object.keys(err.details || {}).map(name => form.elements[name]).filter(Boolean);
    bad.forEach(el => el.setAttribute('aria-invalid', 'true'));
    bad[0]?.focus();
  }

  /** Ask before something that can't be undone. Resolves to true or false. */
  function confirmFirst(title, text, action) {
    const dlg = $('#confirm-dialog');
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    $('#confirm-yes').textContent = action;
    dlg.returnValue = '';
    dlg.showModal();
    $('#confirm-no').focus();
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true });
    });
  }
  $('#confirm-yes').addEventListener('click', () => $('#confirm-dialog').close('yes'));
  $('#confirm-no').addEventListener('click', () => $('#confirm-dialog').close());

  function segmented(el, initial, onChange) {
    const pick = (value) => {
      $$('button', el).forEach((b) => {
        b.classList.toggle('active', b.dataset.filter === value);
        b.setAttribute('aria-pressed', b.dataset.filter === value);
      });
    };
    pick(initial);
    el.addEventListener('click', (e) => {
      const value = e.target.dataset.filter;
      if (value) { pick(value); onChange(value); }
    });
  }

  /* ─── People and dates ────────────────────────────────── */
  const COLORS = ['#0369a1', '#7c3aed', '#b45309', '#047857', '#b91c1c', '#be185d', '#0f766e', '#4338ca'];
  const initials = name => name.split(' ').filter(Boolean).slice(0, 2).map(p => [...p][0].toUpperCase()).join('');
  const avatar = p => `<span class="avatar" style="background:${COLORS[p.id % COLORS.length]}" title="${esc(p.name)}" role="img" aria-label="${esc(p.name)}">${esc(initials(p.name))}</span>`;
  const ROLE = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };
  const roleBadge = role => `<span class="badge${role === 'owner' ? ' blue' : ''}">${ROLE[role] || ''}</span>`;

  function avatars(people, max = 4) {
    const extra = people.length - max;
    return `<span class="avatars">${people.slice(0, max).map(avatar).join('')}${extra > 0 ? `<span class="avatar more">+${extra}</span>` : ''}</span>`;
  }

  const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysUntil = ymd => Math.round((Date.parse(ymd) - Date.parse(localDay())) / 86400000);
  function fmtDay(ymd, long = false) {
    const thisYear = ymd.slice(0, 4) === localDay().slice(0, 4);
    return new Date(ymd).toLocaleDateString(undefined, {
      timeZone: 'UTC', month: long ? 'long' : 'short', day: 'numeric',
      ...(long && { weekday: 'long' }), ...(!thisYear && { year: 'numeric' }),
    });
  }
  function dueBadge(ymd) {
    const days = daysUntil(ymd);
    const label = { '-1': 'Due yesterday', 0: 'Due today', 1: 'Due tomorrow' }[days] || `Due ${fmtDay(ymd)}`;
    return `<span class="badge ${days < 0 ? 'red' : days <= 2 ? 'amber' : ''}">${esc(label)}</span>`;
  }
  function ago(iso) {
    if (!iso) return '';
    const mins = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    if (mins < 1440) return `${plural(Math.round(mins / 60), 'hour')} ago`;
    if (mins < 10080) return `${plural(Math.round(mins / 1440), 'day')} ago`;
    return fmtDay(iso.slice(0, 10));
  }

  const timelineRow = a => `
    <li>${avatar({ id: a.userId, name: a.userName })}
      <div><p><strong>${esc(a.userName)}</strong> ${esc(a.text)}</p>
      <p class="muted small">${a.boardId ? `<a href="#board/${a.boardId}">${esc(a.boardName)}</a> · ` : ''}${esc(ago(a.at))}</p></div>
    </li>`;

  const empty = (title, text, extra = '') => `<div class="empty"><strong>${title}</strong>${text}${extra}</div>`;

  /** Load a screen's data into `list`, unless the user has moved on by then. */
  async function load(list, path, render) {
    const from = currentRoute;
    if (!list.children.length) list.innerHTML = '<p class="muted">Loading…</p>';
    try {
      const data = await api('GET', path);
      if (currentRoute === from) render(data);
    } catch (err) {
      if (err.status !== 401 && currentRoute === from) list.innerHTML = `<p class="error">${esc(err.message)}</p>`;
    }
  }

  /* ═══════════════════════════════════════════════════════
     LOG IN / SIGN UP
     ═══════════════════════════════════════════════════════ */
  let resetToken = '';
  let canReset = false;

  // Tells the public site to show "Open dashboard". Not used for access.
  function rememberSignedIn(on) {
    try { if (on) localStorage.setItem('onboard-signed-in', '1'); else localStorage.removeItem('onboard-signed-in'); } catch { /* private mode */ }
  }

  function showAuth(mode, message = '') {
    $('#app').hidden = true;
    $$('dialog[open]').forEach(d => d.close());
    $('#login').hidden = false;
    $$('[data-auth]').forEach((f) => { f.hidden = f.dataset.auth !== mode; });
    const form = $(`[data-auth=${mode}]`);
    clearErrors(form);
    if (message) showErrors(form, { message });
    $('#forgot-link').hidden = !canReset;
    $('#forgot-sent').hidden = true;
    $('#login-switch').innerHTML = mode === 'signup'
      ? 'Already have an account? <a href="/login" data-go="login">Log in</a>'
      : mode === 'login'
        ? 'New to OnBoard? <a href="/signup" data-go="signup">Create an account</a>'
        : '<a href="/login" data-go="login">Back to log in</a>';
    document.title = `${{ signup: 'Sign up', login: 'Log in' }[mode] || 'Reset password'} | OnBoard`;
    $('input', form).focus();
  }

  $('#login').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go], #forgot-link');
    if (!go || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const mode = go.dataset.go || 'forgot';
    // Keep the board link someone arrived with, so they land there after logging in.
    if (go.dataset.go) history.replaceState(null, '', `/${mode}${/^#(board|tasks|team|activity|settings)/.test(location.hash) ? location.hash : ''}`);
    showAuth(mode);
  });

  const authForm = mode => $(`[data-auth=${mode}]`);
  const enter = (user) => { $$('[data-auth]').forEach(f => f.reset()); startApp(user); };
  onSubmit(authForm('login'), async data => enter((await api('POST', 'login', data)).user));
  onSubmit(authForm('signup'), async data => enter((await api('POST', 'signup', data)).user));
  onSubmit(authForm('forgot'), async (data) => { await api('POST', 'forgot', data); $('#forgot-sent').hidden = false; });
  onSubmit(authForm('reset'), async data => enter((await api('POST', 'reset', { ...data, token: resetToken })).user));

  function signedOut() {
    me = null;
    stopBoard();
    rememberSignedIn(false);
    // Don't leave one person's data on the page for the next.
    ['#board-list', '#task-list', '#team-list', '#all-activity', '#columns', '#board-timeline'].forEach((s) => { $(s).innerHTML = ''; });
  }

  $('#logout').addEventListener('click', async () => {
    try {
      await api('POST', 'logout');
    } catch (err) { toast(err.message, true); return; }
    signedOut();
    history.replaceState(null, '', '/login');
    showAuth('login');
  });

  /* ═══════════════════════════════════════════════════════
     ROUTING
     ═══════════════════════════════════════════════════════ */
  const loaders = {
    boards: loadBoards, board: openBoard, tasks: loadTasks, team: loadTeam, activity: loadActivity, settings: loadSettings,
  };
  let currentRoute = '';

  function route() {
    if (!me) return;
    const hash = location.hash.slice(1) || 'boards';
    if (hash === currentRoute) return;
    currentRoute = hash;
    const [name, arg] = hash.split('/');
    const view = Object.hasOwn(loaders, name) ? name : 'boards';
    stopBoard();
    $$('dialog[open]').forEach(d => d.close());
    $$('.view').forEach((v) => { v.hidden = v.dataset.view !== view; });
    $$('.tabs a').forEach((a) => {
      const on = a.dataset.view === (view === 'board' ? 'boards' : view);
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('#app').classList.toggle('wide', view === 'board');
    document.title = `${view === 'board' ? 'Board' : $(`.tabs [data-view=${view}]`).textContent} | OnBoard`;
    window.scrollTo(0, 0);
    loaders[view](arg);
  }
  window.addEventListener('hashchange', route);

  function startApp(user) {
    me = user;
    rememberSignedIn(true);
    if (location.pathname !== '/dashboard') history.replaceState(null, '', `/dashboard${location.hash}`);
    $('#login').hidden = true;
    $('#app').hidden = false;
    currentRoute = '';
    route();
  }

  /* ═══════════════════════════════════════════════════════
     BOARDS
     ═══════════════════════════════════════════════════════ */
  let boards = [];
  let boardFilter = 'all';
  segmented($('#board-filter'), boardFilter, (v) => { boardFilter = v; renderBoards(); });

  function loadBoards() {
    return load($('#board-list'), 'boards', (data) => { boards = data.boards; renderBoards(); });
  }

  function renderBoards() {
    const shown = boards.filter(b => boardFilter === 'all' || (b.role === 'owner') === (boardFilter === 'mine'));
    $('#board-list').innerHTML = shown.map(b => `
      <a class="item board-item" href="#board/${b.id}">
        <span><span class="item-title">${esc(b.name)}</span>${b.description ? `<br /><span class="item-sub">${esc(b.description)}</span>` : ''}</span>
        ${roleBadge(b.role)}
        ${avatars(b.members)}
        <span class="item-meta">${plural(b.cardCount, 'card')}<span>${esc(ago(b.updatedAt))}</span></span>
      </a>`).join('') || (boardFilter === 'shared'
      ? empty('Nothing shared with you yet', 'Boards other people add you to will appear here.')
      : empty('No boards yet', 'Create one to start organizing work with your team.', '<br /><button type="button" class="btn btn-primary" data-new-board>Create a board</button>'));
  }
  $('#board-list').addEventListener('click', (e) => { if (e.target.closest('[data-new-board]')) openBoardDialog(); });
  $('#new-board').addEventListener('click', () => openBoardDialog());

  /* New board / edit board */
  const boardDlg = $('#board-dialog');
  const boardForm = $('#board-form');
  let editingBoard = null;

  function openBoardDialog(b = null) {
    editingBoard = b;
    boardForm.reset();
    clearErrors(boardForm);
    boardForm.elements.name.value = b ? b.name : '';
    boardForm.elements.description.value = b ? b.description || '' : '';
    $('#board-dialog-title').textContent = b ? 'Edit board' : 'New board';
    $('button[type=submit]', boardForm).textContent = b ? 'Save board' : 'Create board';
    $('#starter-row').hidden = Boolean(b);
    $('#delete-board').hidden = !b || b.role !== 'owner';
    boardDlg.showModal();
  }

  onSubmit(boardForm, async (data) => {
    if (editingBoard) {
      await api('PATCH', `boards?id=${editingBoard.id}`, data);
      boardDlg.close();
      toast('Board saved.');
      refreshBoard();
    } else {
      const { board } = await api('POST', 'boards', { ...data, starterColumns: Boolean(data.starterColumns) });
      boardDlg.close();
      location.hash = `board/${board.id}`;
    }
  });

  $('#delete-board').addEventListener('click', async () => {
    const b = editingBoard;
    if (!await confirmFirst(`Delete “${b.name}”?`, 'The board and all its cards will be gone for everyone on it. This can\'t be undone.', 'Delete board')) return;
    try {
      await api('DELETE', `boards?id=${b.id}`);
      location.hash = 'boards';
      toast('Board deleted.');
    } catch (err) { toast(err.message, true); }
  });

  /* ═══════════════════════════════════════════════════════
     ONE BOARD
     Asks the server for changes every couple of seconds while the board
     is on screen, and less often when nothing is happening.
     ═══════════════════════════════════════════════════════ */
  let board = null;        // the latest state from the server
  let boardId = null;
  let boardTimer;
  let boardRequest = 0;    // ignore answers that a newer request has replaced
  let saving = 0;          // moves on their way to the server
  let dragging = false;
  let lastChange = 0;
  let sortables = [];

  const canEdit = () => board && board.board.role !== 'viewer';
  const person = id => board.members.find(m => m.id === id);

  function stopBoard() {
    clearTimeout(boardTimer);
    boardRequest += 1;
    boardId = null;
    board = null;
    dragging = false;
    sortables.forEach(s => s.destroy());
    sortables = [];
  }

  function openBoard(id) {
    boardId = id;
    lastChange = Date.now();
    $('#board-name').textContent = '';
    $('#board-role').hidden = true;
    $('#board-sub').textContent = '';
    $('#board-online').innerHTML = '';
    $('#board-offline').hidden = true;
    $$('.board-head .btn').forEach((b) => { b.hidden = true; });
    $('#columns').innerHTML = '<p class="muted">Loading…</p>';
    return refreshBoard();
  }

  function nextPoll() {
    clearTimeout(boardTimer);
    if (!boardId || document.hidden) return;
    const busy = Date.now() - lastChange < 60000 || (board && board.viewers.length > 1);
    boardTimer = setTimeout(refreshBoard, busy ? 2000 : 8000);
  }

  async function refreshBoard() {
    if (!boardId) return;
    clearTimeout(boardTimer);
    const request = ++boardRequest;
    try {
      const data = await api('GET', `board?id=${encodeURIComponent(boardId)}${board ? `&v=${board.version}` : ''}`);
      // Don't redraw under someone's cursor, or over a move that's still saving.
      if (request !== boardRequest || dragging || saving) return;
      $('#board-offline').hidden = true;
      if (data.unchanged) {
        board.viewers = data.viewers;
        renderOnline();
      } else {
        const before = board;
        if (before) lastChange = Date.now();
        board = data;
        renderBoard(before);
      }
    } catch (err) {
      if (request !== boardRequest || err.status === 401) return;
      if (err.status === 404) {
        stopBoard();
        $('#columns').innerHTML = empty('Board not found', 'It may have been deleted, or you\'re no longer on it.', '<br /><a class="btn btn-ghost" href="#boards">See your boards</a>');
        $$('dialog[open]').forEach(d => d.close());
        return;
      }
      if (board) $('#board-offline').hidden = false;
      else $('#columns').innerHTML = `<p class="error">${esc(err.message)}</p>`;
    } finally {
      if (request === boardRequest) nextPoll();
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(boardTimer); else refreshBoard(); });

  function renderOnline() {
    $('#board-online').innerHTML = board.viewers.map(person).filter(Boolean).map(avatar).join('');
  }

  const cardHtml = k => `
    <li data-id="${k.id}">
      <button type="button" class="kcard">
        <span class="kcard-title">${esc(k.title)}</span>
        ${k.description ? `<span class="kcard-text">${esc(k.description)}</span>` : ''}
        ${k.dueDate || k.assigneeId ? `<span class="kcard-foot">${k.dueDate ? dueBadge(k.dueDate) : ''}${person(k.assigneeId) ? avatar(person(k.assigneeId)) : ''}</span>` : ''}
      </button>
    </li>`;

  function renderBoard(before) {
    const { board: b, columns, activity, members } = board;
    document.title = `${b.name} | OnBoard`;
    $('#board-name').textContent = b.name;
    $('#board-role').hidden = false;
    $('#board-role').textContent = ROLE[b.role];
    $('#board-sub').textContent = b.description || '';
    $$('.board-head .btn').forEach((el) => { el.hidden = false; });
    $('#edit-board').hidden = !canEdit();
    $('#open-members').textContent = `Members (${members.length})`;
    renderOnline();
    $('#board-timeline').innerHTML = activity.map(timelineRow).join('') || '<li class="muted">Changes to this board will show up here.</li>';
    if ($('#members-dialog').open) renderMembers();

    // Keep scroll positions and keyboard focus across the redraw.
    const wrap = $('#columns');
    const scroll = wrap.scrollLeft;
    const focused = wrap.contains(document.activeElement) && document.activeElement.closest('[data-id]')?.dataset.id;
    sortables.forEach(s => s.destroy());
    wrap.classList.toggle('can-edit', canEdit());
    wrap.innerHTML = columns.map(c => `
      <section class="column" data-column="${c.id}" aria-label="${esc(c.name)}">
        <div class="column-head">
          <h2>${esc(c.name)}</h2><span class="count">${c.cards.length}</span>
          ${canEdit() ? `<button type="button" data-edit-column aria-label="Edit column ${esc(c.name)}">⋯</button>` : ''}
        </div>
        <ul class="card-list">${c.cards.map(cardHtml).join('')}</ul>
        ${canEdit() ? '<button type="button" class="add-card">+ Add card</button>' : ''}
      </section>`).join('')
      + (canEdit() ? '<button type="button" class="add-column">+ Add column</button>'
        : columns.length ? '' : empty('Nothing here yet', 'This board has no columns.'));
    wrap.scrollLeft = scroll;
    if (focused) $(`[data-id="${focused}"] .kcard`, wrap)?.focus({ preventScroll: true });
    sortables = canEdit() ? $$('.card-list', wrap).map(makeSortable) : [];

    // Point out cards that someone else just added or moved.
    if (before) {
      const where = new Map(before.columns.flatMap(c => c.cards.map(k => [k.id, c.id])));
      columns.forEach(c => c.cards.forEach((k) => {
        if (where.get(k.id) !== c.id) $(`[data-id="${k.id}"]`, wrap).classList.add('moved-by-other');
      }));
    }
  }

  function makeSortable(list) {
    return new window.Sortable(list, {
      group: 'cards',
      animation: 150,
      ghostClass: 'drag-ghost',
      delay: 180,
      delayOnTouchOnly: true,
      onStart: () => { dragging = true; },
      onEnd: (e) => {
        dragging = false;
        if (e.from === e.to && e.oldIndex === e.newIndex) { nextPoll(); return; }
        moveCard(Number(e.item.dataset.id), Number(e.to.closest('.column').dataset.column), e.newIndex);
      },
    });
  }

  /** The card is already in its new place on screen; save it. */
  async function moveCard(cardId, columnId, position) {
    // Update our copy first, so the redraw doesn't treat it as someone else's move.
    const from = board.columns.find(c => c.cards.some(k => k.id === cardId));
    const to = board.columns.find(c => c.id === columnId);
    const [card] = from.cards.splice(from.cards.findIndex(k => k.id === cardId), 1);
    to.cards.splice(position, 0, card);
    $$('.column').forEach((el, i) => { $('.count', el).textContent = board.columns[i].cards.length; });
    board.version = '';
    saving += 1;
    try {
      await api('POST', 'move', { cardId, columnId, position });
    } catch (err) {
      if (err.status !== 401) toast(`${err.message} The card was put back.`, true);
    } finally {
      saving -= 1;
    }
    refreshBoard();
  }

  $('#columns').addEventListener('click', (e) => {
    const columnEl = e.target.closest('.column');
    const column = columnEl && board?.columns.find(c => c.id === Number(columnEl.dataset.column));
    if (e.target.closest('.add-column')) openColumnDialog();
    else if (!column) return;
    else if (e.target.closest('[data-edit-column]')) openColumnDialog(column);
    else if (e.target.closest('.add-card')) openCardDialog(column);
    else if (e.target.closest('.kcard')) {
      const card = column.cards.find(k => k.id === Number(e.target.closest('[data-id]').dataset.id));
      if (card) openCardDialog(column, card);
    }
  });

  $('#toggle-activity').addEventListener('click', (e) => {
    const panel = $('#board-activity');
    panel.hidden = !panel.hidden;
    e.currentTarget.setAttribute('aria-expanded', !panel.hidden);
  });
  $('#edit-board').addEventListener('click', () => openBoardDialog(board.board));

  /* ─── Card dialog ─────────────────────────────────────── */
  const cardDlg = $('#card-dialog');
  const cardForm = $('#card-form');
  const cardState = { card: null, columnId: null };

  function openCardDialog(column, card = null) {
    Object.assign(cardState, { card, columnId: column.id });
    const f = cardForm.elements;
    cardForm.reset();
    clearErrors(cardForm);
    f.assigneeId.innerHTML = `<option value="">No one</option>${board.members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}`;
    f.columnId.innerHTML = board.columns.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    f.columnId.value = column.id;
    f.title.value = card?.title || '';
    f.description.value = card?.description || '';
    f.assigneeId.value = card?.assigneeId || '';
    f.dueDate.value = card?.dueDate || '';
    const readOnly = !canEdit();
    [f.title, f.description, f.dueDate, f.assigneeId, f.columnId].forEach((el) => { el.disabled = readOnly; });
    $('button[type=submit]', cardForm).hidden = readOnly;
    $('#delete-card').hidden = readOnly || !card;
    $('#card-dialog-title').textContent = readOnly ? 'Card' : card ? 'Edit card' : 'New card';
    cardDlg.showModal();
    if (!card) f.title.focus();
  }

  onSubmit(cardForm, async (data) => {
    const { card, columnId } = cardState;
    if (card) {
      await api('PATCH', `cards?id=${card.id}`, data);
      if (Number(data.columnId) !== columnId) {
        await api('POST', 'move', { cardId: card.id, columnId: data.columnId, position: 100000 });
      }
    } else {
      await api('POST', 'cards', data);
    }
    cardDlg.close();
    toast(card ? 'Card saved.' : 'Card added.');
    refreshBoard();
  });

  $('#delete-card').addEventListener('click', async () => {
    const { card } = cardState;
    if (!await confirmFirst(`Delete “${card.title}”?`, 'This can\'t be undone.', 'Delete card')) return;
    try {
      await api('DELETE', `cards?id=${card.id}`);
      cardDlg.close();
      toast('Card deleted.');
      refreshBoard();
    } catch (err) { toast(err.message, true); }
  });

  /* ─── Column dialog ───────────────────────────────────── */
  const columnDlg = $('#column-dialog');
  const columnForm = $('#column-form');
  let editingColumn = null;

  function openColumnDialog(column = null) {
    editingColumn = column;
    clearErrors(columnForm);
    columnForm.elements.name.value = column ? column.name : '';
    $('#column-dialog-title').textContent = column ? 'Edit column' : 'New column';
    $('#delete-column').hidden = !column;
    columnDlg.showModal();
  }

  onSubmit(columnForm, async (data) => {
    if (editingColumn) await api('PATCH', `columns?id=${editingColumn.id}`, data);
    else await api('POST', 'columns', { ...data, boardId });
    columnDlg.close();
    toast(editingColumn ? 'Column saved.' : 'Column added.');
    refreshBoard();
  });

  $('#delete-column').addEventListener('click', async () => {
    const c = editingColumn;
    const inside = c.cards.length ? `Its ${plural(c.cards.length, 'card')} will be deleted too. ` : '';
    if (!await confirmFirst(`Delete “${c.name}”?`, `${inside}This can't be undone.`, 'Delete column')) return;
    try {
      await api('DELETE', `columns?id=${c.id}`);
      columnDlg.close();
      toast('Column deleted.');
      refreshBoard();
    } catch (err) { toast(err.message, true); }
  });

  /* ─── Members dialog ──────────────────────────────────── */
  const membersDlg = $('#members-dialog');
  const memberForm = $('#member-form');

  function renderMembers() {
    const owner = board.board.role === 'owner';
    memberForm.hidden = !owner;
    $('#leave-board').hidden = owner;
    if ($('#member-list').contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
    $('#member-list').innerHTML = board.members.map(m => `
      <li data-user="${m.id}">${avatar(m)}
        <span><span class="item-title">${esc(m.name)}${m.id === me.id ? ' (you)' : ''}</span><br /><span class="item-sub">${esc(m.email)}</span></span>
        ${owner && m.role !== 'owner'
          ? `<select aria-label="Role for ${esc(m.name)}"><option value="editor"${m.role === 'editor' ? ' selected' : ''}>Editor</option><option value="viewer"${m.role === 'viewer' ? ' selected' : ''}>Viewer</option></select>
             <button type="button" class="link-danger" aria-label="Remove ${esc(m.name)}">Remove</button>`
          : roleBadge(m.role)}
      </li>`).join('');
  }

  $('#open-members').addEventListener('click', () => {
    memberForm.reset();
    clearErrors(memberForm);
    renderMembers();
    membersDlg.showModal();
  });

  onSubmit(memberForm, async (data) => {
    await api('POST', 'members', { ...data, boardId });
    memberForm.reset();
    toast('Added to the board.');
    refreshBoard();
  });

  $('#member-list').addEventListener('change', async (e) => {
    const userId = Number(e.target.closest('li').dataset.user);
    e.target.blur();
    try {
      await api('PATCH', 'members', { boardId, userId, role: e.target.value });
      toast('Role changed.');
    } catch (err) { toast(err.message, true); renderMembers(); }
    refreshBoard();
  });

  $('#member-list').addEventListener('click', async (e) => {
    if (!e.target.closest('.link-danger')) return;
    const m = person(Number(e.target.closest('li').dataset.user));
    if (!await confirmFirst(`Remove ${m.name}?`, 'They\'ll lose access to this board and be unassigned from its cards.', 'Remove')) return;
    try {
      await api('DELETE', `members?board=${boardId}&user=${m.id}`);
      toast(`${m.name} was removed.`);
      refreshBoard();
    } catch (err) { toast(err.message, true); }
  });

  $('#leave-board').addEventListener('click', async () => {
    if (!await confirmFirst(`Leave “${board.board.name}”?`, 'You\'ll be unassigned from its cards. Only the owner can add you back.', 'Leave board')) return;
    try {
      await api('DELETE', `members?board=${boardId}&user=${me.id}`);
      location.hash = 'boards';
      toast('You left the board.');
    } catch (err) { toast(err.message, true); }
  });

  /* ═══════════════════════════════════════════════════════
     MY TASKS, TEAM, ACTIVITY
     ═══════════════════════════════════════════════════════ */
  let tasks = [];
  let taskFilter = 'open';
  segmented($('#task-filter'), taskFilter, (v) => { taskFilter = v; renderTasks(); });

  function loadTasks() {
    return load($('#task-list'), 'tasks', (data) => { tasks = data.tasks; renderTasks(); });
  }

  function renderTasks() {
    const late = t => t.dueDate && daysUntil(t.dueDate) < 0;
    const shown = tasks.filter(t => ({ open: !t.done, overdue: !t.done && late(t), done: t.done }[taskFilter]));
    const none = {
      open: ['Nothing on your plate', 'Cards assigned to you will show up here.'],
      overdue: ['Nothing overdue', 'You\'re all caught up.'],
      done: ['Nothing done yet', 'Your cards in the last column of a board show here.'],
    }[taskFilter];
    let last;
    $('#task-list').innerHTML = shown.map((t) => {
      const group = taskFilter === 'done' ? '' : !t.dueDate ? 'No due date' : late(t) ? 'Overdue' : daysUntil(t.dueDate) === 0 ? 'Today' : fmtDay(t.dueDate, true);
      const heading = group && group !== last ? `<h2 class="list-group-title">${esc(group)}</h2>` : '';
      last = group;
      return `${heading}
        <a class="item" href="#board/${t.boardId}">
          <span><span class="item-title">${esc(t.title)}</span><br /><span class="item-sub">${esc(t.boardName)}</span></span>
          <span class="item-meta">${t.dueDate && !t.done && late(t) ? dueBadge(t.dueDate) : ''}<span class="badge">${esc(t.columnName)}</span></span>
        </a>`;
    }).join('') || empty(...none);
  }

  let team = [];
  function loadTeam() {
    return load($('#team-list'), 'boards', (data) => {
      const people = new Map();
      data.boards.forEach(b => b.members.forEach((m) => {
        if (m.id === me.id) return;
        if (!people.has(m.id)) people.set(m.id, { ...m, boards: [] });
        people.get(m.id).boards.push(b);
      }));
      team = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
      renderTeam();
    });
  }

  function renderTeam() {
    const q = $('#team-search').value.trim().toLowerCase();
    const shown = team.filter(p => `${p.name} ${p.email}`.toLowerCase().includes(q));
    $('#team-list').innerHTML = shown.map(p => `
      <div class="item person-item">${avatar(p)}
        <span><span class="item-title">${esc(p.name)}</span><br /><span class="item-sub">${esc(p.email)}</span></span>
        <span class="item-sub">${p.boards.map(b => `<a href="#board/${b.id}">${esc(b.name)}</a>`).join(', ')}</span>
      </div>`).join('') || (q
      ? empty('No matches', 'Try another name or email.')
      : empty('No teammates yet', 'Open one of your boards and choose Members to add someone.'));
  }
  $('#team-search').addEventListener('input', renderTeam);

  function loadActivity() {
    return load($('#all-activity'), 'activity', (data) => {
      $('#all-activity').innerHTML = data.activity.map(timelineRow).join('') || '<li class="muted">Changes to your boards will show up here.</li>';
    });
  }

  /* ═══════════════════════════════════════════════════════
     SETTINGS
     ═══════════════════════════════════════════════════════ */
  function loadSettings() {
    ['#profile-form', '#password-form', '#delete-form'].forEach((s) => { $(s).reset(); clearErrors($(s)); });
    $('#profile-form').elements.name.value = me.name;
    $('#profile-form').elements.email.value = me.email;
  }

  onSubmit($('#profile-form'), async (data) => {
    me = (await api('PATCH', 'profile', data)).user;
    toast('Details saved.');
  });

  onSubmit($('#password-form'), async (data) => {
    await api('POST', 'password', data);
    $('#password-form').reset();
    toast('Password changed. Other devices were logged out.');
  });

  onSubmit($('#delete-form'), async (data) => {
    if (!await confirmFirst('Delete your account?', 'Your account and every board you own will be gone. This can\'t be undone.', 'Delete my account')) return;
    await api('DELETE', 'profile', data);
    signedOut();
    location.href = '/';
  });

  /* ─── Start ───────────────────────────────────────────── */
  (async () => {
    const path = location.pathname.replace(/\/$/, '');
    if (path === '/reset-password') {
      resetToken = location.hash.slice(1);
      history.replaceState(null, '', '/reset-password'); // keep the token out of the address bar
      showAuth('reset');
      return;
    }
    try {
      const session = await api('GET', 'session');
      canReset = session.passwordReset;
      if (session.user) { startApp(session.user); return; }
      rememberSignedIn(false);
      showAuth(path === '/signup' ? 'signup' : 'login');
    } catch (err) {
      showAuth(path === '/signup' ? 'signup' : 'login', err.message);
    }
  })();
})();
