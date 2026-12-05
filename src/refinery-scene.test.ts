import { describe, expect, it, vi } from "vitest";
import { drawRefinery } from "./refinery-scene";
import type { RefineryScene } from "./refinery-view";

function fakeSprite(name: string): HTMLImageElement {
  return {
    complete: true,
    naturalWidth: 32,
    naturalHeight: 32,
    alt: name,
  } as unknown as HTMLImageElement;
}

type DrawnCall = {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

type RectCall = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

function fakeCtx(height = 50) {
  const drawn: DrawnCall[] = [];
  const rects: RectCall[] = [];
  const ctx = {
    canvas: { width: 212, height },
    fillStyle: "",
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      rects.push({ x, y, w, h });
    }),
    drawImage: vi.fn(
      (img: HTMLImageElement, x: number, y: number, w: number, h: number) => {
        drawn.push({ name: img.alt, x, y, w, h });
      },
    ),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, drawn, rects };
}

function sprites() {
  return {
    kiln: fakeSprite("kiln"),
    kilnDim: fakeSprite("kilnDim"),
    saw: fakeSprite("saw"),
    sawDim: fakeSprite("sawDim"),
    glassworks: fakeSprite("glassworks"),
  };
}

const FLOOR_H = 3;
const HOPPER_MOUTH = 11;

function fullScene(): RefineryScene {
  return {
    hopper: 0.6,
    kilns: 2,
    running: 2,
    lifting: true,
    making: true,
    bypassing: false,
    bays: [],
    saws: { hopper: 0.5, saws: 1, running: 1, lifting: true, making: true },
    glassworks: {
      hopper: 0.7,
      furnaces: 1,
      running: 1,
      lifting: true,
      making: true,
    },
  };
}

describe("refinery hall scene (#824)", () => {
  it("draws all three open makers (kiln, saw, glassworks) resting cleanly on the floor beam at height 50 and 42", () => {
    for (const height of [50, 42]) {
      const { ctx, drawn, rects } = fakeCtx(height);
      drawRefinery(ctx, sprites(), fullScene(), 1.2);
      expect(drawn.map((call) => call.name)).toEqual(
        expect.arrayContaining(["kiln", "saw", "glassworks"]),
      );
      for (const call of drawn) {
        expect(call.y).toBeGreaterThanOrEqual(HOPPER_MOUTH + 3);
        expect(call.y + call.h).toBeLessThanOrEqual(height - FLOOR_H);
      }
      // Hopper-to-maker falling rock renders between HOPPER_MOUTH and sprite top.
      const spriteY = drawn[0]?.y ?? 0;
      const stream = rects.filter(
        (r) => r.w === 2 && r.h === 2 && r.y >= HOPPER_MOUTH && r.y < spriteY,
      );
      expect(stream.length).toBeGreaterThan(0);
    }
  });

  it("draws dim sprites for idle kilns and saws in 3-maker mode", () => {
    const { ctx, drawn } = fakeCtx(50);
    const scene: RefineryScene = {
      hopper: 0,
      kilns: 1,
      running: 0,
      lifting: false,
      making: false,
      bypassing: false,
      bays: [],
      saws: { hopper: 0, saws: 1, running: 0, lifting: false, making: false },
      glassworks: {
        hopper: 0,
        furnaces: 1,
        running: 0,
        lifting: false,
        making: false,
      },
    };
    drawRefinery(ctx, sprites(), scene, 0.5);
    expect(drawn.map((call) => call.name)).toEqual(
      expect.arrayContaining(["kilnDim", "sawDim", "glassworks"]),
    );
  });
});
