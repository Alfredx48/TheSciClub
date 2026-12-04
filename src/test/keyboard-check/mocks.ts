// Made-up people for the keyboard check (check-keyboard.mjs): nobody real.
const now = Date.now();
const at = (hours: number) => new Date(now - hours * 3600_000).toISOString();

function thread(id: string, fields: Record<string, unknown>) {
  return {
    id,
    kind: 'direct',
    name: null,
    eventId: null,
    createdAt: at(900),
    lastMessageAt: at(1),
    memberCount: 2,
    otherMemberId: null,
    lastBody: 'Hi',
    lastAuthorId: null,
    lastAt: at(1),
    lastRemoved: false,
    unread: false,
    photoPath: null,
    lastNotice: null,
    ...fields,
  };
}

export const threads = [
  thread('a', { otherMemberId: 'm-maya', lastAt: at(50) }),
  thread('b', { kind: 'group', name: 'Rehab buddies', memberCount: 4, lastAt: at(2) }),
  thread('c', { otherMemberId: 'm-ana', lastAt: at(5) }),
];

const names = [
  'Maya Local',
  'Ana Ferreira',
  'Ben Ortiz',
  'Carla Diaz',
  'Dev Patel',
  'Eli Brooks',
  'Fran Lee',
  'Gus Moreno',
  'Hana Ito',
  'Ivan Petrov',
];

export const members = names.map((name) => {
  const first = (name.split(' ')[0] ?? name).toLowerCase();
  return { id: `m-${first}`, displayName: name, username: first, photoPath: null, photoAlt: null };
});
