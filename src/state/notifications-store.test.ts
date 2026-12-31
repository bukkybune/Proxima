import AsyncStorage from "@react-native-async-storage/async-storage";

import { NotificationsStore } from "@/state/notifications-store";
import type { PairingStore } from "@/state/pairing-status";

/** Whether anything sent to this phone's one token arrives. */
let mockIsLive: boolean;
let mockIsOnline: boolean;
jest.mock("@/lib/notifications", () => ({
  areNotificationsAvailable: () => true,
  getPermission: async () => ({ isGranted: true, isBlocked: false }),
  getToken: async () => {
    if (mockIsOnline) mockIsLive = true;
    return mockIsOnline ? "token" : null;
  },
  dropToken: async () => {
    if (mockIsOnline) mockIsLive = false;
    return mockIsOnline;
  },
}));

/** Whose the token is, by the database. */
let owner: string | null;
/** What happens to a call: it works, only its reply is lost, or it never arrives. */
let calls: "work" | "lose the reply" | "never arrive" | "end the connection";

/** Whose notifications this phone would get. */
const heard = () => (mockIsLive ? owner : null);

const person = (userId: string) => {
  const call = async (work: () => void) => {
    if (calls === "end the connection") mockIsOnline = false;
    if (calls === "work" || calls === "lose the reply") work();
    return calls === "work" ? null : "network";
  };
  const pairing = {
    isRunning: () => true,
    savePhone: () => call(() => (owner = userId)),
    removePhone: () => call(() => (owner = owner === userId ? null : owner)),
  } as unknown as PairingStore;
  return { userId, pairing };
};

async function launch(userId: string | null) {
  const store = new NotificationsStore();
  store.setPerson(userId ? person(userId) : null);
  await store.check();
  return store;
}
const switchTo = async (store: NotificationsStore, userId: string | null) => {
  store.setPerson(userId ? person(userId) : null);
  await store.check();
};
/** Ada had it on, and left without the server hearing of it. */
async function adaLeftOffline() {
  const store = await launch("ada");
  expect(await store.turnOn()).toBeNull();
  calls = "never arrive";
  await store.leave();
  await switchTo(store, null);
  expect([owner, heard()]).toEqual(["ada", null]);
  return store;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockIsLive = false;
  mockIsOnline = true;
  owner = null;
  calls = "work";
});

it("is silent when it says off, though the server has the phone and its reply was lost", async () => {
  const store = await launch("ada");
  calls = "lose the reply";
  expect(await store.turnOn()).toBe("network");
  await store.check();
  expect(owner).toBe("ada");
  expect(heard()).toBeNull();
  expect(store.getSnapshot()).toMatchObject({ isOn: false, isOwed: false });
});

it.each(["lose the reply", "never arrive"] as const)(
  "never gives Bisi what is Ada's, when the calls %s",
  async (way) => {
    const store = await adaLeftOffline();
    await switchTo(store, "bisi");
    calls = way;
    expect(await store.turnOn()).toBe("network");
    await store.check();
    expect(heard()).toBeNull();
    // Trying again works, and then it is hers alone.
    calls = "work";
    expect(await store.turnOn()).toBeNull();
    expect(heard()).toBe("bisi");
    expect(store.getSnapshot()).toMatchObject({ isOn: true, isOwed: false });
  },
);

it("goes on until it worked, also after the app was closed", async () => {
  const store = await adaLeftOffline();
  await switchTo(store, "bisi");
  calls = "end the connection";
  expect(await store.turnOn()).toBe("network");
  await store.check();
  expect(heard()).toBe("ada");
  const next = await launch("bisi");
  expect(next.getSnapshot()).toMatchObject({ isOn: false, isOwed: true });
  mockIsOnline = true;
  await next.check();
  expect(heard()).toBeNull();
  expect(next.getSnapshot().isOwed).toBe(false);
});

it("still knows of Ada's after Bisi tried and left", async () => {
  const store = await adaLeftOffline();
  await switchTo(store, "bisi");
  calls = "end the connection";
  await store.turnOn();
  mockIsOnline = true;
  calls = "work";
  // Taking Bisi off is not enough: the phone is still Ada's.
  await store.leave();
  await switchTo(store, null);
  expect(owner).toBe("ada");
  expect(heard()).toBeNull();
});

it("is silent when Bisi had it on before Ada, and cannot save it again", async () => {
  const store = await launch("bisi");
  await store.turnOn();
  await store.leave();
  await switchTo(store, "ada");
  await store.turnOn();
  calls = "never arrive";
  await store.leave();
  await switchTo(store, "bisi");
  expect(owner).toBe("ada");
  expect(heard()).toBeNull();
  calls = "work";
  await launch("bisi");
  expect(heard()).toBe("bisi");
});

it("takes the phone off also when someone leaves right after opening the app", async () => {
  await (await launch("ada")).turnOn();
  const store = new NotificationsStore();
  store.setPerson(person("ada"));
  await store.leave();
  expect(owner).toBeNull();
});

it("never gives Bisi Ada's choice while Ada is still signing out", async () => {
  const store = await launch("ada");
  await store.turnOn();
  const ada = person("ada");
  let finish = () => {};
  // The same person, on a slow connection.
  const slow = new NotificationsStore();
  slow.setPerson({
    userId: "ada",
    pairing: {
      ...ada.pairing,
      removePhone: () =>
        new Promise((done) => (finish = () => done("network"))),
    } as unknown as PairingStore,
  });
  await slow.check();
  void slow.leave();
  // One tap or look at the phone by Ada that is still waiting for its turn.
  void slow.check();
  void slow.turnOn();
  slow.setPerson(null);
  slow.setPerson(person("bisi"));
  expect(slow.getSnapshot().isOn).toBe(false);
  await new Promise((done) => setTimeout(done, 5));
  finish();
  await slow.check();
  expect(slow.getSnapshot()).toMatchObject({
    isReady: true,
    isOn: false,
    hasAnswered: false,
  });
  expect(owner).toBe("ada");
  expect(heard()).toBeNull();
});
