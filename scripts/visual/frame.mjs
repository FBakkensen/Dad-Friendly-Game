/* global document, getComputedStyle, setTimeout */
/**
 * Slice 1's frame (#659, switched on for everyone in #664): the order strip, the
 * top row with the one hire key, the mine (#660) and the city (#662), Next,
 * the site bar and the save line, and the workforce sheet over them, at the
 * phone and at a shorter phone. Its cards (#663): the shift report after a
 * night, and the end card behind the report of the night the Light Tower's
 * roof went on. The start (#703): the first evening's card, then the mine's
 * pile lines. Part 2 (#671): the refinery, two stockpiles on the top row, and
 * the report of a night the stockyard stopped, with its second key. Part 3
 * (#681, switched on in #682): the factory, idle, delivering and
 * done, and a blueprint dragged onto the station; and the mine with two
 * levels (#680), its machine card, and the two levels the Sink key opens,
 * behind the card that says the Granite is reached (#754).
 */
import {
  DEV_BACKUP_KEY,
  sliceBusySave,
  sliceDoneSave,
  sliceGraniteUnsunkSave,
  sliceListSave,
  sliceNightSave,
  sliceOrderedSave,
  sliceRefinerySave,
  sliceRoofSave,
  sliceStartSave,
  sliceStructureSave,
  sliceTwoLevelsSave,
  sliceWarehouseRoofSave,
  sliceFoundryRoofSave,
  sliceFoundrySave,
  sliceResearchLabRoofSave,
  sliceWarehouseSave,
  sliceWarehouseTrucksSave,
  sliceYardFullSave,
  slice2Part1Save,
  slice2Part1PitheadFullSave,
  slice2Part2Save,
  slice2Part3Save,
  sliceRailDepotRoofSave,
} from "../../tools/browser/fixtures.ts";
import { targetsCloserThan } from "../../src/ui-audit-measure.ts";
import { check, section } from "./registry.mjs";
import { openScreen, noScroll, shot } from "./kit.mjs";

const SIZES = [
  [424, 924],
  [424, 830],
];

const SAVES = [
  { name: "ordered", save: () => sliceOrderedSave(Date.now()) },
  { name: "busy", save: () => sliceBusySave(Date.now()) },
  { name: "structure", save: () => sliceStructureSave(Date.now()) },
  { name: "warehouse", save: () => sliceWarehouseSave(Date.now()) },
  { name: "foundry", save: () => sliceFoundrySave(Date.now()) },
  { name: "done", save: () => sliceDoneSave(Date.now()) },
  { name: "list", save: () => sliceListSave(Date.now()) },
];

/**
 * The workforce's jobs: five, the kilns once the refinery is open (part 2,
 * #672), with the Granite shaft sunk its drilling/haulage and saws (part 3,
 * #682), and with the Foundry operational Parts Press in Factory (#780).
 */
const JOBS = { warehouse: 6, foundry: 9, done: 10 };
const jobsOf = (name) => JOBS[name] ?? 5;

/**
 * The machines in each stage's list: since part 3 (#682) the borer and the
 * locomotive are in play from the first evening, locked until the shaft is
 * sunk; the winding engine waits for a later slice.
 */
const STAGE_MACHINES = { face: 2, haul: 2, lift: 1 };

/** The Light Tower's picture, in board px: it has to fit between the scene top and the road. */
const TOWER_H = 182;
/**
 * The keys a finger can reach inside `roots` (the frame and the save line, or
 * an open sheet), each as the part in view (`__reach`, the UI audit's own
 * measure), in board px.
 */
async function keyBoxes(page, roots) {
  return page.evaluate((selector) => {
    const board = globalThis.__board();
    const keys = [...document.querySelectorAll(selector)].flatMap((root) => [
      ...root.querySelectorAll("button, a, [role='button']"),
    ]);
    return keys
      .filter(
        (el) =>
          el.getClientRects().length > 0 &&
          getComputedStyle(el).visibility !== "hidden",
      )
      .map((el) => {
        // The harness's in-page helper, the one the UI audit measures with.
        const { top, bottom, left, right } = globalThis.__reach(el);
        const name = [el.tagName.toLowerCase(), ...el.classList].join(".");
        const at = el.dataset.stage ?? el.dataset.job ?? el.dataset.site ?? "";
        return {
          selector: `${name}${at === "" ? "" : `[${at}]`}`,
          top: top / board.scale,
          left: left / board.scale,
          width: Math.max(0, right - left) / board.scale,
          height: Math.max(0, bottom - top) / board.scale,
        };
      })
      .filter((box) => box.width > 0 && box.height > 0);
  }, roots);
}

/**
 * Keys closer than 8 board px (#719), as `boardGaps` held the board's. A
 * scaled frame snaps each box to device pixels, so an 8px gap can read 7.99
 * on a shorter phone: allow a tenth of a pixel.
 */
async function keyGaps(page, roots) {
  return targetsCloserThan(await keyBoxes(page, roots), 7.9).map(
    (pair) => `${pair.a} ${pair.b} ${String(Math.round(pair.gap * 10) / 10)}`,
  );
}

/** The frame's own keys and the save line, with no sheet or card open. */
const FRAME_KEYS = ".frame, .board-saveline";

/** The road under the ground line, in board px (city-scene's CITY_FOOT.road). */
const ROAD_H = 22;

/**
 * The frame's parts in board px: each row's box, every shown button's size,
 * the hire keys in the frame, and its words.
 */
async function frameFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const px = (el) => {
      const r = el.getBoundingClientRect();
      return {
        t: (r.top - board.top) / board.scale,
        b: (r.bottom - board.top) / board.scale,
        w: r.width / board.scale,
        h: r.height / board.scale,
      };
    };
    const shown = (el) =>
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== "hidden";
    const frame = document.querySelector(".frame");
    const rows = [
      ".frame-order",
      ".frame-top",
      ".frame-scene",
      ".frame-next",
      ".frame-sites",
    ].map((selector) => {
      const el = document.querySelector(selector);
      return el === null ? undefined : { selector, ...px(el) };
    });
    const line = document.querySelector(".board-saveline");
    const buttons = [...document.querySelectorAll("#app button")].filter(shown);
    const small = buttons
      .map((el) => ({ name: el.className, ...px(el) }))
      .filter((b) => b.w < 47.5 || b.h < 47.5);
    const hires = [...(frame?.querySelectorAll("button") ?? [])].filter((el) =>
      /^Hire\b/.test(el.getAttribute("aria-label") ?? el.textContent ?? ""),
    );
    const cut = [
      ...document.querySelectorAll(
        ".frame-order-name, .frame-order-step, .frame-order-line, .frame-next-head, .frame-workers-free, .frame-hire, .mine:not([hidden]) :is(.mine-level-feeds, .mine-stage-sum, .mine-stage-pile, .mine-key, .mine-deep, .mine-stage-name), .city:not([hidden]) :is(.city-plate-head, .city-fleet, .city-key, .city-tag, .city-card-head, .city-bar-line, .city-order, .city-crew-line, .city-completion)",
      ),
    ]
      .filter(
        (el) =>
          el.scrollWidth > el.clientWidth + 1 ||
          (el.classList.contains("wrap") &&
            el.scrollHeight > el.clientHeight + 1),
      )
      .map((el) => el.className);
    const mine = document.querySelector(".mine:not([hidden])");
    // Each stage row's words (its head, sum and pile line) stay inside the row.
    const spill = [...(mine?.querySelectorAll(".mine-stage") ?? [])]
      .filter((row) => {
        const r = row.getBoundingClientRect();
        return [
          ...row.querySelectorAll(
            ".mine-stage-head, .mine-stage-sum, .mine-stage-pile",
          ),
        ]
          .filter(shown)
          .some((el) => {
            const b = el.getBoundingClientRect();
            return b.top < r.top - 0.5 || b.bottom > r.bottom + 0.5;
          });
      })
      .map((row) => row.dataset.stage);
    const piles = [...(mine?.querySelectorAll(".mine-stage-pile") ?? [])]
      .filter(shown)
      .map((el) => el.textContent ?? "");
    const box = (selector) => {
      const found = mine?.querySelector(selector);
      return found === null || found === undefined ? undefined : px(found);
    };
    const city = document.querySelector(".city:not([hidden])");
    const part = (selector) => {
      const found = city?.querySelector(selector);
      return found === null || found === undefined ? undefined : px(found);
    };
    const plateEl = city?.querySelector(".city-plate");
    return {
      city:
        city === null
          ? undefined
          : {
              scene: px(city),
              plateHidden:
                plateEl === null || plateEl === undefined || plateEl.hidden,
              tags: part(".city-tags"),
              card: part(".city-card"),
            },
      mine:
        mine === null
          ? undefined
          : {
              scene: px(mine),
              zones: box(".mine-zones"),
              deep: box(".mine-deep"),
              panel: box(".mine-panel"),
              spill,
              piles,
            },
      rows,
      saveTop: line === null ? undefined : px(line).t,
      small,
      hires: hires.map((el) => el.parentElement?.className ?? ""),
      cut,
      words: document.querySelector("#app")?.textContent ?? "",
    };
  });
}

/** The rows stack from the top down, each inside the board, and the last above the save line. */
function stacked(facts) {
  const rows = facts.rows;
  if (rows.some((row) => row === undefined) || facts.saveTop === undefined) {
    return false;
  }
  return rows.every(
    (row, index) =>
      row.h > 0 &&
      (index === 0 ? row.t >= -0.5 : row.t >= rows[index - 1].b - 0.5) &&
      row.b <= facts.saveTop + 0.5,
  );
}

/** The mine's keys and rows sit in its scene, under the gallery and the line under it. */
function mineFits(facts) {
  const mine = facts.mine;
  if (mine === undefined) {
    return false;
  }
  const { scene, zones, deep, panel } = mine;
  return (
    [scene, zones, deep, panel].every((part) => part !== undefined) &&
    mine.spill.length === 0 &&
    panel.t >= zones.b - 0.5 &&
    panel.t >= deep.b - 0.5 &&
    panel.b <= scene.b + 0.5
  );
}

/**
 * The legacy city transport plate is hidden under Slice 2 Part 1 (#768, #769);
 * the tags sit over the card at the scene's foot, and the Light Tower's whole
 * picture fits between the scene top and the road.
 */
function cityFits(facts) {
  const city = facts.city;
  if (city === undefined) {
    return false;
  }
  const { scene, plateHidden, tags, card } = city;
  return (
    plateHidden &&
    [scene, tags, card].every((part) => part !== undefined) &&
    tags.b <= card.t + 0.5 &&
    card.b <= scene.b + 0.5 &&
    scene.t + TOWER_H <= tags.t - ROAD_H + 0.5
  );
}

