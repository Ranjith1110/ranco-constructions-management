import { Navigate } from 'react-router-dom';
import { useRolePath } from '../roleContext';

// Vendors are added from the Vendor Directory dialog (real API). This legacy address just opens the directory.
const AddVendorsCom = () => <Navigate to={useRolePath()('/vendors')} replace />;
export default AddVendorsCom;
