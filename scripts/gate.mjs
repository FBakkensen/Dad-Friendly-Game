/* global console, process, URL */
/**
 * One quiet gate, two tiers. One line per step; each full log goes to
 * .gate/logs/<step>.log, and a failed step prints its tail.
 *   npm run gate -- fast   the edit loop (npm run check:fast)
 *   npm run gate -- merge  what merge-check.yml runs on each PR merged with main
 *   npm run gate -- full   on the PR's final commit (npm run check)
 *   npm run gate -- signoff  after the push: the signoff status (signoff.mjs)
 * The step table and its rules are in src/gate.ts.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { performance } from "node:perf_hooks";
import { constants } from "node:os";
import { fileURLToPath } from "node:url";
import {
  APP_ENTRIES,
  GATE_DIR,
  JOURNEYS_DIR,
  LAB_DIRS,
  LAB_ENTRIES,
  RULES_ENTRIES,
  SIM_DIRS,
  USAGE,
  VISUAL_ENTRIES,
  deletedPathsAffect,
  economyChanged,
  exitCode,
  gateSteps,
  importClosure,
  logTail,
  nextMoves,
  parseArgs,
  parsePass,
  planTier,
  recordMove,
  reuseInputs,
  reusedOutcome,
  simRunReason,
  summaryLine,
  totalLine,
} from "../src/gate.ts";
import { MARKER, markerAfterFull, markerText } from "../src/signoff.ts";
import {
  changedSinceMain,
  deletedSinceMain,
  touchedSinceMain,
} from "./changed.mjs";

// Every path below is repo-relative, wherever the gate was started from.
process.chdir(fileURLToPath(new URL("..", import.meta.url)));

const parsed = parseArgs(process.argv.slice(2));
if (parsed.kind === "help") {
  console.log(USAGE);
  process.exit(0);
}
if (parsed.kind === "invalid") {
  console.error(`${parsed.message}\n\n${USAGE}`);
  process.exit(2);
}
if (parsed.kind === "signoff") {
  const { signoff } = await import("./signoff.mjs");
  process.exit(await signoff());
}
const { tier } = parsed;

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
/** HEAD and whether the tree is clean, untracked files included. */
const treeState = () => ({
  head: git("rev-parse", "HEAD").trim(),
  clean: git("status", "--porcelain").trim() === "",
});
// Only the full tier earns a signoff marker, so only it reads the tree.
const before = tier === "full" ? treeState() : undefined;

const changed = changedSinceMain();

const read = (path) =>
  existsSync(path) ? readFileSync(path, "utf8") : undefined;

/** SHA-256 of raw file bytes so binary assets (art, fonts) hash cleanly too. */
const fileDigest = (path) =>
  existsSync(path)
    ? createHash("sha256").update(readFileSync(path)).digest("hex")
    : "";

/** Every matching file under `dir`, repo-relative. */
function walkFiles(dir, match) {
  if (!existsSync(dir)) return [];
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...walkFiles(full, match));
    else if (match(entry.name)) found.push(full);
  }
  return found;
}

/** Discovered non-test TypeScript modules under `dirs`. */
function discoveredIn(dirs) {
  return dirs.flatMap((dir) =>
    existsSync(dir)
      ? readdirSync(dir)
          .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
          .map((name) => `${dir}/${name}`)
      : [],
  );
}

/** Every file the strategy lab runs: its command, loader, policies and measures. */
function labClosure() {
  return importClosure([...LAB_ENTRIES, ...discoveredIn(LAB_DIRS)], read);
}

/** Every file the `sim` project runs: every `*.sim.test.ts`, its imports, fixtures, and Vitest config. */
function simClosure() {
  const tests = [
    ...walkFiles("src", (name) => name.endsWith(".sim.test.ts")),
    ...walkFiles("tools", (name) => name.endsWith(".sim.test.ts")),
  ];
  return importClosure(
    [
      ...tests,
      ...discoveredIn([...LAB_DIRS, ...SIM_DIRS]),
      "vite.config.ts",
      "package.json",
    ],
    read,
  );
}

/** Every file the Firestore emulator `rules` step runs (#813). */
function rulesClosure() {
  const tests = [
    ...walkFiles("rules-test", (name) => name.endsWith(".test.ts")),
    ...walkFiles("tools", (name) => name.endsWith(".emulator.test.ts")),
  ];
  return importClosure([...RULES_ENTRIES, ...tests], read);
}

