/* Horde wallet login, shared by login.html and the free-claim pages.
   One verified way to get a session from a wallet, used by both.
   Built 3 Dec 2026. See ~/workspace/horde/security-fixes/wallet-login/.

   The proof is a speck of dust, not a signature: WharfKit 4.0.2 has no
   signArbitrary, so the member sends 0.0001 WAX (or 1 drop of XRP) to
   one of Muse's wallets with the login code as the memo. The server
   reads the chain and mints a 30-day session for the profile that
   holds that wallet. Same session as the email login, so the member
   stays logged in and can claim the next drop at once.

   window.HordeWalletLogin = {
     loginWax(onStatus)      -> Promise<session>  (one tap, WharfKit)
     loginXrp(address, onStatus) -> Promise<session> (Xaman, by hand)
     saveSession(session)     -> saves horde_session + horde_profile
     walletLoginCall(body)    -> raw call to the wallet-login function
   }
   A session is { token, profile_no, name, profile, wallet, chain }.
   onStatus(text) is called with plain words for the page to show.
   Every failure throws an Error with a plain message. */

(function () {
  var WALLET_FN = 'https://tuzzavnacfzveucwhdeq.supabase.co/functions/v1/wallet-login';
  var SB_KEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';
  var WAX_CHAIN_ID = '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4';
  var WAX_RPC = 'https://wax.greymass.com';
  var POLL_EVERY_MS = 4000;
  var POLL_TRIES = 60; // 4 minutes, same as the profile link watch

  function walletLoginCall(body) {
    return fetch(WALLET_FN, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); });
  }

  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* Wait until the dust proof is found on chain, or give up with a
     plain reason. Returns when proven. */
  async function pollProven(nonce, onStatus, txHash) {
    for (var i = 0; i < POLL_TRIES; i++) {
      var j = null;
      try { j = await walletLoginCall({ action: 'check', nonce: nonce, tx_hash: txHash || '' }); } catch (e) {}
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
  async function waxSession() {
    var kit = await loadWaxKit();
    var s = null;
    try { s = await kit.restore(); } catch (e) {}
    if (!s) { var res = await kit.login(); s = res.session; }
    return s;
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
    var st = onStatus || function () {};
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
    return { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: actor, chain: 'wax' };
  }

  /* --- XRP wallet, by hand in Xaman. The page shows the payment
     details (send_to + memo) through onStatus, and the member sends
     1 drop from their XRP wallet, then this polls until it lands. --- */
  async function loginXrp(address, onStatus) {
    var st = onStatus || function () {};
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
    return { token: j.token, profile_no: j.profile_no, name: j.name || '', profile: j.profile || null, wallet: addr, chain: 'xrp' };
  }

  /* Save the session the same way the email login does, so every page
     sees the member as logged in until it expires in 30 days. */
  function saveSession(sess) {
    try { localStorage.setItem('horde_session', JSON.stringify({ token: sess.token, profile_no: sess.profile_no, name: sess.name || '' })); } catch (e) {}
    try { localStorage.setItem('horde_proven', sess.wallet || ''); } catch (e) {}
    if (sess.profile) {
      try { localStorage.setItem('horde_profile', JSON.stringify(sess.profile)); } catch (e) {}
    }
  }

  window.HordeWalletLogin = {
    walletLoginCall: walletLoginCall,
    loginWax: loginWax,
    loginXrp: loginXrp,
    saveSession: saveSession
  };
})();
