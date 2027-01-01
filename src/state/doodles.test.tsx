import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import {
  fakeSession,
  notesPage,
  notesRpc,
  ok,
  paired,
  resetFakes,
  supabase,
} from '@/test/fake-supabase';
import { advance, press, settle, type } from '@/test/helpers';
import type { Doodle, Note } from '@/types/notes';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

type Touch = { id: number; x: number; y: number };
type Handler = (event: { changedTouches: Touch[] }) => void;
type Pan = Record<'onTouchesDown' | 'onTouchesMove' | 'onTouchesUp', Handler> & { enabled: boolean };
const mockPan: { now: Pan | null } = { now: null };
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: jest.requireActual('react-native').View,
  GestureDetector: ({ children }: { children: unknown }) => children,
  usePanGesture: (pan: Pan) => {
    mockPan.now = pan;
  },
}));

const PAPER = 'to Tolu';
const HEART: Doodle = [[1, 500, 500, 300, 200, 500, 300, 700, 200, 500, 500]];
const note = (part: Partial<Note>): Note => ({
  kind: 'note', id: 'n', mine: false, shared: true, at: '2027-01-01T10:00:00+00:00', words: '',
  has_words: true, doodle: null, quote: false, said_by: null, opens_at: null, waiting: false, ...part,
});
const ONLY_DOODLE = { words: '(a doodle, update Proxima to see it)', has_words: false, doodle: HEART };

/** In the numbers of the sheet. Here the place is as wide as on the board times the window. */
async function draw(points: [number, number][], id = 0) {
  const style = screen.getByTestId('finger').props.style.flat();
  const size = style.find((part: { width?: number }) => part?.width).width / 1000;
  const touch = ([x, y]: [number, number]) => ({ changedTouches: [{ id, x: x * size, y: y * size }] });
  await act(async () => {
    if (!mockPan.now!.enabled) return;
    mockPan.now!.onTouchesDown(touch(points[0]));
    for (const point of points.slice(1)) mockPan.now!.onTouchesMove(touch(point));
    mockPan.now!.onTouchesUp(touch(points.at(-1)!));
  });
  // What the finger's thread says to the rest of the app waits in line.
  await advance(10);
}
const sent = () =>
  notesRpc.mock.calls.flatMap(([name, args]) => (name === 'send_note' ? [args] : [])) as {
    p_words: string | null;
    p_doodle: Doodle | null;
    p_opens_at: string | null;
  }[];

async function open(url = '/write-note') {
  supabase.rpc.mockResolvedValue(ok(paired()));
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  await advance(300);
}

beforeEach(() => resetFakes({ session: fakeSession() }));
afterEach(() => jest.restoreAllMocks());

