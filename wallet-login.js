/* Horde wallet login, shared by login.html and the free-claim pages.
   Rebuilt clean 3 Dec 2026 (v4) after five patches on the old build
   all failed the same way: the page lost the fresh session between
   the wallet sign-in and the claim. The fix is structural, not a
   patch: this helper returns the session as a value, and the caller
   passes that value straight into the claim. Nothing is re-read from
   storage, nothing is nulled by a 401 handler, nothing depends on a
   reload or a sessionStorage flag. See ~/workspace/horde/security-fixes/wallet-login/.

   The proof is a speck of dust, not a signature: WharfKit 4.0.2 has
   no signArbitrary, so the member sends 0.0001 WAX (or 1 drop of XRP)
   to one of Muse's wallets with the login code as the memo. The
   server reads the chain and mints a 30-day session for the profile
   that holds that wallet. Same session as the email login.

   window.HordeWalletLogin = {
     loginWax(onStatus)            -> Promise<session> (one tap, WharfKit)
     loginXrp(onStatus)            -> Promise<session> (Xaman QR, sender found)
     loginXrp(address, onStatus)   -> Promise<session> (legacy bound wallet)
     saveSession(session)          -> saves horde_session + horde_profile
     walletLoginCall(body)         -> raw call to the wallet-login function
   }
   A session is { token, profile_no, name, profile, wallet, chain }.
   onStatus(text) is called with plain words for the page to show.
   Every failure throws an Error with a plain message.

   Loading popup (Byron, 3 Dec 2026): while the wallet proof is
   travelling, a centred popup says what is happening, so the wait
   is not a dead screen. It shows the same status words the page
   shows, plus "The zombies are a bit slow today." "Hide this box"
   only hides the box; the sign in keeps going and the page status
   line keeps updating. */

