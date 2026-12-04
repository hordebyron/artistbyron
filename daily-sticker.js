/* Daily sticker claim: the non-crypto door to each drop (Byron, 2 Dec 2026, sketch).
   Same picture as the crypto NFT. Free for the first 20 collectors only,
   only ever 20 free of each one, then 50 cents CAD after 72 hours.
   Lives on sticker-drops.html (not the front page). The 20 and the 24 hours are
   enforced on the server (daily-sticker-claim edge function +
   daily_sticker_claims table), never here: this file shows the count and
   the timer, and asks the function to claim. The sticker changes when a
   new crypto drop launches (data/daily-sticker.json, same pic as the drop).
   A sticker also hides somewhere on the site every day. Find it once a day.
   No points for claiming, ever — the sticker is the reward. */
(function () {
  var FN = 'https://tuzzavnacfzveucwhdeq.supabase.co/functions/v1/daily-sticker-claim';
  var APIKEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';

  function el(id) { return document.getElementById(id); }
  function token() {
    try {
      var s = JSON.parse(localStorage.getItem('horde_session') || 'null');
      return (s && s.token) ? s.token : null;
    } catch (e) { return null; }
  }
  function loggedIn() { return !!token(); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* Artwork description: Info + Medium, same as the crypto side. Punctuate
     the join so an Info with no full stop still reads as two sentences. */
  function descText(o) {
    var info = (o && o.info) || '', med = (o && o.medium) || '';
    if (info && med) return info + (/[.!?]$/.test(info) ? ' ' : '. ') + med + '.';
    return info || med;
  }
  function fetchJson(url) {
    return fetch(url).then(function (r) { return r.json(); }).catch(function () { return null; });
  }
  function callFn(body) {
    return fetch(FN, {
      method: 'POST',
      headers: {
        apikey: APIKEY,
        Authorization: 'Bearer ' + APIKEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).catch(function () { return null; });
  }

  var cfg = null;   /* { date, sticker_id, title, img, launched_at, info, medium } from data/daily-sticker.json */
  var st = null;    /* status from the function */
  var busy = false;
  var timerId = null;

  function setCount(html) { var c = el('ds-count'); if (c) c.innerHTML = html; }
  function setNote(html) { var n = el('ds-note'); if (n) n.innerHTML = html; }
  function setTimer(html) { var t = el('ds-timer'); if (t) t.innerHTML = html; }
  function albumLink() { return '<a class="btn ghost" href="#collection">My sticker album</a>'; }

  /* The free window ends 72 hours after launch. The server is the authority
     (st.free_ends_at); the config's launched_at is the fallback, so the
     timer still shows before the function is re-deployed with the gate. */
  function freeEndsAt() {
    if (st && st.free_ends_at) {
      var t = Date.parse(st.free_ends_at);
      if (!isNaN(t)) return t;
    }
    if (cfg && cfg.launched_at) {
      var t2 = Date.parse(cfg.launched_at);
      if (!isNaN(t2)) return t2 + 72 * 3600 * 1000;
    }
    return null;
  }
  function fmtLeft(ms) {
    if (ms <= 0) return '0S';
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600); s -= h * 3600;
    var m = Math.floor(s / 60); s -= m * 60;
    return h + 'H ' + m + 'M ' + s + 'S';
  }
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }
  function startTimer() {
    stopTimer();
    var end = freeEndsAt();
    if (!end) { setTimer(''); return; }
    if (end <= Date.now()) { setTimer('FREE ENDED'); return; }
    function tick() {
      var left = end - Date.now();
      if (left <= 0) { stopTimer(); setTimer('FREE ENDED'); return; }
      setTimer('FREE ENDS IN ' + fmtLeft(left));
    }
    tick();
    timerId = setInterval(tick, 1000);
  }

  function render() {
    var actions = el('ds-actions');
    if (!actions) return;
    if (!st || !cfg) {
      setCount('Counting today\u2019s free ones\u2026');
      setTimer('');
      actions.innerHTML = '<button class="btn" type="button" disabled>Checking\u2026</button> ' + albumLink();
      return;
    }
    var img = el('ds-img');
    if (img && cfg.img) { img.src = cfg.img; img.alt = (cfg.title || st.title || 'Today\u2019s sticker') + ' sticker'; }
    var title = el('ds-title');
    if (title) title.textContent = cfg.title || st.title || 'Today\u2019s sticker';
    /* The card shows the artwork's description (Info + Medium, same as the
       crypto side), not the pricing line. Pricing stays in the small note. */
    var words = el('ds-words');
    if (words) {
      var desc = descText(cfg);
      if (desc) words.textContent = desc;
    }
    if (st.owned) {
      stopTimer(); setTimer('');
      setCount('You got this sticker');
      setNote('It\u2019s in your sticker album below. A sticker hides somewhere on the site every day too. Find it once a day.');
      actions.innerHTML = '<a class="btn" href="#collection">See it in your album</a>';
      return;
    }
    var freeClosed = (st.free_open === false);
    if (st.sold_out || freeClosed) {
      stopTimer(); setTimer('');
      if (st.sold_out) setCount('All 20 free ones are gone');
      else setCount('The free 72 hours are up');
      setNote('This sticker is 50\u00a2 now. A sticker hides somewhere on the site every day too. Find it once a day.');
      if (loggedIn()) {
        actions.innerHTML = '<button class="btn" type="button" id="ds-buy">Buy it for 50\u00a2</button> ' + albumLink();
        var buy = el('ds-buy');
        if (buy) buy.addEventListener('click', onBuy);
      } else {
        actions.innerHTML = '<a class="btn" href="login.html?next=sticker-drops.html">Log in to buy it for 50\u00a2</a> ' + albumLink();
      }
      return;
    }
    setCount('<b>' + st.remaining + '</b> of 20 free left');
    setNote('Free for the first 20, then 50\u00a2 after 72 hours. A sticker hides somewhere on the site every day too. Find it once a day.');
    startTimer();
    if (loggedIn()) {
      actions.innerHTML = '<button class="btn" type="button" id="ds-claim">Claim your free sticker</button> ' + albumLink();
      var claim = el('ds-claim');
      if (claim) claim.addEventListener('click', onClaim);
    } else {
      actions.innerHTML = '<a class="btn" href="login.html?next=sticker-drops.html">Log in to claim</a> ' + albumLink();
    }
  }
  function renderError() {
    stopTimer(); setTimer('');
    setCount('Counter is waking up');
    setNote('Couldn\u2019t reach the sticker counter just now. The sticker is still there — try again in a bit.');
    var actions = el('ds-actions');
    if (actions) {
      actions.innerHTML = '<button class="btn" type="button" id="ds-retry">Try again</button> ' + albumLink();
      var retry = el('ds-retry');
      if (retry) retry.addEventListener('click', load);
    }
  }

  function onClaim() {
    if (busy || !loggedIn() || !st || !cfg) return;
    busy = true;
    var btn = el('ds-claim');
    if (btn) { btn.disabled = true; btn.textContent = 'Claiming\u2026'; }
    callFn({ action: 'claim', token: token() }).then(function (r) {
      busy = false;
      if (!r) { renderError(); return; }
      if (r.error === 'sold_out' || r.error === 'free_window_ended') { load(); return; }
      if (r.error) { setNote(esc(r.error)); if (btn) { btn.disabled = false; btn.textContent = 'Claim your free sticker'; } return; }
      if (window.HordeBooks) HordeBooks.collect('stamp', cfg.sticker_id, cfg.date);
      st.owned = true;
      st.kind = 'free';
      render();
    });
  }
  function onBuy() {
    if (busy || !loggedIn()) return;
    busy = true;
    var btn = el('ds-buy');
    if (btn) { btn.disabled = true; btn.textContent = 'Opening checkout\u2026'; }
    callFn({ action: 'create-checkout', token: token() }).then(function (r) {
      busy = false;
      if (!r) { renderError(); return; }
      if (r.already) { st.owned = true; render(); return; }
      if (r.error === 'payments_not_ready') {
        setNote('The 50\u00a2 checkout isn\u2019t wired up yet — come back soon.');
        if (btn) { btn.disabled = false; btn.textContent = 'Buy it for 50\u00a2'; }
        return;
      }
      if (r.error || !r.url) {
        setNote('Couldn\u2019t open checkout just now. Try again in a bit.');
        if (btn) { btn.disabled = false; btn.textContent = 'Buy it for 50\u00a2'; }
        return;
      }
      location.href = r.url;
    });
  }
  function checkPaidReturn() {
    var m = /[?&]sticker_paid=(cs_[A-Za-z0-9_]+)/.exec(location.search || '');
    if (!m || !loggedIn()) return;
    var sid = m[1];
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    setNote('Checking your payment\u2026');
    callFn({ action: 'verify-checkout', token: token(), session_id: sid }).then(function (r) {
      if (!r) { renderError(); return; }
      if (r.error) { setNote(esc(r.error)); return; }
      /* The payment names its own sticker (current or past). Collect that
         one, not today's. A past sticker lands in the album below, so the
         page reloads to show it; the current one just flips the card. */
      var gotId = r.sticker_id || (cfg && cfg.sticker_id);
      var gotDate = r.claim_date || (cfg && cfg.date);
      if (gotId && window.HordeBooks) HordeBooks.collect('stamp', gotId, gotDate);
      if (cfg && gotId === cfg.sticker_id) {
        if (st) { st.owned = true; st.kind = r.kind || 'paid'; }
        render();
      } else {
        location.reload();
      }
    });
  }

  function load() {
    render();
    Promise.all([
      fetchJson('data/daily-sticker.json'),
      callFn({ action: 'status', token: token() || '' })
    ]).then(function (results) {
      cfg = results[0];
      st = results[1];
      if (!st || typeof st.remaining !== 'number') { renderError(); return; }
      if (!cfg || !cfg.sticker_id) {
        cfg = { date: st.date, sticker_id: st.sticker_id, title: st.title, img: null };
      }
      render();
      checkPaidReturn();
    }).catch(function () { renderError(); });
  }
  load();
})();
