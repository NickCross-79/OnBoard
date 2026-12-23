/* ═══════════════════════════════════════════════════════════
   What's on an open card besides its form: agreeing to it, why its date
   moved, what it's blocked by, files, clients and time.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, esc, plural, api, toast, onSubmit, clearErrors, showErrors, confirmFirst, avatar, person, fmtDay, ago, fmtMinutes, canEdit, cardForm, cardState, detailsChanged, OUTSIDER } = window.OB;
  const REASONS = {
    client: 'Waiting on client', estimate: 'Took longer than expected', priority: 'Priorities changed',
    people: 'Someone was away', blocked: 'Held up by other work', other: 'Another reason',
  };
  window.OB.REASONS = REASONS;

  let shown = null; // the card these parts were last drawn for
  let answering = '';

  /* ─── Accept, suggest, decline ────────────────────────── */
  const promiseBox = $('#promise-box');

  function renderPromise(k) {
    const { me } = window.OB;
    const who = k && person(k.assigneeId);
    if (!who || k.assignment !== 'asked') { promiseBox.innerHTML = ''; answering = ''; return; }
    const mine = who.id === me.id;
    const asker = person(k.askedBy)?.name || 'Someone';
    const by = k.dueDate ? ` by ${esc(fmtDay(k.dueDate))}` : '';
    if (promiseBox.contains(document.activeElement) && document.activeElement.matches('input') && answering) return; // don't redraw while typing
    let html;
    if (k.proposal) {
      const note = k.proposal.note ? `<p class="detail-text">“${esc(k.proposal.note)}”</p>` : '';
      html = `<p><strong>${mine ? 'You' : esc(who.name)} suggested ${esc(fmtDay(k.proposal.date))}</strong>${k.dueDate ? ` instead of ${esc(fmtDay(k.dueDate))}` : ''}.</p>${note}${canEdit() && !mine
        ? `<p class="promise-actions"><button type="button" class="btn btn-primary" data-take>Use ${esc(fmtDay(k.proposal.date))}</button>
           <button type="button" class="btn btn-ghost" data-keep>${k.dueDate ? `Keep ${esc(fmtDay(k.dueDate))}` : 'Leave it open'}</button></p>`
        : mine ? `<p class="muted small">Waiting for an answer. If you can do the original date after all, <button type="button" class="link-plain" data-accept>accept it</button>.</p>` : ''}`;
    } else if (!mine) {
      html = `<p class="muted">Waiting for ${esc(who.name)} to accept this card.</p>`;
    } else if (answering) {
      html = `<form id="promise-form" class="form" novalidate>
        ${answering === 'suggest' ? '<label>When can you do it by?<input type="date" name="date" required /></label>' : ''}
        <label><span>${answering === 'suggest' ? 'Why' : 'Reason'} <span class="hint">(optional)</span></span><input type="text" name="note" maxlength="300" autocomplete="off" /></label>
        <p class="error" data-form-error role="alert" hidden></p>
        <div class="comment-actions"><button type="submit" class="btn btn-primary">${answering === 'suggest' ? 'Suggest this date' : 'Decline card'}</button>
        <button type="button" class="btn btn-ghost" data-back>Back</button></div></form>`;
    } else {
      html = `<p><strong>${esc(asker)} asked you to do this${by}.</strong></p>
        <p class="promise-actions"><button type="button" class="btn btn-primary" data-accept>Accept</button>
        <button type="button" class="btn btn-ghost" data-suggest>Suggest another date</button>
        <button type="button" class="btn btn-ghost" data-decline>Decline</button></p>`;
    }
    promiseBox.innerHTML = `<div class="promise">${html}</div>`;
    const form = $('#promise-form');
    if (form) {
      onSubmit(form, async (data) => {
        await api('POST', 'promise', { cardId: k.id, answer: answering, ...data });
        const declined = answering === 'decline';
        answering = '';
        document.activeElement.blur();
        toast(declined ? 'Card declined.' : 'Date suggested.');
        await detailsChanged();
      });
      $('input', form).focus();
    }
  }

  promiseBox.addEventListener('click', async (e) => {
    const has = name => e.target.closest(`[data-${name}]`);
    const { card } = cardState;
    if (has('suggest') || has('decline') || has('back')) {
      answering = has('suggest') ? 'suggest' : has('decline') ? 'decline' : '';
      renderPromise(card);
      return;
    }
    try {
      if (has('accept')) { await api('POST', 'promise', { cardId: card.id, answer: 'accept' }); toast('Card accepted.'); }
      else if (has('take') || has('keep')) await api('POST', 'suggestion', { cardId: card.id, accept: Boolean(has('take')) });
      else return;
    } catch (err) { toast(err.message, true); }
    await detailsChanged();
  });

  /* ─── Why the date moved ──────────────────────────────── */
  function renderDates(dates) {
    const box = $('#date-history');
    if (!dates.length) { box.innerHTML = ''; return; }
    const open = $('details', box)?.open;
    const counts = {};
    dates.forEach((d) => { if (d.reason) counts[d.reason] = (counts[d.reason] || 0) + 1; });
    const [top] = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const times = n => ({ 1: 'once', 2: 'twice' }[n] || `${n} times`);
    const first = dates.at(-1).from;
    box.innerHTML = `<details class="more"${open ? ' open' : ''}>
      <summary>Moved ${times(dates.length)}${top ? `, ${top[1] === dates.length ? '' : `${times(top[1])} `}${esc(REASONS[top[0]].toLowerCase())}` : ''}</summary>
      <p class="muted small">First due ${esc(fmtDay(first))}.</p>
      <ul class="files">${dates.map(d => `<li><span><strong>${esc(fmtDay(d.from))} → ${d.to ? esc(fmtDay(d.to)) : 'no date'}</strong><br />
        <span class="item-sub">${d.reason ? `${esc(REASONS[d.reason])}${d.note ? `: ${esc(d.note)}` : ''}` : esc(d.note || 'No reason given')}. ${esc(d.userName || 'Former member')}, ${esc(ago(d.at))}</span></span></li>`).join('')}</ul></details>`;
  }

  /* ─── Blocked by ──────────────────────────────────────── */
  const blockBox = $('#card-blocks');
  function renderBlocks(k) {
    if (!k) { blockBox.innerHTML = ''; return; }
    if (blockBox.contains(document.activeElement) && document.activeElement.matches('select')) return;
    const all = window.OB.allCards();
    const done = window.OB.doneIds();
    const blockers = k.blockedBy.map(id => all.find(x => x.id === id)).filter(Boolean);
    const blocking = all.filter(x => x.blockedBy.includes(k.id));
    const choices = all.filter(x => x.id !== k.id && !k.blockedBy.includes(x.id) && !done.has(x.id));
    if (!canEdit() && !blockers.length && !blocking.length) { blockBox.innerHTML = ''; return; }
    blockBox.innerHTML = `<fieldset class="labels-field"><legend>Blocked by</legend>
      <ul class="files">${blockers.map(b => `<li><span><button type="button" class="link-card" data-open="${b.id}">${esc(b.title)}</button> ${done.has(b.id) ? '<span class="badge green">Done</span>' : ''}</span>
        ${canEdit() ? `<button type="button" class="icon-btn" data-unblock="${b.id}" aria-label="Not blocked by ${esc(b.title)}">×</button>` : ''}</li>`).join('')}</ul>
      ${canEdit() && choices.length ? `<select id="block-pick" aria-label="Add a card this one is waiting for"><option value="">Choose a card…</option>${choices.map(c => `<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select>` : ''}
      ${blocking.length ? `<p class="muted small">Holding up ${blocking.map(b => `<button type="button" class="link-card" data-open="${b.id}">${esc(b.title)}</button>`).join(', ')}</p>` : ''}</fieldset>`;
  }
  async function setBlock(blockerId, on) {
    try { await api('POST', 'blocks', { cardId: cardState.card.id, blockerId, on }); } catch (err) { toast(err.message, true); }
    await detailsChanged();
  }
  blockBox.addEventListener('change', (e) => { const id = Number(e.target.value); e.target.blur(); if (id) setBlock(id, true); });
  blockBox.addEventListener('click', (e) => {
    const { open, unblock } = e.target.closest('button')?.dataset || {};
    if (open) window.OB.openCard(Number(open));
    if (unblock) setBlock(Number(unblock), false);
  });

  /* ─── Files ───────────────────────────────────────────── */
  const MAX_FILE = 4 * 1024 * 1024;
  const size = n => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
  const fileInput = $('#file-input');
  const fileError = $('#file-error');

  function renderFiles(files) {
    $('#file-list').innerHTML = files.map(f => `<li data-file="${f.id}">
      <span><a href="/api/app/files?id=${f.id}" target="_blank" rel="noopener">${esc(f.name)}</a><br /><span class="item-sub">${size(f.size)}, ${esc(f.userName || 'Former member')}, ${esc(ago(f.at))}</span></span>
      ${canEdit() ? `<button type="button" class="icon-btn" aria-label="Delete ${esc(f.name)}">×</button>` : ''}</li>`).join('') || '<li class="muted small">No files yet.</li>';
    $('#add-file').hidden = !canEdit();
    $('#file-hint').hidden = !canEdit();
  }
  $('#add-file').addEventListener('click', () => fileInput.click());

  async function upload(files) {
    const cardId = cardState.card.id;
    const button = $('#add-file');
    fileError.hidden = true;
    button.disabled = true;
    const failed = [];
    for (const [i, file] of [...files].entries()) {
      button.textContent = files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : 'Uploading…';
      try {
        if (file.size > MAX_FILE) throw new Error('it\'s over 4 MB');
        await api('POST', `files?card=${cardId}`, file);
      } catch (err) { failed.push(`${file.name}: ${err.message}`); }
    }
    button.disabled = false;
    button.textContent = 'Attach files';
    fileError.textContent = failed.length ? `Not uploaded: ${failed.join('; ')}` : '';
    fileError.hidden = !failed.length;
    await detailsChanged();
  }
  fileInput.addEventListener('change', async () => { const files = [...fileInput.files]; fileInput.value = ''; if (files.length) await upload(files); });
  const filePane = $('#card-files');
  filePane.addEventListener('dragover', (e) => { if (canEdit() && e.dataTransfer.types.includes('Files')) { e.preventDefault(); filePane.classList.add('drop'); } });
  filePane.addEventListener('dragleave', () => filePane.classList.remove('drop'));
  filePane.addEventListener('drop', (e) => { filePane.classList.remove('drop'); if (canEdit() && e.dataTransfer.files.length) { e.preventDefault(); upload(e.dataTransfer.files); } });
  $('#file-list').addEventListener('click', async (e) => {
    if (!e.target.closest('.icon-btn')) return;
    const li = e.target.closest('[data-file]');
    if (!await confirmFirst(`Delete “${$('a', li).textContent}”?`, 'This can\'t be undone.', 'Delete file')) return;
    try { await api('DELETE', `files?id=${li.dataset.file}`); } catch (err) { toast(err.message, true); }
    await detailsChanged();
  });

  /* ─── Clients ─────────────────────────────────────────── */
  const askDlg = $('#ask-dialog');
  const askForm = $('#ask-form');
  const KIND = { question: 'an answer', approval: 'approval', files: 'files', date: 'a start date' };
  const DECISION = { approved: '<span class="badge green">Approved</span>', changes: '<span class="badge amber">Wants changes</span>' };

  function renderRequests(requests) {
    $('#request-list').innerHTML = requests.map((r) => {
      const state = r.cancelled ? '<span class="badge">Closed</span>' : r.answeredAt ? DECISION[r.decision] || '<span class="badge green">Replied</span>'
        : r.unsent ? '<span class="badge">Not sent yet</span>' : `<span class="badge amber">${window.OB.waitingText(r.at)}</span>`;
      return `<li data-request="${r.id}"><p>${state} <strong>${esc(r.clientName)}</strong> <span class="muted small">asked for ${KIND[r.kind]} ${esc(ago(r.at))}</span></p>
        ${r.message ? `<p class="detail-text">${esc(r.message)}</p>` : ''}
        ${r.onboarding ? '<p class="muted small">Part of their onboarding.</p>' : ''}
        ${r.answer ? `<blockquote class="detail-text">${esc(r.kind === 'date' ? fmtDay(r.answer) : r.answer)}<br /><span class="muted small">${esc(r.clientName)}, ${esc(ago(r.answeredAt))}</span></blockquote>` : ''}
        ${r.link ? `<p class="comment-tools"><button type="button" class="link-plain" data-copy="${esc(r.link)}">Copy link</button>
          ${r.clientEmail ? '<button type="button" class="link-plain" data-remind>Email a reminder</button>' : ''}
          <button type="button" class="link-plain" data-cancel>Stop waiting</button></p>` : ''}</li>`;
    }).join('') || '<li class="muted small">Need something from a client? Send them a link. They can answer, approve or upload files without an account.</li>';
    $('#ask-client').hidden = !canEdit();
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Link copied.'); } catch { window.prompt('Copy this link:', text); }
  }
  window.OB.copy = copy;

  $('#ask-client').addEventListener('click', () => {
    askForm.reset();
    clearErrors(askForm);
    askForm.hidden = false;
    $('#ask-done').hidden = true;
    askDlg.showModal();
  });
  onSubmit(askForm, async (data) => {
    const { link, emailed } = await api('POST', 'requests', { ...data, shareFiles: Boolean(data.shareFiles), cardId: cardState.card.id });
    askForm.hidden = true;
    const done = $('#ask-done');
    done.innerHTML = `<p>${emailed ? `Emailed to ${esc(data.clientEmail)}. You can also send the link yourself:`
      : data.clientEmail ? 'The email couldn\'t be sent, so send this link yourself:' : `Send this link to ${esc(data.clientName)}:`}</p>
      <input type="text" readonly aria-label="Link for your client" value="${esc(link)}" />
      <button type="button" class="btn btn-primary" data-copy="${esc(link)}">Copy link</button>`;
    done.hidden = false;
    $('button', done).focus();
    await detailsChanged();
  });
  askDlg.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (b) copy(b.dataset.copy); });
  $('#request-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { request: id } = b.closest('[data-request]').dataset;
    if (b.dataset.copy) { copy(b.dataset.copy); return; }
    try {
      if (b.matches('[data-remind]')) { b.disabled = true; await api('PATCH', `requests?id=${id}`); toast('Reminder sent.'); }
      if (b.matches('[data-cancel]')) await api('DELETE', `requests?id=${id}`);
    } catch (err) { toast(err.message, true); }
    await detailsChanged();
  });

  /* ─── Time ────────────────────────────────────────────── */
  const timeForm = $('#time-form');
  const chip = $('#timer-chip');
  let timer = null;
  let tick;

  const elapsed = () => fmtMinutes(Math.max(0, Math.floor((Date.now() - new Date(timer.at)) / 60000)));
  function setTimer(next) {
    if (JSON.stringify(next) === JSON.stringify(timer) && chip.innerHTML) return;
    timer = next;
    clearInterval(tick);
    chip.innerHTML = timer ? `<span class="timer"><a href="#board/${timer.boardId}/card/${timer.cardId}"><span class="timer-dot"></span><span data-elapsed></span> <span class="timer-title">${esc(timer.title)}</span></a><button type="button">Stop</button></span>` : '';
    if (timer) {
      const show = () => { $('[data-elapsed]', chip).textContent = elapsed(); };
      show();
      tick = setInterval(show, 10000);
    }
    renderTimer();
  }
  async function run(cardId) {
    try { await api('POST', 'timer', cardId ? { cardId } : {}); } catch (err) { toast(err.message, true); }
    if (!cardId) setTimer(null);
    if (cardState.card) await detailsChanged(); else window.OB.refreshBoard();
  }
  chip.addEventListener('click', (e) => { if (e.target.closest('button')) run(null); });
  function renderTimer() {
    const { card } = cardState;
    if (!card) return;
    const here = timer?.cardId === card.id;
    $('#timer-row').innerHTML = canEdit() ? `<button type="button" class="btn ${here ? 'btn-primary' : 'btn-ghost'}">${here ? 'Stop timer' : 'Start timer'}</button>` : '';
  }
  $('#timer-row').addEventListener('click', (e) => { if (e.target.closest('button')) run(timer?.cardId === cardState.card.id ? null : cardState.card.id); });
  onSubmit(timeForm, async (data) => {
    await api('POST', 'time', { ...data, cardId: cardState.card.id });
    timeForm.reset();
    await detailsChanged();
  });
  function renderTime(time) {
    const { me, board } = window.OB;
    const total = time.reduce((n, t) => n + (t.minutes || 0), 0);
    $('#time-total').innerHTML = total ? `<strong>${fmtMinutes(total)}</strong> <span class="muted">logged</span>` : '<span class="muted small">No time logged yet.</span>';
    timeForm.hidden = !canEdit();
    $('#time-list').innerHTML = time.map(t => `<li data-time="${t.id}">${avatar({ id: t.userId, name: t.userName })}
      <span><strong>${t.minutes === null ? 'Running now' : fmtMinutes(t.minutes)}</strong>${t.note ? ` ${esc(t.note)}` : ''}<br /><span class="item-sub">${esc(t.userName)}, ${esc(ago(t.at))}</span></span>
      ${canEdit() && t.minutes !== null && (t.userId === me.id || board.board.role === 'owner') ? `<button type="button" class="icon-btn" aria-label="Delete ${fmtMinutes(t.minutes)}">×</button>` : ''}</li>`).join('');
    renderTimer();
  }
  $('#time-list').addEventListener('click', async (e) => {
    if (!e.target.closest('.icon-btn')) return;
    try { await api('DELETE', `time?id=${e.target.closest('[data-time]').dataset.time}`); } catch (err) { toast(err.message, true); }
    await detailsChanged();
  });

  /* ─── When there's news ───────────────────────────────── */
  const tab = (name, words) => { $(`#card-tabs [data-filter=${name}]`).textContent = words; };
  window.OB.watch({
    card(k) {
      if (k?.id !== shown) {
        shown = k?.id ?? null;
        answering = '';
        ['#date-history', '#file-list', '#request-list', '#time-list', '#time-total', '#timer-row'].forEach((s) => { $(s).innerHTML = ''; });
        fileError.hidden = true;
        [timeForm].forEach((f) => { f.reset(); clearErrors(f); });
        ['comments:Comments', 'files:Files', 'client:Client', 'time:Time'].forEach(s => tab(...s.split(':')));
        blockBox.innerHTML = '';
      }
      renderPromise(k);
      renderBlocks(k);
    },
    details(d) {
      renderDates(d.dates);
      renderFiles(d.files);
      renderRequests(d.requests);
      renderTime(d.time);
      tab('comments', d.comments.length ? `Comments ${d.comments.length}` : 'Comments');
      tab('files', d.files.length ? `Files ${d.files.length}` : 'Files');
      const open = d.requests.filter(r => !r.answeredAt && !r.cancelled).length;
      tab('client', open ? `Client ${open}` : 'Client');
    },
    news() { setTimer(window.OB.board.timer); },
    timer: setTimer,
  });
})();
