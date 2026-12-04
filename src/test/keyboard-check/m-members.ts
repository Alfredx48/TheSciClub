import { members } from './mocks';

export * from '../../lib/members';

export const useBrowseMembers = () => ({ members, loading: false, error: null, signedOut: false });
