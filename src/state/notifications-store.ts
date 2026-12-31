import {
  NEVER_SAVED,
  readChoice,
  readPhone,
  writeChoice,
  writePhone,
  type Choice,
  type Phone,
} from "@/lib/notification-storage";
import {
  areNotificationsAvailable,
  dropToken,
  getPermission,
  getToken,
  type DeviceToken,
} from "@/lib/notifications";
import type { PairingStore } from "@/state/pairing-status";
import type { ErrorCode } from "@/types/pairing";

type NotificationsSnapshot = {
  /** False until what is saved on this phone has been read, and for good where there are none. */
  isReady: boolean;
  /** For the person signed in, and only while the phone allows it. */
  isOn: boolean;
  hasAnswered: boolean;
  /** They wanted it on, but only the phone's own settings can allow it now. */
  isBlocked: boolean;
  /** Something could come that nobody here turned on. Worth trying again until that is over. */
  isOwed: boolean;
};

const NOTHING: NotificationsSnapshot = {
  isReady: false,
  isOn: false,
  hasAnswered: false,
  isBlocked: false,
  isOwed: false,
};

const NOTHING_CHOSEN: Choice = { isOn: false, hasAnswered: false };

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
  private choice: Choice = NOTHING_CHOSEN;
  private phone: Phone = NEVER_SAVED;
  private token: string | null = null;
  private lastDeviceToken: unknown = null;
  /** Saved for this person since the app was opened. */
  private isSaved = false;
  /** They tapped to turn it on, and went to the phone's settings to allow it. */
  private isWaiting = false;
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
    if (this.person !== undefined && this.person?.userId === person?.userId)
      return;
    this.person = person;
    // At once, because work for the last person may still be going on.
    this.choice = NOTHING_CHOSEN;
    this.isSaved = false;
    this.isWaiting = false;
    this.isLeaving = false;
    this.set(NOTHING);
    void this.inTurn(async () => {
      this.phone = await readPhone();
      const choice = person && (await readChoice(person.userId));
      if (person !== this.person) return;
      this.choice = choice ?? NOTHING_CHOSEN;
      this.set({
        isReady: person !== null,
        hasAnswered: this.choice.hasAnswered,
        isOwed: this.isOwed(),
      });
    });
    void this.check();
  }

  /** At launch, when the app comes back, and while something is owed. Never asks, never says anything. */
  check = (): Promise<void> => {
    const { person } = this;
    return this.inTurn(async () => {
      if (person === undefined || person !== this.person || this.isLeaving)
        return;
      if (person && this.choice.isOn) {
        const { isGranted } = await getPermission(false);
        if (person !== this.person) return;
        this.set({ isOn: isGranted });
        if (isGranted) {
          if (!this.isSaved) await this.save(person);
        } else if (!(await this.remove(person))) {
          // Taken away in the phone. Turning it on again takes a tap.
          this.choose(person, { ...this.choice, isOn: false });
        }
      } else if (person && this.isWaiting) {
        const { isGranted, isBlocked } = await getPermission(false);
        if (person !== this.person) return;
        this.set({ isBlocked });
        if (isGranted) await this.turnOnNow(person);
      }
      await this.settle();
    }).catch(() => {});
  };

  /** After a tap, so the phone may ask. */
  turnOn = async (): Promise<ErrorCode | null> => {
    const error = await this.askAndTurnOn();
    // It may work all the same, for this person or the one before, while the switch says off.
    if (error) void this.check();
    return error;
  };

  private askAndTurnOn = (): Promise<ErrorCode | null> => {
    const { person } = this;
    return this.inTurn(async () => {
      if (!person || person !== this.person) return null;
      const { isGranted, isBlocked } = await getPermission(true);
      if (person !== this.person) return null;
      this.isWaiting = isBlocked;
      this.set({ isBlocked });
      if (isGranted) return this.turnOnNow(person);
      this.choose(person, { ...this.choice, hasAnswered: true });
      // A first no was just told to the phone, so there is nothing to explain.
      return isBlocked ? "notifications_not_allowed" : null;
    });
  };

  turnOff = (): Promise<ErrorCode | null> => {
    const { person } = this;
    return this.inTurn(async () => {
      if (!person || person !== this.person) return null;
      const error = await this.remove(person);
      if (!error) this.choose(person, { isOn: false, hasAnswered: true });
      return error;
    });
  };

  /** "Not now". */
  decline = () => {
    if (this.person)
      this.choose(this.person, { ...this.choice, hasAnswered: true });
  };

  /** The phone got a new name, so the old token may stop working. */
  renew = (deviceToken: DeviceToken): Promise<void> =>
    this.inTurn(async () => {
      const { person } = this;
      // Asking for a token can make the phone tell about the same name again.
      if (deviceToken.data === this.lastDeviceToken) return;
      this.lastDeviceToken = deviceToken.data;
      if (!person || !this.snapshot.isOn || this.isLeaving) return;
      await this.save(person, deviceToken);
      await this.settle();
    }).catch(() => {});

  /** Before someone signs out, while the server still listens to them. The choice stays theirs. */
  leave = (): Promise<unknown> => {
    const { person } = this;
    if (!person) return Promise.resolve();
    this.isLeaving = true;
    return this.inTurn(() => this.remove(person));
  };

  private async turnOnNow(person: Person): Promise<ErrorCode | null> {
    const error = await this.save(person);
    if (!error && person === this.person) {
      this.choose(person, { isOn: true, hasAnswered: true });
      this.isWaiting = false;
      this.set({ isOn: true, isBlocked: false });
    }
    return error;
  }

  /** The token then belongs to this person only, whoever had it before. */
  private async save(
    person: Person,
    deviceToken?: DeviceToken,
  ): Promise<ErrorCode | null> {
    // Both are noted before they happen, because the app can be closed or a reply can be lost.
    this.note({ isLive: true });
    const token = await getToken(deviceToken);
    if (person !== this.person) return null;
    if (!token) return "phone_not_saved";
    this.token = token;
    this.note({ accounts: [...this.accountsWithout(person), person.userId] });
    const error = await person.pairing.savePhone(token);
    if (!error && this.isHere(person)) {
      this.isSaved = true;
      this.note({ accounts: [person.userId] });
    }
    return error;
  }

  private async remove(person: Person): Promise<ErrorCode | null> {
    if (!this.phone.isLive || !this.phone.accounts.includes(person.userId))
      return null;
    this.token ??= await getToken();
    if (!this.token) return "network";
    const error = await person.pairing.removePhone(this.token);
    if (!error && this.isHere(person)) {
      this.isSaved = false;
      this.note({ accounts: this.accountsWithout(person) });
    }
    return error;
  }

  /** Otherwise nothing may have been sent, although there was no error. */
  private isHere = (person: Person) =>
    person === this.person && person.pairing.isRunning();

  /** For anyone who may still have this phone, but did not turn it on or is not here any more. */
  private async settle() {
    if (!this.isOwed() || !(await dropToken())) return;
    this.token = null;
    this.isSaved = false;
    this.note({ isLive: false });
  }

  private isOwed(): boolean {
    const mayGet = this.choice.isOn ? this.person?.userId : null;
    return (
      this.phone.isLive && this.phone.accounts.some((one) => one !== mayGet)
    );
  }

  private accountsWithout = ({ userId }: Person) =>
    this.phone.accounts.filter((one) => one !== userId);

  private note(part: Partial<Phone>) {
    this.phone = { ...this.phone, ...part };
    writePhone(this.phone);
    this.set({ isOwed: this.isOwed() });
  }

  private choose(person: Person, choice: Choice) {
    writeChoice(person.userId, choice);
    if (person !== this.person) return;
    this.choice = choice;
    this.set({
      hasAnswered: choice.hasAnswered,
      isOn: this.snapshot.isOn && choice.isOn,
      isOwed: this.isOwed(),
    });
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
