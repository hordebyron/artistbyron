/* Horde Books: the Colouring Book and the Stamp Book (Byron, 2 Dec 2026).
   Members find pages and stamps hiding around the site and they stick in
   their book. Storage for now is this device only, keyed by profile number:
   localStorage key 'horde_books_<profile_no>'. The server home for these
   is the member_collections table (see ~/workspace/horde/books/) — once
   that table exists and the read/write is wired up, this file is where the
   swap happens: same collect/has/counts calls, different store. */
var HordeBooks = (function () {
  function session() {
    try { return JSON.parse(localStorage.getItem('horde_session') || 'null'); }
    catch (e) { return null; }
  }
  function profileNo() {
    var s = session();
    return (s && s.profile_no) ? String(s.profile_no) : null;
  }
  function storeKey() { return 'horde_books_' + (profileNo() || 'guest'); }
  function load() {
    try {
      var b = JSON.parse(localStorage.getItem(storeKey()) || 'null');
      if (b && Array.isArray(b.stamps) && Array.isArray(b.pages)) return b;
    } catch (e) {}
    return { stamps: [], pages: [] };
  }
  function save(b) {
    try { localStorage.setItem(storeKey(), JSON.stringify(b)); } catch (e) {}
  }
  /* kind: 'stamp' or 'colouring'. Returns true if it was new, false if the
     member already had it. */
  function collect(kind, id) {
    var b = load();
    var arr = (kind === 'stamp') ? b.stamps : b.pages;
    if (arr.indexOf(id) !== -1) return false;
    arr.push(id);
    save(b);
    return true;
  }
  function has(kind, id) {
    var b = load();
    var arr = (kind === 'stamp') ? b.stamps : b.pages;
    return arr.indexOf(id) !== -1;
  }
  function counts() {
    var b = load();
    return { stamps: b.stamps.length, pages: b.pages.length };
  }
  return { session: session, profileNo: profileNo, collect: collect, has: has, counts: counts, load: load };
})();
