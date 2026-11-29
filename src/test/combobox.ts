import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** Picks from a SearchCombobox: opens its list and presses the option. */
export async function choose(label: string | RegExp, option: string | RegExp): Promise<void> {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(
    within(screen.getByRole('listbox', { name: label })).getByRole('option', { name: option }),
  );
}

/** The options a SearchCombobox lists while nothing is typed, then closes it. */
export async function optionsIn(label: string | RegExp): Promise<string[]> {
  const box = screen.getByRole('combobox', { name: label });
  await userEvent.click(box);
  const names = within(screen.getByRole('listbox', { name: label }))
    .getAllByRole('option')
    .map((o) => o.textContent);
  await userEvent.keyboard('{Escape}');
  return names;
}
