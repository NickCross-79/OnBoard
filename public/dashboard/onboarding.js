/* ═══════════════════════════════════════════════════════════
   Getting started, for people who are new here, and onboarding a client.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, $$, esc, plural, api, toast, onSubmit, clearErrors, confirmFirst, fmtDay, ago, canEdit } = window.OB;

  /* ─── Getting started ─────────────────────────────────── */
  const startBox = $('#start-box');
  let boards = [];
  let then = null; // what to do once the board we're going to is on screen

  const USES = [
    ['client', 'Work for clients', 'Send a new client one link to everything you need from them.'],
    ['blank', 'A team project', 'A simple board to share with the people you work with.'],
    ['event', 'An event', 'A board with the usual jobs already on it.'],
    ['blank', 'My own to-do list', 'Just you, your cards and your due dates.'],
  ];
  const STEPS = {
    board: ['Make a board', 'New board'],
    card: ['Add a card', 'Add a card'],
    invite: ['Invite someone', 'Invite'],
    client: ['Ask a client for something', 'Onboard a client'],
  };

  function drawStart(list, start) {
    boards = list;
    const fresh = !list.length;
    $('#board-filter').hidden = fresh;
    $('#board-list').hidden = fresh;
    if (fresh) {
      startBox.innerHTML = `<section class="card start"><h2>What do you want to use OnBoard for?</h2>
        <div class="uses">${USES.map(([id, title, text]) => `<button type="button" class="use" data-use="${id}"><strong>${title}</strong><span>${text}</span></button>`).join('')}</div>
        <p class="muted small">You can do all of these later too. If someone is adding you to their board, it will show up here.</p></section>`;
      return;
    }
    if (!start) { startBox.innerHTML = ''; return; }
    const done = Object.values(start).filter(Boolean).length;
    startBox.innerHTML = `<section class="card start"><div class="start-head"><h2>Getting started</h2><span class="muted small">${done} of 4 done</span>
        <button type="button" class="link-plain" data-hide>Hide this</button></div>
      <ul class="start-list">${Object.entries(STEPS).map(([id, [title, action]]) => `<li class="${start[id] ? 'done' : ''}"><span class="step-mark" aria-hidden="true"></span>
        <span class="grow">${title}${start[id] ? '<span class="sr-only">, done</span>' : ''}</span>${start[id] ? '' : `<button type="button" class="btn btn-ghost" data-do="${id}">${action}</button>`}</li>`).join('')}</ul></section>`;
  }

  function onBoard(run) {
    const mine = boards.find(b => b.role === 'owner') || null;
    if (!mine) { window.OB.newBoard(); return; }
    then = run;
    location.hash = `board/${mine.id}`;
  }
  startBox.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.use) { if (b.dataset.use === 'client') openSetup(); else window.OB.newBoard(b.dataset.use); }
    if (b.dataset.do === 'board') window.OB.newBoard();
    if (b.dataset.do === 'client') openSetup();
    if (b.dataset.do === 'card') onBoard(() => { if (window.OB.board.columns.length) window.OB.newCard({}); });
    if (b.dataset.do === 'invite') onBoard(() => $('#open-members').click());
    if ('hide' in b.dataset) {
      try { await api('DELETE', 'start'); startBox.innerHTML = ''; } catch (err) { toast(err.message, true); }
    }
  });

  /* ─── Setting up an onboarding ────────────────────────── */
  const setup = $('#welcome-dialog');
  const form = $('#welcome-form');
  const pick = $('#welcome-template');
  const stepRows = $('#welcome-steps');
  const workRows = $('#welcome-work');
  const KINDS = [['question', 'Question'], ['files', 'Files'], ['approval', 'Approval'], ['date', 'Start date']];
  let templates = [];
  let onThisBoard = null;
  let touched = false;
  let chosen = '';

  const rowTools = what => `<span class="row-tools"><button type="button" class="icon-btn" data-up aria-label="Move this ${what} up">↑</button><button type="button" class="icon-btn" data-remove aria-label="Remove this ${what}">×</button></span>`;
  const stepRow = (s = { kind: 'question', title: '', message: '' }) => `<li>
    <select data-kind aria-label="What they do">${KINDS.map(([v, name]) => `<option value="${v}"${v === s.kind ? ' selected' : ''}>${name}</option>`).join('')}</select>
    <input type="text" data-title aria-label="Step" placeholder="What you need" maxlength="160" value="${esc(s.title)}" />${rowTools('step')}
    <textarea data-message aria-label="Details" placeholder="Details (optional)" rows="1" maxlength="1000">${esc(s.message)}</textarea></li>`;
  const workRow = (w = { title: '', days: 7 }) => `<li class="work-row">
    <input type="text" data-title aria-label="Card" placeholder="Card title" maxlength="160" value="${esc(w.title)}" />
    <label class="days">due <input type="number" data-days min="0" max="730" inputmode="numeric" value="${w.days ?? ''}" /> days after the start</label>${rowTools('card')}</li>`;

  function fill(id) {
    chosen = id;
    pick.value = id;
    const t = templates.find(x => String(x.id) === id) || { intro: '', steps: [undefined], work: [] };
    form.elements.intro.value = t.intro;
    stepRows.innerHTML = t.steps.map(s => stepRow(s)).join('');
    workRows.innerHTML = t.work.map(w => workRow(w)).join('');
    form.elements.saveAs.value = t.own ? t.name : '';
    $('#welcome-forget').hidden = !t.own;
    touched = false;
  }
  function drawTemplates() {
    const own = templates.filter(t => t.own);
    const options = list => list.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
    pick.innerHTML = `${own.length ? `<optgroup label="Saved by you">${options(own)}</optgroup><optgroup label="Ready-made">${options(templates.filter(t => !t.own))}</optgroup>` : options(templates)}<option value="none">Nothing, I'll write my own</option>`;
  }

  async function openSetup(boardId = null) {
    try { ({ templates } = await api('GET', 'onboarding-templates')); } catch (err) { toast(err.message, true); return; }
    onThisBoard = boardId;
    form.reset();
    clearErrors(form);
    $('#welcome-board').hidden = Boolean(boardId);
    drawTemplates();
    fill(String(templates[0].id));
    setup.showModal();
  }
  $('#onboard-client').addEventListener('click', () => openSetup());

  pick.addEventListener('change', async () => {
    const next = pick.value;
    if (touched && !await confirmFirst('Replace your steps?', 'The changes you\'ve made here will be lost.', 'Replace them')) { pick.value = chosen; return; }
    fill(next);
  });
  $('#welcome-forget').addEventListener('click', async () => {
    const t = templates.find(x => String(x.id) === chosen);
    if (!await confirmFirst(`Delete “${t.name}”?`, 'Clients you\'ve already set up with it aren\'t affected.', 'Delete it')) return;
    try {
      await api('DELETE', `onboarding-templates?id=${t.id}`);
      templates = templates.filter(x => x !== t);
      drawTemplates();
      fill(String(templates[0].id));
    } catch (err) { toast(err.message, true); }
  });

  for (const [box, html, button] of [[stepRows, stepRow, '#add-step'], [workRows, workRow, '#add-work']]) {
    box.addEventListener('input', () => { touched = true; });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      const li = e.target.closest('li');
      if (!b) return;
      touched = true;
      if ('remove' in b.dataset) {
        const near = li.nextElementSibling || li.previousElementSibling;
        li.remove();
        (near ? $('[data-title]', near) : $(button)).focus();
      } else if (li.previousElementSibling) { li.previousElementSibling.before(li); b.focus(); }
    });
    $(button).addEventListener('click', () => {
      touched = true;
      box.insertAdjacentHTML('beforeend', html());
      $('[data-title]', box.lastElementChild).focus();
    });
  }
  // Enter in a row shouldn't send the whole form.
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.edit-rows input')) e.preventDefault(); });

  onSubmit(form, async (data) => {
    const read = (box, fields) => $$('li', box).map(li => Object.fromEntries(fields.map(f => [f, $(`[data-${f}]`, li).value])));
    const steps = read(stepRows, ['kind', 'title', 'message']);
    const work = read(workRows, ['title', 'days']);
    const blank = [...$$('[data-title]', form)].find(el => !el.value.trim());
    if (blank) { blank.focus(); throw new Error('Give every step and card a title, or remove the empty ones.'); }
    const { onboarding } = await api('POST', 'onboarding', { ...data, boardId: onThisBoard, steps, work });
    setup.close();
    if (onThisBoard) { await window.OB.refreshBoard(); openPanel(); } else { then = openPanel; location.hash = `board/${onboarding.boardId}`; }
  });

  /* ─── How it's going ──────────────────────────────────── */
  const panel = $('#onboarding-dialog');
  const body = $('#onboarding-body');
  const stepForm = $('#step-form');
  const remindForm = $('#remind-form');
  let w = null;

  async function openPanel() {
    try { w = (await api('GET', `onboarding?board=${window.OB.boardId}`)).onboarding; } catch (err) { toast(err.message, true); return; }
    if (!w) { if (canEdit()) openSetup(window.OB.boardId); return; }
    [stepForm, remindForm].forEach((f) => { f.reset(); clearErrors(f); });
    remindForm.elements.clientEmail.value = w.clientEmail || '';
    remindForm.elements.remindDays.value = w.remindDays;
    $$('details', panel).forEach((d) => { d.open = false; });
    draw();
    if (!panel.open) panel.showModal();
  }
  async function reload() {
    try { w = (await api('GET', `onboarding?board=${window.OB.boardId}`)).onboarding; } catch (err) { toast(err.message, true); return; }
    if (w) draw(); else panel.close();
  }

  function draw() {
    const edit = canEdit();
    const name = esc(w.clientName);
    const done = w.steps.filter(s => s.done).length;
    const noFile = edit && w.steps.filter(s => s.kind === 'approval' && !s.answeredAt && !s.files);
    $('#onboarding-title').textContent = `Onboarding ${w.clientName}`;
    $('#onboarding-tools').hidden = !edit || Boolean(w.finishedAt);
    const took = w.finishedAt && w.sentAt ? Math.round((new Date(w.finishedAt) - new Date(w.sentAt)) / 86400000) : null;
    const send = edit && !w.finishedAt ? `<p class="promise-actions">${w.clientEmail ? `<button type="button" class="btn ${w.emailedAt ? 'btn-ghost' : 'btn-primary'}" data-email>${w.emailedAt ? 'Email the link again' : `Email it to ${name}`}</button>` : ''}
        <button type="button" class="btn ${w.clientEmail || w.sentAt ? 'btn-ghost' : 'btn-primary'}" data-copy>Copy link</button>
        <a class="btn btn-ghost" href="${esc(w.link)}" target="_blank" rel="noopener">See their page</a></p>` : '';
    body.innerHTML = `<div class="promise">
        <p><strong>${w.finishedAt ? `Finished ${esc(ago(w.finishedAt))}${took === null ? '' : `, ${took ? plural(took, 'day') : 'less than a day'} after ${name} got the link`}` : w.sentAt ? `${name} has had the link since ${esc(fmtDay(w.sentAt.slice(0, 10)))}` : `${name} doesn't have the link yet`}</strong></p>
        ${w.startsOn ? `<p class="muted">The project starts ${esc(fmtDay(w.startsOn))}.</p>` : ''}
        ${!w.finishedAt && w.sentAt ? `<p class="muted">${!w.clientEmail || !w.remindDays ? 'No email reminders.' : `A reminder every ${w.remindDays} days if ${name} goes quiet. ${w.reminders ? `${plural(w.reminders, 'reminder')} sent so far.` : ''}`}</p>` : ''}
        ${noFile && noFile.length ? `<p class="muted">${noFile.map(s => `“${esc(s.title)}” has no file attached.`).join(' ')} Open the card to add what ${name} should look at.</p>` : ''}${send}</div>
      <div class="progress-row"><progress max="${w.steps.length || 1}" value="${done}" aria-label="Steps done"></progress><span role="status">${done} of ${w.steps.length} done</span></div>
      <ul class="files onboarding-steps">${w.steps.map(s => `<li class="${s.done ? 'done' : ''}"><span class="step-mark" aria-hidden="true"></span><span class="grow"><button type="button" class="link-card" data-card="${s.cardId}">${esc(s.title)}</button>
        ${s.answer ? `<br /><span class="item-sub inbox-excerpt">${esc(s.kind === 'date' ? fmtDay(s.answer) : s.answer)}</span>` : ''}${s.files ? `<br /><span class="item-sub">${plural(s.files, 'file')}</span>` : ''}</span>
        ${s.decision === 'changes' ? `<span class="badge amber">Wants changes</span>${edit && !w.finishedAt ? `<button type="button" class="btn btn-ghost" data-again="${s.id}">Ask again</button>` : ''}` : s.done ? '<span class="badge green">Done</span>' : ''}</li>`).join('')}</ul>
      ${w.finishedAt && edit ? '<p class="promise-actions"><button type="button" class="btn btn-ghost" data-another>Set up another onboarding on this board</button></p>' : ''}`;
  }

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.card) { panel.close(); window.OB.openCard(Number(b.dataset.card)); return; }
    if ('another' in b.dataset) { panel.close(); openSetup(window.OB.boardId); return; }
    b.disabled = true;
    try {
      if ('email' in b.dataset) { await api('POST', 'onboarding-send', { id: w.id, email: true }); toast(`Emailed to ${w.clientEmail}.`); }
      if ('copy' in b.dataset) { await window.OB.copy(w.link); await api('POST', 'onboarding-send', { id: w.id }); }
      if (b.dataset.again) { await api('PATCH', 'onboarding-step', { id: w.id, requestId: Number(b.dataset.again) }); toast(`${w.clientName} can approve it again on the same page.`); }
    } catch (err) { toast(err.message, true); }
    await reload();
    window.OB.refreshBoard();
  });
  onSubmit(stepForm, async (data) => {
    await api('POST', 'onboarding-step', { id: w.id, ...data });
    stepForm.reset();
    stepForm.closest('details').open = false;
    await reload();
    window.OB.refreshBoard();
  });
  onSubmit(remindForm, async (data) => {
    await api('PATCH', `onboarding?id=${w.id}`, data);
    remindForm.closest('details').open = false;
    toast('Saved.');
    await reload();
  });
  async function end(question, text, action, run) {
    if (!await confirmFirst(question, text, action)) return;
    try { await run(); } catch (err) { toast(err.message, true); }
    await reload();
    window.OB.refreshBoard();
  }
  $('#finish-onboarding').addEventListener('click', () => end('Start the project now?', `Steps ${w.clientName} hasn't done are closed, and the other cards get their due dates.`, 'Start the project', () => api('PATCH', `onboarding?id=${w.id}`, { finish: true })));
  $('#close-onboarding').addEventListener('click', () => end('Close this onboarding?', `${w.clientName}'s link stops working. The cards and answers stay on the board.`, 'Close onboarding', () => api('DELETE', `onboarding?id=${w.id}`)));
  $('#open-onboarding').addEventListener('click', openPanel);

  const bar = $('#onboarding-bar');
  bar.addEventListener('click', (e) => { if (e.target.closest('button')) openPanel(); });

  window.OB.watch({
    boards: drawStart,
    opened() { if (then) { const run = then; then = null; run(); } },
    render() {
      const on = window.OB.board.onboarding;
      bar.innerHTML = on ? `<div class="strip"><p>${on.sent ? `<strong>Onboarding ${esc(on.client)}:</strong> ${on.done} of ${on.total} done` : `<strong>${esc(on.client)}'s onboarding</strong> is ready to send.`}</p>
        ${on.sent ? `<progress max="${on.total || 1}" value="${on.done}" aria-hidden="true"></progress>` : ''}<button type="button" class="btn ${on.sent ? 'btn-ghost' : 'btn-primary'}">${on.sent ? 'See steps' : 'Check and send'}</button></div>` : '';
      if (panel.open) reload(); // an answer can change without changing the count
    },
    leave() { bar.innerHTML = ''; },
  });
})();
