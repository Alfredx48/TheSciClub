import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App, { preloadPublicPage, preloadScreen } from '@/App';
import { startActiveDay } from '@/lib/active-day';
import { noteError, startAppErrors } from '@/lib/app-errors';
import { startDeviceCheck } from '@/lib/device-check';
import { reportFilesKeptAsPages } from '@/lib/files-as-pages';
import { takeHandoff } from '@/lib/home-screen-handoff';
import { currentAppleDevice } from '@/lib/install';
import { afterFirstContent, startPageSpeed } from '@/lib/page-speed';
import { watchRedLines } from '@/lib/red-lines';
import { registerWorker } from '@/lib/register-worker';
import { stayCurrent } from '@/lib/stay-current';
import { getSupabase } from '@/lib/supabase';
import { startVisitLog } from '@/lib/visit-log';
import '@/index.css';

stayCurrent();

// The `tablet:` variant (index.css): an iPad may report a fine pointer.
if (currentAppleDevice() === 'iPad') document.documentElement.dataset.ipad = '';

// A screen's script is fetched when it is first opened (App.tsx). After a
// deploy the old file names are gone, and a page still running the old
// script would ask for one that no longer exists; reloading brings the new
// one. Once a minute at most, so a script that really is missing cannot loop.
// First, if the phone kept a part of the app as the site's page, that is
// reported to Admin › Crashes by name (files-as-pages.ts): reloading cannot
// fix that one.
window.addEventListener('vite:preloadError', (event) => {
  // Offline, a reload would only lose the page.
  let reload = navigator.onLine;
  try {
    const last = Number(sessionStorage.getItem('thesciclub.chunk-reload') ?? 0);
    if (Date.now() - last < 60_000) reload = false;
    else if (reload) sessionStorage.setItem('thesciclub.chunk-reload', String(Date.now()));
  } catch {
    // Storage blocked: reload anyway; the browser's own cache decides.
  }
  if (reload) event.preventDefault();
  void reportFilesKeptAsPages((event as Event & { payload?: unknown }).payload).then(() => {
    if (reload) window.location.reload();
  });
});

// Keep background checks out of the first card render, with a fallback
// for routes that do not report cards.
void afterFirstContent(1500).then(() => {
  startDeviceCheck();
});
// Register immediately so the first press of the day still counts.
startActiveDay();
registerWorker();
// Each page's requests and times, and errors, to the club's own log (visit-log.ts): never who.
startVisitLog();
// How long this load and each request take, for administrators (page-speed.ts).
startPageSpeed((samples) => Promise.resolve(getSupabase().rpc('log_page_speed', { samples })));
// The app's crashes, for administrators (app-errors.ts): never who.
startAppErrors((errors) => Promise.resolve(getSupabase().rpc('log_app_errors', { errors })));
// Every red error line a member sees is counted in Admin › Errors.
watchRedLines();

const pathname = window.location.pathname;
preloadScreen(pathname);

// Keep prerendered public pages visible until their scripts are ready.
const publicPage = preloadPublicPage(pathname)?.catch(() => undefined);

const root = document.getElementById('root');
if (!root) throw new Error('No #root element in index.html');
const mount = root;

function render() {
  createRoot(mount, {
    // A screen that failed to draw: reported as well as logged as before.
    // React has taken the whole app off the page by then: the failure screen
    // (public/failure.js) says so, rather than leaving it blank.
    onUncaughtError: (error, info) => {
      noteError('render', error);
      console.error(error, info.componentStack);
      window.__clubFailed?.();
    },
  }).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
  window.__clubStarted?.();
}

// The iPhone Home Screen app's first open after being added from a signed-in
// Safari tab: signed in before the first screen (src/lib/home-screen-handoff.ts).
// Anywhere else takeHandoff answers at once; it is never waited on for long.
const givenUp = new AbortController();
const handoff = Promise.race([
  takeHandoff(givenUp.signal).catch(() => 'refused'),
  new Promise<void>((resolve) => {
    setTimeout(() => {
      givenUp.abort();
      resolve();
    }, 8000);
  }),
]);

void Promise.all([handoff, publicPage]).then(render);
