// Screenshots at full size: a link marked .zoom opens its image in a dialog instead of leaving
// the page. Escape, the close button or a click outside closes it, and focus goes back to the
// link. Without this script the link opens the image file. Nothing animates.
(function () {
  if (!window.HTMLDialogElement) return;
  var dialog, picture, caption, opener;

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'zoom-dialog';
    dialog.setAttribute('aria-label', 'Screenshot at full size');
    dialog.innerHTML =
      '<div class="zoom-bar"><p></p><button class="btn square" type="button" aria-label="Close">' +
      '<svg class="icon" aria-hidden="true"><use href="#i-x"/></svg></button></div>' +
      '<div class="zoom-scroll" tabindex="0"><img alt=""></div>';
    picture = dialog.querySelector('img');
    caption = dialog.querySelector('p');
    dialog.querySelector('button').addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
    // Browsers that don't focus a link on click wouldn't return to it by themselves.
    dialog.addEventListener('close', function () { if (opener) opener.focus(); });
    document.body.appendChild(dialog);
  }

  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a.zoom');
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    // The image on show: a figure may hold a dark and a light capture.
    var shown = Array.prototype.filter.call(link.querySelectorAll('img'), function (img) { return img.offsetParent; })[0];
    if (!shown) return;
    e.preventDefault();
    if (!dialog) build();
    var figure = link.closest('figure');
    var text = figure && figure.querySelector('figcaption');
    picture.src = shown.currentSrc || shown.src;
    picture.alt = shown.alt;
    picture.style.cssText = shown.style.cssText;
    // Captures are taken at twice their size on screen.
    picture.style.setProperty('--zoom-width', shown.getAttribute('width') / 2 + 'px');
    caption.textContent = text ? text.textContent : '';
    opener = link;
    dialog.showModal();
  });
})();
