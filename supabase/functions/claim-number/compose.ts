import { emailPreview } from '../_shared/email-preview.ts';

/** What the notice says, kept apart from sending so it can be tested. */

export interface NoticeEmail {
  subject: string;
  text: string;
  html: string;
}

/** (650) •••-••45: enough to know which phone, not the whole number. */
export function maskedNumber(phone: string): string {
  const ten = phone.slice(-10);
  return `(${ten.slice(0, 3)}) •••-••${ten.slice(-2)}`;
}

/**
 * To the account's own address, the moment a texted code signed it in by a
 * number it had only given for events: if that was not them, they know, and
 * know how to undo it. `phone` is digits, so it needs no escaping.
 */
export function numberClaimedEmail(phone: string): NoticeEmail {
  const number = maskedNumber(phone);
  const subject = 'Your phone number now signs you in to The SCI Club';
  const what = `Somebody just signed in to your SCI Club account with a code texted to ${number}, the number on your profile. That number now signs you in too: on Welcome back, press Text me a code.`;
  const undo =
    'If it was not you, sign in as you usually do, then remove the number under Me → Account → Phone, and tell an administrator.';
  const text = [what, '', undo].join('\n');
  // Large, dark-on-white text, as the other club emails have.
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#ffffff;color:#111111;font-family:Arial,Helvetica,sans-serif;font-size:20px;line-height:1.5;">
    ${emailPreview('Your phone number was just used to sign in to your account.')}
    <p style="margin:0 0 20px;">${what}</p>
    <p style="margin:0;">${undo}</p>
  </body>
</html>
`;
  return { subject, text, html };
}
