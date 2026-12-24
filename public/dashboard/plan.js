/* ═══════════════════════════════════════════════════════════
   The plan in Settings: what you have, what you're using, paying.
   Cards are entered on Stripe's own pages, never here.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const { $, esc, plural, api, toast } = window.OB;
  const box = $('#plan-box');
  let plan = null;
  let every = 'month';

  const money = cents => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
  const size = b => (b >= 1024 ** 3 ? `${+(b / 1024 ** 3).toFixed(1)} GB` : b < 1024 ** 2 / 10 ? (b ? 'under 0.1 MB' : '0 MB') : `${+(b / 1024 ** 2).toFixed(1)} MB`);
  const day = at => new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

  function status() {
    const until = plan.until && day(plan.until);
    if (plan.why === 'paid') {
      if (plan.status === 'past_due') return ['Pro', 'Your last payment didn\'t go through. Update your card to keep Pro.'];
      if (plan.cancels) return ['Pro, until it ends', `Your plan ends on ${until}. You won't be charged again.`];
      return ['Pro', plan.status === 'trialing' ? `Free until ${until}, when your first payment is due.` : `Renews on ${until}.`];
    }
    if (plan.why === 'trial') return ['Pro, on a free trial', `Until ${until}. You won't be charged unless you choose a plan.`];
    if (plan.why === 'notice') return ['Pro, on us', `You were here before we had plans, so everything stays free until ${until}. After that you'll be on the free plan, unless you choose Pro.`];
    if (plan.status) return ['Free', 'Your Pro plan is on hold because a payment didn\'t go through. Update your card to start it again.'];
    return ['Free', plan.trialUsed ? 'Everyday tools for as many people as you like.' : `Try Pro free for ${plan.trialDays} days. You don't need a card.`];
  }

  function usage() {
    const { usage: u, limits: l } = plan;
    const row = (name, used, limit, over) => `<li><span class="grow">${name}</span><span class="${over ? 'muted over' : 'muted'}">${used}${limit ? ` of ${limit}` : ''}</span></li>`;
    return `<ul class="files plan-use">
      ${row('Boards you own', u.boards, l.boards, u.boards > l.boards)}
      ${row('Client onboardings open', u.onboardings, l.onboardings, u.onboardings > l.onboardings)}
      ${row('File storage', size(u.storage), size(l.storage), u.storage > l.storage)}</ul>`;
  }

  function draw() {
    const [name, about] = status();
    const paying = plan.why === 'paid' || plan.status;
    const { month, year } = plan.prices;
    box.innerHTML = `${plan.test ? '<p class="badge amber">Test mode. No real payments.</p>' : ''}
      <p class="big">${esc(name)}</p><p class="muted">${esc(about)}</p>
      ${usage()}
      ${!paying ? `<fieldset class="plan-choice"><legend>${plan.pro ? 'Keep Pro' : 'Upgrade to Pro'}</legend>
        <label class="plan-option"><input type="radio" name="every" value="month"${every === 'month' ? ' checked' : ''} /><span><strong>${money(month)} a month</strong></span></label>
        <label class="plan-option"><input type="radio" name="every" value="year"${every === 'year' ? ' checked' : ''} /><span><strong>${money(year)} a year</strong><span class="muted"> Two months free</span></span></label></fieldset>
        <p class="muted small">Unlimited boards and client onboardings, automations, intake forms, forecasts, full history and ${size(5 * 1024 ** 3)} of files. One price, however many people you add. In Canadian dollars, plus any tax. <a href="/pricing" target="_blank" rel="noopener">Compare plans</a></p>` : ''}
      <div class="comment-actions">
        ${!paying && !plan.pro && !plan.trialUsed ? `<button type="button" class="btn btn-primary" data-trial>Start free trial</button><button type="button" class="btn btn-ghost" data-pay>Continue to payment</button>`
    : !paying ? '<button type="button" class="btn btn-primary" data-pay>Continue to payment</button>' : ''}
        ${plan.hasBilling ? `<button type="button" class="btn ${plan.status === 'past_due' ? 'btn-primary' : 'btn-ghost'}" data-manage>${paying ? 'Manage plan' : 'Receipts'}</button>` : ''}
      </div>${paying ? '<p class="muted small">Change your card, get receipts or cancel. It opens on Stripe, which handles our payments.</p>' : ''}`;
  }

  box.addEventListener('change', (e) => { if (e.target.name === 'every') every = e.target.value; });
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    b.disabled = true;
    try {
      if ('trial' in b.dataset) {
        plan = await api('POST', 'trial');
        draw();
        toast(`You have Pro for ${plural(plan.trialDays, 'day')}.`);
      } else {
        const { url } = 'pay' in b.dataset ? await api('POST', 'checkout', { every }) : await api('POST', 'portal');
        location.href = url;
      }
    } catch (err) { toast(err.message, true); }
    b.disabled = false;
  });
  // Coming back with the browser's Back button.
  window.addEventListener('pageshow', (e) => { if (e.persisted && plan) { draw(); show(); } });

  async function show() {
    try {
      const data = await api('GET', 'plan');
      if (!data.on) return;
      plan = data;
      draw();
      $('#plan-card').hidden = false;
      if (new URLSearchParams(location.search).has('paid')) {
        history.replaceState(null, '', '/dashboard#settings');
        toast(plan.why === 'paid' ? 'Thank you. You\'re on Pro.' : 'Thank you. Your payment is still being confirmed. Check back in a minute.');
      }
    } catch (err) {
      if (err.status === 401) return;
      box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
      $('#plan-card').hidden = false;
    }
  }
  window.OB.watch({ settings: show });
})();
