import brickUrl from "./assets/board/res-brick.png";
import { el, hide, icon, mark, setAttr, write } from "./board-dom";
import type { FrameState } from "./frame-state";
import { listenSteps, paintSteps, stepper } from "./job-steps";
import { makerInputs, type MakerId } from "./makers";
import { buildKeyFace, paintMachineKey, type KeyParts } from "./mine-site";
import type { Mountain } from "./mountain";
import {
  drawRefinery,
  loadRefinerySprites,
  paintWall,
  type RefineryLayout,
} from "./refinery-scene";
import {
  nightForecast,
  refineryView,
  type InputBufferView,
  type MakerPlate,
  type RefineryView,
  type StockyardView,
} from "./refinery-view";
import { runScene } from "./scene-paint";
import type { BuyAmount } from "./tiers";
import { NO_FREE_WORKER } from "./workforce-view";
import "./refinery.css";

/**
 * The Refinery site (#824, Layout A — Uniform rows): a bounded Refinery hall
 * canvas showing all open makers at top, stacked uniform full-width maker rows
 * (header + rate, explicit recipe, machines/staffing, visual input buffers,
 * fat −/+ worker steppers beside the buy key), and a compact Stockyard expand
 * + unattended-night forecast footer (the top frame bar already shows all 5
 * stockpiles). Purely paints `refineryView` and dispatches via `state.progress`.
 */

export type RefinerySite = {
  readonly root: HTMLElement;
  readonly paint: (mountain: Mountain, shown: boolean, now?: number) => void;
};

/** Reusable DOM parts for a single input buffer bar (Refinery makers and Factory lines, #779, #824). */
export type BufferParts = {
  readonly root: HTMLElement;
  readonly label: HTMLElement;
  readonly text: HTMLElement;
  readonly fill: HTMLElement;
};

export function buildBufferPart(buf: InputBufferView): BufferParts {
  const root = el("div", "maker-buf");
  root.dataset["input"] = buf.id;
  const top = el("div", "maker-buf-top");
  const label = el("span", "maker-buf-label", buf.label);
  const text = el("span", "maker-buf-text board-num");
  top.append(label, text);
  const track = el("span", "maker-buf-track");
  const fill = el("i", "maker-buf-fill");
  track.append(fill);
  root.append(top, track);
  return { root, label, text, fill };
}

export function paintBufferPart(
  parts: BufferParts,
  buf: InputBufferView,
): void {
  write(parts.label, buf.label);
  write(parts.text, buf.text);
  mark(parts.root, "empty", buf.empty);
  parts.fill.style.width = `${String(Math.round(buf.fill * 1000) / 10)}%`;
}

type PlateParts = {
  readonly root: HTMLElement;
  readonly recipe: HTMLElement;
  readonly standing: HTMLElement;
  readonly now: HTMLElement;
  readonly can: HTMLElement;
  readonly machines: HTMLElement;
  readonly idle: HTMLElement;
  readonly buffersWrap: HTMLElement;
  readonly buffers: readonly BufferParts[];
  readonly count: HTMLElement;
  readonly unit: HTMLElement;
  readonly minus: HTMLButtonElement;
  readonly plus: HTMLButtonElement;
  readonly key: KeyParts;
};

/** One more kiln, saw, or glassworks, on the mine's own key (a maker is bought one at a time). */
function buildKey(state: FrameState, id: MakerId): KeyParts {
  return buildKeyFace(`mine-key refinery-maker-key refinery-${id}-key`, () => {
    const plate = refineryView(state.mountain()).plates.find(
      (each) => each.id === id,
    );
    if (plate?.key.can === true) {
      void state.progress.dispatch({ kind: "buyMaker", id });
    }
  });
}

function initialBuffers(plate: MakerPlate): readonly InputBufferView[] {
  if (plate.buffers !== undefined) {
    return plate.buffers;
  }
  return makerInputs(plate.id).map((spec) => ({
    id: spec.id,
    label: "",
    held: 0,
    room: 0,
    text: "",
    fill: 0,
    empty: false,
  }));
}

