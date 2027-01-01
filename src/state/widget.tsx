import { useEffect, useRef } from 'react';

import { readWidget, writeWidget } from '@/lib/picture-files';
import { clearWidget, isWidgetAvailable, takePen, widgetOf, type Pen } from '@/lib/widget';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useSharing } from '@/state/sharing';

/** Keeps the widget on the home screen as the hearts are here. Rendered once, near the root. */
export function WidgetSync() {
  return isWidgetAvailable() ? <Sync /> : null;
}

function Sync() {
  const { session } = useSession();
  const { status, isOld } = usePairingStatus();
  const { me, findProof: findPath } = useSharing();
  const { phase } = session;
  const userId = session.phase === 'signedIn' ? session.userId : null;
  /** From the moment someone starts to leave, theirs draws nothing more. */
  const pen = useRef<Pen | null>(null);
  const drawn = useRef('');

  useEffect(() => {
    pen.current = null;
    drawn.current = '';
    if (phase === 'signedOut') void clearWidget();
    if (!userId) return;
    // Whatever is there now is not about this person.
    if (readWidget()?.userId !== userId) void clearWidget();
    pen.current = takePen();
  }, [phase, userId]);

  const mood = me.mood?.emoji ?? null;
  useEffect(() => {
    // It shows what it did, and asks for itself every hour.
    if (!userId || !status || isOld || !pen.current?.isGood()) return;
    const shown = widgetOf(status, mood);
    const isHere = [shown.me.picture, shown.them?.picture].map((path) => Boolean(path && findPath(path)));
    const now = JSON.stringify([shown, isHere]);
    const kept = readWidget();
    // An hourly run may have drawn something else since.
    const isSame = !kept || JSON.stringify(kept.shown) === JSON.stringify(shown);
    if (now === drawn.current && isSame) {
      // What is kept goes too when the pictures of an earlier pair do.
      if (!kept) writeWidget(userId, shown);
      return;
    }
    drawn.current = now;
    void pen.current.draw(userId, shown);
  }, [findPath, isOld, mood, status, userId]);

  return null;
}
