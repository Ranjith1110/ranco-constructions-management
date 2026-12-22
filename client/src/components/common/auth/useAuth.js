import { useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthContext } from './authContext';

export const useAuth = () => {
    const value = useContext(AuthContext);
    if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
    return value;
};

// Signs out on the server, clears local state and goes to the sign-in page, replacing history so Back does not
// return to a protected screen.
export const useSignOut = () => {
    const { logout } = useAuth();
    const navigate = useNavigate();
    return async () => {
        await logout();
        navigate('/login', { replace: true, state: { signedOut: true } });
    };
};
