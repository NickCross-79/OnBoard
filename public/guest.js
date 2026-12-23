/* The pages for people without an account: a client's reply to a request, a new
   client's onboarding, and a board's intake form. Each gets a private token after the # in the
   address, which browsers don't send to servers by themselves. */

(() => {
  const box = document.getElementById('guest');
  const token = location.hash.slice(1);
  addEventListener('hashchange', () => location.reload()); // another link pasted into the same tab
  const $ = (sel, root = box) => root.querySelector(sel);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAX_FILE = 4 * 1024 * 1024;

  async function send(path, body, headers = { 'content-type': 'application/json' }) {
    let res;
    try {
      res = await fetch(`/api/app/${path}`, { method: 'POST', headers, body: body instanceof File ? body : JSON.stringify(body) });
    } catch { throw new Error('Couldn\'t reach the server. Check your connection and try again.'); }
    if (res.ok) return res;
    throw new Error((await res.json().catch(() => ({}))).error || 'Something went wrong. Please try again.');
  }
  const get = async (path, body) => (await send(path, body)).json();
  const message = (title, text = '') => { box.innerHTML = `<h1>${esc(title)}</h1>${text ? `<p class="muted">${esc(text)}</p>` : ''}`; };

  function onSubmit(fn, form = $('form')) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = e.submitter || $('button[type=submit]', form);
      const error = $('.error', form);
      error.hidden = true;
      button.disabled = true;
      try { await fn(Object.fromEntries(new FormData(form)), button); } catch (err) { error.textContent = err.message; error.hidden = false; }
      button.disabled = false;
    });
  }

  /* ─── Files, going both ways ──────────────────────────── */
  const fileButton = f => `<li><button type="button" class="link-card" data-file="${f.id}">${esc(f.name)}</button></li>`;
  const files = list => (list.length ? `<ul class="files">${list.map(fileButton).join('')}</ul>` : '');
  const uploadRow = sent => `<div data-sent>${files(sent)}</div>
        <div><button type="button" class="btn btn-ghost" data-add>Add files</button> <span class="muted small">Up to 4 MB each</span><input type="file" multiple hidden /></div>`;

  /** Make a form's "Add files" button work. `done` hears about each file that arrives. */
  function wireUpload(form, path, headers, done = () => {}) {
    const [add, input, sent, error] = ['[data-add]', 'input[type=file]', '[data-sent]', '.error'].map(s => $(s, form));
    add.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const failed = [];
      add.disabled = true;
      add.textContent = 'Uploading…';
      for (const file of input.files) {
        try {
          if (file.size > MAX_FILE) throw new Error('it\'s over 4 MB');
          const res = await send(path, file, { 'x-request-token': token, 'x-file-name': encodeURIComponent(file.name), 'content-type': file.type || 'application/octet-stream', ...headers });
          const { file: saved } = await res.json();
          if (!$('ul', sent)) sent.innerHTML = '<ul class="files"></ul>';
          $('ul', sent).insertAdjacentHTML('beforeend', fileButton(saved));
          done(saved);
        } catch (err) { failed.push(`${file.name}: ${err.message}`); }
      }
      input.value = '';
      add.disabled = false;
      add.textContent = 'Add files';
      error.textContent = failed.length ? `Not uploaded: ${failed.join('; ')}` : '';
      error.hidden = !failed.length;
    });
  }

  function wireDownloads(path) {
    box.addEventListener('click', async (e) => {
      const button = e.target.closest('[data-file]');
      if (!button) return;
      try {
        const url = URL.createObjectURL(await (await send(path, { token, id: button.dataset.file })).blob());
        Object.assign(document.createElement('a'), { href: url, download: button.textContent }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (err) {
        const error = $('.error', button.closest('details') || box);
        if (error) { error.textContent = err.message; error.hidden = false; }
      }
    });
  }

  /* ─── A client's reply ────────────────────────────────── */

  async function showRequest() {
    const r = await get('request-view', { token });
    document.title = `${r.from} asked you something | OnBoard`;
    if (r.closed && !r.answered) { message('This request is closed', 'There\'s nothing you need to do.'); return; }
    if (r.answered) {
      box.innerHTML = `<h1>Thanks, ${esc(r.to)}</h1><p class="muted">${esc(r.from)} has your reply.</p>
        ${r.decision ? `<p><strong>${r.decision === 'approved' ? 'You approved this.' : 'You asked for changes.'}</strong></p>` : ''}${r.answer ? `<blockquote class="detail-text">${esc(r.answer)}</blockquote>` : ''}`;
      return;
    }
    const approval = r.kind === 'approval';
    box.innerHTML = `<p class="muted">Hi ${esc(r.to)}, ${esc(r.from)} asked${r.title ? ` about “${esc(r.title)}”` : ''}:</p>
      <h1 class="ask-message detail-text">${esc(r.message)}</h1>
      <div id="shared">${files(r.files.filter(f => !f.mine))}</div>
      <form class="form" novalidate>
        <label><span>${approval ? 'Comments' : r.kind === 'files' ? 'Message' : 'Your answer'} ${r.kind === 'question' ? '' : `<span class="hint">(${approval ? 'needed if you want changes' : 'optional'})</span>`}</span><textarea name="answer" rows="4" maxlength="4000"></textarea></label>
        ${uploadRow(r.files.filter(f => f.mine))}
        <p class="error" role="alert" hidden></p>
        <div class="comment-actions">${approval
    ? '<button type="submit" class="btn btn-primary" value="approved">Approve</button><button type="submit" class="btn btn-ghost" value="changes">Ask for changes</button>'
    : '<button type="submit" class="btn btn-primary">Send reply</button>'}</div>
      </form>`;

    wireUpload($('form'), 'request-upload');
    wireDownloads('request-file');
    onSubmit(async (data, button) => {
      await send('request-answer', { token, answer: data.answer, decision: button.value || undefined });
      message('Thank you', `${r.from} has been told. You can close this page.`);
    });
  }

  /* ─── A new client's onboarding ───────────────────────── */
  const niceDay = ymd => new Date(ymd).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
  const drafts = { // what they've typed but not sent, kept in this browser only
    get: (id) => { try { return localStorage.getItem(`onboard-draft-${id}`) || ''; } catch { return ''; } },
    set: (id, v) => { try { if (v) localStorage.setItem(`onboard-draft-${id}`, v); else localStorage.removeItem(`onboard-draft-${id}`); } catch { /* private mode */ } },
  };
  const ASK = { question: 'Your answer', files: 'Message', approval: 'Comments', date: 'Date' };
  const DID = { question: 'Answered', files: 'Sent', approval: 'Approved', date: 'Chosen' };

  function stepHtml(s, w, open) {
    const waiting = s.decision === 'changes'; // for the other side
    const state = s.done ? DID[s.kind] : waiting ? 'You asked for changes' : '';
    const shared = files(s.files.filter(f => !f.mine));
    const mine = s.files.filter(f => f.mine);
    const answer = s.answer ? `<blockquote class="detail-text">${esc(s.kind === 'date' ? niceDay(s.answer) : s.answer)}</blockquote>` : '';
    const locked = w.finished || (s.kind === 'approval' && s.answeredAt);
    const value = drafts.get(s.id) || s.answer || '';
    const body = locked ? `${shared}${answer}${files(mine)}${waiting ? `<p class="muted">${esc(w.from)} will send you a new version here.</p>` : ''}<p class="error" role="alert" hidden></p>`
      : `${shared}<form class="form" data-step="${s.id}" novalidate>
        <label><span>${ASK[s.kind]}${s.kind === 'files' ? ' <span class="hint">(optional)</span>' : s.kind === 'approval' ? ' <span class="hint">(needed if you want changes)</span>' : ''}</span>${s.kind === 'date'
    ? `<input type="date" name="answer" min="${new Date().toLocaleDateString('en-CA')}" value="${esc(value)}" />` : `<textarea name="answer" rows="${s.kind === 'question' ? 4 : 2}" maxlength="4000">${esc(value)}</textarea>`}</label>
        ${s.kind === 'date' ? '' : uploadRow(mine)}
        <p class="error" role="alert" hidden></p>
        <div class="comment-actions">${s.kind === 'approval'
    ? '<button type="submit" class="btn btn-primary" value="approved">Approve</button><button type="submit" class="btn btn-ghost" value="changes">Ask for changes</button>'
    : `<button type="submit" class="btn btn-primary">${s.done ? 'Save changes' : 'Send'}</button>`}</div></form>`;
    return `<details class="step${s.done ? ' done' : ''}" data-id="${s.id}"${open ? ' open' : ''}>
      <summary><span class="step-mark" aria-hidden="true"></span><span class="grow">${esc(s.title)}</span>${state ? `<span class="muted small">${state}</span>` : ''}</summary>
      <div class="step-body">${s.message ? `<p class="detail-text">${esc(s.message)}</p>` : ''}${body}</div></details>`;
  }

  async function showWelcome(justSent = null) {
    const w = await get('welcome-view', { token });
    const done = w.steps.filter(s => s.done).length;
    const next = w.steps.find(s => !s.answeredAt);
    document.title = `${w.finished ? 'All done' : `${done} of ${w.steps.length} done`}: ${w.project}`;
    box.innerHTML = w.finished
      ? `<h1 tabindex="-1">That's everything, ${esc(w.to)}</h1><p class="muted">${esc(w.from)} has been told. ${w.startsOn ? `${esc(w.project)} starts on ${esc(niceDay(w.startsOn))}.` : ''}</p>`
      : `<p class="muted">${esc(w.from)}, for ${esc(w.project)}</p><h1 tabindex="-1">Welcome, ${esc(w.to)}</h1>${w.intro ? `<p class="detail-text">${esc(w.intro)}</p>` : ''}
        <div class="progress-row"><progress max="${w.steps.length}" value="${done}" aria-label="Steps done"></progress><span role="status">${done} of ${w.steps.length} done</span></div>`;
    box.insertAdjacentHTML('beforeend', `<div class="steps">${w.steps.map(s => stepHtml(s, w, !w.finished && s === next)).join('')}</div>
      ${w.finished ? '' : `<p class="muted small">Do these in any order. You can close this page and come back with the same link.${w.steps.some(s => s.kind === 'question') ? ' Please don\'t send passwords here.' : ''}</p>`}
      ${w.reminders && !w.finished ? '<button type="button" class="link-plain" id="quiet">Stop email reminders</button>' : ''}`);
    box.querySelectorAll('form[data-step]').forEach((form) => {
      const id = form.dataset.step;
      if ($('[data-add]', form)) wireUpload(form, 'welcome-upload', { 'x-step': id });
      $('[name=answer]', form).addEventListener('input', e => drafts.set(id, e.target.value));
      onSubmit(async (data, button) => {
        await send('welcome-answer', { token, step: id, answer: data.answer, decision: button.value || undefined });
        drafts.set(id, '');
        await showWelcome(id);
      }, form);
    });
    $('#quiet')?.addEventListener('click', async (e) => {
      try { await send('welcome-quiet', { token }); e.target.replaceWith(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'You won\'t get any more reminders.' })); } catch (err) { e.target.textContent = err.message; }
    });
    // Move on to the next step, or to the good news.
    if (justSent) ((!w.finished && next && $(`[data-id="${next.id}"] summary`)) || $('h1')).focus();
  }

  /* ─── An intake form ──────────────────────────────────── */
  async function showForm() {
    const f = await get('form-view', { token });
    document.title = `${f.title} | OnBoard`;
    box.innerHTML = `<h1>${esc(f.title)}</h1>${f.intro ? `<p class="muted detail-text">${esc(f.intro)}</p>` : ''}
      <form class="form" novalidate>
        <label>Your name<input type="text" name="name" maxlength="100" autocomplete="name" required /></label>
        <label>Your email<input type="email" name="email" maxlength="254" autocomplete="email" required /></label>
        <label>What do you need?<input type="text" name="title" maxlength="160" autocomplete="off" required /></label>
        <label><span>Details <span class="hint">(optional)</span></span><textarea name="details" rows="5" maxlength="1700"></textarea></label>
        <label class="sr-only" aria-hidden="true">Website<input type="text" name="website" tabindex="-1" autocomplete="off" /></label>
        <p class="error" role="alert" hidden></p>
        <button type="submit" class="btn btn-primary">Send</button>
      </form>`;
    onSubmit(async (data) => { await send('form-send', { token, ...data }); message('Thanks, it\'s been sent', `They can reach you at ${data.email}.`); });
  }

  if (box.dataset.page === 'welcome') wireDownloads('welcome-file');
  ({ form: showForm, request: showRequest, welcome: () => showWelcome() })[box.dataset.page]().catch(err => message('This link isn\'t working', err.message));
})();
