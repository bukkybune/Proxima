import { useRouter } from 'expo-router';

/** Closes the forms and shows an own list, with Goals behind it. */
export function useOpenList() {
  const router = useRouter();
  return (id: string) => router.dismissTo({ pathname: '/goals/list', params: { id, of: 'me' } });
}
