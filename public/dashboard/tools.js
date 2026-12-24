/* ═══════════════════════════════════════════════════════════
   Board tools: automations, the intake form, export and Trello import.
   And the email and calendar settings.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, $$, esc, plural, api, toast, onSubmit, clearErrors, showErrors, confirmFirst, canEdit } = window.OB;
  const options = (list, value) => list.map(([v, name]) => `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(name)}</option>`).join('');

  /** Show what Pro adds in place of a form the board's plan doesn't cover. */
  function needsPro(note, hide) {
    const { board: { pro, role } } = window.OB.board;
    $(note).hidden = pro;
    hide.hidden = !pro;
    if (!pro) $('[data-plans]', $(note)).hidden = role !== 'owner';
  }

  /* ─── Automations ─────────────────────────────────────── */
  const rulesDlg = $('#rules-dialog');
  const ruleForm = $('#rule-form');
  const PRIORITY = [['urgent', 'Urgent'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];
  const TARGET = {
    notify: ['Person', b => [['assignee', 'whoever it\'s assigned to'], ...b.members.map(m => [m.id, m.name])]],
    assign: ['Person', b => b.members.map(m => [m.id, m.name])],
    move: ['Column', b => b.columns.map(c => [c.id, c.name])],
    label: ['Label', b => b.labels.map(l => [l.id, l.name])],
    priority: ['Priority', () => PRIORITY],
  };

  function drawRuleForm() {
    const f = ruleForm.elements;
    const { board } = window.OB;
    $('#rule-column').hidden = !['moved', 'created'].includes(f.event.value);
    const target = TARGET[f.action.value];
    $('#rule-target').hidden = !target;
    if (!target) return;
    $('#rule-target-name').textContent = target[0];
    const list = target[1](board);
    f.target.innerHTML = list.length ? options(list) : '<option value="">This board has no labels yet</option>';
  }
  ['event', 'action'].forEach(name => ruleForm.elements[name].addEventListener('change', drawRuleForm));

  function sentence(r) {
    const { board } = window.OB;
    const column = id => board.columns.find(c => c.id === Number(id))?.name;
    const name = id => board.members.find(m => m.id === Number(id))?.name;
    const when = { moved: () => `a card is moved to ${column(r.columnId) || '(archived column)'}`, created: () => `a card is added to ${column(r.columnId) || '(archived column)'}`, checked: () => 'a checklist is finished', answered: () => 'a client replies' }[r.event]();
    const then = {
      notify: () => (r.target === 'assignee' ? 'tell whoever it\'s assigned to' : `tell ${name(r.target) || '(former member)'}`),
      assign: () => `ask ${name(r.target) || '(former member)'} to take it`, move: () => `move it to ${column(r.target) || '(archived column)'}`,
      label: () => `add the label ${board.labels.find(l => l.id === Number(r.target))?.name || '(deleted)'}`, priority: () => `set the priority to ${r.target}`, archive: () => 'archive it',
    }[r.action]();
    return `When ${when}, ${then}.`;
  }

  async function loadRules() {
    const list = $('#rule-list');
    try {
      const { rules } = await api('GET', `rules?board=${window.OB.boardId}`);
      list.innerHTML = rules.map(r => `<li data-rule="${r.id}"><span class="grow">${esc(sentence(r))}</span><button type="button" class="link-danger">Delete</button></li>`).join('')
        || '<li class="muted">None yet. For example: when a card is moved to Done, tell Ben.</li>';
    } catch (err) { list.innerHTML = `<li class="error">${esc(err.message)}</li>`; }
  }
  $('#open-rules').addEventListener('click', () => {
    ruleForm.reset();
    clearErrors(ruleForm);
    ruleForm.elements.columnId.innerHTML = options(window.OB.board.columns.map(c => [c.id, c.name]), window.OB.board.columns.at(-1)?.id);
    drawRuleForm();
    needsPro('#rules-pro', ruleForm);
    $('#rule-list').innerHTML = '<li class="muted">Loading…</li>';
    rulesDlg.showModal();
    loadRules();
  });
  onSubmit(ruleForm, async (data) => {
    await api('POST', 'rules', { ...data, boardId: window.OB.boardId });
    toast('Automation added.');
    await loadRules();
  });
  $('#rule-list').addEventListener('click', async (e) => {
    if (!e.target.closest('button')) return;
    try { await api('DELETE', `rules?id=${e.target.closest('li').dataset.rule}`); } catch (err) { toast(err.message, true); }
    loadRules();
  });

  /* ─── Intake form ─────────────────────────────────────── */
  const formDlg = $('#form-dialog');
  const intake = $('#intake-form');

  function drawForm({ form, link }) {
    const { board } = window.OB;
    const f = intake.elements;
    f.title.value = form?.title || board.board.name;
    f.intro.value = form?.intro || '';
    f.columnId.innerHTML = options(board.columns.map(c => [c.id, c.name]), form?.columnId ?? board.columns[0]?.id);
    f.open.checked = form ? form.open : true;
    $('#form-link').innerHTML = form ? `<label>Address${form.open ? '' : ' (closed)'}<input type="text" readonly value="${esc(link)}" /></label>
      <p class="comment-tools"><button type="button" class="link-plain" data-copy>Copy link</button><a class="small" href="${esc(link)}" target="_blank" rel="noopener">Open form</a></p>` : '';
  }
  $('#open-form').addEventListener('click', async () => {
    clearErrors(intake);
    try {
      drawForm(await api('GET', `form?board=${window.OB.boardId}`));
      needsPro('#form-pro', intake);
      formDlg.showModal();
    } catch (err) { toast(err.message, true); }
  });
  $('#form-link').addEventListener('click', (e) => { if (e.target.closest('[data-copy]')) window.OB.copy($('#form-link input').value); });
  onSubmit(intake, async (data) => {
    drawForm(await api('POST', 'form', { ...data, open: Boolean(data.open), boardId: window.OB.boardId }));
    toast('Form saved.');
  });

  /* ─── Trello ──────────────────────────────────────────── */
  const TRELLO = { green: 'green', yellow: 'yellow', orange: 'orange', red: 'red', purple: 'purple', blue: 'blue', sky: 'blue', lime: 'green', pink: 'pink', black: 'gray' };

  /** The parts of a Trello export we use. */
  function fromTrello(t) {
    if (!t || !Array.isArray(t.lists) || !Array.isArray(t.cards)) throw new Error('That doesn\'t look like a Trello export. In Trello, choose Share, then Export as JSON.');
    const byPos = (a, b) => a.pos - b.pos;
    const labelName = l => l.name || (l.color || 'Label').split('_')[0].replace(/^./, c => c.toUpperCase());
    const checks = Map.groupBy ? Map.groupBy(t.checklists || [], c => c.idCard) : (t.checklists || []).reduce((m, c) => m.set(c.idCard, [...(m.get(c.idCard) || []), c]), new Map());
    const comments = new Map();
    (t.actions || []).filter(a => a.type === 'commentCard').reverse().forEach((a) => {
      const id = a.data?.card?.id;
      comments.set(id, [...(comments.get(id) || []), `${a.memberCreator?.fullName || 'Someone'} on Trello, ${String(a.date).slice(0, 10)}:\n${a.data?.text || ''}`]);
    });
    return {
      name: t.name,
      labels: (t.labels || []).map(l => ({ name: labelName(l), color: TRELLO[(l.color || '').split('_')[0]] || 'gray' })),
      columns: t.lists.filter(l => !l.closed).sort(byPos).map(l => ({
        name: l.name,
        cards: t.cards.filter(k => k.idList === l.id && !k.closed).sort(byPos).map(k => ({
          title: k.name, description: String(k.desc || '').slice(0, 2000), due: k.due ? window.OB.localDay(new Date(k.due)) : null, labels: (k.labels || []).map(labelName),
          checklist: (checks.get(k.id) || []).sort(byPos).flatMap(c => [...(c.checkItems || [])].sort(byPos).map(i => ({ text: i.name, done: i.state === 'complete' }))),
          comments: comments.get(k.id) || [],
        })),
      })),
    };
  }
  const input = $('#import-file');
  $('#import-board').addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const [file] = input.files;
    input.value = '';
    if (!file) return;
    const button = $('#import-board');
    button.disabled = true;
    button.textContent = 'Importing…';
    try {
      let data;
      try { data = JSON.parse(await file.text()); } catch { throw new Error('That file isn\'t a Trello export. In Trello, choose Share, then Export as JSON.'); }
      const { board } = await api('POST', 'import', fromTrello(data));
      location.hash = `board/${board.id}`;
      toast(`Imported ${plural(board.cards, 'card')} from Trello.`);
    } catch (err) { toast(err.message, true); }
    button.disabled = false;
    button.textContent = 'Import from Trello';
  });

  /* ─── Settings ────────────────────────────────────────── */
  const emailForm = $('#email-form');
  const calendar = $('#calendar-box');

  function drawCalendar(url) {
    calendar.innerHTML = url ? `<label>Your calendar address<input type="text" readonly value="${esc(url)}" /></label>
      <div class="comment-actions"><button type="button" class="btn btn-primary" data-copy>Copy address</button><button type="button" class="btn btn-ghost" data-new>Replace it</button><button type="button" class="btn btn-ghost" data-off>Turn off</button></div>
      <p class="muted small">In your calendar app, choose “Add calendar from URL” or “Subscribe”, then paste it.</p>`
      : '<button type="button" class="btn btn-primary" data-new>Create a calendar address</button>';
  }
  calendar.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-copy]')) { window.OB.copy($('input', calendar).value); return; }
    const off = b.matches('[data-off]');
    if ($('input', calendar) && !await confirmFirst(off ? 'Turn off the calendar?' : 'Replace the address?', 'Calendars using the current address will stop updating.', off ? 'Turn off' : 'Replace it')) return;
    try {
      if (off) { await api('DELETE', 'calendar'); drawCalendar(null); } else drawCalendar((await api('POST', 'calendar')).url);
    } catch (err) { toast(err.message, true); }
  });
  onSubmit(emailForm, async (data) => {
    await api('PATCH', 'prefs', { emailAlerts: Boolean(data.emailAlerts), emailDaily: Boolean(data.emailDaily) });
    toast('Emails saved.');
  });

  window.OB.watch({
    render() {
      $$('[data-editors]').forEach((b) => { b.hidden = !canEdit(); });
      $('#export-board').href = `/api/app/export?board=${window.OB.boardId}`;
    },
    async settings() {
      clearErrors(emailForm);
      try {
        const prefs = await api('GET', 'prefs');
        emailForm.elements.emailAlerts.checked = prefs.emailAlerts;
        emailForm.elements.emailDaily.checked = prefs.emailDaily;
        $('#email-off').hidden = prefs.emailWorks;
        drawCalendar(prefs.calendar);
      } catch (err) { if (err.status !== 401) showErrors(emailForm, err); }
    },
  });
})();
