/** What the code email says, kept apart from sending so it can be tested. */

export interface ProofEmail {
  subject: string;
  text: string;
  html: string;
}

/**
 * Nothing about who asked: an email can be seen by others, and the code is all
 * it has to carry. `code` is digits, so it needs no escaping. For a number
 * joining by text (20261202233000), its last four digits, so the person can
 * tell it is theirs; `lastFour` is digits too.
 */
export function proofEmail(code: string, lastFour: string | null = null): ProofEmail {
  const subject = 'Your code for The SCI Club';
  const about = lastFour
    ? `Somebody joining The SCI Club with the phone number ending in ${lastFour} said an invitation sent to this address is theirs.`
    : 'Somebody signed in to The SCI Club with another account and said an invitation sent to this address is theirs.';
  const after =
    'If that was you, type this code on the screen in front of you. It works for 10 minutes.';
  const warning = 'If it was not you, ignore this email, and do not give the code to anybody.';
  const text = [about, '', after, '', code, '', warning].join('\n');
  // Large, dark-on-white text, as the invite email has.
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#ffffff;color:#111111;font-family:Arial,Helvetica,sans-serif;font-size:20px;line-height:1.5;">
    <p style="margin:0 0 20px;">${about}</p>
    <p style="margin:0 0 20px;">${after}</p>
    <p style="margin:0 0 28px;font-size:32px;font-weight:bold;letter-spacing:6px;">${code}</p>
    <p style="margin:0;font-size:18px;color:#333333;">${warning}</p>
  </body>
</html>
`;
  return { subject, text, html };
}
