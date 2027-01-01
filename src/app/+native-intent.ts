import { codeInLink } from '@/lib/invite-code';
import { keepInvite } from '@/lib/kept-invite';

/**
 * Every link that opens the app comes through here. An invite only leaves its code: `OpenInvite` does
 * the rest, once it is known who is here. An empty answer leaves whatever is open as it is.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  const code = codeInLink(path);
  if (code === undefined) return path;
  if (code) void keepInvite(code, initial);
  return initial ? '/' : '';
}
