import { useRouter } from 'expo-router';
import { useMemo } from 'react';

/** Closes the forms and shows a list or a goal, with the pages behind it that Back should lead to. */
export function useOpenGoal() {
  const router = useRouter();
  return useMemo(() => {
    const openList = (id: string) =>
      router.dismissTo({ pathname: '/goals/list', params: { id, of: 'me' } });
    return {
      openList,
      openGoal: (id: string, listId: string) => {
        openList(listId);
        router.push({ pathname: '/goals/goal', params: { id, of: 'me' } });
      },
    };
  }, [router]);
}
