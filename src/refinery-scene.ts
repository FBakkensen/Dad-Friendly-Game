import kilnDimUrl from "./assets/board/mach-kiln-dim.png";
import kilnUrl from "./assets/board/mach-kiln.png";
import sawDimUrl from "./assets/board/mach-saw-dim.png";
import sawUrl from "./assets/board/mach-saw.png";
import { PART2_ART } from "./part2-art";
import type { RefineryScene } from "./refinery-view";
import { SCENE_W, glow, hash, loadImages, rect } from "./scene-paint";

/**
 * The bounded Refinery hall scene (#824): a brick wall with an iron floor
 * beam holding all open makers side by side (1: Kilns; 2: Kilns + Saws;
 * 3: Kilns + Saws + Glassworks). Each open station has a feed pipe, a
 * hopper filled to its input buffer, a falling rock stream into its real
 * PixelLab sprite (lit while staffed, dim while unstaffed), and running
 * effects (kiln fire glow & smoke, saw sparks, cyan glassworks glow).
 */

type Hopper = {
  readonly cx: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly mouth: number;
};

type Rock = readonly [string, string, string];

const TOPSOIL_ROCK: Rock = ["#7a5a3a", "#5b3b22", "#8a6a44"];
const GRANITE_ROCK: Rock = ["#74808f", "#566170", "#8d99a8"];
const CRYSTAL_ROCK: Rock = ["#5ea8b8", "#2d6d7d", "#8cd8e6"];

const WALL = { brick: "#5a2c22", dark: "#46211a", light: "#6a3528" };
const MORTAR = "#2a1612";
const FLOOR_H = 3;
const HOPPER_TOP = 3;
const HOPPER_MOUTH = 11;
const FEED_GAP = 3;
const SPRITE_SIZE = 32;

export type RefinerySprites = Readonly<
  Record<"kiln" | "kilnDim" | "saw" | "sawDim" | "glassworks", HTMLImageElement>
>;

/** Number of maker columns in the refinery hall: 1 (kilns), 2 (+saws), 3 (+glassworks). */
export type RefineryLayout = 1 | 2 | 3;

export function loadRefinerySprites(): RefinerySprites {
  return loadImages({
    kiln: kilnUrl,
    kilnDim: kilnDimUrl,
    saw: sawUrl,
    sawDim: sawDimUrl,
    glassworks: PART2_ART.glassworks,
  });
}

function hopperAt(cx: number): Hopper {
  return {
    cx,
    left: cx - 16,
    right: cx + 16,
    top: HOPPER_TOP,
    mouth: HOPPER_MOUTH,
  };
}

/** Column centers in art px (SCENE_W = 212) for 1, 2, or 3 open makers. */
function stationCenters(mode: RefineryLayout): readonly number[] {
  if (mode === 1) {
    return [106];
  }
  if (mode === 2) {
    return [56, 156];
  }
  return [36, 106, 176];
}

function paintBricks(c: CanvasRenderingContext2D, height: number): void {
  rect(c, 0, 0, SCENE_W, height, MORTAR);
  for (let row = 0; row * 5 < height; row += 1) {
    const offset = row % 2 === 0 ? 0 : 5;
    for (let x = -offset; x < SCENE_W; x += 10) {
      const r = hash(x, row, 60);
      const colour = r < 0.25 ? WALL.dark : r < 0.8 ? WALL.brick : WALL.light;
      rect(c, x + 1, row * 5 + 1, 9, 4, colour);
    }
  }
}

function paintHopper(c: CanvasRenderingContext2D, hopper: Hopper): void {
  const { cx, left, right, top, mouth } = hopper;
  rect(c, cx - 2, 0, 4, top, "#2b2e35");
  for (let y = top; y < mouth; y += 1) {
    const inset = Math.round(((y - top) / (mouth - top)) * 8);
    rect(c, left + inset, y, right - left - 2 * inset, 1, "#3a3e46");
    rect(c, left + inset, y, 2, 1, "#8a929c");
    rect(c, right - inset - 2, y, 2, 1, "#5d646e");
  }
  rect(c, left - 1, top - 1, right - left + 2, 2, "#a3abb5");
}