async function tap(page, selector) {
  await page.$eval(selector, (el) => {
    el.click();
  });
}

async function sheetFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const sheet = document.querySelector(".frame-sheet");
    const box = sheet?.querySelector(".frame-sheet-box");
    const line = document.querySelector(".board-saveline");
    if (sheet === null || box === null || line === null) {
      return { open: false };
    }
    const r = box.getBoundingClientRect();
    const lineTop = line.getBoundingClientRect().top;
    const note = sheet.querySelector(".frame-sheet-note");
    return {
      open: !sheet.hidden,
      inside: r.top >= board.top - 0.5 && r.bottom <= lineTop + 0.5,
      // A closed site's group is built but hidden (the refinery in part 1, #671).
      rows: [...sheet.querySelectorAll(".frame-job")].filter(
        (row) => row.closest("[hidden]") === null,
      ).length,
      note: note !== null && !note.hidden ? (note.textContent ?? "") : "",
    };
  });
}

/**
 * A sheet's keys and words (#661): a stage's list, or the workforce. Open,
 * inside the board above the save line, its machines, every key at least
 * 48px, and no key's or number's words cut.
 */
async function stageSheetFacts(page, selector = ".stage-sheet") {
  return page.evaluate((selector) => {
    const board = globalThis.__board();
    const sheet = document.querySelector(selector);
    const box = sheet?.querySelector(".frame-sheet-box");
    const line = document.querySelector(".board-saveline");
    if (sheet === null || box === null || line === null) {
      return { open: false };
    }
    const r = box.getBoundingClientRect();
    const lineTop = line.getBoundingClientRect().top;
    const page = sheet.querySelector(".stage-page:not([hidden])");
    const small = [...sheet.querySelectorAll("button")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const b = el.getBoundingClientRect();
        return {
          name: el.className,
          w: b.width / board.scale,
          h: b.height / board.scale,
        };
      })
      .filter((b) => b.w < 47.5 || b.h < 47.5);
    const cut = [
      ...sheet.querySelectorAll(
        ".mine-key-face, .mine-key-small, .stage-total, .stage-part-name, .stage-part-moves",
      ),
    ]
      .filter(
        (el) =>
          el.getClientRects().length > 0 && el.scrollWidth > el.clientWidth + 1,
      )
      .map((el) => el.className);
    return {
      open: !sheet.hidden,
      inside: r.top >= board.top - 0.5 && r.bottom <= lineTop + 0.5,
      machines: page?.querySelectorAll("[data-machine]").length ?? 0,
      small,
      cut,
      words: sheet.textContent ?? "",
    };
  }, selector);
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  for (const { name, save } of SAVES) {
    section(`${label} slice frame ${name}`, async () => {
      const { page, close } = await openScreen(size, save(), {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
      });
      try {
        await page.waitForSelector(".frame-next-line");
        const at = `${label} slice frame ${name}:`;
        check(await noScroll(page), `${at} the page does not scroll`);
        for (const site of ["mine", "city"]) {
          await tap(page, `.frame-site[data-site="${site}"]`);
          const facts = await frameFacts(page);
          await shot(page, `slice-frame-${name}-${site}-${label}`);
          check(
            stacked(facts),
            `${at} ${site}: the order strip, the top row, the ground, Next and the site bar stack above the save line`,
          );
          if (site === "mine") {
            check(
              mineFits(facts),
              `${at} mine: the keys and the stage rows sit under the gallery and the line under it (${JSON.stringify(facts.mine)})`,
            );
          } else {
            check(
              cityFits(facts),
              `${at} city: the plate on top, the tags over the card at the foot, and room for the Light Tower between (${JSON.stringify(facts.city)})`,
            );
          }
          check(
            facts.hires.length === 1 &&
              facts.hires[0].split(" ").includes("frame-top"),
            `${at} ${site}: one hire key, in the top row (${facts.hires.join(", ")})`,
          );
          check(
            facts.small.length === 0,
            `${at} ${site}: every key is at least 48px (${JSON.stringify(facts.small)})`,
          );
          check(
            facts.cut.length === 0,
            `${at} ${site}: no word in the frame is cut (${facts.cut.join(", ")})`,
          );
          check(
            !/\bhands?\b|by hand/i.test(facts.words),
            `${at} ${site}: no "hands" and no "by hand"`,
          );
          const close = await keyGaps(page, FRAME_KEYS);
          check(
            close.length === 0,
            `${at} ${site}: every key stands at least 8px from the next (${close.join("; ")})`,
          );
        }
        await tap(page, '.frame-site[data-site="mine"]');
        for (const stage of ["face", "haul", "lift"]) {
          await tap(
            page,
            `.mine-stage[data-stage="${stage}"] .mine-stage-info`,
          );
          const list = await stageSheetFacts(page);
          await shot(page, `slice-stage-${stage}-${name}-${label}`);
          check(
            list.open && list.inside && list.machines === STAGE_MACHINES[stage],
            `${at} ${stage}'s list opens above the save line with its ${String(STAGE_MACHINES[stage])} machines (${String(list.machines)})`,
          );
          check(
            list.small.length === 0,
            `${at} ${stage}'s list: every key is at least 48px (${JSON.stringify(list.small)})`,
          );
          check(
            list.cut.length === 0,
            `${at} ${stage}'s list: no key's words are cut (${list.cut.join(", ")})`,
          );
          const listClose = await keyGaps(page, ".stage-sheet:not([hidden])");
          check(
            listClose.length === 0,
            `${at} ${stage}'s list: every key stands at least 8px from the next (${listClose.join("; ")})`,
          );
          check(
            !/\bhands?\b|by hand|bottleneck|limit|best buy/i.test(list.words),
            `${at} ${stage}'s list: no "hands", and no limit or best buy named`,
          );
          check(
            await noScroll(page),
            `${at} ${stage}'s list does not scroll the page`,
          );
          await tap(page, ".stage-sheet .frame-sheet-close");
        }
        await tap(page, ".frame-workers");
        const workforce = await stageSheetFacts(
          page,
          ".frame-sheet:not(.stage-sheet)",
        );
        check(
          workforce.small.length === 0 && workforce.cut.length === 0,
          `${at} the workforce: every key is at least 48px, and no key's words are cut (${JSON.stringify([workforce.small, workforce.cut])})`,
        );
        const sheetClose = await keyGaps(
          page,
          ".frame-sheet:not(.stage-sheet):not([hidden])",
        );
        check(
          sheetClose.length === 0,
          `${at} the workforce: every key stands at least 8px from the next (${sheetClose.join("; ")})`,
        );
        const sheet = await sheetFacts(page);
        await shot(page, `slice-workforce-${name}-${label}`);
        check(
          sheet.open && sheet.inside && sheet.rows === jobsOf(name),
          `${at} the workforce opens above the save line with its ${String(jobsOf(name))} jobs`,
        );
        check(
          await noScroll(page),
          `${at} the workforce does not scroll the page`,
        );
        if (name === "ordered") {
          await tap(
            page,
            '.frame-sheet .frame-step[data-job="drilling"][data-way="place"]',
          );
          const after = await sheetFacts(page);
          check(
            after.note ===
              "No free worker. Hire one, or take one off another job.",
            `${at} a + with no free worker says where one comes from`,
          );
        }
      } finally {
        await close();
      }
    });
  }
}

/**
 * The card over the frame in board px: shown, its kind, its box inside the
 * board and above the save line, its words all in view (nothing cut, nothing
 * scrolled away), and its key's size.
 */
async function cardFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const card = document.querySelector(".frame-card");
    const box = card?.querySelector(".frame-card-box");
    const body = card?.querySelector(".frame-card-body");
    const key = card?.querySelector(".frame-card-key");
    const line = document.querySelector(".board-saveline");
    if (card === null || box === null || body === null || key === null) {
      return { shown: false };
    }
    const r = box.getBoundingClientRect();
    const k = key.getBoundingClientRect();
    const cut = [
      ...card.querySelectorAll(
        ".frame-card-title, .frame-card-line, .frame-card-labels span, .frame-card-key, .frame-card-mark, .frame-card-yard",
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
    return {
      shown: !card.hidden,
      kind: card.dataset.card,
      inside:
        r.top >= board.top - 0.5 &&
        line !== null &&
        r.bottom <= line.getBoundingClientRect().top + 0.5,
      allInView: body.scrollHeight <= body.clientHeight + 1,
      key: { w: k.width / board.scale, h: k.height / board.scale },
      cut,
      words: card.textContent ?? "",
    };
  });
}

/** One card's checks: in view above the save line, a fat key, every word whole. */
function checkCard(facts, at, kind) {
  check(
    facts.shown && facts.kind === kind,
    `${at} the ${kind} card is up (${String(facts.kind)})`,
  );
  check(facts.inside, `${at} the ${kind} card sits above the save line`);
  check(facts.allInView, `${at} every line of the ${kind} card is in view`);
  check(
    facts.key.w >= 47.5 && facts.key.h >= 47.5,
    `${at} the ${kind} card's key is at least 48px (${JSON.stringify(facts.key)})`,
  );
  check(
    facts.cut.length === 0,
    `${at} no word on the ${kind} card is cut (${facts.cut.join(", ")})`,
  );
  check(
    !/\bhands?\b|by hand|bottleneck|\blimit|best buy/i.test(facts.words),
    `${at} the ${kind} card names no hands, no bottleneck, no limit and no best buy`,
  );
}

/**
 * The night saves, and the card behind each night's report: the Light
 * Tower's roof opens the refinery and trucks (#672, #818), the Warehouse's
 * doubles stockyard capacity (#682, #818), the Foundry's opens Crystal Caves
 * and the factory (#780), the Research Lab's opens Research (#780, #786),
 * and the Rail Depot's is the end of Slice 2 (#786).
 */
