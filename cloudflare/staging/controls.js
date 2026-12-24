// Temporary staging diagnostics. Neither page verifies a code or creates a session.
const emailForm = `
<h1>Sci Club Admin</h1>
<form>
  <p>For the club’s administrators and org admins. Sign in with your email.</p>
  <label>Email<input type="email" autocomplete="email" inputmode="email"></label>
  <button type="submit">Email me a code</button>
</form>
<p role="status">Staging test only. Tap Email and check the keyboard. This page sends nothing.</p>
<a href="/_staging/control-code.html">Next, test the code suggestion</a>`;

const codeForm = `
<small>THE SCI CLUB · STAGING</small>
<h1>Tester sign-in</h1>
<form>
  <label>Email address<input type="email" autocomplete="email" required id="email"></label>
  <label hidden id="otp">Six-digit code<input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" disabled id="code"></label>
  <button id="submit">Email me a code</button>
</form>
<p role="status">Request one fresh staging code. This replaces the previous code. The test won’t sign you in.</p>`;

const requestCode = `
const email = document.getElementById('email');
const code = document.getElementById('code');
const button = document.getElementById('submit');
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (email.readOnly) return;
  email.readOnly = true;
  document.getElementById('otp').hidden = false;
  code.disabled = false;
  button.hidden = true;
  code.focus();
  statusLine.textContent = 'Requesting a staging code…';
  try {
    const response = await fetch('/_staging/request', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      credentials: 'omit', redirect: 'error',
      body: JSON.stringify({ email: email.value.trim() }),
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error();
    statusLine.textContent = 'If approved, watch for the email notification. Check above the keyboard without leaving this page. You can stop there. This page never submits the code.';
  } catch {
    statusLine.textContent = 'Could not confirm the request. Check your inbox before trying again.';
  }
});`;

export function controlPage(isCode, common, head) {
  const nonce = crypto.randomUUID();
  const headers = {
    ...common,
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src ${isCode ? "'self'" : "'none'"}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  };
  return new Response(
    head
      ? null
      : `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Staging · ${isCode ? 'Code' : 'Email'} AutoFill test</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui;color:#102a4c;background:#f3f6fa}
main{margin:auto;max-width:420px;padding:40px 16px;min-height:100dvh;display:flex;flex-direction:column;justify-content:center}
h1{font-size:22px;margin:0 0 16px}label{font-weight:700;font-size:14px}
input,button{display:block;width:100%;border-radius:11px;padding:12px;min-height:44px;font:400 16px system-ui;margin:8px 0 14px;border:1px solid #8794a5}
button{background:#102a4c;color:white;font-weight:700;border:none;width:auto;padding-inline:20px;border-radius:30px}
[hidden]{display:none}p[role=status],a{font-size:14px;color:#42556a}a{padding-block:10px}
.code{display:block;max-width:436px;padding:12vh 28px 24px}.code h1{font-size:28px;margin:12px 0 18px}
.code label,.code input{font-size:17px;font-weight:400}.code button{width:100%;background:#dcad38;color:#102a4c;border-radius:12px}
</style></head><body><main class="${isCode ? 'code' : 'email'}">${isCode ? codeForm : emailForm}</main>
<script nonce="${nonce}">
const form = document.querySelector('form');
const statusLine = document.querySelector('[role=status]');
${isCode ? requestCode : "form.addEventListener('submit', event => { event.preventDefault(); statusLine.textContent = 'Test complete. No email was sent.'; });"}
</script></body></html>`,
    { headers },
  );
}