describe('drawing', () => {
  it('sends lines and a dot with both pens, without words', async () => {
    await open();
    await press('Draw');
    await draw([[0, 0], [100, 2], [200, 0], [200, 200]]);
    await press('Rose pen');
    await draw([[50, 60]]);
    expect(screen.getByLabelText('Place to draw, 2 lines')).toBeTruthy();
    await press('Send');
    expect(sent()).toMatchObject([
      { p_words: null, p_doodle: [[0, 0, 0, 200, 0, 200, 200], [1, 50, 60]] },
    ]);
    expect(screen).toHavePathname('/notes');
  });

  it('follows the first finger only, and stays on the sheet', async () => {
    await open();
    await press('Draw');
    const size = 0.31 * (screen.getByTestId('finger').props.style.flat().at(-1).width / 310);
    await act(async () => {
      const pan = mockPan.now!;
      const at = (id: number, x: number, y: number) => ({ id, x: x * size, y: y * size });
      pan.onTouchesDown({ changedTouches: [at(0, 100, 100)] });
      pan.onTouchesDown({ changedTouches: [at(1, 900, 500)] });
      pan.onTouchesMove({ changedTouches: [at(1, 800, 500), at(0, 5000, -40)] });
      pan.onTouchesUp({ changedTouches: [at(1, 800, 500)] });
      pan.onTouchesMove({ changedTouches: [at(0, 500, 5000)] });
      pan.onTouchesUp({ changedTouches: [at(0, 500, 5000)] });
    });
    await advance(10);
    await press('Send');
    expect(sent()[0].p_doodle).toEqual([[0, 100, 100, 1000, 0, 500, 600]]);
  });

  it('undoes one line at a time, and also "Clear"', async () => {
    await open();
    await press('Draw');
    expect(screen.getByLabelText('Undo')).toBeDisabled();
    await draw([[1, 1]]);
    await draw([[2, 2]]);
    await press('Undo');
    await draw([[3, 3]]);
    await press('Clear');
    expect(screen.getByLabelText('Place to draw, 0 lines')).toBeTruthy();
    expect(screen.getByLabelText('Clear')).toBeDisabled();
    await press('Undo');
    await type(PAPER, 'Hi');
    await press('Send');
    expect(sent()).toMatchObject([{ p_words: 'Hi', p_doodle: [[0, 1, 1], [0, 3, 3]] }]);
  });

  it('stops at the limit and says so, until there is room again', async () => {
    await open();
    await press('Draw');
    for (let i = 0; i < 2; i += 1) {
      await draw(Array.from({ length: 700 }, (_, n) => [n, n % 2 ? 500 : 0]));
    }
    expect(screen.getByText("That's as much as fits.")).toBeTruthy();
    expect(mockPan.now!.enabled).toBe(false);
    await press('Undo');
    expect(screen.queryByText("That's as much as fits.")).toBeNull();
    expect(mockPan.now!.enabled).toBe(true);
    for (let i = 0; i < 45; i += 1) await draw([[i, i]]);
    await press('Send');
    expect(sent()[0].p_doodle).toHaveLength(40);
  });

  it('asks before it is thrown away, and wants words for a quote', async () => {
    await open('/notes');
    await fireEvent.press(screen.getAllByLabelText('Write a note')[0]);
    await settle();
    await press('Draw');
    await draw([[1, 1]]);
    await press("it's a quote");
    await press('Send');
    expect(sent()).toEqual([]);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press('Back');
    expect(alert).toHaveBeenCalledWith('Throw this note away?', undefined, expect.anything());
    await press('Clear');
    await press('Back');
    expect(alert).toHaveBeenCalledTimes(1);
    expect(screen).toHavePathname('/notes');
  });
});

describe('on Notes', () => {
  const has = (notes: Note[], ready: Note[] = []) =>
    notesRpc.mockImplementation(async () => ok(notesPage(notes, { ready })));
  const doodles = () => screen.queryAllByTestId('doodle', { includeHiddenElements: true });

  it('shows both, or only the doodle, and never the line for older apps', async () => {
    has([
      note({ id: 'a', words: 'For you', doodle: HEART }),
      note({ id: 'b', mine: true, ...ONLY_DOODLE }),
      note({ id: 'c', words: 'Odd', doodle: [[9, 1, 1]] }),
    ]);
    await open('/notes');
    expect(screen.getByLabelText(/^Tolu wrote, For you, with a doodle, /)).toBeTruthy();
    expect(screen.getByLabelText(/^You drew, a doodle, /)).toBeTruthy();
    expect(doodles()).toHaveLength(3);
    expect(screen.queryByText(/update Proxima/)).toBeNull();
  });

  it('gives nothing away before an envelope is opened', async () => {
    has([], [note({ ...ONLY_DOODLE, opens_at: '2027-01-01T11:00:00+00:00' })]);
    await open('/notes');
    expect(doodles()).toHaveLength(0);
    expect(screen.queryByLabelText(/doodle/)).toBeNull();
    await press('Sealed note from Tolu, you can open it now');
    expect(doodles()).toHaveLength(1);
    expect(screen.queryByText(/update Proxima/)).toBeNull();
  });
});
