/* Horde Books: the Colouring Book and the Stamp Book (Byron, 2 Dec 2026).
   Members find pages and stamps hiding around the site and they stick in
   their book. Storage for now is this device only, keyed by profile number:
   localStorage key 'horde_books_<profile_no>'. The server home for these
   is the member_collections table (see ~/workspace/horde/books/) — once
   that table exists and the read/write is wired up, this file is where the
   swap happens: same collect/has/counts calls, different store.

   Rotation (Byron, 2 Dec): the daily sticker shows on the front page and
   changes when a new crypto drop launches (data/daily-sticker.json); the
   BONUS sticker hides once a day (hidden-finds.js, rotation + 13); one
   colouring page every three days. The same find for everyone that day.
   Duplicates stack: finding the same item again on a later day adds a
   second copy, and the book shows the count. One find per day per item:
   an item already found today does not show again until tomorrow. No
   points for finding, ever. Drop stickers also reconcile from the
   server: after the daily-sticker-claim status call returns, the album
   stamps what the server says this profile owns into the book via
   ensure(), so the album follows the account, not this browser
   (Byron, 4 Dec 2026). */
var HordeBooks = (function () {
  var ROTATION_START = '2026-12-02'; /* day 1: Derp Cat Patch + Colour Me */
  function session() {
    try { return JSON.parse(localStorage.getItem('horde_session') || 'null'); }
    catch (e) { return null; }
  }
  function profileNo() {
    var s = session();
    return (s && s.profile_no) ? String(s.profile_no) : null;
  }
  function storeKey() { return 'horde_books_' + (profileNo() || 'guest'); }
  /* Byron's day: his clock is UTC-5 fixed, no daylight savings. The
     rotation runs on his day, not the visitor's local day, so everyone
     everywhere sees the same find on the same day. Returns
     { dateStr: 'YYYY-MM-DD', dayIndex: days since ROTATION_START }. */
  function byronDay(whenMs) {
    var ms = (typeof whenMs === 'number') ? whenMs : Date.now();
    var b = new Date(ms - 5 * 3600 * 1000);
    var dateStr = b.getUTCFullYear() + '-' +
      String(b.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(b.getUTCDate()).padStart(2, '0');
    var start = Date.UTC(2026, 11, 2);
    var today = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
    var dayIndex = Math.floor((today - start) / 86400000);
    if (dayIndex < 0) dayIndex = 0;
    return { dateStr: dateStr, dayIndex: dayIndex };
  }
  /* Old stores kept plain arrays of ids (v335-v337). Counts are objects
     id -> copies; migrate arrays to one copy each, keep everything else. */
  function migrate(b) {
    if (!b) b = {};
    var out = { stamps: {}, pages: {}, foundOn: {} };
    ['stamps', 'pages'].forEach(function (kind) {
      var v = b[kind];
      if (Array.isArray(v)) {
        v.forEach(function (id) { if (id) out[kind][id] = 1; });
      } else if (v && typeof v === 'object') {
        Object.keys(v).forEach(function (id) {
          var n = Number(v[id]) || 0;
          if (n > 0) out[kind][id] = n;
        });
      }
    });
    if (b.foundOn && typeof b.foundOn === 'object') {
      Object.keys(b.foundOn).forEach(function (k) {
        if (b.foundOn[k]) out.foundOn[k] = String(b.foundOn[k]);
      });
    }
    return out;
  }
  function load() {
    try {
      var b = JSON.parse(localStorage.getItem(storeKey()) || 'null');
      if (b) return migrate(b);
    } catch (e) {}
    return { stamps: {}, pages: {}, foundOn: {} };
  }
  function save(b) {
    try { localStorage.setItem(storeKey(), JSON.stringify(b)); } catch (e) {}
  }
  function arrFor(b, kind) { return (kind === 'stamp') ? b.stamps : b.pages; }
  /* kind: 'stamp' or 'colouring'. Always adds one copy and returns the
     new total copies of that item (1 the first time, 2 the second...).
     dateStr is Byron's day, 'YYYY-MM-DD'; defaults to today. */
  function collect(kind, id, dateStr) {
    var b = load();
    var arr = arrFor(b, kind);
    var n = (Number(arr[id]) || 0) + 1;
    arr[id] = n;
    b.foundOn[kind + ':' + id] = dateStr || byronDay().dateStr;
    save(b);
    return n;
  }
  function has(kind, id) {
    var b = load();
    return (Number(arrFor(b, kind)[id]) || 0) > 0;
  }
  /* Set one copy of an item the server says this profile owns, but only
     if the book does not already hold it. Never increments: a repeat
     visit — or a claim made in another browser — cannot double-count.
     dateStr is the claim day, 'YYYY-MM-DD'; recorded when given.
     Returns the copies held after the call. */
  function ensure(kind, id, dateStr) {
    if (!id) return 0;
    var b = load();
    var arr = arrFor(b, kind);
    var n = Number(arr[id]) || 0;
    if (n > 0) return n;
    arr[id] = 1;
    if (dateStr) b.foundOn[kind + ':' + id] = dateStr;
    save(b);
    return 1;
  }
  function countOf(kind, id) {
    var b = load();
    return Number(arrFor(b, kind)[id]) || 0;
  }
  /* True if this item was already found on the given Byron day. */
  function collectedOn(kind, id, dateStr) {
    var b = load();
    return b.foundOn[kind + ':' + id] === dateStr;
  }
  /* Totals across the whole book (copies, not distinct kinds). */
  function counts() {
    var b = load();
    function total(m) {
      var t = 0;
      Object.keys(m).forEach(function (k) { t += Number(m[k]) || 0; });
      return t;
    }
    return { stamps: total(b.stamps), pages: total(b.pages) };
  }
  /* Distinct kinds owned, for "3 of 27" progress lines. */
  function distinct() {
    var b = load();
    return { stamps: Object.keys(b.stamps).length, pages: Object.keys(b.pages).length };
  }
  return {
    session: session, profileNo: profileNo, collect: collect, has: has,
    ensure: ensure,
    countOf: countOf, collectedOn: collectedOn, counts: counts,
    distinct: distinct, load: load, byronDay: byronDay,
    rotationStart: ROTATION_START
  };
})();
