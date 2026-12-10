// Current Client docs: the pages list on smaller screens, search over search-index.js, and the
// current section in "On this page". Light and dark mode is theme.js.
(function () {
  var root = document.documentElement;
  var button = document.getElementById('nav-toggle');
  var nav = document.getElementById('docs-nav');
  var wide = window.matchMedia('(min-width: 961px)');
  function set(open) {
    root.classList.toggle('nav-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? "Hide the docs' pages" : "Show the docs' pages");
    // Open at the top, so the back link is in view rather than left scrolled under the header.
    if (open) nav.scrollTop = 0;
  }
  button.addEventListener('click', function () { set(!root.classList.contains('nav-open')); });
  nav.addEventListener('click', function (e) { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && root.classList.contains('nav-open')) { set(false); button.focus(); }
  });
  // "On this page" under the lead is folded on a phone and open from there up.
  var toc = document.querySelector('.toc details');
  if (toc) toc.open = wide.matches;
  wide.addEventListener('change', function () {
    if (wide.matches) set(false);
    if (toc) toc.open = wide.matches;
  });

  // Bring the current page into view in a list longer than the window.
  var here = nav.querySelector('[aria-current="page"]');
  if (here && wide.matches) {
    var top = here.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    if (top < 0 || top > nav.clientHeight - 40) nav.scrollTop += top - nav.clientHeight / 2;
  }

  // Search: every word typed must be in a page's title or lead, in one of its headings, or in the
  // text under one. Titles come first, then headings, leads, and text with the sentence it's in.
  var input = document.getElementById('docs-search');
  var list = document.getElementById('docs-search-results');
  var status = document.getElementById('docs-search-status');
  var active = -1;
  function matches(query) {
    var words = query.toLowerCase().split(/\s+/).filter(Boolean);
    var has = function (text) { text = text.toLowerCase(); return words.every(function (w) { return text.indexOf(w) >= 0; }); };
    // The sentence a word is in, cut to a line or two around it.
    var snippet = function (text) {
      var at = text.toLowerCase().indexOf(words[0]);
      var from = Math.max(text.lastIndexOf('. ', at) + 2, at - 60, 0);
      var to = Math.min(text.length, at + 90);
      return (from > 0 && text.charAt(from - 2) !== '.' ? '…' : '') + text.slice(from, to).trim() + (to < text.length ? '…' : '');
    };
    var titles = [], headings = [], leads = [], bodies = [];
    (window.DOCS_SEARCH || []).forEach(function (page) {
      var inTitle = has(page.t);
      if (inTitle) titles.push({ href: page.u, text: page.t });
      else if (has(page.t + ' ' + page.l)) leads.push({ href: page.u, text: page.t });
      else if (page.b && has(page.b)) bodies.push({ href: page.u, text: page.t, snippet: snippet(page.b) });
      page.h.forEach(function (h) {
        if (has(h[0]) || (!inTitle && has(page.t + ' ' + h[0]))) headings.push({ href: page.u + '#' + h[1], text: h[0], page: page.t });
        else if (h[2] && has(h[2])) bodies.push({ href: page.u + '#' + h[1], text: h[0], page: page.t, snippet: snippet(h[2]) });
      });
    });
    return titles.concat(headings, leads, bodies).slice(0, 12);
  }
  function mark(index) {
    var items = list.querySelectorAll('[role="option"]');
    active = items.length ? (index + items.length) % items.length : -1;
    for (var i = 0; i < items.length; i++) items[i].setAttribute('aria-selected', String(i === active));
    if (active >= 0) { input.setAttribute('aria-activedescendant', items[active].id); items[active].scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  }
  function search() {
    var query = input.value.trim();
    var found = query ? matches(query) : [];
    nav.classList.toggle('searching', !!query);
    list.hidden = !query;
    input.setAttribute('aria-expanded', String(!!query));
    list.textContent = '';
    found.forEach(function (m, i) {
      var item = document.createElement('li');
      item.id = 'docs-search-' + i;
      item.setAttribute('role', 'option');
      var link = document.createElement('a');
      link.href = m.href;
      link.tabIndex = -1;
      link.textContent = m.text;
      [[m.page, ''], [m.snippet, 'snippet']].forEach(function (line) {
        if (!line[0]) return;
        var small = document.createElement('small');
        small.className = line[1];
        small.textContent = line[0];
        link.appendChild(small);
      });
      item.appendChild(link);
      list.appendChild(item);
    });
    if (query && !found.length) {
      var none = document.createElement('li');
      none.className = 'none';
      none.textContent = 'Nothing matches';
      list.appendChild(none);
    }
    mark(found.length ? 0 : -1);
    status.textContent = !query ? '' : !found.length ? 'Nothing matches' : found.length === 1 ? '1 result' : found.length + ' results';
  }
  function find() {
    if (!wide.matches) set(true);
    input.focus();
    input.select();
  }
  input.addEventListener('input', search);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(active - 1); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); list.querySelectorAll('a')[active].click(); }
    else if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; search(); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    e.preventDefault();
    find();
  });
  document.getElementById('search-toggle').addEventListener('click', find);

  // "On this page": mark the section at the top of the window, or the last one at the page's end,
  // which a short last section never reaches the top to claim.
  var side = document.querySelector('.toc-side');
  if (side) {
    var links = {};
    Array.prototype.forEach.call(side.querySelectorAll('a'), function (a) { links[a.getAttribute('href').slice(1)] = a; });
    var headings = Array.prototype.filter.call(document.querySelectorAll('.doc h2[id], .doc h3[id]'), function (h) { return links[h.id]; });
    var current = function () {
      var now = null;
      headings.forEach(function (h) { if (h.getBoundingClientRect().top < 96) now = h; });
      if (now && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) now = headings[headings.length - 1];
      Object.keys(links).forEach(function (id) {
        if (now && id === now.id) links[id].setAttribute('aria-current', 'location');
        else links[id].removeAttribute('aria-current');
      });
    };
    var queued = false;
    window.addEventListener('scroll', function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; current(); });
    }, { passive: true });
    current();
  }
})();
