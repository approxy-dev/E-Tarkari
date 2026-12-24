import { AuthScreen } from '../../src/components/auth-screen';

/**
 * Register screen: email and mobile number, both mandatory, + Send
 * code to the email, then verify, with a Login link back to the
 * separate login screen. The mobile number is stored unverified;
 * rider KYC/onboarding comes after sign-in.
 */
export default function RegisterScreen() {
  return <AuthScreen purpose="signup" />;
}
