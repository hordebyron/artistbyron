/* Hidden finds: things hiding around the site for the Colouring Book and
   the Stamp Book (Byron, 2 Dec 2026). Any page that loads this script shows
   the finds listed for it in data/hidden-finds.json. Tapping a find adds it
   to the member's book. Not logged in yet? The find is saved and the member
   goes to log in first, then comes back and the find goes straight in —
   never a dead button. */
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
  function collectFind(find) {
    if (!window.HordeBooks) return;
    var fresh = HordeBooks.collect(find.kind, find.id);
    var book = BOOK_PAGE[find.kind] || 'stamp-book.html';
    var name = BOOK_NAME[find.kind] || 'book';
    if (fresh) {
      toast('You found <strong>' + esc(find.title) + '</strong>! It is in your ' +
        '<a href="' + book + '">' + name + '</a>.');
    } else {
      toast('<strong>' + esc(find.title) + '</strong> is already in your ' +
        '<a href="' + book + '">' + name + '</a>.');
    }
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
  function init() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
      return;
    }
    takePending();
    fetch('data/hidden-finds.json').then(function (r) { return r.json(); }).then(function (cfg) {
      if (!cfg || !Array.isArray(cfg.finds)) return;
      var page = thisPage();
      cfg.finds.forEach(function (find) {
        if (!find || find.page !== page || !find.id || !find.kind) return;
        if (window.HordeBooks && HordeBooks.has(find.kind, find.id)) return;
        showFind(find);
      });
    }).catch(function () {});
  }
  init();
})();
