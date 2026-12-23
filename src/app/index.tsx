import { Redirect } from 'expo-router';

/** Everyone lives on Home, with or without an account. */
export default function Index() {
  return <Redirect href="/home" />;
}
