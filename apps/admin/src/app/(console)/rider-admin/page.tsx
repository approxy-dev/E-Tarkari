import { Suspense } from 'react';
import { AdminRiderAdmin } from '../../../components/admin-rider-admin';

/** Rider Admin (redesign Phase D): riders, KYC queue, COD, commission, zones. */
export default function RiderAdminPage() {
  return (
    <Suspense>
      <AdminRiderAdmin />
    </Suspense>
  );
}
