export * from '../../lib/account';

export const useAccount = () => ({
  status: 'member',
  userId: 'me',
  isAdmin: false,
  displayName: 'Me',
});