const NIGHTS = [
  { name: "night", save: () => sliceNightSave(Date.now()) },
  {
    name: "roof",
    save: () => sliceRoofSave(Date.now()),
    building: "The Light Tower",
    behind: "opens",
    says: (words) =>
      words.includes("New site: the refinery.") &&
      words.includes("Opens trucks in Transport, for brick.") &&
      !words.includes("later update"),
  },
  {
    name: "warehouse roof",
    save: () => sliceWarehouseRoofSave(Date.now()),
    building: "The Warehouse",
    behind: "built",
    says: (words) =>
      words.includes("Stockyard capacity ×2.") &&
      !words.includes("Opens trucks.") &&
      !words.includes("later update"),
  },
  {
    name: "foundry roof",
    save: () => sliceFoundryRoofSave(Date.now()),
    building: "The Foundry",
    behind: "built",
    says: (words) =>
      words.includes("Opens Crystal Caves and the factory.") &&
      !words.includes("later update"),
  },
  {
    name: "research lab roof",
    save: () => sliceResearchLabRoofSave(Date.now()),
    building: "The Research Lab",
    behind: "built",
    says: (words) =>
      words.includes("Opens Research.") && !words.includes("later update"),
  },
  {
    name: "rail depot roof",
    save: () => sliceRailDepotRoofSave(Date.now()),
    building: "The Rail Depot",
    behind: "end",
    says: (words) => words.includes("later update"),
  },
];

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  for (const { name, save, building, behind, says } of NIGHTS) {
    section(`${label} slice frame ${name}`, async () => {
      const { page, close } = await openScreen(size, save(), {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
      });
      try {
        await page.waitForSelector(".frame-card:not([hidden])");
        const at = `${label} slice frame ${name}:`;
        const report = await cardFacts(page);
        const shotName = name.replaceAll(" ", "-");
        await shot(page, `slice-card-report-${shotName}-${label}`);
        checkCard(report, at, "report");
        check(
          await noScroll(page),
          `${at} the report does not scroll the page`,
        );
        if (building !== undefined) {
          check(
            report.words.includes(`${building}: operational.`),
            `${at} the report says ${building} is operational`,
          );
        }
        await tap(page, ".frame-card-key");
        const after = await cardFacts(page);
        if (behind !== undefined) {
          await shot(page, `slice-card-${behind}-${shotName}-${label}`);
          checkCard(after, at, behind);
          check(
            says(after.words),
            `${at} the ${behind} card says what is live, and promises nothing more`,
          );
          check(
            await noScroll(page),
            `${at} the ${behind} card does not scroll the page`,
          );
          await tap(page, ".frame-card-key");
          check(
            !(await cardFacts(page)).shown,
            `${at} Continue closes the ${behind} card`,
          );
          if (behind === "opens") {
            check(
              await page.$eval(
                '.frame-site[data-site="refinery"]',
                (el) => el.getClientRects().length > 0,
              ),
              `${at} the refinery's tab is in the site bar`,
            );
          }
        } else {
          check(
            !after.shown,
            `${at} Resume closes the report, and no card follows`,
          );
        }
      } finally {
        await close();
      }
    });
  }
}

/**
 * The open Ledger on the frame (#708), in board px: its box between the top
 * and the save line, every shown key at least 48px, no row's or plate's
 * words cut, and its words.
 */
async function ledgerFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const sheet = document.querySelector(
      '.board-sheet[data-sheet="ledger"].is-open',
    );
    const line = document.querySelector(".board-saveline");
    if (sheet === null || line === null) {
      return { open: false };
    }
    const r = sheet.getBoundingClientRect();
    const shown = (el) =>
      el.getClientRects().length > 0 && el.closest("[hidden]") === null;
    const small = [...sheet.querySelectorAll("button")]
      .filter(shown)
      .map((el) => {
        const b = el.getBoundingClientRect();
        return {
          name: el.className,
          w: b.width / board.scale,
          h: b.height / board.scale,
        };
      })
      .filter((b) => b.w < 47.5 || b.h < 47.5);
    const cut = [
      ...sheet.querySelectorAll(
        ".board-row-name, .board-row-info, .board-platebtn-text, .ledger-page-title, .ledger-page-line",
      ),
    ]
      .filter(shown)
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
    const words = sheet.innerText.replace(/\s+/g, " ");
    return {
      open: true,
      inside:
        r.top >= board.top - 0.5 &&
        r.bottom <= line.getBoundingClientRect().top + 0.5,
      small,
      cut,
      words,
    };
  });
}

function checkLedger(facts, at, what) {
  check(facts.open, `${at} ${what}: the Ledger is open`);
  check(facts.inside, `${at} ${what}: the Ledger sits above the save line`);
  check(
    facts.small.length === 0,
    `${at} ${what}: every key in the Ledger is at least 48px (${JSON.stringify(facts.small)})`,
  );
  check(
    facts.cut.length === 0,
    `${at} ${what}: no word in the Ledger is cut (${facts.cut.join(", ")})`,
  );
  check(
    !/Infinity|NaN|\bdeep\b|stones left|relic|pocket|mountain|\bface\b|\bhands?\b/i.test(
      facts.words,
    ),
    `${at} ${what}: no depth, relic, mountain, face or hands (${facts.words})`,
  );
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  section(`${label} slice frame ledger`, async () => {
    const { page, close } = await openScreen(size, sliceBusySave(Date.now()), {
      search: "?memorySave=1",
      seedKey: DEV_BACKUP_KEY,
    });
    try {
      await page.waitForSelector(".frame-next-line");
      const at = `${label} slice frame ledger:`;
      await tap(page, ".frame-key");
      await page.waitForSelector(".board-sheet.is-open .board-sheet-back");
      // The slide up takes six steps of 40ms.
      await new Promise((resolve) => setTimeout(resolve, 400));
      const list = await ledgerFacts(page);
      await shot(page, `slice-ledger-${label}`);
      checkLedger(list, at, "the list");
      check(
        list.words.includes("stone in the stockpile"),
        `${at} the list reads the stockpile (${list.words})`,
      );
      check(await noScroll(page), `${at} the Ledger does not scroll the page`);
      await tap(page, ".ledger-start-over");
      await page.waitForSelector(".ledger-start-over-page");
      const ask = await ledgerFacts(page);
      await shot(page, `slice-ledger-start-over-${label}`);
      checkLedger(ask, at, "Start over");
      check(await noScroll(page), `${at} Start over does not scroll the page`);
      await tap(page, ".ledger-keep");
      await tap(page, ".ledger-saved-copies");
      await page.waitForSelector(".saved-copies:not([hidden])");
      // The face rises from the save line in six steps of 40ms.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await shot(page, `slice-ledger-saved-copies-${label}`);
      const copies = await page.evaluate(() => {
        const card = document.querySelector(".saved-copies .board-card-face");
        const line = document.querySelector(".board-saveline");
        const r = card?.getBoundingClientRect();
        return (
          r !== undefined &&
          line !== null &&
          r.bottom <= line.getBoundingClientRect().top + 0.5
        );
      });
      check(copies, `${at} Saved copies sits above the save line`);
      check(
        await noScroll(page),
        `${at} Saved copies does not scroll the page`,
      );
    } finally {
      await close();
    }
  });
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  section(`${label} slice frame start`, async () => {
    const { page, close } = await openScreen(size, sliceStartSave(Date.now()), {
      search: "?memorySave=1",
      seedKey: DEV_BACKUP_KEY,
    });
    try {
      await page.waitForSelector(".frame-card:not([hidden])");
      const at = `${label} slice frame start:`;
      const first = await cardFacts(page);
      await shot(page, `slice-card-first-${label}`);
      checkCard(first, at, "first");
      check(
        await noScroll(page),
        `${at} the first card does not scroll the page`,
      );
      await tap(page, ".frame-card-key");
      check(!(await cardFacts(page)).shown, `${at} Start closes the card`);
      await tap(page, '.frame-site[data-site="mine"]');
      const facts = await frameFacts(page);
      await shot(page, `slice-frame-start-mine-${label}`);
      check(
        mineFits(facts),
        `${at} mine: the keys and the stage rows sit under the gallery, every row's words inside it (${JSON.stringify(facts.mine)})`,
      );
      const piles = facts.mine?.piles ?? [];
      check(
        piles.length === 3 &&
          /^Drilled rock: \d+ of \d+$/.test(piles[0] ?? "") &&
          /^Rock at the shaft: \d+ of \d+$/.test(piles[1] ?? "") &&
          /^Pithead rock → Stone: \d+ of \d+$/.test(piles[2] ?? ""),
        `${at} mine: drilling, haulage and hoisting each say their pile (${JSON.stringify(piles)})`,
      );
      const feeds = await page.evaluate(() => {
        const el = document.querySelector(".mine-level-feeds");
        const rate = document.querySelector(".mine-level-rate");
        return {
          shown: el !== null && !el.hidden,
          text: el?.textContent ?? "",
          cut: el !== null && el.scrollWidth > el.clientWidth + 1,
          rate: rate?.textContent ?? "",
        };
      });
      check(
        feeds.shown &&
          !feeds.cut &&
          feeds.text === "Raw rock → Stone (1 rock → 1 stone at Stockyard)" &&
          feeds.rate.endsWith(" rock/s"),
        `${at} mine: Topsoil plate connects raw rock to Stone without clipping (${JSON.stringify(feeds)})`,
      );
      check(
        facts.small.length === 0,
        `${at} mine: every key is at least 48px (${JSON.stringify(facts.small)})`,
      );
      check(
        facts.cut.length === 0,
        `${at} mine: no word in the frame is cut (${facts.cut.join(", ")})`,
      );
      check(await noScroll(page), `${at} the mine does not scroll the page`);
      // No free worker: a builder's + says so, clear of the plots' names (#715).
      await tap(page, '.frame-site[data-site="city"]');
      await tap(
        page,
        '.city .frame-step[data-job="building"][data-way="place"]',
      );
      const note = await cityNoteFacts(page);
      await shot(page, `slice-city-note-${label}`);
      check(
        note.shown && note.over.length === 0,
        `${at} city: the no-free-worker note is up and covers no plot's name (${JSON.stringify(note)})`,
      );
    } finally {
      await close();
    }
  });
}

/**
 * The global Transport sheet's controls row (#754, #768, #769): each shown
 * key's and the trucks' hint's box in board px, the hint's words, and whether
 * any of them is cut.
 */
async function truckRowFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const row = document.querySelector(".transport-controls");
    const cells = [...(row?.children ?? [])]
      .filter(
        (el) =>
          el.getClientRects().length > 0 &&
          !el.classList.contains("transport-driver-count"),
      )
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          name: el.dataset.vehicle ?? el.dataset.way ?? el.className,
          button: el.tagName === "BUTTON",
          t: (r.top - board.top) / board.scale,
          l: (r.left - board.left) / board.scale,
          w: r.width / board.scale,
          h: r.height / board.scale,
          cut:
            el.scrollWidth > el.clientWidth + 1 ||
            el.scrollHeight > el.clientHeight + 1,
        };
      });
    const hint = document.querySelector(".transport-hint");
    return {
      cells,
      hint: hint === null || hint.hidden ? undefined : (hint.textContent ?? ""),
    };
  });
}

