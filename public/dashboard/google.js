/* ═══════════════════════════════════════════════════════════
   Continue with Google: the button, what to say when someone comes
   back, and connecting or disconnecting it in Settings.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, $$, esc, api, toast, onSubmit } = window.OB;

  const BACK = {
    cancelled: { text: '' },
    connect: { connect: true, text: 'That took too long. Please choose Continue with Google again.' },
    expired: { text: 'That took too long. Please choose Continue with Google again.' },
    failed: { text: 'Google sign-in didn\'t work. Please try again in a moment.' },
    busy: { text: 'Too many new accounts from this connection. Please try again in an hour.' },
    unverified: { text: 'Google hasn\'t confirmed that email address, so it can\'t be used here. Sign up with a password instead.' },
    other: { text: 'That email\'s account uses a different Google account. Choose that one, or reset your password.' },
    taken: { text: 'That Google account is connected to a different OnBoard account.' },
    different: { text: 'That isn\'t the Google account connected here.' },
    connected: { good: true, text: 'Google is connected.' },
    confirmed: { good: true, text: 'Thanks. You have 10 minutes to make your change.' },
  };

  /** Show the buttons if it's set up. Returns what to say, if someone has just come back from Google. */
  function start(on) {
    $$('[data-google], [data-google-on]').forEach((el) => { el.hidden = !on; });
    const query = new URLSearchParams(location.search);
    const code = query.get('google');
    if (!code) return null;
    history.replaceState(null, '', location.pathname + location.hash);
    const back = Object.hasOwn(BACK, code) ? BACK[code] : null;
    return back?.text ? back : null;
  }

  async function go(body) {
    location.href = (await api('POST', 'google', body)).url;
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-google]');
    if (!b) return;
    b.disabled = true;
    try {
      if (profile.contains(b)) sessionStorage.setItem(TYPED, JSON.stringify([profile.elements.name.value, profile.elements.email.value]));
      await go({ why: b.dataset.google, next: location.hash });
    } catch (err) {
      const box = $('[data-form-error]', b.closest('form') || document.createElement('i'));
      if (box) { box.textContent = err.message; box.hidden = false; } else toast(err.message, true);
      b.disabled = false;
    }
  });
  // Coming back with the browser's Back button.
  window.addEventListener('pageshow', () => $$('[data-google]').forEach((b) => { b.disabled = false; }));

  /* ─── Settings ──────────────────────────────────────────── */
  const form = $('#google-form');
  let status = null;

  /* Changing your email takes a password, or a trip to Google. What was typed is kept for the way back. */
  const profile = $('#profile-form');
  const TYPED = 'onboard-typed-details';
  function emailChanged() {
    const changed = profile.elements.email.value.trim().toLowerCase() !== window.OB.me.email.toLowerCase();
    const needsGoogle = changed && status && !status.hasPassword && !status.confirmed;
    $('#email-password').hidden = !changed || !status?.hasPassword;
    $('#email-confirm').hidden = !needsGoogle;
    $('button[type=submit]', profile).hidden = Boolean(needsGoogle);
  }
  profile.addEventListener('input', emailChanged);

  async function show() {
    try { status = await api('GET', 'google'); } catch { return; }
    const { on, email, hasPassword, confirmed } = status;
    const typed = sessionStorage.getItem(TYPED);
    sessionStorage.removeItem(TYPED);
    if (typed && confirmed) [profile.elements.name.value, profile.elements.email.value] = JSON.parse(typed);
    emailChanged();
    $('#google-card').hidden = !email && !on;
    $('#google-note').innerHTML = !email ? 'Log in with your Google account instead of a password. We only get your name and email address from Google.'
      : `You can log in with <strong>${esc(email)}</strong>.${hasPassword ? '' : ' To disconnect it, add a password first.'}`;
    form.hidden = !hasPassword;
    const button = $('button', form);
    button.textContent = email ? 'Disconnect Google' : 'Connect Google';
    button.className = `btn ${email ? 'btn-ghost' : 'btn-primary'}`;

    $$('[data-has-password]').forEach((el) => { el.hidden = !hasPassword; });
    $('#password-title').textContent = hasPassword ? 'Change password' : 'Add a password';
    $('#password-note').textContent = hasPassword ? 'This logs you out on every other device and browser.'
      : 'Then you can also log in with your email. This logs you out on every other device and browser.';
    $('#password-form button').textContent = hasPassword ? 'Change password' : 'Add password';
    $$('[data-confirm]').forEach((el) => {
      el.innerHTML = hasPassword ? '' : confirmed ? '<p class="success small">Confirmed with Google.</p>'
        : '<p class="small">First, confirm it\'s you.</p><button type="button" class="btn btn-ghost" data-google="confirm">Confirm with Google</button>';
    });
    ['#password-form', '#delete-form'].forEach((f) => { $(f).hidden = !hasPassword && !confirmed; });
  }

  onSubmit(form, async (data) => {
    if (!status.email) { await go({ ...data, why: 'connect' }); return; }
    await api('DELETE', 'google', data);
    form.reset();
    await show();
    toast('Google is disconnected.');
  });

  window.OB.watch({ settings: show });
  window.OB.google = { start };
})();
