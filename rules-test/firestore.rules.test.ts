/**
 * Runs against the Firestore emulator (npm run test:rules): the save this
 * version writes must pass the deployed rules, and a lower version, an older
 * run, a skipped rev or an unknown envelope key must not (#558). The rules
 * check only the envelope; the client reads the game map.
 */
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import {
  getApps as adminApps,
  initializeApp as initAdmin,
} from "firebase-admin/app";
import { getFirestore as adminStore } from "firebase-admin/firestore";
import {
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  Timestamp,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc,
  type EmulatorMockTokenOptions,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENGINEER_NAMES, MAX_ENGINEERS, type Engineer } from "../src/engineers";
import {
  APP_VERSION,
  EVENT_RING_LIMIT,
  FIELD_STONES_CAP,
  snapshot,
} from "../src/field-log";
import {
  FIND_IDS,
  MAX_EXPEDITION_MS,
  MAX_EXPEDITIONS,
  type Expedition,
} from "../src/expeditions";
import { withFactors } from "../src/economy/factors";
import { createMountain, type Mountain } from "../src/mountain";
import { NO_LEVEL_MACHINES } from "../src/mine-levels";
import { PLAY_FACTORS } from "../src/part-switch";
import { readSave, serializeSave } from "../src/persist";
import { effectiveRates } from "../src/rates";
import { UPGRADES, type Upgrades } from "../src/upgrades";

const [host = "127.0.0.1", port = "8080"] = (
  process.env["FIRESTORE_EMULATOR_HOST"] ?? "127.0.0.1:8080"
).split(":");

let app: FirebaseApp;
let db: Firestore;
let momApp: FirebaseApp;
let momDb: Firestore;

// Typed apart from the call: the call's `mockUserToken` also accepts a string, and
// lint then reads `sub` as the deprecated String.prototype.sub.
const dadToken: EmulatorMockTokenOptions = { user_id: "dad", sub: "dad" };
const momToken: EmulatorMockTokenOptions = { user_id: "mom", sub: "mom" };

beforeAll(() => {
  app = initializeApp({ projectId: "demo-dad-friendly" }, "rules-test");
  db = getFirestore(app);
  connectFirestoreEmulator(db, host, Number(port), {
    mockUserToken: dadToken,
  });
  momApp = initializeApp({ projectId: "demo-dad-friendly" }, "rules-mom");
  momDb = getFirestore(momApp);
  connectFirestoreEmulator(momDb, host, Number(port), {
    mockUserToken: momToken,
  });
});

afterAll(async () => {
  await deleteApp(app);
  await deleteApp(momApp);
});

const DEVICE = "rules-device";

function admin() {
  const app = adminApps()[0] ?? initAdmin({ projectId: "demo-dad-friendly" });
  return adminStore(app);
}

/** A late crew with something in every map: engineers, a trip, upgrades. */
function lateCrew(): Mountain {
  const fresh = createMountain();
  return {
    ...fresh,
    rockDug: 80_000,
    stock: { ...fresh.stock, stones: 80_000_000 },
    owned: {
      helper: 40,
      cart: 12,
      drill: 8,
      borer: 4,
      machine: 2,
      kid: 6,
      hoist: 9,
      train: 3,
    },
    startedAt: 1_700,
    engineers: [
      { name: "Ada", rank: 1, trips: 3, post: "borer" },
      { name: "Nils", rank: 0, trips: 0, post: "drill" },
    ],
    expeditions: [
      {
        engineer: "Nils",
        tunnel: "side-seam",
        sentAt: 100,
        returnsAt: 200,
        find: { kind: "quiet" },
      },
    ],
    upgrades: Object.fromEntries(
      UPGRADES.map((upgrade) => [upgrade.id, upgrade.maxLevel]),
    ) as Upgrades,
    seen: ["engineers"],
    taught: ["engineers"],
  };
}

/** The game document as the client writes it. */
function game(rev: number, mountain: Mountain = createMountain()) {
  return {
    ...serializeSave({ mountain, lastSeen: 1, rev, deviceId: DEVICE }),
    savedAt: serverTimestamp(),
  };
}

const denied = /permission|false for/i;

