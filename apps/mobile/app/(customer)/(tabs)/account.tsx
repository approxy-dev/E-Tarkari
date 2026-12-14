import { HomeShell } from '../../../src/components/home-shell';

/**
 * Account tab: profile basics shell stays until T10.05 fills it
 * (profile, addresses, wallet, notifications inbox).
 */
export default function CustomerAccountScreen() {
  return <HomeShell role="customer" />;
}
