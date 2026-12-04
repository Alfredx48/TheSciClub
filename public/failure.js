/*
 * The screen shown when the app fails, in place of a blank one (the owner, 2026-12-04: "a soft
 * failure screen on iOS and Android ... tell the user to either download the latest version of
 * the app, or that they can use the app in a browser").
 *
 * Its own file, plain script, loaded before the app (index.html): it still works when the app's
 * own script never loads or stops while starting, and needs no hash in the security policy.
 *
 * Shown when:
 * - before the app has started, one of the site's scripts fails to load, or one of them throws;
 * - after, a screen fails to draw (main.tsx calls window.__clubFailed from onUncaughtError):
 *   React takes the whole app off the page then, which left it blank.
 *
 * The App Store and Google Play apps also get "Update the app" and the website's address.
 */
(function () {
  var started = false;
  var shown = false;
  var ua = navigator.userAgent || '';
  // capacitor.config.ts appends this to the store apps' user agent.
  var storeApp = ua.indexOf('TheSciClub/') >= 0;
  var android = /Android/i.test(ua);
  var STORE = android
    ? 'https://play.google.com/store/apps/details?id=com.thesciclub.app'
    : 'itms-apps://apps.apple.com/app/id6825594961';

  var CSS =
    '#club-failed{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;' +
    'align-items:center;justify-content:center;gap:16px;overflow:auto;background:#102A4C;color:#fff;' +
    'text-align:center;padding:calc(env(safe-area-inset-top) + 24px) 32px ' +
    'calc(env(safe-area-inset-bottom) + 24px);' +
    "font-family:'Atkinson Hyperlegible Next',system-ui,-apple-system,sans-serif;" +
    '-webkit-text-size-adjust:100%}' +
    "#club-failed h1{margin:0;font-family:Outfit,'Atkinson Hyperlegible Next',system-ui,sans-serif;" +
    'font-weight:800;font-size:1.5625rem;line-height:1.25;outline:none}' +
    '#club-failed p{margin:0;max-width:22rem;font-size:1rem;line-height:1.5;color:#DCE6F2}' +
    '#club-failed .club-failed-actions{display:flex;flex-direction:column;align-items:stretch;' +
    'gap:12px;width:100%;max-width:18rem;margin-top:8px}' +
    '#club-failed button,#club-failed .club-failed-button{display:flex;align-items:center;' +
    'justify-content:center;min-height:48px;border-radius:13px;border:0;padding:0 20px;' +
    'font:inherit;font-weight:700;font-size:1rem;text-decoration:none;cursor:pointer}' +
    '#club-failed button{background:#fff;color:#102A4C}' +
    '#club-failed .club-failed-button{background:transparent;color:#fff;' +
    'box-shadow:inset 0 0 0 2px rgba(255,255,255,.7)}' +
    '#club-failed :focus-visible{outline:3px solid #FFD25A;outline-offset:3px}';

  function element(tag, attributes, text) {
    var node = document.createElement(tag);
    for (var name in attributes) node.setAttribute(name, attributes[name]);
    if (text) node.textContent = text;
    return node;
  }

  function show() {
    if (shown || !document.body) return;
    shown = true;
    try {
      var root = document.getElementById('root');
      if (root) root.style.display = 'none';
      document.head.appendChild(element('style', {}, CSS));

      var screen = element('main', { id: 'club-failed', 'aria-labelledby': 'club-failed-title' });
      var title = element('h1', { id: 'club-failed-title', tabindex: '-1' }, 'Something went wrong');
      screen.appendChild(title);
      screen.appendChild(
        element(
          'p',
          {},
          storeApp
            ? 'The SCI Club ran into a problem. If it keeps happening, use the club in your browser.'
            : 'The SCI Club ran into a problem.',
        ),
      );

      var actions = element('div', { class: 'club-failed-actions' });
      var again = element('button', { type: 'button' }, 'Try again');
      again.addEventListener('click', function () {
        location.reload();
      });
      actions.appendChild(again);

      if (storeApp) {
        var store = android ? 'Update from the Play Store' : 'Update from the App Store';
        actions.appendChild(element('a', { href: STORE, class: 'club-failed-button' }, store));
        actions.appendChild(
          element(
            'a',
            { href: 'https://www.thesciclub.com', class: 'club-failed-button' },
            'Open www.thesciclub.com',
          ),
        );
      }
      screen.appendChild(actions);

      document.body.appendChild(screen);
      title.focus();
      // The store apps keep their launch screen up until the app hides it (native-shell.ts),
      // which a failed app never does.
      var splash = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SplashScreen;
      if (splash && splash.hide) splash.hide();
    } catch (_) {
      // Nothing more can be done from here.
    }
  }

  function ours(url) {
    return typeof url === 'string' && url.indexOf(location.origin + '/') === 0;
  }

  // Before the app has started: one of the site's own scripts that did not load (captured: a
  // script's load error does not bubble), or that threw.
  window.addEventListener(
    'error',
    function (event) {
      if (started) return;
      var target = event.target;
      if (target && target.tagName === 'SCRIPT') {
        if (ours(target.src)) show();
        return;
      }
      if (event.error && ours(event.filename)) show();
    },
    true,
  );

  window.__clubStarted = function () {
    started = true;
  };
  window.__clubFailed = show;
})();