describe("firestore.rules: games/{uid} (#558)", () => {
  const ref = () => doc(db, "games", "dad");

  it("accepts a full save, and the client reads it back", async () => {
    await admin().doc("games/dad").delete();
    const mountain = lateCrew();
    expect(readSave(JSON.parse(JSON.stringify(game(1, mountain)))).kind).toBe(
      "ok",
    );
    await setDoc(ref(), game(1, mountain));
    const read = readSave((await getDoc(ref())).data());
    expect(read.kind === "ok" && read.save.mountain).toEqual(mountain);
    await expect(getDoc(doc(momDb, "games", "dad"))).rejects.toThrow(denied);
    await expect(
      setDoc(doc(momDb, "games", "dad"), game(2, mountain)),
    ).rejects.toThrow(denied);
  });

  it("accepts a full Slice 2 Part 2 save with research, glass/parts, factory buffers/output, cycleMicros, crystal level, and researchLab operational (#780)", async () => {
    await admin().doc("games/dad").delete();
    const fresh = createMountain();
    const part2: Mountain = {
      ...fresh,
      rockDug: 60_000_000,
      stock: {
        stones: 3_000_000,
        brick: 600_000,
        cutStone: 400_000,
        glass: 120_000,
        parts: 80_000,
      },
      owned: { ...fresh.owned, helper: 42, cart: 4, drill: 3, hoist: 4 },
      jobs: {
        ...fresh.jobs,
        drilling: 4,
        haulage: 3,
        hoisting: 6,
        graniteDrilling: 3,
        graniteHaulage: 2,
        crystalDrilling: 3,
        crystalHaulage: 2,
        driving: 3,
        building: 2,
        kilns: 2,
        saws: 2,
        glassworks: 2,
        partsPress: 2,
        precisionAssembly: 3,
      },
      fleet: { horseWagon: 2, truck: 2, train: 0 },
      operational: ["lightTower", "warehouse", "foundry", "researchLab"],
      makers: {
        kiln: 2,
        saw: 2,
        glassworks: 1,
        partsPress: 1,
        precisionAssembly: 1,
      },
      mineLevels: {
        granite: {
          machines: { ...NO_LEVEL_MACHINES, cart: 1, drill: 1 },
          piles: { face: 160, shaft: 110, saw: 0 },
        },
        crystal: {
          machines: { ...NO_LEVEL_MACHINES, cart: 1, drill: 1 },
          piles: { face: 120, shaft: 90, saw: 0 },
        },
      },
      pithead: { topsoil: 240, granite: 180, crystal: 120 },
      makerBuffers: {
        kiln: { topsoilRock: 420 },
        saw: { graniteRock: 310 },
        glassworks: { crystalRock: 360, stones: 240 },
        partsPress: { brick: 420, cutStone: 210 },
        precisionAssembly: { brick: 260, cutStone: 180, glass: 120 },
      },
      cycleMicros: {
        kiln: 125_000,
        saw: 250_000,
        glassworks: 375_000,
        partsPress: 500_000,
        precisionAssembly: 625_000,
      },
      factoryOutput: { parts: 140 },
      research: {
        done: ["workBoots", "ironRails"],
        active: {
          id: "heavyCouplings",
          arrived: {
            stones: 0,
            brick: 0,
            cutStone: 0,
            glass: 3_500_000,
            parts: 180_000,
          },
        },
      },
      upgrades: { boots: 1, cartSyn: 1, drillSyn: 0, borerSyn: 0 },
      cages: { assigned: { topsoil: 1, granite: 1, crystal: 1 }, trips: {} },
    };
    const payload = game(1, part2);
    expect(readSave(JSON.parse(JSON.stringify(payload))).kind).toBe("ok");
    await setDoc(ref(), payload);
    const read = readSave((await getDoc(ref())).data());
    expect(read.kind === "ok" && read.save.mountain).toEqual(part2);
  });

  it("accepts a Slice 2 Part 3 save with railDepot operational, fleet.train, and assignedRuns (#781)", async () => {
    await admin().doc("games/dad").delete();
    const fresh = createMountain();
    const part3: Mountain = {
      ...fresh,
      operational: [
        "lightTower",
        "warehouse",
        "foundry",
        "researchLab",
        "railDepot",
      ],
      fleet: { horseWagon: 2, truck: 3, train: 2 },
      assignedRuns: {
        pitToStockyardStones: 1,
        stockToFactoryBrick: 1,
        "stockToResearch:cutStone": 2,
      },
    };
    const payload = game(1, part3);
    expect(readSave(JSON.parse(JSON.stringify(payload))).kind).toBe("ok");
    await setDoc(ref(), payload);
    const read = readSave((await getDoc(ref())).data());
    expect(read.kind === "ok" && read.save.mountain).toEqual(part3);
  });

  it("accepts an in-progress 3-good railDepot project with fleet.train and assignedRuns (#786)", async () => {
    await admin().doc("games/dad").delete();
    const fresh = createMountain();
    const inProgress: Mountain = {
      ...fresh,
      operational: ["lightTower", "warehouse", "foundry", "researchLab"],
      fleet: { horseWagon: 2, truck: 2, train: 1 },
      assignedRuns: {
        pitCrystalToGlassworks: 1,
        "stockToCity:parts": 1,
      },
      project: {
        kind: "delivering",
        site: {
          building: "railDepot",
          step: 1,
          arrived: {
            ...fresh.stock,
            cutStone: 9_000_000,
            glass: 4_000_000,
            parts: 8_000_000,
          },
          onSite: {
            ...fresh.stock,
            cutStone: 240,
            glass: 180,
            parts: 320,
          },
        },
      },
    };
    const payload = game(1, inProgress);
    expect(
      withFactors(PLAY_FACTORS, () =>
        readSave(JSON.parse(JSON.stringify(payload))),
      ).kind,
    ).toBe("ok");
    await setDoc(ref(), payload);
    const snap = (await getDoc(ref())).data();
    const read = withFactors(PLAY_FACTORS, () => readSave(snap));
    expect(read.kind === "ok" && read.save.mountain).toEqual(inProgress);
  });

  it("creates only at rev 1, then moves one rev at a time", async () => {
    await admin().doc("games/dad").delete();
    await expect(setDoc(ref(), game(2))).rejects.toThrow(denied);
    await setDoc(ref(), game(1));
    await expect(setDoc(ref(), game(1))).rejects.toThrow(denied);
    await expect(setDoc(ref(), game(3))).rejects.toThrow(denied);
    await setDoc(ref(), game(2));
    expect((await getDoc(ref())).data()?.["rev"]).toBe(2);
    await expect(deleteDoc(ref())).rejects.toThrow(denied);
  });

  it("refuses a lower version, and takes a later one", async () => {
    await admin().doc("games/dad").delete();
    await expect(setDoc(ref(), { ...game(1), version: 7 })).rejects.toThrow(
      denied,
    );
    await setDoc(ref(), { ...game(1), version: 12 });
    await expect(setDoc(ref(), game(2))).rejects.toThrow(denied);
    await setDoc(ref(), { ...game(2), version: 12 });
  });

  it("takes the reset at part 1 over a stored version 8 save, and refuses a version 8 write (#664)", async () => {
    await admin().doc("games/dad").delete();
    await expect(setDoc(ref(), { ...game(1), version: 8 })).rejects.toThrow(
      denied,
    );
    await admin()
      .doc("games/dad")
      .set({
        version: 8,
        rev: 6,
        lastSeen: 1,
        startedAt: 40,
        deviceId: DEVICE,
        game: { owned: { helper: 3 } },
        savedAt: 1,
      });
    await expect(
      setDoc(ref(), {
        ...game(7, { ...createMountain(), startedAt: 40 }),
        version: 8,
      }),
    ).rejects.toThrow(denied);
    await setDoc(ref(), game(7, { ...createMountain(), startedAt: 40 }));
    const stored = (await getDoc(ref())).data();
    expect(stored?.["version"]).toBe(11);
    expect(stored?.["rev"]).toBe(7);
  });

  it("takes the reset at #769 over a stored version 10 save, and refuses a version 10 write", async () => {
    await admin().doc("games/dad").delete();
    await expect(setDoc(ref(), { ...game(1), version: 10 })).rejects.toThrow(
      denied,
    );
    await admin()
      .doc("games/dad")
      .set({
        version: 10,
        rev: 6,
        lastSeen: 1,
        startedAt: 40,
        deviceId: DEVICE,
        game: { owned: { helper: 3 } },
        savedAt: 1,
      });
    await expect(
      setDoc(ref(), {
        ...game(7, { ...createMountain(), startedAt: 40 }),
        version: 10,
      }),
    ).rejects.toThrow(denied);
    await setDoc(ref(), game(7, { ...createMountain(), startedAt: 40 }));
    const stored = (await getDoc(ref())).data();
    expect(stored?.["version"]).toBe(11);
    expect(stored?.["rev"]).toBe(7);
  });

  it("refuses a write from an older run", async () => {
    await admin().doc("games/dad").delete();
    await setDoc(ref(), game(1, { ...createMountain(), startedAt: 100 }));
    await expect(
      setDoc(ref(), game(2, { ...createMountain(), startedAt: 50 })),
    ).rejects.toThrow(denied);
    await expect(setDoc(ref(), game(2))).rejects.toThrow(denied);
    await setDoc(ref(), game(2, { ...createMountain(), startedAt: 100 }));
  });

  it("refuses an unknown envelope key, a bad envelope, or a client clock", async () => {
    await admin().doc("games/dad").delete();
    for (const odd of [
      { village: 1 },
      { mountain: {} },
      { game: "nope" },
      { deviceId: "short" },
      { deviceLabel: "" },
      { lastSeen: -1 },
      { startedAt: 1.5 },
      { savedAt: Timestamp.fromMillis(1) },
    ]) {
      await expect(setDoc(ref(), { ...game(1), ...odd })).rejects.toThrow(
        denied,
      );
    }
    const noGame: Record<string, unknown> = { ...game(1) };
    delete noGame["game"];
    await expect(setDoc(ref(), noGame)).rejects.toThrow(denied);
  });
});

