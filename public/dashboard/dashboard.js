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
  /** `action` is an optional button: { label, run }. */
  function toast(msg, isError = false, action = null) {
    const el = $('#toast');
    const btn = $('button', el);
    $('span', el).textContent = msg;
    btn.hidden = !action;
    btn.textContent = action?.label || '';
    btn.onclick = () => { el.hidden = true; action.run(); };
    el.classList.toggle('error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError || action ? 7000 : 3000);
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
    return pick;
  }

  /* ─── People and dates ────────────────────────────────── */
  const COLORS = ['#0369a1', '#7c3aed', '#b45309', '#047857', '#b91c1c', '#be185d', '#0f766e', '#4338ca'];
  const initials = name => name.split(' ').filter(Boolean).slice(0, 2).map(p => [...p][0].toUpperCase()).join('');
  const avatar = p => `<span class="avatar" style="background:${COLORS[p.id % COLORS.length]}" title="${esc(p.name)}" role="img" aria-label="${esc(p.name)}">${esc(initials(p.name))}</span>`;
  const FORMER = { id: 0, name: 'Former member' }; // comments outlive accounts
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
    if (go.dataset.go) history.replaceState(null, '', `/${mode}${/^#(board|tasks|inbox|team|activity|settings)/.test(location.hash) ? location.hash : ''}`);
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
    setUnread(0);
    $('#comment-form').reset();
    $('#search-input').value = '';
    rememberSignedIn(false);
    // Don't leave one person's data on the page for the next.
    ['#board-list', '#task-list', '#inbox-list', '#team-list', '#all-activity', '#columns', '#board-timeline',
      '#checklist', '#comment-list', '#card-history', '#archive-list', '#label-list', '#search-results'].forEach((s) => { $(s).innerHTML = ''; });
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
    boards: loadBoards, board: null, tasks: loadTasks, inbox: loadInbox, team: loadTeam, activity: loadActivity, settings: loadSettings,
  };
  let currentRoute = '';

  function route() {
    if (!me) return;
    const hash = location.hash.slice(1) || 'boards';
    if (hash === currentRoute) return;
    const [name, arg, , cardId] = hash.split('/'); // board/5/card/12
    if (name === 'board' && boardId === arg && !$('[data-view=board].view').hidden) { // already here
      currentRoute = hash;
      if (cardId) openCardFromLink(cardId); else cardDlg.close();
      return;
    }
    currentRoute = hash;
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
    document.title = `${view === 'board' ? 'Board' : $(`.tabs [data-view=${view}]`).firstChild.textContent} | OnBoard`;
    window.scrollTo(0, 0);
    if (view === 'board') openBoard(arg, cardId);
    else { loaders[view](); checkInbox(); }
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
  let linkedCard = null;   // a card to open once the board has loaded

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

  function openBoard(id, cardId) {
    if (id !== filteredBoard) resetFilters();
    filteredBoard = id;
    linkedCard = cardId || null;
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
      setUnread(data.unread);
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

  /* The logo's bars, filled up to the priority. */
  const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };
  const priorityMark = (p) => {
    const level = { low: 1, medium: 2, high: 3, urgent: 3 }[p];
    const bars = [[0, 8], [6, 4], [12, 0]].map(([x, y], i) => `<rect x="${x}" y="${y}" width="4" height="${12 - y}"${i < level ? '' : ' opacity=".25"'}/>`).join('');
    return `<span class="priority${p === 'urgent' ? ' urgent' : ''}"><svg viewBox="0 0 16 12" fill="currentColor" aria-hidden="true">${bars}</svg>${PRIORITY[p]}<span class="sr-only"> priority</span></span>`;
  };
  const labelChip = l => `<span class="label ${l.color}">${esc(l.name)}</span>`;
  const labelsOf = k => board.labels.filter(l => k.labelIds.includes(l.id));
  const ICONS = {
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    comment: '<path d="M4 5h16v11H10l-4 4v-4H4z"/>',
  };
  const stat = (icon, value, label) => `<span class="stat"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon]}</svg><span aria-hidden="true">${value}</span><span class="sr-only">${label}</span></span>`;

  function cardHtml(k) {
    const labels = labelsOf(k);
    const who = person(k.assigneeId);
    const facts = [
      k.dueDate ? dueBadge(k.dueDate) : '',
      k.priority ? priorityMark(k.priority) : '',
      k.checkTotal ? stat('check', `${k.checkDone}/${k.checkTotal}`, `${k.checkDone} of ${k.checkTotal} checklist items done`) : '',
      k.commentCount ? stat('comment', k.commentCount, plural(k.commentCount, 'comment')) : '',
    ].join('');
    return `
    <li data-id="${k.id}">
      <button type="button" class="kcard">
        ${labels.length ? `<span class="kcard-labels">${labels.map(labelChip).join('')}</span>` : ''}
        <span class="kcard-title">${esc(k.title)}</span>
        ${k.description ? `<span class="kcard-text">${esc(k.description)}</span>` : ''}
        ${facts || who ? `<span class="kcard-foot">${facts}${who ? avatar(who) : ''}</span>` : ''}
      </button>
    </li>`;
  }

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
    if ($('#labels-dialog').open) renderLabelList();
    $('#open-archive').hidden = !board.archivedCount;
    $('#open-archive').textContent = `Archive (${board.archivedCount})`;
    renderFilterChoices();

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
    applyFilters();
    syncCardDialog();
    if (linkedCard) { openCardFromLink(linkedCard); linkedCard = null; }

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
    applyFilters();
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

  /* ─── Filters ─────────────────────────────────────────── */
  const filterForm = $('#board-filters');
  let filteredBoard = null;

  function resetFilters() {
    filterForm.reset();
    ['assignee', 'label'].forEach((name) => { filterForm.elements[name].innerHTML = ''; }); // these belong to one board
  }

  function renderFilterChoices() {
    const { assignee, label } = filterForm.elements;
    const fill = (el, options) => {
      const html = options.map(([v, name]) => `<option value="${v}">${esc(name)}</option>`).join('');
      if (el.dataset.html === html && el.options.length) return; // don't close a list that's open
      const value = el.value;
      el.innerHTML = html;
      el.dataset.html = html;
      el.value = value;
      if (el.selectedIndex < 0) el.value = '';
    };
    const others = board.members.filter(m => m.id !== me.id);
    fill(assignee, [['', 'Anyone'], [me.id, 'Me'], ...others.map(m => [m.id, m.name]), ['none', 'No one']]);
    fill(label, [['', 'Any label'], ...board.labels.map(l => [l.id, l.name]), ['none', 'No labels']]);
  }

  function matcher() {
    const { text, assignee, label, priority, due } = Object.fromEntries(new FormData(filterForm));
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const active = words.length + [assignee, label, priority, due].filter(Boolean).length;
    if (!active) return null;
    const is = (choice, value) => !choice || (choice === 'none' ? !value : String(value) === choice);
    return (k) => {
      const all = `${k.title} ${k.description || ''}`.toLowerCase();
      const days = k.dueDate && daysUntil(k.dueDate);
      return words.every(w => all.includes(w)) && is(assignee, k.assigneeId) && is(priority, k.priority)
        && (!label || (label === 'none' ? !k.labelIds.length : k.labelIds.includes(Number(label))))
        && (!due || { overdue: k.dueDate && days < 0, week: k.dueDate && days >= 0 && days <= 7, none: !k.dueDate }[due]);
    };
  }

  /** Hide cards that don't match. They stay in the list, so dragging still lands in the right place. */
  function applyFilters() {
    const matches = matcher();
    let shown = 0;
    $$('.column', $('#columns')).forEach((el, i) => {
      const { cards } = board.columns[i];
      const on = new Set(cards.filter(k => !matches || matches(k)).map(k => String(k.id)));
      $$('[data-id]', el).forEach((li) => { li.hidden = !on.has(li.dataset.id); });
      $('.count', el).textContent = matches ? `${on.size} of ${cards.length}` : cards.length;
      shown += on.size;
    });
    $('#clear-filters').hidden = !matches;
    $('#filter-result').textContent = matches ? `${plural(shown, 'card')} found` : '';
    $('#toggle-filters').classList.toggle('on', Boolean(matches));
    $('#toggle-filters').textContent = matches ? 'Filter: on' : 'Filter';
  }
  filterForm.addEventListener('input', () => { if (board) applyFilters(); });
  filterForm.addEventListener('reset', () => setTimeout(() => { if (board) applyFilters(); }));
  filterForm.addEventListener('submit', e => e.preventDefault());
  $('#toggle-filters').addEventListener('click', (e) => {
    filterForm.hidden = !filterForm.hidden;
    e.currentTarget.setAttribute('aria-expanded', !filterForm.hidden);
    if (!filterForm.hidden) filterForm.elements.text.focus();
  });

  /* ─── Card dialog ─────────────────────────────────────── */
  const cardDlg = $('#card-dialog');
  const cardForm = $('#card-form');
  const cardState = { card: null, columnId: null, labelIds: new Set(), labelsTouched: false };
  const findCard = id => board?.columns.flatMap(c => c.cards.map(k => [c, k])).find(([, k]) => k.id === Number(id));

  function openCardFromLink(id) {
    const found = findCard(id);
    if (found) openCardDialog(...found);
    else { toast('That card has been archived or deleted.', true); clearCardLink(); }
  }

  /** The address follows the open card, so it can be copied and shared. */
  function clearCardLink() {
    if (!location.hash.startsWith(`#board/${boardId}/card/`)) return;
    history.replaceState(null, '', `#board/${boardId}`);
    currentRoute = `board/${boardId}`;
  }

  function openCardDialog(column, card = null) {
    if (cardDlg.open && cardState.card && cardState.card.id === card?.id) return;
    Object.assign(cardState, { card, columnId: column.id, labelIds: new Set(card?.labelIds), labelsTouched: false });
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
    f.priority.value = card?.priority || '';
    renderCardLabels();
    const readOnly = !canEdit();
    [f.title, f.description, f.dueDate, f.assigneeId, f.columnId, f.priority].forEach((el) => { el.disabled = readOnly; });
    $('button[type=submit]', cardForm).hidden = readOnly;
    $('button[type=submit]', cardForm).textContent = card ? 'Save card' : 'Add card';
    $('#archive-card').hidden = readOnly || !card;
    $('#card-dialog-title').textContent = readOnly ? 'Card' : card ? 'Edit card' : 'New card';
    $('#card-side').hidden = !card;
    cardDlg.classList.toggle('dialog-wide', Boolean(card));
    if (card) {
      history.replaceState(null, '', `#board/${boardId}/card/${card.id}`);
      currentRoute = `board/${boardId}/card/${card.id}`;
      openCardDetails();
      if (Number($('#inbox-count').dataset.count)) markRead({ cardId: card.id });
    }
    if (!cardDlg.open) cardDlg.showModal();
    if (!card) f.title.focus();
  }
  cardDlg.addEventListener('close', () => { if (!cardDlg.open) clearCardLink(); });

  /** Someone else changed the board while a card was open. */
  function syncCardDialog() {
    if (!cardDlg.open || !cardState.card) return;
    const found = findCard(cardState.card.id);
    if (!found) {
      cardDlg.close();
      toast('That card was archived or deleted.', true);
      return;
    }
    const [column, now] = found;
    const old = cardState.card;
    // Show their changes in any field that hasn't been edited here.
    ['title', 'description', 'dueDate', 'assigneeId', 'priority'].forEach((key) => {
      const field = cardForm.elements[key];
      if (field.value === String(old[key] ?? '') && field !== document.activeElement) field.value = now[key] ?? '';
    });
    if (Number(cardForm.elements.columnId.value) === cardState.columnId) cardForm.elements.columnId.value = column.id;
    if (!cardState.labelsTouched) cardState.labelIds = new Set(now.labelIds);
    const stale = now.updatedAt !== old.updatedAt || now.commentCount !== old.commentCount || now.checkDone !== old.checkDone || now.checkTotal !== old.checkTotal;
    cardState.columnId = column.id;
    cardState.card = now;
    renderCardLabels();
    if (stale) loadCardDetails();
  }

  function renderCardLabels() {
    const { labelIds } = cardState;
    const focused = document.activeElement?.dataset?.label;
    const editable = canEdit();
    const choices = editable ? board.labels : board.labels.filter(l => labelIds.has(l.id));
    $('#card-labels').innerHTML = choices.map(l => (editable
      ? `<button type="button" class="label ${l.color}" data-label="${l.id}" aria-pressed="${labelIds.has(l.id)}">${esc(l.name)}</button>`
      : labelChip(l))).join('')
      + (editable ? `<button type="button" class="link-plain" data-edit-labels>${board.labels.length ? 'Edit labels' : 'Create a label'}</button>`
        : choices.length ? '' : '<span class="muted small">None</span>');
    if (focused) $(`#card-labels [data-label="${focused}"]`)?.focus();
  }
  $('#card-labels').addEventListener('click', (e) => {
    if (e.target.closest('[data-edit-labels]')) { openLabels(); return; }
    const id = Number(e.target.closest('[data-label]')?.dataset.label);
    if (!id) return;
    if (!cardState.labelIds.delete(id)) cardState.labelIds.add(id);
    cardState.labelsTouched = true;
    renderCardLabels();
  });

  onSubmit(cardForm, async (data) => {
    const { card, columnId, labelIds, labelsTouched } = cardState;
    if (card) {
      // Send only what was changed here, so nobody else's edit is undone.
      const changes = {};
      ['title', 'description', 'dueDate', 'assigneeId', 'priority'].forEach((key) => {
        if (data[key] !== String(card[key] ?? '')) changes[key] = data[key];
      });
      if (labelsTouched) changes.labelIds = [...labelIds];
      if (Object.keys(changes).length) await api('PATCH', `cards?id=${card.id}`, changes);
      if (Number(data.columnId) !== columnId) {
        await api('POST', 'move', { cardId: card.id, columnId: data.columnId, position: 100000 });
      }
    } else {
      await api('POST', 'cards', { ...data, labelIds: [...labelIds] });
    }
    cardDlg.close();
    toast(card ? 'Card saved.' : 'Card added.');
    refreshBoard();
  });

  /** Archive a card or column, with a way back. */
  async function archive(what, dialog, message) {
    try {
      await api('POST', 'archive', { ...what, archived: true });
      cardState.card = null;
      dialog.close();
      toast(message, false, {
        label: 'Undo',
        run: async () => {
          try { await api('POST', 'archive', { ...what, archived: false }); refreshBoard(); } catch (err) { toast(err.message, true); }
        },
      });
      refreshBoard();
    } catch (err) { showErrors($('form:not([method=dialog])', dialog), err); }
  }
  $('#archive-card').addEventListener('click', () => archive({ cardId: cardState.card.id }, cardDlg, 'Card archived.'));

  /* ─── Checklist, comments and history on a card ───────── */
  let details = null;
  let detailsRequest = 0;
  let editingComment = null;
  let cardTab = 'comments';
  const pickCardTab = segmented($('#card-tabs'), cardTab, (v) => { cardTab = v; showCardTab(); });
  const checkForm = $('#check-form');
  const commentForm = $('#comment-form');

  function showCardTab() {
    $('#card-comments').hidden = cardTab !== 'comments';
    $('#card-history').hidden = cardTab !== 'history';
  }

  function openCardDetails() {
    details = null;
    cardTab = 'comments';
    pickCardTab(cardTab);
    showCardTab();
    [checkForm, commentForm].forEach((f) => { f.reset(); clearErrors(f); f.hidden = !canEdit(); });
    stopEditingComment();
    $('#checklist').innerHTML = '';
    $('#check-count').textContent = '';
    $('#card-history').innerHTML = '';
    $('#comment-list').innerHTML = '<li class="muted">Loading…</li>';
    return loadCardDetails();
  }

  async function loadCardDetails() {
    const { id } = cardState.card;
    const request = ++detailsRequest;
    try {
      const data = await api('GET', `card?id=${id}`);
      if (request !== detailsRequest || cardState.card?.id !== id) return;
      details = data;
      renderDetails();
    } catch (err) {
      if (request === detailsRequest && !details) $('#comment-list').innerHTML = `<li class="error">${esc(err.message)}</li>`;
    }
  }

  function commentBody(c) {
    // Escape first, then mark the names, which the server has already matched.
    let html = esc(c.body);
    [...new Set(c.mentions)].forEach((name) => {
      const safe = esc(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      html = html.replace(new RegExp(`(^|[^\\p{L}\\p{N}>])(@${safe})(?![\\p{L}\\p{N}])`, 'giu'), '$1<strong class="mention">$2</strong>');
    });
    return html;
  }

  function renderDetails() {
    const { checklist, comments, activity } = details;
    const editable = canEdit();
    const list = $('#checklist');
    const focused = list.contains(document.activeElement) && document.activeElement.closest('li')?.dataset.item;
    $('#check-count').textContent = checklist.length ? `${checklist.filter(i => i.done).length} of ${checklist.length} done` : '';
    list.innerHTML = checklist.map(i => `
      <li data-item="${i.id}"><label class="check"><input type="checkbox"${i.done ? ' checked' : ''}${editable ? '' : ' disabled'} /><span>${esc(i.text)}</span></label>
        ${editable ? `<button type="button" class="icon-btn" aria-label="Remove ${esc(i.text)}">×</button>` : ''}</li>`).join('')
      || (editable ? '' : '<li class="muted small">Nothing here yet.</li>');
    if (focused) $(`[data-item="${focused}"] input`, list)?.focus();

    $('#comment-list').innerHTML = comments.map((c) => {
      const mine = c.userId === me.id;
      const who = c.userId ? { id: c.userId, name: c.userName } : FORMER;
      const buttons = editable ? `${mine ? '<button type="button" class="link-plain" data-edit>Edit</button>' : ''}
        ${mine || board.board.role === 'owner' ? '<button type="button" class="link-plain" data-delete>Delete</button>' : ''}` : '';
      return `<li data-comment="${c.id}">${avatar(who)}
        <div><p class="comment-head"><strong>${esc(who.name)}</strong> <span class="muted small">${esc(ago(c.at))}${c.edited ? ', edited' : ''}</span></p>
        <p class="comment-body">${commentBody(c)}</p>${buttons.trim() ? `<p class="comment-tools">${buttons}</p>` : ''}</div></li>`;
    }).join('') || `<li class="muted small">${editable ? 'No comments yet. Start the conversation below.' : 'No comments yet.'}</li>`;
    $('#card-history').innerHTML = activity.map(timelineRow).join('') || '<li class="muted">Changes to this card will show up here.</li>';
  }

  /** After changing something on the card, refresh both it and the board behind it. */
  async function detailsChanged() { await loadCardDetails(); refreshBoard(); }

  onSubmit(checkForm, async (data) => {
    if (!data.text.trim()) return;
    await api('POST', 'checklist', { cardId: cardState.card.id, text: data.text });
    checkForm.reset();
    await detailsChanged();
    checkForm.elements.text.focus();
  });

  async function changeChecklist(method, id, body) {
    clearErrors(checkForm);
    try { await api(method, `checklist?id=${id}`, body); } catch (err) { showErrors(checkForm, err); }
    await detailsChanged();
  }
  $('#checklist').addEventListener('change', e => changeChecklist('PATCH', e.target.closest('li').dataset.item, { done: e.target.checked }));
  $('#checklist').addEventListener('click', async (e) => {
    if (!e.target.closest('.icon-btn')) return;
    await changeChecklist('DELETE', e.target.closest('li').dataset.item);
    checkForm.elements.text.focus();
  });

  function stopEditingComment() {
    editingComment = null;
    commentForm.reset();
    hideMentions();
    $('button[type=submit]', commentForm).textContent = 'Comment';
    $('#cancel-edit').hidden = true;
  }
  $('#cancel-edit').addEventListener('click', stopEditingComment);

  onSubmit(commentForm, async ({ body }) => {
    if (editingComment) await api('PATCH', `comments?id=${editingComment}`, { body });
    else await api('POST', 'comments', { cardId: cardState.card.id, body });
    stopEditingComment();
    await detailsChanged();
    if (cardDlg.open) $('#comment-list').lastElementChild?.scrollIntoView({ block: 'nearest' });
  });

  $('#comment-list').addEventListener('click', async (e) => {
    const id = Number(e.target.closest('[data-comment]')?.dataset.comment);
    if (e.target.closest('[data-edit]')) {
      editingComment = id;
      commentForm.elements.body.value = details.comments.find(c => c.id === id).body;
      $('button[type=submit]', commentForm).textContent = 'Save comment';
      $('#cancel-edit').hidden = false;
      commentForm.elements.body.focus();
    } else if (e.target.closest('[data-delete]')) {
      if (!await confirmFirst('Delete this comment?', 'This can\'t be undone.', 'Delete comment')) return;
      try {
        await api('DELETE', `comments?id=${id}`);
        if (editingComment === id) stopEditingComment();
      } catch (err) { showErrors(commentForm, err); }
      await detailsChanged();
    }
  });

  /* Suggest names after an @ */
  const mentionList = $('#mention-list');
  const commentBox = commentForm.elements.body;
  let mention = null; // { start, people, at }

  function hideMentions() {
    mention = null;
    mentionList.hidden = true;
    commentBox.removeAttribute('aria-activedescendant');
  }

  function suggestMentions() {
    const before = commentBox.value.slice(0, commentBox.selectionStart);
    const typed = /(?:^|[^\p{L}\p{N}])@([^@\n]{0,40})$/u.exec(before);
    const q = typed?.[1].toLowerCase();
    const people = typed ? board.members.filter(m => m.id !== me.id
      && (m.name.toLowerCase().startsWith(q) || (q && m.name.toLowerCase().split(' ').some(w => w.startsWith(q))))).slice(0, 6) : [];
    if (!people.length) { hideMentions(); return; }
    mention = { start: before.length - typed[1].length, people, at: 0 };
    renderMentions();
  }

  function renderMentions() {
    mentionList.innerHTML = mention.people.map((m, i) => `<li role="option" id="mention-${i}" data-i="${i}" aria-selected="${i === mention.at}">${avatar(m)}${esc(m.name)}</li>`).join('');
    mentionList.hidden = false;
    commentBox.setAttribute('aria-activedescendant', `mention-${mention.at}`);
  }

  function pickMention(i) {
    commentBox.setRangeText(`${mention.people[i].name} `, mention.start, commentBox.selectionStart, 'end');
    hideMentions();
    commentBox.focus();
  }

  commentBox.addEventListener('input', suggestMentions);
  commentBox.addEventListener('blur', () => setTimeout(hideMentions, 150));
  mentionList.addEventListener('mousedown', (e) => {
    e.preventDefault(); // keep the cursor in the comment
    const li = e.target.closest('[data-i]');
    if (li) pickMention(Number(li.dataset.i));
  });
  commentBox.addEventListener('keydown', (e) => {
    if (mention) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) { mention.at = (mention.at + step + mention.people.length) % mention.people.length; renderMentions(); }
      else if (e.key === 'Enter' || e.key === 'Tab') pickMention(mention.at);
      else if (e.key === 'Escape') hideMentions();
      else return;
      e.preventDefault();
      e.stopPropagation();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      commentForm.requestSubmit();
    }
  });

  /* ─── Labels dialog ───────────────────────────────────── */
  const labelForm = $('#label-form');
  const LABEL_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];
  let editingLabel = null;
  $('#label-colors').innerHTML = LABEL_COLORS.map(c => `<label class="swatch ${c}"><input type="radio" name="color" value="${c}" /><span class="sr-only">${c}</span></label>`).join('');

  function openLabels() {
    editLabel(null);
    renderLabelList();
    $('#labels-dialog').showModal();
    labelForm.elements.name.focus();
  }

  function renderLabelList() {
    $('#label-list').innerHTML = board.labels.map(l => `<li data-label="${l.id}">${labelChip(l)}
      <button type="button" class="link-plain" data-edit aria-label="Edit ${esc(l.name)}">Edit</button>
      <button type="button" class="link-danger" data-delete aria-label="Delete ${esc(l.name)}">Delete</button></li>`).join('')
      || '<li class="muted">No labels yet. Labels like “Bug” or “Design” help you sort and filter cards.</li>';
  }

  function editLabel(label) {
    editingLabel = label;
    clearErrors(labelForm);
    labelForm.elements.name.value = label?.name || '';
    labelForm.elements.color.value = label?.color || LABEL_COLORS[1 + (board.labels.length % (LABEL_COLORS.length - 1))];
    $('#label-form-title').textContent = label ? `Edit “${label.name}”` : 'Add a label';
    $('button[type=submit]', labelForm).textContent = label ? 'Save label' : 'Add label';
    $('#cancel-label').hidden = !label;
  }
  $('#cancel-label').addEventListener('click', () => editLabel(null));

  onSubmit(labelForm, async (data) => {
    if (editingLabel) await api('PATCH', `labels?id=${editingLabel.id}`, data);
    else {
      const { label } = await api('POST', 'labels', { ...data, boardId });
      // Made from a card, so it's almost certainly meant for that card.
      cardState.labelIds.add(label.id);
      cardState.labelsTouched = true;
    }
    await refreshBoard();
    editLabel(null);
    renderCardLabels();
    labelForm.elements.name.focus();
  });

  $('#label-list').addEventListener('click', async (e) => {
    const label = board.labels.find(l => l.id === Number(e.target.closest('[data-label]')?.dataset.label));
    if (!label) return;
    if (e.target.closest('[data-edit]')) { editLabel(label); labelForm.elements.name.focus(); return; }
    if (!e.target.closest('[data-delete]')) return;
    if (!await confirmFirst(`Delete “${label.name}”?`, 'It\'ll be taken off every card on this board.', 'Delete label')) return;
    try {
      await api('DELETE', `labels?id=${label.id}`);
      cardState.labelIds.delete(label.id);
      editLabel(null);
      await refreshBoard();
    } catch (err) { showErrors(labelForm, err); }
  });

  /* ─── Archive dialog ──────────────────────────────────── */
  const archiveDlg = $('#archive-dialog');
  $('#open-archive').addEventListener('click', () => {
    $('#archive-list').innerHTML = '<p class="muted">Loading…</p>';
    archiveDlg.showModal();
    loadArchive();
  });

  async function loadArchive() {
    const box = $('#archive-list');
    try {
      const { columns, cards } = await api('GET', `archive?board=${boardId}`);
      const row = (kind, x, sub) => `<li data-kind="${kind}" data-id="${x.id}" data-name="${esc(x.name || x.title)}">
        <span><span class="item-title">${esc(x.name || x.title)}</span><br /><span class="item-sub">${esc(sub)}, archived ${esc(ago(x.at))}</span></span>
        ${canEdit() ? `<button type="button" class="btn btn-ghost" data-restore>Restore</button>
        <button type="button" class="link-danger" data-delete>Delete</button>` : ''}</li>`;
      box.innerHTML = [
        columns.length ? `<h3>Columns</h3><ul class="archive">${columns.map(c => row('column', c, plural(c.cardCount, 'card'))).join('')}</ul>` : '',
        cards.length ? `<h3>Cards</h3><ul class="archive">${cards.map(k => row('card', k, k.columnName)).join('')}</ul>` : '',
      ].join('') || '<p class="muted">Nothing is archived.</p>';
    } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  $('#archive-list').addEventListener('click', async (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const { kind, id, name } = li.dataset;
    try {
      if (e.target.closest('[data-restore]')) {
        await api('POST', 'archive', { [`${kind}Id`]: Number(id), archived: false });
      } else if (e.target.closest('[data-delete]')) {
        const text = kind === 'column' ? 'The column and all its cards will be gone for good.' : 'The card, its checklist and its comments will be gone for good.';
        if (!await confirmFirst(`Delete “${name}”?`, text, `Delete ${kind}`)) return;
        await api('DELETE', `${kind}s?id=${id}`);
      } else return;
      loadArchive();
      refreshBoard();
    } catch (err) { $('#archive-list').insertAdjacentHTML('afterbegin', `<p class="error" role="alert">${esc(err.message)}</p>`); }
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
    $('#archive-column').hidden = !column;
    columnDlg.showModal();
  }

  onSubmit(columnForm, async (data) => {
    if (editingColumn) await api('PATCH', `columns?id=${editingColumn.id}`, data);
    else await api('POST', 'columns', { ...data, boardId });
    columnDlg.close();
    toast(editingColumn ? 'Column saved.' : 'Column added.');
    refreshBoard();
  });

  $('#archive-column').addEventListener('click', () => archive({ columnId: editingColumn.id }, columnDlg, 'Column archived, with its cards.'));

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
     MY TASKS, INBOX, TEAM, ACTIVITY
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
        <a class="item" href="#board/${t.boardId}/card/${t.id}">
          <span><span class="item-title">${esc(t.title)}</span><br /><span class="item-sub">${esc(t.boardName)}</span></span>
          <span class="item-meta">${t.dueDate && !t.done && late(t) ? dueBadge(t.dueDate) : ''}${t.priority && !t.done ? priorityMark(t.priority) : ''}<span class="badge">${esc(t.columnName)}</span></span>
        </a>`;
    }).join('') || empty(...none);
  }

  /* Inbox */
  let inbox = [];
  let inboxFilter = 'unread';
  let inboxTimer;
  segmented($('#inbox-filter'), inboxFilter, (v) => { inboxFilter = v; renderInbox(); });

  function setUnread(n) {
    const el = $('#inbox-count');
    el.hidden = !n;
    el.innerHTML = n ? `${n > 99 ? '99+' : n}<span class="sr-only"> unread</span>` : '';
    el.dataset.count = n;
    $('#read-all').hidden = !n;
  }

  function loadInbox() {
    return load($('#inbox-list'), 'inbox', (data) => { inbox = data.items; setUnread(data.unread); renderInbox(); });
  }

  /** Boards bring the unread count with them; other screens ask once a minute. */
  async function checkInbox() {
    clearTimeout(inboxTimer);
    if (!me || boardId || document.hidden) return;
    if (currentRoute === 'inbox') await loadInbox();
    else {
      try {
        const { unread } = await api('GET', 'inbox?count');
        if (me) setUnread(unread);
      } catch { /* try again in a minute */ }
    }
    clearTimeout(inboxTimer);
    inboxTimer = setTimeout(checkInbox, 60000);
  }
  document.addEventListener('visibilitychange', checkInbox);

  function inboxText(n) {
    const card = `<strong>${esc(n.cardTitle)}</strong>`;
    if (n.kind === 'mention') return `mentioned you on ${card}`;
    if (n.kind === 'comment') return `commented on ${card}`;
    if (n.kind === 'assigned') return `assigned ${card} to you`;
    if (n.kind === 'due') return n.meta.to ? `moved the due date of ${card} to ${esc(fmtDay(n.meta.to))}` : `removed the due date from ${card}`;
    return `added you to <strong>${esc(n.boardName)}</strong>`;
  }

  function renderInbox() {
    const shown = inbox.filter(n => inboxFilter === 'all' || n.unread);
    $('#inbox-list').innerHTML = shown.map(n => `
      <a class="item inbox-item${n.unread ? ' unread' : ''}" data-id="${n.id}" href="#board/${n.boardId}${n.cardId ? `/card/${n.cardId}` : ''}">
        ${avatar({ id: n.userId, name: n.userName })}
        <span><strong>${esc(n.userName)}</strong> ${inboxText(n)}${n.excerpt ? `<br /><span class="item-sub inbox-excerpt">${esc(n.excerpt)}</span>` : ''}</span>
        <span class="item-meta">${n.kind === 'board' ? '' : `<span>${esc(n.boardName)}</span>`}<span>${esc(ago(n.at))}</span>${n.unread ? '<span class="sr-only">Unread</span>' : ''}</span>
      </a>`).join('') || (inboxFilter === 'unread'
      ? empty('You\'re all caught up', 'New mentions, comments and assignments will show up here.')
      : empty('Nothing here yet', 'Mentions, comments and assignments will show up here.'));
  }

  async function markRead(what) {
    try { setUnread((await api('POST', 'inbox', what)).unread); } catch { /* it stays unread */ }
  }
  $('#inbox-list').addEventListener('click', (e) => {
    const item = inbox.find(n => n.id === Number(e.target.closest('[data-id]')?.dataset.id));
    if (item?.unread) { item.unread = false; markRead({ id: item.id }); }
  });
  $('#read-all').addEventListener('click', async () => {
    await markRead({ all: true });
    loadInbox();
  });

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
     SEARCH
     ═══════════════════════════════════════════════════════ */
  const searchDlg = $('#search-dialog');
  const searchInput = $('#search-input');
  let searchTimer;
  let searchRequest = 0;

  function openSearch() {
    if ($('dialog[open]')) return;
    searchDlg.showModal();
    searchInput.select();
  }
  $('#open-search').addEventListener('click', openSearch);
  document.addEventListener('keydown', (e) => {
    if (!me || e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select')) return;
    e.preventDefault();
    openSearch();
  });
  searchDlg.addEventListener('click', (e) => { if (e.target === searchDlg || e.target.closest('a')) searchDlg.close(); });

  async function runSearch() {
    const q = searchInput.value.trim();
    const request = ++searchRequest;
    const box = $('#search-results');
    if (!q) { box.innerHTML = ''; return; }
    try {
      const { cards, boards: found } = await api('GET', `search?q=${encodeURIComponent(q)}`);
      if (request !== searchRequest) return;
      box.innerHTML = [
        ...found.map(b => `<a href="#board/${b.id}"><span class="item-title">${esc(b.name)}</span><span class="item-sub">Board</span></a>`),
        ...cards.map(k => `<a href="#board/${k.boardId}/card/${k.id}"><span class="item-title">${esc(k.title)}</span><span class="item-sub">${esc(k.boardName)}, ${esc(k.columnName)}</span></a>`),
      ].join('') || `<p class="muted">Nothing matches “${esc(q)}”.</p>`;
    } catch (err) {
      if (request === searchRequest) box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
    }
  }
  searchInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 200); });
  searchDlg.addEventListener('keydown', (e) => {
    const links = $$('a', searchDlg);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && links.length) {
      e.preventDefault();
      const to = links.indexOf(document.activeElement) + step;
      (to < 0 ? searchInput : links[Math.min(to, links.length - 1)]).focus();
    } else if (e.key === 'Enter' && e.target === searchInput) links[0]?.click();
  });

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
