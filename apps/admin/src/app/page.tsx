import { redirect } from 'next/navigation';

/** The console root is the dashboard; the shell guard bounces anonymous visitors to login. */
export default function HomePage() {
  redirect('/dashboard');
}
