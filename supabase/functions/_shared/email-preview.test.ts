import { expect, it } from 'vitest';
import { confirmEmail, confirmLinkEmail } from '../prove-email/compose.ts';
import { proofEmail } from '../prove-invite/compose.ts';
import { inviteEmail } from '../send-invite/compose.ts';

function preview(html: string) {
  return /<div aria-hidden="true"[^>]*>(.*?)&zwnj;/.exec(html)?.[1];
}

it('greets the invitee by first name and escapes the invitation', () => {
  const link = 'https://example.invalid';
  const invite = inviteEmail({ name: 'Alex Lee', inviter: 'A & B' }, link);
  expect(preview(invite.html)).toBe('Hi Alex, A &amp; B invited you to join The SCI Club.');
  expect(preview(inviteEmail('A', link).html)).toBe('A invited you to join The SCI Club.');
});

it('explains proof requests without disclosing a requester or a private link', () => {
  for (const mail of [confirmEmail('012345'), proofEmail('012345')]) {
    expect(preview(mail.html)).toMatch(/^Your verification code is 012345\./);
  }
  const link = confirmLinkEmail({ confirm: 'private', notMe: 'private' }, '012345');
  expect(preview(link.html)).toMatch(/^Confirm your email address/);
  expect(preview(link.html)).not.toContain('private');
});
