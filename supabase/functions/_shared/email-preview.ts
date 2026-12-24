/** Keep the visible heading out of long inbox snippets, even for short messages. */
export function emailPreview(reason: string, name?: string | null): string {
  const text = name ? `Hi ${name}, ${reason}` : reason;
  const safe = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<div aria-hidden="true" style="display:none;visibility:hidden;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:0;line-height:0;">${safe}${'&zwnj;&nbsp;'.repeat(65)}</div>`;
}
