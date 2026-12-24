// @vitest-environment node
import { expect, it } from 'vitest';
import { rowsOf } from './shape';

it('keeps verification codes out of delivery subjects and failure reasons', async () => {
  const subject = 'Your verification code is 012345';
  const rows = await rowsOf({
    type: 'email.failed',
    data: { subject, failed: { reason: `Rejected: ${subject}` } },
  });
  expect(rows[0]?.kind).toBe('Your verification code is ••••••');
  expect(rows[0]?.reason).toBe('Rejected: Your verification code is ••••••');
});
