/* Google sign-in / signup (30 Dec 2026). Fail-closed: the button only
   appears when the google-login Edge Function probe says Byron has
   switched it on (GOOGLE_CLIENT_ID secret set). The ID token is always
   verified on the server; this file never trusts it locally. Wallet
   proof still happens at claim/link time, Google only proves email. */
(function () {
  var SB_URL = 'https://tuzzavnacfzveucwhdeq.supabase.co';
  var SB_KEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';
  var probeCache = null;

  function post(body) {
    var ctrl = null;
    try { ctrl = new AbortController(); } catch (e) {}
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 15000) : null;
    return fetch(SB_URL + '/functions/v1/google-login', {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) { return r.json(); })
      .then(function (j) { if (timer) clearTimeout(timer); return j; },
        function () { if (timer) clearTimeout(timer); throw new Error('Google sign-in could not be reached just now. Try email login.'); });
  }

  function probe() {
    if (probeCache) return probeCache;
    probeCache = post({ action: 'probe' }).catch(function () { return { ok: false, enabled: false }; });
    return probeCache;
  }

  /* Mirror the member's own row onto this device, same as email login
     (30 Dec 2026): the crypto nav gate reads horde_profile wallet
     fields, and Google sign-in alone left it empty, so a logged-in
     member lost New Drops and the markets from the SHOP dropdown.
     Bounded and best-effort: sign-in never waits on it for long and
     never fails because of it. */
  function mirrorOwn(token) {
    var ctrl = null;
    try { ctrl = new AbortController(); } catch (e) {}
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 12000) : null;
    return fetch(SB_URL + '/functions/v1/member-lookup', {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read-own', token: token }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (timer) clearTimeout(timer);
      if (!j || !j.ok || !j.profile) return;
      var row = j.profile;
      row.__has = j.has || {};
      (j.wallets || []).forEach(function (r) { if (r && r.chain) row.__has[r.chain] = true; });
      try { localStorage.setItem('horde_profile', JSON.stringify(row)); } catch (e) {}
      try { localStorage.setItem('horde_registration', JSON.stringify({ name: row.name || '', wax: row.wax || '', xrp: row.xrp || '', discord: row.discord || '', kofi: row.kofi || '' })); } catch (e) {}
      if (row.preferred_chain) { try { localStorage.setItem('horde_preferred_chain', row.preferred_chain); } catch (e) {} }
    }).catch(function () { if (timer) clearTimeout(timer); });
  }

  function saveSession(j) {
    try {
      localStorage.setItem('horde_session', JSON.stringify({
        token: j.token, profile_no: j.profile_no, name: j.name || '', expires_at: j.expires_at || ''
      }));
    } catch (e) {}
    if (j.preferred_chain) {
      try { localStorage.setItem('horde_preferred_chain', j.preferred_chain); } catch (e) {}
    }
    return mirrorOwn(j.token);
  }

  var gisLoading = null;
  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    if (gisLoading) return gisLoading;
    gisLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Google sign-in could not load. Try email login.')); };
      document.head.appendChild(s);
    });
    return gisLoading;
  }

  /* Mount a Google button in el. Handlers:
     onSession(j)        signed in (session already saved)
     onNeedsRegister(j, credential)  new person, pick name + chain next
     onError(message)                                        */
  function mount(el, handlers) {
    handlers = handlers || {};
    if (!el) return;
    probe().then(function (p) {
      if (!p || !p.enabled || !p.client_id) return; /* stays hidden */
      return loadGis().then(function () {
        window.google.accounts.id.initialize({
          client_id: p.client_id,
          callback: function (resp) {
            var credential = resp && resp.credential;
            if (!credential) {
              if (handlers.onError) handlers.onError('Google sign-in did not finish. Try again, or use email login.');
              return;
            }
            post({ action: 'login', credential: credential }).then(function (j) {
              if (j && j.ok && j.token) {
                saveSession(j).then(function () {
                  if (handlers.onSession) handlers.onSession(j);
                });
              } else if (j && j.ok && j.needs_register) {
                try { sessionStorage.setItem('horde_google_credential', credential); sessionStorage.setItem('horde_google_name', j.name || ''); sessionStorage.setItem('horde_google_email', j.email || ''); } catch (e) {}
                if (handlers.onNeedsRegister) handlers.onNeedsRegister(j, credential);
              } else if (handlers.onError) {
                handlers.onError((j && j.error) || 'Google sign-in did not go through. Try email login.');
              }
            }).catch(function (e) {
              if (handlers.onError) handlers.onError(e.message);
            });
          }
        });
        el.hidden = false;
        window.google.accounts.id.renderButton(el, {
          theme: 'filled_black', size: 'large', shape: 'pill',
          text: handlers.text || 'signin_with', width: 280
        });
      });
    }).catch(function (e) {
      if (handlers.onError) handlers.onError(e.message);
    });
  }

  /* Finish a Google signup: name + collecting chain, token re-verified
     on the server. Resolves with the session answer. */
  function register(credential, name, preferredChain) {
    return post({
      action: 'register', credential: credential,
      name: name || '', preferred_chain: preferredChain || ''
    }).then(function (j) {
      if (j && j.ok && j.token) {
        try { sessionStorage.removeItem('horde_google_credential'); } catch (e) {}
        return saveSession(j).then(function () { return j; });
      }
      return j;
    });
  }

  window.HordeGoogle = { probe: probe, mount: mount, register: register, saveSession: saveSession };
})();
