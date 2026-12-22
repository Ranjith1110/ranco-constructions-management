import { Navigate } from 'react-router-dom';
import { useRolePath } from '../roleContext';

// Products are managed in the Products tab of Vendors & Quotes (real API). This legacy address just opens it.
const VendorsAddProductsCom = () => <Navigate to={useRolePath()('/vendors')} replace />;
export default VendorsAddProductsCom;
