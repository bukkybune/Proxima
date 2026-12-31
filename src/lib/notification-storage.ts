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
const PHONE_KEY = 'proxima.phone.v1';

/** What is known about this phone's token. Not the token itself, which is a secret. */
export type Phone = {
  /** Every account that the database may still have it for. */
  accounts: string[];
  /** False once it was stopped on the phone. Asking for it makes it work again, for all of them. */
  isLive: boolean;
};

export const NEVER_SAVED: Phone = { accounts: [], isLive: false };

export async function readChoice(userId: string): Promise<Choice> {
  const saved = await readSaved(choiceKey(userId));
  if (!isObject(saved)) return NOTHING_CHOSEN;
  return { isOn: saved.isOn === true, hasAnswered: saved.hasAnswered === true };
}

export const writeChoice = (userId: string, choice: Choice) =>
  writeInOrder(choiceKey(userId), choice);

export async function readPhone(): Promise<Phone> {
  const saved = await readSaved(PHONE_KEY);
  if (!isObject(saved) || !Array.isArray(saved.accounts)) return NEVER_SAVED;
  const accounts = saved.accounts.filter((one): one is string => isText(one));
  return { accounts, isLive: saved.isLive !== false };
}

export const writePhone = (phone: Phone) =>
  writeInOrder(PHONE_KEY, phone.accounts.length > 0 ? phone : null);
