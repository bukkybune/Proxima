import { randomUUID } from 'expo-crypto';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  answerQuestion,
  getQuestions,
  keepDrafts,
  takeBackAnswer,
  type Drafts,
  type QuestionsReply,
} from '@/lib/question';
import { readAnswer } from '@/lib/text';
import { useForeground } from '@/state/foreground';
import { useMemories } from '@/state/memories';
import { usePairingStatus } from '@/state/pairing-status';
import type { QuestionsPage } from '@/types/more';
import type { ErrorCode } from '@/types/pairing';

/** After these the question on the page is not the one to answer any more. */
const OUT_OF_DATE: ErrorCode[] = ['question_over', 'changed'];
/** After these it may have been sent all the same, so the next try has the same id. */
const MAY_HAVE_WORKED: ErrorCode[] = ['network', 'unexpected'];

type Shown = { page: QuestionsPage | null; drafts: Drafts };

/** The page of the question of the day, for one pair, for as long as it is open. */
export function useQuestions(pairedAt: string) {
  const { status, store } = usePairingStatus();
  const [shown, setShown] = useState<Shown>({ page: null, drafts: {} });
  const [loadError, setLoadError] = useState<ErrorCode | null>(null);
  // An answer that was asked for before another one came is older than that.
  const count = useRef(0);
  const ids = useRef<Record<string, { id: string; text: string }>>({});
  const { store: memories } = useMemories();

  const take = useCallback(
    async (ask: () => Promise<QuestionsReply>): Promise<ErrorCode | null> => {
      count.current += 1;
      const mine = count.current;
      const reply = await ask();
      if (!reply.ok) {
        // The status knows who is signed out, or not paired any more.
        if (reply.error === 'not_signed_in' || reply.error === 'not_paired') void store.loadNew();
        return reply.error;
      }
      if (mine === count.current) {
        setShown((now) => keepDrafts(now.page, reply.data, now.drafts));
        setLoadError(null);
      }
      return null;
    },
    [store]
  );

  const load = useCallback(async () => {
    const mine = count.current + 1;
    const error = await take(getQuestions);
    if (mine === count.current) setLoadError(error);
    return error;
  }, [take]);

  const isFocused = useIsFocused();
  const isInView = useForeground() && isFocused;
  // A new question, or an answer of theirs. Null says that there is nothing new.
  const news = status?.pair?.question ? JSON.stringify(status.pair.question) : null;
  const seenNews = useRef<string | null>(null);
  const isOpen = useRef(false);
  useEffect(() => {
    if (!isInView) {
      isOpen.current = false;
      return;
    }
    if (isOpen.current && (news === null || news === seenNews.current)) return;
    isOpen.current = true;
    seenNews.current = news;
    void load().then((error) => {
      // Now it was read, and Home should know.
      if (!error && news?.includes('"read"')) void store.loadNew();
    });
  }, [isInView, load, news, store]);

  const write = useCallback(
    (day: string, text: string) =>
      setShown((now) => ({ ...now, drafts: { ...now.drafts, [day]: text } })),
    []
  );

  async function send(day: string): Promise<ErrorCode | null> {
    const read = readAnswer(shown.drafts[day] ?? '');
    if (!read.ok) return read.error;
    // Other words are another answer. If the first one did arrive, this one is refused, and the page
    // then shows what was saved.
    const last = ids.current[day];
    const id = last?.text === read.text ? last.id : randomUUID();
    ids.current[day] = { id, text: read.text };
    const error = await take(() => answerQuestion(id, day, read.text, pairedAt));
    if (!error || !MAY_HAVE_WORKED.includes(error)) delete ids.current[day];
    if (error && OUT_OF_DATE.includes(error)) await load();
    if (!error) void store.loadNew();
    return error;
  }

  async function takeBack(id: string): Promise<ErrorCode | null> {
    const reply = await takeBackAnswer(id);
    if (!reply.ok) return reply.error;
    // Yesterday's can be on an older page.
    memories.markOld(true);
    return load();
  }

  return { ...shown, loadError, load, write, send, takeBack };
}
