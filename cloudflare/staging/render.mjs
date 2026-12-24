import templates from './templates.json' with { type: 'json' };

const origin = 'https://staging.thesciclub.com';
function escapeHtml(s) {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
export function render({ action, code, hash, firstName = '', redirect }) {
  if (
    !['magiclink', 'signup'].includes(action) ||
    !/^\d{6}$/.test(code) ||
    typeof hash !== 'string' ||
    !/^[a-zA-Z0-9_-]{24,256}$/.test(hash)
  )
    throw Error('Invalid verification message');
  const template = templates[action === 'magiclink' ? 'magic_link' : 'confirmation'];
  const next = new URL(redirect || '/', origin);
  if (next.origin !== origin || next.username || next.password || next.pathname.startsWith('//'))
    throw Error('Invalid staging destination');
  const reason = action === 'signup' ? 'confirm your email' : 'sign in';
  const greeting = firstName.trim() ? `Hi ${escapeHtml(firstName.trim())}, your` : 'Your';
  const preview = `${greeting} verification code is ${code}. Use it to ${reason}.`;
  const html = template.html
    .replace(
      /{{ with [^}]+}}Hi {{ . }}, your verification code is{{ else }}Your verification code is{{ end }}/,
      () =>
        firstName
          ? `Hi ${escapeHtml(firstName)}, your verification code is`
          : 'Your verification code is',
    )
    .replace('{{ .Token }}', code)
    .replace('{{ .TokenHash }}', hash)
    .replaceAll('{{ .SiteURL }}', origin)
    .replace('{{ .RedirectTo }}', encodeURIComponent(next.href))
    .replace('https://thesciclub.com/favicon-192x192.png', `${origin}/favicon-192x192.png`);
  if (html.includes('{{')) throw Error('Unresolved template field');
  // Insert only after rendering so a name cannot be interpreted as a template field.
  const hidden = `<div aria-hidden="true" style="display:none;visibility:hidden;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:0;line-height:0;">${preview}${'&zwnj;&nbsp;'.repeat(65)}</div>`;
  return {
    subject: template.subject.replace('{{ .Token }}', code),
    html: html.replace(/<body[^>]*>/, (body) => body + hidden),
  };
}
