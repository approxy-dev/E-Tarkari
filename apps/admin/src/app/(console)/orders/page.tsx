import { Suspense } from 'react';
import { Orders } from '../../../components/orders';

/** Order operations (T9.04): live queue + returns review tabs. */
export default function OrdersPage() {
  return (
    <Suspense>
      <Orders />
    </Suspense>
  );
}
