import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PageSpeedSection } from './page-speed-section';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }));

it.each(['PGRST202', '42501', '57014'])(
  'only falls back for a missing trends function (%s)',
  async (code) => {
    rpc.mockClear();
    rpc.mockImplementation((name: string) =>
      name === 'admin_page_speed_trends'
        ? { data: null, error: { code, message: 'Cannot read trends' } }
        : { data: [], error: null },
    );
    render(<PageSpeedSection />);
    const singles = () => rpc.mock.calls.filter(([name]) => name === 'admin_page_speed_trend');
    if (code === 'PGRST202') {
      await waitFor(() => {
        expect(singles()).toHaveLength(2);
      });
      expect(singles()).toEqual([
        ['admin_page_speed_trend', { days: 7, timing: 'first-paint' }],
        ['admin_page_speed_trend', { days: 7, timing: 'cards-after-tap' }],
      ]);
    } else {
      await screen.findByRole('alert');
      expect(singles()).toHaveLength(0);
    }
  },
);
