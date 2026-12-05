import { createContext, useContext } from 'react';

/**
 * Whether whoever is reading may change things here: true everywhere in the app (only an
 * administrator opens its Admin tab). The admin site sets it false for an org admin of The SCI
 * Club, who reads the admin site and changes nothing (the owner, 2026-12-04; 20261205010000).
 * The database refuses their changes anyway; this only keeps the buttons away.
 */
export const CanChange = createContext(true);

export const useCanChange = () => useContext(CanChange);
