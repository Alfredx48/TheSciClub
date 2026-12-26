import { US_STATES } from '@/types/domain';

const NAMES: ReadonlyMap<string, string> = new Map(US_STATES);
/** "Colorado" for CO. */
export const stateName = (code: string): string => NAMES.get(code) ?? code;
