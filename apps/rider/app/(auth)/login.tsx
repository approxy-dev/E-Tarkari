import { AuthScreen } from '../../src/components/auth-screen';

/**
 * Login screen: email only + Send code, then the code sent to that
 * email, with a Create new account link to the separate register
 * screen. No mode/channel toggles — the purpose is fixed by this
 * route.
 */
export default function LoginScreen() {
  return <AuthScreen purpose="login" />;
}
