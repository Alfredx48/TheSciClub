import { useMemo } from 'react';
import { type SearchChoice, SearchCombobox } from '@/components/search-combobox';
import type { Organization } from '@/types/domain';

/**
 * Choosing an organization from a long list (the owner, 2026-11-25): one box
 * that drops down the whole list, like onboarding's "Which condition?", and
 * narrows it as you type. Yours come first, then everything else. The box
 * itself is SearchCombobox's.
 */
function town(organization: Organization): string | null {
  if (!organization.city) return null;
  return organization.state ? `${organization.city}, ${organization.state}` : organization.city;
}

function choice(organization: Organization): SearchChoice {
  return {
    value: organization.id,
    name: organization.name,
    hint: town(organization),
    // As matchesOrganizationSearch: the short code and every place.
    words: [
      organization.shortCode,
      ...(organization.places ?? []).flatMap((place) => [place.label, place.city, place.state]),
    ],
  };
}

export function OrganizationCombobox({
  id,
  label,
  labelClassName,
  yours,
  yoursLabel = 'Your organizations',
  others = [],
  othersLabel = 'All organizations',
  value,
  onChange,
  none,
  noneValue = '',
  placeholder = 'Choose or type to search',
  disabled = false,
  className,
}: {
  id: string;
  label: string;
  labelClassName?: string;
  yours: Organization[];
  yoursLabel?: string;
  others?: Organization[];
  othersLabel?: string;
  value: string;
  onChange: (id: string) => void;
  /** The choice with no organization, if there is one. */
  none?: string | undefined;
  noneValue?: string;
  placeholder?: string;
  disabled?: boolean;
  className: string;
}) {
  const sections = useMemo(() => {
    const yourIds = new Set(yours.map((o) => o.id));
    return [
      { label: yoursLabel, choices: yours.map(choice) },
      { label: othersLabel, choices: others.filter((o) => !yourIds.has(o.id)).map(choice) },
    ];
  }, [yours, others, yoursLabel, othersLabel]);
  return (
    <SearchCombobox
      id={id}
      label={label}
      labelClassName={labelClassName}
      sections={sections}
      value={value}
      onChange={onChange}
      none={none}
      noneValue={noneValue}
      placeholder={placeholder}
      noun="organizations"
      nothingFound="No organization matches that."
      disabled={disabled}
      className={className}
    />
  );
}
