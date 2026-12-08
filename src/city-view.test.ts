import { describe, expect, it } from "vitest";
import { holdOrder, placeOrder, type Site } from "./city";
import {
  cityScene,
  plots,
  projectCard,
  transportPlate,
  vehicleHint,
  vehicleKeys,
} from "./city-view";
import { withFactors } from "./economy/factors";
import { formatCompact } from "./format";
import { orderStrip } from "./frame-view";
import { PART_THREE_OFF, PART_TWO_OFF } from "./part-switch";
import { slice2Part1, slice2Part2, slice2Part3 } from "./part-three.harness";
import { createMountain, type Mountain } from "./mountain";
import { EMPTY_STOCK } from "./stock";

/** The city's views (#662), on a fresh mine. */
const fresh = <T>(body: () => T): T => withFactors({}, body);

/** A fresh mine with one driver and two builders, whatever a fresh start puts on them. */
const start = (): Mountain => {
  const mountain = createMountain();
  return {
    ...mountain,
    owned: { ...mountain.owned, helper: 9 },
    jobs: {
      drilling: 2,
      haulage: 2,
      hoisting: 2,
      driving: 1,
      building: 2,
      kilns: 0,
      graniteDrilling: 0,
      graniteHaulage: 0,
      saws: 0,
      crystalDrilling: 0,
      crystalHaulage: 0,
      glassworks: 0,
      partsPress: 0,
      precisionAssembly: 0,
    },
  };
};

const withStones = (mountain: Mountain, stones: number): Mountain => ({
  ...mountain,
  stock: { ...mountain.stock, stones },
});

const withJobs = (
  mountain: Mountain,
  jobs: Partial<Mountain["jobs"]>,
): Mountain => ({ ...mountain, jobs: { ...mountain.jobs, ...jobs } });

/** The Light Tower's structure on order, half built in, with `onSite` on its site. */
function structure(mountain: Mountain, onSite: number): Mountain {
  const site: Site = {
    building: "lightTower",
    step: 1,
    arrived: { ...EMPTY_STOCK, stones: 125_000 + onSite },
    onSite: { ...EMPTY_STOCK, stones: onSite },
  };
  return { ...mountain, project: { kind: "delivering", site } };
}

describe("the transport plate", () => {
  it("says its drivers, that it has no order, and the fleet with what it carries", () => {
    fresh(() => {
      const plate = transportPlate(start());
      expect(plate.drivers).toBe("1 driver");
      expect(plate.state).toBe("idle: no order");
      expect(plate.fleet).toBe("1 horse wagon: 1 of 1 driver 9/s");
      expect(plate.steps).toMatchObject({ job: "driving", name: "Transport" });
    });
  });

  it("says it serves the city on order, and on hold when held", () => {
    fresh(() => {
      const ordered = placeOrder(withStones(start(), 0));
      expect(transportPlate(ordered).state).toBe("serving the city");
      expect(transportPlate(holdOrder(ordered)).state).toBe("on hold");
    });
  });

  it("counts the drivers a fleet has of the drivers it takes", () => {
    fresh(() => {
      const begin = start();
      const two = { ...begin, fleet: { ...begin.fleet, horseWagon: 2 } };
      expect(transportPlate(two).fleet).toBe(
        "2 horse wagons: 1 of 2 drivers 9/s",
      );
      expect(transportPlate(withJobs(begin, { driving: 0 }))).toMatchObject({
        drivers: "0 drivers",
        fleet: "1 horse wagon: 0 of 1 driver 0/s",
      });
    });
  });
});

describe("the wagon key", () => {
  it("says what one more wagon carries, its price and its driver, green when he can pay", () => {
    fresh(() => {
      const [key] = vehicleKeys(withStones(start(), 10_000), "one");
      expect(key).toMatchObject({
        id: "horseWagon",
        can: true,
        face: "+Wagon · 9/s",
        price: "500",
        staff: "1 to run",
      });
      expect(vehicleKeys(withStones(start(), 0), "one")[0]?.can).toBe(false);
    });
  });

  it("follows the amount key: ten wagons, and as many as the pocket holds (#715)", () => {
    fresh(() => {
      const [ten] = vehicleKeys(withStones(start(), 100_000), "ten");
      expect(ten).toMatchObject({
        id: "horseWagon",
        count: 10,
        can: true,
        face: "+10 Wagons · 90/s",
        staff: "10 to run",
      });
      expect(ten?.label).toBe(
        `Buy 10 horse wagons for ${ten?.price ?? ""} stone. They carry 90/s and take 10 to run.`,
      );
      const [max] = vehicleKeys(withStones(start(), 1_200), "max");
      expect(max).toMatchObject({ count: 2, face: "+2 Wagons · 18/s" });
      expect(max?.price).toBe(formatCompact(1_110));
    });
  });
});

