import {
  readAccounts,
  readChoice,
  writeAccounts,
  writeChoice,
  type Choice,
} from '@/lib/notification-storage';
import {
  areNotificationsAvailable,
  dropToken,
  getPermission,
  getToken,
  type DeviceToken,
} from '@/lib/notifications';
import type { PairingStore } from '@/state/pairing-status';
import type { ErrorCode } from '@/types/pairing';

type NotificationsSnapshot = {
  /** False until what is saved on this phone has been read, and for good where there are none. */
  isReady: boolean;
  /** For the person signed in, and only while the phone allows it. */
  isOn: boolean;
  hasAnswered: boolean;
  /** They wanted it on, but only the phone's own settings can allow it now. */
  isBlocked: boolean;
  /** An account that has left could still send here. Worth trying again until that is over. */
  isOwed: boolean;
};

const NOTHING: NotificationsSnapshot = {
  isReady: false,
  isOn: false,
  hasAnswered: false,
  isBlocked: false,
  isOwed: false,
};

type Person = { userId: string; pairing: PairingStore };

/**
 * Whether this phone gets notifications, and for whom. One for the whole app, because the phone stays
 * the same when the person changes. Everything runs one after the other.
 */
export class NotificationsStore {
  private snapshot = NOTHING;
  private listeners = new Set<() => void>();
  /** Undefined until it is known whether someone is signed in. */
  private person: Person | null | undefined;
  private choice: Choice = { isOn: false, hasAnswered: false };
  /** Every account that the database may still have this phone for. */
  private accounts: string[] = [];
  private token: string | null = null;
  private lastDeviceToken: unknown = null;
  /** Saved for this person since the app was opened. */
  private isSaved = false;
  /** On their way out, so nothing may save the phone for them again. */
  private isLeaving = false;
  private work: Promise<unknown> = Promise.resolve();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  /** Call with null once nobody is signed in, and with a person once their first status is here. */
  setPerson(person: Person | null) {
    if (!areNotificationsAvailable()) return;
    if (this.person !== undefined && this.person?.userId === person?.userId) return;
    this.person = person;
    this.isSaved = false;
    this.isLeaving = false;
    this.set(NOTHING);
    void this.inTurn(async () => {
      this.accounts = await readAccounts();
      const choice = person && (await readChoice(person.userId));
      if (person !== this.person) return;
      this.choice = choice ?? { isOn: false, hasAnswered: false };
      this.set({ isReady: person !== null, hasAnswered: this.choice.hasAnswered });
    });
    void this.check();
  }

  /** At launch, when the app comes back, and while something is owed. Never asks, never says anything. */
  check = (): Promise<void> =>
    this.inTurn(async () => {
      const { person } = this;
      if (person === undefined || this.isLeaving) return;
      if (person && this.choice.isOn) {
        const { isGranted } = await getPermission(false);
        if (person !== this.person) return;
        this.set({ isOn: isGranted });
        if (isGranted) {
          if (!this.isSaved) await this.save(person);
          return;
        }
        // Taken away in the phone. Turning it on again takes a tap.
        if (!(await this.remove(person))) this.choose(person, { ...this.choice, isOn: false });
      } else if (person && this.snapshot.isBlocked) {
        // They went to the phone's settings to allow what they had tapped here.
        const { isGranted } = await getPermission(false);
        if (isGranted && person === this.person) await this.turnOnNow(person);
      }
      await this.settle();
    }).catch(() => {});

  /** After a tap, so the phone may ask. */
  turnOn = (): Promise<ErrorCode | null> =>
    this.inTurn(async () => {
      const { person } = this;
      if (!person) return null;
      this.choose(person, { ...this.choice, hasAnswered: true });
      const { isGranted, isBlocked } = await getPermission(true);
      if (person !== this.person) return null;
      this.set({ isBlocked });
      if (isBlocked) return 'notifications_not_allowed';
      // They just told the phone no, so there is nothing to explain.
      return isGranted ? this.turnOnNow(person) : null;
    });

  turnOff = (): Promise<ErrorCode | null> =>
    this.inTurn(async () => {
      const { person } = this;
      if (!person) return null;
      const error = await this.remove(person);
      if (!error) this.choose(person, { isOn: false, hasAnswered: true });
      return error;
    });

  /** "Not now". */
  decline = () => {
    if (this.person) this.choose(this.person, { ...this.choice, hasAnswered: true });
  };

  /** The phone got a new name, so the old token may stop working. */
  renew = (deviceToken: DeviceToken): Promise<void> =>
    this.inTurn(async () => {
      const { person } = this;
      // Asking for a token can make the phone tell about the same name again.
      if (deviceToken.data === this.lastDeviceToken) return;
      this.lastDeviceToken = deviceToken.data;
      if (person && this.snapshot.isOn && !this.isLeaving) await this.save(person, deviceToken);
    }).catch(() => {});

  /** Before someone signs out, while the server still listens to them. The choice stays theirs. */
  leave = (): Promise<unknown> => {
    const { person } = this;
    if (!person || !this.accounts.includes(person.userId)) return Promise.resolve();
    this.isLeaving = true;
    return this.inTurn(() => this.remove(person));
  };

  private async turnOnNow(person: Person): Promise<ErrorCode | null> {
    const error = await this.save(person);
    if (!error && person === this.person) {
      this.choose(person, { isOn: true, hasAnswered: true });
      this.set({ isOn: true, isBlocked: false });
    }
    return error;
  }

  /** The token then belongs to this person only, whoever had it before. */
  private async save(person: Person, deviceToken?: DeviceToken): Promise<ErrorCode | null> {
    const token = await getToken(deviceToken);
    if (person !== this.person) return null;
    if (!token) return 'phone_not_saved';
    this.token = token;
    // Before it is sent, because its reply may be lost.
    this.setAccounts([...this.accounts.filter((one) => one !== person.userId), person.userId]);
    const error = await person.pairing.savePhone(token);
    if (!error && this.isHere(person)) {
      this.isSaved = true;
      this.setAccounts([person.userId]);
    }
    return error;
  }

  private async remove(person: Person): Promise<ErrorCode | null> {
    if (!this.accounts.includes(person.userId)) return null;
    this.token ??= await getToken();
    if (!this.token) return 'network';
    const error = await person.pairing.removePhone(this.token);
    if (!error && this.isHere(person)) {
      this.isSaved = false;
      this.setAccounts(this.accounts.filter((one) => one !== person.userId));
    }
    return error;
  }

  /** Otherwise nothing may have been sent, although there was no error. */
  private isHere = (person: Person) => person === this.person && person.pairing.isRunning();

  /** For accounts that left without the server hearing of it. */
  private async settle() {
    const isOwed = this.accounts.some((one) => one !== this.person?.userId);
    if (isOwed && (await dropToken())) {
      this.token = null;
      this.isSaved = false;
      this.setAccounts([]);
    } else this.set({ isOwed });
  }

  private setAccounts(accounts: string[]) {
    this.accounts = accounts;
    writeAccounts(accounts);
    this.set({ isOwed: accounts.some((one) => one !== this.person?.userId) });
  }

  private choose(person: Person, choice: Choice) {
    writeChoice(person.userId, choice);
    if (person !== this.person) return;
    this.choice = choice;
    this.set({ hasAnswered: choice.hasAnswered, isOn: this.snapshot.isOn && choice.isOn });
  }

  private inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
    const done = this.work.then(work);
    this.work = done.catch(() => {});
    return done;
  }

  private set(part: Partial<NotificationsSnapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((listener) => listener());
  }
}
