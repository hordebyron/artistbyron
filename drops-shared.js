/* drops-shared.js — one place that turns data/drops.json into what the
   market strips, the front-page hero and new-drops.html show.
   Pure functions only, no DOM and no fetch, so the same code runs in the
   browser (window.DropsShared) and under node (module.exports) for tests.
   Rule: every drop value comes from drops.json. The only hardcoded drop
   values left on the pages are the LEGACY rows (Growth From Death),
   which are not in drops.json by design (DESIGN.md) and are kept inline
   on each page. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DropsShared = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* The far-future sentinel the WAX strip has always used for "no end
     date". Auto drops carry it so they keep showing until their status
     flips to soldout, which is what removes them. */
  var FAR_FUTURE = 2000000000;

  function ipfsUrl(cid) {
    return cid ? 'https://gateway.pinata.cloud/ipfs/' + cid : '';
  }
  /* Card images (17 Dec 2026): the Pinata gateway takes ~7s per image,
     so a grid of cards breaks. Cards use a local 800px thumb
     (thumbs/<slug>-800.jpg in the public live bucket, uploaded at build
     time; binaries cannot go through the GitHub push tool) and fall back
     to the gateway original if the thumb is missing. */
  function thumbForSlug(slug, animated) {
    return (slug && /^[a-z0-9-]+$/.test(slug)) ? 'https://tuzzavnacfzveucwhdeq.supabase.co/storage/v1/object/public/live/thumbs/' + slug + '-800.' + (animated ? 'gif' : 'jpg') : '';
  }
  /* Animated art (Byron, 1 Jan 2027, Celebrating): a drop marked
     animated:true in drops.json gets an animated GIF card thumb, so
     the card moves like the piece. Static drops keep the JPEG thumb.
     The gateway original stays the onerror fallback either way. */
  function cardThumb(d) {
    return thumbForSlug(d && d.slug, !!(d && d.animated));
  }
  function cardImage(row) {
    var img = (row && row.image) || '';
    var fb = (row && row.image_fallback) || '';
    if (/gateway\.pinata\.cloud\/ipfs\//.test(img)) {
      var slug = row.slug || slugOf(row.claim_url);
      var thumb = thumbForSlug(slug, !!(row && row.animated));
      if (thumb) return { src: thumb, fallback: img };
    }
    return { src: img, fallback: fb };
  }
  /* Closed card (Byron, 17 Dec 2026): image + Closed label only, no
     Claim button, no LEFT ribbon. */
  function isClosedRow(row) {
    return !!row && (row.badge === 'Closed' || row.price_text === 'Closed');
  }
  function fmtInt(n) {
    var v = Number(n);
    if (!isFinite(v)) return String(n == null ? '' : n);
    return v.toLocaleString('en-US');
  }
  function fmtXrp(n) {
    return String(n == null ? '' : n);
  }
  /* Current price set: free or paid -> prices, doubled -> prices_doubled. */
  function currentPrices(d) {
    if (d.status === 'doubled') return d.prices_doubled || d.prices || {};
    return d.prices || {};
  }
  /* 10-hour display gate (Byron, 5 Dec 2026): a drop that has not
     launched yet stays hidden from every listing — marketplace strips,
     new-drops, front-page hero — until 10 hours before it goes live.
     In the daily cadence that is 10 hours before the current free drop
     ends (next launch = current free end). The direct drop.html?d=
     link is NOT gated: the rehearsal and Byron need direct access
     before launch. Drops with no parseable launch date are
     displayable, as before, so old rows never vanish on a bad date. */
  var DISPLAY_GATE_MS = 10 * 3600 * 1000;
  function isDisplayable(d, nowMs) {
    if (!d) return false;
    var launch = Date.parse(d.free_launch || '');
    if (isNaN(launch)) return true;
    var now = (typeof nowMs === 'number') ? nowMs : Date.now();
    if (now >= launch) return true;
    return (launch - now) <= DISPLAY_GATE_MS;
  }
  function isLive(d, nowMs) {
    // TEST-ONLY entries (test: true) are never live: they must not reach
    // the strips, the hero, or new-drops, even though they sit in
    // drops.json so the generic pages + claim function can render them.
    return !!d && d.status !== 'soldout' && !d.test && isDisplayable(d, nowMs);
  }
  function waxPriceText(d) {
    if (d.status === 'closed') return 'Closed';
    if (d.paid_off) return 'Free for members';
    var p = currentPrices(d);
    return fmtInt(p.wax) + ' WAX / ' + fmtInt(p.dhc) + ' DHC';
  }
  function xrpPriceText(d) {
    if (d.status === 'closed') return 'Closed';
    if (d.paid_off) return 'Free for members';
    var p = currentPrices(d);
    return fmtXrp(p.xrp) + ' XRP / ' + fmtInt(p.horde) + ' $HORDE';
  }
  /* FREE badge from config status + dates: status free -> FREE badge;
     paid / doubled -> no FREE badge. */
  function badgeFor(d) {
    return d.status === 'free' ? 'FREE for members' : (d.status === 'closed' ? 'Closed' : '');
  }
  function claimUrl(d) {
    return 'drop.html?d=' + d.slug;
  }
  function epoch(iso) {
    if (!iso) return 0;
    var t = Date.parse(iso);
    return isNaN(t) ? 0 : Math.floor(t / 1000);
  }

  /* One config drop -> one WAX strip row, same shape as the old inline
     entries, so the strip's paint + claimed-count refresh work unchanged. */
  function toWaxRow(d) {
    return {
      claim_url: claimUrl(d),
      claimed: 0,
      collection: 'myhordeonwax',
      contract: 'hordedrop421',
      drop_id: d.wax_drops ? d.wax_drops.wax : null,
      end_time: FAR_FUTURE,
      image: cardThumb(d) || ipfsUrl(d.art_cid),
      image_fallback: ipfsUrl(d.art_cid),
      max_claimable: d.uncapped ? null : d.supply,
      name: d.title,
      price_text: waxPriceText(d),
      template_id: d.wax_template,
      badge: badgeFor(d),
      animated: !!d.animated,
      /* Strip parity with new-drops (v483): epoch seconds for the ribbon
         and timer button, same as toNewDrop; xrp_taxon for the strip's
         XRP ownership check. Additive only; no existing field changed. */
      launch: epoch(d.free_launch),
      freeEnd: epoch(d.free_end),
      xrp_taxon: (typeof d.xrp_taxon === 'number') ? d.xrp_taxon : null
    };
  }
  /* One config drop -> one XRP strip row, same shape as the old inline
     entries (the XRP strip never carried collection/contract/template).
     Strip parity with new-drops (v491): launch / freeEnd epoch seconds
     for the ribbon and timer button, xrp_taxon for the strip's XRP
     ownership check, template_id for the WAX ownership check. Additive
     only; no existing field changed. */
  function toXrpRow(d) {
    return {
      claim_url: claimUrl(d),
      claimed: 0,
      image: cardThumb(d) || ipfsUrl(d.art_cid),
      image_fallback: ipfsUrl(d.art_cid),
      max_claimable: d.uncapped ? null : d.supply,
      name: d.title,
      price_text: xrpPriceText(d),
      badge: badgeFor(d),
      animated: !!d.animated,
      end_time: 0,
      launch: epoch(d.free_launch),
      freeEnd: epoch(d.free_end),
      xrp_taxon: (typeof d.xrp_taxon === 'number') ? d.xrp_taxon : null,
      template_id: d.wax_template
    };
  }
  /* One config drop -> one new-drops card. launch / freeEnd are epoch
     seconds, the same units the old hardcoded TIMERS map used. */
  function toNewDrop(d) {
    return {
      slug: d.slug,
      claim_url: claimUrl(d),
      image: cardThumb(d) || ipfsUrl(d.art_cid),
      image_fallback: ipfsUrl(d.art_cid),
      name: d.title,
      badge: badgeFor(d),
      animated: !!d.animated,
      max_claimable: d.uncapped ? null : d.supply,
      claimed: null,
      launch: epoch(d.free_launch),
      freeEnd: epoch(d.free_end),
      counter_file: d.counter_file || ''
    };
  }

  /* Front-page hero (31 Dec 2026): the drop OPEN right now wins, newest
     launch first, so a queued drop inside the 10-hour display gate
     (Celebrating at midnight) never pushes the live drop (Year End
     Chaos) off the hero before it opens. With nothing open, the next
     displayable free/paid drop is the hero (Opens in). Soldout and
     doubled drops are not the hero; test-only entries never are.
     Entries with no parseable dates keep the old first-match rule. */
  function pickHero(drops, nowMs) {
    var list = drops || [];
    var now = (typeof nowMs === 'number') ? nowMs : Date.now();
    var open = null, openLaunch = -Infinity;
    var next = null, nextLaunch = Infinity;
    var fallback = null;
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (!d || d.test) continue;
      if (d.status !== 'free' && d.status !== 'paid') continue;
      if (!isDisplayable(d, now)) continue;
      var launch = Date.parse(d.free_launch || '');
      var end = Date.parse(d.free_end || '');
      if (isNaN(launch) || isNaN(end)) { if (!fallback) fallback = d; continue; }
      if (now >= launch && now < end) {
        if (launch > openLaunch) { open = d; openLaunch = launch; }
      } else if (now < launch && launch < nextLaunch) {
        next = d; nextLaunch = launch;
      }
    }
    return open || next || fallback || null;
  }
  /* Next drop coming after the hero: earliest future launch inside the
     10-hour display gate, so the hero can say what opens next without
     announcing a drop Byron has not revealed yet. */
  function pickNext(drops, nowMs, excludeSlug) {
    var list = drops || [];
    var now = (typeof nowMs === 'number') ? nowMs : Date.now();
    var best = null, bestLaunch = Infinity;
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (!d || d.test || d.slug === excludeSlug) continue;
      if (d.status !== 'free' && d.status !== 'paid') continue;
      if (!isDisplayable(d, now)) continue;
      var launch = Date.parse(d.free_launch || '');
      if (isNaN(launch) || now >= launch) continue;
      if (launch < bestLaunch) { best = d; bestLaunch = launch; }
    }
    return best;
  }
  /* Timer phase for a config drop: 'opens' before free_launch, 'free'
     during the free window, 'ended' once free_end has passed. */
  function timerPhase(d, nowMs) {
    var launch = Date.parse(d.free_launch || '');
    var end = Date.parse(d.free_end || '');
    if (isNaN(launch) || isNaN(end)) return 'ended';
    if (nowMs < launch) return 'opens';
    if (nowMs < end) return 'free';
    return 'ended';
  }

  /* Slug for a claim URL, so new-drops can tell a config drop from a
     legacy one. 'drop.html?d=sketchy-stickup' -> 'sketchy-stickup',
     'sketchy-stickup.html' -> 'sketchy-stickup', an external URL passes
     through whole and never matches a config slug. */
  function slugOf(url) {
    if (!url) return '';
    var m = /[?&]d=([^&#]+)/.exec(url);
    if (m) return decodeURIComponent(m[1]);
    var base = String(url).split('/').pop().split('?')[0].split('#')[0];
    if (/\.html?$/.test(base)) return base.replace(/\.html?$/, '');
    return url;
  }

  /* Counter files (data/*-counter.json) hold the live claimed totals.
     Same shapes the old page already handled. */
  function totalFromCounter(c) {
    if (!c) return null;
    if (typeof c.total === 'number') return c.total;
    if (c.minted && typeof c.minted.total === 'number') return c.minted.total;
    if (typeof c.next_mint === 'number') return c.next_mint - 1;
    return null;
  }

  /* new-drops merge: config drops first (newest first, config order),
     then legacy rows from data/wax-drops.json and data/xrp-drops.json.
     A legacy row whose slug is a config drop is skipped: the config row
     wins, with its generic claim URL and its timers. Legacy rows are
     never filtered by end_time: they stay until their entry is removed. */
  function mergeDrops(cfgDrops, wax, xrp, nowMs) {
    var out = [], seen = {}, cfgSlugs = {};
    (cfgDrops || []).forEach(function (d) {
      /* Claim the slug for every real config drop BEFORE the live check:
         a future drop hidden by the display gate must hide its legacy
         twin too. Otherwise the gated-out config row returns early
         without claiming the slug, and the ungated legacy row in
         wax-drops.json / xrp-drops.json leaks the drop into the list
         (seen live 5 Dec 2026: You Will SMILE! 7th on new-drops, 20h
         before launch). Sold-out and test drops do NOT claim early, so
         a sold-out drop still shows through its legacy row as before. */
      if (d && !d.test && d.status !== 'soldout') cfgSlugs[d.slug] = true;
      if (!isLive(d, nowMs)) return;
      var row = toNewDrop(d);
      if (!seen[row.claim_url]) { seen[row.claim_url] = true; out.push(row); }
    });
    function addLegacy(list) {
      (list || []).forEach(function (d) {
        if (!d || !d.claim_url) return;
        if (cfgSlugs[slugOf(d.claim_url)]) return;
        if (seen[d.claim_url]) return;
        seen[d.claim_url] = true;
        out.push({
          slug: slugOf(d.claim_url),
          claim_url: d.claim_url,
          image: d.image || '',
          image_fallback: d.image_fallback || '',
          name: d.name || d.claim_url,
          badge: d.badge || '',
          animated: !!d.animated,
          max_claimable: d.max_claimable,
          claimed: (typeof d.claimed === 'number') ? d.claimed : null,
          launch: 0,
          freeEnd: 0,
          counter_file: ''
        });
      });
    }
    addLegacy(wax && wax.drops);
    addLegacy(xrp && xrp.drops);
    return out;
  }

  /* Counter file for a merged new-drops row: the config file for auto
     drops, the per-drop convention for legacy rows with a plain slug.
     Returns '' when there is no counter to fetch (external URLs). */
  function counterFileFor(row) {
    if (row.counter_file) return row.counter_file;
    if (row.slug && /^[a-z0-9-]+$/.test(row.slug)) return 'data/' + row.slug + '-counter.json';
    return '';
  }

  /* Live counter bucket (6 Dec 2026): watchers publish counters to the
     public Supabase Storage bucket 'live' the moment they write the
     counter file, so pages read live with no GitHub push. The site
     counter file stays the fallback. Pure URL building, no fetch. */
  var LIVE_COUNTERS_URL = 'https://tuzzavnacfzveucwhdeq.supabase.co/storage/v1/object/public/live/counters/';
  function liveCounterUrl(row) {
    var slug = '';
    if (row.counter_file) { var m = /([a-z0-9-]+)-counter\.json$/.exec(row.counter_file); if (m) slug = m[1]; }
    if (!slug && row.slug && /^[a-z0-9-]+$/.test(row.slug)) slug = row.slug;
    return slug ? LIVE_COUNTERS_URL + slug + '-counter.json' : '';
  }

  return {
    FAR_FUTURE: FAR_FUTURE,
    DISPLAY_GATE_MS: DISPLAY_GATE_MS,
    isDisplayable: isDisplayable,
    ipfsUrl: ipfsUrl,
    thumbForSlug: thumbForSlug,
    cardThumb: cardThumb,
    cardImage: cardImage,
    isClosedRow: isClosedRow,
    fmtInt: fmtInt,
    fmtXrp: fmtXrp,
    currentPrices: currentPrices,
    isLive: isLive,
    waxPriceText: waxPriceText,
    xrpPriceText: xrpPriceText,
    badgeFor: badgeFor,
    claimUrl: claimUrl,
    epoch: epoch,
    toWaxRow: toWaxRow,
    toXrpRow: toXrpRow,
    toNewDrop: toNewDrop,
    pickHero: pickHero,
    pickNext: pickNext,
    timerPhase: timerPhase,
    slugOf: slugOf,
    totalFromCounter: totalFromCounter,
    mergeDrops: mergeDrops,
    counterFileFor: counterFileFor,
    liveCounterUrl: liveCounterUrl
  };
});
