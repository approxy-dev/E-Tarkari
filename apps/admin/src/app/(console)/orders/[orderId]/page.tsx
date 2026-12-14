import { OrderDetail } from '../../../../components/order-detail';

/** Order detail + packing bench (T9.04). */
export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  return <OrderDetail orderId={orderId} />;
}
