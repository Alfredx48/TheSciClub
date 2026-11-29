import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FilterSheet, type FilterSheetProps, TOPICS_SHOWN } from '@/routes/peers/filter-sheet';
import { EMPTY_MEMBER_FILTERS } from '@/types/domain';

const topics = (n: number) => Array.from({ length: n }, (_, i) => `Topic ${i + 1}`);

function renderSheet(overrides: Partial<FilterSheetProps> = {}) {
  const props: FilterSheetProps = {
    regions: [],
    conditions: false,
    organizations: [],
    home: { city: 'San Jose', status: 'any' },
    ages: [],
    topics: topics(30),
    filters: EMPTY_MEMBER_FILTERS,
    matchCount: 5,
    activeCount: 0,
    onChange: vi.fn(),
    onClear: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<FilterSheet {...props} />);
  return props;
}

const topicChips = () => screen.getAllByRole('button', { name: /^Topic \d+$/ });

describe('who to look for', () => {
  it('leaves out SCI peers when their chip is unticked, and has no chip for mentors', async () => {
    const onChange = vi.fn();
    renderSheet({ onChange });
    await userEvent.click(screen.getByRole('button', { name: 'SCI peers' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ leaveOut: ['sciPeers'] }));
    // Mentors have their own tab (the owner, 2026-11-18).
    expect(screen.queryByRole('button', { name: 'Mentors' })).toBeNull();
  });

  it('offers the organizations in the list, as a menu', async () => {
    const onChange = vi.fn();
    renderSheet({ organizations: ['BORP', 'NorCal SCI'], onChange });
    await userEvent.click(screen.getByRole('combobox', { name: 'Member of' }));
    await userEvent.click(screen.getByRole('option', { name: /^BORP/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ organization: 'BORP' }));
  });

  it('has no menu when nobody in the list has an organization', () => {
    renderSheet();
    expect(screen.queryByLabelText('Member of')).toBeNull();
  });

  it('asks how far, not which city', () => {
    renderSheet();
    expect(screen.getByRole('slider')).toHaveAccessibleName('Any distance');
    expect(screen.queryByRole('heading', { name: 'City' })).toBeNull();
  });
});

describe('the topics on the Peers filter', () => {
  it('draws the most common ones and offers the rest', () => {
    renderSheet();
    expect(topicChips()).toHaveLength(TOPICS_SHOWN);
    expect(screen.getByRole('button', { name: 'Show all 30 topics' })).toBeInTheDocument();
  });

  // Until 2026-10-01 a topic past the first 24 could not be ticked at all.
  it('shows every topic when asked, and puts focus on the first new one', async () => {
    renderSheet();
    await userEvent.click(screen.getByRole('button', { name: 'Show all 30 topics' }));
    expect(topicChips()).toHaveLength(30);
    expect(screen.getByRole('button', { name: `Topic ${TOPICS_SHOWN + 1}` })).toHaveFocus();
    expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull();
  });

  it('always draws a ticked topic, wherever it falls', () => {
    renderSheet({ filters: { ...EMPTY_MEMBER_FILTERS, topics: ['Topic 29'] } });
    expect(screen.getByRole('button', { name: 'Topic 29' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Show all 30 topics' })).toBeInTheDocument();
  });

  it('offers nothing more when every topic already fits', () => {
    renderSheet({ topics: topics(TOPICS_SHOWN) });
    expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull();
  });
});

describe('the spinal cord condition chip', () => {
  it('sits with the levels, only when somebody has a condition', () => {
    renderSheet({ regions: ['Cervical'], conditions: false });
    expect(screen.queryByRole('button', { name: 'Spinal cord or nerve disorder' })).toBeNull();
  });

  it('turns the condition filter on and off', async () => {
    const props = renderSheet({ regions: ['Cervical'], conditions: true });
    expect(screen.getByText('Level or condition')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Spinal cord or nerve disorder' }));
    expect(props.onChange).toHaveBeenCalledWith({ ...EMPTY_MEMBER_FILTERS, condition: true });
  });

  it('is drawn even when nobody has a level to group', () => {
    renderSheet({ regions: [], conditions: true });
    expect(
      screen.getByRole('button', { name: 'Spinal cord or nerve disorder' }),
    ).toBeInTheDocument();
  });
});

describe('the age group chips', () => {
  it('draws only the groups offered, in words', () => {
    renderSheet({ ages: ['18-24', '40s'] });
    expect(screen.getByText('Age')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '18 to 24' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '40 to 49' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '30 to 39' })).toBeNull();
  });

  it('ticks a group', async () => {
    const props = renderSheet({ ages: ['40s'] });
    await userEvent.click(screen.getByRole('button', { name: '40 to 49' }));
    expect(props.onChange).toHaveBeenCalledWith({ ...EMPTY_MEMBER_FILTERS, ages: ['40s'] });
  });

  it('is not drawn when nobody gave an age', () => {
    renderSheet({ ages: [] });
    expect(screen.queryByText('Age')).toBeNull();
  });
});
