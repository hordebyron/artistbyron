/* live-drops.js — drop list files read live from the Supabase 'live'
   bucket (28 Dec 2026, Byron: no daily pushes). Launch/close updates
   drops/<name> in the bucket and every page sees it at once; the
   GitHub copy under data/ is only a fallback if the bucket is down.
   Public read, service-key write only. Shape-checked: a bucket file
   without a drops array is rejected and the fallback is used. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HordeLiveDrops = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var BUCKET = 'https://tuzzavnacfzveucwhdeq.supabase.co/storage/v1/object/public/live/drops/';
  var ALLOWED = { 'drops.json': 1, 'wax-drops.json': 1, 'xrp-drops.json': 1 };
  function valid(j) { return !!j && Array.isArray(j.drops); }
  function fetchLiveJson(name, fetchFn) {
    var f = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f || !ALLOWED[name]) return Promise.reject(new Error('live-drops: bad name ' + name));
    function get(url, timeoutMs) {
      var opts = { cache: 'no-store' };
      var ctl = null;
      if (timeoutMs && typeof AbortController !== 'undefined') {
        ctl = new AbortController(); opts.signal = ctl.signal;
        setTimeout(function () { try { ctl.abort(); } catch (e) {} }, timeoutMs);
      }
      return f(url, opts).then(function (r) {
        if (!r.ok) throw new Error(name + ' ' + r.status);
        return r.json();
      }).then(function (j) {
        if (!valid(j)) throw new Error(name + ' bad shape');
        return j;
      });
    }
    return get(BUCKET + name + '?t=' + Date.now(), 4000)
      .catch(function () { return get('data/' + name + '?t=' + Date.now(), 0); });
  }
  return { BUCKET: BUCKET, fetchLiveJson: fetchLiveJson, valid: valid };
});
