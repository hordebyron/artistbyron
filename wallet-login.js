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
     loginXrp(address, onStatus)   -> Promise<session> (Xaman, by hand)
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

  function walletLoginCall(body) {
    return fetch(WALLET_FN, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); });
  }

  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* --- Loading popup: one centred box while the proof travels. --- */
  var popupEl = null;
  var popupStatusEl = null;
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
    popupStatusEl.style.cssText = 'margin:0 0 10px;color:#e8e8ee;';
    var zombies = document.createElement('p');
    zombies.textContent = 'The zombies are a bit slow today. Give it a few seconds.';
    zombies.style.cssText = 'margin:0 0 14px;color:#b9b9c4;font-size:0.9rem;';
    var hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.textContent = 'Hide this box';
    hideBtn.style.cssText = 'background:#c1272d;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:1rem;cursor:pointer;';
    hideBtn.addEventListener('click', function () { hidePopup(); });
    card.appendChild(title);
    card.appendChild(popupStatusEl);
    card.appendChild(zombies);
    card.appendChild(hideBtn);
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

  /* Wait until the dust proof is found on chain, or give up with a
     plain reason. Returns when proven. */
  async function pollProven(nonce, onStatus) {
    for (var i = 0; i < POLL_TRIES; i++) {
      var j = null;
      try { j = await walletLoginCall({ action: 'check', nonce: nonce }); } catch (e) {}
      if (j && j.status === 'proven') return;
      if (j && j.status === 'expired') throw new Error('That login code has expired. Start the login again.');
      if (j && j.status === 'used') throw new Error('That login code was already used. Start the login again.');
      if (j && j.status === 'unknown') throw new Error('That login code is unknown. Start the login again.');
      if (onStatus && i === 0) onStatus('Waiting for the chain to see your proof…');
      if (onStatus && i === 3) onStatus('Still loading… it is a bit slow, blame the zombies.');
      await sleep(POLL_EVERY_MS);
    }
    throw new Error('The chain has not shown your proof yet. Check the payment went out, then try again.');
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
    showPopup('Opening your wallet…');
    try {
      st('Opening your wallet…');
      var sess;
      try { sess = await waxSession(); } catch (e) {
        throw new Error('WAX login could not load, or was cancelled. Try again.');
      }
      var actor = String(sess.actor);
      st('Getting your login code…');
      var ch = await walletLoginCall({ action: 'nonce', chain: 'wax', wallet: actor });
      if (!ch || !ch.ok) throw new Error((ch && ch.error) || 'Could not start the login just now. Try again in a bit.');
      st('Sending the proof (0.0001 WAX)…');
      try { await sendWaxProof(sess, ch.send_to, ch.nonce); } catch (e) {
        throw new Error('The proof payment was cancelled or failed. Try again.');
      }
      await pollProven(ch.nonce, st);
      st('Signing you in…');
      var j = await walletLoginCall({ action: 'login', chain: 'wax', wallet: actor, nonce: ch.nonce });
      if (!j || !j.ok) throw new Error((j && j.error) || 'Sign in did not go through. Try again.');
      var out = { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: actor, chain: 'wax' };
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

  /* --- XRP wallet, by hand in Xaman. The page shows the payment
     details through onStatus, and the member sends 1 drop from
     their XRP wallet, then this polls until it lands. --- */
  async function loginXrp(address, onStatus) {
    var outer = onStatus || function () {};
    var st = function (t) { updatePopup(t); outer(t); };
    showPopup('Getting your login code…');
    try {
      var addr = String(address || '').trim();
      if (!/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(addr)) {
        throw new Error('That XRP address does not look right.');
      }
      st('Getting your login code…');
      var ch = await walletLoginCall({ action: 'nonce', chain: 'xrp', wallet: addr });
      if (!ch || !ch.ok) throw new Error((ch && ch.error) || 'Could not start the login just now. Try again in a bit.');
      st('Send 1 drop to ' + ch.send_to + ' with memo ' + ch.nonce + ' in Xaman, then wait here.');
      await pollProven(ch.nonce, st);
      st('Signing you in…');
      var j = await walletLoginCall({ action: 'login', chain: 'xrp', wallet: addr, nonce: ch.nonce });
      if (!j || !j.ok) throw new Error((j && j.error) || 'Sign in did not go through. Try again.');
      var outx = { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: addr, chain: 'xrp' };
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
    try { localStorage.setItem('horde_session', JSON.stringify({ token: sess.token, profile_no: sess.profile_no, name: sess.name || '', wallet: sess.wallet || '' })); } catch (e) {}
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
    hidePopup: hidePopup
  };
})();
