import { createContext, useContext } from 'react';

export const LanguageContext = createContext({ enabled: ['en-IN'], choose: async () => {}, refresh: async () => {} });
export const useLanguageSettings = () => useContext(LanguageContext);
