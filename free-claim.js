/* Horde free claim, shared by the four free-claim pages.
   Rebuilt clean 3 Dec 2026 (v4). The page is a thin shell: it sets
   window.HORDE_FREE_CLAIM = { drop, launch, freeOpen, endedText,
   pendingKey } and loads this file, which does the rest. One copy of
   the claim logic, not four copies that drift apart.

   THE FLOW (WAX, the rebuilt path):
   One button, one status line. Tapping Claim signs in with the WAX
   wallet right here if there is no session, then submits the claim
   with the session JUST returned, passed as an argument. The claim
   never re-reads the session from storage or from a module variable
   a 401 handler can null. There is no reload, no sessionStorage flag,
   no second sign-in box, no double stale message.
   If the claim 401s, the page signs in once more and retries once.
   After that it says so plainly and leaves the button live.

   iOS (v6): the fresh-tab return. WharfKit's own docs say to call
   sessionKit.restore() on every load, because Anchor returns to
   Safari in a fresh tab and the old tab's login promise never
   resolves. This page now does that: on load, if a pending marker
   says a tap was cut off, it restores the wallet session silently
   (no prompt, no navigation) and finishes the login and the claim.
   The login helper also saves horde_session the moment the Edge
   Function returns the token, and the marker itself carries the
   token once minted, so a fresh tab can resume from either one.
   The proof still asks the member to approve in Anchor, so no
   payment goes out unapproved.

   XRP uses the same single-button path with the same loginXrp
   helper (1 drop in Xaman). Base and Tezos have no wallet login on
   this page, so they keep the existing redirect to login.html; the
   pending claim flag covers both, because neither leaves the
   browser for an app switch (the failure that killed the WAX reload).

   Claim contract (claim-drop function, unchanged):
   { action: "status", drop, token } -> { ok, claimed, row }
   { action: "claim", drop, chain, wallet, token }

   Caching (docs.github.com, "Creating a GitHub Pages site"): "It
   can take up to 10 minutes for changes to your site to publish
   after you push the changes to GitHub." Pages also sends
   Cache-Control: max-age=600, so a browser may reuse a file for
   another 10 minutes. Pages offers no custom headers and no purge.
   So: this file is loaded with a version query (?v=6). When the
   new HTML loads, the browser treats the new query as a new URL
   and fetches the new JS at once. But the HTML itself is cached
   the same way, so after a push, confirm the deploy is live
   (raw.githubusercontent.com) and give the member a fresh link
   with a new query (e.g. ?chain=wax&v=6) before asking them to
   test. Do not ask a member to test one minute after a push. */

