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

function fakeCtx(height = 56) {
  const drawn: string[] = [];
  const ctx = {
    canvas: { width: 212, height },
    fillStyle: "",
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn((img: HTMLImageElement) => {
      drawn.push(img.alt);
    }),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, drawn };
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

describe("refinery hall scene (#824)", () => {
  it("draws all three open makers (kiln, saw, glassworks) together in 3-maker mode", () => {
    const { ctx, drawn } = fakeCtx(56);
    const scene: RefineryScene = {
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
    drawRefinery(ctx, sprites(), scene, 1.2);
    expect(drawn).toContain("kiln");
    expect(drawn).toContain("saw");
    expect(drawn).toContain("glassworks");
  });

  it("draws dim sprites for idle kilns and saws in 3-maker mode", () => {
    const { ctx, drawn } = fakeCtx(56);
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
    expect(drawn).toContain("kilnDim");
    expect(drawn).toContain("sawDim");
    expect(drawn).toContain("glassworks");
  });
});
