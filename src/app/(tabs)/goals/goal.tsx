import { Redirect } from 'expo-router';

/** Goals had a page of their own once. Old links to one still lead somewhere. */
export default function OldGoalPage() {
  return <Redirect href="/goals" />;
}
