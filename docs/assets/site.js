// Progressive enhancement only. The pages work without this script (links, figures, captions).
(function () {
  'use strict';

  // Copy buttons on code blocks
  document.querySelectorAll('.prose pre').forEach(function (pre) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy';
    btn.textContent = 'Copy';
    btn.setAttribute('aria-label', 'Copy code block');
    btn.addEventListener('click', function () {
      var code = pre.querySelector('code') || pre;
      var text = code.innerText;
      var done = function (ok) {
        btn.textContent = ok ? 'Copied' : 'Copy failed';
        setTimeout(function () { btn.textContent = 'Copy'; }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      } else {
        done(false);
      }
    });
    pre.appendChild(btn);
  });

  // Chapter select on small screens
  document.querySelectorAll('.chapter-select').forEach(function (sel) {
    sel.addEventListener('change', function () { window.location.href = sel.value; });
  });

  // Hero film: respect reduced motion by showing the poster instead
  var film = document.querySelector('.hero-film');
  if (film && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    film.pause();
    film.removeAttribute('autoplay');
  }

  // Game: replace the poster with the game iframe on click
  document.querySelectorAll('.player').forEach(function (box) {
    var poster = box.querySelector('.player-poster');
    if (!poster) return;
    poster.addEventListener('click', function () {
      var frame = document.createElement('iframe');
      frame.src = box.getAttribute('data-src');
      frame.title = 'Relic Zero game';
      frame.setAttribute('allow', 'fullscreen; autoplay');
      frame.setAttribute('loading', 'eager');
      box.innerHTML = '';
      box.appendChild(frame);
      frame.addEventListener('load', function () {
        try { frame.focus(); frame.contentWindow.focus(); } catch (e) { /* cross-origin: ignore */ }
      });
    });
  });
})();
