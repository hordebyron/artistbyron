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
    panel.hidden = false;
  }
  function showClaimed(row) {
    claimedDone = true;
    clearPending();
    document.getElementById('claim-card').hidden = true;
    doneCard.hidden = false;
    var chainLabel = (CHAINS[row.chain] || {}).label || row.chain;
    var acceptPanel = document.getElementById('xrp-accept');
    if (acceptPanel) acceptPanel.hidden = true;
    if (row.status === 'minted') {
      doneTitle.textContent = 'Your free one is minted';
      doneInfo.innerHTML = '<strong>You already claimed your free one, on ' + esc(chainLabel) + (row.mint ? ' - Mint ' + esc(row.mint) + ' of 20' : '') + '.</strong> One free per member, and that was yours.';
      if (row.chain === 'xrp' && row.token_id) showXrpAccept(row.token_id);
    } else {
      doneTitle.textContent = 'Your free one is on its way';
      doneInfo.innerHTML = '<strong>You already claimed your free one, on ' + esc(chainLabel) + '.</strong> The minions are minting it now, usually a few minutes. One free per member, and that was yours.';
      startPolling();
    }
  }
  function showClaimedNew() {
    claimedDone = true;
    clearPending();
    document.getElementById('claim-card').hidden = true;
    doneCard.hidden = false;
    doneTitle.textContent = 'Claimed';
    doneInfo.innerHTML = '<strong>Your free one on ' + esc(C.label) + ' is being minted.</strong> ' + esc(C.note);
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
        claimBtn.textContent = 'Claim my free one';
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
        claimBtn.textContent = 'Claim my free one';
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
    document.getElementById('chain-note').textContent = C.note;
    buyerInput.placeholder = C.placeholder;

    sess = loadStoredSession() || sessionFromMarker();
    if (sess && sess.wallet) showWallet(sess.wallet);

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
        setStatus('Tap Claim to sign in by email first, then link your ' + C.label + ' wallet on your profile. One free per registered member.');
      } else {
        setStatus('Tap Claim to sign in with your ' + C.label + ' wallet, then your free one goes in right away. One free per registered member.');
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

  claimBtn.addEventListener('click', onClaimTap);
  init();
})();