/** Every cell of the row on one line, at least 48px, none cut, in this order. */
function truckRowFits(facts, names) {
  const { cells } = facts;
  return (
    cells.length === names.length &&
    cells.every(
      (cell, at) =>
        cell.name.split(" ").includes(names[at]) &&
        Math.abs(cell.t - cells[0].t) < 0.5 &&
        cell.w >= 47.5 &&
        cell.h >= 47.5 &&
        !cell.cut,
    )
  );
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  // Part 3 (#754, #769): the truck key beside the wagon's in the Transport sheet, and before it the hint.
  section(`${label} slice transport trucks`, async () => {
    const rows = [
      {
        name: "key",
        save: sliceWarehouseTrucksSave(Date.now()),
        cells: ["free", "place", "horseWagon", "truck"],
        hint: undefined,
      },
      {
        name: "hint",
        save: sliceStructureSave(Date.now()),
        cells: ["free", "place", "horseWagon", "transport-hint"],
        hint: "Trucks: after the Light Tower",
      },
    ];
    for (const row of rows) {
      const { page, close } = await openScreen(size, row.save, {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
      });
      try {
        await page.waitForSelector(".frame-next-line");
        await tap(page, ".frame-transport");
        await page.waitForSelector(".transport-sheet:not([hidden])");
        const at = `${label} slice transport trucks ${row.name}:`;
        const facts = await truckRowFacts(page);
        const sheet = await transportSheetFacts(page);
        await shot(page, `slice-transport-trucks-${row.name}-${label}`);
        check(
          truckRowFits(facts, row.cells),
          `${at} − + wagon and the ${row.name} on one row, each at least 48px and none cut (${JSON.stringify(facts.cells)})`,
        );
        check(
          facts.hint === row.hint,
          `${at} the hint reads ${JSON.stringify(row.hint)} (${JSON.stringify(facts.hint)})`,
        );
        check(
          facts.cells.every(
            (cell) => cell.button !== (cell.name === "transport-hint"),
          ),
          `${at} every cell but the hint is a key`,
        );
        check(
          sheet.open &&
            sheet.inside &&
            sheet.small.length === 0 &&
            sheet.cut.length === 0,
          `${at} Transport sheet fits above the save line, keys >= 48px, none cut (${JSON.stringify(sheet)})`,
        );
        const close8 = await keyGaps(page, ".transport-sheet:not([hidden])");
        check(
          close8.length === 0,
          `${at} every key stands at least 8px from the next (${close8.join("; ")})`,
        );
        check(await noScroll(page), `${at} the page does not scroll`);
      } finally {
        await close();
      }
    }
  });
}

/** The city's no-free-worker note: whether it is up, and the plot names it covers. */
async function cityNoteFacts(page) {
  return page.evaluate(() => {
    const note = document.querySelector(".city-note");
    const box = note?.getBoundingClientRect();
    const shown = note !== null && !note.hasAttribute("hidden");
    const over = [...document.querySelectorAll(".city-tag")]
      .filter((tag) => {
        const r = tag.getBoundingClientRect();
        return (
          box !== undefined &&
          r.left < box.right &&
          r.right > box.left &&
          r.top < box.bottom &&
          r.bottom > box.top
        );
      })
      .map((tag) => tag.textContent ?? "");
    return { shown, over };
  });
}

/**
 * The refinery in board px (#671, #824): its bounded hall, its panel (stacked
 * uniform full-width maker rows and compact stockyard expand footer) inside it,
 * every shown key's size, the words that must stay whole, and its words.
 */
async function refineryFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const px = (el) => {
      const r = el.getBoundingClientRect();
      return {
        t: (r.top - board.top) / board.scale,
        b: (r.bottom - board.top) / board.scale,
        l: (r.left - board.left) / board.scale,
        r: (r.right - board.left) / board.scale,
        w: r.width / board.scale,
        h: r.height / board.scale,
      };
    };
    const shown = (el) =>
      el.getClientRects().length > 0 && el.closest("[hidden]") === null;
    const scene = document.querySelector(".refinery:not([hidden])");
    const hall = scene?.querySelector(".refinery-hall");
    const plates = [...(scene?.querySelectorAll(".refinery-plate") ?? [])].map(
      (el) => ({
        name: el.querySelector(".mine-stage-name")?.textContent ?? "",
        buffers: [...el.querySelectorAll(".maker-buf")].filter(shown).length,
        ...px(el),
      }),
    );
    const stale = [
      ...(scene?.querySelectorAll(
        ".refinery-in, .refinery-bypass, .refinery-bay, .refinery-yard-canvas",
      ) ?? []),
    ].length;
    const panel = scene?.querySelector(".refinery-panel");
    const small = [...(scene?.querySelectorAll("button") ?? [])]
      .filter(shown)
      .map((el) => ({ name: el.className, ...px(el) }))
      .filter((b) => b.w < 47.5 || b.h < 47.5);
    const cut = [
      ...document.querySelectorAll(
        ".frame-pile-words, .frame-pile-room, .refinery:not([hidden]) :is(.refinery-recipe, .refinery-plate-head, .refinery-machines, .maker-buf-label, .maker-buf-text, .mine-key-face, .mine-key-small, .refinery-expand-words b, .refinery-expand-words small)",
      ),
    ]
      .filter(shown)
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
    const hires = [
      ...(document.querySelector(".frame")?.querySelectorAll("button") ?? []),
    ].filter((el) =>
      /^Hire\b/.test(el.getAttribute("aria-label") ?? el.textContent ?? ""),
    );
    return {
      scene: scene === null ? undefined : px(scene),
      hall: hall === null || hall === undefined ? undefined : px(hall),
      panel: panel === null || panel === undefined ? undefined : px(panel),
      plates,
      stale,
      piles: [
        ...document.querySelectorAll(".frame-top.two-piles .frame-pile"),
      ].filter(shown).length,
      small,
      cut,
      hires: hires.map((el) => el.parentElement?.className ?? ""),
      words: scene?.textContent ?? "",
    };
  });
}

/** What the refinery has to meet at any size, with 1, 2, or 3 uniform rows (#824). */
async function checkRefinery(page, at, facts) {
  check(await noScroll(page), `${at} the page does not scroll`);
  check(
    facts.scene !== undefined &&
      facts.hall !== undefined &&
      facts.panel !== undefined &&
      facts.hall.t >= facts.scene.t - 0.5 &&
      facts.hall.h >= 86 &&
      facts.hall.b <= facts.panel.t + 0.5 &&
      facts.panel.b <= facts.scene.b + 0.5,
    `${at} the bounded hall sits strictly above the plates and expand footer inside the refinery (${JSON.stringify([facts.scene, facts.hall, facts.panel])})`,
  );
  check(
    facts.stale === 0,
    `${at} no floating labels, Slice 1 bypass chute, or duplicate stockyard bays (${String(facts.stale)})`,
  );
  check(
    facts.hires.length === 1 && facts.hires[0].split(" ").includes("frame-top"),
    `${at} one hire key, in the top row (${facts.hires.join(", ")})`,
  );
  check(
    facts.small.length === 0,
    `${at} every key is at least 48px (${JSON.stringify(facts.small)})`,
  );
  check(
    facts.cut.length === 0,
    `${at} no word is cut (${facts.cut.join(", ")})`,
  );
  check(
    !/\bhands?\b|by hand|bottleneck|\blimit|best buy|\bface\b/i.test(
      facts.words,
    ),
    `${at} no hands, no face, and no bottleneck, limit or best buy named`,
  );
  const near = await keyGaps(page, FRAME_KEYS);
  check(
    near.length === 0,
    `${at} every key stands at least 8px from the next (${near.join("; ")})`,
  );
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  section(`${label} slice refinery`, async () => {
    const { page, close } = await openScreen(
      size,
      sliceRefinerySave(Date.now()),
      { search: "?memorySave=1", seedKey: DEV_BACKUP_KEY },
    );
    try {
      await page.waitForSelector('.frame-site[data-site="refinery"]');
      await tap(page, '.frame-site[data-site="refinery"]');
      const at = `${label} slice refinery:`;
      const facts = await refineryFacts(page);
      await shot(page, `slice-refinery-${label}`);
      await checkRefinery(page, at, facts);
      check(
        facts.piles === 2,
        `${at} the top row shows the two stockpiles (${String(facts.piles)})`,
      );
      check(
        facts.plates.length === 1 && facts.plates[0].name === "Kilns",
        `${at} the kilns' plate alone (${JSON.stringify(facts.plates)})`,
      );
    } finally {
      await close();
    }
  });

  // Part 3 (#754): the saws' plate beside the kilns', the Granite's hopper over it.
  section(`${label} slice refinery two levels`, async () => {
    const { page, close } = await openScreen(
      size,
      sliceTwoLevelsSave(Date.now()),
      { search: "?memorySave=1", seedKey: DEV_BACKUP_KEY },
    );
    try {
      await page.waitForSelector('.frame-site[data-site="refinery"]');
      await tap(page, '.frame-site[data-site="refinery"]');
      const at = `${label} slice refinery two levels:`;
      const facts = await refineryFacts(page);
      await shot(page, `slice-refinery-two-levels-${label}`);
      await checkRefinery(page, at, facts);
      const [kilns, saws] = facts.plates;
      check(
        facts.plates.length === 2 &&
          kilns.name === "Kilns" &&
          saws.name === "Saws" &&
          kilns.b <= saws.t + 0.5 &&
          Math.abs(kilns.l - saws.l) < 0.5 &&
          Math.abs(kilns.r - saws.r) < 0.5,
        `${at} the kilns' and the saws' plates stack full-width uniformly (${JSON.stringify(facts.plates)})`,
      );
      check(
        facts.scene !== undefined &&
          facts.plates.length === 2 &&
          kilns.l >= facts.scene.l - 0.5 &&
          saws.r <= facts.scene.r + 0.5 &&
          kilns.buffers === 1 &&
          saws.buffers === 1,
        `${at} both full-width plates sit inside the refinery with visual input buffers (${JSON.stringify([facts.scene, facts.plates])})`,
      );
      // The saws' good has its stockpile (#754): the top row's third.
      check(
        facts.piles === 3,
        `${at} the top row shows stone, brick and cut stone (${String(facts.piles)})`,
      );
    } finally {
      await close();
    }
  });

  section(`${label} slice refinery night`, async () => {
    const { page, close } = await openScreen(
      size,
      sliceYardFullSave(Date.now()),
      { search: "?memorySave=1", seedKey: DEV_BACKUP_KEY },
    );
    try {
      await page.waitForSelector(".frame-card:not([hidden])");
      const at = `${label} slice refinery night:`;
      const report = await cardFacts(page);
      await shot(page, `slice-card-report-yard-${label}`);
      checkCard(report, at, "report");
      check(
        report.words.includes("Stockyard full: production stopped.") &&
          /Brick full at/.test(report.words) &&
          /Stone full at/.test(report.words),
        `${at} the report says the stockyard stopped it, and when each stockpile filled`,
      );
      const yard = await page.$eval(".frame-card-yard", (el) => {
        const board = globalThis.__board();
        const r = el.getBoundingClientRect();
        return {
          shown: el.getClientRects().length > 0,
          w: r.width / board.scale,
          h: r.height / board.scale,
        };
      });
      check(
        yard.shown && yard.w >= 47.5 && yard.h >= 47.5,
        `${at} "To the stockyard" is up beside Resume, at least 48px (${JSON.stringify(yard)})`,
      );
      const near = await keyGaps(page, ".frame-card:not([hidden])");
      check(
        near.length === 0,
        `${at} the card's keys stand at least 8px apart (${near.join("; ")})`,
      );
      check(await noScroll(page), `${at} the report does not scroll the page`);
      await tap(page, ".frame-card-yard");
      const after = await cardFacts(page);
      const site = await page.$eval(".frame-scene", (el) => el.dataset.site);
      await shot(page, `slice-refinery-full-${label}`);
      check(
        !after.shown && site === "refinery",
        `${at} To the stockyard closes the report and opens the refinery (${String(site)})`,
      );
    } finally {
      await close();
    }
  });
}

