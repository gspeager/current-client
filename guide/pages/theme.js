// Light and dark mode. Loaded in <head>, without defer, so the theme is set before the page draws.
// The choice is kept in local storage under "current-theme", which the rest of gitcurrent.com
// shares. Until someone chooses, pages follow the computer's setting.
(function () {
  var KEY = 'current-theme';
  var root = document.documentElement;
  var system = window.matchMedia('(prefers-color-scheme: dark)');

  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }
  function chosen() {
    var v = read(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  }

  function current() { return root.dataset.theme === 'dark' ? 'dark' : 'light'; }

  function label() {
    var next = current() === 'dark' ? 'light' : 'dark';
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute('aria-label', 'Switch to ' + next + ' mode');
      buttons[i].title = 'Switch to ' + next + ' mode';
    }
  }

  function apply() {
    root.dataset.theme = chosen() || (system.matches ? 'dark' : 'light');
    label();
  }

  apply();

  // The computer's setting changed, and nobody has chosen on the site: follow it
  system.addEventListener('change', function () { if (!chosen()) apply(); });

  // A choice made in another tab of the site
  window.addEventListener('storage', function (e) { if (e.key === KEY) apply(); });

  // Any toggle button, now or added later
  document.addEventListener('click', function (e) {
    var button = e.target.closest && e.target.closest('[data-theme-toggle]');
    if (!button) return;
    var next = current() === 'dark' ? 'light' : 'dark';
    write(KEY, next);
    root.dataset.theme = next;
    label();
  });

  // The buttons don't exist yet while this runs in <head>
  document.addEventListener('DOMContentLoaded', label);
})();
