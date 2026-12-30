/* Horde wallet login, QR version (WAX only).
   Built 3 Dec 2026, simplification audit item 2: sign in with a QR
   code, not a payment. Loads AFTER wallet-login.js on the page.

   THE FLOW, as the member sees it:
   1. They tap Claim. A QR code pops up (drawn by Anchor Link's own
      browser transport, no extra QR library).
   2. They scan it in Anchor on their phone. Anchor opens, no app
      switch on the computer, no fresh tab, no resume code.
   3. Anchor asks them to approve one transfer: 0.0001 WAX from
      their account TO the minions' wallet (hordesmuse42), memo = the
      login code. That is the same speck of dust the classic login
      sends, once per login, and the login lasts 30 days. A transfer
      to your own account is NOT possible: the WAX token contract
      itself forbids it ("cannot transfer to self"), so the first
      version of this file, which tried a self-transfer, failed in
      Anchor with exactly that error (Byron hit it 3 Dec 2026).
      The dust goes to the minions, not to yourself.
   4. The wallet hands back the transaction id at once, the server
      checks that one transaction, and the member is signed in with
      the same 30-day session the email and dust logins mint.

   THE OLD PATH STAYS. This file layers on top of wallet-login.js:
   it keeps the same window.HordeWalletLogin shape, replaces loginWax
   with QR-first, and falls back to the classic dust login ONLY when
   Anchor Link itself fails to load (no network to esm.sh, old
   browser). A cancel, or an approval that fails, is the member's
   answer: it is reported plainly, never silently switched to a
   payment. XRP is untouched here: loginXrp is passed through from
   wallet-login.js, still the 1-drop manual proof in Xaman.

   LOAD ORDER: wallet-login.js first, then this file. If this file
   loads alone, the QR WAX path still works, but there is no dust
   fallback and XRP sign-in says so plainly instead of crashing.

   GO-LIVE GATE: this file calls the wallet-login-v2 Edge Function,
   which does not exist on Supabase yet. Do NOT put this file on a
   live page until wallet-login-v2 is deployed. Until then every QR
   login fails with a plain "service did not answer" error, and the
   dust path in wallet-login.js keeps working as today.

   Anchor Link API, from its README (greymass/anchor-link):
   - new AnchorLink({ transport, chains: [{ chainId, nodeUrl }] })
   - link.login('appname') -> { session }, session.auth = { actor, permission }
   - session.transact({ action }) -> { transaction }, transaction.id
   - link.restoreSession('appname') -> session or null
   Pinned: anchor-link@3.6.0 + anchor-link-browser-transport@3.6.1,
   both from esm.sh, the same host the site already loads WharfKit
   4.0.2 from. The transport is the part with the QR overlay: Anchor
   Link on its own has no UI. */

