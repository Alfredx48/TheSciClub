// One case of check-keyboard.mjs, named in the address (?case=share and so on), with made-up
// people. Each has a box to type in where the keyboard would cover it.
import '../../index.css';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { startKeepTypingInView } from '../../lib/keep-typing-in-view';
import { Composer } from '../../routes/chat/composer';
import { ReportSheet } from '../../routes/chat/report-sheet';
import { ShareSheet } from '../../routes/chat/share-post';

const filler = Array.from({ length: 30 }, (_, i) => `Line ${String(i + 1)}`).map((line) => (
  <p key={line} className="py-2">
    {line}
  </p>
));

const cases: Record<string, () => React.ReactNode> = {
  // A sheet held to the screen, in a portal: the share sheet, as reported on 2026-12-04.
  share: () => (
    <ShareSheet
      heading="Share event"
      what="A made-up event"
      sendNote="It arrives as a message with its link."
      linkNote=""
      send={() => Promise.resolve({ ok: true, threadId: 'x' })}
      onClose={() => undefined}
    />
  ),
  // Another, over a page that scrolls (a profile's Report).
  report: () => (
    <ReportSheet
      kind="profile"
      overPage
      onCancel={() => undefined}
      onSend={() => Promise.resolve(null)}
    />
  ),
  // A whole screen held to the screen (the QR page, the full map, Ask after sending).
  screen: () => (
    <div className="screen-above-keyboard fixed inset-0 z-50 flex flex-col overflow-y-auto bg-paper p-4">
      {filler}
      <input type="text" aria-label="At the end" className="border p-2" />
    </div>
  ),
  // A message box opened full screen, sized to the visible screen (the owner, 2026-12-10).
  composer: () => (
    <Composer
      placeholder="Message"
      sendLabel="Send this message"
      onSend={() => Promise.resolve(null)}
    />
  ),
  // The same box at the foot of a conversation, inside the app's frame (the owner, 2026-12-10).
  thread: () => (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="flex-none p-4">A conversation</header>
      <div className="flex-1 overflow-y-auto px-4">{filler}</div>
      <Composer
        placeholder="Message"
        sendLabel="Send this message"
        onSend={() => Promise.resolve(null)}
      />
    </div>
  ),
  // A sheet inside the app's frame, which ends at the keyboard itself (the filter sheets).
  frame: () => (
    <div className="relative flex h-dvh flex-col overflow-clip">
      <div className="absolute inset-x-0 bottom-0 flex max-h-[88%] flex-col overflow-y-auto bg-paper p-4">
        {filler}
        <textarea aria-label="At the end" className="border p-2" />
      </div>
    </div>
  ),
};

const name = new URLSearchParams(location.search).get('case') ?? 'share';
const mode = new URLSearchParams(location.search).get('mode');
const root = document.documentElement;
// The app sets these on start (installed-app.tsx, native-shell.ts).
root.dataset.installedApp = '';
if (mode === 'native') root.dataset.nativeApp = '';
startKeepTypingInView();

const element = document.getElementById('root');
if (element) createRoot(element).render(<MemoryRouter>{cases[name]?.()}</MemoryRouter>);
