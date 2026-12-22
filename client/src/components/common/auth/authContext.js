import { createContext } from 'react';

// Provided once by AuthProvider (main.jsx). The only source of "who is signed in" for the whole app.
export const AuthContext = createContext(null);
