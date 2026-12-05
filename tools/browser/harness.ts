import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import type { Browser, BrowserContext, Page, Viewport } from "puppeteer-core";

const CHROME_DEFAULT = "/usr/bin/google-chrome";
const CHROME_CANDIDATES = [
  CHROME_DEFAULT,
  "/usr/local/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/local/bin/chromium",
];
/**
 * POSIX `sockaddr_un.sun_path` is 108 bytes on Linux (104 on macOS). Chromium
 * and Playwright append up to ~55 bytes (`playwright_chromiumdev_profile-XXXXXX/SingletonSocket`),
 * so any TMPDIR longer than 48 bytes risks "Socket path too long" (#831).
 */
const MAX_POSIX_TMPDIR = 48;

function safeListDir(dir: string): readonly string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function playwrightChrome(
  env: NodeJS.ProcessEnv,
  exists: (p: string) => boolean,
  listDir: (dir: string) => readonly string[],
): string | undefined {
  const custom = env["PLAYWRIGHT_BROWSERS_PATH"];
  const home = env["HOME"];
  const cache =
    custom !== undefined && custom !== ""
      ? custom
      : home !== undefined && home !== ""
        ? join(home, ".cache", "ms-playwright")
        : undefined;
  if (cache === undefined) return undefined;
  const revisions = listDir(cache)
    .map((name) => {
      const match = /^chromium-(\d+)$/.exec(name);
      return match === null ? undefined : { name, rev: Number(match[1]) };
    })
    .filter(
      (entry): entry is { name: string; rev: number } => entry !== undefined,
    )
    .sort((a, b) => b.rev - a.rev);
  for (const { name } of revisions) {
    for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
      const candidate = join(cache, name, rel);
      if (exists(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * CHROME_PATH (when non-empty), else the first installed Chrome/Chromium
 * binary (system or Playwright cache), else /usr/bin/google-chrome (#831).
 */
export function chromePath(
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = existsSync,
  listDir: (dir: string) => readonly string[] = safeListDir,
): string {
  const explicit = env["CHROME_PATH"];
  if (explicit !== undefined && explicit !== "") return explicit;
  return (
    CHROME_CANDIDATES.find(exists) ??
    playwrightChrome(env, exists, listDir) ??
    CHROME_DEFAULT
  );
}

/**
 * Child env for launching Chrome/Chromium: keeps all defined entries and
 * shortens an overlong POSIX TMPDIR to `/tmp` so Chromium's `SingletonSocket`
 * stays under the Unix domain socket path limit (#831).
 */
export function chromeEnv(
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) out[key] = value;
  }
  const tmp = out["TMPDIR"];
  if (
    platform !== "win32" &&
    tmp !== undefined &&
    Buffer.byteLength(tmp) > MAX_POSIX_TMPDIR &&
    exists("/tmp")
  ) {
    out["TMPDIR"] = "/tmp";
  }
  return out;
}

export function launchChrome(
  options: { readonly args?: readonly string[] } = {},
): Promise<Browser> {
  return puppeteer.launch({
    executablePath: chromePath(),
    args: [...(options.args ?? ["--no-sandbox"])],
    env: chromeEnv(),
  });
}

export interface RunningServer {
  readonly base: string;
  close(): Promise<void>;
}

/** Starts Vite on `port`, the way every browser script did before the harness. */
async function startVite(port: number): Promise<RunningServer> {
  const { createServer } = await import("vite");
  const dev = await createServer({
    server: { host: "127.0.0.1", port, strictPort: false },
    logLevel: "error",
  }).then((started) => started.listen());
  return {
    base: dev.resolvedUrls?.local[0] ?? `http://127.0.0.1:${String(port)}/`,
    close: () => dev.close(),
  };
}

/** Starts Vite on `port` unless `url` is given; `close()` is a no-op when it did not start one. */
export async function startServer(
  options: { readonly port: number; readonly url: string | undefined },
  start: (port: number) => Promise<RunningServer> = startVite,
): Promise<RunningServer> {
  if (options.url !== undefined) {
    return { base: options.url, close: () => Promise.resolve() };
  }
  return start(options.port);
}

/** The localStorage key the game keeps its save under; tools/browser/fixtures.ts re-exports it. */
export const SAVE_KEY = "dad-friendly-game";

/** How a page's save is put in localStorage before the game boots. */
export type SeedMode =
  | { readonly kind: "once"; readonly guard: string; readonly json: string }
  | { readonly kind: "everyLoad"; readonly json: string }
  | { readonly kind: "remove" }
  | { readonly kind: "none" };

/** Which clocks a page runs on: Date.now, and the board's tap clock (performance.now). */
export interface PageClock {
  readonly date: "real" | "skewable" | "stopped";
  readonly tap: "real" | "held";
}

/** Where a held tap clock starts: far past any event's stamp, which counts from the page's load. */
export const HELD_TAP_START = 1_000_000_000;

export interface OpenOptions {
  readonly viewport: Viewport;
  readonly seed: SeedMode;
  /** Where the seed goes: SAVE_KEY when undefined, or a phone backup's key (#659). */
  readonly seedKey?: string;
  readonly clock: PageClock;
  readonly search?: string;
  readonly waitUntil?: "networkidle0" | "domcontentloaded";
  readonly onPageError: (error: Error) => void;
  /** Runs after the init scripts and before the load: visual's standalone insets, reducedMotion, boardProbe. */
  readonly beforeLoad?: (page: Page) => Promise<void>;
}

/** The init script each seed mode installs; pure, so it can be unit tested. */
export function seedScript(seed: SeedMode, key: string): string | undefined {
  const k = JSON.stringify(key);
  switch (seed.kind) {
    case "once": {
      const guard = JSON.stringify(seed.guard);
      return `if (sessionStorage.getItem(${guard}) === null) { sessionStorage.setItem(${guard}, "1"); localStorage.setItem(${k}, ${JSON.stringify(seed.json)}); }`;
    }
    case "everyLoad":
      return `localStorage.setItem(${k}, ${JSON.stringify(seed.json)});`;
    case "remove":
      return `localStorage.removeItem(${k});`;
    case "none":
      return undefined;
  }
}

/** The clock patches a PageClock installs, in install order. */
export function clockPatches(
  clock: PageClock,
): readonly ("skew" | "stop" | "tap")[] {
  return [
    ...(clock.date === "real" ? [] : (["skew"] as const)),
    ...(clock.date === "stopped" ? (["stop"] as const) : []),
    ...(clock.tap === "held" ? (["tap"] as const) : []),
  ];
}

/**
 * The board card `card` is open and its face has risen: its 6 steps are over (#464). True
 * when it did within 6 s. Measured or shot mid-rise, the face sits below its box.
 */
export async function cardRisen(page: Page, card: string): Promise<boolean> {
  return page
    .waitForFunction(
      (selector: string) => {
        // The page's own document: this file is typed without the DOM.
        const { document } = globalThis as unknown as {
          document: {
            querySelector(
              query: string,
            ): { getAnimations(): readonly unknown[] } | null;
          };
        };
        return (
          document
            .querySelector(`${selector}:not([hidden]) .board-card-face`)
            ?.getAnimations().length === 0
        );
      },
      { timeout: 6_000 },
      `.board-card[data-card="${card}"]`,
    )
    .then(
      () => true,
      () => false,
    );
}

/** Moves a held tap clock on by `ms`, as if that long had passed for the board's model. */
export async function stepTapClock(page: Page, ms: number): Promise<void> {
  await page.evaluate((by) => {
    (globalThis as unknown as { __tapNow: number }).__tapNow += by;
  }, ms);
}

interface ClockGlobals {
  __skewMs: number;
  __tapNow: number;
}

async function installClock(page: Page, clock: PageClock): Promise<void> {
  for (const patch of clockPatches(clock)) {
    if (patch === "skew") {
      // A clock the check can push forward, for timed things.
      await page.evaluateOnNewDocument(() => {
        const realNow = Date.now.bind(Date);
        const g = globalThis as unknown as ClockGlobals;
        g.__skewMs = 0;
        Date.now = () => realNow() + g.__skewMs;
      });
    } else if (patch === "stop") {
      // A crew of thousands digs millions a second. With the clock stopped it
      // cannot reach a new band mid-check, so no card lands on a tap.
      await page.evaluateOnNewDocument(() => {
        const stopped = Date.now();
        Date.now = () => stopped;
      });
    } else {
      // The board's tap clock stands still until the check steps it (stepTapClock), so the
      // drawer's settle and the Done hold end when the check says, never by load. It starts far
      // past any event's stamp: every press is too old to trust and is judged when it is handled.
      await page.evaluateOnNewDocument((start) => {
        const g = globalThis as unknown as ClockGlobals;
        g.__tapNow = start;
        globalThis.performance.now = () => g.__tapNow;
      }, HELD_TAP_START);
    }
  }
}

/**
 * `globalThis.__reach(el)`: the part of an element a finger can reach, in
 * viewport px. A scrolling list clips a key half under its edge, so only the
 * part inside every clipping ancestor counts. The UI audit and the visual
 * check's key gaps (#719) both measure with it.
 */
async function installReach(page: Page): Promise<void> {
  await page.evaluateOnNewDocument(() => {
    // The page's own DOM, as far as the measure needs it (the tools have no DOM types).
    type Box = { top: number; bottom: number; left: number; right: number };
    type Part = {
      readonly parentElement: Part | null;
      getBoundingClientRect(): Box;
    };
    const page = globalThis as unknown as {
      getComputedStyle(el: Part): { overflowX: string; overflowY: string };
      __reach: (el: Part) => Box;
    };
    page.__reach = (el) => {
      let { top, bottom, left, right } = el.getBoundingClientRect();
      for (let up = el.parentElement; up !== null; up = up.parentElement) {
        const clip = page.getComputedStyle(up);
        if (clip.overflowX === "visible" && clip.overflowY === "visible") {
          continue;
        }
        const edge = up.getBoundingClientRect();
        top = Math.max(top, edge.top);
        bottom = Math.min(bottom, edge.bottom);
        left = Math.max(left, edge.left);
        right = Math.min(right, edge.right);
      }
      return { top, bottom, left, right };
    };
  });
}

/** Everything a page gets before it loads, in the order the scripts always did it. */
async function prepare(page: Page, options: OpenOptions): Promise<void> {
  page.on("pageerror", (error) => {
    options.onPageError(error as Error);
  });
  await page.setViewport(options.viewport);
  await installReach(page);
  await installClock(page, options.clock);
  const seed = seedScript(options.seed, options.seedKey ?? SAVE_KEY);
  if (seed !== undefined) {
    await page.evaluateOnNewDocument(seed);
  }
  await options.beforeLoad?.(page);
}

async function load(
  page: Page,
  base: string,
  options: OpenOptions,
): Promise<void> {
  await page.goto(new URL(options.search ?? "", base).href, {
    waitUntil: options.waitUntil ?? "networkidle0",
  });
}

/** A fresh context with one prepared page, loaded on `base`. */
export async function open(
  browser: Browser,
  base: string,
  options: OpenOptions,
): Promise<{ page: Page; context: BrowserContext; close(): Promise<void> }> {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await prepare(page, options);
  await load(page, base, options);
  return { page, context, close: () => context.close() };
}

/**
 * The tab killed and the game opened again in a new one, as a phone does
 * (#558): the device's storage stays, and nothing is seeded again.
 */
export async function reopenTab(
  context: BrowserContext,
  page: Page,
  base: string,
  options: OpenOptions,
): Promise<Page> {
  await page.close();
  const next = await context.newPage();
  await prepare(next, { ...options, seed: { kind: "none" } });
  await load(next, base, options);
  return next;
}

/** One context with two pages, loaded one after the other: the second shows the other-tab card. */
export async function openPair(
  browser: Browser,
  base: string,
  options: OpenOptions,
): Promise<{
  pages: readonly [Page, Page];
  context: BrowserContext;
  close(): Promise<void>;
}> {
  const context = await browser.createBrowserContext();
  const first = await context.newPage();
  const second = await context.newPage();
  for (const page of [first, second]) {
    await prepare(page, options);
  }
  await load(first, base, options);
  await load(second, base, options);
  return { pages: [first, second], context, close: () => context.close() };
}

/** A tap: the game is phone-only. */
export async function press(page: Page, selector: string): Promise<void> {
  await page.tap(selector);
}

interface Box {
  getBoundingClientRect(): {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
}

/**
 * A finger held on the selector's centre, and lifted once `done(selector)` holds in the
 * page. True when it held before the timeout.
 */
export async function holdThrough(
  page: Page,
  selector: string,
  done: (selector: string) => boolean,
): Promise<boolean> {
  const at = await page.$eval(selector, (el: Box) => {
    const b = el.getBoundingClientRect();
    return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
  });
  await page.touchscreen.touchStart(at.x, at.y);
  const held = await page
    .waitForFunction(done, { timeout: 3_000 }, selector)
    .then(
      () => true,
      () => false,
    );
  await page.touchscreen.touchEnd();
  return held;
}