/**
 * The mine with two levels in board px (#680): each level's rows and its
 * piles line under its gallery, top down, the keys, Hoisting's row and the
 * strip under them, and the mine's words.
 */
async function levelsFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const px = (el) => {
      const r = el.getBoundingClientRect();
      return {
        t: (r.top - board.top) / board.scale,
        b: (r.bottom - board.top) / board.scale,
      };
    };
    const mine = document.querySelector(".mine:not([hidden])");
    const shown = (el) => el.closest("[hidden]") === null;
    const all = (selector) =>
      [...(mine?.querySelectorAll(selector) ?? [])].filter(shown).map(px);
    const one = (selector) => {
      const found = mine?.querySelector(selector);
      return found === null || found === undefined ? undefined : px(found);
    };
    return {
      scene: mine === null ? undefined : px(mine),
      panel: one(".mine-panel"),
      rows: all(".mine-level-rows"),
      piles: all(".mine-piles"),
      strip: all(".mine-strip-cell").length,
      words: mine?.textContent ?? "",
    };
  });
}

/** The levels stack top down, each pile line under its rows, and the last above the keys. */
function levelsFit(facts) {
  const { scene, panel, rows, piles } = facts;
  if (scene === undefined || panel === undefined) {
    return false;
  }
  if (rows.length !== 2 || piles.length !== 2) {
    return false;
  }
  const order = [rows[0], piles[0], rows[1], piles[1]];
  return (
    order.every(
      (part, index) =>
        part.t >= scene.t - 0.5 &&
        (index === 0 || part.t >= order[index - 1].b - 0.5),
    ) &&
    piles[1].b <= panel.t + 0.5 &&
    panel.b <= scene.b + 0.5
  );
}

/** The machine card in board px: inside the board above the save line, and its keys. */
async function machineCardFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const card = document.querySelector(".machine-card");
    const box = card?.querySelector(".machine-card-box");
    const line = document.querySelector(".board-saveline");
    if (card === null || box === null || line === null) {
      return { open: false };
    }
    const r = box.getBoundingClientRect();
    const keys = [...card.querySelectorAll("button")].filter(
      (el) => el.getClientRects().length > 0,
    );
    return {
      open: !card.hidden,
      inside:
        r.top >= board.top - 0.5 &&
        r.bottom <= line.getBoundingClientRect().top + 0.5,
      levels: card.querySelectorAll(".machine-card-level").length,
      small: keys
        .map((el) => {
          const b = el.getBoundingClientRect();
          return {
            name: el.className,
            w: b.width / board.scale,
            h: b.height / board.scale,
          };
        })
        .filter((b) => b.w < 47.5 || b.h < 47.5),
      words: card.textContent ?? "",
    };
  });
}

/** What the mine with two levels has to meet at a size: the frame's checks, and its own. */
async function checkTwoLevels(page, at) {
  const facts = await frameFacts(page);
  const levels = await levelsFacts(page);
  check(await noScroll(page), `${at} the page does not scroll`);
  check(
    stacked(facts),
    `${at} the order strip, the top row, the ground, Next and the site bar stack above the save line`,
  );
  check(
    levelsFit(levels),
    `${at} each level's rows and piles sit on it, top down, above the keys (${JSON.stringify(levels)})`,
  );
  check(
    levels.strip === 3,
    `${at} the strip has the Topsoil, the Granite and both in turn (${String(levels.strip)})`,
  );
  check(
    facts.mine !== undefined && facts.mine.spill.length === 0,
    `${at} every row's words stay inside it (${JSON.stringify(facts.mine?.spill)})`,
  );
  check(
    facts.small.length === 0,
    `${at} every key is at least 48px (${JSON.stringify(facts.small)})`,
  );
  check(
    facts.cut.length === 0,
    `${at} no word in the frame is cut (${facts.cut.join(", ")})`,
  );
  check(
    !/\bhands?\b|by hand|bottleneck|\blimit|best buy|\bface\b/i.test(
      levels.words,
    ),
    `${at} no hands, no face, and no bottleneck, limit or best buy named`,
  );
  const near = await keyGaps(page, FRAME_KEYS);
  check(
    near.length === 0,
    `${at} every key stands at least 8px from the next (${near.join("; ")})`,
  );
}

/** The Granite's plate and the Sink key's words that spill out of their box. */
async function gateCut(page) {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".mine:not([hidden]) :is(.mine-granite-name, .mine-granite-line, .mine-sink-title, .mine-sink-small, .mine-sink-price)",
      ),
    ]
      .filter(
        (el) =>
          el.getClientRects().length > 0 &&
          (el.scrollWidth > el.clientWidth + 1 ||
            el.scrollHeight > el.clientHeight + 1),
      )
      .map((el) => el.className),
  );
}

/** Each pile line holds no more than its room: "Rock at the shaft: 396 of 300" reads as a bug. */
function pilesOverRoom(piles) {
  const number = (text) => Number(text.replace(/,/g, ""));
  return piles.filter((line) => {
    const found = /: ([\d,.]+[KMB]?) of ([\d,.]+[KMB]?)$/.exec(line);
    return (
      found !== null &&
      !/[KMB]/.test(line) &&
      number(found[1]) > number(found[2])
    );
  });
}

/** The one-level mine with the Granite's plate and the Sink key: the frame's checks, and its own. */
async function checkGate(page, at) {
  const facts = await frameFacts(page);
  check(await noScroll(page), `${at} the page does not scroll before the Sink`);
  check(
    stacked(facts),
    `${at} the order strip, the top row, the ground, Next and the site bar stack above the save line`,
  );
  check(
    mineFits(facts),
    `${at} the mine's keys and rows sit under the gallery and the line under the Granite's plate (${JSON.stringify(facts.mine)})`,
  );
  check(
    facts.small.length === 0,
    `${at} every key is at least 48px (${JSON.stringify(facts.small)})`,
  );
  const cut = [...facts.cut, ...(await gateCut(page))];
  check(
    cut.length === 0,
    `${at} no word in the frame is cut (${cut.join(", ")})`,
  );
  const over = pilesOverRoom(facts.mine?.piles ?? []);
  check(
    over.length === 0,
    `${at} no pile holds more than its room (${over.join("; ")})`,
  );
  const mineWords = await page.$eval(".mine", (el) => el.textContent ?? "");
  check(
    !/\bhands?\b|by hand|bottleneck|\blimit|best buy|\bface\b/i.test(mineWords),
    `${at} no hands, no face, and no bottleneck, limit or best buy named`,
  );
  const near = await keyGaps(page, FRAME_KEYS);
  check(
    near.length === 0,
    `${at} every key stands at least 8px from the next (${near.join("; ")})`,
  );
}

/**
 * Taps the Sink and waits for the card that says the Granite is reached
 * (#754), which comes over the frame before the two levels are seen.
 */
async function sinkTheShaft(page) {
  await page.waitForSelector(".mine-sink:not([hidden])");
  await tap(page, ".mine-sink");
  await page.waitForSelector('.frame-card[data-card="level"]:not([hidden])');
  return cardFacts(page);
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  section(`${label} slice mine two levels`, async () => {
    const { page, close } = await openScreen(
      size,
      sliceTwoLevelsSave(Date.now()),
      {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
      },
    );
    try {
      await page.waitForSelector(".mine-levels:not([hidden])");
      const at = `${label} slice mine two levels:`;
      await shot(page, `slice-mine-two-levels-${label}`);
      await checkTwoLevels(page, at);
      // A drill's key asks which level (ruling 5).
      await tap(page, '.mine-key[data-stage="face"]');
      await page.waitForSelector(".machine-card:not([hidden])");
      const card = await machineCardFacts(page);
      await shot(page, `slice-mine-machine-card-${label}`);
      check(
        card.open && card.inside && card.levels === 2,
        `${at} the machine card opens above the save line with a key for each level (${JSON.stringify(card)})`,
      );
      check(
        card.small.length === 0,
        `${at} the machine card: every key is at least 48px (${JSON.stringify(card.small)})`,
      );
      const cardNear = await keyGaps(page, ".machine-card:not([hidden])");
      check(
        cardNear.length === 0,
        `${at} the machine card: every key stands at least 8px from the next (${cardNear.join("; ")})`,
      );
      await tap(page, ".machine-card-not-now");
      const shut = await page.$eval(".machine-card", (el) => el.hidden);
      check(shut, `${at} "Not now" closes the machine card`);
    } finally {
      await close();
    }
  });

  section(`${label} slice mine two levels from the Sink`, async () => {
    const { page, close } = await openScreen(
      size,
      sliceGraniteUnsunkSave(Date.now()),
      { search: "?memorySave=1", seedKey: DEV_BACKUP_KEY },
    );
    try {
      await page.waitForSelector(".mine-sink:not([hidden])");
      const at = `${label} slice mine two levels from the Sink:`;
      await shot(page, `slice-mine-granite-unsunk-${label}`);
      await checkGate(page, at);
      await sinkTheShaft(page);
      await tap(page, ".frame-card-key");
      await page.waitForSelector(".mine-levels:not([hidden])");
      await shot(page, `slice-mine-sunk-${label}`);
      await checkTwoLevels(page, at);
    } finally {
      await close();
    }
  });

  section(`${label} slice card granite`, async () => {
    const { page, close } = await openScreen(
      size,
      sliceGraniteUnsunkSave(Date.now()),
      { search: "?memorySave=1", seedKey: DEV_BACKUP_KEY },
    );
    try {
      const at = `${label} slice card granite:`;
      const card = await sinkTheShaft(page);
      await shot(page, `slice-card-granite-${label}`);
      checkCard(card, at, "level");
      check(
        /The Granite: reached/i.test(card.words) &&
          card.words.includes("Continue"),
        `${at} the card says the Granite is reached, with Continue`,
      );
      check(
        await noScroll(page),
        `${at} the Granite's card does not scroll the page`,
      );
      await tap(page, ".frame-card-key");
      check(!(await cardFacts(page)).shown, `${at} Continue closes the card`);
      const levels = await page.$eval(".mine-levels", (el) => !el.hidden);
      check(levels, `${at} the mine shows its two levels behind the card`);
    } finally {
      await close();
    }
  });
}

