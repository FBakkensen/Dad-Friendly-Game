import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppServices, parseBootOptions } from "./boot";
import type { AuthController } from "./auth";
import type { CloudSave } from "./cloud-save";
import { activeFactors, holdFactors } from "./economy/factors";
import {
  PLAY_FACTORS,
  partThreeOn,
  partTwoOn,
  slice2Part1On,
  slice2Part2On,
  slice2Part3On,
} from "./part-switch";
import { minedMountain } from "./test-fixtures";

const firebaseStubs = vi.hoisted(() => ({
  auth: vi.fn(),
  cloudSave: vi.fn(),
}));

vi.mock("./firebase-auth", () => ({ createFirebaseAuth: firebaseStubs.auth }));
vi.mock("./firebase-save", () => ({
  createFirebaseCloudSave: firebaseStubs.cloudSave,
}));

const READY_ENV = {
  VITE_FIREBASE_API_KEY: "key",
  VITE_FIREBASE_AUTH_DOMAIN: "auth.example",
  VITE_FIREBASE_PROJECT_ID: "proj",
  VITE_FIREBASE_APP_ID: "app",
};

beforeEach(() => {
  firebaseStubs.auth.mockReset();
  firebaseStubs.cloudSave.mockReset();
});

afterEach(() => {
  holdFactors({});
});

describe("parseBootOptions", () => {
  it("defaults to no memory save", () => {
    expect(parseBootOptions("")).toEqual({
      memorySave: false,
      previewTrouble: false,
      previewConflict: false,
      previewSave: undefined,
      previewCopies: false,
      previewUpdate: false,
      slice2Part3: false,
    });
  });

  it("reads slice2Part3=1 for dev preview only", () => {
    expect(parseBootOptions("?slice2Part3=1").slice2Part3).toBe(true);
    expect(parseBootOptions("?slice2Part3=true").slice2Part3).toBe(false);
  });

  it("reads update=shown, so play can see the update card", () => {
    expect(parseBootOptions("?update=shown").previewUpdate).toBe(true);
    expect(parseBootOptions("?update=1").previewUpdate).toBe(false);
  });

  it("reads memorySave=1", () => {
    expect(parseBootOptions("?memorySave=1").memorySave).toBe(true);
  });

  it("reads trouble=cave-in for the layout check", () => {
    expect(parseBootOptions("?trouble=cave-in").previewTrouble).toBe(true);
    expect(parseBootOptions("?trouble=flood").previewTrouble).toBe(false);
    expect(parseBootOptions("?saves=two").previewConflict).toBe(true);
    expect(parseBootOptions("?saves=one").previewConflict).toBe(false);
    expect(parseBootOptions("?save=loading").previewSave).toBe("loading");
    expect(parseBootOptions("?save=error").previewSave).toBe("error");
    expect(parseBootOptions("?save=nope").previewSave).toBeUndefined();
    expect(parseBootOptions("?copies=shelf").previewCopies).toBe(true);
    expect(parseBootOptions("?copies=one").previewCopies).toBe(false);
  });

  it("rejects memorySave values other than 1", () => {
    expect(parseBootOptions("?memorySave=true").memorySave).toBe(false);
  });
});