describe("the skyline's plots", () => {
  it("has the Light Tower's plot and two vacant ones", () => {
    fresh(() => {
      expect(plots(start())).toEqual([
        {
          building: "lightTower",
          name: "The Light Tower",
          state: "foundation",
          risen: 0,
        },
        {
          building: undefined,
          name: "Vacant plot",
          state: "unassigned",
          risen: 0,
        },
        {
          building: undefined,
          name: "Vacant plot",
          state: "unassigned",
          risen: 0,
        },
      ]);
    });
  });

  it("rises with what is built in, and stands whole once operational", () => {
    fresh(() => {
      const [half] = plots(structure(start(), 0));
      expect(half).toMatchObject({ state: "structure", risen: 1.5 });
      // What is on the site is not built in yet.
      expect(plots(structure(start(), 400))[0]?.risen).toBe(1.5);
      const done = {
        ...start(),
        operational: ["lightTower" as const],
      };
      expect(plots(done)[0]).toMatchObject({
        state: "operational",
        risen: 3,
      });
    });
  });
});

describe("the project's card", () => {
  it("has the steps, a bar for each good, the order key and the power only", () => {
    fresh(() => {
      const card = projectCard(start());
      if (card.kind !== "project") {
        throw new Error("no project");
      }
      expect(card.name).toBe("The Light Tower");
      expect(card.steps).toEqual([
        { name: "Foundation", pip: "now" },
        { name: "Structure", pip: "later" },
        { name: "Roof", pip: "later" },
      ]);
      expect(card.bars).toEqual([
        { good: "stones", line: "Stone 0 of 25K", share: 0 },
      ]);
      expect(card.key).toMatchObject({
        kind: "place",
        title: "Place order",
        lines: ["Foundation 25K", "Structure 250K", "Roof 1M"],
        can: true,
        run: false,
        label: "Place order · Foundation 25K · Structure 250K · Roof 1M",
      });
      expect(card.completion).toBe(
        "On completion: night shift output 45%, up from 30%.",
      );
      expect(card.builders.line).toBe("2 builders ×8/s");
    });
  });

  it("reads the bars as the order strip does", () => {
    fresh(() => {
      const mountain = structure(start(), 400);
      const card = projectCard(mountain);
      const strip = orderStrip(mountain);
      if (card.kind !== "project" || strip.kind !== "project") {
        throw new Error("no project");
      }
      expect(card.bars.map((bar) => bar.line)).toEqual(
        strip.requires.map((r) => r.line),
      );
      expect(card.bars[0]?.share).toBe(0.5);
    });
  });

  it("shows the order in numbers while it delivers, and names no limit", () => {
    fresh(() => {
      const mountain = placeOrder(withStones(start(), 5_000));
      const card = projectCard(mountain);
      if (card.kind !== "project") {
        throw new Error("no project");
      }
      expect(card.key.kind).toBe("hold");
      expect(card.key.title).toBe("Delivering");
      expect(card.key.run).toBe(true);
      // One wagon carries 9/s; the site is empty, so the builders build in
      // what arrives. The pocket's 5,000 runs dry after 1,667 s, then the
      // line's 6/s feeds the rest of the 25K: 3,333 s in all, about 56m.
      expect(card.key.lines).toEqual([
        "arriving 9/s",
        "building 9/s · 56m",
        "tap to hold",
      ]);
      expect(card.key.lines[2]).toBe("tap to hold");
      expect(card.builders.line).toBe("2 builders ×8/s · on site 0 of 500");
    });
  });

  it("leaves the time out while the step cannot finish", () => {
    fresh(() => {
      const mountain = withJobs(placeOrder(start()), { building: 0 });
      const card = projectCard(mountain);
      if (card.kind !== "project") {
        throw new Error("no project");
      }
      expect(card.key.lines[1]).toBe("building 0/s");
    });
  });

  it("says arriving 0/s with no driver, and no reason", () => {
    fresh(() => {
      const mountain = withJobs(placeOrder(start()), { driving: 0 });
      const card = projectCard(mountain);
      if (card.kind !== "project") {
        throw new Error("no project");
      }
      expect(card.key.lines[0]).toBe("arriving 0/s");
      expect(card.key.lines.join(" ")).not.toMatch(/waiting|stock|limit/i);
    });
  });

  it("resumes an order on hold, building in what is on the site", () => {
    fresh(() => {
      const held = holdOrder(structure(start(), 400));
      const card = projectCard(held);
      if (card.kind !== "project") {
        throw new Error("no project");
      }
      expect(card.key).toMatchObject({
        kind: "resume",
        title: "Resume",
        lines: ["on hold", "building 16/s", ""],
        can: true,
        run: false,
      });
      expect(card.builders.line).toBe("2 builders ×8/s · on site 400 of 500");
    });
  });

  it("after the part's last roof says the strip's line and has no order key", () => {
    fresh(() => {
      const done = {
        ...start(),
        operational: ["lightTower" as const],
      };
      const card = projectCard(done);
      const strip = orderStrip(done);
      expect(card.kind).toBe("planning");
      expect(strip.kind).toBe("planning");
      if (card.kind !== "planning" || strip.kind !== "planning") {
        throw new Error("not planning");
      }
      expect(card.line).toBe(strip.line);
      expect(card.line).toBe(
        "The Light Tower is operational · the city is planning its next building",
      );
      expect(card.builders).toMatchObject({ job: "building", canFree: true });
      expect(transportPlate(done).state).toBe("idle: no order");
    });
  });
});