/** The global Transport sheet (#768) in board px: above save line, keys >= 48px, no cut text, runs count. */
async function transportSheetFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const sheet = document.querySelector(".transport-sheet");
    const box = sheet?.querySelector(".transport-sheet-box");
    const line = document.querySelector(".board-saveline");
    if (sheet === null || box === null || line === null) {
      return { open: false };
    }
    const shown = (el) =>
      el.getClientRects().length > 0 && el.closest("[hidden]") === null;
    const r = box.getBoundingClientRect();
    const small = [...sheet.querySelectorAll("button")]
      .filter(shown)
      .map((el) => {
        const b = el.getBoundingClientRect();
        return {
          name: el.className,
          w: b.width / board.scale,
          h: b.height / board.scale,
        };
      })
      .filter((b) => b.w < 47.5 || b.h < 47.5);
    const cut = [
      ...sheet.querySelectorAll(
        ".frame-sheet-title, .transport-drivers, .transport-rate, .transport-fleet, .transport-rule, .transport-key, .transport-hint, .transport-run-route, .transport-run-good, .transport-run-badge, .transport-run-rate, .transport-run-source, .transport-run-dest, .transport-run-share, .transport-run-ded-label, .transport-run-ded",
      ),
    ]
      .filter(shown)
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
    const runs = [...sheet.querySelectorAll(".transport-run")].filter(shown);
    return {
      open: !sheet.hidden,
      inside:
        r.top >= board.top - 0.5 &&
        r.bottom <= line.getBoundingClientRect().top + 0.5,
      small,
      cut,
      runs: runs.length,
      words: sheet.textContent ?? "",
    };
  });
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  section(`${label} slice 2 part 1 frame transport city`, async () => {
    const { page, close } = await openScreen(
      size,
      slice2Part1Save(Date.now()),
      {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
      },
    );
    try {
      await page.waitForSelector(".mine-levels:not([hidden])");
      const at = `${label} slice 2 part 1:`;
      await shot(page, `slice2-p1-mine-${label}`);
      await checkTwoLevels(page, `${at} mine`);

      const topInfo = await page.evaluate(() => {
        const chip = document.querySelector(".frame-transport");
        const lamp = chip?.querySelector(".frame-lamp");
        const factoryTab = document.querySelector(
          '.frame-site[data-site="factory"]',
        );
        return {
          chipShown: chip !== null && !chip.hidden,
          chipText: chip?.textContent ?? "",
          lamp: lamp?.getAttribute("data-lamp"),
          factoryHidden: factoryTab?.hidden === true,
        };
      });
      check(
        topInfo.chipShown && topInfo.lamp === "amber",
        `${at} top strip shows Transport chip with amber lamp (${JSON.stringify(topInfo)})`,
      );
      check(
        topInfo.factoryHidden,
        `${at} Factory tab stays hidden before the Foundry's roof`,
      );

      // Open global Transport sheet.
      await tap(page, ".frame-transport");
      await page.waitForSelector(".transport-sheet:not([hidden])");
      await shot(page, `slice2-p1-transport-${label}`);
      const sheet = await transportSheetFacts(page);
      check(
        sheet.open && sheet.inside && sheet.runs === 5,
        `${at} Transport sheet opens above save line with 5 open runs (${JSON.stringify(sheet)})`,
      );
      check(
        await noScroll(page),
        `${at} Transport sheet does not scroll the page`,
      );
      check(
        sheet.small.length === 0,
        `${at} Transport sheet: every key is at least 48px (${JSON.stringify(sheet.small)})`,
      );
      check(
        sheet.cut.length === 0,
        `${at} Transport sheet: no word is cut (${sheet.cut.join(", ")})`,
      );
      check(
        sheet.words.includes("Mine → Stockyard") &&
          sheet.words.includes("1 rock → 1 stone") &&
          sheet.words.includes("All pitheads ") &&
          !sheet.words.toLowerCase().includes("bypass"),
        `${at} Transport sheet connects pithead rock to Stone 1:1 without bypass wording`,
      );
      const sheetNear = await keyGaps(page, ".transport-sheet:not([hidden])");
      check(
        sheetNear.length === 0,
        `${at} Transport sheet: every key stands at least 8px from the next (${sheetNear.join("; ")})`,
      );
      await tap(page, ".transport-sheet .frame-sheet-close");
      check(
        await page.$eval(".transport-sheet", (el) => el.hidden),
        `${at} Close shuts Transport sheet`,
      );

      // Switch to City: legacy in-City transport plate hidden, per-good on-site buffers shown.
      await tap(page, '.frame-site[data-site="city"]');
      await page.waitForSelector(".city:not([hidden])");
      await shot(page, `slice2-p1-city-${label}`);
      const cityFacts = await frameFacts(page);
      const cityDetail = await page.evaluate(() => {
        const plate = document.querySelector(".city-plate");
        const sites = [...document.querySelectorAll(".city-bar-site")]
          .filter((el) => !el.hidden)
          .map((el) => el.textContent ?? "");
        const crew =
          document.querySelector(".city-crew-line")?.textContent ?? "";
        return { plateHidden: plate?.hidden === true, sites, crew };
      });
      check(await noScroll(page), `${at} City does not scroll`);
      check(stacked(cityFacts), `${at} City frame rows stack above save line`);
      check(
        cityDetail.plateHidden,
        `${at} legacy in-City transport plate is hidden`,
      );
      check(
        cityDetail.sites.length === 2 &&
          cityDetail.sites.every((s) => /\/\d+ on site$/.test(s)),
        `${at} City project bars show per-good on-site buffers (${JSON.stringify(cityDetail.sites)})`,
      );
      check(
        !cityDetail.crew.includes("on site"),
        `${at} City builders row omits legacy shared on-site total (${cityDetail.crew})`,
      );
      check(
        cityFacts.small.length === 0,
        `${at} City: every key is at least 48px (${JSON.stringify(cityFacts.small)})`,
      );
      check(
        cityFacts.cut.length === 0,
        `${at} City: no word is cut (${cityFacts.cut.join(", ")})`,
      );
      const cityNear = await keyGaps(page, FRAME_KEYS);
      check(
        cityNear.length === 0,
        `${at} City: every key stands at least 8px from the next (${cityNear.join("; ")})`,
      );
    } finally {
      await close();
    }
  });

  section(`${label} slice 2 part 1 pithead full stall`, async () => {
    const { page, close } = await openScreen(
      size,
      slice2Part1PitheadFullSave(Date.now()),
      {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
        stopClock: true,
      },
    );
    try {
      await page.waitForSelector(".mine-levels:not([hidden])");
      const at = `${label} slice 2 part 1 pithead full:`;
      await shot(page, `slice2-p1-pithead-full-${label}`);
      await checkTwoLevels(page, at);
      const stall = await page.evaluate(() => {
        const pile = document.querySelector(".mine-hoisting .mine-stage-pile");
        return {
          text: pile?.textContent ?? "",
          full: pile?.classList.contains("full") === true,
        };
      });
      check(
        stall.full &&
          stall.text.includes("Granite pithead") &&
          stall.text.includes("(full)"),
        `${at} Hoisting row flags Granite pithead full stall (${JSON.stringify(stall)})`,
      );
    } finally {
      await close();
    }
  });
}

/**
 * Three-level mine layout fit check (#779): each level's rows and its pile line
 * fit cleanly above the panel, with every pile line strictly below its haulage
 * row and strictly above the next level's row (no overlap, clear visual gap).
 */
function threeLevelsFit(facts) {
  const { scene, panel, rows, piles } = facts;
  if (scene === undefined || panel === undefined) {
    return false;
  }
  if (rows.length !== 3 || piles.length !== 3) {
    return false;
  }
  const MIN_PILE_GAP = 2;
  return (
    rows[0].t >= scene.t - 0.5 &&
    [0, 1, 2].every((i) => piles[i].t >= rows[i].b + 1) &&
    [0, 1].every((i) => rows[i + 1].t >= piles[i].b + MIN_PILE_GAP) &&
    panel.t >= piles[2].b + MIN_PILE_GAP &&
    panel.b <= scene.b + 0.5
  );
}

/** Measures each level's pile line clearance against its haulage row and the next row / panel. */
async function minePileClearance(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const mine = document.querySelector(".mine:not([hidden])");
    const shown = (el) => el.closest("[hidden]") === null;
    const rows = [...(mine?.querySelectorAll(".mine-level-rows") ?? [])]
      .filter(shown)
      .map((el) => el.getBoundingClientRect());
    const piles = [...(mine?.querySelectorAll(".mine-piles") ?? [])]
      .filter(shown)
      .map((el) => ({
        rect: el.getBoundingClientRect(),
        clipped:
          el.scrollWidth > el.clientWidth + 1 ||
          el.scrollHeight > el.clientHeight + 1,
        text: el.textContent ?? "",
      }));
    const panel = mine?.querySelector(".mine-panel")?.getBoundingClientRect();
    if (rows.length !== 3 || piles.length !== 3 || panel === undefined) {
      return { ok: false, gaps: [] };
    }
    const gaps = [0, 1, 2].map((i) => {
      const nextTop = i < 2 ? rows[i + 1].top : panel.top;
      return {
        above:
          Math.round(
            ((piles[i].rect.top - rows[i].bottom) / board.scale) * 10,
          ) / 10,
        below:
          Math.round(((nextTop - piles[i].rect.bottom) / board.scale) * 10) /
          10,
        clipped: piles[i].clipped,
        hasText:
          piles[i].text.includes("Rock at the shaft:") &&
          piles[i].text.includes("Drilled rock:"),
      };
    });
    return {
      ok: gaps.every(
        (g) => g.above >= 1 && g.below >= 2 && !g.clipped && g.hasText,
      ),
      gaps,
    };
  });
}

