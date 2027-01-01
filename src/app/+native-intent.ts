import { codeInLink } from '@/lib/invite-code';
import { keepInvite } from '@/lib/kept-invite';

/**
 * Every address that opens the app from outside comes through here, and anyone can make one. So it opens
 * the app and nothing in it. An invite leaves its code, and `OpenInvite` does the rest once it is known
 * who is here. An empty answer leaves whatever is open as it is. Tapped notifications and the widget do
 * not come this way: they open the app without an address.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  // How tests open a screen. Phones always give a whole address.
  if (__DEV__ && path.startsWith('/')) return path;
  const code = codeInLink(path);
  if (code) void keepInvite(code, initial);
  return initial ? '/' : '';
}
