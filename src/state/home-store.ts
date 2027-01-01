import type { City } from '@/lib/cities';
import {
  NOTHING_SEEN,
  readSeen,
  readSource,
  writeSeen,
  writeSource,
  type PlaceSource,
  type SavedSource,
  type Seen,
  type Whisper,
} from '@/lib/home-storage';
import { findSquare, isSameSquare, type Square } from '@/lib/place';
import { isForeground, isForegroundSoon } from '@/state/foreground';
import type { PairingStore } from '@/state/pairing-status';
import type { ErrorCode } from '@/types/pairing';

type HomeSnapshot = Seen & {
  /** False until what is saved on this phone has been read. */
  isReady: boolean;
  /** Null when this phone has nothing to do with the place. */
  source: PlaceSource | null;
};

const NOWHERE: PlaceSource = { from: 'nothing' };

/** After these it may have been saved all the same. */
const MAY_HAVE_WORKED: ErrorCode[] = ['network', 'unexpected'];

type Pair = { pairedAt: string; hasPlace: boolean };

/** One signed-in person's own choices for Home on this phone. Another person gets a new store. */
export class HomeStore {
  private snapshot: HomeSnapshot = {
    ...NOTHING_SEEN,
    isReady: false,
    source: null,
  };
  private listeners = new Set<() => void>();
  private pairing: PairingStore | null = null;
  /** Undefined until the first status. */
  private pair: Pair | null | undefined;
  /** Goes up with every choice. A place that was looked for before that is not sent any more. */
  private choice = 0;
  /** How many choices are still being looked for or sent. */
  private deciding = 0;
  private lastSent: Square | null = null;
  /** Read from the phone before the first status said which pair this is. */
  private saved: SavedSource | null = null;
  /** The pair is the one they saw last, and it may be over by now. */
  private isKept = false;

  constructor(private userId: string | null) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  start(pairing: PairingStore) {
    this.pairing = pairing;
    void this.read();
    return () => {
      this.pairing = null;
      this.choice += 1;
    };
  }

  /** Call after every status. Another pair, or none, has nothing to do with what was chosen. */
  sync(pair: Pair | null) {
    const isOther = this.pair !== undefined && this.pair?.pairedAt !== pair?.pairedAt;
    this.pair = pair;
    this.isKept = false;
    // Without a place it was taken away, maybe on another phone, and this one must not bring it back.
    if (isOther || (this.snapshot.source && !pair?.hasPlace)) this.setSource(null);
    this.adopt();
  }

  /**
   * Without internet: what this phone does is shown, and can be stopped. Nothing is sent, and nothing
   * is given up because of what was true the last time.
   */
  showKept(pair: Pair | null) {
    if (this.pair !== undefined) return;
    this.pair = pair;
    this.isKept = true;
    this.adopt();
  }

  /** After a tap, so the phone may ask. */
  sharePhone = (): Promise<ErrorCode | null> =>
    this.decide(async (choice) => {
      const found = await findSquare(true);
      if (choice !== this.choice) return null;
      if (!found.ok) return found.error;
      // The phone's own question covers the app for a moment.
      if (!(await isForegroundSoon())) return 'location_unavailable';
      return this.send(found.data, { from: 'phone' }, () => choice === this.choice);
    });

  pickCity = ({ label, square }: City): Promise<ErrorCode | null> =>
    this.decide((choice) =>
      this.send(square, { from: 'city', name: label }, () => choice === this.choice)
    );

  /** Nobody else is told, not even the database. */
  stop = () => {
    this.choose();
    this.saved = null;
    this.setSource(NOWHERE);
  };

  removePlace = async (): Promise<ErrorCode | null> => {
    // Whatever becomes of it, nothing more is sent.
    this.stop();
    return (await this.pairing?.removePlace()) ?? null;
  };

  /** While the app is open. Never asks, and says nothing when it does not work. */
  refresh = async (): Promise<void> => {
    const { choice } = this;
    const isWanted = () =>
      choice === this.choice &&
      !this.isKept &&
      this.deciding === 0 &&
      this.snapshot.source?.from === 'phone' &&
      // Found too late: it waits for the next time.
      isForeground();
    if (!isWanted()) return;
    const found = await findSquare(false);
    if (choice !== this.choice || this.deciding > 0) return;
    if (!found.ok) {
      // Turned off in the phone. Turning it on again is not the same as asking for this.
      if (found.error === 'location_not_allowed') this.stop();
      return;
    }
    if (!isWanted() || (this.lastSent && isSameSquare(this.lastSent, found.data))) return;
    await this.send(found.data, { from: 'phone' }, isWanted);
  };

