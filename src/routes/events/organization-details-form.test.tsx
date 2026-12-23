import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { OrganizationDetailsForm } from '@/routes/events/organization-details-form';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }));

beforeEach(() => {
  rpc.mockReset();
});

// Saving replaces all of them, so an empty form over a failed read would wipe what is there.
it('is not offered when the details could not be read, and keeps every social page it was given', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
  const failed = render(<OrganizationDetailsForm organizationId="o1" />);
  await waitFor(() => {
    expect(rpc).toHaveBeenCalledOnce();
  });
  expect(failed.container).toBeEmptyDOMElement();
  failed.unmount();

  const details = {
    social: [{ name: 'Bluesky', link: 'https://bsky.app/x' }],
    offers: ['Lessons'],
  };
  rpc.mockResolvedValue({ data: { details, equipment: [] }, error: null });
  render(<OrganizationDetailsForm organizationId="o1" />);
  fireEvent.change(await screen.findByLabelText('Instagram'), {
    target: { value: 'instagram.com/x' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save contact and details' }));
  expect(rpc).toHaveBeenLastCalledWith(
    'save_organization_details',
    expect.objectContaining({
      p_offers: ['Lessons'],
      p_social: [
        { name: 'Instagram', link: 'https://instagram.com/x' },
        { name: 'Bluesky', link: 'https://bsky.app/x' },
      ],
    }),
  );
});
