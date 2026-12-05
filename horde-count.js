/* Live Horde count for the first-100 banners (Byron, 4 Dec 2026).
   Reads data/horde-count.json (cache-busted) and fills every
   .horde-count-joined / .horde-count-left span on the page. The
   numbers are baked into the HTML as fallback text, so a failed
   fetch leaves the banner showing the last count, never blank. */
(function () {
  function fill(joined, left) {
    var j = document.querySelectorAll('.horde-count-joined');
    var l = document.querySelectorAll('.horde-count-left');
    var i;
    for (i = 0; i < j.length; i++) j[i].textContent = joined;
    for (i = 0; i < l.length; i++) l[i].textContent = left;
  }
  try {
    fetch('data/horde-count.json?v=' + Date.now())
      .then(function (r) { if (!r.ok) throw new Error('bad'); return r.json(); })
      .then(function (d) {
        if (d && typeof d.joined === 'number' && typeof d.left === 'number') {
          fill(d.joined, d.left);
        }
      })
      .catch(function () { /* keep the baked-in numbers */ });
  } catch (e) { /* keep the baked-in numbers */ }
})();
