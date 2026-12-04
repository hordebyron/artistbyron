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