(function () {
  var CFG = window.HORDE_FREE_CLAIM || {};
  var DROP = CFG.drop || '';
  var LAUNCH = CFG.launch ? new Date(CFG.launch).getTime() : 0;
  var FREE_OPEN = !!CFG.freeOpen;
  var TEZOS_OPEN = !!CFG.tezos; /* the drop carries a Tezos price (drop-free.html sets it from the config) */
  var HEDERA_OPEN = !!CFG.hedera;
  var STARGAZE_OPEN = !!CFG.stargaze;
  var ENDED_TEXT = CFG.endedText || 'The free window has ended.';
  var PENDING_KEY = CFG.pendingKey || (DROP + '_pending_claim');

  var CLAIM_FN = 'https://tuzzavnacfzveucwhdeq.supabase.co/functions/v1/claim-drop';
  var HORDE_XRP_ISSUER = 'rGvSnJHaq3cpyYRSuxr7mQ1NWUXFhSMdoH';
  function xrpOfferWarningHtml() {
    return '<p class="small"><strong>Only accept the free offer from the Horde issuer:</strong><br><code style="word-break:break-all">' + HORDE_XRP_ISSUER + '</code><br>Check the piece name matches this drop and the amount is 0 XRP. Ignore reward, airdrop, or Xaman-reward offers. Never sign a payment to claim a free piece.</p>';
  }
  /* The Supabase gateway rejects calls without an auth header (401
     before the function runs). The publishable key is the same one
     wallet-login.js already uses; it is public by design. */
  var SB_KEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';
  var CHAINS = {
    xrp: { label: 'XRP', note: 'On XRP your piece arrives as a free offer. Watch for it in Xaman and accept it, that is how it lands.', walletKey: 'xrp', placeholder: 'r...' },
    wax: { label: 'WAX', note: 'On WAX your piece mints straight to your WAX account.', walletKey: 'wax', placeholder: 'yourname.wam' },
    base: { label: 'Base (ETH)', note: 'On Base your piece mints straight to your Base wallet.', walletKey: 'base', placeholder: '0x...' },
    tezos: { label: 'Tezos', note: 'On Tezos your piece mints straight to your Tezos wallet.', walletKey: 'tezos', placeholder: 'tz1...' },
    hedera: { label: 'Hedera', note: 'On Hedera your piece is sent to your HashPack account. Turn on Unlimited Auto Association in HashPack settings first so it lands right away. If it is off, the piece waits in your wallet as a pending airdrop for you to claim.', walletKey: 'hedera', placeholder: '0.0.1234567' },
    stargaze: { label: 'Stargaze', note: 'On Stargaze your piece mints straight to your Keplr or Leap wallet on Cosmos. You need no ATOM, the Horde pays the mint.', walletKey: 'stargaze', placeholder: 'cosmos1...' }
  };

  var params = new URLSearchParams(location.search);
  var CHAIN = (params.get('chain') || '').toLowerCase();
  var C = CHAINS[CHAIN] || null;

  var buyerInput = document.getElementById('buyer-addr');
  var claimBtn = document.getElementById('claim-btn');
  var claimStatus = document.getElementById('claim-status');
  var doneCard = document.getElementById('done-card');
  var doneTitle = document.getElementById('done-title');
  var doneInfo = document.getElementById('done-info');

  /* The session this page will claim with: { token, wallet }.
     Set once, from storage at load or from the wallet login that
     just succeeded. The claim functions take it as an argument and
     never read storage or module state themselves. */
  var sess = null;
  var busy = false;
  var claimedDone = false;
  var pollTimer = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function validAddr(chain, a) {
    if (chain === 'xrp') return /^r[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a || '');
    if (chain === 'wax') return /^[a-z1-5.]{1,12}$/.test(a || '');
    if (chain === 'base') return /^0x[0-9a-fA-F]{40}$/.test(a || '');
    if (chain === 'tezos') return /^tz1[1-9A-HJ-NP-Za-km-z]{33}$/.test(a || '');
    if (chain === 'hedera') return /^0\.0\.\d+$/.test(a || '');
    if (chain === 'stargaze') return /^cosmos1[0-9a-z]{38}$/.test(a || '');
    return false;
  }
  function readLocal(key) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v || null; } catch (e) { return null; }
  }
  function setStatus(t) { claimStatus.textContent = t; }
  function is401(e) { return e && (e.status === 401 || String(e.message || '').indexOf('401') !== -1); }
  function plainErr(e) {
    var m = (e && e.message) || '';
    if (m) return m;
    return 'Try again in a bit.';
  }

  /* --- Session storage: best effort only. The claim never depends
     on it; the session object passed to submitClaim is the truth. --- */
  function loadStoredSession() {
    var s = readLocal('horde_session');
    if (!s || !s.token) return null;
    var p = readLocal('horde_profile');
    var r = readLocal('horde_registration');
    var proven = '';
    try { proven = localStorage.getItem('horde_proven') || ''; } catch (e) {}
    var wallet = '';
    if (C) {
      wallet = (s && s.wallet) || (p && p[C.walletKey]) || (r && r[C.walletKey]) || '';
      /* horde_proven is the last wallet that signed in, any chain,
         so only take it when it is shaped like this chain's address.
         Without this, a reloaded page has the token but no wallet,
         and the claim stalls asking the member to type an address
         the page already proved. */
      if (!wallet && proven && validAddr(CHAIN, proven)) wallet = proven;
    }
    return { token: s.token, wallet: wallet, profile_no: s.profile_no || (p && p.profile_no) || null };
  }
  function clearStoredSession() {
    try { localStorage.removeItem('horde_session'); } catch (e) {}
    sess = null;
  }

  /* --- Pending claim, in localStorage. On iOS the tab reloads
     when Anchor hands back to Safari, and that reload kills the
     tap's in-memory run: the login already minted a session on the
     server, but the claim never went in. So the tap writes a marker
     BEFORE any wallet jump, and a fresh page load finishes the
     claim from the marker plus the saved session. localStorage, not
     sessionStorage: the v374 sessionStorage flag was already proven
     lost on a mobile reload. The marker is per drop and chain,
     expires after 15 minutes, and is cleared when the claim lands
     or is already done. Base keeps its own redirect path and never
     writes one. --- */
  var PENDING_LS_KEY = 'horde_pending_claim_' + DROP + '_' + CHAIN;
  var PENDING_TTL_MS = 15 * 60 * 1000;
  function readPending() {
    try {
      var v = JSON.parse(localStorage.getItem(PENDING_LS_KEY) || 'null');
      if (!v || v.drop !== DROP || v.chain !== CHAIN) return null;
      if (!v.ts || (Date.now() - v.ts) > PENDING_TTL_MS) { try { localStorage.removeItem(PENDING_LS_KEY); } catch (e) {} return null; }
      return v;
    } catch (e) { return null; }
  }
  function writePending(s) {
    if (CHAIN === 'base' || CHAIN === 'tezos' || CHAIN === 'hedera' || CHAIN === 'stargaze') return;
    try {
      var v = { drop: DROP, chain: CHAIN, ts: Date.now() };
      /* Once the login returns, the marker carries the session too,
         so a fresh tab can resume from the marker alone even if the
         old tab died before anything else was saved. */
      if (s) {
        if (s.profile_no) v.profile_no = s.profile_no;
        if (s.wallet) v.wallet = s.wallet;
        if (s.token) v.token = s.token;
      }
      localStorage.setItem(PENDING_LS_KEY, JSON.stringify(v));
    } catch (e) {}
  }
  function clearPending() {
    try { localStorage.removeItem(PENDING_LS_KEY); } catch (e) {}
  }
  /* A session rebuilt from the marker, for a fresh tab whose old
     tab died after the login minted a token but before the claim.
     The token is checked by statusCheck before any claim goes in,
     so a stale one just 401s and is cleared. */
  function sessionFromMarker() {
    var pm = readPending();
    if (!pm || !pm.token) return null;
    return { token: pm.token, wallet: pm.wallet || '', profile_no: pm.profile_no || null };
  }

  /* --- Claim registry calls. Both throw an Error with status 401
     when the token is not accepted. --- */
  async function statusCheck(token) {
    var r = await fetch(CLAIM_FN, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status', drop: DROP, token: token })
    });
    if (r.status === 401) { var e = new Error('Sign in has gone stale.'); e.status = 401; throw e; }
    if (!r.ok) throw new Error('The registry did not answer (status ' + r.status + ').');
    var j = await r.json();
    return (j && j.claimed && j.row) ? j.row : null;
  }
  async function claimPost(token, wallet) {
    var r = await fetch(CLAIM_FN, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'claim', drop: DROP, chain: CHAIN, wallet: wallet, token: token })
    });
    var j = await r.json().catch(function () { return null; });
    if (r.status === 401) { var e = new Error('Sign in has gone stale.'); e.status = 401; throw e; }
    if (!r.ok) throw new Error((j && (j.message || j.error)) || ('The claim did not go through (status ' + r.status + ').'));
    return j;
  }

  /* --- XRP accept button (Byron, 1 Jan 2027): members should not
     have to hunt through Xaman for the offer. The button appears
     only on the member's own minted claim row (statusCheck is
     session-checked server-side), and only after the live offer is
     verified on the ledger: sell offer, owner is the Horde issuer,
     amount 0, destination is the claim wallet, token matches.
     Scam offers can never be linked because nothing here reads
     offers by destination alone. Signing uses the same
     XRPLWalletKit + Xaman client id as xrp-market.html and
     drop-pay-offer.html; the member signs in their own Xaman. --- */
  var XRP_KIT_SRC = 'https://cdn.jsdelivr.net/npm/@xrpl-wallet-kit/browser@0.3.3/dist/xrpl-wallet-kit.iife.js';
  var XRP_KIT_SRI = 'sha384-acWZn6DZtTePbDtlGERnidyUR6W0HY2cFZdiAhoq7g6fbZyIxnk68BrGphU0hNbi';
  var QR_SRC = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
  var QR_SRI = 'sha384-lQXOAyZwHXE55JFyrOMB7nY2Wv+m5ZWNtJcHrd1rceRQXAYNLak8ukN5TjBTcIwz';
  var XAMAN_CLIENT_ID = '09e6660d-6fce-4f1c-991f-7b0497ef709d';
  var xrpOffer = null; /* verified { offer_index, token_id, wallet } */
  var xrpOfferTimer = null;
  var xrpKit = null;
  var xrpAutoOpened = false;

  /* Ledger endpoints, CORS-capable first. Lesson 1 Jan 2027 (v633):
     s1/s2.ripple.com, clio.xrpl.org and xrpl.freshdev.org send NO
     Access-Control-Allow-Origin, so a browser fetch to them is
     blocked before the answer is readable, however healthy the
     node is. v632 verified the offer with ledger_entry on s1, so
     the Accept button could never enable in a real browser, it
     sat on "Finding your free offer" forever. xrplcluster sends
     CORS headers and answers both reads. The others stay in the
     list after it in case they add CORS; a blocked call fails
     fast, and every call carries an 8 second timeout so nothing
     awaits forever. */
  var XRPL_ENDPOINTS = [
    'https://xrplcluster.com',
    'https://clio.xrpl.org',
    'https://xrpl.freshdev.org',
    'https://s1.ripple.com:51234',
    'https://s2.ripple.com:51234'
  ];
  async function xrplRpc(url, method, params) {
    var ctl = null, timer = null;
    try { ctl = new AbortController(); timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 8000); } catch (e) {}
    try {
      var r = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: method, params: [params] }),
        signal: ctl ? ctl.signal : undefined
      });
      if (!r.ok) throw new Error(method + ' HTTP ' + r.status);
      var j = await r.json();
      if (!j.result || j.result.error || j.result.status === 'error') throw new Error(method + ' failed');
      return j.result;
    } finally { if (timer) clearTimeout(timer); }
  }
  /* First endpoint that answers wins; only throw when every
     endpoint failed, so a null (no offer) stays distinct from a
     ledger outage in the caller. */
  async function xrplRpcAny(method, params) {
    var lastErr = null;
    for (var i = 0; i < XRPL_ENDPOINTS.length; i++) {
      try { return await xrplRpc(XRPL_ENDPOINTS[i], method, params); }
      catch (e) { lastErr = e; }
    }
    throw lastErr || new Error(method + ' failed');
  }
  /* The one real offer, or null. Two ledger reads must agree:
     nft_sell_offers finds it, ledger_entry on the offer index
     confirms owner, destination, amount and token in full. The
     accept transaction names only that verified offer index, and
     Xaman shows the amount before the member slides. */
  async function findVerifiedFreeOffer(tokenId, wallet) {
    if (!tokenId || !validAddr('xrp', wallet)) return null;
    var res = await xrplRpcAny('nft_sell_offers', { nft_id: tokenId });
    var offers = res.offers || [];
    var hit = null;
    for (var i = 0; i < offers.length; i++) {
      var o = offers[i];
      if (o.owner === HORDE_XRP_ISSUER && o.destination === wallet &&
          String(o.amount) === '0' && (o.flags & 1)) { hit = o; break; }
    }
    if (!hit || !hit.nft_offer_index) return null;
    var entry = await xrplRpcAny('ledger_entry', { index: hit.nft_offer_index, ledger_index: 'validated' });
    var n = entry && entry.node;
    if (!n || n.LedgerEntryType !== 'NFTokenOffer' || n.Owner !== HORDE_XRP_ISSUER ||
        n.Destination !== wallet || String(n.Amount) !== '0' ||
        n.NFTokenID !== tokenId || !(n.Flags & 1)) return null;
    return { offer_index: hit.nft_offer_index, token_id: tokenId, wallet: wallet };
  }
  function acceptEls() {
    return {
      btn: document.getElementById('xrp-accept-btn'),
      status: document.getElementById('xrp-accept-status'),
      qr: document.getElementById('xrp-accept-qr')
    };
  }
  function ensureAcceptButton(panel) {
    if (document.getElementById('xrp-accept-btn')) return;
    var wrap = document.createElement('div');
    wrap.id = 'xrp-accept-wrap';
    wrap.innerHTML = '<p><button class="btn" type="button" id="xrp-accept-btn" disabled>Finding your free offer…</button></p>' +
      '<p class="small" id="xrp-accept-status">Checking the ledger for your free offer from the Horde issuer.</p>' +
      '<div id="xrp-accept-qr"></div>';
    var tokenP = document.getElementById('xrp-token-id');
    var anchor = tokenP && tokenP.parentNode ? tokenP.parentNode : null;
    if (anchor && anchor.parentNode === panel) panel.insertBefore(wrap, anchor);
    else panel.appendChild(wrap);
    document.getElementById('xrp-accept-btn').addEventListener('click', acceptFreeOffer);
  }
  function stopOfferPolling() { if (xrpOfferTimer) { clearInterval(xrpOfferTimer); xrpOfferTimer = null; } }
  async function refreshFreeOffer(tokenId, wallet) {
    var els = acceptEls();
    if (!els.btn) return;
    try {
      var found = await findVerifiedFreeOffer(tokenId, wallet);
      if (found) {
        xrpOffer = found;
        stopOfferPolling();
        els.btn.disabled = false;
        els.btn.textContent = 'Accept in Xaman';
        if (els.status) els.status.textContent = 'Your free offer is ready. Tap Accept in Xaman, check the amount is 0 XRP, then slide to accept. Only the tiny network fee comes out.';
        return;
      }
      xrpOffer = null;
      els.btn.disabled = true;
      els.btn.textContent = 'Finding your free offer…';
      if (els.status) els.status.textContent = 'No live free offer from the Horde issuer for your wallet yet. This page keeps checking. If you already accepted, tap Check if it landed below.';
    } catch (e) {
      if (els.status) els.status.textContent = 'The ledger did not answer just now. This page keeps checking every 15 seconds. You can also accept by hand in Xaman with the token ID below.';
    }
  }
  function startOfferPolling(tokenId, wallet) {
    stopOfferPolling();
    refreshFreeOffer(tokenId, wallet);
    var tries = 0;
    xrpOfferTimer = setInterval(function () {
      tries++;
      if (tries > 60) { stopOfferPolling(); return; }
      if (!xrpOffer) refreshFreeOffer(tokenId, wallet);
    }, 15000);
  }
  function loadSri(src, sri) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.integrity = sri; s.crossOrigin = 'anonymous';
      s.onload = resolve;
      s.onerror = function () { reject(new Error('The Xaman helper could not load. Check your connection and tap again, or accept by hand in Xaman below.')); };
      document.head.appendChild(s);
    });
  }
  function showAcceptQr(ev) {
    var els = acceptEls();
    if (!els.qr || !ev) return;
    var uri = ev.uri || ev.deeplink || '';
    var link = ev.deeplink || ev.uri || '';
    els.qr.innerHTML = '';
    if (ev.qrPng) {
      var img0 = document.createElement('img');
      img0.src = ev.qrPng; img0.alt = 'Scan with Xaman';
      img0.style.cssText = 'max-width:220px;width:100%;background:#fff;padding:8px;border-radius:8px';
      els.qr.appendChild(img0);
    } else if (uri && typeof qrcode === 'function') {
      try {
        var qr = qrcode(0, 'M'); qr.addData(uri); qr.make();
        var img = document.createElement('img');
        img.src = qr.createDataURL(4, 0); img.alt = 'Scan with Xaman';
        img.style.cssText = 'max-width:220px;width:100%;background:#fff;padding:8px;border-radius:8px';
        els.qr.appendChild(img);
      } catch (e) { /* the Open in Xaman link below still works */ }
    }
    if (link) {
      var p = document.createElement('p');
      var a = document.createElement('a');
      a.className = 'btn'; a.href = link; a.textContent = 'Open in Xaman';
      p.appendChild(a); els.qr.appendChild(p);
      var isPhone = false;
      try { isPhone = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window); } catch (e) {}
      if (isPhone && !xrpAutoOpened) {
        xrpAutoOpened = true;
        setTimeout(function () { window.location.href = link; }, 400);
      }
    }
  }
  async function getAcceptKit() {
    if (xrpKit) return xrpKit;
    if (typeof qrcode !== 'function') { try { await loadSri(QR_SRC, QR_SRI); } catch (e) {} }
    if (typeof XRPLWalletKit === 'undefined') await loadSri(XRP_KIT_SRC, XRP_KIT_SRI);
    if (typeof XRPLWalletKit === 'undefined' || !XRPLWalletKit.createWalletKit) throw new Error('The Xaman helper could not load. Accept by hand in Xaman below.');
    xrpKit = XRPLWalletKit.createWalletKit({ network: 'mainnet', wallets: ['xaman', 'joey-wallet'], xamanClientId: XAMAN_CLIENT_ID, autoReconnect: true });
    var mgr = xrpKit.manager || xrpKit;
    if (mgr && typeof mgr.on === 'function') mgr.on('qr', showAcceptQr);
    return xrpKit;
  }
  function normXrpAddr(a) {
    if (!a) return null;
    if (typeof a === 'string') return a;
    return a.address || a.account || a.id || null;
  }
  async function acceptFreeOffer() {
    var els = acceptEls();
    if (!els.btn || els.btn.disabled) return;
    var wallet = (claimRow && claimRow.wallet) || linkedWallet || (sess && sess.wallet) || '';
    var tokenId = claimRow && claimRow.token_id;
    els.btn.disabled = true;
    els.btn.textContent = 'Opening Xaman…';
    xrpAutoOpened = false;
    try {
      /* Re-verify right before signing, never trust a stale find. */
      var offer = await findVerifiedFreeOffer(tokenId, wallet);
      if (!offer) throw new Error('That free offer is not live any more. Tap Check if it landed below, you may already have it.');
      xrpOffer = offer;
      if (els.status) els.status.textContent = 'Opening Xaman. Scan the code, or tap Open in Xaman on this phone. Check the amount is 0 XRP, then slide to accept.';
      var kit = await getAcceptKit();
      var mgr = kit.manager || kit;
      var fromAddr = null;
      try {
        if (typeof mgr.autoReconnect === 'function') { try { await walletTimeout(mgr.autoReconnect(), 30000, 'Xaman'); } catch (e2) {} }
        fromAddr = normXrpAddr(typeof mgr.getAccount === 'function' ? mgr.getAccount() : null);
      } catch (e3) {}
      if (!fromAddr) {
        var res = await walletTimeout(kit.connect('xaman'), 180000, 'Xaman');
        fromAddr = normXrpAddr(res && res.account);
      }
      if (!fromAddr) throw new Error('Xaman did not return an address. Nothing was spent. Tap Accept in Xaman to try again.');
      if (fromAddr !== wallet) throw new Error('That Xaman wallet is not the wallet this piece was claimed to. Switch to the claimed wallet in Xaman, then tap again. Nothing was spent.');
      var tx = { TransactionType: 'NFTokenAcceptOffer', Account: fromAddr, NFTokenSellOffer: offer.offer_index };
      var signed = await walletTimeout(mgr.signAndSubmit({ txJson: tx, methodHint: 'acceptNFTOffer' }), 180000, 'Xaman');
      if (signed && signed.rejected) throw new Error('Cancelled in Xaman. Nothing was spent. Tap Accept in Xaman when you are ready.');
      els.btn.textContent = 'Accepted';
      if (els.qr) els.qr.innerHTML = '';
      if (els.status) els.status.textContent = 'Accepted. Checking your wallet…';
      stopOfferPolling();
      var landed = await checkLanded();
      if (!landed) {
        if (els.status) els.status.textContent = 'Accepted in Xaman. It can take a few seconds to show. Tap Check if it landed below.';
        els.btn.disabled = false;
        els.btn.textContent = 'Accept in Xaman';
      }
    } catch (e) {
      if (els.status) els.status.textContent = plainErr(e);
      els.btn.disabled = false;
      els.btn.textContent = 'Accept in Xaman';
    }
  }

  /* --- Done states. --- */
  function showXrpAccept(tokenId) {
    var panel = document.getElementById('xrp-accept');
    if (!panel || !tokenId) return;
    document.getElementById('xrp-token-id').textContent = tokenId;
    var link = document.getElementById('xrp-offers-link');
    if (link) link.href = 'https://xrpscan.com/nft/' + tokenId + '/offers';
    var copyBtn = document.getElementById('copy-token-btn');
    var copyStatus = document.getElementById('copy-token-status');
    if (copyBtn) copyBtn.onclick = function () {
      var ta = document.createElement('textarea');
      ta.value = tokenId; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (copyStatus) copyStatus.textContent = ok ? 'Copied. Paste it into Xaman search.' : 'Copy did not work. Select the token ID above and copy it by hand.';
    };
    if (!document.getElementById('xrp-offer-warning')) {
      var warning = document.createElement('div');
      warning.id = 'xrp-offer-warning';
      warning.innerHTML = xrpOfferWarningHtml();
      panel.insertBefore(warning, panel.children[1] || null);
    }
    ensureAcceptButton(panel);
    panel.hidden = false;
    var wallet = (claimRow && claimRow.wallet) || linkedWallet || (sess && sess.wallet) || '';
    if (wallet) startOfferPolling(tokenId, wallet);
    else {
      var els = acceptEls();
      if (els.status) els.status.textContent = 'Accept the free offer by hand in Xaman below.';
      if (els.btn) els.btn.hidden = true;
    }
  }
  function showClaimed(row) {
    claimedDone = true;
    claimRow = row;
    clearPending();
    document.getElementById('claim-card').hidden = true;
    doneCard.hidden = false;
    var chainLabel = (CHAINS[row.chain] || {}).label || row.chain;
    var acceptPanel = document.getElementById('xrp-accept');
    if (acceptPanel) acceptPanel.hidden = true;
    if (row.status === 'minted') {
      doneTitle.textContent = 'Your free one is minted';
      doneInfo.innerHTML = '<strong>You already claimed your free one, on ' + esc(chainLabel) + (row.mint ? ' - Mint ' + esc(row.mint) + ' of 20' : '') + '.</strong> One free per member, and that was yours.';
      if (row.chain === 'xrp' && row.token_id) { showXrpAccept(row.token_id); setStep(4, 'Step 4: accept the free offer in Xaman. Then tap Check if it landed.'); checkLanded(); }
      else setStep(5, 'Done. Your free one is minted.');
    } else {
      doneTitle.textContent = 'Your free one is on its way';
      doneInfo.innerHTML = '<strong>You already claimed your free one, on ' + esc(chainLabel) + '.</strong> There could be up to a 10 minute delay, but your mint is on the way. One free per member, and that was yours.' + (row.chain === 'xrp' ? xrpOfferWarningHtml() : '');
      startPolling();
    }
  }
  function showClaimedNew() {
    claimedDone = true;
    clearPending();
    document.getElementById('claim-card').hidden = true;
    doneCard.hidden = false;
    doneTitle.textContent = 'Claimed';
    doneInfo.innerHTML = '<strong>Your free one on ' + esc(C.label) + ' is being minted.</strong> There could be up to a 10 minute delay, but your mint is on the way. ' + esc(C.note) + (CHAIN === 'xrp' ? xrpOfferWarningHtml() : '');
    setStep(4, CHAIN === 'xrp' ? 'Step 4: watch Xaman for the free offer and accept it. This page checks for you.' : 'Minting now. There could be up to a 10 minute delay, but your mint is on the way.');
    startPolling();
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function startPolling() {
    stopPolling();
    pollTimer = setInterval(async function () {
      try {
        if (!sess || !sess.token) { stopPolling(); return; }
        var row = await statusCheck(sess.token);
        if (row && row.status === 'minted') { stopPolling(); showClaimed(row); }
      } catch (e) { /* keep polling */ }
    }, 30000);
  }

  /* --- Wallet display: plain text when the profile has the wallet,
     the input box when it does not. --- */
  function showWallet(addr) {
    var shown = document.getElementById('addr-shown');
    var line = document.getElementById('addr-line');
    var edit = document.getElementById('addr-edit');
    if (addr) {
      if (shown) shown.textContent = addr;
      if (line) line.hidden = false;
      if (edit) edit.hidden = true;
    } else {
      if (line) line.hidden = true;
      if (edit) edit.hidden = false;
    }
  }
  function typedAddr() { return (buyerInput.value || '').trim(); }

  /* --- Claim helper (Byron, 30 Dec 2026): one next step only.
     States: logged out -> log in; logged in, wallet not linked ->
     link it right here; linked -> Free on <chain>; claimed on XRP ->
     accept the offer, with a landed check. All writes go through
     session-checked Edge Functions (update-profile challenge/link/
     sign-link, claim-drop claim). No page-to-table writes. The
     helper markup lives on drop-free.html; older per-drop free
     pages load this file without it, so every element is guarded. --- */
  var linkedWallet = '';
  var claimRow = null;
  var linkPollTimer = null;
  function el(id) { return document.getElementById(id); }
  function claimLabel() { return C ? ('Free on ' + C.label) : 'Claim my free one'; }
  function setStep(n, text) {
    var steps = document.querySelectorAll('#claim-steps [data-step]');
    steps.forEach(function (li) {
      var s = parseInt(li.getAttribute('data-step'), 10);
      var done = s < n, now = s === n;
      li.style.opacity = done || now ? '1' : '.55';
      li.style.borderColor = now ? 'var(--red, #c00)' : '#555';
      li.style.background = now ? 'rgba(200,0,0,.15)' : 'transparent';
      if (done && li.textContent.indexOf('✓') === -1) li.textContent = '✓ ' + li.textContent;
    });
    var next = el('helper-next');
    if (next && text) next.innerHTML = '<strong>' + esc(text) + '</strong>';
    var accept = el('step-accept');
    if (accept && CHAIN !== 'xrp') accept.textContent = '4. It lands in your wallet';
  }
  function showHelperBtns(login, link, sign, claim, door) {
    if (el('helper-door-btn')) el('helper-door-btn').hidden = !door;
    if (el('helper-login-btn')) el('helper-login-btn').hidden = !login;
    if (el('helper-link-btn')) el('helper-link-btn').hidden = !link;
    if (el('helper-sign-btn')) el('helper-sign-btn').hidden = !sign;
    if (claimBtn) claimBtn.hidden = !claim;
  }
  function renderHelper() {
    if (!C || claimedDone) return;
    if (!FREE_OPEN || (LAUNCH && Date.now() < LAUNCH)) { showHelperBtns(false, false, false, true); return; }
    if (!sess || !sess.token) {
      /* QR claim door (Byron, 30 Dec 2026): no login first. Prove
         the wallet, server checks if it is registered, claim goes
         in or register opens prefilled. Email login stays as the
         small fallback. */
      setStep(1, 'Step 1: prove your ' + C.label + ' wallet. No login first. If it is registered, your free one goes in. If not, register opens with it filled in.');
      var lb = el('helper-login-btn');
      if (lb) lb.href = 'login.html?next=' + encodeURIComponent('drop-free.html?d=' + DROP + '&chain=' + CHAIN);
      var db = el('helper-door-btn');
      if (db) db.textContent = claimLabel() + ' - prove wallet';
      showWallet('');
      if (el('addr-edit')) el('addr-edit').hidden = true;
      showHelperBtns(true, false, false, !!readPending(), !readPending());
      return;
    }
    if (!linkedWallet) {
      setStep(2, 'Step 2: link your ' + C.label + ' wallet. Paste the address, then prove it is yours. One time only.');
      showWallet('');
      var dust = CHAIN === 'xrp' || CHAIN === 'wax';
      var sign = CHAIN === 'base' || CHAIN === 'tezos' || CHAIN === 'hedera' || CHAIN === 'stargaze';
      if (el('helper-link-btn')) el('helper-link-btn').textContent = 'Link my ' + C.label + ' wallet';
      if (el('helper-sign-btn')) el('helper-sign-btn').textContent =
        CHAIN === 'stargaze' ? 'Sign with Keplr or Leap, no payment' :
        CHAIN === 'hedera' ? 'Sign with HashPack, no payment' :
        'Sign with your ' + C.label + ' wallet, no payment';
      showHelperBtns(false, dust, sign, false);
      return;
    }
    setStep(3, 'Step 3: you are ready. Tap Free on ' + C.label + '.');
    sess.wallet = linkedWallet;
    showWallet(linkedWallet);
    claimBtn.textContent = claimLabel();
    showHelperBtns(false, false, false, true);
  }
  async function fnPost(fn, body) {
    var r = await fetch('https://tuzzavnacfzveucwhdeq.supabase.co/functions/v1/' + fn, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    var j = await r.json().catch(function () { return null; });
    if (r.status === 401) { var e = new Error('Sign in has gone stale.'); e.status = 401; throw e; }
    return j;
  }
  /* The linked wallet, from the server, not just this device: a
     member who linked on their phone is ready on the laptop too. */
  async function fetchLinkedWallet() {
    if (!sess || !sess.token || !C) return '';
    try {
      var j = await fnPost('member-lookup', { action: 'read-own', token: sess.token });
      if (!j || !j.ok) return '';
      var p = j.profile || {};
      var w = p[C.walletKey] || '';
      if (!w && j.wallets) {
        for (var i = 0; i < j.wallets.length; i++) {
          if (j.wallets[i] && j.wallets[i].chain === CHAIN && j.wallets[i].address) { w = j.wallets[i].address; break; }
        }
      }
      return validAddr(CHAIN, w) ? w : '';
    } catch (e) { return ''; }
  }
  async function refreshHelper() {
    if (!sess || !sess.token) { renderHelper(); return; }
    linkedWallet = await fetchLinkedWallet();
    if (!linkedWallet && sess.wallet && validAddr(CHAIN, sess.wallet)) {
      /* Local copy only: claim-drop still checks the profile server
         side, so a stale local wallet fails safe with a plain error. */
      linkedWallet = sess.wallet;
    }
    renderHelper();
  }
  function proofBox(html) {
    var box = el('link-proof');
    if (box) { box.hidden = false; box.innerHTML = html; }
  }
  /* XRP/WAX link: tiny-send proof, same challenge/check/link the
     profile page uses, polled here so there is no profile hunting. */
  async function linkDust() {
    var addr = typedAddr();
    if (CHAIN === 'wax') addr = addr.toLowerCase();
    if (!validAddr(CHAIN, addr)) { setStatus('That does not look like a ' + C.label + ' address. Check it and try again.'); return; }
    var btn = el('helper-link-btn');
    if (btn) btn.disabled = true;
    try {
      setStatus('Getting your one-time code…');
      var ch = await fnPost('update-profile', { action: 'challenge', chain: CHAIN, address: addr, token: sess.token });
      if (!ch || !ch.nonce) throw new Error((ch && ch.error) || 'That wallet could not be linked.');
      proofBox(CHAIN === 'xrp'
        ? 'Scan the code or tap Open in Xaman. It sends exactly <b>' + (window.HordeWalletLogin && window.HordeWalletLogin.xrpAmountForNonce ? window.HordeWalletLogin.xrpAmountForNonce(ch.nonce) : '') + ' XRP</b> from <b>' + esc(addr) + '</b> to <b>' + esc(ch.send_to || '') + '</b>. That odd amount is your code, do not change it. In Xaman, under Pay with, choose XRP as the payment method. Do not choose $HORDE or any token. Then slide to accept. No memo, no tag. Watching for it now, usually under a minute.<span id="xrp-dust-qr"></span>'
        : 'From your WAX wallet <b>' + esc(addr) + '</b>, send <b>0.0001 WAX</b> to <b>' + esc(ch.send_to || 'hordesmuse42') + '</b> with exactly this code as the memo: <b>' + esc(ch.nonce) + '</b>. Watching for it now, usually under a minute.');
      if (CHAIN === 'xrp' && window.HordeWalletLogin) window.HordeWalletLogin.renderXrpDust(el('xrp-dust-qr'), ch.send_to, ch.nonce);
      setStatus('Watching the chain for your proof…');
      var tries = 0;
      if (linkPollTimer) clearInterval(linkPollTimer);
      linkPollTimer = setInterval(async function () {
        tries++;
        var res = null;
        try { res = await fnPost('update-profile', { action: 'check', nonce: ch.nonce }); } catch (e) { return; }
        if (!res) return;
        if (res.status === 'proven') {
          clearInterval(linkPollTimer); linkPollTimer = null;
          setStatus('Proof seen. Linking it to your profile…');
          var lk = await fnPost('update-profile', { action: 'link', token: sess.token, chain: CHAIN, address: addr, nonce: ch.nonce }).catch(function () { return null; });
          if (lk && lk.ok) {
            linkedWallet = addr;
            proofBox('');
            if (el('link-proof')) el('link-proof').hidden = true;
            setStatus('Linked. Now tap ' + claimLabel() + '.');
            renderHelper();
          } else {
            setStatus((lk && lk.error) || 'Link did not go through. Tap Link again.');
            if (btn) btn.disabled = false;
          }
        } else if (res.status === 'expired' || res.status === 'used' || res.status === 'unknown') {
          clearInterval(linkPollTimer); linkPollTimer = null;
          setStatus('That code is done. Tap Link again for a fresh code.');
          if (btn) btn.disabled = false;
        } else if (tries > 60) {
          clearInterval(linkPollTimer); linkPollTimer = null;
          setStatus('Still no proof seen. Check you tapped the XRP row and sent the exact amount shown, then tap Link again. Nothing is lost.');
          if (btn) btn.disabled = false;
        }
      }, 4000);
    } catch (e) {
      setStatus(plainErr(e));
      if (btn) btn.disabled = false;
    }
  }
  function walletTimeout(promise, ms, label) {
    return Promise.race([promise, new Promise(function (_, reject) {
      setTimeout(function () { reject(new Error(label + ' did not answer. Make sure the wallet is unlocked and connected to this site, then tap again.')); }, ms);
    })]);
  }
  function loadLazy(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.onload = resolve;
      s.onerror = function () { reject(new Error('That wallet helper could not load. Check your connection and tap again.')); };
      document.head.appendChild(s);
    });
  }
  /* Base/Tezos/Hedera/Stargaze link: sign a message, no payment.
     Same sign-challenge/sign-link the profile page uses. */
  /* Connect + sign, shared by link-after-login and the QR claim
     door. challengeFn(address) returns {nonce, message}; returns
     {address, payload} ready for sign-link or claim-door-login. */
  async function signProof(challengeFn) {
      var address = '', payload = null;
      var challenge = challengeFn;
      if (CHAIN === 'base') {
        if (!window.ethereum) throw new Error('No Base wallet in this browser. Open this page in your wallet browser, or link it on your profile.');
        setStatus('Connecting your Base wallet…');
        var accts = await walletTimeout(window.ethereum.request({ method: 'eth_requestAccounts' }), 30000, 'Your Base wallet');
        address = accts && accts[0];
        if (!address) throw new Error('No Base account came back. Unlock your wallet and tap again.');
        var chB = await challenge(address);
        setStatus('Approve the sign message in your wallet. It moves no money.');
        var hex = '0x' + Array.from(new TextEncoder().encode(chB.message)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        var sigB = await walletTimeout(window.ethereum.request({ method: 'personal_sign', params: [hex, address] }), 120000, 'Your Base wallet');
        payload = { nonce: chB.nonce, address: address, signature: sigB };
      } else if (CHAIN === 'stargaze') {
        var prov = window.keplr || window.leap;
        if (!prov) throw new Error('No Keplr or Leap in this browser. Install one, or open this page in the wallet browser.');
        setStatus('Connecting your Keplr or Leap wallet…');
        await walletTimeout(prov.enable('cosmoshub-4'), 30000, 'Your wallet');
        var key = await walletTimeout(prov.getKey('cosmoshub-4'), 30000, 'Your wallet');
        address = key && key.bech32Address;
        if (!address) throw new Error('No Stargaze account came back. Unlock your wallet and tap again.');
        var chS = await challenge(address);
        setStatus('Approve the sign message in your wallet. It moves no money.');
        var signed = await walletTimeout(prov.signArbitrary('cosmoshub-4', address, chS.message), 120000, 'Your wallet');
        payload = { nonce: chS.nonce, address: address, signature: signed.signature, public_key: signed.pub_key.value };
      } else if (CHAIN === 'tezos') {
        setStatus('Loading the Tezos wallet helper…');
        await loadLazy('wallet-sign-tezos.js?v=620');
        setStatus('Connect your Tezos wallet. A pairing code may show.');
        var acct = await walletTimeout(window.__hordeTezosSign.connect(), 180000, 'Your Tezos wallet');
        if (/^tz[23]/.test(acct.address)) throw new Error('Sign-linking works for tz1 Tezos wallets. Link yours on your profile with the tiny-send proof.');
        address = acct.address;
        var chT = await challenge(address);
        var bytes = new TextEncoder().encode(chT.message);
        var payloadHex = '0501' + bytes.length.toString(16).padStart(8, '0') + Array.from(bytes).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        setStatus('Approve the sign message in your Tezos wallet. It moves no money.');
        var sigT = await walletTimeout(window.__hordeTezosSign.signMicheline(address, payloadHex), 180000, 'Your Tezos wallet');
        payload = { nonce: chT.nonce, address: address, signature: sigT, public_key: acct.publicKey };
      } else if (CHAIN === 'hedera') {
        setStatus('Loading the HashPack helper…');
        await loadLazy('wallet-sign-hedera.js?v=576');
        setStatus('Connect HashPack. Scan the code with HashPack if it shows.');
        address = await walletTimeout(window.__hordeHederaSign.connect('ce5be8b24fea43980be66d39c989a5af', function (uri) {
          proofBox('Scan this with HashPack to connect, then approve the sign message. It moves no money.<br><a href="' + esc(uri) + '">Open HashPack</a>');
        }), 180000, 'HashPack');
        var chH = await challenge(address);
        setStatus('Approve the sign message in HashPack. It moves no money.');
        var map = await walletTimeout(window.__hordeHederaSign.signMessage(address, chH.message), 180000, 'HashPack');
        payload = { nonce: chH.nonce, address: address, signature_map: map };
      }
      return { address: address, payload: payload };
  }
  async function linkSign() {
    var btn = el('helper-sign-btn');
    if (btn) btn.disabled = true;
    try {
      var got = await signProof(async function (addr) {
        var ch = await fnPost('update-profile', { action: 'sign-challenge', token: sess.token, chain: CHAIN, address: addr });
        if (!ch || !ch.nonce) throw new Error((ch && ch.error) || 'The sign code could not be made. Try again in a minute.');
        return ch;
      });
      setStatus('Signature in. Linking it to your profile…');
      var res = await fnPost('update-profile', Object.assign({ action: 'sign-link', token: sess.token }, got.payload));
      if (res && res.ok) {
        linkedWallet = got.address;
        if (el('link-proof')) el('link-proof').hidden = true;
        setStatus('Linked. Now tap ' + claimLabel() + '.');
        renderHelper();
      } else {
        throw new Error((res && res.error) || 'Link did not go through. Try again.');
      }
    } catch (e) {
      setStatus(plainErr(e));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* --- QR claim door (Byron, 30 Dec 2026) ---
     Logged out, tap Free: prove the wallet first (XRP/WAX dust QR,
     sender found on chain; sign chains sign a drop-bound message).
     Server answers registered (session minted, claim goes in through
     the normal claim-drop checks) or not registered (register page
     opens with the proven wallet prefilled). Fail-closed until the
     wallet-login paste with claim-door actions is deployed: the
     challenge call errors plainly and nothing is claimed. */
  var doorPollTimer = null;
  function doorRegister(wallet) {
    setStep(2, 'That wallet is not registered yet. Register first, it is filled in for you, then come back and claim.');
    proofBox('This ' + esc(C.label) + ' wallet is not registered yet:<br><b>' + esc(wallet) + '</b><br>' +
      '<a class="btn" href="register.html?chain=' + encodeURIComponent(CHAIN) + '&wallet=' + encodeURIComponent(wallet) +
      '&drop=' + encodeURIComponent(DROP) + '">Register with this wallet</a>');
    setStatus('Not registered yet. Tap Register, your wallet is filled in.');
  }
  async function doorFinish(res) {
    if (!res || !res.ok) throw new Error((res && res.error) || 'The claim door did not answer. Try again in a bit.');
    if (!res.registered) { doorRegister(res.wallet); return; }
    sess = { token: res.token, wallet: res.wallet, profile_no: res.profile_no };
    saveSession(sess);
    linkedWallet = res.wallet;
    if (el('link-proof')) el('link-proof').hidden = true;
    setStatus('Registered. Claiming your free one…');
    renderHelper();
    await submitClaim(sess);
  }
  async function doorDust() {
    var btn = el('helper-door-btn');
    if (btn) btn.disabled = true;
    try {
      setStatus('Getting your one-time code…');
      var ch = await fnPost('wallet-login', { action: 'claim-door-challenge', chain: CHAIN, drop: DROP });
      if (!ch || !ch.nonce) throw new Error((ch && ch.error) || 'The claim door is not open yet. Log in by email instead.');
      proofBox(CHAIN === 'xrp'
        ? 'Scan the code or tap Open in Xaman. It sends exactly <b>' + (window.HordeWalletLogin && window.HordeWalletLogin.xrpAmountForNonce ? window.HordeWalletLogin.xrpAmountForNonce(ch.nonce) : '') + ' XRP</b> to <b>' + esc(ch.send_to || '') + '</b>. That odd amount is your code, do not change it. In Xaman, under Pay with, choose XRP as the payment method. Do not choose $HORDE or any token. Then slide to accept. No memo, no tag. Watching for it now, usually under a minute.<span id="xrp-dust-qr"></span>'
        : 'From your WAX wallet, send <b>0.0001 WAX</b> to <b>' + esc(ch.send_to || 'hordesmuse42') + '</b> with exactly this code as the memo: <b>' + esc(ch.nonce) + '</b>. Watching for it now, usually under a minute.');
      if (CHAIN === 'xrp' && window.HordeWalletLogin) window.HordeWalletLogin.renderXrpDust(el('xrp-dust-qr'), ch.send_to, ch.nonce);
      setStatus('Watching the chain for your proof…');
      var tries = 0;
      if (doorPollTimer) clearInterval(doorPollTimer);
      doorPollTimer = setInterval(async function () {
        tries++;
        var res = null;
        try { res = await fnPost('wallet-login', { action: 'claim-door-check', nonce: ch.nonce }); } catch (e) { return; }
        if (!res) return;
        if (res.status === 'proven') {
          clearInterval(doorPollTimer); doorPollTimer = null;
          setStatus('Proof seen. Checking if that wallet is registered…');
          try {
            var fin = await fnPost('wallet-login', { action: 'claim-door-login', nonce: ch.nonce });
            await doorFinish(fin);
          } catch (e) { setStatus(plainErr(e)); }
          if (btn) btn.disabled = false;
        } else if (res.status === 'expired' || res.status === 'used' || res.status === 'unknown') {
          clearInterval(doorPollTimer); doorPollTimer = null;
          setStatus('That code is done. Tap ' + claimLabel() + ' again for a fresh code.');
          if (btn) btn.disabled = false;
        } else if (tries > 60) {
          clearInterval(doorPollTimer); doorPollTimer = null;
          setStatus('Still no proof seen. Check you tapped the XRP row and sent the exact amount shown, then tap again. Nothing is lost.');
          if (btn) btn.disabled = false;
        }
      }, 4000);
    } catch (e) {
      setStatus(plainErr(e));
      if (btn) btn.disabled = false;
    }
  }
  async function doorSign() {
    var btn = el('helper-door-btn');
    if (btn) btn.disabled = true;
    try {
      var got = await signProof(async function (addr) {
        var ch = await fnPost('wallet-login', { action: 'claim-door-challenge', chain: CHAIN, drop: DROP, wallet: addr });
        if (!ch || !ch.nonce) throw new Error((ch && ch.error) || 'The claim door is not open yet. Log in by email instead.');
        return ch;
      });
      setStatus('Signature in. Checking if that wallet is registered…');
      var fin = await fnPost('wallet-login', Object.assign({ action: 'claim-door-login' }, got.payload));
      await doorFinish(fin);
    } catch (e) {
      setStatus(plainErr(e));
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function onDoorTap() {
    if (busy || claimedDone || !C || !FREE_OPEN) return;
    if (CHAIN === 'xrp' || CHAIN === 'wax') doorDust();
    else doorSign();
  }
  /* XRP landed check: read-only XRPL account_nfts on the member's
     own wallet. Found = accepted and in the wallet. */
  async function checkLanded() {
    var st = el('landed-status');
    var tokenId = claimRow && claimRow.token_id;
    var wallet = (claimRow && claimRow.wallet) || linkedWallet || (sess && sess.wallet) || '';
    if (!tokenId || !wallet) { if (st) st.textContent = 'No token to check yet. Give the mint a few minutes.'; return false; }
    if (st) st.textContent = 'Checking your XRP wallet…';
    try {
      var marker = null, found = false;
      for (var page = 0; page < 5 && !found; page++) {
        var params = { account: wallet, limit: 400 };
        if (marker) params.marker = marker;
        var res = await xrplRpcAny('account_nfts', params);
        var nfts = res.account_nfts || [];
        for (var i = 0; i < nfts.length; i++) if (nfts[i].NFTokenID === tokenId) { found = true; break; }
        marker = res.marker;
        if (!marker) break;
      }
      if (st) st.textContent = found
        ? 'It landed. The piece is in your XRP wallet now. ✓'
        : 'Not in your wallet yet. Tap Accept in Xaman above, check the amount is 0 XRP, and slide to accept. Then check again.';
      if (found) {
        setStep(5, 'Done. Your free one is in your wallet.');
        stopOfferPolling();
        var els = acceptEls();
        if (els.btn) els.btn.hidden = true;
        if (els.status) els.status.textContent = 'Done. Your free one is in your wallet.';
        if (els.qr) els.qr.innerHTML = '';
      } else if (!xrpOffer) {
        refreshFreeOffer(tokenId, wallet);
      }
      return found;
    } catch (e) {
      if (st) st.textContent = 'The ledger did not answer just now. Try the check again in a minute.';
      return false;
    }
  }

  /* --- Sign in, on this page, on this chain. Returns the session.
     WAX: one tap, WharfKit. XRP: the typed address, 1 drop in Xaman.
     Base and Tezos: no wallet login on this page; go to login.html
     and come back (this navigates away and never returns). --- */
  async function signInForChain() {
    var WL = window.HordeWalletLogin;
    if (!WL) throw new Error('Wallet sign in could not load just now. Try again in a bit.');
    if (CHAIN === 'wax') {
      var s = await WL.loginWax(setStatus);
      return { token: s.token, wallet: s.wallet, profile_no: s.profile_no };
    }
    if (CHAIN === 'xrp') {
      var addr = (sess && sess.wallet) || typedAddr();
      if (!validAddr('xrp', addr)) throw new Error('Type your XRP address above first.');
      var sx = await WL.loginXrp(addr, setStatus);
      return { token: sx.token, wallet: sx.wallet, profile_no: sx.profile_no };
    }
    /* Base and Tezos: keep the existing redirect. The pending flag covers both. */
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ chain: CHAIN, wallet: typedAddr() })); } catch (e) {}
    setStatus('Taking you to sign in by email first, then your free one goes in right away.');
    location.href = 'login.html?next=' + encodeURIComponent(DROP + '-free.html?chain=' + CHAIN);
    return new Promise(function () {}); /* never resolves; the page leaves */
  }

  /* --- The claim. Takes the session as an argument. No storage
     read, no module state, no way to lose the session between the
     sign-in and the submit. --- */
  async function submitClaim(s) {
    if (!s || !s.token) throw new Error('Sign in first.');
    if (!s.wallet || !validAddr(CHAIN, s.wallet)) throw new Error('That does not look like a ' + C.label + ' address. Check it and try again.');
    setStatus('Claiming your free one…');
    var row = await statusCheck(s.token);
    if (row) { showClaimed(row); return; }
    var res = await claimPost(s.token, s.wallet);
    if (res && res.already && res.row) { showClaimed(res.row); return; }
    showClaimedNew();
  }

  /* --- Finish a login that died when the wallet app opened. The
     old tab's login promise never resolved, so no horde token was
     saved. But the wallet session itself survives in storage, so
     restore it silently here, then run the login (nonce, proof,
     poll) and submit the claim. The proof still asks the member to
     approve in Anchor, so no payment goes out unapproved. Runs
     once per load, only when a fresh marker says the member
     tapped Claim. --- */
  var resumeAttempted = false;
  async function resumeInterruptedLogin() {
    if (resumeAttempted || claimedDone || CHAIN === 'base' || CHAIN === 'tezos' || CHAIN === 'hedera' || CHAIN === 'stargaze') return;
    resumeAttempted = true;
    /* Lock the button from the start: the restore loads the wallet
       kit, and a tap in that window would run a second login. */
    busy = true;
    claimBtn.disabled = true;
    claimBtn.textContent = 'Claiming…';
    var WL = window.HordeWalletLogin;
    try {
      if (!WL || !WL.restoreWax) {
        setStatus('Your sign in was interrupted when the wallet app opened. Tap Claim to finish it.');
        return;
      }
      setStatus('Your sign in was interrupted. Finishing it now…');
      var restored = null;
      try { restored = await WL.restoreWax(); } catch (e) { restored = null; }
      if (!restored || !restored.actor) {
        setStatus('Your sign in was interrupted when the wallet app opened. Tap Claim to finish it.');
        return;
      }
      sess = await signInForChain();
      saveSession(sess);
      writePending(sess);
      showWallet(sess.wallet);
      await submitClaim(sess);
    } catch (e) {
      setStatus('Nothing was claimed. ' + plainErr(e));
    } finally {
      busy = false;
      if (!claimedDone) {
        claimBtn.disabled = false;
        claimBtn.textContent = claimLabel();
      }
    }
  }

  /* --- Resume after an interrupted tap. Called on load when a
     pending marker and a saved session are both present. It only
     finishes the claim fetch: no sign-in, no payment, no app
     switch. If the sign-in itself was cut off (no session saved),
     it says so and waits for a tap. --- */
  function maybeResumeClaim() {
    if (CHAIN === 'base' || CHAIN === 'tezos' || CHAIN === 'hedera' || CHAIN === 'stargaze') return;
    if (claimedDone) return;
    var pm = readPending();
    if (!pm) return;
    if (!sess || !sess.token) {
      setStatus('Your sign in was interrupted when the wallet app opened. Tap Claim to finish it.');
      return;
    }
    if (!sess.wallet || !validAddr(CHAIN, sess.wallet)) {
      var typed = typedAddr();
      if (validAddr(CHAIN, typed)) { sess.wallet = typed; showWallet(sess.wallet); }
      else {
        setStatus('Your sign in was interrupted. Type your ' + C.label + ' address above, then tap Claim.');
        return;
      }
    }
    setStatus('Finishing your claim…');
    setTimeout(function () { if (!claimedDone) onClaimTap(); }, 600);
  }

  /* --- The one entry point: the Claim button. --- */
  async function onClaimTap() {
    if (busy || claimedDone) return;
    if (!C) { setStatus('Pick a chain on the drop page first.'); return; }
    if (!FREE_OPEN) { setStatus(ENDED_TEXT); return; }
    /* Mark the claim as in progress before any wallet jump, so a
       phone reload on the way back can finish it (see readPending). */
    writePending();
    busy = true;
    claimBtn.disabled = true;
    claimBtn.textContent = 'Claiming…';
    try {
      if (!sess || !sess.token) {
        sess = await signInForChain();
        saveSession(sess);
        writePending(sess);
        showWallet(sess.wallet);
      }
      /* The wallet the piece goes to: the one that just signed in,
         the one on the profile, or the one typed above. A session
         without a wallet for this chain (signed in by email, no
         profile copy on this device) still claims fine once the
         member types the address that is on their profile. */
      if (linkedWallet) sess.wallet = linkedWallet;
      if (!sess.wallet || !validAddr(CHAIN, sess.wallet)) {
        var typed = typedAddr();
        if (!validAddr(CHAIN, typed)) {
          setStatus('Type your ' + C.label + ' address above first.');
          return;
        }
        sess.wallet = typed;
        showWallet(sess.wallet);
      }
      try {
        await submitClaim(sess);
      } catch (e) {
        if (is401(e)) {
          /* The session went stale. Sign in once more, right here,
             and retry once with the fresh session. */
          clearStoredSession();
          sess = await signInForChain();
          saveSession(sess);
          writePending(sess);
          showWallet(sess.wallet);
          await submitClaim(sess);
        } else { throw e; }
      }
    } catch (e) {
      setStatus('Nothing was claimed. ' + plainErr(e));
    } finally {
      busy = false;
      if (!claimedDone) {
        claimBtn.disabled = false;
        claimBtn.textContent = claimLabel();
      }
    }
  }
  function saveSession(s) {
    var WL = window.HordeWalletLogin;
    if (WL) WL.saveSession({ token: s.token, profile_no: s.profile_no, name: '', profile: null, wallet: s.wallet, chain: CHAIN });
  }

  /* --- Page setup. --- */
  function init() {
    /* Chain line first, before any early return, so it never reads blank. */
    if (C) document.getElementById('info-chain').textContent = C.label;
    if (!C) {
      document.getElementById('pay-blurb').textContent = 'Pick a chain on the drop page first.';
      claimBtn.disabled = true;
      return;
    }
    if (CHAIN === 'tezos' && !TEZOS_OPEN) {
      document.getElementById('pay-blurb').textContent = 'Tezos is not open for this drop yet.';
      claimBtn.disabled = true;
      setStatus('Tezos is not open for this drop yet. Pick another chain on the drop page.');
      return;
    }
    if (CHAIN === 'stargaze' && !STARGAZE_OPEN) {
      document.getElementById('pay-blurb').textContent = 'Stargaze is not open for this drop yet.';
      claimBtn.disabled = true;
      setStatus('Stargaze is not open for this drop yet. Pick another chain on the drop page.');
      return;
    }
    if (CHAIN === 'hedera' && !HEDERA_OPEN) {
      document.getElementById('pay-blurb').textContent = 'Hedera is not open for this drop yet.';
      claimBtn.disabled = true;
      setStatus('Hedera is not open for this drop yet. Pick another chain on the drop page.');
      return;
    }
    document.getElementById('addr-label').textContent = C.label;
    document.getElementById('addr-label2').textContent = C.label;
    var chainNote = document.getElementById('chain-note');
    if (CHAIN === 'xrp') chainNote.innerHTML = esc(C.note) + xrpOfferWarningHtml();
    else chainNote.textContent = C.note;
    buyerInput.placeholder = C.placeholder;

    sess = loadStoredSession() || sessionFromMarker();
    if (sess && sess.wallet) showWallet(sess.wallet);
    refreshHelper();

    if (!FREE_OPEN) {
      /* Window ended. No new claims. The button stays dead, but a
         stored session still lets the page show the done card for
         members who already claimed. A pending marker from an
         interrupted tap is moot now. */
      clearPending();
      claimBtn.disabled = true;
      claimBtn.textContent = 'Free window ended';
      setStatus(ENDED_TEXT);
      if (sess && sess.token) {
        statusCheck(sess.token).then(function (row) {
          if (row) showClaimed(row);
        }).catch(function () { /* ended; nothing to sign in for here */ });
      }
      return;
    }

    if (LAUNCH && Date.now() < LAUNCH) {
      setStatus('The free drop opens at 2:00 PM. Come back then.');
      claimBtn.disabled = true;
      claimBtn.textContent = 'Opens at 2:00 PM';
      return;
    }

    if (!sess || !sess.token) {
      if (readPending()) {
        /* A tap was cut off before any token was saved. Restore the
           wallet session and finish the login and the claim now. */
        resumeInterruptedLogin();
      } else if (CHAIN === 'base' || CHAIN === 'tezos' || CHAIN === 'hedera' || CHAIN === 'stargaze') {
        /* No wallet sign in on this page for Base or Tezos: members
           sign in by email first, then link the wallet on their profile. */
        setStatus('Tap ' + claimLabel() + ' and sign with your ' + C.label + ' wallet. No login first. One free per registered member.');
      } else {
        setStatus('Tap ' + claimLabel() + ', scan the code, prove your ' + C.label + ' wallet. No login first. One free per registered member.');
      }
    } else {
      setStatus('Ready. One free per member, and this is yours if you have not claimed one yet.');
      statusCheck(sess.token).then(function (row) {
        if (row) showClaimed(row);
        else maybeResumeClaim();
      }).catch(function (e) {
        /* Stale session on load: clear it quietly. The member has
           not tapped anything yet; the Claim button signs them in. */
        if (is401(e)) { clearStoredSession(); clearPending(); }
        else maybeResumeClaim();
      });
    }

    /* Base and Tezos only: back from login.html with a claim waiting. The
       pending flag is set by signInForChain above, never by WAX/XRP. */
    var pending = null;
    try { pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); } catch (e) {}
    if (pending && pending.chain === CHAIN && (CHAIN === 'base' || CHAIN === 'tezos' || CHAIN === 'hedera' || CHAIN === 'stargaze')) {
      try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
      if (sess && sess.token && (sess.wallet || validAddr(CHAIN, typedAddr()))) {
        if (!sess.wallet) sess.wallet = typedAddr();
        setStatus('Signed in. Claiming your free one now.');
        onClaimTap();
      } else {
        setStatus('Signed in. Type your ' + C.label + ' address below, then tap Claim.');
        buyerInput.focus();
      }
    }
  }

  if (el('helper-door-btn')) el('helper-door-btn').addEventListener('click', onDoorTap);
  if (el('helper-link-btn')) el('helper-link-btn').addEventListener('click', linkDust);
  if (el('helper-sign-btn')) el('helper-sign-btn').addEventListener('click', linkSign);
  if (el('check-landed-btn')) el('check-landed-btn').addEventListener('click', checkLanded);
  claimBtn.addEventListener('click', onClaimTap);
  init();
})();
