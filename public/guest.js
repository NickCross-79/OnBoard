/* The two pages for people without an account: a client's reply to a request,
   and a board's intake form. Both get a private token after the # in the
   address, which browsers don't send to servers by themselves. */

(() => {
  const box = document.getElementById('guest');
  const token = location.hash.slice(1);
  addEventListener('hashchange', () => location.reload()); // another link pasted into the same tab
  const $ = sel => box.querySelector(sel);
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

  function onSubmit(fn) {
    const form = $('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = e.submitter || $('button[type=submit]');
      const error = $('.error');
      error.hidden = true;
      button.disabled = true;
      try { await fn(Object.fromEntries(new FormData(form)), button); } catch (err) { error.textContent = err.message; error.hidden = false; }
      button.disabled = false;
    });
  }

  /* ─── A client's reply ────────────────────────────────── */
  const files = r => (r.files.length ? `<ul class="files">${r.files.map(f => `<li><button type="button" class="link-card" data-file="${f.id}">${esc(f.name)}</button></li>`).join('')}</ul>` : '');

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
      <div id="shared">${files({ files: r.files.filter(f => !f.mine) })}</div>
      <form class="form" novalidate>
        <label><span>${approval ? 'Comments' : r.kind === 'files' ? 'Message' : 'Your answer'} ${r.kind === 'question' ? '' : `<span class="hint">(${approval ? 'needed if you want changes' : 'optional'})</span>`}</span><textarea name="answer" rows="4" maxlength="4000"></textarea></label>
        <div id="mine">${files({ files: r.files.filter(f => f.mine) })}</div>
        <div><button type="button" class="btn btn-ghost" id="add">Add files</button> <span class="muted small">Up to 4 MB each</span><input type="file" multiple hidden /></div>
        <p class="error" role="alert" hidden></p>
        <div class="comment-actions">${approval
    ? '<button type="submit" class="btn btn-primary" value="approved">Approve</button><button type="submit" class="btn btn-ghost" value="changes">Ask for changes</button>'
    : '<button type="submit" class="btn btn-primary">Send reply</button>'}</div>
      </form>`;

    const input = $('input[type=file]');
    $('#add').addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const add = $('#add');
      const error = $('.error');
      const failed = [];
      add.disabled = true;
      add.textContent = 'Uploading…';
      for (const file of input.files) {
        try {
          if (file.size > MAX_FILE) throw new Error('it\'s over 4 MB');
          const { file: saved } = await (await send('request-upload', file, { 'x-request-token': token, 'x-file-name': encodeURIComponent(file.name), 'content-type': file.type || 'application/octet-stream' })).json();
          if (!$('#mine ul')) $('#mine').innerHTML = '<ul class="files"></ul>';
          $('#mine ul').insertAdjacentHTML('beforeend', `<li><button type="button" class="link-card" data-file="${saved.id}">${esc(saved.name)}</button></li>`);
        } catch (err) { failed.push(`${file.name}: ${err.message}`); }
      }
      input.value = '';
      add.disabled = false;
      add.textContent = 'Add files';
      error.textContent = failed.length ? `Not uploaded: ${failed.join('; ')}` : '';
      error.hidden = !failed.length;
    });
    box.addEventListener('click', async (e) => {
      const button = e.target.closest('[data-file]');
      if (!button) return;
      try {
        const url = URL.createObjectURL(await (await send('request-file', { token, id: button.dataset.file })).blob());
        const a = Object.assign(document.createElement('a'), { href: url, download: button.textContent });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (err) { $('.error').textContent = err.message; $('.error').hidden = false; }
    });
    onSubmit(async (data, button) => {
      await send('request-answer', { token, answer: data.answer, decision: button.value || undefined });
      message('Thank you', `${r.from} has been told. You can close this page.`);
    });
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

  (box.dataset.page === 'form' ? showForm : showRequest)().catch(err => message('This link isn\'t working', err.message));
})();