describe("createAppServices", () => {
  it("uses unconfigured auth and noop cloud save when env is absent", async () => {
    const { auth, progress } = await createAppServices({ env: {}, search: "" });
    expect(auth.getState().kind).toBe("signed-out");
    expect(firebaseStubs.auth).not.toHaveBeenCalled();
    progress.dispose();
  });

  it("memorySave=1 signs in a test user with an in-memory cloud doc", async () => {
    const { auth, progress } = await createAppServices({
      env: {},
      search: "?memorySave=1",
    });
    expect(auth.getState()).toMatchObject({
      kind: "signed-in",
      user: { uid: "dev-dad" },
    });
    expect(firebaseStubs.auth).not.toHaveBeenCalled();

    await vi.waitFor(() => {
      const snapshot = progress.getSnapshot();
      expect(snapshot.ready).toBe(true);
    });

    progress.applyMutation(() => minedMountain(1));
    await vi.waitFor(() => {
      expect(progress.getSnapshot().saveKind).toBe("account");
    });
    progress.dispose();
  });

  it("plays the fresh mine on every boot, in dev and in the build (#664)", async () => {
    for (const devMode of [true, false]) {
      holdFactors({});
      const { progress } = await createAppServices({
        env: {},
        search: "",
        devMode,
      });
      expect(progress.getSnapshot().mountain.jobs.drilling).toBe(1);
      progress.dispose();
    }
  });

  it("plays part 2 on every boot, in dev and in the build (#672)", async () => {
    for (const devMode of [true, false]) {
      holdFactors({});
      const { progress } = await createAppServices({
        env: {},
        search: "",
        devMode,
      });
      expect(partTwoOn()).toBe(true);
      // The same map the strategy lab plays under (#737).
      expect(activeFactors()).toBe(PLAY_FACTORS);
      progress.dispose();
    }
  });

  it("plays part 3 and Slice 2 Parts 1 & 2 on every boot, in dev and in the build (#682, #769, #780)", async () => {
    for (const devMode of [true, false]) {
      holdFactors({});
      const { progress } = await createAppServices({
        env: {},
        search: "",
        devMode,
      });
      expect(partThreeOn()).toBe(true);
      expect(slice2Part1On()).toBe(true);
      expect(slice2Part2On()).toBe(true);
      expect(slice2Part3On()).toBe(false);
      progress.dispose();
    }
  });

  it("previews Slice 2 Part 3 with ?slice2Part3=1 in dev only (#785)", async () => {
    holdFactors({});
    const dev = await createAppServices({
      env: {},
      search: "?slice2Part3=1",
      devMode: true,
    });
    expect(slice2Part3On()).toBe(true);
    dev.progress.dispose();

    holdFactors({});
    const prod = await createAppServices({
      env: {},
      search: "?slice2Part3=1",
      devMode: false,
    });
    expect(slice2Part3On()).toBe(false);
    expect(activeFactors()).toBe(PLAY_FACTORS);
    prod.progress.dispose();
  });

  it("trouble=cave-in previews a cave-in while developing", async () => {
    const { progress } = await createAppServices({
      env: {},
      search: "?trouble=cave-in",
    });
    expect(progress.getSnapshot().trouble).toMatchObject({
      kind: "cave-in",
      tier: "cart",
    });
    progress.dispose();
  });

  it("ignores the trouble preview outside dev", async () => {
    const { progress } = await createAppServices({
      env: {},
      search: "?trouble=cave-in",
      devMode: false,
    });
    expect(progress.getSnapshot().trouble).toBeUndefined();
    progress.dispose();
  });

  it("save=error previews an unreachable save while developing", async () => {
    const { progress } = await createAppServices({
      env: {},
      search: "?save=error",
    });
    expect(progress.getSnapshot().saveKind).toBe("error");
    progress.dispose();
  });

  it("save=loading keeps the loading line while developing", async () => {
    const { progress } = await createAppServices({
      env: {},
      search: "?save=loading",
    });
    expect(progress.getSnapshot().saveKind).toBe("loading");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(progress.getSnapshot().saveKind).toBe("loading");
    progress.dispose();
  });

  it("copies=shelf seeds an earlier run and a playable copy", async () => {
    const { progress } = await createAppServices({
      env: {},
      search: "?copies=shelf",
    });
    const copies = await progress.savedCopies();
    expect(copies.map((copy) => copy.deviceLabel).sort()).toEqual([
      "Kitchen tablet",
      "Old phone",
    ]);
    progress.dispose();
  });

  it("ignores the save-line and copies previews outside dev", async () => {
    const { progress } = await createAppServices({
      env: {},
      search: "?save=error&copies=shelf",
      devMode: false,
    });
    expect(progress.getSnapshot().saveKind).toBe("unsigned");
    expect(await progress.savedCopies()).toEqual([]);
    progress.dispose();
  });

  it("lazy-imports Firebase when the config is ready", async () => {
    const auth: AuthController = {
      getState: () => ({ kind: "signed-out" }),
      subscribe: () => () => undefined,
      signIn: () => Promise.resolve(),
      signOut: () => Promise.resolve(),
    };
    const cloudSave: CloudSave = {
      load: () => Promise.resolve({ kind: "missing" }),
      write: () => Promise.resolve({ kind: "ok" }),
      writeFieldLog: () => Promise.resolve({ kind: "ok" }),
      watch: () => () => undefined,
    };
    firebaseStubs.auth.mockReturnValue(auth);
    firebaseStubs.cloudSave.mockReturnValue(cloudSave);
    const { progress } = await createAppServices({
      env: READY_ENV,
      search: "",
    });
    expect(progress.getSnapshot().saveKind).not.toBe("error");
    progress.dispose();
  });

  it("falls back to noop services when the Firebase import fails", async () => {
    firebaseStubs.auth.mockRejectedValue(new Error("offline"));
    firebaseStubs.cloudSave.mockRejectedValue(new Error("offline"));
    const { auth, progress } = await createAppServices({
      env: READY_ENV,
      search: "",
    });
    expect(auth.getState().kind).toBe("signed-out");
    expect(progress.getSnapshot().saveKind).toBe("unsigned");
    progress.dispose();
  });

  it("ignores dev flags when devMode is off", async () => {
    const { auth, progress } = await createAppServices({
      env: {},
      search: "?memorySave=1",
      devMode: false,
    });
    expect(auth.getState().kind).toBe("signed-out");
    expect(progress.getSnapshot().saveKind).toBe("unsigned");
    progress.dispose();
  });
});
