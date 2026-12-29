import { emailPreview } from '../_shared/email-preview.ts';

/** What the confirming email says, kept apart from sending so it can be tested. */

export const SITE_URL = 'https://thesciclub.com';

export interface ProofEmail {
  subject: string;
  text: string;
  html: string;
}

/**
 * The code, for app versions from before the link (20261104110000).
 * `code` is digits, so it needs no escaping.
 */
export function confirmEmail(code: string): ProofEmail {
  const subject = 'Confirm your email for The SCI Club';
  const about = 'Somebody who joined The SCI Club with this address asked to confirm it.';
  const after = 'If that was you, type this code on Me, in the app. It works for 10 minutes.';
  const warning =
    'If it was not you, ignore this email, and do not give the code to anybody. Nobody from the club will ask you for it.';
  const text = [about, '', after, '', code, '', warning].join('\n');
  // Large, dark-on-white text, as the invite email has.
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#ffffff;color:#111111;font-family:Arial,Helvetica,sans-serif;font-size:20px;line-height:1.5;">
    ${emailPreview(`Your verification code is ${code}. Use it to confirm your email.`)}
    <p style="margin:0 0 20px;">${about}</p>
    <p style="margin:0 0 20px;">${after}</p>
    <p style="margin:0 0 28px;font-size:32px;font-weight:bold;letter-spacing:6px;">${code}</p>
    <p style="margin:0;font-size:18px;color:#333333;">${warning}</p>
  </body>
</html>
`;
  return { subject, text, html };
}

export interface ProveLinks {
  confirm: string;
  notMe: string;
}

/**
 * Both open a page that asks for a tap (auth-prove-email), so a mail service
 * opening every link confirms nothing. The account id and the token are
 * plain hex and dashes: nothing to escape.
 */
export function proveLinks(siteUrl: string, account: string, token: string): ProveLinks {
  const base = `${siteUrl.replace(/\/+$/, '')}/auth/prove-email.html?account=${account}&token=${token}`;
  return { confirm: base, notMe: `${base}&answer=not-me` };
}

/**
 * The link (the owner, 2026-12-08: "With e-mails let's use links"), with
 * "This was not me" for the address's owner when somebody else joined with
 * it, as the email for adding an address has.
 */
export function confirmLinkEmail(links: ProveLinks, code: string): ProofEmail {
  const subject = 'Confirm your email for The SCI Club';
  const about = 'Somebody joined The SCI Club with this email address.';
  const ask =
    'Enter the code in the app within 10 minutes, or tap to confirm within an hour. Once you confirm, the code and link both stop working. Never share your code.';
  const warning =
    'If it was not you, tap This was not me, and do not open the confirm link. We will not use this address, and no more emails go to it.';
  const text = [
    `Your verification code is ${code}.`,
    about,
    '',
    ask,
    '',
    `Tap to confirm: ${links.confirm}`,
    '',
    warning,
    '',
    `This was not me: ${links.notMe}`,
  ].join('\n');
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#ffffff;color:#111111;font-family:Arial,Helvetica,sans-serif;font-size:20px;line-height:1.5;">
    ${emailPreview('Confirm your email address to finish setting up your account.')}
    <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;">
      <tr>
        <td style="padding:0 10px 24px 0;vertical-align:middle;">
          <img src="https://thesciclub.com/favicon-192x192.png" width="52" height="52" alt="" style="display:block;border:0;border-radius:12px;">
        </td>
        <td style="padding:0 0 24px;vertical-align:middle;font-family:Arial,Helvetica,sans-serif;font-size:24px;font-weight:bold;color:#112b4c;">The SCI Club</td>
      </tr>
    </table>
    <p style="margin:0 0 16px;">Your verification code is <strong style="display:block;font-family:monospace;font-size:34px;letter-spacing:4px;">${code}</strong></p>
    <p style="margin:0 0 20px;">${about} ${ask}</p>
    <p style="margin:0 0 32px;">
      <a href="${links.confirm}" style="display:inline-block;padding:16px 28px;background:#111111;color:#ffffff;font-size:20px;font-weight:bold;text-decoration:none;border-radius:8px;">Tap to confirm</a>
    </p>
    <p style="margin:0 0 20px;font-size:18px;color:#333333;">If it was not you, tap <strong>This was not me</strong>, and do not open the confirm link. We will not use this address, and no more emails go to it.</p>
    <p style="margin:0;">
      <a href="${links.notMe}" style="display:inline-block;padding:14px 26px;background:#ffffff;color:#111111;font-size:20px;font-weight:bold;text-decoration:none;border-radius:8px;border:2px solid #111111;">This was not me</a>
    </p>
  </body>
</html>
`;
  return { subject, text, html };
}
