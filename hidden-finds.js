/* Hidden finds: things hiding around the site for the Colouring Book and
   the Stamp Book (Byron, 2 Dec 2026). The daily sticker moved to the front
   page on 2 Dec (daily-sticker.js): it shows plainly, free for the first 20,
   then 50 cents. What hides here now is the BONUS sticker, once a day, a
   different stamp from the daily one, and everyone who finds it gets one.
   The colouring page still hides here too, one every three days. The same
   find for everyone that day, on Byron's day (UTC-5 fixed). Day 1 is
   2 Dec 2026: Derp Cat Patch on shop.html, Colour Me on colour-me.html.
   The bonus cycles through data/stamps.json in order (27 days); the page
   cycles through data/colouring-pages.json (3 days each, 9-day cycle).
   Duplicates stack: finding the same item again on a later day adds a
   second copy and celebrates again. One find per day per item: an item
   already found today does not show again until tomorrow. No points for
   finding, ever.
   Any page that loads this script shows today's finds listed for it in
   data/hidden-finds.json. Tapping a find adds it to the member's book.
   Not logged in yet? The find is saved and the member goes to log in
   first, then comes back and the find goes straight in — never a dead
   button. */
(function () {
  var BOOK_PAGE = { stamp: 'stamp-book.html', colouring: 'colouring-book.html' };
  var BOOK_NAME = { stamp: 'Stamp Book', colouring: 'Colouring Book' };
  var PENDING_KEY = 'horde_pending_find';

  function thisPage() {
    var p = location.pathname || '';
    return p.slice(p.lastIndexOf('/') + 1) || 'index.html';
  }
  function loggedIn() {
    return !!(window.HordeBooks && HordeBooks.profileNo());
  }
  function toast(html) {
    var t = document.getElementById('hf-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'hf-toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.innerHTML = html + ' <button type="button" id="hf-toast-x" aria-label="Close">×</button>';
    t.hidden = false;
    var x = document.getElementById('hf-toast-x');
    if (x) x.addEventListener('click', function () { t.hidden = true; });
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.hidden = true; }, 8000);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function closeCelebration() {
    var old = document.getElementById('hf-celebrate');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    document.removeEventListener('keydown', onCelebrateKey);
    if (document.body) document.body.style.overflow = '';
  }
  function onCelebrateKey(e) {
    if (e && e.key === 'Escape') closeCelebration();
  }
  function burstConfetti(overlay) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var colors = ['#a31621', '#c22a2a', '#e8b64c', '#e6e1da', '#ffffff'];
    for (var i = 0; i < 42; i++) {
      var p = document.createElement('span');
      p.className = 'hf-confetti';
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', (Math.random() * 90 - 45).toFixed(1) + 'vw');
      p.style.setProperty('--dy', (Math.random() * 85 - 30).toFixed(1) + 'vh');
      p.style.setProperty('--rot', (Math.random() * 1080 - 540).toFixed(0) + 'deg');
      p.style.setProperty('--dur', (0.7 + Math.random() * 0.6).toFixed(2) + 's');
      p.style.setProperty('--delay', (Math.random() * 0.15).toFixed(2) + 's');
      if (Math.random() < 0.3) p.style.borderRadius = '50%';
      overlay.appendChild(p);
    }
    setTimeout(function () {
      var pcs = overlay.querySelectorAll('.hf-confetti');
      for (var j = 0; j < pcs.length; j++) pcs[j].remove();
    }, 1800);
  }
  /* Big centre-page win moment. Full-screen dim, card pops in, the item
     scales in, heading cheers, confetti bursts behind the card. Dismiss
     with the ×, "Keep looking", tapping the dim, or Escape. Focus lands
     on "See my book". count is how many copies the member now has of
     this item; a repeat find says so out loud. */
  function showCelebration(find, count) {
    closeCelebration();
    var book = BOOK_PAGE[find.kind] || 'stamp-book.html';
    var name = BOOK_NAME[find.kind] || 'book';
    var overlay = document.createElement('div');
    overlay.className = 'hf-celebrate';
    overlay.id = 'hf-celebrate';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'You found it');
    var again = (count && count > 1)
      ? '<p class="hf-celebrate-again">You now have ' + count + ' of these.</p>' : '';
    overlay.innerHTML =
      '<div class="hf-celebrate-card">' +
        '<button type="button" class="hf-celebrate-x" aria-label="Close">×</button>' +
        '<h2>YOU FOUND IT!</h2>' +
        '<img class="hf-celebrate-img" src="' + esc(find.img) + '" alt="' + esc(find.title) + '">' +
        '<p class="hf-celebrate-name">' + esc(find.title) + '</p>' +
        '<p class="hf-celebrate-book">Added to your ' + esc(name) + '.</p>' +
        again +
        '<div class="btn-row">' +
          '<a class="btn" href="' + book + '">See my book</a>' +
          '<button type="button" class="btn ghost hf-celebrate-keep">Keep looking</button>' +
        '</div>' +
      '</div>';
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeCelebration();
    });
    var x = overlay.querySelector('.hf-celebrate-x');
    if (x) x.addEventListener('click', closeCelebration);
    var keep = overlay.querySelector('.hf-celebrate-keep');
    if (keep) keep.addEventListener('click', closeCelebration);
    document.body.appendChild(overlay);
    if (document.body) document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onCelebrateKey);
    burstConfetti(overlay);
    var go = overlay.querySelector('.btn');
    if (go && go.focus) go.focus();
  }
  function collectFind(find) {
    if (!window.HordeBooks) return;
    var today = HordeBooks.byronDay().dateStr;
    if (HordeBooks.collectedOn(find.kind, find.id, today)) {
      var book = BOOK_PAGE[find.kind] || 'stamp-book.html';
      var name = BOOK_NAME[find.kind] || 'book';
      toast('<strong>' + esc(find.title) + '</strong> is already found today. ' +
        'Come back tomorrow for a new one — or check your <a href="' + book + '">' + name + '</a>.');
      return;
    }
    var count = HordeBooks.collect(find.kind, find.id, today);
    showCelebration(find, count);
  }
  function onFindTap(find, btn) {
    if (loggedIn()) {
      collectFind(find);
      if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
      return;
    }
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(find)); } catch (e) {}
    location.href = 'login.html?next=' + encodeURIComponent(thisPage() + location.search);
  }
  function showFind(find) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hf-find' + (find.pos === 'bottom-right' ? ' hf-right' : ' hf-left');
    btn.setAttribute('aria-label', 'Something is hiding here. Tap it.');
    btn.title = 'Something is hiding here — tap it';
    var img = document.createElement('img');
    img.src = find.img;
    img.alt = '';
    btn.appendChild(img);
    btn.addEventListener('click', function () { onFindTap(find, btn); });
    document.body.appendChild(btn);
  }
  function takePending() {
    var raw = null;
    try { raw = sessionStorage.getItem(PENDING_KEY); } catch (e) {}
    if (!raw || !loggedIn()) return;
    var find = null;
    try { find = JSON.parse(raw); } catch (e) {}
    if (!find || !find.id || !find.kind) return;
    try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
    collectFind(find);
  }
  /* Today's item for a slot kind. The shop stamp slot is the BONUS sticker
     now (Byron, 2 Dec): 13 ahead of the daily one in the cycle, so it is
     always a different stamp; if it ever lands on the daily one, step one
     further. Pages change every 3 days, starting with Colour Me. If a
     catalog fails to load, fall back to the slot's embedded day-1 item. */
  function todaysItem(kind, catalog, fallback, dayIndex, dailyId) {
    if (catalog && catalog.length) {
      if (kind === 'stamp') {
        var i = (dayIndex + 8 + 13) % catalog.length;
        var s = catalog[i];
        if (s && s.id === dailyId) s = catalog[(i + 1) % catalog.length];
        if (s && s.id) return { id: s.id, img: s.img, title: s.title, kind: 'stamp' };
      } else {
        var p = catalog[Math.floor(dayIndex / 3) % catalog.length];
        if (p && p.id) return { id: p.id, img: p.img, title: p.title, kind: 'colouring' };
      }
    }
    return fallback;
  }
  function fetchJson(url) {
    return fetch(url).then(function (r) { return r.json(); }).catch(function () { return null; });
  }
  function init() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
      return;
    }
    takePending();
    var day = window.HordeBooks ? HordeBooks.byronDay() : { dateStr: '', dayIndex: 0 };
    Promise.all([
      fetchJson('data/hidden-finds.json'),
      fetchJson('data/stamps.json'),
      fetchJson('data/colouring-pages.json'),
      fetchJson('data/daily-sticker.json')
    ]).then(function (results) {
      var cfg = results[0];
      var stamps = (results[1] && results[1].stamps) || [];
      var pages = (results[2] && results[2].pages) || [];
      var dailyId = (results[3] && results[3].sticker_id) || null;
      if (!cfg || !Array.isArray(cfg.slots)) return;
      var page = thisPage();
      cfg.slots.forEach(function (slot) {
        if (!slot || slot.page !== page || !slot.kind) return;
        var catalog = (slot.kind === 'stamp') ? stamps : pages;
        var find = todaysItem(slot.kind, catalog, slot.fallback, day.dayIndex, dailyId);
        if (!find || !find.id) return;
        find.page = slot.page;
        find.pos = slot.pos || 'bottom-left';
        /* One find per day: already found today's, it stays hidden until
           tomorrow. Logged-out visitors always see it (they cannot have
           found it yet on this device as a member). */
        if (loggedIn() && window.HordeBooks &&
            HordeBooks.collectedOn(find.kind, find.id, day.dateStr)) return;
        showFind(find);
      });
    }).catch(function () {});
  }
  init();
})();