describe("firestore.rules: the saves from before version 8 (#558)", () => {
  it("are still readable, and take no create and no update", async () => {
    await admin().doc("saves/dad").set({ version: 7, rev: 4, mountain: {} });
    expect((await getDoc(doc(db, "saves", "dad"))).data()?.["rev"]).toBe(4);
    await expect(
      setDoc(doc(db, "saves", "dad"), {
        version: 7,
        rev: 5,
        mountain: {},
        savedAt: serverTimestamp(),
      }),
    ).rejects.toThrow(denied);
    await admin().doc("saves/dad").delete();
    await expect(
      setDoc(doc(db, "saves", "dad"), { version: 7, rev: 1, mountain: {} }),
    ).rejects.toThrow(denied);
    await expect(
      setDoc(doc(db, "saveArchive", "dad", "copies", "old"), { version: 7 }),
    ).rejects.toThrow(denied);
  });
});

describe("firestore.rules: gameArchive (#480, #558)", () => {
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const copy = (id: string) => doc(db, "gameArchive", "dad", "copies", id);
  const archive = (patch: Record<string, unknown> = {}) => ({
    ...serializeSave({
      mountain: lateCrew(),
      lastSeen: 4,
      rev: 2,
      deviceId: DEVICE,
    }),
    deviceLabel: "Chrome on Android",
    archivedAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + WEEK),
    reason: "conflict",
    ...patch,
  });

  it("lets the owner create and read, and refuses everyone else", async () => {
    await setDoc(copy("one"), archive());
    expect((await getDoc(copy("one"))).data()?.["reason"]).toBe("conflict");
    await expect(
      getDoc(doc(momDb, "gameArchive", "dad", "copies", "one")),
    ).rejects.toThrow(denied);
    await expect(
      setDoc(doc(momDb, "gameArchive", "dad", "copies", "two"), archive()),
    ).rejects.toThrow(denied);
    await expect(setDoc(copy("one"), archive())).rejects.toThrow(denied);
    await expect(deleteDoc(copy("one"))).rejects.toThrow(denied);
  });

  it("takes a copy left by a restore or a Start over, and no other reason", async () => {
    for (const reason of ["restore", "start-over"]) {
      await setDoc(copy(reason), archive({ reason }));
      expect((await getDoc(copy(reason))).data()?.["reason"]).toBe(reason);
    }
    await expect(
      setDoc(copy("odd"), archive({ reason: "nope" })),
    ).rejects.toThrow(denied);
    await expect(setDoc(copy("old"), archive({ version: 7 }))).rejects.toThrow(
      denied,
    );
  });

  it("refuses a create with archive reason pass, and still reads a stored one (#729)", async () => {
    await expect(
      setDoc(copy("pass"), archive({ reason: "pass" })),
    ).rejects.toThrow(denied);
    await admin()
      .doc("gameArchive/dad/copies/old-pass")
      .set({
        ...archive({ reason: "pass" }),
        archivedAt: new Date(),
        expiresAt: new Date(Date.now() + WEEK),
      });
    expect((await getDoc(copy("old-pass"))).data()?.["reason"]).toBe("pass");
  });

  it("keeps an older copy as it was stored, with reason reset", async () => {
    const raw = { version: 7, rev: 3, mountain: { pocket: 4 }, savedAt: 1 };
    const reset = {
      version: 7,
      rev: 3,
      raw,
      archivedAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + WEEK),
      reason: "reset",
    };
    await setDoc(copy("reset"), reset);
    expect((await getDoc(copy("reset"))).data()?.["raw"]).toEqual(raw);
    await expect(
      setDoc(copy("reset-odd"), { ...reset, mountain: {} }),
    ).rejects.toThrow(denied);
    await expect(
      setDoc(copy("reset-bad"), { ...reset, raw: "nope" }),
    ).rejects.toThrow(denied);
  });

  it("requires archivedAt to be the server time, and a week's expiry", async () => {
    await expect(
      setDoc(copy("time"), archive({ archivedAt: Date.now() })),
    ).rejects.toThrow(denied);
    await expect(
      setDoc(copy("time"), archive({ expiresAt: serverTimestamp() })),
    ).rejects.toThrow(denied);
    await expect(
      setDoc(
        copy("time"),
        archive({
          expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
        }),
      ),
    ).rejects.toThrow(denied);
    await setDoc(copy("time"), archive());
    expect((await getDoc(copy("time"))).exists()).toBe(true);
  });
});

