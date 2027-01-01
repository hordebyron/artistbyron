/* HordeSession — one shared session read + one shared logout for the whole site.
   Built 3 Dec 2026 (WharfKit docs review). NEW FILE: no page loads it yet, so
   wiring it in is a separate step per page (see P1/P2/P9 in
   horde/security-fixes/wharfkit-docs-review/simplification-audit.md).
   Plain script, no imports. Attaches window.HordeSession. */

/* One Supabase config (P9). The publishable key is public by design; the
   service key NEVER appears in any site file. */
var HordeSession = (function () {
  var SB_URL = 'https://tuzzavnacfzveucwhdeq.supabase.co';
  var SB_KEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';

  var SESSION_KEY = 'horde_session';
  var PROFILE_KEY = 'horde_profile';
  var REG_KEY = 'horde_registration';
  var PROVEN_KEY = 'horde_proven';
  var EMAIL_LOGIN_KEY = 'horde_email_login';
  var ALL_KEYS = [SESSION_KEY, PROFILE_KEY, REG_KEY, PROVEN_KEY, EMAIL_LOGIN_KEY];

  function parse(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  /* One session read (P1). Returns { session, profile, registration },
     each null when absent or unparseable. The session token is the only
     server-validated key; profile/registration are local copies. */
  function read() {
    return {
      session: parse(SESSION_KEY),
      profile: parse(PROFILE_KEY),
      registration: parse(REG_KEY)
    };
  }

  /* One "am I logged in?" rule (P1). Session token wins; else a stored
     profile; else a stored registration. Replaces the three competing
     "known" / loggedIn() checks that disagreed across pages. Note: this
     is the LOCAL answer only. Whether the token is still valid server-side
     is decided by the Edge Function on the next authed call (401 = stale). */
  function isLoggedIn() {
    var r = read();
    if (r.session && r.session.token) return true;
    if (r.profile && (r.profile.name || r.profile.wax || r.profile.xrp || r.profile.base || r.profile.sol)) return true;
    if (r.registration && (r.registration.name || r.registration.wax || r.registration.xrp || r.registration.base || r.registration.sol)) return true;
    return false;
  }

  function clearLocal() {
    ALL_KEYS.forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
  }

  /* One logout (P2). 1) Tells the server to delete the session rows
     (scope "all" = every session for this profile, so logging out on one
     device kills the token on every browser and device). 2) Removes all
     five local keys. 3) Logs out any live wallet kit, if one exists.
     4) Goes to the front page. The server call uses fetch with keepalive
     and a 3-second race, so a slow or dead server never traps the user
     on the page; local data is cleared either way. Never throws.
     Header note (verified live 3 Dec 2026): send ONLY the apikey header.
     The gateway rejects `Authorization: Bearer <publishable key>` with
     UNAUTHORIZED_INVALID_JWT_FORMAT, and sendBeacon cannot carry headers
     at all (apikey in the query string 401s with NO_AUTH_HEADER), so the
     beacon path must not be used. Apikey header alone reaches the
     function fine (verified on wallet-login logout + nonce, and on
     claim-drop status). */
  async function logout() {
    var tok = null;
    try {
      var s = parse(SESSION_KEY);
      if (s && s.token) tok = s.token;
    } catch (e) {}
    if (tok) {
      try {
        await Promise.race([
          fetch(SB_URL + '/functions/v1/wallet-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', apikey: SB_KEY },
            body: JSON.stringify({ action: 'logout', token: tok, scope: 'all' }),
            keepalive: true
          }),
          new Promise(function (res) { setTimeout(res, 3000); })
        ]);
      } catch (e) {}
    }
    clearLocal();
    try { if (window.__loginKit) await window.__loginKit.logout(); } catch (e) {}
    try { if (window.__mktKit) await window.__mktKit.logout(); } catch (e) {}
    /* __waxKit is never assigned anywhere on the site (verified 3 Dec 2026);
       no call to it here on purpose. */
    location.href = 'index.html';
  }

  /* Tony click tracker (Byron, 31 Dec 2026): "Click me Tony" sits in the
     Profile dropdown and only Tony (profile #3) sees it as a button.
     Clicks post his session token to the tony-click Edge Function, which
     takes the profile number from the token, never from the caller, and
     records the click server-side. The text walks Byron's exact
     sequence by total count: Click me Tony, Again, Click me again,
     again, harder, again, then gone forever after the sixth click.
     Byron (profile #1) sees the count and last click
     time in the same spot instead. Everyone else sees nothing. */
  function tonyCall(action, extra) {
    var sess = parse(SESSION_KEY);
    if (!sess || !sess.token) return Promise.reject(new Error('no session'));
    var body = { action: action, token: sess.token };
    if (extra) for (var k in extra) body[k] = extra[k];
    return fetch(SB_URL + '/functions/v1/tony-click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j || j.ok !== true) throw new Error('tony-click failed');
        return j;
      });
    });
  }
  var TONY_TEXTS = ['Click me Tony', 'Again', 'Click me again', 'again', 'harder', 'again'];
  function applyTonyCount(els, count) {
    if (count >= TONY_TEXTS.length) {
      els.forEach(function (el) { el.classList.remove('show'); el.disabled = true; });
      return;
    }
    els.forEach(function (el) { el.textContent = TONY_TEXTS[count]; });
  }
  function revealTony() {
    try {
      var r = read();
      var no = null;
      if (r.session && r.session.profile_no) no = r.session.profile_no;
      else if (r.profile && (r.profile.no || r.profile.profile_no)) no = r.profile.no || r.profile.profile_no;
      else if (r.registration && (r.registration.no || r.registration.profile_no)) no = r.registration.no || r.registration.profile_no;
      no = Number(no);
      if (no !== 3 && no !== 1) return;
      var els = document.querySelectorAll('.nav-tony');
      if (!els.length) return;
      els.forEach(function (el) { el.classList.add('show'); });
      if (no === 1) {
        tonyCall('status').then(function (j) {
          var when = j.last_clicked_at ? new Date(j.last_clicked_at).toLocaleString() : 'never';
          els.forEach(function (el) { el.textContent = 'Tony clicks: ' + j.count + ' · last ' + when; });
        }).catch(function () {
          els.forEach(function (el) { el.classList.remove('show'); });
        });
        return;
      }
      els.forEach(function (el) {
        el.disabled = false;
        el.addEventListener('click', function () {
          if (el.disabled) return;
          els.forEach(function (e) { e.disabled = true; });
          var key = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
            : Date.now() + '-' + Math.random().toString(36).slice(2);
          tonyCall('click', { click_key: key }).then(function (j) {
            applyTonyCount(els, j.count);
            if (j.count < TONY_TEXTS.length) els.forEach(function (e) { e.disabled = false; });
          }).catch(function () {
            els.forEach(function (e) { e.disabled = false; });
          });
        });
      });
      tonyCall('status').then(function (j) {
        applyTonyCount(els, j.count);
      }).catch(function () {});
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', revealTony);
  else revealTony();

  return {
    SB_URL: SB_URL,
    SB_KEY: SB_KEY,
    SESSION_KEY: SESSION_KEY,
    PROFILE_KEY: PROFILE_KEY,
    REG_KEY: REG_KEY,
    PROVEN_KEY: PROVEN_KEY,
    EMAIL_LOGIN_KEY: EMAIL_LOGIN_KEY,
    read: read,
    isLoggedIn: isLoggedIn,
    clearLocal: clearLocal,
    logout: logout
  };
})();
