/* buy-button.js: the one shared buy button for artistbyron.ca.
   One helper for every surface. No per-page copies.

   How a page wires an item (see README.md for the full contract):
     <section data-buy-item="stickers" data-buy-title="Stickers"
              data-buy-img="art/stickers.jpg" data-buy-note="Shipping included.">
       <select class="buy-select" data-buy-variant aria-label="Choose a sticker pack">
         <option value="sticker-1" data-price-usd="3.50">1 sticker, US$3.50</option>
         ...
       </select>
       <button class="btn" type="button" data-buy-button>Buy now</button>
     </section>
   The variant option VALUE is the backend catalogue sku exactly
   (region/pack are catalogue rows); data-price-usd is display only.
   Optional extra fields inside the same container, named exactly as
   the catalogue variant_options fields (designs, design, size,
   colour, nft_addon):
     <input data-buy-field="designs" data-buy-label="Your design picks">
     <select data-buy-field="size" data-buy-label="Size">...</select>
     <label><input type="checkbox" data-buy-field="nft_addon" data-buy-label="Add the NFT, free"></label>
   The page price is display only. The server catalogue price is the real
   price; this file never sends an amount the server should trust.

   Preference: profiles.preferred_currency wins (read from the cached
   horde_profile / horde_registration copies the site already keeps),
   then the logged-out device pick in localStorage, then US dollars.
   The session token comes from horde_session and is sent in the POST
   body, the same shape update-profile and member-lookup already use.
   profile_no is never sent; the server reads it from the token.

   Classic script, no imports at load. WAX loads WharfKit by dynamic
   import from esm.sh inside try/catch, the one pattern that works on
   this site (see AGENTS.md). Never the jsdelivr module pattern. */