/** One uniform full-width maker row (#824). */
function buildPlate(state: FrameState, plate: MakerPlate): PlateParts {
  const root = el("div", "refinery-plate");
  root.dataset["maker"] = plate.id;

  const head = el("div", "refinery-plate-head");
  const title = el("span", "refinery-plate-title");
  const standing = el("span", "maker-standing", "standing");
  standing.hidden = true;
  title.append(el("span", "mine-stage-name", plate.name), standing);
  const now = el("b", "board-num");
  const can = el("i", "board-num");
  const rate = el("span", "mine-stage-rate");
  rate.append(now, " of ", can, ` ${plate.unit}`);
  head.append(title, rate);

  const recipe = el("p", "refinery-recipe");
  const runs = el("span", "refinery-machines");
  const machines = el("span", "");
  const idle = el("span", "refinery-idle");
  runs.append(machines, idle);

  const buffers = initialBuffers(plate).map(buildBufferPart);
  const buffersWrap = el("div", "maker-buffers");
  buffersWrap.dataset["count"] = String(buffers.length);
  buffersWrap.append(...buffers.map((each) => each.root));
  hide(buffersWrap, plate.buffers === undefined);

  const actions = el("div", "refinery-actions");
  const minus = stepper("−", plate.job, "free");
  const plus = stepper("+", plate.job, "place");
  const count = el("b", "board-num");
  const unit = el("small", "");
  const workers = el("span", "mine-stage-count");
  workers.append(count, unit);
  const key = buildKey(state, plate.id);
  actions.append(minus, workers, plus, key.root);

  root.append(head, recipe, runs, buffersWrap, actions);
  return {
    root,
    recipe,
    standing,
    now,
    can,
    machines,
    idle,
    buffersWrap,
    buffers,
    count,
    unit,
    minus,
    plus,
    key,
  };
}

function paintPlate(
  parts: PlateParts,
  plate: MakerPlate,
  amount: BuyAmount,
): void {
  write(parts.recipe, plate.recipe);
  hide(parts.standing, !plate.standing);
  write(parts.now, plate.now);
  write(parts.can, plate.can);
  write(parts.machines, plate.machines);
  hide(parts.idle, plate.idle === undefined);
  write(parts.idle, plate.idle === undefined ? "" : ` ${plate.idle}`);
  hide(parts.buffersWrap, plate.buffers === undefined);
  if (plate.buffers !== undefined) {
    for (const [index, buf] of plate.buffers.entries()) {
      const target = parts.buffers[index];
      if (target !== undefined) {
        paintBufferPart(target, buf);
      }
    }
  }
  write(parts.count, String(plate.workers));
  write(parts.unit, plate.workers === 1 ? "worker" : "workers");
  paintSteps(parts, plate, amount);
  paintMachineKey(parts.key, plate.key, plate.key.priceParts ?? plate.key.good);
}

/** Uniform vertical stack of open maker plates, rebuilt only when the open maker list changes. */
function buildPlates(state: FrameState): {
  readonly root: HTMLElement;
  readonly paint: (plates: readonly MakerPlate[], amount: BuyAmount) => void;
} {
  const root = el("div", "refinery-plates");
  const parts = new Map<MakerId, PlateParts>();
  let shown = "";
  const layout = (plates: readonly MakerPlate[]): void => {
    const key = plates.map((plate) => plate.id).join(",");
    if (key === shown) {
      return;
    }
    shown = key;
    parts.clear();
    for (const plate of plates) {
      parts.set(plate.id, buildPlate(state, plate));
    }
    root.replaceChildren(...[...parts.values()].map((each) => each.root));
  };
  return {
    root,
    paint: (plates, amount) => {
      layout(plates);
      for (const plate of plates) {
        const each = parts.get(plate.id);
        if (each !== undefined) {
          paintPlate(each, plate, amount);
        }
      }
    },
  };
}

type YardParts = {
  readonly root: HTMLElement;
  readonly expand: HTMLButtonElement;
  readonly gives: HTMLElement;
  readonly price: HTMLElement;
};