/** Factory screen measurements in board px (#779). */
async function factoryFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const px = (el) => {
      const r = el.getBoundingClientRect();
      return {
        t: (r.top - board.top) / board.scale,
        b: (r.bottom - board.top) / board.scale,
        l: (r.left - board.left) / board.scale,
        r: (r.right - board.left) / board.scale,
        w: r.width / board.scale,
        h: r.height / board.scale,
      };
    };
    const shown = (el) =>
      el.getClientRects().length > 0 && el.closest("[hidden]") === null;
    const scene = document.querySelector(".factory:not([hidden])");
    const plates = [...(scene?.querySelectorAll(".factory-plate") ?? [])].map(
      (el) => ({
        maker: el.dataset.maker ?? "",
        buffers: el.querySelectorAll(".maker-buf").length,
        icons: el.querySelectorAll(".factory-line-key .mine-key-icon").length,
        ...px(el),
      }),
    );
    const small = [...(scene?.querySelectorAll("button") ?? [])]
      .filter(shown)
      .map((el) => ({ name: el.className, ...px(el) }))
      .filter((b) => b.w < 47.5 || b.h < 47.5);
    const cut = [
      ...(scene?.querySelectorAll(
        ".factory-output-name, .factory-output-text, .factory-output-ship, .refinery-recipe, .mine-stage-head, .refinery-machines, .mine-key-face, .mine-key-small, .maker-buf-label, .maker-buf-text",
      ) ?? []),
    ]
      .filter(shown)
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
    const output = scene?.querySelector(".factory-output");
    const recipes = [
      ...(scene?.querySelectorAll(".refinery-recipe") ?? []),
    ].map((el) => el.textContent ?? "");
    return {
      scene: scene === null ? undefined : px(scene),
      output: output === null || output === undefined ? undefined : px(output),
      plates,
      recipes,
      small,
      cut,
      words: scene?.textContent ?? "",
    };
  });
}

/** Research Lab sheet measurements in board px (#779). */
async function researchSheetFacts(page) {
  return page.evaluate(() => {
    const board = globalThis.__board();
    const sheet = document.querySelector(".research-sheet");
    const box = sheet?.querySelector(".research-sheet-box");
    const line = document.querySelector(".board-saveline");
    if (sheet === null || box === null || line === null) {
      return { open: false };
    }
    const shown = (el) =>
      el.getClientRects().length > 0 && el.closest("[hidden]") === null;
    const r = box.getBoundingClientRect();
    const small = [...sheet.querySelectorAll("button")]
      .filter(shown)
      .map((el) => {
        const b = el.getBoundingClientRect();
        return {
          name: el.className,
          w: b.width / board.scale,
          h: b.height / board.scale,
        };
      })
      .filter((b) => b.w < 47.5 || b.h < 47.5);
    const cut = [
      ...sheet.querySelectorAll(
        ".frame-sheet-title, .research-sheet-counts, .research-sheet-sub, .research-card-name, .research-card-summary, .research-action, .research-good-name, .research-good-text",
      ),
    ]
      .filter(shown)
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
    return {
      open: !sheet.hidden,
      inside:
        r.top >= board.top - 0.5 &&
        r.bottom <= line.getBoundingClientRect().top + 0.5,
      cards: sheet.querySelectorAll(".research-card").length,
      delivering: sheet.querySelectorAll(
        '.research-card[data-status="delivering"]',
      ).length,
      done: sheet.querySelectorAll('.research-card[data-status="done"]').length,
      small,
      cut,
      words: sheet.textContent ?? "",
    };
  });
}

