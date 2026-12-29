/** What an organization goes by in the files made from the wiki, from its name. */
export const organizationPageKey = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
