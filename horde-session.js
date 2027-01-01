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

  /* Member click tracker (Byron, 31 Dec 2026 Tony, generalized
     1 Jan 2027 for Cryptozeug): "Click me <name>" sits in the
     Profile dropdown and only that member sees it as a button.
     Buttons carry data-click-target (profile number) and
     data-click-name. Clicks post the session token to the
     tony-click Edge Function, which takes the caller profile
     number from the token, never from the caller, checks the
     target against its server allowlist, and records the click
     server-side. The text walks Byron's exact sequence by total
     count: Click me <name>, Again, Click me again, again, harder,
     again, then gone forever after the sixth click. Byron
     (profile #1) sees each count and last click time in the same
     spot instead. Everyone else sees nothing. Adding a member
     later: one nav button plus one allowlist line server-side. */
  function clickCall(action, target, extra) {
    var sess = parse(SESSION_KEY);
    if (!sess || !sess.token) return Promise.reject(new Error('no session'));
    var body = { action: action, token: sess.token, target_profile_no: target };
    if (extra) for (var k in extra) body[k] = extra[k];
    return fetch(SB_URL + '/functions/v1/tony-click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j || j.ok !== true) throw new Error('member-click failed');
        /* Before the generalized backend paste lands, the old
           function ignores the target and answers with Tony's
           stats and no target field. Accept that only for Tony
           himself (target 3); for anyone else it would show the
           wrong count, so treat it as not ready yet. */
        if (j.target_profile_no !== undefined && Number(j.target_profile_no) !== target) {
          throw new Error('member-click wrong target');
        }
        if (j.target_profile_no === undefined && target !== 3) {
          throw new Error('member-click backend not generalized yet');
        }
        return j;
      });
    });
  }
  function clickTexts(name) {
    return ['Click me ' + name, 'Again', 'Click me again', 'again', 'harder', 'again'];
  }
  function applyClickCount(els, texts, count) {
    if (count >= texts.length) {
      els.forEach(function (el) { el.classList.remove('show'); el.disabled = true; });
      return;
    }
    els.forEach(function (el) { el.textContent = texts[count]; });
  }
  function revealClickMe() {
    try {
      var r = read();
      var no = null;
      if (r.session && r.session.profile_no) no = r.session.profile_no;
      else if (r.profile && (r.profile.no || r.profile.profile_no)) no = r.profile.no || r.profile.profile_no;
      else if (r.registration && (r.registration.no || r.registration.profile_no)) no = r.registration.no || r.registration.profile_no;
      no = Number(no);
      if (!no) return;
      /* Group buttons by target: a page may carry the nav twice. */
      var groups = {};
      document.querySelectorAll('.nav-clickme').forEach(function (el) {
        var target = Number(el.getAttribute('data-click-target'));
        if (!target) return;
        if (!groups[target]) groups[target] = { name: el.getAttribute('data-click-name') || '', els: [] };
        groups[target].els.push(el);
      });
      Object.keys(groups).forEach(function (key) {
        var target = Number(key);
        var name = groups[key].name;
        var els = groups[key].els;
        var texts = clickTexts(name);
        if (no !== target && no !== 1) return;
        els.forEach(function (el) { el.classList.add('show'); });
        if (no === 1) {
          clickCall('status', target).then(function (j) {
            var when = j.last_clicked_at ? new Date(j.last_clicked_at).toLocaleString() : 'never';
            els.forEach(function (el) { el.textContent = name + ' clicks: ' + j.count + ' \u00b7 last ' + when; });
          }).catch(function () {
            els.forEach(function (el) { el.classList.remove('show'); });
          });
          return;
        }
        els.forEach(function (el) {
          el.addEventListener('click', function () {
            if (el.disabled) return;
            els.forEach(function (e) { e.disabled = true; });
            var clickKey = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
              : Date.now() + '-' + Math.random().toString(36).slice(2);
            clickCall('click', target, { click_key: clickKey }).then(function (j) {
              applyClickCount(els, texts, j.count);
              if (j.count < texts.length) els.forEach(function (e) { e.disabled = false; });
            }).catch(function () {
              els.forEach(function (e) { e.disabled = false; });
            });
          });
        });
        /* Stay disabled until the server count is known, so a
           finished sequence never flashes back as clickable and
           a not-yet-generalized backend records nothing. */
        clickCall('status', target).then(function (j) {
          applyClickCount(els, texts, j.count);
          if (j.count < texts.length) els.forEach(function (e) { e.disabled = false; });
        }).catch(function () {});
      });
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', revealClickMe);
  else revealClickMe();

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