function paintFloorBeam(c: CanvasRenderingContext2D, height: number): void {
  const y = Math.max(0, height - FLOOR_H);
  rect(c, 0, y, SCENE_W, FLOOR_H, "#1f252d");
  rect(c, 0, y, SCENE_W, 1, "#4a5563");
}

/** Static refinery hall wall: running-bond brick, floor beam, and one hopper per open maker. */
export function paintWall(
  c: CanvasRenderingContext2D,
  height: number,
  layout: RefineryLayout = 1,
): void {
  paintBricks(c, height);
  paintFloorBeam(c, height);
  for (const cx of stationCenters(layout)) {
    paintHopper(c, hopperAt(cx));
  }
}

function drawHopperRock(
  c: CanvasRenderingContext2D,
  hopper: Hopper,
  fill: number,
  rock: Rock,
): void {
  const { left, right, top, mouth } = hopper;
  const depth = Math.round((mouth - top - 1) * Math.min(1, Math.max(0, fill)));
  for (let y = mouth - depth; y < mouth; y += 1) {
    const inset = Math.round(((y - top) / (mouth - top)) * 8) + 2;
    for (let x = left + inset; x < right - inset; x += 1) {
      const r = hash(x, y, 61);
      rect(c, x, y, 1, 1, r < 0.3 ? rock[0] : r < 0.7 ? rock[1] : rock[2]);
    }
  }
}

function falling(
  c: CanvasRenderingContext2D,
  x: number,
  from: number,
  to: number,
  t: number,
  colour: string,
  seed: number,
): void {
  const span = Math.max(1, to - from);
  for (let k = 0; k < 3; k += 1) {
    const y = from + ((t * 20 + k * (span / 3)) % span);
    const dx = Math.round(hash(k, seed, 62) * 4) - 2;
    rect(c, x + dx, y, 2, 2, colour);
  }
}

/** Sprite size and top y resting cleanly on the floor beam below the hopper mouth. */
function spriteBox(height: number): {
  readonly y: number;
  readonly size: number;
} {
  const floorY = height - FLOOR_H;
  const maxFit = Math.max(16, floorY - (HOPPER_MOUTH + FEED_GAP));
  const size = Math.min(SPRITE_SIZE, maxFit);
  return { y: floorY - size, size };
}

function drawSprite(
  c: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  dim = false,
): void {
  if (!img.complete || img.naturalWidth <= 0) {
    return;
  }
  c.save();
  if (dim) {
    c.globalAlpha = 0.45;
  }
  c.drawImage(img, x, y, size, size);
  c.restore();
}

function drawStationRow(
  c: CanvasRenderingContext2D,
  sprites: { readonly lit: HTMLImageElement; readonly dim: HTMLImageElement },
  cx: number,
  box: { readonly y: number; readonly size: number },
  owned: number,
  running: number,
  maxShown: number,
): void {
  const shown = Math.min(maxShown, Math.max(1, owned));
  const step = Math.round(box.size * 0.44);
  const startX = cx - box.size / 2 - ((shown - 1) * step) / 2;
  for (let k = shown - 1; k >= 0; k -= 1) {
    const lit = owned > 0 && k < running;
    drawSprite(
      c,
      lit ? sprites.lit : sprites.dim,
      startX + k * step,
      box.y,
      box.size,
    );
  }
}

function drawFeed(
  c: CanvasRenderingContext2D,
  hopper: Hopper,
  fill: number,
  lifting: boolean,
  rock: Rock,
  targetY: number,
  t: number,
  seed: number,
): void {
  drawHopperRock(c, hopper, fill, rock);
  if (lifting) {
    falling(c, hopper.cx - 1, 0, hopper.top, t, rock[2], seed);
  }
  if (fill > 0 && targetY > hopper.mouth) {
    falling(c, hopper.cx - 1, hopper.mouth, targetY, t, rock[1], seed + 10);
  }
}