describe("the city's scene", () => {
  it("lays the site at the building in hand and loads the wagons with what transport brings", () => {
    fresh(() => {
      const mountain = structure(withStones(start(), 50_000), 250);
      const scene = cityScene(mountain);
      expect(scene.sitePlot).toBe(0);
      expect(scene.siteFill).toBe(0.5);
      expect(scene.builders).toBe(2);
      expect(scene.building).toBe(1);
      expect(scene.driven).toEqual({ horseWagon: 1, truck: 0, train: 0 });
      expect(scene.undriven).toEqual({ horseWagon: 0, truck: 0, train: 0 });
      expect(scene.load).toBe(1);
    });
  });

  it("stands the wagons with nothing to carry, and the one with no driver", () => {
    fresh(() => {
      const begin = start();
      const idle = cityScene({
        ...begin,
        fleet: { ...begin.fleet, horseWagon: 2 },
      });
      expect(idle).toMatchObject({
        sitePlot: undefined,
        load: 0,
        driven: { horseWagon: 1, truck: 0, train: 0 },
        undriven: { horseWagon: 1, truck: 0, train: 0 },
        building: 0,
      });
    });
  });

  it("counts the vehicles by kind: the drivers take the trucks first (#754)", () => {
    withFactors({ [PART_TWO_OFF]: 0, [PART_THREE_OFF]: 0 }, () => {
      const begin = withJobs(start(), { driving: 2 });
      const scene = cityScene({
        ...begin,
        operational: ["lightTower", "warehouse"],
        fleet: { horseWagon: 2, truck: 1, train: 0 },
      });
      expect(scene.driven).toEqual({ horseWagon: 1, truck: 1, train: 0 });
      expect(scene.undriven).toEqual({ horseWagon: 1, truck: 0, train: 0 });
    });
  });
});