for (const size of SIZES) {
  const label = `${String(size[0])}x${String(size[1])}`;
  section(`${label} slice 2 part 2 screens`, async () => {
    const { page, close } = await openScreen(
      size,
      slice2Part2Save(Date.now()),
      {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
        stopClock: true,
      },
    );
    try {
      await page.waitForSelector(".mine-levels:not([hidden])");
      const at = `${label} slice 2 part 2:`;

      // 1. Mine: 3 levels + 4-cell hoisting strip.
      await shot(page, `slice2-p2-mine-${label}`);
      const mineFrame = await frameFacts(page);
      const mineLevels = await levelsFacts(page);
      check(await noScroll(page), `${at} mine does not scroll`);
      check(stacked(mineFrame), `${at} mine frame rows stack above save line`);
      check(
        threeLevelsFit(mineLevels),
        `${at} 3 levels and their piles fit above keys (${JSON.stringify(mineLevels)})`,
      );
      const pileClearance = await minePileClearance(page);
      check(
        pileClearance.ok,
        `${at} mine: each level's pile line sits clearly below haulage and does not overlap the next row (${JSON.stringify(pileClearance.gaps)})`,
      );
      check(
        mineLevels.strip === 4,
        `${at} hoisting strip has 4 cells (${String(mineLevels.strip)})`,
      );
      check(
        mineFrame.small.length === 0,
        `${at} mine: every key is at least 48px (${JSON.stringify(mineFrame.small)})`,
      );
      check(
        mineFrame.cut.length === 0,
        `${at} mine: no word in the frame is cut (${mineFrame.cut.join(", ")})`,
      );
      const levelNotes = await page.evaluate(() =>
        ["topsoil", "granite", "crystal"].map((lvl) => {
          const el = document.querySelector(
            `.mine-level-rows[data-level="${lvl}"] .mine-stage[data-stage="face"] .mine-stage-pile`,
          );
          return {
            lvl,
            shown: el !== null && !el.hidden,
            text: el?.textContent ?? "",
            cut: el !== null && el.scrollWidth > el.clientWidth + 1,
          };
        }),
      );
      check(
        levelNotes.every(
          (n) => n.shown && !n.cut && n.text.includes("Rock → Stone"),
        ),
        `${at} mine: every level drilling row names Stone and its maker without clipping (${JSON.stringify(levelNotes)})`,
      );
      const mineNear = await keyGaps(page, FRAME_KEYS);
      check(
        mineNear.length === 0,
        `${at} mine: every key stands at least 8px apart (${mineNear.join("; ")})`,
      );

      // 2. Refinery: bounded 3-maker hall + 3 uniform full-width plates (Kilns, Saws, Glassworks).
      await tap(page, '.frame-site[data-site="refinery"]');
      await page.waitForSelector(".refinery:not([hidden])");
      await shot(page, `slice2-p2-refinery-${label}`);
      const ref = await refineryFacts(page);
      await checkRefinery(page, `${at} refinery`, ref);
      const gwInfo = await page.evaluate(() => {
        const gw = document.querySelector(
          '.refinery-plate[data-maker="glassworks"]',
        );
        return {
          buffers: gw?.querySelectorAll(".maker-buf").length ?? 0,
          icons:
            gw?.querySelectorAll(".refinery-glassworks-key .mine-key-icon")
              .length ?? 0,
        };
      });
      const [refKilns, refSaws, refGw] = ref.plates;
      check(
        ref.plates.length === 3 &&
          refKilns.buffers === 1 &&
          refSaws.buffers === 1 &&
          gwInfo.buffers === 2 &&
          gwInfo.icons === 2 &&
          refKilns.b <= refSaws.t + 0.5 &&
          refSaws.b <= refGw.t + 0.5 &&
          Math.abs(refKilns.w - refSaws.w) < 0.5 &&
          Math.abs(refSaws.w - refGw.w) < 0.5 &&
          ref.piles === 5,
        `${at} refinery shows 3 uniform stacked plates (1/1/2 buffers), Glassworks 2-good key, 5 top piles (${JSON.stringify({ plates: ref.plates, gwInfo, piles: ref.piles })})`,
      );

      // 3. Factory: steady-flow output buffer + Parts Press (2 buffers) + Precision Assembly (3 buffers).
      await tap(page, '.frame-site[data-site="factory"]');
      await page.waitForSelector(".factory:not([hidden])");
      await shot(page, `slice2-p2-factory-${label}`);
      const fac = await factoryFacts(page);
      check(await noScroll(page), `${at} factory does not scroll`);
      check(
        fac.scene !== undefined &&
          fac.output !== undefined &&
          fac.plates.length === 2 &&
          fac.plates[0].buffers === 2 &&
          fac.plates[1].buffers === 3 &&
          fac.plates.every(
            (plate) =>
              plate.icons === 2 &&
              plate.t >= fac.scene.t - 0.5 &&
              plate.b <= fac.scene.b + 0.5,
          ),
        `${at} factory fits inside scene with 2- and 3-buffer plates and 2-good keys (${JSON.stringify(fac)})`,
      );
      check(
        fac.small.length === 0,
        `${at} factory: every key is at least 48px (${JSON.stringify(fac.small)})`,
      );
      check(
        fac.cut.length === 0,
        `${at} factory: no word is cut (${fac.cut.join(", ")})`,
      );
      check(
        !fac.words.includes("?"),
        `${at} factory: no question mark in player text`,
      );
      check(
        fac.recipes.includes("Recipe: 2 brick + 2 cut stone → 1 part") &&
          fac.recipes.includes(
            "Recipe: 2 brick + 2 cut stone + 2 glass → 3 parts",
          ),
        `${at} factory: recipe grammar uses "1 part" and "3 parts" (${JSON.stringify(fac.recipes)})`,
      );
      const facNear = await keyGaps(page, FRAME_KEYS);
      check(
        facNear.length === 0,
        `${at} factory: every key stands at least 8px apart (${facNear.join("; ")})`,
      );

      // 4. City: 5-plot skyline + Research Lab door.
      await tap(page, '.frame-site[data-site="city"]');
      await page.waitForSelector(".city:not([hidden])");
      await shot(page, `slice2-p2-city-${label}`);
      const cityFrame = await frameFacts(page);
      const cityInfo = await page.evaluate(() => {
        const board = globalThis.__board();
        const tags = [...document.querySelectorAll(".city-tag")].map((el) => {
          const r = el.getBoundingClientRect();
          return {
            text: el.textContent ?? "",
            l: (r.left - board.left) / board.scale,
            r: (r.right - board.left) / board.scale,
            t: (r.top - board.top) / board.scale,
            b: (r.bottom - board.top) / board.scale,
          };
        });
        const door = document.querySelector(".city-research-door");
        const dr = door?.getBoundingClientRect();
        return {
          tags,
          doorOpen: door !== null && !door.hidden,
          doorLamp: door
            ?.querySelector(".frame-lamp")
            ?.getAttribute("data-lamp"),
          doorH: dr === undefined ? 0 : dr.height / board.scale,
        };
      });
      check(await noScroll(page), `${at} city does not scroll`);
      check(stacked(cityFrame), `${at} city frame rows stack above save line`);
      check(
        cityInfo.tags.length === 5 &&
          cityInfo.doorOpen &&
          cityInfo.doorLamp === "amber" &&
          cityInfo.doorH >= 47.5,
        `${at} city shows 5 skyline tags and >=48px Research Lab door (${JSON.stringify(cityInfo)})`,
      );
      check(
        cityFrame.small.length === 0,
        `${at} city: every key is at least 48px (${JSON.stringify(cityFrame.small)})`,
      );
      check(
        cityFrame.cut.length === 0,
        `${at} city: no word is cut (${cityFrame.cut.join(", ")})`,
      );
      const cityNear = await keyGaps(page, FRAME_KEYS);
      check(
        cityNear.length === 0,
        `${at} city: every key stands at least 8px apart (${cityNear.join("; ")})`,
      );

      // 5. Research sheet opened from Research Lab door.
      await tap(page, ".city-research-door");
      await page.waitForSelector(".research-sheet:not([hidden])");
      await shot(page, `slice2-p2-research-sheet-${label}`);
      const sheet = await researchSheetFacts(page);
      check(await noScroll(page), `${at} research sheet does not scroll page`);
      check(
        sheet.open &&
          sheet.inside &&
          sheet.cards > 0 &&
          sheet.delivering === 1 &&
          sheet.done === 1,
        `${at} research sheet opens above save line with delivering + done cards (${JSON.stringify(sheet)})`,
      );
      check(
        sheet.small.length === 0,
        `${at} research sheet: every key is at least 48px (${JSON.stringify(sheet.small)})`,
      );
      check(
        sheet.cut.length === 0,
        `${at} research sheet: no word is cut (${sheet.cut.join(", ")})`,
      );
      check(
        !sheet.words.includes("?"),
        `${at} research sheet: no question mark in player text`,
      );
      const resNear = await keyGaps(page, ".research-sheet:not([hidden])");
      check(
        resNear.length === 0,
        `${at} research sheet: every key stands at least 8px apart (${resNear.join("; ")})`,
      );

      // 6. Workforce sheet: no old instant-buy upgrade rows (#780).
      await tap(page, ".research-sheet .frame-sheet-close");
      await tap(page, ".frame-workers");
      await page.waitForSelector(
        ".frame-sheet:not(.stage-sheet):not([hidden])",
      );
      await shot(page, `slice2-p2-workforce-${label}`);
      const wfUpgrades = await page.evaluate(() => ({
        upgradeRows: document.querySelectorAll(
          ".frame-sheet:not(.stage-sheet) [data-upgrade]",
        ).length,
        hasWorkBoots:
          document
            .querySelector(".frame-workers-own")
            ?.textContent?.includes("Work boots") === true,
      }));
      check(
        wfUpgrades.upgradeRows === 0 && !wfUpgrades.hasWorkBoots,
        `${at} workforce sheet has no old instant-buy upgrade rows (${JSON.stringify(wfUpgrades)})`,
      );
      check(await noScroll(page), `${at} workforce sheet does not scroll page`);
    } finally {
      await close();
    }
  });

  section(`${label} slice 2 part 3 screens`, async () => {
    const { page, close } = await openScreen(
      size,
      slice2Part3Save(Date.now()),
      {
        search: "?memorySave=1",
        seedKey: DEV_BACKUP_KEY,
        stopClock: true,
      },
    );
    try {
      await page.waitForSelector(".mine-levels:not([hidden])");
      const at = `${label} slice 2 part 3:`;

      // 1. Transport sheet: +Train 2-good key, Part 3 rule line, per-run −/+ steppers.
      await tap(page, ".frame-transport");
      await page.waitForSelector(".transport-sheet:not([hidden])");
      await shot(page, `slice2-p3-transport-${label}`);
      const sheet = await transportSheetFacts(page);
      const part3Sheet = await page.evaluate(() => {
        const train = document.querySelector(
          '.transport-key[data-vehicle="train"]',
        );
        const stepRows = document.querySelectorAll(
          ".transport-run .transport-run-steps",
        ).length;
        const crystalDed =
          document.querySelector(
            '.transport-run[data-run="pitCrystalToGlassworks"] .transport-run-ded',
          )?.textContent ?? "";
        const rule =
          document.querySelector(".transport-rule")?.textContent ?? "";
        return {
          trainShown: train !== null && !train.hidden,
          trainIcons: train?.querySelectorAll(".mine-key-icon").length ?? 0,
          stepRows,
          crystalDed,
          rule,
        };
      });
      check(await noScroll(page), `${at} transport sheet does not scroll page`);
      check(
        sheet.open &&
          sheet.inside &&
          part3Sheet.trainShown &&
          part3Sheet.trainIcons === 2 &&
          part3Sheet.stepRows === sheet.runs &&
          part3Sheet.crystalDed === "1" &&
          part3Sheet.rule ===
            "2 dedicated · 3 unassigned share evenly across active runs.",
        `${at} transport sheet shows +Train (2 icons), rule line, and per-run −/+ steppers (${JSON.stringify({ sheet, part3Sheet })})`,
      );
      check(
        sheet.small.length === 0,
        `${at} transport sheet: every key is at least 48px (${JSON.stringify(sheet.small)})`,
      );
      check(
        sheet.cut.length === 0,
        `${at} transport sheet: no word is cut (${sheet.cut.join(", ")})`,
      );
      const sheetNear = await keyGaps(page, ".transport-sheet:not([hidden])");
      check(
        sheetNear.length === 0,
        `${at} transport sheet: every key stands at least 8px apart (${sheetNear.join("; ")})`,
      );

      // Tap + on pitCrystalToGlassworks and confirm dedicated count climbs 1 -> 2, then − back to 1.
      await tap(
        page,
        '.transport-run[data-run="pitCrystalToGlassworks"] [data-run-way="more"]',
      );
      const afterMore = await page.$eval(
        '.transport-run[data-run="pitCrystalToGlassworks"] .transport-run-ded',
        (el) => el.textContent ?? "",
      );
      check(
        afterMore === "2",
        `${at} tapping + dedicates a vehicle (${afterMore})`,
      );
      await tap(
        page,
        '.transport-run[data-run="pitCrystalToGlassworks"] [data-run-way="less"]',
      );
      const afterLess = await page.$eval(
        '.transport-run[data-run="pitCrystalToGlassworks"] .transport-run-ded',
        (el) => el.textContent ?? "",
      );
      check(
        afterLess === "1",
        `${at} tapping − releases a dedicated vehicle (${afterLess})`,
      );

      // 2. City screen: 5-plot Rail Depot skyline, foundation line, Trains on road.
      await tap(page, ".transport-sheet .frame-sheet-close");
      await tap(page, '.frame-site[data-site="city"]');
      await page.waitForSelector(".city:not([hidden])");
      await shot(page, `slice2-p3-city-${label}`);
      const cityFrame = await frameFacts(page);
      const cityInfo = await page.evaluate(() => {
        const board = globalThis.__board();
        const tags = [...document.querySelectorAll(".city-tag")].map((el) => {
          const r = el.getBoundingClientRect();
          return {
            text: el.textContent ?? "",
            l: (r.left - board.left) / board.scale,
            r: (r.right - board.left) / board.scale,
            cut: el.scrollWidth > el.clientWidth + 1,
          };
        });
        const overlap = tags.some(
          (tag, idx) => idx > 0 && tag.l < tags[idx - 1].r - 0.5,
        );
        return {
          tags,
          overlap,
          completion:
            document.querySelector(".city-completion")?.textContent ?? "",
          bars: document.querySelectorAll(".city-bar").length,
          fivePlots:
            document.querySelector(".city")?.classList.contains("five-plots") ??
            false,
        };
      });
      check(await noScroll(page), `${at} city does not scroll`);
      check(stacked(cityFrame), `${at} city frame rows stack above save line`);
      check(
        cityInfo.tags.length === 5 &&
          cityInfo.fivePlots &&
          !cityInfo.overlap &&
          cityInfo.tags.every((t) => !t.cut) &&
          cityInfo.bars === 3 &&
          cityInfo.completion === "On foundation: Opens trains in Transport.",
        `${at} city shows 5 non-overlapping skyline tags, 3-good Rail Depot bars, and foundation line (${JSON.stringify(cityInfo)})`,
      );
      check(
        cityFrame.small.length === 0,
        `${at} city: every key is at least 48px (${JSON.stringify(cityFrame.small)})`,
      );
      check(
        cityFrame.cut.length === 0,
        `${at} city: no word is cut (${cityFrame.cut.join(", ")})`,
      );
      const cityNear = await keyGaps(page, FRAME_KEYS);
      check(
        cityNear.length === 0,
        `${at} city: every key stands at least 8px apart (${cityNear.join("; ")})`,
      );
    } finally {
      await close();
    }

    // 3. Slice 2 end card (The Rail Depot: operational) + 5-building operational skyline.
    const roof = await openScreen(size, sliceRailDepotRoofSave(Date.now()), {
      search: "?memorySave=1",
      seedKey: DEV_BACKUP_KEY,
      stopClock: true,
    });
    try {
      const at = `${label} slice 2 part 3 end card:`;
      await roof.page.waitForSelector(
        '.frame-card[data-card="report"]:not([hidden])',
      );
      await tap(roof.page, ".frame-card-key");
      await roof.page.waitForSelector(
        '.frame-card[data-card="end"]:not([hidden])',
      );
      const end = await cardFacts(roof.page);
      await shot(roof.page, `slice2-p3-end-card-${label}`);
      checkCard(end, at, "end");
      check(
        /The Rail Depot: operational/i.test(end.words) &&
          end.words.includes(
            "The city is planning its next building. It comes in a later update.",
          ) &&
          end.words.includes("Continue"),
        `${at} Slice 2 end card names The Rail Depot operational with Continue`,
      );
      check(await noScroll(roof.page), `${at} end card does not scroll page`);
      await tap(roof.page, ".frame-card-key");
      await tap(roof.page, '.frame-site[data-site="city"]');
      await roof.page.waitForSelector(".city:not([hidden])");
      await shot(roof.page, `slice2-p3-city-done-${label}`);
      const doneFrame = await frameFacts(roof.page);
      check(await noScroll(roof.page), `${at} post-roof city does not scroll`);
      check(
        doneFrame.cut.length === 0,
        `${at} post-roof city: no word is cut (${doneFrame.cut.join(", ")})`,
      );
    } finally {
      await roof.close();
    }
  });
}