/** Every file in the phone app bundle: HTML, entry closure, styles, source assets, and public assets (#813). */
function appClosure() {
  return new Set([
    ...importClosure(APP_ENTRIES, read),
    ...walkFiles("src", (name) => name.endsWith(".css")),
    ...walkFiles("src/assets", () => true),
    ...walkFiles("public", () => true),
  ]);
}

/** Phone app bundle plus the visual-check harness and sections (#813). */
function visualClosure() {
  return new Set([...appClosure(), ...importClosure(VISUAL_ENTRIES, read)]);
}

/** Phone app bundle plus Playwright gameplay journeys and helpers (#813). */
function journeysClosure() {
  return new Set([
    ...appClosure(),
    ...importClosure(
      walkFiles(JOURNEYS_DIR, () => true),
      read,
    ),
  ]);
}

function stepClosure(step) {
  switch (step.name) {
    case "rules":
      return rulesClosure();
    case "visual":
      return visualClosure();
    case "journeys":
      return journeysClosure();
    case "sim":
      return simClosure();
    case "lab":
      return labClosure();
    default:
      throw new Error(`No reuse closure for step ${step.name}`);
  }
}

// Only the full tier asks whether this branch touches code the sims or lab run.
const closure = tier === "full" ? labClosure() : new Set();
const sims = tier === "full" ? simClosure() : new Set();
const touched = touchedSinceMain();
const deleted = tier === "full" ? deletedSinceMain() : [];
const allChanged = [...changed, ...touched];
// Every touched or deleted file, not only code: a hand edit of the pacing ledger (#554)
// or a deleted policy/measure runs the lab.
const economy =
  tier === "full" &&
  (economyChanged(allChanged, closure) ||
    deletedPathsAffect(deleted, { entries: LAB_ENTRIES, dirs: LAB_DIRS }));
// Runs `sim` on economy/sim/toolchain/gate changes and always in CI (`deploy-hosting` on `main`).
const simReason =
  tier === "full"
    ? simRunReason({
        changed: allChanged,
        deleted,
        closure: sims,
        economy,
        ci: Boolean(process.env.CI),
      })
    : undefined;
const sim = simReason !== undefined;

// A reusable step that passed records the fingerprint of its inputs here; the same
// fingerprint later reuses that pass instead of running it again (#403, #813).
const REUSE = `${GATE_DIR}/reuse`;
const recordPath = (step) =>
  `${REUSE}/${step.name.replace(/[^\w.-]/g, "_")}.json`;
const reuseKey = (step, files) =>
  createHash("sha256")
    .update(
      reuseInputs({
        step,
        files: [...files].map((path) => [path, fileDigest(path)]),
        lock: fileDigest("package-lock.json"),
        node: process.version,
      }),
    )
    .digest("hex");
const startedAt = git("rev-parse", "HEAD").trim();

const plan = planTier(tier, gateSteps(changed, { economy, sim, touched }));
if (plan.kind === "invalid") {
  console.error(`gate: ${plan.message}`);
  process.exit(2);
}
const { steps } = plan;
if (tier === "fast") {
  console.log(
    changed.length === 0
      ? "gate fast: no changed code files; typecheck only."
      : `gate fast: ${String(changed.length)} changed code file(s).`,
  );
} else if (tier === "merge") {
  console.log("gate merge: the whole-tree checks and the unit tests (#617).");
} else if (simReason === "economy") {
  console.log(
    "gate full: economy code changed; sim tests and strict strategy lab run too.",
  );
} else if (simReason === "sim") {
  console.log(
    "gate full: sim or toolchain code changed; sim tests run too (strategy lab skipped).",
  );
} else if (simReason === "ci") {
  console.log(
    "gate full: CI backstop; sim tests run too (strategy lab skipped).",
  );
} else {
  console.log(
    "gate full: no economy or sim code changed; sim tests and strategy lab skipped.",
  );
}

const LOGS = `${GATE_DIR}/logs`;
mkdirSync(LOGS, { recursive: true });
// A full run replaces the last pass: only a green run earns it back.
if (tier === "full") rmSync(MARKER, { force: true });
const logPath = (step) => `${LOGS}/${step.name.replace(/[^\w.-]/g, "_")}.log`;
const width = Math.max(...steps.map((step) => step.name.length));
const outcomes = new Map();
const running = new Set();
const children = new Set();
const began = performance.now();