(function () {
  var WALLET_FN_V2 = 'https://tuzzavnacfzveucwhdeq.supabase.co/functions/v1/wallet-login-v2';
  var SB_KEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';
  var WAX_CHAIN_ID = '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4';
  var WAX_RPC = 'https://wax.greymass.com';
  var APP_NAME = 'artistbyron';
  var ANCHOR_LINK_URL = 'https://esm.sh/anchor-link@3.6.0';
  var TRANSPORT_URL = 'https://esm.sh/anchor-link-browser-transport@3.6.1';
  /* The transaction is on chain the moment transact returns, but the
     history lookup can lag a few seconds behind it. Retry the login
     a couple of times before giving up. The nonce is only burned
     after a proof is found, so retrying is safe. */
  var LOGIN_RETRIES = 3;
  var LOGIN_RETRY_MS = 3000;
  /* Same speck as the dust proof, to the minions' wallet. */
  var SELF_AMOUNT = '0.00010000 WAX';

  /* The classic helper underneath, when it loaded first. Its
     loginWax is the dust fallback; its saveSession and popup are
     the shared ones, so there is one copy of each. */
  var prev = window.HordeWalletLogin || null;
  var dustLogin = prev && prev.loginWax ? prev.loginWax : null;
  var showPopup = prev && prev.showPopup ? prev.showPopup : function () {};
  var hidePopup = prev && prev.hidePopup ? prev.hidePopup : function () {};

  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* Call the v2 function. A non-200 (v2 not deployed yet, for
     example) throws a plain error instead of choking on HTML. */
  function walletLoginCallV2(body) {
    return fetch(WALLET_FN_V2, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) throw new Error('The QR sign-in service did not answer (status ' + r.status + '). Try again in a bit.');
      return r.json();
    });
  }

  /* Save the session the same way the email login does. Canonical
     copy lives in wallet-login.js; this one only runs when this
     file loaded without it. Same keys, same shape. */
  function saveSessionOwn(sess) {
    try { localStorage.setItem('horde_session', JSON.stringify({ token: sess.token, profile_no: sess.profile_no, name: sess.name || '', wallet: sess.wallet || '' })); } catch (e) {}
    try { localStorage.setItem('horde_proven', sess.wallet || ''); } catch (e) {}
    if (sess.profile) {
      try { localStorage.setItem('horde_profile', JSON.stringify(sess.profile)); } catch (e) {}
    }
  }
  var saveSession = prev && prev.saveSession ? prev.saveSession : saveSessionOwn;

  /* --- Anchor Link, loaded on demand and cached. --- */
  var anchorModules = null;
  var anchorLoadFailed = false;
  async function loadAnchorLink() {
    if (anchorModules) return anchorModules;
    if (anchorLoadFailed) throw new Error('QR sign-in could not load.');
    try {
      var mods = await Promise.all([import(ANCHOR_LINK_URL), import(TRANSPORT_URL)]);
      var Link = mods[0].default || mods[0].Link || mods[0].AnchorLink;
      var Transport = mods[1].default || mods[1].AnchorLinkBrowserTransport;
      if (typeof Link !== 'function' || typeof Transport !== 'function') {
        throw new Error('QR sign-in loaded in a shape this page does not know.');
      }
      anchorModules = { Link: Link, Transport: Transport };
      return anchorModules;
    } catch (e) {
      anchorLoadFailed = true;
      throw e;
    }
  }
  function makeLink(mods) {
    return new mods.Link({
      transport: new mods.Transport(),
      chains: [{ chainId: WAX_CHAIN_ID, nodeUrl: WAX_RPC }]
    });
  }
  /* Has Anchor Link loaded? For diagnostics and for pages that want
     to offer QR only when it is there. Triggers the import once. */
  async function qrAvailable() {
    try { await loadAnchorLink(); return true; } catch (e) { return false; }
  }

  /* --- The QR login. Throws an Error with a plain message. --- */
  async function loginWaxQr(onStatus) {
    var outer = onStatus || function () {};
    var st = function (t) { outer(t); };
    /* The transport draws its own QR overlay. Make sure the old
       "Signing you in" popup is not sitting on top of it. */
    hidePopup();
    /* Throws when the library fails to load: the wrapper below
       catches that and falls back to the dust login. */
    var mods = await loadAnchorLink();
    var link = makeLink(mods);
    /* Restore first (30 Dec 2026, Byron signed twice): link.login is
       its own Anchor approval, and the proof transfer is a second.
       A saved Anchor session skips the connect approval, so a
       returning member signs once, for the proof only. First time
       on a device still takes both: connect, then proof. */
    var session = null;
    try { session = await link.restoreSession(APP_NAME); } catch (e) { session = null; }
    if (!session || !session.auth || !session.auth.actor) {
      st('Showing the QR code. Scan it in Anchor. First time here, Anchor asks twice: connect, then approve the proof.');
      var identity;
      try {
        identity = await link.login(APP_NAME);
      } catch (e) {
        throw new Error('QR sign-in was cancelled or Anchor did not answer. Try again.');
      }
      session = identity && identity.session;
    }
    var auth = session && session.auth;
    var actor = auth && auth.actor ? String(auth.actor) : '';
    if (!session || !actor) throw new Error('Anchor signed in but gave no account. Try again.');
    st('Getting your login code…');
    var ch = await walletLoginCallV2({ action: 'nonce', chain: 'wax', wallet: actor });
    if (!ch || !ch.ok) throw new Error((ch && ch.error) || 'Could not start the login just now. Try again in a bit.');
    /* The proof is a transfer to the minions' wallet, memo = the
       nonce. Same speck of dust as the classic login, 0.0001 WAX,
       once per login. A transfer to your own account is impossible:
       the WAX token contract forbids it ("cannot transfer to self").
       transact returns the transaction (with its id) the moment the
       member approves, so there is no 4-minute chain poll. */
    st('Approve the sign-in in Anchor…');
    var txId = '';
    try {
      var res = await session.transact({
        action: {
          account: 'eosio.token', name: 'transfer',
          authorization: [{ actor: actor, permission: (auth.permission || 'active') }],
          data: { from: actor, to: 'hordesmuse42', quantity: SELF_AMOUNT, memo: ch.nonce }
        }
      });
      txId = (res && res.transaction && res.transaction.id) ||
        (res && res.transaction_id) ||
        (res && res.processed && res.processed.id) || '';
    } catch (e) {
      throw new Error('The sign-in was cancelled or failed in Anchor. Try again.');
    }
    if (!txId) throw new Error('Anchor approved it, but no transaction id came back. Try again.');
    st('Signing you in…');
    var lastErr = 'Sign in did not go through. Try again.';
    for (var i = 0; i < LOGIN_RETRIES; i++) {
      var j = null;
      try {
        j = await walletLoginCallV2({ action: 'login', chain: 'wax', wallet: actor, nonce: ch.nonce, tx_hash: txId });
      } catch (e) { j = null; }
      if (j && j.ok) {
        var out = { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: actor, chain: 'wax' };
        /* Persist the token the moment the server returns it, before
           the caller runs anything (same reason as the dust path). */
        saveSession(out);
        return out;
      }
      if (j && j.error) {
        lastErr = j.error;
        /* Only a missing proof is worth retrying (indexing lag).
           Any other refusal (unknown code, wrong wallet, used code)
           is final: fail at once instead of trying three times. */
        if (String(j.error).indexOf('No proof found') === -1) throw new Error(j.error);
      }
      if (i < LOGIN_RETRIES - 1) await sleep(LOGIN_RETRY_MS);
    }
    throw new Error(lastErr);
  }

  /* Restore a QR session with no wallet prompt. Best effort, null
     when there is none. With QR there is no app switch, so this is
     for members who linked before, not for resuming a cut-off tap. */
  async function restoreWaxQr() {
    try {
      var mods = await loadAnchorLink();
      var link = makeLink(mods);
      var s = null;
      try { s = await link.restoreSession(APP_NAME); } catch (e) { s = null; }
      if (s && s.auth && s.auth.actor) return { actor: String(s.auth.actor) };
      return null;
    } catch (e) { return null; }
  }
  async function restoreWax() {
    var r = await restoreWaxQr();
    if (r) return r;
    if (prev && prev.restoreWax) {
      try { return await prev.restoreWax(); } catch (e) { return null; }
    }
    return null;
  }

  /* --- The login free-claim.js calls. QR first, dust only when
     Anchor Link fails to load. --- */
  async function loginWax(onStatus) {
    if (!anchorLoadFailed) {
      try {
        return await loginWaxQr(onStatus);
      } catch (e) {
        if (!anchorLoadFailed) throw e;
        /* The import failed, so fall through to the classic path. */
      }
    }
    if (dustLogin) {
      if (onStatus) onStatus('QR sign-in did not load. Using the classic sign-in…');
      return dustLogin(onStatus);
    }
    throw new Error('QR sign-in could not load, and the classic sign-in is not on this page. Reload and try again.');
  }

  /* Same window.HordeWalletLogin shape as wallet-login.js, so
     free-claim.js and login.html call it unchanged. walletLoginCall
     stays pointed at the v1 function when the classic helper is
     here (its dust path uses it); the v2 caller is exposed
     separately for the QR path and for tests. */
  window.HordeWalletLogin = {
    walletLoginCall: prev ? prev.walletLoginCall : walletLoginCallV2,
    walletLoginCallV2: walletLoginCallV2,
    loginWax: loginWax,
    loginWaxQr: loginWaxQr,
    loginWaxDust: dustLogin || function () { return Promise.reject(new Error('The classic sign-in is not loaded on this page.')); },
    loginXrp: prev ? prev.loginXrp : function () { return Promise.reject(new Error('The classic sign-in is not loaded on this page, so XRP sign-in is not here either.')); },
    resumeXrpLogin: prev && prev.resumeXrpLogin ? prev.resumeXrpLogin : function () { return Promise.resolve(null); },
    restoreWax: restoreWax,
    restoreWaxQr: restoreWaxQr,
    saveSession: saveSession,
    qrAvailable: qrAvailable,
    showPopup: showPopup,
    hidePopup: hidePopup
  };
})();
