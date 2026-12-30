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
    cancelBtn.addEventListener('click', function () { cancelRequested = true; try { localStorage.removeItem('horde_pending_xrp_login'); } catch (e) {} hidePopup(); });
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
     copying address and amount by hand. Xaman drops BOTH the memo
     param and the dt param, and its review screen has no memo field
     (Sasha + Byron scans, 30 Dec), so the code rides inside an
     X-address (XLS-5 tagged address): classic account + destination
     tag in one checksummed string. The tag is a number derived from
     the nonce, same derivation on the server, which already accepts
     DestinationTag == derived tag (manual memo sends still count).
     Xaman decodes the X-address itself, so the tag cannot be
     dropped by a query param it ignores. */
  function xrpDropsForNonce(nonce) {
    var h = 2166136261, str = String(nonce || '').toUpperCase();
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 100 + ((h >>> 0) % 9900); /* 100..9999 drops, amount is the code */
  }
  function xrpAmountForNonce(nonce) { return (xrpDropsForNonce(nonce) / 1000000).toFixed(6); }
  function xrpTagForNonce(nonce) {
    var h = 2166136261, str = String(nonce || '').toUpperCase();
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 1 + ((h >>> 0) % 999999999); /* Xaman shows NaN for big uint32 tags: keep 1..999999999 */
  }
  /* SHA-256, sync, for Base58Check checksums (crypto.subtle is
     async and the QR renders in one pass). Verified in
     test-xaman-dust-qr.cjs against Node crypto. */
  function sha256(bytes) {
    var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var msg = bytes.slice();
    var bitLen = bytes.length * 8;
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    msg.push(0, 0, 0, 0, (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    var rotr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    for (var off = 0; off < msg.length; off += 64) {
      var w = new Array(64), i, t;
      for (i = 0; i < 16; i++) w[i] = (msg[off + i * 4] << 24) | (msg[off + i * 4 + 1] << 16) | (msg[off + i * 4 + 2] << 8) | msg[off + i * 4 + 3];
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H = [(H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d) | 0, (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
    }
    var out = [];
    H.forEach(function (x) { out.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255); });
    return out;
  }
  var XRPL_B58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';
  function b58Decode(str) {
    var bytes = [0];
    for (var i = 0; i < str.length; i++) {
      var v = XRPL_B58.indexOf(str[i]);
      if (v < 0) return null;
      var carry = v;
      for (var j = 0; j < bytes.length; j++) { carry += bytes[j] * 58; bytes[j] = carry & 255; carry >>= 8; }
      while (carry) { bytes.push(carry & 255); carry >>= 8; }
    }
    for (var k = 0; k < str.length && str[k] === XRPL_B58[0]; k++) bytes.push(0);
    return bytes.reverse();
  }
  function b58Encode(bytes) {
    var digits = [0];
    for (var i = 0; i < bytes.length; i++) {
      var carry = bytes[i];
      for (var j = 0; j < digits.length; j++) { carry += digits[j] << 8; digits[j] = carry % 58; carry = (carry / 58) | 0; }
      while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
    }
    var out = '';
    for (var k = 0; k < bytes.length && bytes[k] === 0; k++) out += XRPL_B58[0];
    for (var m = digits.length - 1; m >= 0; m--) out += XRPL_B58[digits[m]];
    return out;
  }
  /* Classic r-address + tag -> mainnet X-address, or null if the
     classic address does not decode/checksum. XLS-5 payload:
     [0x05,0x44] + accountID(20) + flag 0x01 + tag LE(4) + 0,0,0,0,
     Base58Check with the XRPL alphabet. */
  function xrpXAddress(sendTo, tag) {
    var raw = b58Decode(String(sendTo || '').trim());
    if (!raw || raw.length !== 25 || raw[0] !== 0) return null;
    var check = sha256(sha256(raw.slice(0, 21))).slice(0, 4);
    for (var i = 0; i < 4; i++) if (check[i] !== raw[21 + i]) return null;
    var payload = [0x05, 0x44].concat(raw.slice(1, 21),
      [1, tag & 255, (tag >>> 8) & 255, (tag >>> 16) & 255, (tag >>> 24) & 255, 0, 0, 0, 0]);
    return b58Encode(payload.concat(sha256(sha256(payload)).slice(0, 4)));
  }
  /* Amount-as-code (30 Dec 2026): Xaman drops memo + dt params and
     shows Destination tag: NaN for a valid X-address, so the code
     rides the amount, the one field Xaman always fills. Classic
     address, exact derived amount, nothing else to mangle. */
  function xrpDustUri(sendTo, nonce) {
    return 'https://xaman.app/detect/request:' + encodeURIComponent(sendTo) +
      '?amount=' + xrpAmountForNonce(nonce) + '&network=XRPL';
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
    cap.textContent = 'Scan with Xaman, or tap Open in Xaman on your phone. Address and amount are filled in: exactly ' + xrpAmountForNonce(nonce) + ' XRP. That odd amount is your code, do not change it. In Xaman, under Pay with, choose XRP as the payment method. Do not choose $HORDE or any token. Then slide to accept. No memo, no tag.';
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
      img.alt = 'Scan with Xaman to send the XRP proof';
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
        if (waited >= 45) line += '\nCheck: exactly the amount shown, to the address shown, code or tag exactly as shown. If one is wrong, Cancel and start again for a fresh code.';
        /* The send instruction stays on screen the whole wait. The old
           code replaced it within seconds, so a manual XRP sender
           never saw the address or memo and waited on a dead box. */
        onStatus(instruction ? instruction + '\n' + line : line);
      }
      await sleepOrCancel(every);
    }
    throw new Error('The chain has not shown your proof after 4 minutes, so we stopped waiting. Check the payment went out with the exact code or tag, then start again for a fresh code.');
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
  /* Pending XRP door login (30 Dec 2026, Sasha): returning from
     Xaman can reload/background the tab, killing the poll while the
     proof lands on chain. The nonce is saved before polling, so a
     fresh login page can resume and finish instead of stranding a
     paid proof. Cleared on success or a final refusal. */
  var PENDING_XRP_KEY = 'horde_pending_xrp_login';
  function savePendingXrp(nonce) {
    try { localStorage.setItem(PENDING_XRP_KEY, JSON.stringify({ nonce: nonce, ts: Date.now() })); } catch (e) {}
  }
  function clearPendingXrp() {
    try { if (localStorage.removeItem) localStorage.removeItem(PENDING_XRP_KEY); } catch (e) {}
  }
  function loadPendingXrp() {
    try {
      var v = JSON.parse(localStorage.getItem(PENDING_XRP_KEY) || 'null');
      if (!v || !v.nonce || !v.ts || Date.now() - v.ts > 15 * 60 * 1000) { clearPendingXrp(); return null; }
      return v;
    } catch (e) { return null; }
  }
  async function resumeXrpLogin(onStatus) {
    var pending = loadPendingXrp();
    if (!pending) return null;
    var outer = onStatus || function () {};
    var st = function (t) { updatePopup(t); outer(t); };
    cancelRequested = false;
    showPopup('Finishing your XRP sign-in…');
    try {
      st('Finishing your XRP sign-in. Checking the chain for your proof…');
      await pollProven(pending.nonce, st, null, 'claim-door-check');
      var j = await walletLoginCall({ action: 'claim-door-login', nonce: pending.nonce });
      if (!j || !j.ok) throw new Error((j && j.error) || 'Sign in did not go through. Try again.');
      clearPendingXrp();
      if (j.registered === false) {
        var unreg = new Error('That XRP wallet is not registered yet. Register first, then log in with it.');
        unreg.wallet = j.wallet || ''; unreg.unregistered = true;
        throw unreg;
      }
      var out = { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: j.wallet || '', chain: 'xrp', expires_at: j.expires_at || '' };
      saveSession(out);
      return out;
    } catch (e) {
      if (e && /expired|already used|unknown/.test(e.message || '')) { clearPendingXrp(); return null; }
      throw e;
    } finally { hidePopup(); }
  }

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
      var instruction = 'Scan the code or tap Open in Xaman. It sends exactly ' + xrpAmountForNonce(ch.nonce) + ' XRP to:\n' + ch.send_to +
        '\nThat odd amount is your code, do not change it. In Xaman, under Pay with, choose XRP as the payment method. Do not choose $HORDE or any token. Then slide to accept. No memo, no tag. Then wait here. Do not tap the button again.';
      st(instruction);
      try { ensurePopup(); renderXrpDust(popupQrEl, ch.send_to, ch.nonce); } catch (e) {}
      if (door) savePendingXrp(ch.nonce);
      await pollProven(ch.nonce, st, instruction, door ? 'claim-door-check' : 'check');
      st('Proof seen. Signing you in…');
      var j = door
        ? await walletLoginCall({ action: 'claim-door-login', nonce: ch.nonce })
        : await walletLoginCall({ action: 'login', chain: 'xrp', wallet: addr, nonce: ch.nonce });
      if (!j || !j.ok) throw new Error((j && j.error) || 'Sign in did not go through. Try again.');
      if (door) clearPendingXrp();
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
    resumeXrpLogin: resumeXrpLogin,
    restoreWax: restoreWax,
    saveSession: saveSession,
    showPopup: showPopup,
    hidePopup: hidePopup,
    xrpDustUri: xrpDustUri,
    xrpTagForNonce: xrpTagForNonce,
    xrpDropsForNonce: xrpDropsForNonce,
    xrpAmountForNonce: xrpAmountForNonce,
    xrpXAddress: xrpXAddress,
    renderXrpDust: renderXrpDust
  };
})();
