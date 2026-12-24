import { Stack } from 'expo-router';

/**
 * Auth group: separate login and register screens, each carrying
 * its own BrandHeader, so the stack header stays hidden — without
 * this layout the raw route name "(auth)/login" showed as the
 * header title (fix 16).
 */
export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="login" />
      <Stack.Screen name="register" />
    </Stack>
  );
}