describe("the truck key (#673)", () => {
  const warehoused = {
    ...createMountain(),
    operational: ["lightTower", "warehouse"] as const,
  };
  const partThree = <T>(body: () => T): T =>
    withFactors({ [PART_TWO_OFF]: 0, [PART_THREE_OFF]: 0 }, body);

  it("shows no truck key with part 3 off, even with the Warehouse operational", () => {
    withFactors({ [PART_TWO_OFF]: 0 }, () => {
      expect(vehicleKeys(warehoused, "one").map((key) => key.id)).toEqual([
        "horseWagon",
      ]);
    });
    withFactors({}, () => {
      expect(vehicleKeys(warehoused, "one").map((key) => key.id)).toEqual([
        "horseWagon",
      ]);
    });
  });

  it("shows the truck key once part 3 plays and the Light Tower is operational (#818)", () => {
    partThree(() => {
      expect(vehicleKeys(warehoused, "one").map((key) => key.id)).toEqual([
        "horseWagon",
        "truck",
      ]);
      const lit = { ...warehoused, operational: ["lightTower" as const] };
      expect(vehicleKeys(lit, "one").map((key) => key.id)).toEqual([
        "horseWagon",
        "truck",
      ]);
      const early = { ...warehoused, operational: [] };
      expect(vehicleKeys(early, "one").map((key) => key.id)).toEqual([
        "horseWagon",
      ]);
    });
  });

  it("words the truck's price in brick (#754)", () => {
    partThree(() => {
      const rich = {
        ...warehoused,
        stock: { ...warehoused.stock, brick: 200_000 },
      };
      const [wagon, truck] = vehicleKeys(rich, "one");
      expect(truck).toMatchObject({
        id: "truck",
        good: "brick",
        face: "+Truck · 400/s",
        price: "150K",
        staff: "1 to run",
        can: true,
      });
      expect(truck?.label).toBe(
        "Buy a truck for 150K brick. It carries 400/s and takes 1 to run.",
      );
      expect(wagon?.good).toBe("stones");
      expect(wagon?.label).toContain("stone.");
      expect(wagon?.label).not.toContain("brick");
      expect(vehicleKeys(warehoused, "one")[1]?.can).toBe(false);
    });
  });

  it("says trucks come after the Light Tower while it is the project in hand, in part 3 (#818)", () => {
    const start = createMountain();
    const ordered = partThree(() => placeOrder(start));
    const lit = {
      ...start,
      operational: ["lightTower"] as const,
    };
    partThree(() => {
      expect(vehicleHint(start)).toBe("Trucks: after the Light Tower");
      expect(vehicleHint(ordered)).toBe("Trucks: after the Light Tower");
      expect(vehicleHint(holdOrder(ordered))).toBe(
        "Trucks: after the Light Tower",
      );
      // Once the Light Tower is operational, the trucks' own key is up: no hint.
      expect(vehicleHint(lit)).toBeUndefined();
      expect(vehicleHint(placeOrder(lit))).toBeUndefined();
      expect(vehicleHint(warehoused)).toBeUndefined();
    });
    withFactors({ [PART_TWO_OFF]: 0 }, () => {
      expect(vehicleHint(ordered)).toBeUndefined();
    });
    fresh(() => {
      expect(vehicleHint(ordered)).toBeUndefined();
    });
  });
});