/** A late mountain with every list the field-log snapshot walks. */
function maximalMountain(): Mountain {
  const engineers: Engineer[] = ENGINEER_NAMES.map((name, index) => ({
    name,
    rank: index === 0 ? 0 : 1,
    trips: index === 0 ? 0 : 3,
    post: "camp",
  }));
  const expeditions: Expedition[] = engineers.map((engineer, index) => ({
    engineer: engineer.name,
    tunnel:
      index === 2 ? "deep-dark" : index % 2 === 0 ? "side-seam" : "old-shaft",
    sentAt: 1_000 + index,
    returnsAt: 1_000 + index + (index === 2 ? MAX_EXPEDITION_MS : 60_000),
    find:
      index === 0
        ? { kind: "keepsake", id: "drawing" }
        : index === 1
          ? { kind: "tool", id: "map" }
          : index === 2
            ? { kind: "keepsake", id: "watch" }
            : index === 3
              ? { kind: "quiet" }
              : { kind: "tool", id: "boots" },
  }));
  return {
    ...createMountain(),
    stock: {
      ...createMountain().stock,
      stones: 80_000_000,
      brick: 1_000_000,
      cutStone: 1_000_000,
    },
    owned: {
      helper: 40,
      cart: 12,
      drill: 8,
      borer: 4,
      machine: 2,
      kid: 6,
      hoist: 9,
      train: 3,
    },
    upgrades: Object.fromEntries(
      UPGRADES.map((upgrade) => [upgrade.id, upgrade.maxLevel]),
    ) as Upgrades,
    startedAt: 0,
    engineers,
    expeditions,
    finds: [...FIND_IDS],
  };
}

