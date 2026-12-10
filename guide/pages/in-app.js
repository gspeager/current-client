// What differs when the guide is open inside Current Client rather than on gitcurrent.com.
(function () {
  if (location.protocol !== 'wails:' && location.hostname !== 'wails.localhost') return;
  document.documentElement.classList.add('in-app');

  // The app opens the guide in its own theme; the guide's button can still switch it.
  var theme = new URLSearchParams(location.search).get('theme');
  if (theme === 'light' || theme === 'dark') localStorage.setItem('current-theme', theme);
  else if (theme) localStorage.removeItem('current-theme');
  // Or going back to this page would undo a switch made since.
  if (theme) history.replaceState(null, '', location.pathname + location.hash);

  // A web page opens in the browser. Nothing opens a window, which the app's pages can't
  // be read from on Windows, or takes this one elsewhere, as a right click's Open Link would.
  function onLink(event) {
    var link = event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    var web = /^https?:/.test(link.getAttribute('href'));
    var plain = event.type === 'click' && !(event.metaKey || event.ctrlKey || event.shiftKey);
    if (plain && !web) return;
    event.preventDefault();
    if (web && event.type === 'click') fetch('open?url=' + encodeURIComponent(link.href), { method: 'POST' });
  }
  ['click', 'auxclick', 'contextmenu'].forEach(function (type) { document.addEventListener(type, onLink); });

  // Wails holds every event for a window until it says it's ready, so one that never did
  // would pile up the app's events for as long as it's open.
  function ready() { window._wails.invoke('wails:runtime:ready'); }
  if (window._wails && window._wails.invoke) ready();
  else window.addEventListener('wails:runtime-config-ready', ready, { once: true });
})();