(function () {
  var WALLET_FN = 'https://tuzzavnacfzveucwhdeq.supabase.co/functions/v1/wallet-login';
  var SB_KEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';
  var WAX_CHAIN_ID = '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4';
  var WAX_RPC = 'https://wax.greymass.com';
  var POLL_EVERY_MS = 4000;
  var POLL_TRIES = 60; /* 4 minutes, same as the profile link watch */
  /* Fail fast (30 Dec 2026, Sasha's XRP sign-in sat a minute on
     "Still loading"): no fetch and no wallet wait may hang forever.
     A promise that never settles is a dead button with no error. */
  var FETCH_TIMEOUT_MS = 12000;
  var WALLET_TIMEOUT_MS = 120000;
  var cancelRequested = false;
  function testOverride(name, fallback) {
    try { var v = Number(window[name]); return v > 0 ? v : fallback; } catch (e) { return fallback; }
  }

  function walletLoginCall(body) {
    var ctrl = null;
    try { ctrl = new AbortController(); } catch (e) {}
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, testOverride('__HORDE_WALLET_TIMEOUT_MS', FETCH_TIMEOUT_MS)) : null;
    return fetch(WALLET_FN, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (timer) clearTimeout(timer);
      return j;
    }, function (e) {
      if (timer) clearTimeout(timer);
      throw new Error('The sign-in service did not answer in time. Check your connection, then try again.');
    });
  }

  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  /* Sleep that wakes at once when the member taps Cancel. */
  async function sleepOrCancel(ms) {
    var left = ms;
    while (left > 0) {
      if (cancelRequested) return;
      var step = Math.min(250, left);
      await sleep(step);
      left -= step;
    }
  }
  function withTimeout(promise, ms, message) {
    return Promise.race([
      promise,
      sleep(ms).then(function () { throw new Error(message); })
    ]);
  }

  /* --- Loading popup: one centred box while the proof travels. --- */
  var popupEl = null;
  var popupStatusEl = null;
  var popupQrEl = null;
  function ensurePopup() {
    if (popupEl) return popupEl;
    var overlay = document.createElement('div');
    overlay.id = 'horde-wallet-popup';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.75);padding:16px;box-sizing:border-box;';
    var card = document.createElement('div');
    card.style.cssText = 'background:#14141b;border:1px solid #33333f;border-radius:12px;padding:24px 22px;max-width:340px;width:100%;text-align:center;color:#fff;font-family:inherit;box-sizing:border-box;';
    var title = document.createElement('p');
    title.textContent = 'Signing you in';
    title.style.cssText = 'font-weight:700;font-size:1.15rem;margin:0 0 8px;';
    popupStatusEl = document.createElement('p');
    popupStatusEl.id = 'horde-wallet-popup-status';
    popupStatusEl.textContent = 'Waiting for the chain…';
    popupStatusEl.style.cssText = 'margin:0 0 10px;color:#e8e8ee;white-space:pre-line;word-break:break-all;';
    var zombies = document.createElement('p');
    zombies.textContent = 'The zombies are a bit slow today. Give it a few seconds.';
    zombies.style.cssText = 'margin:0 0 14px;color:#b9b9c4;font-size:0.9rem;';
    var hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.textContent = 'Hide this box';
    hideBtn.style.cssText = 'background:#c1272d;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:1rem;cursor:pointer;';
    hideBtn.addEventListener('click', function () { hidePopup(); });
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'horde-wallet-popup-cancel';
    cancelBtn.textContent = 'Cancel sign-in';
    cancelBtn.style.cssText = 'background:transparent;color:#b9b9c4;border:1px solid #33333f;border-radius:8px;padding:10px 18px;font-size:1rem;cursor:pointer;margin-left:8px;';
    cancelBtn.addEventListener('click', function () { cancelRequested = true; hidePopup(); });
    popupQrEl = document.createElement('div');
    popupQrEl.id = 'horde-wallet-popup-qr';
    card.appendChild(title);
    card.appendChild(popupStatusEl);
    card.appendChild(popupQrEl);
    card.appendChild(zombies);
    card.appendChild(hideBtn);
    card.appendChild(cancelBtn);
    overlay.appendChild(card);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) hidePopup(); });
    document.body.appendChild(overlay);
    popupEl = overlay;
    return overlay;
  }
  function showPopup(text) {
    try {
      ensurePopup();
      if (text && popupStatusEl) popupStatusEl.textContent = text;
      popupEl.style.display = 'flex';
    } catch (e) { /* popup is a nicety, never break the login */ }
  }
  function updatePopup(text) {
    try { if (popupEl && text && popupStatusEl) popupStatusEl.textContent = text; } catch (e) {}
  }
  function hidePopup() {
    try { if (popupEl) popupEl.style.display = 'none'; } catch (e) {}
  }


  /* --- Xaman QR dust (Byron, 30 Dec 2026): scan or tap instead of
     copying address and amount by hand. Xaman drops the memo param
     and its review screen has no memo field (Sasha + Byron scans,
     30 Dec), so the code rides as the destination tag instead: a
     number derived from the nonce, same derivation on the server.
     Memo stays in the link as a harmless extra for other wallets. */
  function xrpTagForNonce(nonce) {
    var h = 2166136261, str = String(nonce || '').toUpperCase();
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) || 1;
  }
  function xrpDustUri(sendTo, nonce) {
    return 'https://xaman.app/detect/request:' + encodeURIComponent(sendTo) +
      '?amount=0.000001&dt=' + xrpTagForNonce(nonce) + '&memo=' + encodeURIComponent(nonce);
  }
  var qrLibPromise = null;
  function loadQrLib() {
    if (typeof window.qrcode === 'function') return Promise.resolve();
    if (!qrLibPromise) {
      qrLibPromise = new Promise(function (resolve, reject) {
        var sc = document.createElement('script');
        sc.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
        sc.integrity = 'sha384-lQXOAyZwHXE55JFyrOMB7nY2Wv+m5ZWNtJcHrd1rceRQXAYNLak8ukN5TjBTcIwz';
        sc.crossOrigin = 'anonymous';
        sc.onload = resolve; sc.onerror = reject;
        document.head.appendChild(sc);
      });
    }
    return qrLibPromise;
  }
  function renderXrpDust(el, sendTo, nonce) {
    if (!el || !sendTo || !nonce) return;
    var uri = xrpDustUri(sendTo, nonce);
    el.innerHTML = '';
    var cap = document.createElement('p');
    cap.textContent = 'Scan with Xaman, or tap Open in Xaman on your phone. Amount, address and destination tag ' + xrpTagForNonce(nonce) + ' are filled in. In Xaman tap the XRP row under Pay with (not a token), check the destination tag shows, then slide. No memo needed.';
    cap.style.cssText = 'margin:8px 0;font-size:0.9rem;';
    el.appendChild(cap);
    var linkP = document.createElement('p');
    var a = document.createElement('a');
    a.href = uri; a.textContent = 'Open in Xaman';
    a.className = 'btn';
    a.style.cssText = 'display:inline-block;background:#c1272d;color:#fff;border-radius:8px;padding:10px 18px;text-decoration:none;';
    linkP.appendChild(a); el.appendChild(linkP);
    loadQrLib().then(function () {
      var qr = window.qrcode(0, 'M');
      qr.addData(uri); qr.make();
      var img = document.createElement('img');
      img.src = qr.createDataURL(6, 0);
      img.alt = 'Scan with Xaman to send the 1 drop proof';
      img.width = 180; img.height = 180;
      img.style.cssText = 'background:#fff;padding:8px;border-radius:8px;';
      el.insertBefore(img, cap);
    }).catch(function () { /* tap link + manual details remain */ });
  }

  /* Wait until the dust proof is found on chain, or give up with a
     plain reason. Returns when proven. */
  async function pollProven(nonce, onStatus, instruction, checkAction) {
    var every = testOverride('__HORDE_WALLET_POLL_MS', POLL_EVERY_MS);
    var misses = 0;
    for (var i = 0; i < POLL_TRIES; i++) {
      if (cancelRequested) throw new Error('Sign-in cancelled. Nothing was charged beyond any speck you already sent. Tap the button to start again.');
      var j = null;
      try { j = await walletLoginCall({ action: checkAction || 'check', nonce: nonce }); misses = 0; } catch (e) {
        misses++;
        if (misses >= 3) throw new Error('The sign-in service stopped answering, so we stopped waiting instead of hanging. Check your connection, then tap the button to start again with a fresh code.');
      }
      if (j && j.status === 'proven') return;
      if (j && j.status === 'expired') throw new Error('That login code has expired. Start the login again.');
      if (j && j.status === 'used') throw new Error('That login code was already used. Start the login again.');
      if (j && j.status === 'unknown') throw new Error('That login code is unknown. Start the login again.');
      if (onStatus) {
        var waited = Math.round(i * every / 1000);
        var line = waited < 20
          ? 'Waiting for the chain to see your proof…'
          : 'Still waiting (' + waited + ' seconds). The chain has not shown your proof yet.';
        if (waited >= 45) line += '\nCheck: exactly the amount shown, to the address shown, memo copied exactly. If one is wrong, Cancel and start again for a fresh code.';
        /* The send instruction stays on screen the whole wait. The old
           code replaced it within seconds, so a manual XRP sender
           never saw the address or memo and waited on a dead box. */
        onStatus(instruction ? instruction + '\n' + line : line);
      }
      await sleepOrCancel(every);
    }
    throw new Error('The chain has not shown your proof after 4 minutes, so we stopped waiting. Check the payment went out with the exact memo, then start again for a fresh code.');
  }

  /* --- WAX wallet, one tap through WharfKit. --- */
  var waxKit = null;
  async function loadWaxKit() {
    if (waxKit) return waxKit;
    var m = await Promise.all([
      import('https://esm.sh/@wharfkit/session@4.0.2'),
      import('https://esm.sh/@wharfkit/web-renderer@4.0.2'),
      import('https://esm.sh/@wharfkit/wallet-plugin-anchor@4.0.2'),
      import('https://esm.sh/@wharfkit/wallet-plugin-cloudwallet@4.0.2')
    ]);
    waxKit = new m[0].SessionKit({
      appName: 'artistbyron',
      chains: [{ id: WAX_CHAIN_ID, url: WAX_RPC }],
      ui: new m[1].WebRenderer(),
      walletPlugins: [new m[2].WalletPluginAnchor(), new m[3].WalletPluginCloudWallet()]
    });
    return waxKit;
  }
  /* Restore a WharfKit session on page load, with no wallet prompt.
     On iOS, Anchor returns to Safari in a fresh tab, and the old
     tab's login promise never resolves. The wallet session itself
     survives in storage (SessionKit persists it), so a fresh tab
     recovers it here, silently, and a pending claim can resume.
     Returns { actor } or null. Never opens the wallet, never
     navigates. Safe to call on load. */
  async function restoreWax() {
    try {
      var kit = await loadWaxKit();
      var s = null;
      try { s = await kit.restore(); } catch (e) { s = null; }
      if (s && s.actor) return { actor: String(s.actor) };
      return null;
    } catch (e) { return null; }
  }
  async function waxSession() {
    var kit = await loadWaxKit();
    var s = null;
    try { s = await kit.restore(); } catch (e) {}
    if (s && s.actor) return s;
    var res = await kit.login();
    return res.session;
  }
  async function sendWaxProof(sess, to, memo) {
    var actor = String(sess.actor);
    var perm = null;
    try { perm = sess.permissionLevel || null; } catch (e) {}
    if (!perm) perm = { actor: actor, permission: 'active' };
    return await sess.transact({
      actions: [{
        account: 'eosio.token', name: 'transfer',
        authorization: [perm],
        data: { from: actor, to: to, quantity: '0.00010000 WAX', memo: memo }
      }]
    });
  }

  async function loginWax(onStatus) {
    var outer = onStatus || function () {};
    var st = function (t) { updatePopup(t); outer(t); };
    cancelRequested = false;
    showPopup('Opening your wallet…');
    try {
      st('Opening your wallet…');
      var sess;
      try {
        sess = await withTimeout(waxSession(), WALLET_TIMEOUT_MS,
          'Your WAX wallet did not answer in 2 minutes, so we stopped waiting. Make sure the wallet is unlocked, then tap the button again.');
      } catch (e) {
        if (e && /did not answer/.test(e.message)) throw e;
        throw new Error('WAX login could not load, or was cancelled. Try again.');
      }
      var actor = String(sess.actor);
      st('Getting your login code…');
      var ch = await walletLoginCall({ action: 'nonce', chain: 'wax', wallet: actor });
      if (!ch || !ch.ok) throw new Error((ch && ch.error) || 'Could not start the login just now. Try again in a bit.');
      st('Sending the proof (0.0001 WAX)…');
      try {
        await withTimeout(sendWaxProof(sess, ch.send_to, ch.nonce), WALLET_TIMEOUT_MS,
          'Your WAX wallet did not answer in 2 minutes, so we stopped waiting. If the wallet is still open, approve there, then tap the button again.');
      } catch (e) {
        if (e && /did not answer/.test(e.message)) throw e;
        throw new Error('The proof payment was cancelled or failed. Try again.');
      }
      await pollProven(ch.nonce, st);
      st('Signing you in…');
      var j = await walletLoginCall({ action: 'login', chain: 'wax', wallet: actor, nonce: ch.nonce });
      if (!j || !j.ok) throw new Error((j && j.error) || 'Sign in did not go through. Try again.');
      var out = { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: actor, chain: 'wax', expires_at: j.expires_at || '' };
      /* Persist the token the moment the server returns it, before
         the caller runs anything. On iOS the tab can die between
         here and the claim, and a fresh tab can only resume from
         what is already in localStorage. */
      saveSession(out);
      return out;
    } finally {
      hidePopup();
    }
  }

  /* --- XRP wallet in Xaman. Login page: no address box. The QR
     code carries a nonce, the member sends 1 drop with that memo,
     and the server finds the sender on chain (claim-door sender
     lookup, drop bound to "login", no claim made). Legacy callers
     that already know the wallet may still pass an address. --- */
  async function loginXrp(address, onStatus) {
    var door = typeof address === 'function' || !address;
    var outer = (door ? address : onStatus) || function () {};
    var st = function (t) { updatePopup(t); outer(t); };
    cancelRequested = false;
    showPopup('Getting your login code…');
    try { if (popupQrEl) popupQrEl.innerHTML = ''; } catch (e) {}
    try {
      var addr = door ? '' : String(address || '').trim();
      if (!door && !/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(addr)) {
        throw new Error('That XRP address does not look right. Paste your full r-address, then tap again.');
      }
      st('Getting your login code…');
      var ch = door
        ? await walletLoginCall({ action: 'claim-door-challenge', chain: 'xrp', drop: 'login' })
        : await walletLoginCall({ action: 'nonce', chain: 'xrp', wallet: addr });
      if (!ch || !ch.ok) throw new Error((ch && ch.error) || 'Could not start the login just now. Try again in a bit.');
      var instruction = 'Scan the code or tap Open in Xaman. It sends exactly 1 drop (0.000001 XRP) to:\n' + ch.send_to +
        '\nDestination tag:\n' + xrpTagForNonce(ch.nonce) +
        '\nIn Xaman tap the XRP row under Pay with, check the tag shows, then slide. No memo needed. Then wait here. Do not tap the button again.';
      st(instruction);
      try { ensurePopup(); renderXrpDust(popupQrEl, ch.send_to, ch.nonce); } catch (e) {}
      await pollProven(ch.nonce, st, instruction, door ? 'claim-door-check' : 'check');
      st('Proof seen. Signing you in…');
      var j = door
        ? await walletLoginCall({ action: 'claim-door-login', nonce: ch.nonce })
        : await walletLoginCall({ action: 'login', chain: 'xrp', wallet: addr, nonce: ch.nonce });
      if (!j || !j.ok) throw new Error((j && j.error) || 'Sign in did not go through. Try again.');
      if (door && j.registered === false) {
        var unreg = new Error('That XRP wallet is not registered yet. Register first, then log in with it.');
        unreg.wallet = j.wallet || '';
        unreg.unregistered = true;
        throw unreg;
      }
      var outx = { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: j.wallet || addr, chain: 'xrp', expires_at: j.expires_at || '' };
      /* Persist the token the moment the server returns it, before
         the caller runs anything (same reason as loginWax). */
      saveSession(outx);
      return outx;
    } finally {
      hidePopup();
    }
  }

  /* Save the session the same way the email login does, so every
     page sees the member as logged in until it expires in 30 days.
     Best effort only: the caller already holds the session as a
     value, so a storage failure never blocks the claim. */
  function saveSession(sess) {
    /* The wallet rides with the session now: a reloaded claim page
       has the token but no profile copy on that device, and without
       the wallet it stalls asking the member to type an address the
       page already proved. Old readers ignore the extra field. */
    try { localStorage.setItem('horde_session', JSON.stringify({ token: sess.token, profile_no: sess.profile_no, name: sess.name || '', wallet: sess.wallet || '', expires_at: sess.expires_at || '' })); } catch (e) {}
    try { localStorage.setItem('horde_proven', sess.wallet || ''); } catch (e) {}
    if (sess.profile) {
      try { localStorage.setItem('horde_profile', JSON.stringify(sess.profile)); } catch (e) {}
    }
  }

  window.HordeWalletLogin = {
    walletLoginCall: walletLoginCall,
    loginWax: loginWax,
    loginXrp: loginXrp,
    restoreWax: restoreWax,
    saveSession: saveSession,
    showPopup: showPopup,
    hidePopup: hidePopup,
    xrpDustUri: xrpDustUri,
    xrpTagForNonce: xrpTagForNonce,
    renderXrpDust: renderXrpDust
  };
})();