describe("what a building opens, in part 2 (#671)", () => {
  const partTwo = <T>(body: () => T): T =>
    withFactors({ [PART_TWO_OFF]: 0 }, body);

  it("says the Light Tower opens the refinery, and only once part 2 plays", () => {
    partTwo(() => {
      const card = projectCard(createMountain());
      expect(card.kind === "project" && card.completion).toBe(
        "On completion: night shift output 45%, up from 30%. Opens the refinery.",
      );
    });
  });

  it("says the Light Tower opens the refinery and trucks in part 3 (#818)", () => {
    const lit = { ...createMountain(), operational: ["lightTower" as const] };
    withFactors({ [PART_TWO_OFF]: 0, [PART_THREE_OFF]: 0 }, () => {
      const card = projectCard(lit);
      expect(card.kind === "project" && card.completion).toBe(
        "On completion: stockyard capacity ×2.",
      );
      const tower = projectCard(createMountain());
      expect(tower.kind === "project" && tower.completion).toBe(
        "On completion: night shift output 45%, up from 30%. Opens the refinery and trucks.",
      );
    });
  });

  it("says what the Warehouse gives the stockyard", () => {
    partTwo(() => {
      const lit = { ...createMountain(), operational: ["lightTower" as const] };
      const card = projectCard(lit);
      expect(card.kind === "project" && card.completion).toBe(
        "On completion: stockyard capacity ×2.",
      );
    });
  });

  it("applies transportResearchMultiplier to City transportPlate and vehicleKeys (#779)", () => {
    slice2Part2(() => {
      const base = withStones(start(), 10_000);
      const researched: Mountain = {
        ...base,
        research: { done: ["heavyCouplings"] },
      };
      // heavyCouplings (+40%) lifts wagon carry from 18/s to 25/s in Slice 2.
      expect(transportPlate(base).fleet).toContain("18/s");
      expect(transportPlate(researched).fleet).toContain("25/s");
      expect(vehicleKeys(base, "one")[0]?.face).toBe("+Wagon · 18/s");
      expect(vehicleKeys(researched, "one")[0]?.face).toBe("+Wagon · 25/s");
    });
  });

  it("adds Research Lab as the 4th skyline plot only when Slice 2 Part 2 is on (#779)", () => {
    const base = createMountain();
    slice2Part1(() => {
      expect(plots(base)).toHaveLength(3);
    });
    slice2Part2(() => {
      const four = plots(base);
      expect(four).toHaveLength(4);
      const withLab: Mountain = {
        ...base,
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
      };
      expect(plots(withLab).map((p) => p.name)).toEqual([
        "Light Tower",
        "Warehouse",
        "Foundry",
        "Research Lab",
      ]);
    });
  });

  it("quotes 2-good +Train key and Rail Depot foundation hint only under Slice 2 Part 3 (#785)", () => {
    const preFoundation: Mountain = {
      ...start(),
      operational: ["lightTower", "warehouse", "foundry", "researchLab"],
    };
    slice2Part2(() => {
      expect(vehicleKeys(preFoundation, "one").map((k) => k.id)).toEqual([
        "horseWagon",
        "truck",
      ]);
      expect(vehicleHint(preFoundation)).toBeUndefined();
    });
    slice2Part3(() => {
      expect(vehicleHint(preFoundation)).toBe(
        "Trains: after the Rail Depot foundation",
      );
      expect(vehicleKeys(preFoundation, "one").map((k) => k.id)).toEqual([
        "horseWagon",
        "truck",
      ]);

      // Foundation built (step 1): hint disappears and +Train opens with 2-good cutStone + glass price.
      const structureRailDepot: Mountain = {
        ...preFoundation,
        stock: { ...EMPTY_STOCK, cutStone: 20_000_000, glass: 0 },
        project: {
          kind: "delivering",
          site: {
            building: "railDepot",
            step: 1,
            arrived: EMPTY_STOCK,
            onSite: EMPTY_STOCK,
          },
        },
      };
      expect(vehicleHint(structureRailDepot)).toBeUndefined();
      const shortGlass = vehicleKeys(structureRailDepot, "one").find(
        (k) => k.id === "train",
      );
      expect(shortGlass).toMatchObject({
        id: "train",
        good: "cutStone",
        count: 1,
        can: false,
        face: "+Train · 800/s",
        staff: "1 to run",
        priceParts: [
          { good: "cutStone", text: "400K" },
          { good: "glass", text: "100K" },
        ],
      });
      expect(shortGlass?.label).toBe(
        "Buy a train for 400K cut stone and 100K glass. It carries 800/s and takes 1 to run.",
      );

      // Enough cutStone for many trains, but glass only covers 2 (100K + 118K = 218K, 3rd adds 139.24K).
      const richEnough: Mountain = {
        ...structureRailDepot,
        stock: { ...EMPTY_STOCK, cutStone: 50_000_000, glass: 240_000 },
      };
      const one = vehicleKeys(richEnough, "one").find((k) => k.id === "train");
      expect(one?.can).toBe(true);
      const max = vehicleKeys(richEnough, "max").find((k) => k.id === "train");
      expect(max?.count).toBe(2);
      expect(max?.can).toBe(true);
      expect(max?.face).toBe("+2 Trains · 1,600/s");
      expect(max?.priceParts).toHaveLength(2);
    });
  });

  it("adds Rail Depot as the 5th skyline plot, foundation completion line, and post-roof planning card under Part 3 (#785)", () => {
    const fourDone: Mountain = {
      ...start(),
      operational: ["lightTower", "warehouse", "foundry", "researchLab"],
    };
    slice2Part2(() => {
      expect(plots(fourDone)).toHaveLength(4);
      expect(projectCard(fourDone).kind).toBe("planning");
    });
    slice2Part3(() => {
      const five = plots(fourDone);
      expect(five).toHaveLength(5);
      expect(five.map((p) => p.name)).toEqual([
        "Light Tower",
        "Warehouse",
        "Foundry",
        "Research Lab",
        "Rail Depot",
      ]);
      const card = projectCard(fourDone);
      expect(card.kind).toBe("project");
      if (card.kind === "project") {
        expect(card.name).toBe("The Rail Depot");
        expect(card.bars.map((b) => b.good)).toEqual([
          "cutStone",
          "glass",
          "parts",
        ]);
        expect(card.completion).toBe(
          "On foundation: Opens trains in Transport.",
        );
      }
      const allDone: Mountain = {
        ...fourDone,
        operational: [
          "lightTower",
          "warehouse",
          "foundry",
          "researchLab",
          "railDepot",
        ],
      };
      const planning = projectCard(allDone);
      expect(planning.kind).toBe("planning");
      if (planning.kind === "planning") {
        expect(planning.name).toBe("The Rail Depot");
        expect(planning.line).toBe(
          "The Rail Depot is operational · the city is planning its next building",
        );
      }
    });
  });
});
