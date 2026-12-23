/* ═══════════════════════════════════════════════════════════
   Catch me up: what someone needs to know when they join a board
   partway through.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, esc, plural, api, toast, onSubmit, clearErrors, avatar, person, fmtDay, dueBadge, daysUntil, ago, canEdit, allCards, doneIds, openBlockers } = window.OB;
  const dlg = $('#catchup-dialog');
  const body = $('#catchup-body');
  const bar = $('#catchup-bar');
  const starterBox = $('#starter-box');
  const starterForm = $('#starter-form');
  let page = null;

  const isOwner = () => window.OB.board.board.role === 'owner';
  const cardLink = k => `<button type="button" class="link-card" data-card="${k.id}">${esc(k.title)}</button>`;
  const onIt = (k, id) => k.assigneeId === id || (k.helperIds || []).includes(id);
  const byDue = (a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999');

  /** Your cards, with whatever someone is waiting on you for first. */
  function yourWork(open) {
    const { me } = window.OB;
    const rows = open.filter(k => onIt(k, me.id)).map((k) => {
      const held = open.filter(x => x.id !== k.id && openBlockers(x).some(b => (b.id ?? b) === k.id));
      const why = [];
      if (k.assigneeId === me.id && k.assignment === 'asked') why.push(`${esc(person(k.askedBy)?.name || 'Someone')} is waiting for you to accept this`);
      if (held.length) why.push(`${held.slice(0, 2).map(x => `“${esc(x.title)}”`).join(' and ')}${held.length > 2 ? ` and ${held.length - 2} more` : ''} can't start until this is done`);
      if (k.assigneeId !== me.id) why.push(`You're helping${person(k.assigneeId) ? ` ${esc(person(k.assigneeId).name)}` : ''}`);
      return { k, why, waiting: k.assignment === 'asked' && k.assigneeId === me.id ? 2 : held.length ? 1 : 0 };
    }).sort((a, b) => b.waiting - a.waiting || byDue(a.k, b.k));
    if (!rows.length) return `<p class="muted">Nothing is assigned to you yet.${open.some(k => !k.assigneeId) ? ` ${plural(open.filter(k => !k.assigneeId).length, 'open card')} ${open.filter(k => !k.assigneeId).length === 1 ? 'has' : 'have'} no one on ${open.filter(k => !k.assigneeId).length === 1 ? 'it' : 'them'}.` : ''}</p>`;
    return `<ul class="files">${rows.slice(0, 8).map(({ k, why }) => `<li><span class="grow">${cardLink(k)}${why.length ? `<br /><span class="item-sub">${why.join('. ')}</span>` : ''}</span>${k.dueDate ? dueBadge(k.dueDate) : ''}</li>`).join('')}</ul>
      ${rows.length > 8 ? `<p class="muted small">And ${rows.length - 8} more in My tasks.</p>` : ''}`;
  }

  function whereItStands(open, done) {
    const { board } = window.OB;
    const next = board.milestones.find(m => daysUntil(m.date) >= 0);
    const left = next && open.filter(k => k.milestoneId === next.id).length;
    const late = open.filter(k => k.dueDate && daysUntil(k.dueDate) < 0).length;
    const waiting = open.filter(k => k.waitingSince).length;
    const away = next && daysUntil(next.date);
    return `${next ? `<p><strong>Next up: ${esc(next.name)}</strong>, ${esc(fmtDay(next.date))} (${away ? `${plural(away, 'day')} away` : 'today'}). ${left ? `${plural(left, 'card')} left for it.` : 'Nothing left for it.'}</p>` : ''}
      <p class="muted">${[`${plural(open.length, 'open card')}`, `${done} done`, late ? `${late} overdue` : '', waiting ? `${waiting} waiting on a client` : ''].filter(Boolean).join(', ')}.</p>`;
  }

  function whosWho(open) {
    const { board, me } = window.OB;
    const progress = new Map((page.progress || []).map(p => [p.userId, p.done]));
    return `<ul class="files">${board.members.map((m) => {
      const cards = open.filter(k => k.assigneeId === m.id).sort(byDue);
      const now = cards.length ? `${cards.slice(0, 2).map(k => esc(k.title)).join(', ')}${cards.length > 2 ? ` and ${cards.length - 2} more` : ''}` : 'No open cards';
      const role = { owner: 'Owner', editor: '', viewer: 'View only' }[m.role];
      return `<li>${avatar(m)}<span class="grow"><strong>${esc(m.name)}</strong>${m.id === me.id ? ' (you)' : ''}${role ? ` <span class="badge">${role}</span>` : ''}<br /><span class="item-sub">${now}</span></span>
        ${progress.has(m.id) ? `<span class="muted small">${page.items.length ? `New, ${progress.get(m.id)} of ${page.items.length} done` : 'New here'}</span>` : ''}</li>`;
    }).join('')}</ul>`;
  }

  function story() {
    const playable = page.moments.filter(m => m.step);
    return `<ol class="story"><li><span class="item-sub">${esc(fmtDay(page.began.at.slice(0, 10)))}</span><span>${esc(page.began.by)} made this board</span></li>
      ${page.moments.map((m, i) => `<li><span class="item-sub">${esc(fmtDay(m.at.slice(0, 10)))}</span><span>${esc(m.userName)} ${esc(m.text)}</span>${m.step ? `<button type="button" class="link-plain" data-see="${i}" aria-label="See the board at this point: ${esc(m.text)}">See it</button>` : ''}</li>`).join('')}</ol>
      ${playable.length > 1 ? '<button type="button" class="btn btn-ghost" data-play-story>Play the highlights</button>' : ''}
      ${page.moments.length ? '' : '<p class="muted">Nothing big yet. Milestones, client answers, moved dates and busy weeks will show up here.</p>'}`;
  }

  function starterList() {
    if (!page.items.length && !page.note) return '';
    const mine = !isOwner();
    return `<section>${page.note ? `<p class="detail-text">${esc(page.note)}</p>` : ''}
      ${page.items.length ? `<h3>Do these first</h3><ul class="checklist">${page.items.map((item, i) => (mine
    ? `<li><label class="check"><input type="checkbox" data-item="${i}"${page.done.includes(item) ? ' checked' : ''} /><span>${esc(item)}</span></label></li>`
    : `<li><span>${esc(item)}</span></li>`)).join('')}</ul>` : ''}</section>`;
  }

  function draw() {
    const { board } = window.OB;
    const finished = new Set(doneIds());
    const open = allCards().filter(k => !finished.has(k.id));
    $('#catchup-title').textContent = page.isNew ? `Welcome to ${board.board.name}` : `Catch up on ${board.board.name}`;
    starterBox.hidden = !canEdit();
    body.innerHTML = `${board.board.description ? `<p class="muted">${esc(board.board.description)}</p>` : ''}
      ${starterList()}
      <section><h3>Your cards</h3>${yourWork(open)}</section>
      <section><h3>Where things stand</h3>${whereItStands(open, finished.size)}</section>
      <section><h3>Who's who</h3>${whosWho(open)}</section>
      <section><h3>The story so far</h3>${story()}</section>
      ${page.isNew ? '<button type="button" class="btn btn-primary" data-ready>I\'m caught up</button>' : ''}`;
  }

  async function openCatchup(editing = false) {
    const { boardId } = window.OB;
    try { page = await api('GET', `catchup?board=${boardId}`); } catch (err) { toast(err.message, true); return; }
    if (window.OB.boardId !== boardId) return;
    clearErrors(starterForm);
    starterForm.elements.note.value = page.note || '';
    starterForm.elements.items.value = page.items.join('\n');
    starterBox.open = editing;
    draw();
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
    if (editing) { starterBox.scrollIntoView(); starterForm.elements.note.focus(); }
  }

  async function ready() {
    try { await api('PATCH', 'catchup', { boardId: window.OB.boardId, ready: true }); } catch (err) { toast(err.message, true); return; }
    bar.innerHTML = '';
    window.OB.refreshBoard();
  }

  body.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.card) { dlg.close(); window.OB.openCard(Number(b.dataset.card)); }
    if ('ready' in b.dataset) { dlg.close(); ready(); toast('You can find this again under More, Catch me up.'); }
    const steps = () => page.moments.filter(m => m.step).map(m => ({ id: m.step, at: m.at, userId: m.userId, userName: m.userName, text: m.text }));
    if (b.dataset.see) { dlg.close(); window.OB.replay(null, steps(), page.moments[b.dataset.see].step); }
    if ('playStory' in b.dataset) { dlg.close(); window.OB.replay(steps()[0].id, steps()); }
  });
  body.addEventListener('change', async (e) => {
    const box = e.target.closest('[data-item]');
    if (!box) return;
    const item = page.items[box.dataset.item];
    try {
      await api('PATCH', 'catchup', { boardId: window.OB.boardId, item, done: box.checked });
      page.done = box.checked ? [...page.done, item] : page.done.filter(x => x !== item);
      if (page.isNew && page.done.length === page.items.length) {
        page.isNew = false;
        $('[data-ready]', body)?.remove();
        toast('That\'s the whole list done.');
      }
      window.OB.refreshBoard();
    } catch (err) { box.checked = !box.checked; toast(err.message, true); }
  });
  onSubmit(starterForm, async (data) => {
    await api('POST', 'starter', { boardId: window.OB.boardId, ...data });
    toast('Saved. New people will see this first.');
    window.OB.refreshBoard();
    await openCatchup();
  });

  $('#open-catchup').addEventListener('click', () => openCatchup());
  $('#member-guide').addEventListener('click', () => { $('#members-dialog').close(); openCatchup(true); });
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { if ('dismiss' in b.dataset) ready(); else openCatchup(); }
  });

  window.OB.watch({
    render() {
      const n = window.OB.board.newHere;
      bar.innerHTML = n ? `<div class="strip"><p><strong>New here?</strong> See what this board is about, who's on it and what's yours.${n.total ? ` ${n.done} of ${n.total} first things done.` : ''}</p>
        <button type="button" class="btn btn-primary" data-open>Catch me up</button><button type="button" class="link-plain" data-dismiss>Dismiss</button></div>` : '';
    },
    leave() { bar.innerHTML = ''; if (dlg.open) dlg.close(); },
  });
})();