const ISO = "2026-01-02T03:04:05.000Z";

const gameSnapshot = () => {
  const mountain = createMountain();
  return snapshot(mountain, effectiveRates(mountain, 1), 1, APP_VERSION);
};

const fieldLog = (
  events: readonly {
    at: string;
    code: string;
    data: {
      id?: string;
      count?: number;
      endsAt?: string;
      source?: string;
      stones?: number;
    };
  }[] = [],
) => ({
  snapshot: gameSnapshot(),
  events,
  updatedAt: 1,
});

const event = {
  at: ISO,
  code: "tier.buy",
  data: { id: "helper", count: 1 },
};

describe("firestore.rules: fieldLogs/{uid}/devices/{deviceId} (#485)", () => {
  const PHONE = "phone-device-0001";
  const PC = "pc-device-000002";
  const deviceLog = (uid: string, device: string, on = db) =>
    doc(on, "fieldLogs", uid, "devices", device);

  it("keeps the phone's and the PC's logs side by side", async () => {
    const phone = fieldLog([event]);
    const pc = { ...fieldLog(), updatedAt: 2 };
    await setDoc(deviceLog("dad", PHONE), phone);
    await setDoc(deviceLog("dad", PC), pc);
    expect((await getDoc(deviceLog("dad", PHONE))).data()).toEqual(phone);
    expect((await getDoc(deviceLog("dad", PC))).data()).toEqual(pc);
    await setDoc(deviceLog("dad", PHONE), fieldLog());
    expect((await getDoc(deviceLog("dad", PHONE))).data()?.events).toEqual([]);
    expect((await getDoc(deviceLog("dad", PC))).data()?.updatedAt).toBe(2);
  });

  it("refuses another user, a bad id, a bad log, and a delete", async () => {
    await setDoc(deviceLog("dad", PHONE), fieldLog([event]));
    await expect(getDoc(deviceLog("dad", PHONE, momDb))).rejects.toThrow(
      /permission|false for/i,
    );
    await expect(
      setDoc(deviceLog("dad", PC, momDb), fieldLog([event])),
    ).rejects.toThrow(/permission/i);
    await expect(
      setDoc(deviceLog("dad", "short"), fieldLog([event])),
    ).rejects.toThrow(/permission/i);
    await expect(
      setDoc(deviceLog("dad", "x".repeat(65)), fieldLog([event])),
    ).rejects.toThrow(/permission/i);
    await expect(
      setDoc(deviceLog("dad", PC), { ...fieldLog(), uid: "dad" }),
    ).rejects.toThrow(/permission/i);
    await expect(deleteDoc(deviceLog("dad", PHONE))).rejects.toThrow(
      /permission/i,
    );
  });
});

