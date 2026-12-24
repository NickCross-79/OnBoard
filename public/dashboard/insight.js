/* ═══════════════════════════════════════════════════════════
   Looking back and ahead: the Insight view, Rewind, and following
   someone's screen.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, $$, esc, plural, api, toast, avatar, person, fmtDay, fmtMinutes, empty, cardHtml } = window.OB;
  const alt = $('#alt-view');

  /* ─── Insight ─────────────────────────────────────────── */
  let insight = null; // { version, data }
  let asking = '';

  window.OB.VIEWS.insight = async () => {
    const { board, boardId } = window.OB;
    if (insight?.boardId === boardId && insight.version === board.version) { if (!$('.insight', alt)) renderInsight(insight.data); return; }
    if (!$('.insight', alt)) alt.innerHTML = '<p class="muted">Loading…</p>';
    const { version } = board;
    if (asking === version) return;
    asking = version;
    try {
      const data = await api('GET', `insight?board=${boardId}`);
      if (window.OB.boardId !== boardId) return;
      insight = { boardId, version, data };
      if (window.OB.getView() === 'insight') renderInsight(data);
    } catch (err) {
      if (window.OB.boardId === boardId) alt.innerHTML = `<p class="error">${esc(err.message)}</p>`;
    } finally { asking = ''; }
  };

  const range = f => (f.beyond ? 'more than two years away' : f.likely === f.safe ? fmtDay(f.likely) : `${fmtDay(f.likely)} to ${fmtDay(f.safe)}`);
  const days = n => (n < 1 ? 'under a day' : plural(Math.round(n), 'day'));

  function renderInsight(r) {
    const { board } = window.OB;
    const f = r.forecast;
    const top = Math.max(1, ...r.weeks.map(w => w.count));
    const name = id => person(id)?.name || (id ? 'Former member' : 'No one');
    const time = new Map(r.time.map(t => [t.userId, t]));
    const people = [...r.workload].sort((a, b) => (a.userId === null) - (b.userId === null) || b.open - a.open);
    r.time.forEach((t) => { if (!people.some(p => p.userId === t.userId)) people.push({ userId: t.userId, open: 0, overdue: 0, week: 0, asked: 0 }); });
    const most = Math.max(1, ...people.map(p => p.open));

    const pro = f.needsPro ? `<p class="big">Forecasts are part of Pro</p><p class="muted">OnBoard plays out the rest of the board 2,000 times, at the pace your team really works, and gives you a likely date and a safe one.</p>${board.board.role === 'owner' ? '<p><a href="#settings" class="btn btn-ghost">See plans</a></p>' : ''}` : null;
    const finish = pro || (!r.open ? '<p class="big">Everything is done</p>'
      : f.enough ? `<p class="big">${esc(range(f))}</p><p class="muted">If the team keeps working at its recent pace, ${plural(r.open, 'open card')} will likely be done by the first date. The second is safer: 85 of 100 simulations finished by then.</p>
        <p class="muted small">Based on ${plural(f.finished, 'card')} finished in the last ${plural(f.days, 'day')}. It assumes cards are about the same size and no new ones are added.</p>`
        : `<p class="big">Not enough to go on yet</p><p class="muted">A forecast needs a week of history and ${f.needed} finished cards. So far: ${plural(f.finished, 'card')} in ${plural(f.days, 'day')}.</p>`);

    alt.innerHTML = `<div class="insight">
      <section class="card wide"><h2>When will it be done?</h2>${finish}
        ${r.milestones.length ? `<ul class="files">${r.milestones.map((m) => {
    const state = !m.open ? '<span class="badge green">Nothing left</span>' : !f.enough ? '' : m.beyond || m.likely > m.date ? '<span class="badge red">Likely late</span>' : m.safe > m.date ? '<span class="badge amber">Could be late</span>' : '<span class="badge green">On track</span>';
    return `<li><span class="grow"><strong>${esc(m.name)}</strong>, ${esc(fmtDay(m.date))}<br /><span class="item-sub">${m.open ? `${plural(m.open, 'card')} left${f.enough ? `. Forecast: ${esc(range(m))}` : ''}` : 'No open cards'}</span></span>${state}</li>`;
  }).join('')}</ul>` : ''}</section>

      <section class="card"><h2>Finished each week</h2>
        <div class="bars" role="img" aria-label="Cards finished each week: ${esc(r.weeks.map(w => `${fmtDay(w.start)}, ${w.count}`).join('; '))}">
          ${r.weeks.map((w, i) => `<div class="bar-slot" title="Week of ${esc(fmtDay(w.start))}: ${plural(w.count, 'card')}"><span class="bar-value">${w.count || ''}</span><span class="bar" style="height:${(w.count / top) * 100}%"></span><span class="bar-name">${i % 2 ? '' : esc(fmtDay(w.start))}</span></div>`).join('')}</div>
        ${r.medianDays === null ? '' : `<p class="muted small">Half of finished cards took ${days(r.medianDays)} or less, from being added to being done.</p>`}</section>

      <section class="card"><h2>Who has what</h2>
        ${people.length ? `<div class="scroll-x"><table class="table compact"><thead><tr><th scope="col">Person</th><th scope="col">Open cards</th><th scope="col">Overdue</th><th scope="col">Due in 7 days</th>${r.time.length ? '<th scope="col">Time, last 7 days</th>' : ''}</tr></thead><tbody>
          ${people.map(p => `<tr><td>${esc(name(p.userId))}${p.asked ? `<br /><span class="item-sub">${p.asked} not accepted yet</span>` : ''}</td>
            <td><span class="load"><span class="load-bar" style="width:${(p.open / most) * 80}px"></span>${p.open}</span></td>
            <td>${p.overdue ? `<span class="badge red">${p.overdue}</span>` : '0'}</td><td>${p.week}</td>${r.time.length ? `<td>${fmtMinutes(time.get(p.userId)?.week || 0)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="muted">No open cards.</p>'}</section>

      <section class="card"><h2>Why dates moved</h2>
        ${r.promises.reasons.length ? `<ul class="files">${r.promises.reasons.map(x => `<li><span class="grow">${esc(window.OB.REASONS[x.reason] || 'No reason given')}</span><span class="muted">${plural(x.count, 'time')}, ${plural(x.days, 'day')} added</span></li>`).join('')}</ul>` : '<p class="muted">No due dates have been pushed back.</p>'}
        ${r.promises.moved.length ? `<h3>Moved most</h3><ul class="files">${r.promises.moved.map(m => `<li><span class="grow"><button type="button" class="link-card" data-card="${m.id}">${esc(m.title)}</button></span><span class="muted">${plural(m.moves, 'time')}</span></li>`).join('')}</ul>` : ''}</section>

      <section class="card"><h2>Waiting on clients</h2>
        ${r.client.waiting || r.client.answered ? `<p class="big">${r.client.waiting ? `${plural(r.client.waiting, 'open request')}` : 'Nothing outstanding'}</p>${r.client.answered ? `<p class="muted">Clients take ${days(r.client.days)} to reply on average, over ${plural(r.client.answered, 'request')}.</p>` : ''}`
    : '<p class="muted">No one has asked a client for anything on this board yet.</p>'}
        ${r.time.length ? `<h3>Time logged in total</h3><ul class="files">${r.time.map(t => `<li><span class="grow">${esc(name(t.userId))}</span><span class="muted">${fmtMinutes(t.total)}</span></li>`).join('')}</ul>` : ''}</section>
    </div>`;
    if (!board.columns.length) alt.innerHTML = empty('Nothing to measure yet', 'Add some cards first.');
  }

  /* ─── Rewind ──────────────────────────────────────────── */
  const bar = $('#rewind-bar');
  let past = null; // { steps, at, cache, playing }
  window.OB.rewinding = () => Boolean(past);

  /** `from`: start playing at this change. `only`: just these moments, each with its own caption. `showing`: stop at this one. */
  async function openRewind(from, only = null, showing = null) {
    if (past) { closeRewind(); if (!only) return; }
    const { boardId } = window.OB;
    let steps = only;
    let limitedTo = null;
    if (!only) try { ({ steps, limitedTo } = await api('GET', `rewind?board=${boardId}`)); } catch (err) { toast(err.message, true); return; }
    if (window.OB.boardId !== boardId) return;
    if (!steps.length) { toast(limitedTo ? `Nothing changed in the last ${limitedTo} days. Pro goes back to the start.` : 'There\'s nothing to rewind yet. Changes are recorded from now on.'); return; }
    const first = steps.findIndex(s => (from ? s.id >= from : s.id === showing));
    past = { steps, at: first >= 0 ? first : steps.length - 1, cache: new Map(), playing: null, pace: only ? 3200 : 900 };
    window.OB.pause(true);
    window.OB.setView(window.OB.getView(), false); // puts the columns back on screen
    $('.board-wrap').classList.add('in-past');
    $('#open-rewind').textContent = 'Leave Rewind';
    bar.innerHTML = `<div class="rewind"><div class="rewind-buttons">
        <button type="button" class="btn btn-ghost" data-step="-1" aria-label="One change back">←</button>
        <button type="button" class="btn btn-primary" data-play>Play</button>
        <button type="button" class="btn btn-ghost" data-step="1" aria-label="One change forward">→</button></div>
      <input type="range" min="0" max="${steps.length - 1}" value="${past.at}" aria-label="Moment in this board's history" />
      <p id="rewind-when" role="status"></p><button type="button" class="btn btn-ghost" data-now>Back to now</button>
      ${limitedTo ? `<p class="rewind-limit muted small">The free plan goes back ${limitedTo} days. Pro goes back to the start of the board.</p>` : ''}</div>`;
    await showStep(past.at);
    if (from && first >= 0) play();
  }

  window.OB.replay = openRewind;

  function closeRewind() {
    if (!past) return;
    clearTimeout(past.playing);
    past = null;
    bar.innerHTML = '';
    $('.board-wrap').classList.remove('in-past');
    $('#open-rewind').textContent = 'Rewind';
    window.OB.pause(false);
    if (window.OB.board) { window.OB.renderBoard(null); window.OB.refreshBoard(); }
  }

  const fetchStep = (i) => {
    const { cache, steps } = past;
    if (!cache.has(i)) cache.set(i, api('GET', `rewind?board=${window.OB.boardId}&step=${steps[i].id}`).catch((err) => { cache.delete(i); throw err; }));
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return cache.get(i);
  };

  async function showStep(i) {
    if (!past || i < 0 || i >= past.steps.length) return;
    const mine = past;
    past.at = i;
    const step = past.steps[i];
    $('input', bar).value = i;
    const when = new Date(step.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', year: new Date(step.at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
    const caption = `${when}, ${step.userName}${step.text ? ` ${step.text}` : ''}`;
    $('#rewind-when').textContent = caption;
    $('input', bar).setAttribute('aria-valuetext', caption);
    try {
      const data = await fetchStep(i);
      if (past !== mine || past.at !== i) return;
      drawPast(data);
      if (i + 1 < past.steps.length) fetchStep(i + 1).catch(() => {});
    } catch (err) {
      if (past === mine) { stop(); toast(err.message, true); }
    }
  }

  function drawPast({ state, people, touched }) {
    const src = {
      members: people,
      labels: Object.entries(state.labels).map(([id, l]) => ({ id: Number(id), ...l })),
      columns: Object.entries(state.columns).filter(([, c]) => !c.archived).sort((a, b) => a[1].position - b[1].position).map(([id, c]) => ({
        id: Number(id), name: c.name,
        cards: c.cards.map(k => [k, state.cards[k]]).filter(([, k]) => k && !k.archived).map(([kid, k]) => ({
          ...k, id: kid, labelIds: k.labels || [], helperIds: k.helpers || [], blockedBy: k.blockedBy || [],
          checkTotal: k.checklist.length, checkDone: k.checklist.filter(x => x.done).length,
        })),
      })),
    };
    const wrap = $('#columns');
    const scroll = wrap.scrollLeft;
    wrap.classList.remove('can-edit');
    wrap.innerHTML = src.columns.map(c => `<section class="column" aria-label="${esc(c.name)}"><div class="column-head"><h2>${esc(c.name)}</h2><span class="count">${c.cards.length}</span></div>
      <ul class="card-list">${c.cards.map(k => cardHtml(k, src)).join('')}</ul></section>`).join('') || empty('Nothing here yet', 'The board had no columns at this point.');
    $$('.kcard', wrap).forEach((b) => { b.disabled = true; });
    touched.forEach(id => $(`[data-id="${id}"]`, wrap)?.classList.add('touched'));
    wrap.scrollLeft = scroll;
  }

  const stop = () => { if (!past) return; clearTimeout(past.playing); past.playing = null; $('[data-play]', bar).textContent = 'Play'; };
  function play() {
    if (past.at >= past.steps.length - 1) past.at = -1;
    $('[data-play]', bar).textContent = 'Pause';
    const next = async () => {
      const mine = past;
      if (!mine || mine.at >= mine.steps.length - 1) { stop(); return; }
      await showStep(mine.at + 1);
      if (past === mine && mine.playing) mine.playing = setTimeout(next, mine.pace);
    };
    past.playing = setTimeout(next, 700);
  }
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-now]')) { closeRewind(); $('#open-rewind').focus(); }
    else if (b.matches('[data-play]')) { if (past.playing) stop(); else play(); }
    else { stop(); showStep(past.at + Number(b.dataset.step)); }
  });
  let slide;
  bar.addEventListener('input', (e) => { stop(); clearTimeout(slide); const i = Number(e.target.value); past.at = i; slide = setTimeout(() => showStep(i), 60); });
  $('#open-rewind').addEventListener('click', () => openRewind());

  /* What happened while you were away */
  const missedBar = $('#missed-bar');
  function showMissed() {
    const { missed } = window.OB.board;
    missedBar.innerHTML = missed ? `<div class="strip"><p>${plural(missed.count, 'change')} by others since you were last here, ${esc(window.OB.ago(missed.since))}.</p>
      <button type="button" class="btn btn-ghost" data-replay="${missed.first}">Replay</button><button type="button" class="link-plain" data-dismiss>Dismiss</button></div>` : '';
  }
  missedBar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.replay && !past) openRewind(Number(b.dataset.replay));
    missedBar.innerHTML = '';
  });

  /* ─── Follow me ───────────────────────────────────────── */
  const strip = $('#presenting-bar');
  let presenting = false;
  let following = null;
  let followed = '';
  let heartbeat;
  let lastSent = '';

  const myScreen = () => ({
    view: window.OB.getView(),
    card: (window.OB.cardDlg.open && window.OB.cardState.card?.id) || null,
    filters: window.OB.readFilters(),
    step: past ? past.steps[past.at].id : null,
    left: Math.round($('#columns').scrollLeft),
  });

  async function share(force = false) {
    if (!presenting) return;
    const { boardId } = window.OB;
    const screen = myScreen();
    const now = JSON.stringify(screen);
    if (!force && now === lastSent) return;
    lastSent = now;
    try { await api('POST', 'present', { boardId, screen }); } catch (err) {
      if (err.status === 409 || err.status === 403) { stopPresenting(false); toast(err.message, true); }
    }
  }

  $('#open-present').addEventListener('click', async () => {
    if (presenting) { stopPresenting(); return; }
    presenting = true;
    following = null;
    lastSent = '';
    await share(true);
    if (!presenting) return;
    let beats = 0;
    heartbeat = setInterval(() => { beats += 1; share(beats % 5 === 0); }, 1000);
    drawStrip();
  });
  function stopPresenting(tellServer = true) {
    if (!presenting) return;
    presenting = false;
    clearInterval(heartbeat);
    if (tellServer) api('DELETE', `present?board=${window.OB.boardId}`).catch(() => {});
    drawStrip();
  }

  function drawStrip() {
    const on = window.OB.board?.presenting;
    const host = on && on.userId !== window.OB.me.id && person(on.userId);
    $('#open-present').textContent = presenting ? 'Stop presenting' : 'Present this board';
    const html = presenting ? '<div class="strip live"><p><strong>You\'re presenting.</strong> Others on this board can choose Follow to see what you see.</p><button type="button" class="btn btn-ghost" data-stop>Stop</button></div>'
      : host ? `<div class="strip live">${avatar(host)}<p><strong>${esc(host.name)}</strong> is presenting.${following ? ' Your screen is following.' : ''}</p>
        <button type="button" class="btn ${following ? 'btn-ghost' : 'btn-primary'}" data-follow>${following ? 'Stop following' : 'Follow'}</button></div>` : '';
    if (strip.innerHTML !== html && strip.dataset.html !== html) { strip.innerHTML = html; strip.dataset.html = html; }
  }
  strip.addEventListener('click', (e) => {
    if (e.target.closest('[data-stop]')) stopPresenting();
    if (e.target.closest('[data-follow]')) {
      following = following ? null : window.OB.board.presenting?.userId;
      followed = '';
      follow();
      drawStrip();
    }
  });

  /** Bring this screen in line with the presenter's, but only when theirs changes. */
  async function follow() {
    const on = window.OB.board?.presenting;
    if (!following) return;
    if (on?.userId !== following) { following = null; toast('The presentation has ended.'); if (past) closeRewind(); return; }
    const now = JSON.stringify(on.screen);
    if (now === followed) return;
    followed = now;
    const { view, card, filters, step, left } = on.screen;
    if (window.OB.getView() !== view && $(`#board-views [data-filter="${CSS.escape(String(view))}"]`)) window.OB.setView(view, false);
    if (JSON.stringify(window.OB.readFilters()) !== JSON.stringify(filters || {})) window.OB.setFilters(filters);
    if (step) {
      if (!past) await openRewind();
      if (past) {
        let i = past.steps.findIndex(s => s.id === step);
        if (i < 0) { closeRewind(); await openRewind(); i = past ? past.steps.findIndex(s => s.id === step) : -1; }
        if (i >= 0 && past.at !== i) showStep(i);
      }
    } else if (past) closeRewind();
    const mine = window.OB.cardDlg.open && window.OB.cardState.card?.id;
    if (card && card !== mine) window.OB.openCard(card);
    else if (!card && mine) window.OB.cardDlg.close();
    $('#columns').scrollLeft = left || 0;
  }

  window.OB.watch({
    opened: showMissed,
    news() { if (presenting && window.OB.board.presenting && window.OB.board.presenting.userId !== window.OB.me.id) stopPresenting(false); follow(); drawStrip(); },
    render() { if (window.OB.getView() === 'insight') window.OB.VIEWS.insight(); },
    leave() {
      stopPresenting();
      following = null;
      if (past) { clearTimeout(past.playing); past = null; window.OB.pause(false); $('.board-wrap').classList.remove('in-past'); $('#open-rewind').textContent = 'Rewind'; }
      [bar, missedBar, strip].forEach((el) => { el.innerHTML = ''; });
      delete strip.dataset.html;
      insight = null;
    },
  });
})();
