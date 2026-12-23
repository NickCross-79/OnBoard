/* ═══════════════════════════════════════════════════════════
   Other ways to see a board: list, calendar and timeline. Plus saved
   views and milestones. They all follow the board's filters.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, $$, esc, plural, api, toast, onSubmit, clearErrors, confirmFirst, segmented, fmtDay, daysUntil, localDay, dueBadge, empty, priorityMark, labelChip, labelsOf, cardPeople, canEdit, filterForm, person } = window.OB;
  const alt = $('#alt-view');
  const DAY = 86400000;
  const shift = (ymd, days) => new Date(Date.parse(ymd) + days * DAY).toISOString().slice(0, 10);
  const between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

  const VIEWS = { list: drawList, calendar: drawCalendar, timeline: drawTimeline };
  window.OB.VIEWS = VIEWS; // insight.js adds its own
  let view = 'board';
  try { view = localStorage.getItem('onboard-view') || 'board'; } catch { /* private mode */ }
  if (!['board', 'list', 'calendar', 'timeline', 'insight'].includes(view)) view = 'board';

  const pick = segmented($('#board-views'), view, v => setView(v));
  function setView(v, remember = true) {
    if (v === 'insight' && view !== 'insight') alt.innerHTML = '';
    view = v;
    pick(v);
    if (remember) try { localStorage.setItem('onboard-view', v); } catch { /* private mode */ }
    draw();
  }
  Object.assign(window.OB, { setView, getView: () => view });

  function draw() {
    const { board } = window.OB;
    if (!board) return;
    const past = window.OB.rewinding?.();
    const other = !past && view !== 'board';
    $('#columns').hidden = other;
    alt.hidden = !other;
    if (!other) return;
    const focused = alt.contains(document.activeElement) && document.activeElement.dataset.card;
    const scroll = $('.scroll-x', alt)?.scrollLeft;
    VIEWS[view]();
    if (scroll !== undefined && $('.scroll-x', alt)) $('.scroll-x', alt).scrollLeft = scroll;
    if (focused) $(`[data-card="${focused}"]`, alt)?.focus({ preventScroll: true });
  }

  alt.addEventListener('click', (e) => {
    const card = e.target.closest('[data-card]');
    if (!card || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    window.OB.openCard(Number(card.dataset.card));
  });

  /* ─── List ────────────────────────────────────────────── */
  let sort = { by: 'due', down: false };
  const RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
  const SORTS = {
    title: k => k.title.toLowerCase(), column: k => window.OB.board.columns.indexOf(k.column),
    who: k => person(k.assigneeId)?.name.toLowerCase(), due: k => k.dueDate, priority: k => RANK[k.priority],
  };

  function drawList() {
    const cards = window.OB.shownCards();
    const key = SORTS[sort.by];
    // Cards without a value always go last.
    cards.sort((a, b) => {
      const [x, y] = [key(a) ?? null, key(b) ?? null];
      if (x === null || y === null) return (x === null) - (y === null);
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1);
    });
    const done = window.OB.doneIds();
    const head = (by, name) => `<th scope="col" aria-sort="${sort.by === by ? (sort.down ? 'descending' : 'ascending') : 'none'}"><button type="button" data-sort="${by}">${name}</button></th>`;
    alt.innerHTML = cards.length ? `<div class="scroll-x"><table class="table">
      <thead><tr>${head('title', 'Card')}${head('column', 'Column')}${head('who', 'People')}${head('due', 'Due')}${head('priority', 'Priority')}<th scope="col">Labels</th></tr></thead>
      <tbody>${cards.map(k => `<tr${done.has(k.id) ? ' class="is-done"' : ''}>
        <td><button type="button" class="link-card" data-card="${k.id}">${esc(k.title)}</button>${k.waitingSince ? ` <span class="badge amber">${window.OB.waitingText(k.waitingSince)}</span>` : ''}${window.OB.openBlockers(k).length ? ' <span class="badge red">Blocked</span>' : ''}</td>
        <td>${esc(k.column.name)}</td><td>${cardPeople(k)}</td>
        <td>${!k.dueDate ? '' : done.has(k.id) ? esc(fmtDay(k.dueDate)) : dueBadge(k.dueDate)}</td>
        <td>${k.priority ? priorityMark(k.priority) : ''}</td><td>${labelsOf(k).map(labelChip).join(' ')}</td></tr>`).join('')}</tbody></table></div>`
      : empty('No cards to show', 'Add a card on the board, or change the filters.');
  }
  alt.addEventListener('click', (e) => {
    const by = e.target.closest('[data-sort]')?.dataset.sort;
    if (!by) return;
    sort = { by, down: sort.by === by && !sort.down };
    drawList();
    $(`[data-sort=${by}]`, alt).focus();
  });

  /* ─── Calendar ────────────────────────────────────────── */
  let month = localDay().slice(0, 7);
  const monthName = m => new Date(`${m}-01`).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const addMonth = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);

  function drawCalendar() {
    const cards = window.OB.shownCards();
    const done = window.OB.doneIds();
    const first = `${month}-01`;
    const start = shift(first, -new Date(first).getUTCDay());
    const weeks = Math.ceil((between(start, `${addMonth(month, 1)}-01`)) / 7);
    const today = localDay();
    const cell = (d) => {
      const due = cards.filter(k => k.dueDate === d);
      const marks = window.OB.board.milestones.filter(m => m.date === d);
      return `<div class="day${d.startsWith(month) ? '' : ' out'}${d === today ? ' today' : ''}${due.length || marks.length ? '' : ' none'}" data-day="${d}">
        <p class="day-name"><span class="day-long">${esc(fmtDay(d, true))}</span><span class="day-num" aria-hidden="true">${Number(d.slice(8))}</span></p>
        ${marks.map(m => `<p class="mark-chip">◆ ${esc(m.name)}</p>`).join('')}
        ${due.map(k => `<a href="#board/${window.OB.boardId}/card/${k.id}" class="chip${done.has(k.id) ? ' is-done' : d < today ? ' late' : ''}" data-card="${k.id}" draggable="${canEdit()}">${esc(k.title)}</a>`).join('')}
        ${canEdit() ? `<button type="button" class="day-add" data-add="${d}" aria-label="Add a card due ${esc(fmtDay(d))}">+</button>` : ''}</div>`;
    };
    const loose = cards.filter(k => !k.dueDate && !done.has(k.id)).length;
    alt.innerHTML = `<div class="cal-head"><h2>${esc(monthName(month))}</h2>
        <div class="head-actions"><button type="button" class="btn btn-ghost" data-month="-1" aria-label="Previous month">←</button>
        <button type="button" class="btn btn-ghost" data-month="0">Today</button>
        <button type="button" class="btn btn-ghost" data-month="1" aria-label="Next month">→</button></div></div>
      <div class="calendar"><div class="cal-days" aria-hidden="true">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<span>${d}</span>`).join('')}</div>
        <div class="cal-grid">${Array.from({ length: weeks * 7 }, (_, i) => cell(shift(start, i))).join('')}</div>
        <p class="cal-empty muted">Nothing due this month.</p></div>
      ${loose ? `<p class="muted small">${plural(loose, 'open card')} ${loose === 1 ? 'has' : 'have'} no due date.</p>` : ''}`;
    $('.calendar', alt).classList.toggle('quiet', !$('.day:not(.out, .none)', alt));
  }

  alt.addEventListener('click', (e) => {
    const step = e.target.closest('[data-month]')?.dataset.month;
    if (step) {
      month = step === '0' ? localDay().slice(0, 7) : addMonth(month, Number(step));
      drawCalendar();
      $(`[data-month="${step}"]`, alt).focus();
    }
    const day = e.target.closest('[data-add]')?.dataset.add;
    if (day) window.OB.newCard({ dueDate: day });
  });

  /* Drag a card to another day. On a phone, change the date on the card. */
  let dragged = null;
  alt.addEventListener('dragstart', (e) => { dragged = Number(e.target.closest?.('[data-card]')?.dataset.card) || null; if (dragged) e.dataTransfer.effectAllowed = 'move'; });
  alt.addEventListener('dragend', () => { dragged = null; $$('.over', alt).forEach(el => el.classList.remove('over')); });
  alt.addEventListener('dragover', (e) => {
    const day = e.target.closest('[data-day]');
    $$('.over', alt).forEach(el => el !== day && el.classList.remove('over'));
    if (day && dragged) { e.preventDefault(); day.classList.add('over'); }
  });
  alt.addEventListener('drop', (e) => {
    const day = e.target.closest('[data-day]')?.dataset.day;
    const card = window.OB.allCards().find(k => k.id === dragged);
    if (!day || !card) return;
    e.preventDefault();
    if (card.dueDate !== day) askReason(card, day);
  });

  const reasonDlg = $('#reason-dialog');
  const reasonForm = $('#reason-form');
  let moving = null;
  function askReason(card, day) {
    moving = { card, day };
    reasonForm.reset();
    clearErrors(reasonForm);
    reasonForm.elements.dateReason.innerHTML = `<option value="">No reason given</option>${Object.entries(window.OB.REASONS).map(([v, name]) => `<option value="${v}">${name}</option>`).join('')}`;
    $('#reason-text').textContent = `“${card.title}” moves from ${fmtDay(card.dueDate)} to ${fmtDay(day)}.`;
    reasonDlg.showModal();
  }
  onSubmit(reasonForm, async (data) => {
    await api('PATCH', `cards?id=${moving.card.id}`, { dueDate: moving.day, ...data });
    reasonDlg.close();
    toast('Date moved.');
    window.OB.refreshBoard();
  });

  /* ─── Timeline ────────────────────────────────────────── */
  const W = 30; // pixels per day
  const H = 42; // per row
  const HEAD = 52;

  function drawTimeline() {
    const all = window.OB.shownCards();
    const done = window.OB.doneIds();
    const today = localDay();
    const cards = all.filter(k => k.dueDate).map(k => ({ ...k, from: k.startDate || k.dueDate, to: k.dueDate }))
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.to < b.to ? -1 : 1));
    const { milestones } = window.OB.board;
    const loose = all.filter(k => !k.dueDate && !done.has(k.id)).length;
    const note = loose ? `<p class="muted small">${plural(loose, 'open card')} ${loose === 1 ? 'has' : 'have'} no due date, so ${loose === 1 ? 'it isn\'t' : 'they aren\'t'} shown.</p>` : '';
    if (!cards.length && !milestones.length) { alt.innerHTML = empty('Nothing to plan yet', 'Give cards a due date, and a start date if they take a while.') + note; return; }

    // From a little before the first date to a little after the last, within reason.
    const dates = [today, ...cards.flatMap(k => [k.from, k.to]), ...milestones.map(m => m.date)].sort();
    let start = shift(dates[0], -3);
    if (between(start, today) > 90) start = shift(today, -90);
    const length = Math.min(400, Math.max(35, Math.ceil(alt.clientWidth / W), between(start, dates.at(-1)) + 10));
    const x = d => Math.max(0, Math.min(length, between(start, d))) * W;
    const visible = cards.filter(k => k.to >= start);
    const row = new Map(visible.map((k, i) => [k.id, i]));

    const months = [];
    const ticks = [];
    for (let i = 0; i < length; i++) {
      const d = shift(start, i);
      if (!i || d.endsWith('-01')) months.push(`<span class="tl-month" style="left:${i * W}px">${esc(monthName(d.slice(0, 7)))}</span>`);
      const wd = new Date(d).getUTCDay();
      if (wd === 1) ticks.push(`<span class="tl-tick" style="left:${i * W}px">${Number(d.slice(8))}</span>`);
      if (wd === 6) ticks.push(`<span class="tl-weekend" style="left:${i * W}px;width:${2 * W}px"></span>`);
    }
    const links = visible.flatMap(k => k.blockedBy.filter(id => row.has(id)).map((id) => {
      const b = visible[row.get(id)];
      const [x1, y1] = [x(b.to) + W, HEAD + row.get(id) * H + H / 2];
      const [x2, y2] = [x(k.from), HEAD + row.get(k.id) * H + H / 2];
      const mid = x2 - x1 > 16 ? x1 + 8 : x2 - 8;
      const bend = y1 + (y2 > y1 ? H / 2 : -H / 2);
      const path = x2 - x1 > 16 ? `M${x1} ${y1}H${mid}V${y2}H${x2}` : `M${x1} ${y1}h6V${bend}H${mid}V${y2}H${x2}`;
      return `<path d="${path}" class="${done.has(id) ? '' : x2 < x1 ? 'late' : ''}"/>`;
    })).join('');
    const height = HEAD + visible.length * H + 12;

    alt.innerHTML = `<div class="scroll-x timeline-wrap" tabindex="0" role="group" aria-label="Timeline"><div class="tl" style="width:${length * W}px;height:${Math.max(height, 160)}px">
      ${months.join('')}${ticks.join('')}
      <span class="tl-today" style="left:${x(today) + W / 2}px"><span>Today</span></span>
      ${milestones.filter(m => m.date >= start).map(m => `<span class="tl-milestone" style="left:${x(m.date) + W / 2}px"><span>◆ ${esc(m.name)}</span></span>`).join('')}
      <svg class="tl-links" width="${length * W}" height="${height}" aria-hidden="true"><defs><marker id="tl-arrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0l6 3-6 3z"/></marker></defs>${links}</svg>
      ${visible.map((k, i) => {
    const width = Math.max(W, x(k.to) - x(k.from) + W);
    const state = done.has(k.id) ? 'is-done' : k.to < today ? 'late' : '';
    const who = person(k.assigneeId);
    return `<button type="button" class="tl-bar ${state}" data-card="${k.id}" style="left:${x(k.from)}px;top:${HEAD + i * H + 6}px;width:${width}px" title="${esc(k.title)}: ${k.from === k.to ? '' : `${esc(fmtDay(k.from))} to `}${esc(fmtDay(k.to))}">
          <span class="tl-label">${esc(k.title)}${who ? `<span class="muted">, ${esc(who.name.split(' ')[0])}</span>` : ''}<span class="sr-only">, ${k.from === k.to ? 'due' : `${esc(fmtDay(k.from))} to`} ${esc(fmtDay(k.to))}${state === 'late' ? ', overdue' : state ? ', done' : ''}</span></span></button>`;
  }).join('')}
    </div></div>${note}`;
    if (!alt.dataset.timeline) $('.timeline-wrap', alt).scrollLeft = x(today) - 160;
    alt.dataset.timeline = 'seen';
  }

  /* ─── Saved views ─────────────────────────────────────── */
  const viewDlg = $('#view-dialog');
  const viewForm = $('#view-form');
  const readFilters = () => Object.fromEntries([...new FormData(filterForm)].filter(([, v]) => v));
  function setFilters(filters = {}) {
    [...filterForm.elements].forEach((el) => { if (el.name) el.value = filters[el.name] ?? ''; });
    [...filterForm.elements].forEach((el) => { if (el.tagName === 'SELECT' && el.selectedIndex < 0) el.value = ''; }); // a label or person that's gone
    if (Object.keys(filters).length && filterForm.hidden) $('#toggle-filters').click();
    window.OB.applyFilters();
  }
  Object.assign(window.OB, { readFilters, setFilters });

  function drawSaved() {
    $('#saved-views').innerHTML = window.OB.board.views.map(v => `<span class="saved-view"><button type="button" data-view-id="${v.id}">${esc(v.name)}</button><button type="button" data-forget="${v.id}" aria-label="Delete the view ${esc(v.name)}">×</button></span>`).join('');
  }
  $('#save-view').addEventListener('click', () => { viewForm.reset(); clearErrors(viewForm); viewDlg.showModal(); });
  onSubmit(viewForm, async ({ name }) => {
    await api('POST', 'views', { boardId: window.OB.boardId, name, filters: { ...readFilters(), view } });
    viewDlg.close();
    toast('View saved.');
    window.OB.refreshBoard();
  });
  $('#saved-views').addEventListener('click', async (e) => {
    const { viewId, forget } = e.target.closest('button')?.dataset || {};
    const saved = window.OB.board.views.find(v => v.id === Number(viewId || forget));
    if (!saved) return;
    if (viewId) {
      const { view: shape, ...filters } = saved.filters;
      setFilters(filters);
      if (shape) setView(shape);
    } else if (await confirmFirst(`Delete the view “${saved.name}”?`, 'The cards in it stay as they are.', 'Delete view')) {
      try { await api('DELETE', `views?id=${saved.id}`); } catch (err) { toast(err.message, true); }
      window.OB.refreshBoard();
    }
  });

  /* ─── Milestones ──────────────────────────────────────── */
  const mileForm = $('#milestone-form');
  let editing = null;
  function editMilestone(m) {
    editing = m;
    clearErrors(mileForm);
    mileForm.elements.name.value = m?.name || '';
    mileForm.elements.date.value = m?.date || '';
    $('#milestone-form-title').textContent = m ? `Edit “${m.name}”` : 'Add a milestone';
    $('button[type=submit]', mileForm).textContent = m ? 'Save milestone' : 'Add milestone';
    $('#cancel-milestone').hidden = !m;
  }
  function drawMilestones() {
    const done = window.OB.doneIds();
    const cards = window.OB.allCards();
    $('#milestone-list').innerHTML = window.OB.board.milestones.map((m) => {
      const mine = cards.filter(k => k.milestoneId === m.id);
      const finished = mine.filter(k => done.has(k.id)).length;
      return `<li data-milestone="${m.id}"><span class="grow"><span class="item-title">${esc(m.name)}</span><br /><span class="item-sub">${esc(fmtDay(m.date))}${mine.length ? `, ${finished} of ${plural(mine.length, 'card')} done` : ', no cards yet'}</span></span>
        ${daysUntil(m.date) < 0 && finished < mine.length ? '<span class="badge red">Late</span>' : ''}
        ${canEdit() ? `<button type="button" class="link-plain" data-edit aria-label="Edit ${esc(m.name)}">Edit</button><button type="button" class="link-danger" data-delete aria-label="Delete ${esc(m.name)}">Delete</button>` : ''}</li>`;
    }).join('') || '<li class="muted">No milestones yet. Use them for dates that matter, like a launch, then add cards to them.</li>';
    mileForm.hidden = !canEdit();
  }
  $('#open-milestones').addEventListener('click', () => { editMilestone(null); drawMilestones(); $('#milestones-dialog').showModal(); });
  $('#cancel-milestone').addEventListener('click', () => editMilestone(null));
  onSubmit(mileForm, async (data) => {
    if (editing) await api('PATCH', `milestones?id=${editing.id}`, data);
    else await api('POST', 'milestones', { ...data, boardId: window.OB.boardId });
    editMilestone(null);
    await window.OB.refreshBoard();
  });
  $('#milestone-list').addEventListener('click', async (e) => {
    const m = window.OB.board.milestones.find(x => x.id === Number(e.target.closest('[data-milestone]')?.dataset.milestone));
    if (e.target.closest('[data-edit]')) { editMilestone(m); mileForm.elements.name.focus(); }
    if (e.target.closest('[data-delete]') && await confirmFirst(`Delete “${m.name}”?`, 'Its cards stay on the board.', 'Delete milestone')) {
      try { await api('DELETE', `milestones?id=${m.id}`); editMilestone(null); await window.OB.refreshBoard(); } catch (err) { toast(err.message, true); }
    }
  });

  window.OB.watch({
    render() { drawSaved(); if ($('#milestones-dialog').open) drawMilestones(); },
    filter(on) { $('#save-view').hidden = !on; draw(); },
    leave() { alt.innerHTML = ''; delete alt.dataset.timeline; },
  });
})();