/** Compact Stockyard expand footer (#824): Expand key + night forecast (stockpiles live in top bar). */
function buildYard(state: FrameState): YardParts {
  const root = el("div", "refinery-yard");
  root.setAttribute("aria-label", "The stockyard");
  const expand = el("button", "refinery-expand");
  expand.type = "button";
  const words = el("span", "refinery-expand-words");
  const gives = el("small", "");
  words.append(el("b", "", "Expand the stockyard"), gives);
  const cost = el("span", "refinery-expand-price");
  const price = el("span", "board-num");
  cost.append(price, icon(brickUrl, "mine-key-icon"));
  expand.append(words, cost);
  expand.addEventListener("click", () => {
    if (refineryView(state.mountain()).stockyard.expand?.can === true) {
      void state.progress.dispatch({ kind: "expandStockyard" });
    }
  });
  root.append(expand);
  return { root, expand, gives, price };
}

function paintYard(
  parts: YardParts,
  yard: StockyardView,
  forecast: string,
): void {
  const expand = yard.expand;
  hide(parts.root, expand === undefined);
  hide(parts.expand, expand === undefined);
  if (expand !== undefined) {
    write(parts.gives, `${forecast} ${expand.gives}`);
    write(parts.price, expand.price);
    mark(parts.expand, "can", expand.can);
    setAttr(
      parts.expand,
      "aria-label",
      `Expand the stockyard for ${expand.price} brick. ${forecast} ${expand.gives}`,
    );
  }
}

/** How often the night forecast is played again: it is a whole night on a copy. */
const FORECAST_MS = 1000;

type Forecast = {
  readonly at: number;
  readonly key: string;
  readonly words: string;
};

const forecastKey = (mountain: Mountain): string =>
  [
    mountain.stockyard,
    mountain.makers.kiln,
    mountain.jobs.kilns,
    mountain.makers.saw,
    mountain.jobs.saws,
    mountain.makers.glassworks,
    mountain.jobs.glassworks,
  ].join(":");

function nextForecast(
  last: Forecast,
  mountain: Mountain,
  clock: number,
  shown: boolean,
): Forecast {
  const key = forecastKey(mountain);
  const due =
    clock - last.at >= FORECAST_MS || clock < last.at || key !== last.key;
  return shown && due
    ? { at: clock, key, words: nightForecast(mountain, clock) }
    : last;
}

export function createRefinerySite(
  state: FrameState,
  signal?: AbortSignal,
): RefinerySite {
  const root = el("section", "refinery");
  root.setAttribute("aria-label", "The refinery");

  const hall = el("div", "refinery-hall");
  const canvas = el("canvas", "refinery-canvas");
  canvas.setAttribute("aria-hidden", "true");
  const note = el("p", "mine-note", NO_FREE_WORKER);
  note.hidden = true;
  hall.append(canvas, note);

  const panel = el("div", "refinery-panel");
  const plates = buildPlates(state);
  const yard = buildYard(state);
  panel.append(plates.root, yard.root);
  listenSteps(plates.root, state, note);
  root.append(hall, panel);

  let view: RefineryView = refineryView(state.mountain());
  let visible = false;
  let forecast: Forecast = { at: -Infinity, key: "", words: "" };
  const sprites = loadRefinerySprites();
  const refineryLayout = (): RefineryLayout =>
    view.scene.glassworks !== undefined
      ? 3
      : view.scene.saws !== undefined
        ? 2
        : 1;

  runScene(
    canvas,
    {
      shown: () => visible,
      ground: (c, height) => {
        paintWall(c, height, refineryLayout());
      },
      layout: refineryLayout,
      draw: (c, clock) => {
        drawRefinery(c, sprites, view.scene, clock);
      },
    },
    signal,
  );

  return {
    root,
    paint: (mountain, shown, now) => {
      visible = shown;
      hide(root, !shown);
      if (!shown) {
        hide(note, true);
        return;
      }
      view = refineryView(mountain);
      forecast = nextForecast(
        forecast,
        mountain,
        now ?? Date.now(),
        view.stockyard.expand !== undefined,
      );
      if (view.plates.some((plate) => plate.canPlace)) {
        hide(note, true);
      }
      plates.paint(view.plates, state.amount());
      paintYard(yard, view.stockyard, forecast.words);
    },
  };
}