(function (global) {
  'use strict';

  /* ---------------- pure helpers (also unit tested in Node) ---------------- */

  var CURRENCIES = {
    usd: { code: 'usd', label: 'Card (US dollars)', short: 'US dollars', method: 'card', decimals: 2 },
    paypal: { code: 'paypal', label: 'PayPal (US dollars)', short: 'PayPal', method: 'paypal', decimals: 2 },
    xrp: { code: 'xrp', label: 'XRP', short: 'XRP', method: 'xrp', decimals: 2 },
    wax: { code: 'wax', label: 'WAX', short: 'WAX', method: 'wax', decimals: 0 },
    eth: { code: 'eth', label: 'ETH on Base', short: 'ETH (Base)', method: 'eth', decimals: 6 },
    sol: { code: 'sol', label: 'SOL', short: 'SOL', method: 'sol', decimals: 4 },
    xtz: { code: 'xtz', label: 'XTZ', short: 'XTZ', method: 'xtz', decimals: 2 },
    atom: { code: 'atom', label: 'ATOM (Cosmos Hub)', short: 'ATOM', method: 'atom', decimals: 4 }
  };
  /* Day-one methods, in picker order. Solana and Tezos join in phase two;
     they only appear in the picker when they are the saved preference, so
     the buyer sees an honest not-open-yet row instead of a silent swap. */
  var DAY_ONE_METHODS = ['card', 'paypal', 'xrp', 'wax', 'eth', 'atom']; /* ATOM backend verified live 29 Dec 2026 */
  var METHOD_TO_CURRENCY = { card: 'usd', paypal: 'paypal', xrp: 'xrp', wax: 'wax', eth: 'eth', sol: 'sol', xtz: 'xtz', atom: 'atom' };
  /* Canonical backend pay_currency values (buy_orders.pay_currency):
     card is "stripe", never "usd". Preference values stay currencies
     (usd/xrp/wax/eth/sol/xtz); this map is the wire shape. */
  var METHOD_TO_PAY_CURRENCY = { card: 'stripe', paypal: 'paypal', xrp: 'xrp', wax: 'wax', eth: 'eth', atom: 'atom' };

  function normalizeCurrency(value) {
    var v = String(value == null ? '' : value).trim().toLowerCase();
    if (v === 'card' || v === 'dollars' || v === 'dollar') v = 'usd';
    if (v === 'base') v = 'eth';
    return CURRENCIES[v] ? v : null;
  }

  /* Profile wins, then registration copy, then the device pick, then USD.
     A profile copy with no preferred_currency field yet (cached before the
     backend shipped the column) does not erase a device pick; once
     member-lookup returns the field, the profile value is used. */
  function resolvePreference(sources) {
    sources = sources || {};
    var fromProfile = sources.profile && normalizeCurrency(sources.profile.preferred_currency);
    if (fromProfile) return { currency: fromProfile, source: 'profile' };
    var fromReg = sources.registration && normalizeCurrency(sources.registration.preferred_currency);
    if (fromReg) return { currency: fromReg, source: 'registration' };
    var fromLocal = normalizeCurrency(sources.local);
    if (fromLocal) return { currency: fromLocal, source: 'device' };
    return { currency: 'usd', source: 'default' };
  }

  function formatUsd(dollars) {
    var n = Number(dollars);
    if (!isFinite(n)) return '';
    var cents = Math.round(n * 100);
    var whole = Math.floor(cents / 100);
    var rest = cents % 100;
    var grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    if (rest === 0) return '$' + grouped;
    return '$' + grouped + '.' + (rest < 10 ? '0' : '') + rest;
  }

  function formatUsdCents(cents) {
    return formatUsd(Number(cents) / 100);
  }

  /* Byron's wording: "Buy now, $17 worth of XRP". Dollars stay plain. */
  function buttonLabel(priceUsd, preference) {
    var price = formatUsd(priceUsd);
    var cur = normalizeCurrency(preference) || 'usd';
    if (!price || !(Number(priceUsd) > 0)) return 'Buy now';
    if (cur === 'usd') return 'Buy now, ' + price + ' by card';
    if (cur === 'paypal') return 'Buy now, ' + price + ' with PayPal';
    return 'Buy now, ' + price + ' worth of ' + CURRENCIES[cur].short;
  }

  function merchMethods(preference) {
    var methods = ['paypal', 'card'];
    var cur = normalizeCurrency(preference);
    if (cur && ['xrp','wax','eth','atom'].indexOf(cur) >= 0) methods.push(cur);
    return methods;
  }

  function methodForPreference(preference) {
    var cur = normalizeCurrency(preference) || 'usd';
    return CURRENCIES[cur].method;
  }

  function pickerMethods(preference) {
    var methods = DAY_ONE_METHODS.slice();
    var preferred = methodForPreference(preference);
    if (methods.indexOf(preferred) < 0) methods.push(preferred);
    return methods;
  }

  /* Display rounding for a quoted amount. The server computes and stores
     the exact amount; this only formats what the server sent, padding to
     the currency's usual decimals without ever rounding the value down
     in a way that hides a digit the buyer must send. Extra precision
     from the server is kept as sent. */
  function formatQuoteAmount(amount, currency) {
    var cur = normalizeCurrency(currency) || 'usd';
    var raw = String(amount == null ? '' : amount).trim().replace(/,/g, '');
    if (!/^\d+(\.\d+)?$/.test(raw)) return raw;
    var parts = raw.split('.');
    var whole = parts[0].replace(/^0+(?=\d)/, '');
    var frac = parts[1] || '';
    var decimals = CURRENCIES[cur].decimals;
    while (frac.length < decimals) frac += '0';
    frac = frac.replace(/0+$/, '');
    while (frac.length < Math.min(decimals, 2) && cur !== 'wax') frac += '0';
    var grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return frac ? grouped + '.' + frac : grouped;
  }

  /* Quote math mirror for tests and sanity checks only. Rounds UP to the
     currency unit so Byron never under-collects by a fraction. The page
     never quotes from this; the server quote is the one shown. */
  function roundUpQuote(priceUsd, rateUsdPerUnit, currency) {
    var cur = normalizeCurrency(currency) || 'usd';
    var decimals = CURRENCIES[cur].decimals;
    var factor = Math.pow(10, decimals);
    var units = Number(priceUsd) / Number(rateUsdPerUnit);
    if (!isFinite(units) || units <= 0) return null;
    var rounded = Math.ceil(units * factor - 1e-9) / factor;
    return rounded.toFixed(decimals);
  }

  function unavailableMessage(method, serverMessage) {
    if (serverMessage && String(serverMessage).trim()) return String(serverMessage).trim();
    var cur = normalizeCurrency(METHOD_TO_CURRENCY[method] || method);
    var name = cur ? CURRENCIES[cur].label : 'That way to pay';
    if (method === 'sol') return 'Solana payments are not open yet. Card, PayPal, XRP, WAX, ETH on Base and ATOM all work.';
    if (method === 'xtz') return 'Tezos payments are not open yet. Card, PayPal, XRP, WAX, ETH on Base and ATOM all work.';
    if (method === 'card') return 'Card payments are not open right now. PayPal, XRP, WAX, ETH on Base and ATOM still work.';
    if (method === 'paypal') return 'PayPal is not open right now. Card, XRP, WAX, ETH on Base and ATOM still work.';
    return name + ' payments are not open right now. Pick another way to pay below, nothing was charged.';
  }

  function statusLabel(status) {
    var map = {
      quoted: 'Waiting for payment',
      pending: 'Waiting for payment',
      paid: 'Payment received',
      fulfilling: 'Getting your order ready',
      delivered: 'Delivered',
      shipped: 'Shipped',
      expired: 'This quote ran out. Get a fresh amount to try again.',
      failed: 'Something went wrong with this order. Nothing more was charged. Tell Byron and a minion will sort it out.',
      refund_owed: 'A refund is owed on this order and will be sent back the way it came in.',
      refunded: 'Refunded',
      flagged: 'Your payment is being checked by hand. Nothing more to pay. Tell Byron your order note if you need a hand.',
      disputed: 'This payment is being looked at. Tell Byron if you need a hand.'
    };
    return map[String(status || '').toLowerCase()] || 'Checking your order';
  }

  function isFinalStatus(status) {
    return ['delivered', 'shipped', 'expired', 'failed', 'refunded'].indexOf(String(status || '').toLowerCase()) >= 0;
  }

  function countdownText(expiresAt, nowMs) {
    var end = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
    if (!isFinite(end)) return '';
    var left = Math.max(0, Math.round((end - (nowMs || Date.now())) / 1000));
    var m = Math.floor(left / 60);
    var s = left % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  /* Only ever redirect to the real processors. A redirect URL comes from
     the order response; if it points anywhere else, refuse it plainly. */
  function safeRedirectUrl(url, method) {
    try {
      var u = new URL(String(url || ''));
      if (u.protocol !== 'https:') return null;
      var host = u.hostname.toLowerCase();
      if (method === 'card' && (host === 'checkout.stripe.com' || host === 'buy.stripe.com' || host === 'billing.stripe.com')) return u.href;
      if (method === 'paypal' && (host === 'www.paypal.com' || host === 'paypal.com' || host === 'www.sandbox.paypal.com')) return u.href;
      return null;
    } catch (e) { return null; }
  }

  function hexEncode(s) {
    var h = '';
    var str = String(s || '');
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i).toString(16);
      h += (c.length < 2 ? '0' : '') + c;
    }
    return h.toUpperCase();
  }

  function decToBase(amountStr, decimals) {
    var parts = String(amountStr).replace(/,/g, '').split('.');
    var whole = (parts[0] || '0').replace(/^0+/, '') || '0';
    var frac = parts[1] || '';
    while (frac.length < decimals) frac += '0';
    frac = frac.slice(0, decimals);
    var out = (whole + frac).replace(/^0+/, '');
    return out || '0';
  }

  /* Canonical create payload (backend buy-order parser fields exactly:
     action, token, sku, variant, quantity, pay_currency,
     deliver_chain, deliver_wallet, ship, guest_email,
     idempotency_key). No price, no profile_no, ever. */
  function buildCreatePayload(opts) {
    opts = opts || {};
    var payload = {
      action: 'create',
      sku: opts.sku,
      variant: opts.variant || {},
      pay_currency: METHOD_TO_PAY_CURRENCY[opts.method] || opts.method,
      idempotency_key: opts.idempotencyKey || null
    };
    if (opts.ship) payload.ship = opts.ship;
    if (opts.guestEmail) payload.guest_email = opts.guestEmail;
    if (opts.deliverChain && opts.deliverWallet) {
      payload.deliver_chain = opts.deliverChain;
      payload.deliver_wallet = opts.deliverWallet;
    }
    return payload;
  }

  /* Canonical create/status response, one shape for both:
     create replies flat { ok, order_ref, state, sku, title,
     price_usd_cents, pay_currency, exact_amount, quote_expires_at,
     guest_token?, payment { rail, checkout_url, destination|account|
     address, memo, amount, data_hex } }; status replies
     { ok, order { order_ref, state, title, sku, price_usd_cents,
     pay_currency, exact_amount, quote_expires_at } }. */
  function normalizeOrder(res) {
    var o = (res && (res.order || res)) || {};
    var pay = o.payment || {};
    var payCurrency = String(o.pay_currency || '').toLowerCase();
    return {
      order_ref: o.order_ref || null,
      guest_token: o.guest_token || null,
      sku: o.sku || null,
      title: o.title || '',
      price_usd_cents: (o.price_usd_cents != null ? o.price_usd_cents : null),
      pay_currency: payCurrency,
      currency: payCurrency === 'stripe' || payCurrency === 'paypal' ? 'usd' : (normalizeCurrency(payCurrency) || 'usd'),
      exact_amount: (o.exact_amount != null ? String(o.exact_amount) : ''),
      quote_expires_at: o.quote_expires_at || null,
      state: o.state || 'quoted',
      destination: pay.destination || pay.account || pay.address || '',
      memo: pay.memo || o.order_ref || '',
      redirect_url: pay.checkout_url || '',
      data_hex: pay.data_hex || null,
      duplicate: !!o.duplicate
    };
  }

  /* Stripe/PayPal return: shop.html?buy=success&ref=HB-... (or
     buy=cancel). Returns { buy, ref } or null. */
  function parseReturnParams(search) {
    try {
      var q = new URLSearchParams(String(search || ''));
      var buy = q.get('buy');
      var ref = q.get('ref') || '';
      if ((buy === 'success' || buy === 'cancel') && /^HB-[A-Z2-9]{16}$/.test(ref)) {
        return { buy: buy, ref: ref };
      }
    } catch (e) {}
    return null;
  }

  var pure = {
    CURRENCIES: CURRENCIES,
    DAY_ONE_METHODS: DAY_ONE_METHODS,
    normalizeCurrency: normalizeCurrency,
    resolvePreference: resolvePreference,
    formatUsd: formatUsd,
    formatUsdCents: formatUsdCents,
    buttonLabel: buttonLabel,
    methodForPreference: methodForPreference,
    merchMethods: merchMethods,
    pickerMethods: pickerMethods,
    formatQuoteAmount: formatQuoteAmount,
    roundUpQuote: roundUpQuote,
    unavailableMessage: unavailableMessage,
    statusLabel: statusLabel,
    isFinalStatus: isFinalStatus,
    countdownText: countdownText,
    safeRedirectUrl: safeRedirectUrl,
    hexEncode: hexEncode,
    decToBase: decToBase,
    METHOD_TO_PAY_CURRENCY: METHOD_TO_PAY_CURRENCY,
    buildCreatePayload: buildCreatePayload,
    normalizeOrder: normalizeOrder,
    parseReturnParams: parseReturnParams
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = pure;
  }
  if (typeof document === 'undefined') return;

  /* ---------------- browser side ---------------- */

  var SB_URL = 'https://tuzzavnacfzveucwhdeq.supabase.co';
  var SB_KEY = 'sb_publishable_YBqWUrDOLRuRb-XmBWLN6Q_JcNQ2Xn-';
  var PREF_KEY = 'horde_preferred_currency';
  var WAX_CHAIN_ID = '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4';

  function config() {
    var c = global.HORDE_BUY_CONFIG || {};
    return {
      endpoint: c.endpoint || (SB_URL + '/functions/v1/buy-order'),
      statusEndpoint: c.statusEndpoint || (SB_URL + '/functions/v1/buy-order-status'),
      anonKey: c.anonKey || SB_KEY
    };
  }

  function parseLocal(key) {
    try {
      var raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function readPreference() {
    var local = null;
    try { local = global.localStorage.getItem(PREF_KEY); } catch (e) {}
    return resolvePreference({
      profile: parseLocal('horde_profile'),
      registration: parseLocal('horde_registration'),
      local: local
    });
  }

  function sessionToken() {
    var s = parseLocal('horde_session');
    return (s && s.token) || null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function withTimeout(promise, ms, message) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var to = setTimeout(function () {
        if (!done) { done = true; reject(new Error(message || 'That took too long. Nothing was spent.')); }
      }, ms);
      Promise.resolve(promise).then(function (v) {
        if (!done) { done = true; clearTimeout(to); resolve(v); }
      }, function (e) {
        if (!done) { done = true; clearTimeout(to); reject(e); }
      });
    });
  }

  function loadScript(src) {
    return withTimeout(new Promise(function (resolve, reject) {
      var ex = document.querySelector('script[src="' + src + '"]');
      if (ex) return resolve();
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('the wallet tools could not load')); };
      document.head.appendChild(s);
    }), 8000, 'the wallet tools took too long to load');
  }

  var qrLibPromise = null;
  function makeQrImg(uri, alt) {
    if (!qrLibPromise) {
      qrLibPromise = loadScript('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js');
    }
    return qrLibPromise.then(function () {
      var qr = global.qrcode(0, 'M');
      qr.addData(uri);
      qr.make();
      var img = document.createElement('img');
      img.className = 'horde-buy-qr';
      img.src = qr.createDataURL(6, 0);
      img.alt = alt || 'Scan to pay';
      return img;
    });
  }

  /* Create posts to buy-order; status (and the tx_hash verify poke)
     posts to buy-order-status. Apikey header only, token in the body:
     the pattern wallet-login already proves reaches the functions. */
  function buyPost(payload, toStatus) {
    var cfg = config();
    var body = {};
    Object.keys(payload || {}).forEach(function (k) { body[k] = payload[k]; });
    var token = sessionToken();
    if (token && !body.token) body.token = token;
    return withTimeout(fetch(toStatus ? cfg.statusEndpoint : cfg.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.anonKey },
      body: JSON.stringify(body)
    }), 30000, 'Checkout did not answer. Nothing was charged. Try again in a minute.').then(function (r) {
      return r.json().catch(function () { return { ok: false, error: 'bad_response', http_status: r.status }; })
        .then(function (j) { j = j || {}; j._http = r.status; return j; });
    });
  }

  function storeLastOrder(order) {
    try {
      global.localStorage.setItem('horde_last_order', JSON.stringify({
        order_ref: order.order_ref, guest_token: order.guest_token || null, at: Date.now()
      }));
    } catch (e) {}
  }
  function lastOrder() { return parseLocal('horde_last_order'); }

  /* ---------------- styles ----------------
     Compound selectors on purpose: style.css loads after each page's
     inline style and wins ties, so nothing here relies on order alone.
     No .door / .doors names; those are taken site-wide. */
  var STYLE = [
    '.horde-buy-modal{position:fixed;inset:0;z-index:9999;display:none;align-items:flex-start;justify-content:center;overflow-y:auto;background:rgba(10,9,8,.72);padding:18px 12px}',
    '.horde-buy-modal.horde-buy-open{display:flex}',
    '.horde-buy-modal .horde-buy-box{background:var(--panel,#221f1d);color:var(--ink,#e6e1da);border:1px solid var(--line,#3a3633);border-radius:14px;max-width:520px;width:100%;padding:20px;box-sizing:border-box}',
    '.horde-buy-modal .horde-buy-box h3{margin:.1em 0 .4em}',
    '.horde-buy-modal .horde-buy-close{float:right;background:transparent;border:1px solid var(--line,#3a3633);border-radius:999px;color:inherit;width:36px;height:36px;font-size:1.1rem;cursor:pointer}',
    '.horde-buy-modal .horde-buy-img{display:block;width:100%;max-height:38vh;object-fit:contain;background:var(--panel2,#2a2521);border-radius:10px;margin:0 0 12px}',
    '.horde-buy-modal label.horde-buy-label{display:block;font-weight:600;margin:12px 0 4px}',
    '.horde-buy-modal .horde-buy-input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line,#3a3633);border-radius:10px;background:var(--panel2,#2a2521);color:inherit;font:inherit}',
    '.horde-buy-modal .horde-buy-methods{display:grid;gap:8px;margin:8px 0}',
    '.horde-buy-modal .horde-buy-method{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line,#3a3633);border-radius:10px;padding:10px 12px;cursor:pointer}',
    '.horde-buy-modal .horde-buy-method input{margin-top:3px;width:18px;height:18px;accent-color:var(--red,#a31621)}',
    '.horde-buy-modal .horde-buy-method.horde-buy-off{opacity:.65;cursor:default}',
    '.horde-buy-modal .horde-buy-small{font-size:.9rem;color:var(--muted,#9a938b)}',
    '.horde-buy-modal .horde-buy-exact{font-size:1.5rem;font-weight:800;color:var(--gold,#e8b64c);margin:.3em 0}',
    '.horde-buy-modal .horde-buy-status{min-height:1.3em}',
    '.horde-buy-modal .horde-buy-qr{width:220px;height:220px;display:block;margin:10px auto;background:#fff;padding:8px;border-radius:8px}',
    '.horde-buy-modal .horde-buy-actions{display:flex;flex-wrap:wrap;gap:9px;margin:14px 0 4px}',
    '.horde-buy-modal .horde-buy-wallet{word-break:break-all;font-size:.92rem}',
    '.horde-buy-buttons{display:grid;gap:9px;max-width:420px}',
    '.horde-buy-buttons .horde-buy-choice{display:flex;align-items:center;gap:10px;justify-content:center;width:100%}',
    '.horde-buy-buttons .horde-buy-icon{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:0 0 28px;border:1px dashed currentColor;border-radius:6px;font-size:.72rem;font-weight:800}'
  ].join('\n');

  function ensureStyle() {
    if (document.getElementById('horde-buy-style')) return;
    var st = document.createElement('style');
    st.id = 'horde-buy-style';
    st.textContent = STYLE;
    document.head.appendChild(st);
  }

  /* ---------------- checkout modal ---------------- */

  var modal = null;
  var state = null;

  function ensureModal() {
    ensureStyle();
    if (modal) return modal;
    modal = document.createElement('div');
    modal.className = 'horde-buy-modal';
    modal.innerHTML = '<div class="horde-buy-box" role="dialog" aria-modal="true" aria-labelledby="horde-buy-title">'
      + '<button class="horde-buy-close" type="button" aria-label="Close checkout">&times;</button>'
      + '<div class="horde-buy-body"></div></div>';
    document.body.appendChild(modal);
    modal.querySelector('.horde-buy-close').addEventListener('click', closeModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal.classList.contains('horde-buy-open')) closeModal();
    });
    return modal;
  }

  function closeModal() {
    if (!modal) return;
    modal.classList.remove('horde-buy-open');
    document.body.style.overflow = '';
    if (state) {
      if (state.countdownTimer) clearInterval(state.countdownTimer);
      if (state.pollTimer) clearInterval(state.pollTimer);
      state.attempt++;
    }
  }

  function bodyEl() { return modal.querySelector('.horde-buy-body'); }

  function collectItem(container) {
    var variantSel = container.querySelector('[data-buy-variant]');
    var variants = [];
    if (variantSel) {
      Array.prototype.forEach.call(variantSel.options, function (opt) {
        variants.push({
          value: opt.value,
          label: opt.getAttribute('data-label') || opt.textContent.trim(),
          price_usd: Number(opt.getAttribute('data-price-usd') || container.getAttribute('data-buy-price-usd') || 0)
        });
      });
    }
    var fields = [];
    container.querySelectorAll('[data-buy-field]').forEach(function (el) {
      fields.push({
        name: el.getAttribute('data-buy-field'),
        label: el.getAttribute('data-buy-label') || el.getAttribute('data-buy-field'),
        type: el.type === 'checkbox' ? 'checkbox' : (el.tagName === 'SELECT' ? 'select' : 'text'),
        required: el.hasAttribute('data-buy-required'),
        placeholder: el.getAttribute('placeholder') || '',
        value: el.type === 'checkbox' ? !!el.checked : (el.value || ''),
        options: el.tagName === 'SELECT' ? Array.prototype.map.call(el.options, function (o) { return { value: o.value, label: o.textContent.trim() }; }) : null
      });
    });
    var imgEl = container.querySelector('img');
    return {
      card_id: container.getAttribute('data-buy-item'),
      title: container.getAttribute('data-buy-title') || (container.querySelector('h3') ? container.querySelector('h3').textContent.trim() : 'This piece'),
      img: container.getAttribute('data-buy-img') || (imgEl ? imgEl.getAttribute('src') : ''),
      img_alt: imgEl ? (imgEl.getAttribute('alt') || '') : '',
      note: container.getAttribute('data-buy-note') || '',
      physical: container.getAttribute('data-buy-physical') !== 'no',
      price_usd: Number(container.getAttribute('data-buy-price-usd') || (variants[0] && variants[0].price_usd) || 0),
      variants: variants,
      variant: variantSel ? variantSel.value : (container.getAttribute('data-buy-variant') || ''),
      fields: fields
    };
  }

  function selectedVariant(item) {
    for (var i = 0; i < item.variants.length; i++) {
      if (item.variants[i].value === item.variant) return item.variants[i];
    }
    return item.variants[0] || { value: item.variant || '', label: '', price_usd: item.price_usd };
  }

  function newIdemKey() {
    var a = new Uint8Array(12);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(a);
    else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return 'web-' + Array.prototype.map.call(a, function (b) {
      return (b < 16 ? '0' : '') + b.toString(16);
    }).join('');
  }

  function openCheckout(container, forcedMethod) {
    var item = collectItem(container);
    var pref = readPreference();
    ensureModal();
    state = {
      expandMethods: false,
      item: item,
      preference: pref.currency,
      method: forcedMethod || methodForPreference(pref.currency),
      unavailable: {},
      order: null,
      attempt: 0,
      idemKey: newIdemKey(),
      countdownTimer: null,
      pollTimer: null
    };
    modal.classList.add('horde-buy-open');
    document.body.style.overflow = 'hidden';
    renderChoose('');
    var close = modal.querySelector('.horde-buy-close');
    if (close) close.focus();
  }

  function methodRows() {
    return pickerMethods(state.preference).map(function (method) {
      var cur = CURRENCIES[METHOD_TO_CURRENCY[method]];
      var off = state.unavailable[method];
      var checked = state.method === method && !off ? ' checked' : '';
      var note = off ? '<span class="horde-buy-small">' + esc(off) + '</span>'
        : (method === 'card' || method === 'paypal'
          ? '<span class="horde-buy-small">US dollars, secure checkout</span>'
          : '<span class="horde-buy-small">Exact amount shown before your wallet opens</span>');
      return '<label class="horde-buy-method' + (off ? ' horde-buy-off' : '') + '">'
        + '<input type="radio" name="horde-buy-method" value="' + method + '"' + checked + (off ? ' disabled' : '') + '>'
        + '<span><strong>' + esc(cur.label) + '</strong><br>' + note + '</span></label>';
    }).join('');
  }

  function fieldRows() {
    return state.item.fields.map(function (f, i) {
      var id = 'horde-buy-field-' + i;
      if (f.type === 'checkbox') {
        return '<p><label><input type="checkbox" id="' + id + '" data-field-index="' + i + '"' + (f.value ? ' checked' : '') + '> ' + esc(f.label) + '</label></p>';
      }
      if (f.type === 'select') {
        var opts = (f.options || []).map(function (o) {
          return '<option value="' + esc(o.value) + '"' + (o.value === f.value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
        }).join('');
        return '<label class="horde-buy-label" for="' + id + '">' + esc(f.label) + '</label>'
          + '<select class="horde-buy-input" id="' + id + '" data-field-index="' + i + '">' + opts + '</select>';
      }
      return '<label class="horde-buy-label" for="' + id + '">' + esc(f.label) + (f.required ? '' : ' <span class="horde-buy-small">(if it applies)</span>') + '</label>'
        + '<input class="horde-buy-input" id="' + id + '" data-field-index="' + i + '" type="text" autocomplete="off" placeholder="' + esc(f.placeholder) + '" value="' + esc(f.value) + '">';
    }).join('');
  }

  function renderChoose(message) {
    var item = state.item;
    var variant = selectedVariant(item);
    var variantHtml = '';
    if (item.variants.length > 1) {
      variantHtml = '<label class="horde-buy-label" for="horde-buy-variant">Choose</label>'
        + '<select class="horde-buy-input" id="horde-buy-variant">'
        + item.variants.map(function (v) {
          return '<option value="' + esc(v.value) + '"' + (v.value === item.variant ? ' selected' : '') + '>'
            + esc(v.label) + ', US' + esc(formatUsd(v.price_usd)) + '</option>';
        }).join('') + '</select>';
    } else if (variant.label) {
      variantHtml = '<p>' + esc(variant.label) + '</p>';
    }
    var imgHtml = item.img
      ? '<a href="#" data-buy-img-link aria-label="' + esc(item.title) + '"><img class="horde-buy-img" src="' + esc(item.img) + '" alt="' + esc(item.img_alt) + '"></a>'
      : '';
    bodyEl().innerHTML = imgHtml
      + '<h3 id="horde-buy-title">' + esc(item.title) + '</h3>'
      + '<p class="horde-buy-exact">US' + esc(formatUsd(variant.price_usd)) + '</p>'
      + (item.note ? '<p class="horde-buy-small">' + esc(item.note) + '</p>' : '')
      + '<p class="horde-buy-label">Paying with: ' + esc(preferenceLabel(METHOD_TO_CURRENCY[state.method])) + '</p>'
      + '<p><button type="button" class="btn ghost" id="horde-buy-another" aria-expanded="false">Pay another way</button></p>'
      + '<div id="horde-buy-method-wrap" hidden><div class="horde-buy-methods">' + methodRows() + '</div>'
      + '<p><label><input type="checkbox" id="horde-buy-remember" checked> Remember this as how I like to pay</label></p></div>'
      + variantHtml
      + fieldRows()
      + (item.physical ? shipHtml() : '')
      + deliverHtml()
      + '<p class="horde-buy-status" aria-live="polite">' + esc(message || '')
        .replace('&lt;a href=&quot;login.html&quot;&gt;Log in&lt;/a&gt;', '<a href="login.html">Log in</a>') + '</p>'
      + '<div class="horde-buy-actions"><button class="btn" type="button" id="horde-buy-continue">'
      + esc(continueLabel()) + '</button></div>'
      + '<p class="horde-buy-small">Prices are in US dollars, shipping included where the card says so. Crypto amounts are converted when you tap continue and held for 10 minutes. You will see the exact amount before any wallet opens.</p>';

    var imgLink = bodyEl().querySelector('[data-buy-img-link]');
    if (imgLink) imgLink.addEventListener('click', function (e) { e.preventDefault(); closeModal(); });
    var vSel = bodyEl().querySelector('#horde-buy-variant');
    if (vSel) vSel.addEventListener('change', function () {
      state.item.variant = vSel.value;
      state.idemKey = newIdemKey();
      renderChoose('');
    });
    bodyEl().querySelectorAll('[data-field-index]').forEach(function (el) {
      el.addEventListener('change', function () { readFields(); });
      el.addEventListener('input', function () { readFields(); });
    });
    var another = bodyEl().querySelector('#horde-buy-another');
    if (another) another.addEventListener('click', function () {
      var wrap = bodyEl().querySelector('#horde-buy-method-wrap');
      wrap.hidden = !wrap.hidden;
      another.setAttribute('aria-expanded', wrap.hidden ? 'false' : 'true');
    });
    bodyEl().querySelectorAll('input[name="horde-buy-method"]').forEach(function (radio) {
      radio.addEventListener('change', function () {
        state.method = radio.value;
        state.idemKey = newIdemKey();
        var rem = bodyEl().querySelector('#horde-buy-remember');
        if (rem && rem.checked) setPreference(METHOD_TO_CURRENCY[radio.value]);
        var btn = bodyEl().querySelector('#horde-buy-continue');
        if (btn) btn.textContent = continueLabel();
      });
    });
    var dChain = bodyEl().querySelector('#horde-buy-deliver-chain');
    if (dChain) dChain.addEventListener('change', function () {
      var prof = parseLocal('horde_profile') || {};
      var w = bodyEl().querySelector('#horde-buy-deliver-wallet');
      if (w) w.value = prof[dChain.value] || '';
    });
    bodyEl().querySelector('#horde-buy-continue').addEventListener('click', createOrder);
  }

  /* Structured shipping, the canonical ship object. Required for every
     physical order: card/PayPal checkout here does not collect an
     address, so this is the address Byron ships to. Email is asked
     only when logged out (guest_email); members are reached through
     their profile. */
  function shipHtml() {
    var guest = !sessionToken();
    return '<p class="horde-buy-label">Where does it ship?</p>'
      + '<label class="horde-buy-label" for="horde-buy-ship-name">Name</label>'
      + '<input class="horde-buy-input" id="horde-buy-ship-name" autocomplete="name">'
      + '<label class="horde-buy-label" for="horde-buy-ship-line1">Street address</label>'
      + '<input class="horde-buy-input" id="horde-buy-ship-line1" autocomplete="address-line1">'
      + '<label class="horde-buy-label" for="horde-buy-ship-line2">Apartment or unit <span class="horde-buy-small">(if it applies)</span></label>'
      + '<input class="horde-buy-input" id="horde-buy-ship-line2" autocomplete="address-line2">'
      + '<label class="horde-buy-label" for="horde-buy-ship-city">City</label>'
      + '<input class="horde-buy-input" id="horde-buy-ship-city" autocomplete="address-level2">'
      + '<label class="horde-buy-label" for="horde-buy-ship-region">Province or state <span class="horde-buy-small">(if it applies)</span></label>'
      + '<input class="horde-buy-input" id="horde-buy-ship-region" autocomplete="address-level1">'
      + '<label class="horde-buy-label" for="horde-buy-ship-postal">Postal code</label>'
      + '<input class="horde-buy-input" id="horde-buy-ship-postal" autocomplete="postal-code">'
      + '<label class="horde-buy-label" for="horde-buy-ship-country">Country</label>'
      + '<input class="horde-buy-input" id="horde-buy-ship-country" autocomplete="country-name">'
      + (guest
        ? '<label class="horde-buy-label" for="horde-buy-email">Email for your order</label>'
          + '<input class="horde-buy-input" id="horde-buy-email" type="email" autocomplete="email" placeholder="you@example.com">'
          + '<p class="horde-buy-small">You are buying as a guest. The email is how Byron reaches you about shipping.</p>'
        : '');
  }

  function hasNftField() {
    return state.item.fields.some(function (f) { return f.name === 'nft_addon'; });
  }

  /* Deliver chain + wallet for the free NFT add-on (and digital
     pieces). The server checks the wallet sits on the member profile;
     prefilled from the cached profile copy when it has one. */
  function deliverHtml() {
    if (!hasNftField() && state.item.physical) return '';
    var prof = parseLocal('horde_profile') || {};
    var chain = prof.xrp ? 'xrp' : (prof.wax ? 'wax' : (prof.base ? 'base' : 'xrp'));
    var wallet = prof[chain] || '';
    return '<div id="horde-buy-deliver">'
      + '<label class="horde-buy-label" for="horde-buy-deliver-chain">Free NFT lands on</label>'
      + '<select class="horde-buy-input" id="horde-buy-deliver-chain">'
      + ['xrp', 'wax', 'base'].map(function (c) {
        return '<option value="' + c + '"' + (c === chain ? ' selected' : '') + '>'
          + (c === 'base' ? 'Base' : c.toUpperCase()) + '</option>';
      }).join('') + '</select>'
      + '<label class="horde-buy-label" for="horde-buy-deliver-wallet">Wallet on your profile</label>'
      + '<input class="horde-buy-input" id="horde-buy-deliver-wallet" autocomplete="off" value="' + esc(wallet) + '">'
      + '<p class="horde-buy-small">Only needed with the free NFT ticked. It must be a wallet linked on your profile.</p></div>';
  }

  function continueLabel() {
    var variant = selectedVariant(state.item);
    if (state.method === 'card') return 'Continue, ' + formatUsd(variant.price_usd) + ' by card';
    if (state.method === 'paypal') return 'Continue, ' + formatUsd(variant.price_usd) + ' with PayPal';
    var cur = CURRENCIES[METHOD_TO_CURRENCY[state.method]];
    return 'See the exact ' + cur.short + ' amount for ' + formatUsd(variant.price_usd);
  }

  function readFields() {
    bodyEl().querySelectorAll('[data-field-index]').forEach(function (el) {
      var f = state.item.fields[Number(el.getAttribute('data-field-index'))];
      if (!f) return;
      f.value = el.type === 'checkbox' ? !!el.checked : el.value;
    });
  }

  function setStatus(html) {
    var el = bodyEl().querySelector('.horde-buy-status');
    if (el) el.innerHTML = html;
  }

  function readShip() {
    function val(id) {
      var el = bodyEl().querySelector(id);
      return el ? el.value.trim() : '';
    }
    var ship = {
      name: val('#horde-buy-ship-name'),
      line1: val('#horde-buy-ship-line1'),
      line2: val('#horde-buy-ship-line2'),
      city: val('#horde-buy-ship-city'),
      region: val('#horde-buy-ship-region'),
      postal: val('#horde-buy-ship-postal'),
      country: val('#horde-buy-ship-country')
    };
    Object.keys(ship).forEach(function (k) { if (!ship[k]) delete ship[k]; });
    return ship;
  }

  function createOrder() {
    readFields();
    var item = state.item;
    var method = state.method;
    var missing = item.fields.filter(function (f) { return f.required && !String(f.value || '').trim(); });
    if (missing.length) {
      setStatus('One thing first: ' + esc(missing[0].label) + '.');
      return;
    }
    var variant = {};
    item.fields.forEach(function (f) {
      if (f.type === 'checkbox') variant[f.name] = !!f.value;
      else if (String(f.value || '').trim()) variant[f.name] = String(f.value).trim();
    });
    var ship = item.physical ? readShip() : null;
    if (item.physical) {
      var need = [['name', 'your name'], ['line1', 'your street address'],
        ['city', 'your city'], ['postal', 'your postal code'], ['country', 'your country']];
      for (var i = 0; i < need.length; i++) {
        if (!ship[need[i][0]]) {
          setStatus('Add ' + need[i][1] + ' first, so Byron knows where to send it. Nothing was charged.');
          var el = bodyEl().querySelector('#horde-buy-ship-' + need[i][0]);
          if (el) el.focus();
          return;
        }
      }
    }
    var emailEl = bodyEl().querySelector('#horde-buy-email');
    var email = emailEl ? emailEl.value.trim() : '';
    if (!sessionToken() && item.physical && !email) {
      setStatus('Add your email first, so your order can find you. Nothing was charged.');
      if (emailEl) emailEl.focus();
      return;
    }
    var wantsNft = variant.nft_addon === true;
    var deliverChain = null;
    var deliverWallet = null;
    if (wantsNft || !item.physical) {
      if (!sessionToken()) {
        setStatus('The free NFT add-on needs a Horde profile so it lands in your wallet. <a href="login.html">Log in</a>, or untick it. Nothing was charged.');
        return;
      }
      var dc = bodyEl().querySelector('#horde-buy-deliver-chain');
      var dw = bodyEl().querySelector('#horde-buy-deliver-wallet');
      deliverChain = dc ? dc.value : null;
      deliverWallet = dw ? dw.value.trim() : '';
      if (!deliverChain || !deliverWallet) {
        setStatus('Pick the chain and wallet the free NFT lands in. It must be a wallet linked on your profile.');
        if (dw) dw.focus();
        return;
      }
    }
    var btn = bodyEl().querySelector('#horde-buy-continue');
    if (btn) { btn.disabled = true; btn.textContent = 'Getting your exact amount...'; }
    setStatus('One moment. The amount is being locked in for 10 minutes.');
    var attempt = ++state.attempt;
    buyPost(buildCreatePayload({
      sku: selectedVariant(item).value,
      method: method,
      variant: variant,
      ship: ship,
      guestEmail: !sessionToken() ? email : null,
      deliverChain: deliverChain,
      deliverWallet: deliverWallet,
      idempotencyKey: state.idemKey
    })).then(function (res) {
      if (attempt !== state.attempt) return;
      if (!res || res.ok !== true) {
        handleOrderFailure(res, method);
        return;
      }
      state.order = normalizeOrder(res);
      storeLastOrder(state.order);
      renderQuote();
    }).catch(function () {
      if (attempt !== state.attempt) return;
      renderChoose('Checkout could not be reached just now. Nothing was charged. Try again in a minute, or pick another way to pay.');
    });
  }

  function pickAnotherMethod() {
    var methods = pickerMethods(state.preference);
    for (var i = 0; i < methods.length; i++) {
      if (!state.unavailable[methods[i]]) { state.method = methods[i]; return; }
    }
  }

  function handleOrderFailure(res, method) {
    var code = String((res && res.code) || '');
    var message = (res && typeof res.error === 'string' && res.error !== 'bad_response')
      ? res.error : '';
    if (code === 'rail_unavailable' || (res && res._http === 503 && code !== 'rate_unavailable')) {
      state.unavailable[method] = unavailableMessage(method, message);
      pickAnotherMethod();
      state.expandMethods = true;
      state.idemKey = newIdemKey();
      renderChoose(state.unavailable[method]);
      return;
    }
    if (code === 'rate_unavailable' || code === 'provider_failed') {
      /* Transient: keep the method offered, say it plainly. */
      renderChoose(message || unavailableMessage(method, ''));
      return;
    }
    if (code === 'sold_out' || code === 'reserved') {
      renderChoose(message || 'That one just sold out. Nothing was charged.');
      return;
    }
    if (res && res._http === 401) {
      renderChoose((message || 'Please log in first, then tap buy again. Nothing was charged.')
        + ' <a href="login.html">Log in</a>');
      return;
    }
    if (res && (res._http === 404 || res._http === 0)) {
      renderChoose('Checkout is not open yet. Nothing was charged. Check back soon, or tell Byron in the Horde Discord.');
      return;
    }
    renderChoose(message || 'That did not go through. Nothing was charged. Try again in a minute, or pick another way to pay.');
  }

  function renderQuote() {
    var order = state.order;
    var item = state.item;
    var variant = selectedVariant(item);
    var cur = CURRENCIES[order.currency] || CURRENCIES.usd;
    var priceCents = order.price_usd_cents != null ? order.price_usd_cents : Math.round(variant.price_usd * 100);
    var exact = order.exact_amount
      ? formatQuoteAmount(order.exact_amount, order.currency) + ' ' + cur.short
      : 'US' + formatUsdCents(priceCents);
    var isFiat = state.method === 'card' || state.method === 'paypal';
    bodyEl().innerHTML = '<h3 id="horde-buy-title">' + esc(order.title || item.title) + '</h3>'
      + (variant.label ? '<p>' + esc(variant.label) + '</p>' : '')
      + '<p class="horde-buy-small">Price US' + esc(formatUsdCents(priceCents)) + '. This is the exact amount:</p>'
      + '<p class="horde-buy-exact">' + esc(exact) + '</p>'
      + '<p class="horde-buy-small" data-buy-countdown></p>'
      + (order.destination && !isFiat
        ? '<p class="horde-buy-small">It goes to <span class="horde-buy-wallet">' + esc(order.destination) + '</span> with the order note <strong>' + esc(order.order_ref) + '</strong>. The note is how your payment is matched, please keep it.</p>'
        : '')
      + '<p class="horde-buy-status" aria-live="polite"></p>'
      + '<div class="horde-buy-qr-slot"></div>'
      + '<div class="horde-buy-actions">'
      + '<button class="btn" type="button" id="horde-buy-pay">' + esc(payLabel(exact)) + '</button>'
      + '<button class="btn ghost" type="button" id="horde-buy-back">Pick another way to pay</button>'
      + '</div>'
      + '<p class="horde-buy-small">If anything fails after you pay, you can choose a retry, another way to pay, or a full refund. Nothing is held quietly.</p>';
    bodyEl().querySelector('#horde-buy-back').addEventListener('click', function () {
      stopTimers();
      renderChoose('No problem. Nothing was charged.');
    });
    bodyEl().querySelector('#horde-buy-pay').addEventListener('click', payOrder);
    startCountdown();
  }

  function payLabel(exact) {
    if (state.method === 'card') return 'Pay ' + exact + ' by card';
    if (state.method === 'paypal') return 'Pay ' + exact + ' with PayPal';
    return 'Pay ' + exact;
  }

  function stopTimers() {
    if (state.countdownTimer) clearInterval(state.countdownTimer);
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.countdownTimer = null;
    state.pollTimer = null;
  }

  function startCountdown() {
    var order = state.order;
    var el = bodyEl().querySelector('[data-buy-countdown]');
    if (!el || !order.quote_expires_at) {
      if (el) el.textContent = 'This amount is held for 10 minutes.';
      return;
    }
    function tick() {
      var left = countdownText(order.quote_expires_at);
      var end = Date.parse(order.quote_expires_at);
      if (isFinite(end) && end <= Date.now()) {
        clearInterval(state.countdownTimer);
        el.textContent = 'This amount just ran out. Get a fresh amount, nothing was charged.';
        var pay = bodyEl().querySelector('#horde-buy-pay');
        if (pay) {
          pay.textContent = 'Get a fresh amount';
          pay.disabled = false;
          pay.onclick = function () { stopTimers(); renderChoose(''); createOrderSoon(); };
        }
        return;
      }
      el.textContent = 'This amount is held for ' + left + ' more. After that, get a fresh amount before paying.';
    }
    tick();
    state.countdownTimer = setInterval(tick, 1000);
  }

  function createOrderSoon() {
    /* renderChoose just rebuilt the form; the buyer taps continue again
       with their choices still in place, so no silent new quote. */
    setStatus('Tap continue to lock in a fresh amount for 10 minutes.');
  }

  /* ---------------- payment paths ---------------- */

  function payOrder() {
    var btn = bodyEl().querySelector('#horde-buy-pay');
    if (btn) btn.disabled = true;
    var attempt = ++state.attempt;
    var done = function () {
      if (attempt === state.attempt && btn && document.body.contains(btn)) btn.disabled = false;
    };
    var run;
    if (state.method === 'card' || state.method === 'paypal') run = payRedirect();
    else if (state.method === 'wax') run = payWax(attempt);
    else if (state.method === 'xrp') run = payXrp(attempt);
    else if (state.method === 'eth') run = payBase(attempt);
    else if (state.method === 'atom') run = payAtom(attempt);
    else {
      state.unavailable[state.method] = unavailableMessage(state.method, '');
      pickAnotherMethod();
      renderChoose(state.unavailable[state.method] || unavailableMessage(state.method, ''));
      return;
    }
    Promise.resolve(run).then(done, function (e) {
      if (attempt !== state.attempt) return;
      setStatus('That did not go through. Nothing was spent. ' + esc(e && e.message ? e.message : ''));
      done();
    });
  }

  function payRedirect() {
    var order = state.order;
    var url = safeRedirectUrl(order.redirect_url, state.method);
    if (!url) {
      setStatus(unavailableMessage(state.method, ''));
      return Promise.resolve();
    }
    setStatus('Opening the secure checkout. Your order is saved, and this page will show its status when you come back.');
    storeLastOrder(order);
    global.location.href = url;
    return Promise.resolve();
  }

  var waxKit = null;
  var waxSession = null;
  function getWaxSession() {
    if (waxSession) return Promise.resolve(waxSession);
    var kitPromise = waxKit ? Promise.resolve(waxKit) : withTimeout(Promise.all([
      import('https://esm.sh/@wharfkit/session@4.0.2'),
      import('https://esm.sh/@wharfkit/web-renderer@4.0.2'),
      import('https://esm.sh/@wharfkit/wallet-plugin-anchor@4.0.2'),
      import('https://esm.sh/@wharfkit/wallet-plugin-cloudwallet@4.0.2')
    ]), 15000, 'the WAX wallet tools took too long to load').then(function (m) {
      waxKit = new m[0].SessionKit({
        appName: 'artistbyron',
        chains: [{ id: WAX_CHAIN_ID, url: 'https://wax.greymass.com' }],
        ui: new m[1].WebRenderer(),
        walletPlugins: [new m[2].WalletPluginAnchor(), new m[3].WalletPluginCloudWallet()]
      });
      return waxKit;
    });
    return kitPromise.then(function (kit) { return kit.login(); }).then(function (res) {
      waxSession = res.session;
      return waxSession;
    });
  }

  function waxQuantity(amount) {
    var parts = String(amount).replace(/,/g, '').split('.');
    var frac = parts[1] || '';
    while (frac.length < 8) frac += '0';
    return (parts[0] || '0') + '.' + frac.slice(0, 8) + ' WAX';
  }

  function payWax(attempt) {
    var order = state.order;
    setStatus('Opening your WAX wallet. Approve the exact amount shown above.');
    return getWaxSession().then(function (sess) {
      if (attempt !== state.attempt) return null;
      var actor = String(sess.actor);
      /* Plain object authorization. WharfKit 4.0.2 sessions have no
         authorization property; sess.authorization is undefined and
         Anchor refuses it. This shape is the proven one. */
      return sess.transact({
        actions: [{
          account: 'eosio.token',
          name: 'transfer',
          authorization: [{ actor: actor, permission: 'active' }],
          data: { from: actor, to: order.destination, quantity: waxQuantity(order.exact_amount), memo: order.order_ref }
        }]
      });
    }).then(function (res) {
      if (!res || attempt !== state.attempt) return;
      var tx = (res && res.response && res.response.transaction_id) || (res && res.transaction_id) || '';
      afterCryptoPayment(tx);
    }).catch(function (e) {
      if (attempt !== state.attempt) return;
      setStatus('That did not go through. Nothing was spent. ' + esc(e && e.message ? e.message : 'Check your WAX wallet and try again.'));
      var btn = bodyEl().querySelector('#horde-buy-pay');
      if (btn) btn.disabled = false;
    });
  }

  var xrpKit = null;
  var xrpAddress = null;
  function showXrpQr(uri, link) {
    var slot = bodyEl().querySelector('.horde-buy-qr-slot');
    if (!slot) return;
    slot.innerHTML = '';
    if (uri) {
      makeQrImg(uri, 'Scan with Xaman').then(function (img) { slot.appendChild(img); }).catch(function () {});
    }
    if (link) {
      var p = document.createElement('p');
      var a = document.createElement('a');
      a.className = 'btn';
      a.href = link;
      a.textContent = 'Open in Xaman';
      p.appendChild(a);
      slot.appendChild(p);
    }
  }

  function xrpFallbackQr() {
    var order = state.order;
    /* Xaman detect link carries amount and destination. The order note
       still matters, so say it plainly beside the code. */
    var uri = 'https://xumm.app/detect/request:' + order.destination + '?amount=' + encodeURIComponent(order.exact_amount);
    setStatus('Scan with Xaman, or tap the link on your phone. Please add the order note <strong>' + esc(order.order_ref) + '</strong> so your payment is matched.');
    showXrpQr(uri, uri);
    startStatusPolling();
  }

  function getXrpKit() {
    if (xrpKit) return Promise.resolve(xrpKit);
    return loadScript('https://cdn.jsdelivr.net/npm/@xrpl-wallet-kit/browser@0.3.3/dist/xrpl-wallet-kit.iife.js').then(function () {
      if (typeof global.XRPLWalletKit === 'undefined' || !global.XRPLWalletKit.createWalletKit) {
        throw new Error('the wallet tools could not load');
      }
      xrpKit = global.XRPLWalletKit.createWalletKit({
        network: 'mainnet',
        wallets: ['xaman', 'joey-wallet'],
        xamanClientId: '09e6660d-6fce-4f1c-991f-7b0497ef709d',
        autoReconnect: true
      });
      var mgr = xrpKit.manager || xrpKit;
      if (mgr && typeof mgr.on === 'function') {
        mgr.on('qr', function (ev) {
          if (!ev) return;
          showXrpQr(ev.uri || ev.deeplink || '', ev.deeplink || ev.uri || '');
        });
      }
      return xrpKit;
    });
  }

  function normAddress(a) {
    if (!a) return null;
    if (typeof a === 'string') return a;
    return a.address || a.account || a.id || null;
  }

  function payXrp(attempt) {
    var order = state.order;
    setStatus('Opening Xaman. Approve the exact amount shown above, with the order note.');
    return getXrpKit().then(function (kit) {
      var mgr = kit.manager || kit;
      var connect = xrpAddress ? Promise.resolve(xrpAddress) : (function () {
        var reconnect = (mgr && typeof mgr.autoReconnect === 'function')
          ? Promise.resolve(mgr.autoReconnect()).catch(function () {})
          : Promise.resolve();
        return reconnect.then(function () {
          var acct = (mgr && typeof mgr.getAccount === 'function') ? mgr.getAccount() : null;
          xrpAddress = normAddress(acct);
          if (xrpAddress) return xrpAddress;
          return kit.connect('xaman').then(function (res) {
            xrpAddress = normAddress(res && res.account);
            return xrpAddress;
          });
        });
      })();
      return connect.then(function (addr) {
        if (!addr) throw new Error('The wallet did not return an address. Tap pay to try again.');
        if (attempt !== state.attempt) return null;
        setStatus('Your wallet is asking you to approve sending ' + esc(formatQuoteAmount(order.exact_amount, 'xrp')) + ' XRP with the order note <strong>' + esc(order.order_ref) + '</strong>.');
        var tx = {
          TransactionType: 'Payment',
          Account: addr,
          Destination: order.destination,
          Amount: decToBase(order.exact_amount, 6),
          Memos: [{ Memo: { MemoData: hexEncode(order.order_ref) } }]
        };
        return mgr.signAndSubmit({ txJson: tx, methodHint: 'sendPayment' });
      });
    }).then(function (signed) {
      if (!signed || attempt !== state.attempt) return;
      if (signed.rejected) throw new Error('cancelled in the wallet');
      var tx = signed.hash || signed.txHash || (signed.result && signed.result.hash) || '';
      afterCryptoPayment(tx);
    }).catch(function (e) {
      if (attempt !== state.attempt) return;
      if (e && /cancel|reject|denied/i.test(String(e.message || ''))) {
        setStatus('Cancelled in the wallet. Nothing was spent.');
      } else {
        xrpFallbackQr();
      }
      var btn = bodyEl().querySelector('#horde-buy-pay');
      if (btn) btn.disabled = false;
    });
  }

  function baseQrFallback(message) {
    var order = state.order;
    var wei = decToBase(order.exact_amount, 18);
    var uri = 'ethereum:' + order.destination + '@8453?value=' + wei + '&data=' + (order.data_hex || ('0x' + hexEncode(order.order_ref).toLowerCase()));
    setStatus(esc(message) + ' Or scan this code with your phone wallet. The amount and order note are filled in.');
    var slot = bodyEl().querySelector('.horde-buy-qr-slot');
    if (slot) {
      slot.innerHTML = '';
      makeQrImg(uri, 'Scan to pay on Base').then(function (img) { slot.appendChild(img); }).catch(function () {});
      var p = document.createElement('p');
      var a = document.createElement('a');
      a.className = 'btn';
      a.href = uri;
      a.textContent = 'Open in your wallet';
      p.appendChild(a);
      slot.appendChild(p);
    }
    startStatusPolling();
  }

  function payBase(attempt) {
    var order = state.order;
    if (!global.ethereum || typeof global.ethereum.request !== 'function') {
      baseQrFallback('No Base wallet was found in this browser.');
      return Promise.resolve();
    }
    setStatus('Opening your wallet. Approve the exact amount shown above.');
    /* Never await a wallet call without a timeout. A locked or
       unconnected wallet can leave eth_requestAccounts unsettled
       forever, and a stuck promise is a dead button with no error. */
    return withTimeout(global.ethereum.request({ method: 'eth_requestAccounts' }), 30000,
      'Your wallet did not answer in this tab. Make sure your wallet is unlocked and connected to this site, then tap pay again.')
      .then(function (accounts) {
        var from = accounts && accounts[0];
        if (!from) throw new Error('no account was shared');
        return withTimeout(global.ethereum.request({ method: 'eth_chainId' }), 30000, 'Your wallet did not answer in this tab.')
          .then(function (chainId) {
            if (parseInt(chainId, 16) === 8453) return from;
            setStatus('Switching your wallet to the Base network.');
            return withTimeout(global.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2105' }] }), 30000,
              'Your wallet did not answer in this tab.')
              .catch(function (e) {
                if (e && e.code === 4902) {
                  return global.ethereum.request({
                    method: 'wallet_addEthereumChain',
                    params: [{ chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] }]
                  });
                }
                throw new Error('your wallet is not on the Base network. Switch to Base and tap pay again.');
              })
              .then(function () { return from; });
          });
      })
      .then(function (from) {
        if (attempt !== state.attempt) return null;
        setStatus('Your wallet is asking you to approve sending ' + esc(formatQuoteAmount(order.exact_amount, 'eth')) + ' ETH on Base.');
        var weiHex = '0x' + BigInt(decToBase(order.exact_amount, 18)).toString(16);
        return withTimeout(global.ethereum.request({
          method: 'eth_sendTransaction',
          params: [{ from: from, to: order.destination, value: weiHex, data: order.data_hex || ('0x' + hexEncode(order.order_ref).toLowerCase()) }]
        }), 120000, 'Your wallet did not answer. If you approved it, check your wallet activity before tapping pay again, so you do not pay twice.');
      })
      .then(function (txHash) {
        if (!txHash || attempt !== state.attempt) return;
        afterCryptoPayment(txHash);
      })
      .catch(function (e) {
        if (attempt !== state.attempt) return;
        var msg = String((e && e.message) || '');
        if (/did not answer|not on the Base/i.test(msg)) {
          baseQrFallback(msg);
        } else if (e && e.code === 4001) {
          setStatus('Cancelled in the wallet. Nothing was spent.');
        } else {
          setStatus('That did not go through. Nothing was spent. ' + esc(msg));
        }
        var btn = bodyEl().querySelector('#horde-buy-pay');
        if (btn) btn.disabled = false;
      });
  }

  /* ATOM is manual-send: Keplr/Leap have no simple page popup here.
     Buyer sends exact amount + order note memo from their own wallet,
     taps I sent it, checker verifies memo+amount on Cosmos Hub. */
  function payAtom(attempt) {
    var order = state.order;
    setStatus('Send exactly ' + esc(formatQuoteAmount(order.exact_amount, 'atom')) + ' ATOM on Cosmos Hub to <span class="horde-buy-wallet">' + esc(order.destination) + '</span> with memo <strong>' + esc(order.order_ref) + '</strong> in Keplr or Leap. The memo is how your payment is matched. Then tap below.');
    var btn = bodyEl().querySelector('#horde-buy-pay');
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'I sent it, check my payment';
      btn.onclick = function () { if (attempt === state.attempt) afterCryptoPayment(null); };
    }
    return Promise.resolve();
  }

  function afterCryptoPayment(txHash) {
    var order = state.order;
    stopTimers();
    bodyEl().innerHTML = '<h3 id="horde-buy-title">Payment sent</h3>'
      + '<p>Thank you. Your payment is being checked against your order now. This usually takes a minute.</p>'
      + (txHash ? '<p class="horde-buy-small">Transaction: <span class="horde-buy-wallet">' + esc(txHash) + '</span></p>' : '')
      + '<p class="horde-buy-status" aria-live="polite">' + esc(statusLabel('pending')) + '</p>'
      + '<div class="horde-buy-actions"><button class="btn ghost" type="button" id="horde-buy-done">Done</button></div>'
      + '<p class="horde-buy-small">If anything fails after payment, you can choose a retry, another way to pay, or a full refund. Tell Byron with your order note <strong>' + esc(order.order_ref) + '</strong>.</p>';
    bodyEl().querySelector('#horde-buy-done').addEventListener('click', closeModal);
    /* Verify poke: status endpoint with the tx hash as a hint for the
       checker (stored on the order, never trusted as proof), then poll
       status. The hourly sweep is the backstop if this tab closes. */
    buyPost({
      action: 'status', order_ref: order.order_ref,
      guest_token: order.guest_token || undefined, tx_hash: txHash || undefined
    }, true).catch(function () { return null; })
      .then(function () { startStatusPolling(); });
  }

  function startStatusPolling() {
    var order = state.order;
    if (!order || !order.order_ref) return;
    if (state.pollTimer) clearInterval(state.pollTimer);
    var tries = 0;
    function poll() {
      tries++;
      buyPost({
        action: 'status', order_ref: order.order_ref,
        guest_token: order.guest_token || undefined
      }, true).then(function (res) {
          if (!res || res.ok !== true) return;
          var fresh = normalizeOrder(res);
          order.state = fresh.state;
          var el = bodyEl() && bodyEl().querySelector('.horde-buy-status');
          if (el && modal.classList.contains('horde-buy-open')) {
            el.textContent = statusLabel(fresh.state);
          }
          if (isFinalStatus(fresh.state) || fresh.state === 'paid' || tries >= 60) {
            clearInterval(state.pollTimer);
            state.pollTimer = null;
          }
        })
        .catch(function () {});
    }
    poll();
    state.pollTimer = setInterval(poll, 5000);
  }

  /* Stripe/PayPal return (shop.html?buy=success&ref=HB-...): show the
     order state, never a dead end. Status needs the member session or
     the guest token saved at create; without either, say so plainly
     with the order note and how to get help. */
  function handleReturn() {
    var ret = parseReturnParams(global.location && global.location.search);
    if (!ret) return;
    try {
      global.history.replaceState(null, '', global.location.pathname + global.location.hash);
    } catch (e) {}
    ensureModal();
    var saved = lastOrder();
    var guestToken = saved && saved.order_ref === ret.ref ? saved.guest_token : null;
    state = {
      item: null, preference: 'usd', method: 'card', unavailable: {},
      order: { order_ref: ret.ref, guest_token: guestToken, state: 'quoted' },
      attempt: 0, idemKey: null, countdownTimer: null, pollTimer: null
    };
    modal.classList.add('horde-buy-open');
    document.body.style.overflow = 'hidden';
    if (ret.buy === 'cancel') {
      bodyEl().innerHTML = '<h3 id="horde-buy-title">Checkout cancelled</h3>'
        + '<p>Nothing was charged. Your order note was <strong>' + esc(ret.ref) + '</strong>. '
        + 'Pick the item again below whenever you are ready, the amount will be locked in fresh.</p>'
        + '<div class="horde-buy-actions"><button class="btn" type="button" id="horde-buy-done">Back to the shop</button></div>';
      bodyEl().querySelector('#horde-buy-done').addEventListener('click', closeModal);
      return;
    }
    bodyEl().innerHTML = '<h3 id="horde-buy-title">Thank you</h3>'
      + '<p>Your payment is being checked against your order now. This usually takes a minute.</p>'
      + '<p class="horde-buy-status" aria-live="polite">Checking your order</p>'
      + '<div class="horde-buy-actions"><button class="btn ghost" type="button" id="horde-buy-done">Done</button></div>'
      + '<p class="horde-buy-small">Your order note is <strong>' + esc(ret.ref) + '</strong>. '
      + 'If this page cannot show your order, log in with the account you bought with and check again, '
      + 'or tell Byron your order note and a minion will sort it out.</p>';
    bodyEl().querySelector('#horde-buy-done').addEventListener('click', closeModal);
    /* One status read first: a 404 here means no session/guest token
       on this device, so say that instead of polling forever. */
    buyPost({
      action: 'status', order_ref: ret.ref, guest_token: guestToken || undefined
    }, true).then(function (res) {
      var el = bodyEl().querySelector('.horde-buy-status');
      if (!res || res.ok !== true) {
        if (el) el.textContent = 'We cannot show this order on this device yet. '
          + 'Log in with the account you bought with, or tell Byron your order note above.';
        return;
      }
      if (el) el.textContent = statusLabel(normalizeOrder(res).state);
      startStatusPolling();
    }).catch(function () {
      var el = bodyEl().querySelector('.horde-buy-status');
      if (el) el.textContent = 'Checking is taking a while. Your order note above is the one to tell Byron if you need a hand.';
    });
  }


  /* Preferred-first (Byron, 29 Dec 2026): one money choice, remembered.
     Guest: browser. Member: profile via update-profile (fail-closed:
     until backend allowlist lands, device copy still works and we say so
     in the return value, never silently). */
  /* update-profile is a different endpoint than buy-order; savePreference
     posts there directly. */
  function savePreferenceProfile(currency) {
    var cur = normalizeCurrency(currency); var token = sessionToken();
    if (!cur || !token) return Promise.resolve(false);
    var cfg = config();
    return withTimeout(fetch(SB_URL + '/functions/v1/update-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.anonKey, Authorization: 'Bearer ' + cfg.anonKey },
      body: JSON.stringify({ action: 'save', token: token, fields: { preferred_currency: cur } })
    }), 20000, 'slow').then(function (r) { return r.json(); }).then(function (res) {
      var saved = !!(res && res.ok && Array.isArray(res.saved) && res.saved.indexOf('preferred_currency') >= 0);
      if (saved) {
        try { var c = parseLocal('horde_profile'); if (c) { c.preferred_currency = cur; global.localStorage.setItem('horde_profile', JSON.stringify(c)); } } catch (e) {}
      }
      return saved;
    }).catch(function () { return false; });
  }
  function setPreference(currency) {
    var cur = normalizeCurrency(currency);
    if (!cur) return Promise.resolve({ ok: false });
    try { global.localStorage.setItem(PREF_KEY, cur); } catch (e) {}
    try { var reg = parseLocal('horde_registration'); if (reg) { reg.preferred_currency = cur; global.localStorage.setItem('horde_registration', JSON.stringify(reg)); } } catch (e) {}
    /* Profile copy would outrank device in readPreference; update it too
       so the button changes now even before server save lands. */
    try { var prof = parseLocal('horde_profile'); if (prof) { prof.preferred_currency = cur; global.localStorage.setItem('horde_profile', JSON.stringify(prof)); } } catch (e) {}
    try { document.dispatchEvent(new CustomEvent('horde:preferred-currency', { detail: { currency: cur } })); } catch (e) {}
    relabelAll(); renderPayStrips();
    return savePreferenceProfile(cur).then(function (saved) {
      return { ok: true, where: saved ? 'profile' : 'device' };
    });
  }
  function preferenceLabel(currency) {
    var cur = normalizeCurrency(currency) || readPreference().currency;
    return cur === 'usd' ? 'Card' : CURRENCIES[cur].short;
  }
  /* Shop top strip: <div data-pay-strip></div> renders
     "Paying with: ATOM · Change" and a collapsed choice list. */
  function renderPayStrips() {
    document.querySelectorAll('[data-pay-strip]').forEach(function (el) {
      var cur = readPreference().currency;
      var opts = DAY_ONE_METHODS.map(function (m) {
        var c = METHOD_TO_CURRENCY[m];
        return '<option value="' + c + '"' + (c === cur ? ' selected' : '') + '>' + esc(CURRENCIES[c].label) + '</option>';
      }).join('');
      el.innerHTML = '<p class="pay-strip">Paying with: <strong>' + esc(preferenceLabel(cur)) + '</strong> '
        + '<button type="button" class="pay-change" aria-expanded="false">Change</button> '
        + '<span class="pay-choose" hidden><label>How do you like to pay? <select class="pay-select">' + opts + '</select></label> '
        + '<span class="small">Buy buttons use this. Prices stay in US dollars, exact amount shows before you pay.</span></span></p>';
      var btn = el.querySelector('.pay-change'), choose = el.querySelector('.pay-choose'), sel = el.querySelector('.pay-select');
      btn.addEventListener('click', function () {
        choose.hidden = !choose.hidden;
        btn.setAttribute('aria-expanded', choose.hidden ? 'false' : 'true');
        if (!choose.hidden) sel.focus();
      });
      sel.addEventListener('change', function () { setPreference(sel.value); });
    });
  }

  /* ---------------- button wiring ---------------- */

  function labelButton(btn) {
    var container = btn.closest('[data-buy-item]') || btn.parentElement;
    if (!container) return;
    var item = collectItem(container);
    var variant = selectedVariant(item);
    var method = btn.getAttribute('data-buy-method');
    if (!method) {
      btn.textContent = buttonLabel(variant.price_usd, readPreference().currency);
      return;
    }
    var price = formatUsd(variant.price_usd);
    var label = method === 'paypal' ? 'PayPal, ' + price
      : method === 'card' ? 'Credit card, ' + price
      : CURRENCIES[method].short + ', ' + price + ' worth';
    btn.innerHTML = '<span class="horde-buy-icon" data-pay-icon="' + method + '" aria-hidden="true"></span><span>' + esc(label) + '</span>';
    btn.setAttribute('aria-label', 'Buy with ' + label);
  }

  function expandMerchButtons(root) {
    ensureStyle();
    (root || document).querySelectorAll('[data-buy-buttons="merch"] [data-buy-button]').forEach(function (btn) {
      if (btn.getAttribute('data-buy-method')) return;
      var group = document.createElement('div');
      group.className = 'horde-buy-buttons';
      merchMethods(readPreference().currency).forEach(function (method) {
        var b = document.createElement('button');
        b.className = 'btn horde-buy-choice' + (method === 'card' ? ' ghost' : '');
        b.type = 'button';
        b.setAttribute('data-buy-button', '');
        b.setAttribute('data-buy-method', method);
        group.appendChild(b);
      });
      btn.parentNode.replaceChild(group, btn);
    });
  }

  function wire(root) {
    expandMerchButtons(root);
    (root || document).querySelectorAll('[data-buy-button]').forEach(function (btn) {
      if (btn.__hordeBuyWired) { labelButton(btn); return; }
      btn.__hordeBuyWired = true;
      labelButton(btn);
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var container = btn.closest('[data-buy-item]');
        if (container) openCheckout(container, btn.getAttribute('data-buy-method') || null);
      });
      var container = btn.closest('[data-buy-item]');
      if (container) {
        var sel = container.querySelector('[data-buy-variant]');
        if (sel && !sel.__hordeBuyWired) {
          sel.__hordeBuyWired = true;
          sel.addEventListener('change', function () {
            container.querySelectorAll('[data-buy-button]').forEach(labelButton);
          });
          sel.addEventListener('click', function (e) { e.stopPropagation(); });
        }
      }
    });
  }

  function relabelAll() {
    document.querySelectorAll('.horde-buy-buttons').forEach(function (group) {
      var first = group.querySelector('[data-buy-button]');
      if (!first) return;
      var placeholder = document.createElement('button');
      placeholder.type = 'button';
      placeholder.setAttribute('data-buy-button', '');
      group.parentNode.replaceChild(placeholder, group);
    });
    wire(document);
  }

  global.HordeBuy = {
    wire: wire,
    relabelAll: relabelAll,
    openCheckout: openCheckout,
    readPreference: readPreference,
    setPreference: setPreference,
    preferenceLabel: preferenceLabel,
    renderPayStrips: renderPayStrips,
    pure: pure
  };

  document.addEventListener('horde:preferred-currency', relabelAll);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { wire(document); renderPayStrips(); handleReturn(); });
  } else {
    wire(document);
    renderPayStrips();
    handleReturn();
  }
})(typeof window !== 'undefined' ? window : globalThis);
