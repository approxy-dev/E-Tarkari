import { Suspense } from 'react';
import { Catalog } from '../../../components/catalog';

/** Catalog (T9.03): product/variant CRUD with image upload; ?q= from shell search. */
export default function CatalogPage() {
  return (
    <Suspense>
      <Catalog />
    </Suspense>
  );
}
