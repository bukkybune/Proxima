import { formatSeen } from '@/lib/dates';
import { readSeen } from '@/lib/picture-files';
import * as lock from '@/lib/secure-session';
import { SeenKeeper } from '@/state/seen-keeper';
import { paired, pending, resetFakes, unpaired } from '@/test/fake-supabase';
import { settle } from '@/test/helpers';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const ME = 'user-a';
const isAny = (value: unknown): value is object => typeof value === 'object';
const later = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms);
  await settle();
};
const PAIRED_AT = paired().pair!.paired_at;
let keeper: SeenKeeper;
let stop: () => void;

beforeEach(() => {
  jest.useFakeTimers();
  resetFakes();
  keeper = new SeenKeeper(ME);
  stop = keeper.start();
});
afterEach(() => jest.restoreAllMocks());

it('deletes everything at once when the pair changes, before anything new is written', async () => {
  keeper.noteStatus(paired());
  keeper.note('notes', { words: 'ours' }, PAIRED_AT);
  await later(1_100);
  expect(readSeen(ME, 'notes')).not.toBeNull();
  keeper.noteStatus(unpaired());
  for (const kind of ['status', 'notes'] as const) expect(readSeen(ME, kind)).toBeNull();
  // An answer that was asked for in the last pair.
  keeper.note('notes', { words: 'ours' }, PAIRED_AT);
  await later(1_100);
  expect(readSeen(ME, 'notes')).toBeNull();
  expect((await keeper.read('status', isAny))?.paired_at).toBeNull();
});

it.each<[string, () => void]>([
  ['they left', () => stop()],
  ['the pair ended', () => keeper.noteStatus(unpaired())],
])('writes nothing that was being locked when %s', async (_, happen) => {
  keeper.noteStatus(paired());
  const sealing = pending<string>();
  jest.spyOn(lock, 'seal').mockReturnValueOnce(sealing.promise);
  await later(1_100);
  expect(lock.seal).toHaveBeenCalledTimes(1);
  happen();
  sealing.resolve('v1.about the last pair');
  await settle();
  expect(readSeen(ME, 'status')).toBeNull();
});

it('writes nothing for someone who left within the second', async () => {
  keeper.noteStatus(paired());
  stop();
  await later(5_000);
  await keeper.flush();
  expect(readSeen(ME, 'status')).toBeNull();
});

it('says when, as people do', () => {
  const at = (day: number, hour = 15) => new Date(2027, 0, day, hour, 40).getTime();
  expect(formatSeen(at(8), '2027-01-08')).toBe('3:40 PM');
  expect(formatSeen(at(7, 23), '2027-01-08')).toBe('Thursday');
  expect(formatSeen(at(2), '2027-01-08')).toBe('Saturday');
  expect(formatSeen(at(1), '2027-01-08')).toBe('January 1');
  expect(formatSeen(at(9), '2027-01-08')).toBe('January 9');
});