function drawKilnStation(
  c: CanvasRenderingContext2D,
  sprites: RefinerySprites,
  scene: RefineryScene,
  cx: number,
  mode: RefineryLayout,
  t: number,
): void {
  const box = spriteBox(c.canvas.height);
  drawFeed(
    c,
    hopperAt(cx),
    scene.hopper,
    scene.lifting,
    TOPSOIL_ROCK,
    box.y,
    t,
    1,
  );
  if (scene.making) {
    const flicker = Math.floor(t * 8) % 3;
    glow(
      c,
      cx,
      box.y + Math.round(box.size * 0.62),
      14 + flicker,
      "#7a3a1e",
      63 + flicker,
    );
  }
  drawStationRow(
    c,
    { lit: sprites.kiln, dim: sprites.kilnDim },
    cx,
    box,
    scene.kilns,
    scene.running,
    mode === 1 ? 3 : mode === 2 ? 2 : 1,
  );
  if (scene.making) {
    for (let k = 0; k < 3; k += 1) {
      const rise = (t * 6 + k * 5) % 12;
      rect(
        c,
        cx + 8 + Math.round(Math.sin(t + k) * 2),
        Math.max(1, box.y - rise),
        2,
        2,
        "#8a8f98",
      );
    }
  }
}

function drawSawStation(
  c: CanvasRenderingContext2D,
  sprites: RefinerySprites,
  saws: NonNullable<RefineryScene["saws"]>,
  cx: number,
  mode: RefineryLayout,
  t: number,
): void {
  const box = spriteBox(c.canvas.height);
  drawFeed(
    c,
    hopperAt(cx),
    saws.hopper,
    saws.lifting,
    GRANITE_ROCK,
    box.y,
    t,
    2,
  );
  drawStationRow(
    c,
    { lit: sprites.saw, dim: sprites.sawDim },
    cx,
    box,
    saws.saws,
    saws.running,
    mode === 2 ? 2 : 1,
  );
  if (!saws.making) {
    return;
  }
  for (let k = 0; k < 4; k += 1) {
    const a = (t * 2 + k / 4) % 1;
    rect(
      c,
      cx - 2 - a * 10,
      box.y + Math.round(box.size * 0.5) - Math.sin(a * 3) * 6,
      1,
      1,
      "#dfe6ec",
    );
  }
}

function drawGlassworksStation(
  c: CanvasRenderingContext2D,
  sprites: RefinerySprites,
  glassworks: NonNullable<RefineryScene["glassworks"]>,
  cx: number,
  t: number,
): void {
  const box = spriteBox(c.canvas.height);
  drawFeed(
    c,
    hopperAt(cx),
    glassworks.hopper,
    glassworks.lifting,
    CRYSTAL_ROCK,
    box.y,
    t,
    3,
  );
  if (glassworks.making) {
    const flicker = Math.floor(t * 8) % 3;
    glow(
      c,
      cx,
      box.y + Math.round(box.size * 0.5),
      14 + flicker,
      "#2e6d7d",
      66 + flicker,
    );
  }
  const running = glassworks.furnaces > 0 && glassworks.running > 0;
  drawSprite(
    c,
    sprites.glassworks,
    cx - box.size / 2,
    box.y,
    box.size,
    !running,
  );
}

/** One animation frame of all open makers in the bounded Refinery hall. */
export function drawRefinery(
  c: CanvasRenderingContext2D,
  sprites: RefinerySprites,
  scene: RefineryScene,
  t: number,
): void {
  const mode: RefineryLayout =
    scene.glassworks !== undefined ? 3 : scene.saws !== undefined ? 2 : 1;
  const centers = stationCenters(mode);
  const kilnX = centers[0] ?? 106;
  drawKilnStation(c, sprites, scene, kilnX, mode, t);
  if (scene.saws !== undefined && centers[1] !== undefined) {
    drawSawStation(c, sprites, scene.saws, centers[1], mode, t);
  }
  if (scene.glassworks !== undefined && centers[2] !== undefined) {
    drawGlassworksStation(c, sprites, scene.glassworks, centers[2], t);
  }
}
