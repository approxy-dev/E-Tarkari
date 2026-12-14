import { Settlements } from '../../../../components/settlements';

/** One settlement with its orders (T9.05). */
export default async function SettlementDetailPage({
  params,
}: {
  params: Promise<{ settlementId: string }>;
}) {
  const { settlementId } = await params;
  return <Settlements settlementId={settlementId} />;
}