// A Ctrl-C or a timeout stops the whole gate: dev servers, Chrome, and
// the emulator must not outlive it. Each step leads its own process group.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    for (const child of children) {
      try {
        if (process.platform === "win32") child.kill(signal);
        else process.kill(-child.pid, signal);
      } catch {
        // Already gone.
      }
    }
    console.log(`\ngate ${tier}: stopped by ${signal}`);
    process.exit(128 + constants.signals[signal]);
  });
}

function settle(step, outcome) {
  outcomes.set(step.name, outcome);
  console.log(summaryLine(step.name, outcome, width));
}

function run(step) {
  running.add(step.name);
  const log = openSync(logPath(step), "w");
  const started = performance.now();
  return new Promise((resolve) => {
    let finished = false;
    const finish = (code) => {
      // A spawn error may be followed by close; count the step once.
      if (finished) return;
      finished = true;
      children.delete(child);
      closeSync(log);
      running.delete(step.name);
      const seconds = (performance.now() - started) / 1000;
      settle(
        step,
        code === 0
          ? { kind: "passed", seconds }
          : { kind: "failed", seconds, code },
      );
      resolve();
    };
    const childEnv = {
      ...process.env,
      FORCE_COLOR: "0",
      NO_COLOR: "1",
      ...step.env,
    };
    delete childEnv.VISUAL_ONLY;
    delete childEnv.VISUAL_URL;
    const child = spawn(step.command, step.args, {
      stdio: ["ignore", log, log],
      shell: process.platform === "win32",
      detached: process.platform !== "win32",
      env: childEnv,
    });
    children.add(child);
    child.on("error", (error) => {
      console.error(`gate: ${step.name} did not start: ${error.message}`);
      finish(127);
    });
    child.on("close", (code, signal) => finish(code ?? (signal ? 128 : 1)));
  });
}

const inFlight = new Set();
for (;;) {
  const { start, skip } = nextMoves(steps, outcomes, running);
  for (const { step, because } of skip) {
    settle(step, { kind: "skipped", because });
  }
  let reusedNow = 0;
  for (const step of start) {
    const key = step.reusable ? reuseKey(step, stepClosure(step)) : undefined;
    const reused =
      key === undefined
        ? undefined
        : reusedOutcome(step, key, parsePass(read(recordPath(step))));
    if (reused !== undefined) {
      settle(step, reused);
      reusedNow += 1;
      continue;
    }
    const job = run(step).then(() => {
      inFlight.delete(job);
      if (key === undefined) return;
      // A green run earns a record only if its inputs did not change while it ran: the
      // closure is read again now, so an edit mid-run is caught.
      const move = recordMove({
        passed: outcomes.get(step.name)?.kind === "passed",
        before: key,
        after: reuseKey(step, stepClosure(step)),
      });
      if (move === "write") {
        mkdirSync(REUSE, { recursive: true });
        writeFileSync(
          recordPath(step),
          JSON.stringify({ key, sha: startedAt }),
        );
      } else {
        rmSync(recordPath(step), { force: true });
      }
    });
    inFlight.add(job);
  }
  // A reused step settles at once: look again before waiting, so the next one starts now.
  if (reusedNow > 0 || (skip.length > 0 && start.length === 0)) continue;
  if (inFlight.size === 0) break;
  await Promise.race(inFlight);
}

for (const step of steps) {
  if (outcomes.get(step.name)?.kind !== "failed") continue;
  const path = logPath(step);
  const text = readFileSync(path, "utf8");
  // CI throws the log folder away, so it gets the whole log.
  if (process.env.CI) {
    console.log(`\n--- ${step.name}: ${path}`);
    console.log(text.trimEnd());
  } else {
    console.log(`\n--- ${step.name}: last lines of ${path}`);
    console.log(logTail(text));
  }
}
const outcomeList = [...outcomes.values()];
const total = totalLine(tier, outcomeList, (performance.now() - began) / 1000);
console.log(`\n${total}`);
const code = exitCode(outcomeList);
if (before !== undefined) {
  const after = treeState();
  const move = markerAfterFull({
    green: code === 0,
    headBefore: before.head,
    headAfter: after.head,
    cleanBefore: before.clean,
    cleanAfter: after.clean,
    summary: total,
  });
  if (move.kind === "write") {
    writeFileSync(MARKER, markerText(move.marker));
    console.log(
      `gate full: signoff ready for ${move.marker.sha.slice(0, 7)}; after the push, run npm run gate -- signoff.`,
    );
  } else {
    console.log(`gate full: no signoff marker (${move.reason}).`);
  }
}
process.exit(code);
