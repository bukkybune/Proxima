import { renderRouter } from 'expo-router/testing-library';
import { Image } from 'react-native';

import {
  LIST,
  NO_SIDE,
  fakeSession,
  goalOf,
  goals,
  goalsRpc,
  ok,
  okGoals,
  paired,
  resetFakes,
  sideOf,
  supabase,
  todoOf,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { settle, skipSignIn } from '@/test/helpers';
import type { Goals, GoalsSide, Todo } from '@/types/goals';
import type { PairingStatus } from '@/types/pairing';

export const PATH = 'proof.jpg';
export const JOB = '/goals/goal?id=goal-Get-a-job&of=me';
export const MONEY = '/goals/goal?id=goal-Save-money&of=them';
export const LIST_PAGE = `/goals/list?id=${LIST.id}&of=me`;

/** What the server has now. A test changes it between calls. */
export const server = {
  status: paired() as PairingStatus,
  now: goals(),
  /** Answers to give first, by function. */
  replies: {} as Record<string, (RpcReply | Promise<RpcReply>)[]>,
};

export const sent = (name: string) => goalsRpc.mock.calls.filter(([called]) => called === name);
export const lastSent = (name: string) => sent(name).at(-1)?.[1];

export function changeGoals(part: Partial<Goals>, version = `${server.now.version}+`) {
  server.now = { ...server.now, ...part, version };
  server.status = { ...server.status, goals_version: version };
}

export const job = () =>
  goalOf('Get a job', [
    todoOf('Fix my resume', { state: 'done', checked_by: 'them' }),
    todoOf('Send it', { state: 'waiting' }),
    todoOf('Message a recruiter', { day: 5 }),
  ]);

export const money = (proof: string | null = null) =>
  goalOf('Save money', [
    todoOf('Pack lunch', { state: 'done', checked_by: 'me' }),
    todoOf('Cook at home', { state: 'waiting', proof }),
    todoOf('No takeout', { day: 7 }),
  ]);

/** A side with only to-dos for "just this week". */
export const looseOf = (...todos: Todo[]): GoalsSide => ({
  ...NO_SIDE,
  done: todos.filter(({ state }) => state === 'done').length,
  total: todos.length,
  loose: { todos, suggestions: [] },
});

/** Ada, signed in and paired with Tolu. Each has one goal in one list. */
export function startGoals() {
  resetFakes({ session: fakeSession() });
  server.status = { ...paired(), goals_version: 'v1' };
  server.now = goals({ version: 'v1', mine: sideOf(job()), theirs: sideOf(money()) });
  server.replies = {};
  jest.spyOn(Image, 'getSize').mockImplementation(((
    _uri: string,
    done: (width: number, height: number) => void
  ) => done(800, 1080)) as typeof Image.getSize);
  supabase.rpc.mockImplementation(async () => ok({ ...server.status }));
  goalsRpc.mockImplementation(async (name) => {
    const reply = server.replies[name]?.shift();
    if (reply) return reply;
    if (name === 'start_proof') {
      return { data: { ok: true, data: { path: PATH } }, error: null, status: 200 };
    }
    return okGoals(server.now);
  });
}

export function becomeSolo(mine: GoalsSide, version = 'alone') {
  server.status = { ...unpaired(), goals_version: version };
  server.now = goals({ version, mine });
}

export async function open(url = '/goals', isGuest = false) {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  if (isGuest) await skipSignIn(url);
}
