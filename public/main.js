/* ═══════════════════════════════════════════════════════════
   ONBOARD — Public site
   ═══════════════════════════════════════════════════════════ */

/* Signed-in visitors get a link to their dashboard instead of "Sign up".
   This is only a hint; the dashboard itself checks the session. */
try {
  if (localStorage.getItem('onboard-signed-in')) {
    document.querySelectorAll('[data-signed-in]').forEach((el) => { el.hidden = false; });
    document.querySelectorAll('[data-signed-out]').forEach((el) => { el.hidden = true; });
  }
} catch { /* storage is blocked */ }

/* Nav */
const nav = document.getElementById('nav');
const menu = document.getElementById('menu');
const menuBtn = document.getElementById('menu-btn');
const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();
function setMenu(open) {
  menu.classList.toggle('open', open);
  menuBtn.setAttribute('aria-expanded', open);
}
menuBtn.addEventListener('click', () => setMenu(!menu.classList.contains('open')));
menu.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.classList.contains('open')) { setMenu(false); menuBtn.focus(); }
});

/* Demo: two screens showing the same cards. Moving one moves the other. */
(() => {
  const names = ['To do', 'Doing', 'Done'];
  const cards = [['Launch post', 'Press kit', 'Welcome emails'], ['Fix signup bug', 'Pricing copy'], ['Buy domain']];
  const screens = [...document.querySelectorAll('[data-screen]')];
  const note = document.getElementById('demo-note');
  const people = { alice: 'Alice', ben: 'Ben' };
  let timer;

  const lists = screen => [...screen.querySelectorAll('ul')];
  function draw(screen, arrived) {
    lists(screen).forEach((ul, i) => {
      ul.replaceChildren(...cards[i].map((title) => {
        const li = document.createElement('li');
        li.className = `mini-card${title === arrived ? ' arrived' : ''}`;
        li.textContent = title;
        return li;
      }));
    });
  }

  function move(title, to, position, by) {
    cards.forEach((c) => { const i = c.indexOf(title); if (i > -1) c.splice(i, 1); });
    cards[to].splice(position, 0, title);
    note.textContent = `${people[by.dataset.screen]} moved “${title}” to ${names[to]}.`;
    setTimeout(() => screens.filter(s => s !== by).forEach(s => draw(s, title)), 450);
  }

  screens.forEach((screen) => {
    screen.querySelector('.mini').innerHTML = names.map(n => `<div class="mini-col"><p>${n}</p><ul></ul></div>`).join('');
    draw(screen);
    if (!window.Sortable) return;
    lists(screen).forEach(ul => new window.Sortable(ul, {
      group: screen.dataset.screen, animation: 150, ghostClass: 'ghost', delay: 120, delayOnTouchOnly: true,
      onStart: () => clearInterval(timer),
      onEnd: (e) => {
        if (e.from !== e.to || e.oldIndex !== e.newIndex) move(e.item.textContent, lists(screen).indexOf(e.to), e.newIndex, screen);
      },
    }));
  });

  // Until someone takes over, move a card now and then while the demo is in view.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const script = [['Launch post', 1, 0, 0], ['Fix signup bug', 2, 0, 1], ['Press kit', 1, 1, 0], ['Launch post', 2, 0, 1], ['Fix signup bug', 1, 0, 0], ['Press kit', 0, 0, 1], ['Launch post', 0, 0, 0]];
  let step = 0;
  let touched = false;
  const demo = document.getElementById('demo');
  demo.addEventListener('pointerdown', () => { touched = true; clearInterval(timer); });
  new IntersectionObserver(([entry]) => {
    clearInterval(timer);
    if (!entry.isIntersecting || touched) return;
    timer = setInterval(() => {
      const [title, to, position, who] = script[step++ % script.length];
      const by = screens[who];
      move(title, to, position, by);
      draw(by, title);
    }, 3600);
  }, { threshold: 0.35 }).observe(demo);
})();
