import { members } from './mocks';

export * from '../../lib/chat/authors';

export const useChatAuthors = () =>
  new Map(
    members.map((m) => [
      m.id,
      { ...m, avatarColor: null, level: null, isAdmin: false, hasProfile: true },
    ]),
  );
