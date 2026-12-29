import './wiki.css';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { pageInAddress } from './address';
import { startAnalytics } from './analytics';
import { App } from './app';
import { bring, readWritten } from './bring';
import { today } from './dates';
import { elsewhere, introduce, startLanguage } from './languages/load';

// A part that is gone because a newer version is out: load that, once.
const RELOADED = 'wiki-reloaded';
window.addEventListener('vite:preloadError', (event) => {
  if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 60_000) return;
  sessionStorage.setItem(RELOADED, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

async function start(root: HTMLElement) {
  const other = elsewhere(window.location);
  if (other) {
    window.location.replace(other);
    return;
  }
  const page = pageInAddress();
  readWritten();
  // Without it, as at an address that names no organization, the front page is shown.
  await Promise.all([startLanguage(page), bring(page)?.catch(() => undefined)]);
  // Written out at build time (scripts/prerender-wiki.mjs), and for which page.
  const { page: ready, day = today(), apart } = root.dataset;
  const app = (
    <StrictMode>
      <App page={page} part={window.location.hash} written={day} />
    </StrictMode>
  );
  if (ready === page) hydrateRoot(root, app);
  else createRoot(root).render(app);
  if (apart !== undefined) void introduce(page);
  startAnalytics();
}

const root = document.getElementById('root');
if (root) void start(root);
