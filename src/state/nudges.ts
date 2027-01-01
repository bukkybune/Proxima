import { randomUUID } from 'expo-crypto';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { useForeground } from '@/state/foreground';
import { usePairingStatus } from '@/state/pairing-status';
import type { NudgeKind, Nudges } from '@/types/nudges';
import type { ErrorCode } from '@/types/pairing';

type Got = Nudges['got'];

/** After these it may have been sent all the same, so the next try has the same id. */
const MAY_HAVE_WORKED: ErrorCode[] = ['network', 'unexpected'];

/** By then it is a new nudge. With the old id nothing would be sent. */
const SAME_NUDGE_MS = 60_000;

export function useSendNudge(pairedAt: string) {
  const { store } = usePairingStatus();
  const ids = useRef<Partial<Record<NudgeKind, { id: string; since: number }>>>({});
  return async (kind: NudgeKind): Promise<ErrorCode | null> => {
    const last = ids.current[kind];
    const isSame = last && Date.now() - last.since < SAME_NUDGE_MS;
    const nudge = isSame ? last : { id: randomUUID(), since: Date.now() };
    ids.current[kind] = nudge;
    const error = await store.sendNudge(nudge.id, kind, pairedAt);
    if (!error || !MAY_HAVE_WORKED.includes(error)) delete ids.current[kind];
    return error;
  };
}

/** Whether "Sent" shows. The button comes back by itself, or sooner when the server says so. */
export function useIsNudgeSent(sent: Nudges['sent']): Record<NudgeKind, boolean> {
  const { overNudges } = usePairingStatus();
  const isSent = (kind: NudgeKind) => sent[kind] !== null && sent[kind] !== overNudges[kind];
  return { thinking: isSent('thinking'), did_it: isSent('did_it') };
}

const TRY_AGAIN_MS = 10_000;

/** What came since this page was opened, newest first and each kind once. Being here means it was seen. */
export function useGotNudges(got: Got): Got {
  const { isOld, store } = usePairingStatus();
  const isFocused = useIsFocused();
  const isInView = useForeground() && isFocused;
  const [kept, setKept] = useState<Got>([]);
  const all = isInView ? mergeNudges(got, kept) : kept;
  if (all.length !== kept.length || all.some((one, i) => one !== kept[i])) setKept(all);

  const until = got[0]?.sent_at;
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!until || !isInView || isOld) return;
    let isOver = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void store.seeNudges(until).then((error) => {
      if (error && !isOver) timer = setTimeout(() => setTries(tries + 1), TRY_AGAIN_MS);
    });
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [isInView, isOld, store, tries, until]);
  return all;
}

/** Both lists are newest first. What is there already stays the same object. */
export function mergeNudges(got: Got, kept: Got): Got {
  const newer = got.filter(
    ({ kind, sent_at }) => !kept.some((one) => one.kind === kind && one.sent_at === sent_at)
  );
  return [...newer, ...kept.filter(({ kind }) => !newer.some((one) => one.kind === kind))];
}
