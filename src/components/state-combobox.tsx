import { type SearchChoice, SearchCombobox } from '@/components/search-combobox';
import { US_STATES } from '@/types/domain';

/**
 * Choosing a state (the owner, 2026-11-28): the search-and-list box, since a
 * phone's own list of fifty-odd states cannot be typed into. "CA" or "cali"
 * finds California.
 */
const CHOICES: SearchChoice[] = US_STATES.map(([code, name]) => ({
  value: code,
  name,
  hint: code,
}));
const SECTIONS = [{ label: null, choices: CHOICES }];

export function StateCombobox({
  id,
  label = 'State',
  labelClassName,
  labelledElsewhere = false,
  value,
  onChange,
  none,
  describedBy,
  className,
}: {
  id: string;
  label?: string;
  labelClassName?: string | undefined;
  labelledElsewhere?: boolean;
  /** A two-letter code, or '' for none. */
  value: string;
  onChange: (code: string) => void;
  /** The empty choice, if there is one: "Choose a state". */
  none?: string | undefined;
  describedBy?: string | undefined;
  className: string;
}) {
  return (
    <SearchCombobox
      id={id}
      label={label}
      labelClassName={labelClassName}
      labelledElsewhere={labelledElsewhere}
      sections={SECTIONS}
      value={value}
      onChange={onChange}
      none={none}
      placeholder="Choose, or type to search"
      noun="states"
      nothingFound="No state matches that."
      describedBy={describedBy}
      className={className}
    />
  );
}
