import { Stack } from 'expo-router';

/**
 * Auth group: the login screen carries its own BrandHeader, so the
 * stack header stays hidden — without this layout the raw route
 * name "(auth)/login" showed as the header title (fix 16).
 */
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
