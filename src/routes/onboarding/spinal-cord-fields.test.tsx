import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { type SpinalCordAnswer, SpinalCordFields } from '@/routes/onboarding/spinal-cord-fields';
import { choose, optionsIn } from '@/test/combobox';

const EMPTY: SpinalCordAnswer = {
  injuryType: null,
  exactLevel: null,
  conditionName: '',
  completeness: 'Do not know',
};

/** The real component with real state, so a choice changes what is drawn. */
function Harness({ start = EMPTY, seen }: { start?: SpinalCordAnswer; seen: SpinalCordAnswer[] }) {
  const [answer, setAnswer] = useState(start);
  return (
    <SpinalCordFields
      answer={answer}
      onChange={(patch) => {
        setAnswer((a) => {
          const next = { ...a, ...patch };
          seen.push(next);
          return next;
        });
      }}
    />
  );
}

describe('the spinal cord question', () => {
  // The owner, 2026-10-15.
  // And a professional (20261029100000).
  it('offers quad, high para, low para, another spinal cord condition, relative and professional', () => {
    render(<Harness seen={[]} />);
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'Quadriplegic (tetraplegic)',
      'High para (T1–T8)',
      'Low para (T9+)',
      'Spinal cord or nerve disorder',
      'Family / friend of someone with SCI',
      'Staff / I work with people with SCI/D',
    ]);
    expect(screen.queryByLabelText('Level of injury')).toBeNull();
    expect(screen.queryByText('Complete or incomplete?')).toBeNull();
  });

  it('asks a professional nothing more', async () => {
    render(<Harness seen={[]} />);
    await userEvent.click(screen.getByRole('radio', { name: /Staff/ }));
    expect(screen.queryByLabelText('Level of injury')).toBeNull();
    expect(screen.queryByText('Complete or incomplete?')).toBeNull();
  });

  it('offers a high para T1 to T8, and asks complete or incomplete', async () => {
    render(<Harness seen={[]} />);
    await userEvent.click(screen.getByRole('radio', { name: /High para/ }));
    const levels = await optionsIn('Level of injury');
    expect(levels[1]).toBe('T1');
    expect(levels.slice(-4)).toEqual([
      'T8',
      'Do not know',
      'Relative / friend',
      'I work with people with SCI',
    ]);
    expect(screen.getByRole('group', { name: 'Complete or incomplete?' })).toBeInTheDocument();
  });

  it('offers a low para T9 down', async () => {
    render(<Harness seen={[]} />);
    await userEvent.click(screen.getByRole('radio', { name: /Low para/ }));
    const levels = await optionsIn('Level of injury');
    expect(levels[1]).toBe('T9');
    expect(levels).toContain('S5');
    expect(levels).not.toContain('T8');
  });

  it('clears a level that the new kind does not have', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /High para/ }));
    await choose('Level of injury', 'T6');
    await userEvent.click(screen.getByRole('radio', { name: /Quadriplegic/ }));
    expect(screen.getByLabelText('Level of injury')).toHaveValue('Select a level');
    expect(await optionsIn('Level of injury')).toContain('C5/6');
    expect(seen.at(-1)?.exactLevel).toBeNull();
  });

  it('keeps "Do not know", which every injury has', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /High para/ }));
    await choose('Level of injury', 'Do not know');
    await userEvent.click(screen.getByRole('radio', { name: /Low para/ }));
    expect(screen.getByLabelText('Level of injury')).toHaveValue('Do not know');
  });

  // The owner, 2026-11-16: relatives chose an injury and "Do not know", not
  // having read as far as their own answer, so the list of levels ends with it.
  it('takes a relative who got as far as the levels back to their own answer', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /Quadriplegic/ }));
    await choose('Level of injury', 'Do not know');
    await choose('Level of injury', 'Relative / friend');
    expect(screen.getByRole('radio', { name: /Family/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Family/ })).toHaveFocus();
    expect(seen.at(-1)).toMatchObject({ injuryType: 'family', exactLevel: null });
    expect(screen.queryByLabelText('Level of injury')).toBeNull();

    await userEvent.click(screen.getByRole('radio', { name: /Low para/ }));
    await choose('Level of injury', 'I work with people with SCI');
    expect(screen.getByRole('radio', { name: /Staff/ })).toBeChecked();
    expect(seen.at(-1)).toMatchObject({ injuryType: 'professional', exactLevel: null });
  });

  it('asks which condition in a box, suggesting the spinal cord conditions', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /Spinal cord or nerve disorder/ }));
    const box = screen.getByLabelText('Which condition?');
    expect(box).toHaveAttribute('placeholder', 'Start typing, or choose one');
    const suggested = await optionsIn('Which condition?');
    expect(suggested).toHaveLength(26);
    expect(suggested).toContain('Transverse myelitis');
    expect(suggested).toContain('Central cord syndrome');
    expect(suggested).toContain('Guillain-Barré syndrome');
    expect(suggested).not.toContain('Cerebral palsy');
    // Typing narrows the suggestions, and one can be pressed (the owner, 2026-11-28).
    await userEvent.type(box, 'transv');
    await userEvent.click(screen.getByRole('option', { name: 'Transverse myelitis' }));
    expect(seen.at(-1)?.conditionName).toBe('Transverse myelitis');
    expect(screen.queryByText('Complete or incomplete?')).toBeNull();
  });

  // The owner, 2026-10-20: a level if it has one, "Not applicable" unless chosen.
  it('offers a condition every level, starting on Not applicable', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /Spinal cord or nerve disorder/ }));
    await userEvent.type(screen.getByLabelText('Which condition?'), 'Transverse myelitis');
    const levels = await optionsIn('Spinal cord level, if you have one');
    expect(levels[0]).toBe('Not applicable');
    expect(levels).toContain('C4');
    expect(levels).toContain('T6');
    expect(levels).not.toContain('Do not know');
    expect(screen.getByLabelText('Spinal cord level, if you have one')).toHaveValue(
      'Not applicable',
    );
    await choose('Spinal cord level, if you have one', 'T6');
    expect(seen.at(-1)).toMatchObject({ conditionName: 'Transverse myelitis', exactLevel: 'T6' });
  });

  it('offers central cord syndrome the neck only, and records it incomplete', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /Spinal cord or nerve disorder/ }));
    await userEvent.type(screen.getByLabelText('Which condition?'), 'Central cord syndrome');
    const levels = await optionsIn('Spinal cord level, if you have one');
    expect(levels[0]).toBe('Not applicable');
    // Between "Not applicable" and the two answers with no level.
    expect(levels.slice(1, -2).every((l) => l.startsWith('C'))).toBe(true);
    expect(seen.at(-1)?.completeness).toBe('Incomplete');
    expect(screen.queryByText('Complete or incomplete?')).toBeNull();
  });

  it("lets go of a level central cord syndrome doesn't have", async () => {
    const seen: SpinalCordAnswer[] = [];
    render(
      <Harness
        seen={seen}
        start={{
          ...EMPTY,
          injuryType: 'condition',
          conditionName: 'Syringomyelia',
          exactLevel: 'T6',
        }}
      />,
    );
    const box = screen.getByLabelText('Which condition?');
    await userEvent.clear(box);
    await userEvent.type(box, 'Central cord syndrome');
    expect(seen.at(-1)?.exactLevel).toBeNull();
  });

  it('drops "Do not know" on the way to a condition, so it starts on Not applicable', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(
      <Harness seen={seen} start={{ ...EMPTY, injuryType: 'quad', exactLevel: 'Do not know' }} />,
    );
    await userEvent.click(screen.getByRole('radio', { name: /Spinal cord or nerve disorder/ }));
    expect(screen.getByLabelText('Spinal cord level, if you have one')).toHaveValue(
      'Not applicable',
    );
    expect(seen.at(-1)?.exactLevel).toBeNull();
  });

  it('keeps a condition that is not suggested as it was typed', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /Spinal cord or nerve disorder/ }));
    await userEvent.type(screen.getByLabelText('Which condition?'), 'Friedreich ataxia');
    expect(seen.at(-1)?.conditionName).toBe('Friedreich ataxia');
  });

  it('shows a name given before in the box', () => {
    render(
      <Harness
        seen={[]}
        start={{ ...EMPTY, injuryType: 'condition', conditionName: 'Cerebral palsy' }}
      />,
    );
    expect(screen.getByLabelText('Which condition?')).toHaveValue('Cerebral palsy');
  });

  it('asks a relative nothing more', async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} start={{ ...EMPTY, injuryType: 'high_para', exactLevel: 'T4' }} />);
    await userEvent.click(screen.getByRole('radio', { name: /Family \/ friend/ }));
    expect(screen.queryByLabelText('Level of injury')).toBeNull();
    expect(screen.queryByText('Complete or incomplete?')).toBeNull();
    expect(seen.at(-1)).toMatchObject({ injuryType: 'family', exactLevel: null });
  });

  it("lets go of a condition's name when the kind changes", async () => {
    const seen: SpinalCordAnswer[] = [];
    render(<Harness seen={seen} />);
    await userEvent.click(screen.getByRole('radio', { name: /Spinal cord or nerve disorder/ }));
    await userEvent.type(screen.getByLabelText('Which condition?'), 'Spina bifida');
    await userEvent.click(screen.getByRole('radio', { name: /Low para/ }));
    expect(screen.queryByLabelText('Which condition?')).toBeNull();
    expect(seen.at(-1)?.conditionName).toBe('');
  });

  // Members who answered before 2026-10-15 keep what they said.
  it('keeps an answer no longer offered on the list for the member who gave it', () => {
    render(<Harness seen={[]} start={{ ...EMPTY, injuryType: 'para', exactLevel: 'T10' }} />);
    expect(screen.getByRole('radio', { name: /Paraplegia/ })).toBeChecked();
    expect(screen.getByLabelText('Level of injury')).toHaveValue('T10');
  });
});
