import { createContext, useContext } from 'react';

/** Provided by DesktopProvider (src/components/DesktopProvider.tsx). */
export const DesktopContext = createContext({ available: false, ready: false, error: '', unlock: async () => {} });
export const useDesktop = () => useContext(DesktopContext);
