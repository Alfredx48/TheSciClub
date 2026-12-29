import type { Page } from './address';
import { know, organizationOf, type Told, type ToldShare, toldIn } from './known';

/** What is asked of one of these files is often asked again, from one organization to the next. */
const shares = new Map<string, Promise<ToldShare>>();

async function shareAt(file: string): Promise<ToldShare> {
  if (import.meta.env.DEV) {
    // `pnpm dev:wiki` has no files that the build writes.
    const { EVERYTHING_TOLD } = await import('./everything-told');
    return Object.fromEntries(EVERYTHING_TOLD.map((told) => [told.row.slug, told]));
  }
  const answer = await fetch(file);
  if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
  return (await answer.json()) as ToldShare;
}

/**
 * What an organization's page needs, before it is shown. Null where there is nothing to wait for.
 * An address that names no organization is known only once this has come: `organizationOf` then
 * still has none.
 */
export function bring(page: Page): Promise<void> | null {
  if (!page.startsWith('org=')) return null;
  const slug = page.slice('org='.length);
  if (organizationOf(slug)) return null;
  const file = toldIn(slug);
  const share = shares.get(file) ?? shareAt(file).catch(() => shareAt(file));
  shares.set(file, share);
  return share.then(
    (all) => {
      const told = all[slug];
      if (told) know(told);
    },
    (error: unknown) => {
      shares.delete(file);
      throw error;
    },
  );
}

/** The first page's own is in its HTML. */
export function readWritten() {
  const told = document.getElementById('organization')?.textContent;
  if (told) know(JSON.parse(told) as Told);
}
