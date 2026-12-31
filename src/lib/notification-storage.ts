import { readSaved, writeInOrder } from '@/lib/home-storage';
import { isObject, isText } from '@/lib/rpc';

/** What one person chose on this phone. */
export type Choice = {
  isOn: boolean;
  /** They answered the question under the nudges, or used the switch. */
  hasAnswered: boolean;
};

const NOTHING_CHOSEN: Choice = { isOn: false, hasAnswered: false };

const choiceKey = (userId: string) => `proxima.notifications.v1.${userId}`;
/** Accounts that may still send to this phone. Not the token itself, which is a secret. */
const PHONE_KEY = 'proxima.phone.v1';

export async function readChoice(userId: string): Promise<Choice> {
  const saved = await readSaved(choiceKey(userId));
  if (!isObject(saved)) return NOTHING_CHOSEN;
  return { isOn: saved.isOn === true, hasAnswered: saved.hasAnswered === true };
}

export const writeChoice = (userId: string, choice: Choice) =>
  writeInOrder(choiceKey(userId), choice);

export async function readAccounts(): Promise<string[]> {
  const saved = await readSaved(PHONE_KEY);
  return Array.isArray(saved) ? saved.filter((one): one is string => isText(one)) : [];
}

export const writeAccounts = (userIds: string[]) =>
  writeInOrder(PHONE_KEY, userIds.length > 0 ? userIds : null);
