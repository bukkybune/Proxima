import { isAuthRetryableFetchError } from '@supabase/supabase-js';

import { inTime } from '@/lib/in-time';
import { getMyStatus } from '@/lib/pairing';
import {
  deleteAllPictures,
  deletePicture,
  downloadPicture,
  findPicture,
  isPicturePath,
  keepOnlyPictures,
  keepOnlyPicturesOf,
  readWidget,
  signPicture,
} from '@/lib/picture-files';
import { supabase } from '@/lib/supabase';
import { clearWidget, redrawWidget, takeTurn, widgetOf } from '@/lib/widget';

// What Android starts when a widget is added, about once an hour, and when its size changes. No screen
// is open then, so there is no provider and no store. But the app can be open at the same time.

/** Android stops it after 30 seconds. */
const GIVE_UP_MS = 20_000;

type Turn = ReturnType<typeof takeTurn>;

export async function runWidgetTask(action: string): Promise<void> {
  if (action === 'WIDGET_RESIZED') return redrawWidget();
  if (action !== 'WIDGET_ADDED' && action !== 'WIDGET_UPDATE') return;
  const turn = takeTurn();
  try {
    await inTime(update(turn), GIVE_UP_MS);
  } finally {
    // An answer that comes later may be an old one.
    turn.end();
  }
}

/** Undefined when it can't be known right now. Null when nobody is signed in. */
async function whoIsHere(): Promise<string | null | undefined> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (isAuthRetryableFetchError(error)) return undefined;
    return data.session?.user.id ?? null;
  } catch {
    return undefined;
  }
}

async function forgetEveryone(turn: Turn) {
  // Someone may have signed in just now, and then the app is on it.
  if (!turn.isGood()) return;
  deleteAllPictures();
  await clearWidget();
}

async function update(first: Turn) {
  let turn = first;
  const kept = readWidget();
  await redrawWidget();
  const userId = await whoIsHere();
  if (userId === null) return forgetEveryone(turn);
  if (!userId || !turn.isGood()) return;

  keepOnlyPicturesOf(userId);
  if (kept && kept.userId !== userId) {
    await clearWidget();
    turn = followUp(first);
  }

  const reply = await getMyStatus();
  if (!reply.ok) {
    if (reply.error === 'not_signed_in') await forgetEveryone(turn);
    return;
  }
  const isStillHere = async () => turn.isGood() && (await whoIsHere()) === userId && turn.isGood();
  if (!(await isStillHere())) return;

  const shown = widgetOf(reply.data);
  const paths = [shown.me.picture, shown.them?.picture ?? null].filter((path) => path !== null);
  if (kept?.shown.paired_at !== shown.paired_at) keepOnlyPictures(userId, paths);
  await turn.draw(userId, shown);

  const missing = paths.filter((path) => isPicturePath(path) && !findPicture(userId, path));
  const arrived = await Promise.all(missing.map((path) => fetchPicture(turn, userId, path)));
  if (arrived.includes(true) && (await isStillHere())) await turn.draw(userId, shown);
}

/** A new turn after the clear, which ends with the first one. */
function followUp(first: Turn): Turn {
  const next = takeTurn();
  const end = first.end;
  first.end = () => {
    end();
    next.end();
  };
  return next;
}

async function fetchPicture(turn: Turn, userId: string, path: string): Promise<boolean> {
  try {
    const url = await signPicture(path);
    if (!turn.isGood()) return false;
    const size = await downloadPicture(userId, path, url);
    // They may have left while it was on its way.
    const now = await whoIsHere();
    if (now === null) deleteAllPictures();
    else if (now) keepOnlyPicturesOf(now);
    // Or the pair has ended, and nobody else would delete it.
    const shown = readWidget()?.shown;
    const isNamed = [shown?.me.picture, shown?.them?.picture].includes(path);
    if (!turn.isGood() && !isNamed) deletePicture(userId, path);
    return now === userId && size > 0;
  } catch {
    return false;
  }
}
