/* Light and dark mode, shared by the site and the dashboard. Loaded in <head>
   so the right colours are there from the first paint. Follows the device
   until someone uses the switch, then remembers their choice. */
(() => {
  const KEY = 'onboard-theme';
  const device = matchMedia('(prefers-color-scheme: dark)');
  const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

  function apply() {
    const choice = saved();
    const dark = choice ? choice === 'dark' : device.matches;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
      b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    });
  }

  apply();
  document.addEventListener('DOMContentLoaded', apply);
  device.addEventListener('change', apply);
  window.addEventListener('storage', (e) => { if (e.key === KEY) apply(); }); // other open tabs
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-theme-toggle]')) return;
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch { /* the choice lasts for this page only */ }
    apply();
    document.documentElement.dataset.theme = next;
  });
})();