  markOpened = (whisper: Whisper) => {
    const { opened } = this.snapshot;
    if (!opened[whisper]) this.setSeen({ opened: { ...opened, [whisper]: true } });
  };

  /** And those before it. */
  skipQuestion = (day: string) => {
    const { skippedQuestion } = this.snapshot;
    if (!skippedQuestion || day > skippedQuestion) this.setSeen({ skippedQuestion: day });
  };

  markCelebrated = (day: string) => this.setSeen({ celebratedOn: day });

  private choose(): number {
    this.choice += 1;
    return this.choice;
  }

  /**
   * Until it is known what the database has, this phone says and sends nothing. The same goes for
   * what is saved, in case the app is closed meanwhile.
   */
  private async decide(
    work: (choice: number) => Promise<ErrorCode | null>
  ): Promise<ErrorCode | null> {
    // Nothing leaves the phone, so what it did before goes on.
    if (this.isKept) return 'network';
    const choice = this.choose();
    const { source } = this.snapshot;
    if (source) this.save(NOWHERE);
    this.deciding += 1;
    const failure = await work(choice);
    this.deciding -= 1;
    if (!failure || choice !== this.choice || !source) return failure;
    if (MAY_HAVE_WORKED.includes(failure)) {
      this.lastSent = null;
      this.setSource(NOWHERE);
    } else this.save(source);
    return failure;
  }

  /** `isWanted` is asked again right before it leaves the phone. */
  private async send(
    square: Square,
    source: PlaceSource,
    isWanted: () => boolean
  ): Promise<ErrorCode | null> {
    const { pair, pairing } = this;
    // Nobody knows yet whether there still is a pair to tell.
    if (pair === undefined) return 'network';
    if (!pair || !pairing) return null;
    const { choice } = this;
    let hasLeft = false;
    const failure = await pairing.savePlace(square, pair.pairedAt, () => {
      hasLeft = isWanted();
      return hasLeft;
    });
    if (failure || !hasLeft || choice !== this.choice) return failure;
    this.lastSent = square;
    this.setSource(source);
    return null;
  }

  private async read() {
    const { userId, choice } = this;
    if (!userId) return;
    const [saved, seen] = await Promise.all([readSource(), readSeen(userId)]);
    const { opened, celebratedOn, skippedQuestion } = this.snapshot;
    this.set({
      isReady: true,
      // Something may have been opened before this was read.
      opened: {
        distance: opened.distance || seen.opened.distance,
        countdown: opened.countdown || seen.opened.countdown,
        widget: opened.widget || seen.opened.widget,
      },
      celebratedOn: celebratedOn ?? seen.celebratedOn,
      skippedQuestion: skippedQuestion ?? seen.skippedQuestion,
    });
    // A choice made meanwhile is newer.
    if (choice === this.choice) this.saved = saved;
    this.adopt();
  }

  /** Takes up what was saved, once it is known whether it is about this pair. */
  private adopt() {
    const { saved, pair, userId } = this;
    if (!saved || pair === undefined) return;
    const isSame = saved.userId === userId && saved.pairedAt === pair?.pairedAt;
    const isTheirs = isSame && pair?.hasPlace === true;
    // Whether to forget it, only a new status can say.
    if (!isTheirs && this.isKept) return;
    this.saved = null;
    if (isTheirs) this.set({ source: saved.source });
    else writeSource(null);
  }

  private setSource(source: PlaceSource | null) {
    if (!source) {
      this.choose();
      this.lastSent = null;
      if (!this.snapshot.source) return;
    }
    this.set({ source });
    this.save(source);
  }

  private save(source: PlaceSource | null) {
    const { pair, userId } = this;
    writeSource(source && pair && userId ? { userId, pairedAt: pair.pairedAt, source } : null);
  }

  private setSeen(part: Partial<Seen>) {
    this.set(part);
    const { opened, celebratedOn, skippedQuestion } = this.snapshot;
    if (this.userId) writeSeen(this.userId, { opened, celebratedOn, skippedQuestion });
  }

  private set(part: Partial<HomeSnapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((listener) => listener());
  }
}
