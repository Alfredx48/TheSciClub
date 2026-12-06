import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { SearchCombobox, type SearchSection } from '@/components/search-combobox';
import { StateCombobox } from '@/components/state-combobox';

function States() {
  const [state, setState] = useState('');
  return (
    <StateCombobox id="s" value={state} onChange={setState} none="Choose a state" className="" />
  );
}

const CONDITIONS: SearchSection[] = [
  {
    label: null,
    choices: ['Spina bifida', 'Transverse myelitis'].map((n) => ({ value: n, name: n })),
  },
];

function Condition({ seen }: { seen: string[] }) {
  const [name, setName] = useState('');
  return (
    <SearchCombobox
      id="c"
      label="Which condition?"
      freeText
      sections={CONDITIONS}
      value={name}
      onChange={(next) => {
        seen.push(next);
        setName(next);
      }}
      className=""
    />
  );
}

describe('the search-and-list box', () => {
  // The owner, 2026-11-28: a code typed finds its state first, before the
  // names that merely contain it.
  it('puts an exact match first: MA is Massachusetts, ahead of Maine and Maryland', async () => {
    render(<States />);
    await userEvent.type(screen.getByRole('combobox', { name: 'State' }), 'ma');
    const found = screen.getAllByRole('option').map((o) => o.textContent);
    expect(found[0]).toBe('MassachusettsMA');
    expect(found).toContain('MaineME');
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('combobox', { name: 'State' })).toHaveValue('Massachusetts');
  });

  it('keeps words typed in free text as the answer, and suggests as they are typed', async () => {
    const seen: string[] = [];
    render(<Condition seen={seen} />);
    const box = screen.getByRole('combobox', { name: 'Which condition?' });
    await userEvent.type(box, 'myel');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Transverse myelitis',
    ]);
    await userEvent.clear(box);
    await userEvent.type(box, 'Friedreich ataxia');
    expect(seen.at(-1)).toBe('Friedreich ataxia');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  // 2026-12-05: on an iPhone, tapping an organization straight after typing an
  // email kept the keyboard up and the page jumped. A tap opens the list with
  // the box read-only, so no keyboard; a second tap types to search.
  it('opens on a tap with the keyboard put away, and types on a second tap', async () => {
    render(<States />);
    const box = screen.getByRole('combobox', { name: 'State' });
    fireEvent.pointerDown(box, { pointerType: 'touch' });
    fireEvent.click(box);
    expect(box).toHaveAttribute('readonly');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.pointerDown(box, { pointerType: 'touch' });
    expect(box).not.toHaveAttribute('readonly');
    await userEvent.type(box, 'ma');
    expect(screen.getAllByRole('option')[0]?.textContent).toBe('MassachusettsMA');
  });
});