describe("firestore.rules: fieldLogs/{uid}", () => {
  it("still accepts a snapshot from an older app with no engineers or expeditions", async () => {
    const older: Record<string, unknown> = { ...gameSnapshot() };
    delete older["engineers"];
    delete older["expeditions"];
    const written = { ...fieldLog([event]), snapshot: older };
    await setDoc(doc(db, "fieldLogs", "dad"), written);
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()).toEqual(written);
  });

  it("accepts a snapshot with no mined, left or legacy (#740)", async () => {
    const written = fieldLog([event]);
    for (const key of ["mined", "left", "legacy"]) {
      expect(written.snapshot).not.toHaveProperty(key);
    }
    await setDoc(doc(db, "fieldLogs", "dad"), written);
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()).toEqual(written);
  });

  it("accepts main's snapshot with mined and left for one release (#740)", async () => {
    // A tab still on the build before #740 sends both, at their old caps.
    const before = {
      ...fieldLog([event]),
      snapshot: { ...gameSnapshot(), mined: 0, left: 240_000_000 },
    };
    await setDoc(doc(db, "fieldLogs", "dad"), before);
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()).toEqual(before);
  });

  it("refuses mined or left out of range, and legacy at all (#729, #740)", async () => {
    for (const old of [
      { mined: -1 },
      { mined: 240_000_001 },
      { mined: 1.5 },
      { left: -1 },
      { left: 240_000_001 },
      { left: "0" },
      { legacy: 0 },
    ]) {
      await expect(
        setDoc(doc(db, "fieldLogs", "dad"), {
          ...fieldLog([event]),
          snapshot: { ...gameSnapshot(), ...old },
        }),
      ).rejects.toThrow(denied);
    }
  });

  it("accepts a maximal late-game snapshot and a full ring (#219)", async () => {
    const mountain = maximalMountain();
    const now = 1;
    const written = {
      snapshot: snapshot(
        mountain,
        effectiveRates(mountain, now),
        now,
        APP_VERSION,
      ),
      events: Array.from({ length: EVENT_RING_LIMIT }, () => event),
      updatedAt: now,
    };
    expect(written.snapshot.engineers).toHaveLength(MAX_ENGINEERS);
    expect(written.snapshot.expeditions).toHaveLength(MAX_EXPEDITIONS);
    expect(Object.keys(written.snapshot.upgrades)).toHaveLength(
      UPGRADES.length,
    );
    await setDoc(doc(db, "fieldLogs", "dad"), written);
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()).toEqual(written);
  });

  it("accepts five engineers and five expeditions on the snapshot (#150)", async () => {
    const posts = ["cart", "drill", "borer", "machine", "camp"] as const;
    const tunnels = [
      "side-seam",
      "old-shaft",
      "deep-dark",
      "side-seam",
      "old-shaft",
    ] as const;
    const engineers = ENGINEER_NAMES.map((name, index) => ({
      name,
      rank: index >= 4 ? 2 : index >= 3 ? 1 : 0,
      post: posts[index] ?? "camp",
    }));
    const expeditions = ENGINEER_NAMES.map((name, index) => ({
      engineer: name,
      tunnel: tunnels[index] ?? "side-seam",
      returnsAt: ISO,
    }));
    const written = {
      ...fieldLog(Array.from({ length: EVENT_RING_LIMIT }, () => event)),
      snapshot: { ...gameSnapshot(), engineers, expeditions },
    };
    await setDoc(doc(db, "fieldLogs", "dad"), written);
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()).toEqual(written);
  });

  it("lets the owner write and read a log, including a float rate and 200 events", async () => {
    const events = Array.from({ length: EVENT_RING_LIMIT }, () => event);
    const written = {
      ...fieldLog(events),
      snapshot: { ...gameSnapshot(), crewSpeed: 1.5 },
    };
    await setDoc(doc(db, "fieldLogs", "dad"), written);
    const snap = await getDoc(doc(db, "fieldLogs", "dad"));
    expect(snap.data()).toEqual(written);

    await setDoc(doc(db, "fieldLogs", "dad"), fieldLog());
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()?.events).toEqual(
      [],
    );
  });

  it("holds crew and idle to maps by id, the line's machines included (#559)", async () => {
    const shot = gameSnapshot();
    const lined = {
      ...fieldLog([event]),
      snapshot: {
        ...shot,
        crew: { ...shot.crew, hoist: 3, train: 1 },
        idle: { ...shot.idle, hoist: 1, train: 1 },
      },
    };
    await setDoc(doc(db, "fieldLogs", "dad"), lined);
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()).toEqual(lined);

    const crowded = Object.fromEntries(
      Array.from({ length: 17 }, (_, at) => [`tier${String(at)}`, 1]),
    );
    for (const field of ["crew", "idle"] as const) {
      await expect(
        setDoc(doc(db, "fieldLogs", "dad"), {
          ...fieldLog([event]),
          snapshot: { ...shot, [field]: crowded },
        }),
      ).rejects.toThrow(/permission/i);
      await expect(
        setDoc(doc(db, "fieldLogs", "dad"), {
          ...fieldLog([event]),
          snapshot: { ...shot, [field]: [1, 2] },
        }),
      ).rejects.toThrow(/permission/i);
    }
  });

  it("refuses another user, and still lets that user write their own", async () => {
    await setDoc(doc(db, "fieldLogs", "dad"), fieldLog([event]));
    await expect(getDoc(doc(momDb, "fieldLogs", "dad"))).rejects.toThrow(
      /permission|false for/i,
    );
    await expect(
      setDoc(doc(momDb, "fieldLogs", "dad"), fieldLog([event])),
    ).rejects.toThrow(/permission/i);
    await expect(
      setDoc(doc(momDb, "fieldLogs", "mom"), fieldLog([event])),
    ).resolves.toBeUndefined();
  });

  it("refuses a signed-out visitor both read and write", async () => {
    await setDoc(doc(db, "fieldLogs", "dad"), fieldLog([event]));
    const guestApp = initializeApp(
      { projectId: "demo-dad-friendly" },
      "rules-guest",
    );
    const guestDb = getFirestore(guestApp);
    connectFirestoreEmulator(guestDb, host, Number(port));
    try {
      await expect(getDoc(doc(guestDb, "fieldLogs", "dad"))).rejects.toThrow(
        /permission|false for/i,
      );
      await expect(
        setDoc(doc(guestDb, "fieldLogs", "dad"), fieldLog([event])),
      ).rejects.toThrow(/permission/i);
    } finally {
      await deleteApp(guestApp);
    }
  });

  it("accepts a deep-band haul past 240M and refuses one over the cap (#356)", async () => {
    const haul = (stones: number, pocket: number) => ({
      ...fieldLog([{ at: ISO, code: "away.report", data: { stones } }]),
      snapshot: { ...gameSnapshot(), pocket },
    });
    const written = haul(1_600_000_000, 1_600_000_000);
    await setDoc(doc(db, "fieldLogs", "dad"), written);
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).data()).toEqual(written);
    const over = FIELD_STONES_CAP + 1;
    await expect(
      setDoc(doc(db, "fieldLogs", "dad"), haul(over, 1)),
    ).rejects.toThrow(/permission/i);
    await expect(
      setDoc(doc(db, "fieldLogs", "dad"), haul(1, over)),
    ).rejects.toThrow(/permission/i);
  });

  it("rejects an oversize event list and an oversize string", async () => {
    await expect(
      setDoc(
        doc(db, "fieldLogs", "dad"),
        fieldLog(Array.from({ length: EVENT_RING_LIMIT + 1 }, () => event)),
      ),
    ).rejects.toThrow(/permission/i);
    await expect(
      setDoc(
        doc(db, "fieldLogs", "dad"),
        fieldLog([{ ...event, code: "x".repeat(25) }]),
      ),
    ).rejects.toThrow(/permission/i);
    await expect(
      setDoc(
        doc(db, "fieldLogs", "dad"),
        fieldLog([
          {
            ...event,
            data: { id: "helper", count: 1, source: "write" },
          },
        ]),
      ),
    ).rejects.toThrow(/permission/i);
  });

  it("rejects the wrong shape and a delete", async () => {
    const good = fieldLog([event]);
    await setDoc(doc(db, "fieldLogs", "dad"), good);
    for (const bad of [
      { ...good, email: "dad@example.com" },
      { ...good, events: "tier.buy" },
      { ...good, updatedAt: "now" },
      { ...good, updatedAt: -1 },
      { events: good.events, updatedAt: good.updatedAt },
      {
        ...good,
        events: [{ at: "short", code: "tier.buy", data: {} }],
      },
      {
        ...good,
        snapshot: { ...good.snapshot, nickname: "dad" },
      },
      {
        ...good,
        snapshot: {
          ...good.snapshot,
          engineers: [{ name: "Ada", rank: 0, post: "camp", nickname: "Ace" }],
        },
      },
      {
        ...good,
        snapshot: {
          ...good.snapshot,
          expeditions: [
            {
              engineer: "Ada",
              tunnel: "side-seam",
              returnsAt: ISO,
              home: "camp",
            },
          ],
        },
      },
      {
        ...good,
        snapshot: {
          ...good.snapshot,
          engineers: Array.from({ length: MAX_ENGINEERS + 1 }, () => ({
            name: "Ada",
            rank: 0,
            post: "camp",
          })),
        },
      },
    ]) {
      await expect(setDoc(doc(db, "fieldLogs", "dad"), bad)).rejects.toThrow(
        /permission/i,
      );
    }
    await expect(deleteDoc(doc(db, "fieldLogs", "dad"))).rejects.toThrow(
      /permission/i,
    );
    expect((await getDoc(doc(db, "fieldLogs", "dad"))).exists()).toBe(true);
  });

  it("accepts a cached v10 tab snapshot carrying optional legacy machineSyn (#769)", async () => {
    const base = fieldLog([event]);
    const legacy = {
      ...base,
      snapshot: {
        ...base.snapshot,
        upgrades: { ...base.snapshot.upgrades, machineSyn: 1 },
      },
    };
    await expect(setDoc(doc(db, "fieldLogs", "dad"), legacy)).resolves.toBe(
      undefined,
    );
  });

  it("accepts Slice 2 Part 2 field-log events (research, crystal, factory makers) (#780)", async () => {
    const part2Events = [
      { at: ISO, code: "shaft.sink", data: { id: "crystal" } },
      { at: ISO, code: "crystal.buy", data: { id: "drill", count: 1 } },
      {
        at: ISO,
        code: "maker.buy",
        data: { id: "precisionAssembly", count: 1 },
      },
      { at: ISO, code: "research.start", data: { id: "heavyCouplings" } },
      { at: ISO, code: "research.install", data: { id: "highDraftKilns" } },
    ];
    for (const part2Event of part2Events) {
      await expect(
        setDoc(doc(db, "fieldLogs", "dad"), fieldLog([part2Event])),
      ).resolves.toBe(undefined);
    }
  });

  it("accepts Slice 2 Part 3 field-log events (transport.assign, transport.unassign, train buy) (#781)", async () => {
    const part3Events = [
      { at: ISO, code: "vehicle.buy", data: { id: "train", count: 1 } },
      {
        at: ISO,
        code: "transport.assign",
        data: { id: "stockToResearch:cutStone", count: 2 },
      },
      {
        at: ISO,
        code: "transport.unassign",
        data: { id: "stockToResearch:cutStone", count: 0 },
      },
    ];
    for (const part3Event of part3Events) {
      await expect(
        setDoc(doc(db, "fieldLogs", "dad"), fieldLog([part3Event])),
      ).resolves.toBe(undefined);
    }
  });
});
