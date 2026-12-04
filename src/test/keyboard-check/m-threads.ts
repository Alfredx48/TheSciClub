import { threads } from './mocks';

export * from '../../lib/chat/threads';

export const useMyThreads = () => ({
  threads,
  loading: false,
  error: null,
  reload: () => undefined,
});
