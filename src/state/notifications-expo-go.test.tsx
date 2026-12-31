import Constants from "expo-constants";
import { renderRouter, screen } from "expo-router/testing-library";

import {
  fakeSession,
  ok,
  paired,
  resetFakes,
  supabase,
} from "@/test/fake-supabase";
import { advance, press, settle } from "@/test/helpers";

jest.mock("@/lib/supabase", () => jest.requireActual("@/test/fake-supabase"));

let mockIsExpoGo = false;
jest.mock("expo", () => ({
  ...jest.requireActual("expo"),
  isRunningInExpoGo: () => mockIsExpoGo,
}));
// Merely loading it warns or throws in Expo Go.
const mockLoaded = jest.fn();
const mockRefuse = () => {
  mockLoaded();
  throw new Error("Not in Expo Go");
};
jest.mock("expo-notifications", () => mockRefuse());
// `import()` goes past the one above.
// @ts-expect-error Its types do not know this one yet.
jest.unstable_mockModule("expo-notifications", () => mockRefuse());

afterEach(() => jest.restoreAllMocks());

it.each([
  ["in Expo Go", true, "project-1"],
  ["without a project ID", false, undefined],
])(
  "never touches notifications %s, and nudges all the same",
  async (_name, isExpoGo, projectId) => {
    mockIsExpoGo = isExpoGo;
    Constants.expoConfig!.extra = { eas: { projectId } };
    const said = [jest.spyOn(console, "warn"), jest.spyOn(console, "error")];
    jest.useFakeTimers({ now: new Date(2026, 11, 30, 18, 0) });
    resetFakes({ session: fakeSession() });
    const status = paired();
    status.pair!.nudges.sent.thinking = "2026-12-30T23:00:00+00:00";
    supabase.rpc.mockImplementation(async () => ok(status));

    await renderRouter("./src/app", { initialUrl: "/picture/them" });
    await settle();
    expect(screen.getByText("💭 Sent")).toBeTruthy();
    await press("Did you do it?");
    expect(screen.queryByText(/^Get a notification/)).toBeNull();
    await screen.unmount();

    await renderRouter("./src/app", { initialUrl: "/settings" });
    await settle();
    expect(screen.getByLabelText("Unpair")).toBeTruthy();
    expect(screen.queryByLabelText("Notifications")).toBeNull();
    await press("Sign out");
    await advance(60_000);
    expect(screen).toHavePathname("/sign-in");

    expect(mockLoaded).not.toHaveBeenCalled();
    for (const spy of said) expect(spy).not.toHaveBeenCalled();
    expect(
      supabase.rpc.mock.calls.filter(([name]) => name.endsWith("_phone")),
    ).toEqual([]);
  },
);
