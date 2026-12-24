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
const menu = document.getElementById('menu');
const menuBtn = document.getElementById('menu-btn');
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
  const note = document.getElementById('sync-note');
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
  const demo = document.getElementById('board');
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

/* Demo: a new teammate's page. Each moment in the story has the board as it was. */
(() => {
  const names = ['To do', 'Doing', 'Done'];
  const story = [
    ['6 weeks ago', 'Alice made this board', [['Site design', 'Buy domain', 'Signup page'], [], []], []],
    ['4 weeks ago', 'The team finished 2 cards in a week', [['Press kit', 'Release notes'], ['Site design'], ['Buy domain', 'Signup page']], ['Buy domain', 'Signup page']],
    ['2 weeks ago', 'Priya, the client, approved “Site design”', [['Press kit', 'Release notes', 'Help page'], ['Landing page', 'Pricing copy'], ['Site design', 'Buy domain', 'Signup page']], ['Site design']],
    ['Monday', 'Ben moved “Press kit” to Friday, waiting on photos', [['Press kit', 'Release notes', 'Launch post', 'Help page'], ['Landing page', 'Pricing copy'], ['Site design', 'Buy domain', 'Signup page']], ['Press kit']],
    ['Today', 'Devon joined, with “Release notes” to start on', [['Release notes', 'Press kit', 'Launch post', 'Help page'], ['Landing page', 'Pricing copy'], ['Site design', 'Buy domain', 'Signup page']], ['Release notes']],
  ];
  const demo = document.getElementById('demo');
  const list = document.getElementById('demo-story');
  const board = document.getElementById('demo-board');
  const note = document.getElementById('demo-note');
  const ticks = document.getElementById('demo-list');
  let at = story.length - 1;
  let timer;

  const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text });
  if (!list) return; // only the homepage has it
  list.append(...story.map(([when, what]) => {
    const li = document.createElement('li');
    const button = make('button', '', '');
    button.type = 'button';
    button.append(make('span', '', when), make('span', '', what));
    li.append(button);
    return li;
  }));

  function show(i) {
    at = i;
    const [when, , columns, touched] = story[i];
    [...list.children].forEach((li, n) => { if (n === i) li.firstChild.setAttribute('aria-current', 'true'); else li.firstChild.removeAttribute('aria-current'); });
    document.getElementById('demo-when').textContent = when;
    board.replaceChildren(...columns.map((cards, n) => {
      const column = make('div', 'mini-col', '');
      const ul = make('ul', '', '');
      ul.append(...cards.map(title => make('li', `mini-card${touched.includes(title) ? ' touched' : ''}`, title)));
      column.append(make('p', '', names[n]), ul);
      return column;
    }));
  }
  show(at);

  const stop = () => { stopped = true; clearInterval(timer); };
  let stopped = matchMedia('(prefers-reduced-motion: reduce)').matches;
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    stop();
    show([...list.children].indexOf(li));
    note.textContent = `The board as it was: ${story[at][0].toLowerCase()}.`;
  });
  ticks.addEventListener('change', () => {
    stop();
    const left = ticks.querySelectorAll('input:not(:checked)').length;
    note.textContent = left ? `${left} left on Devon's list.` : 'All done. Alice gets a message to say so.';
  });
  demo.addEventListener('focusin', stop);

  // Until someone takes over, play the story while it's in view.
  new IntersectionObserver(([entry]) => {
    clearInterval(timer);
    if (entry.isIntersecting && !stopped) timer = setInterval(() => show((at + 1) % story.length), 2800);
  }, { threshold: 0.3 }).observe(demo);
})();
