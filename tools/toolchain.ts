import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * Toolchain discovery for the gate and Firestore rules scripts (#831):
 * resolves an installed Node matching `.nvmrc` (mise or nvm) and a working
 * Java 21+ JDK (JAVA_HOME_21_X64, JAVA_HOME, working system `java`, mise,
 * or standard Linux JDK paths) so commands run cleanly without manual
 * `PATH` or `mise x` overrides.
 */

const LINUX_JDK21_CANDIDATES = [
  "/usr/lib/jvm/java-21-openjdk",
  "/usr/lib/jvm/java-21-openjdk-amd64",
  "/usr/lib/jvm/temurin-21-jdk-amd64",
];

function safeListDir(dir: string): readonly string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function defaultJavaProbe(): boolean {
  const result = spawnSync("java", ["-version"], { stdio: "ignore" });
  return result.error === undefined && result.status === 0;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value !== "" ? value : undefined;
}

function majorOf(version: string): string {
  return version.replace(/^v/, "").split(".")[0] ?? "";
}

function versionParts(name: string): readonly number[] {
  return name
    .replace(/^v/, "")
    .split(/[^0-9]+/)
    .filter((part) => part !== "")
    .map(Number);
}

function compareDesc(a: string, b: string): number {
  const pa = versionParts(a);
  const pb = versionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function miseDataDir(env: NodeJS.ProcessEnv): string | undefined {
  const explicit = nonEmpty(env["MISE_DATA_DIR"]);
  if (explicit !== undefined) return explicit;
  const xdg = nonEmpty(env["XDG_DATA_HOME"]);
  if (xdg !== undefined) return join(xdg, "mise");
  const home = nonEmpty(env["HOME"]);
  return home !== undefined ? join(home, ".local", "share", "mise") : undefined;
}

function findNodeInRoot(
  root: string,
  wanted: string,
  major: string,
  prefix: string,
  exists: (p: string) => boolean,
  listDir: (dir: string) => readonly string[],
): string | undefined {
  const direct = [
    join(root, `${prefix}${wanted}`, "bin"),
    join(root, `${prefix}${major}`, "bin"),
  ];
  for (const binDir of direct) {
    if (exists(join(binDir, "node"))) return binDir;
  }
  const pattern = new RegExp(`^${prefix}${major}\\.\\d`);
  const matches = listDir(root)
    .filter((name) => pattern.test(name))
    .sort(compareDesc);
  for (const name of matches) {
    const binDir = join(root, name, "bin");
    if (exists(join(binDir, "node"))) return binDir;
  }
  return undefined;
}

export interface ResolveNodeOptions {
  readonly wanted: string;
  readonly currentVersion: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly exists?: (p: string) => boolean;
  readonly listDir?: (dir: string) => readonly string[];
}

/**
 * Returns the `bin` directory of an installed Node whose major matches
 * `wanted` (`.nvmrc`) when `currentVersion` does not; returns `undefined`
 * when already matching or when no matching install is found.
 */
export function resolveNodeBin({
  wanted,
  currentVersion,
  env = process.env,
  exists = existsSync,
  listDir = safeListDir,
}: ResolveNodeOptions): string | undefined {
  const cleanWanted = wanted.trim().replace(/^v/, "");
  const major = majorOf(cleanWanted);
  if (major === "" || majorOf(currentVersion) === major) return undefined;

  const mise = miseDataDir(env);
  if (mise !== undefined) {
    const found = findNodeInRoot(
      join(mise, "installs", "node"),
      cleanWanted,
      major,
      "",
      exists,
      listDir,
    );
    if (found !== undefined) return found;
  }

  const home = nonEmpty(env["HOME"]);
  const nvmRoots = [
    nonEmpty(env["NVM_DIR"]) !== undefined
      ? join(env["NVM_DIR"] as string, "versions", "node")
      : undefined,
    "/opt/nvm/versions/node",
    home !== undefined ? join(home, ".nvm", "versions", "node") : undefined,
  ].filter((root): root is string => root !== undefined);

  for (const root of nvmRoots) {
    const found = findNodeInRoot(
      root,
      cleanWanted,
      major,
      "v",
      exists,
      listDir,
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

export interface ResolveJavaOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly exists?: (p: string) => boolean;
  readonly listDir?: (dir: string) => readonly string[];
  readonly probe?: () => boolean;
}

/**
 * Returns a Java 21+ `JAVA_HOME` when one is explicitly configured or needed
 * because `java` on `PATH` does not work (e.g. an unpinned `mise` shim).
 * Returns `undefined` when `java` on `PATH` already works or none is found.
 */
export function resolveJavaHome({
  env = process.env,
  exists = existsSync,
  listDir = safeListDir,
  probe = defaultJavaProbe,
}: ResolveJavaOptions = {}): string | undefined {
  const explicit =
    nonEmpty(env["JAVA_HOME_21_X64"]) ?? nonEmpty(env["JAVA_HOME"]);
  if (explicit !== undefined) return explicit;
  if (probe()) return undefined;

  const mise = miseDataDir(env);
  if (mise !== undefined) {
    const javaRoot = join(mise, "installs", "java");
    const direct21 = join(javaRoot, "21");
    if (exists(join(direct21, "bin", "java"))) return direct21;
    const versions = listDir(javaRoot)
      .filter((name) => /^\d+/.test(name) && Number(majorOf(name)) >= 21)
      .sort(compareDesc);
    for (const name of versions) {
      const candidate = join(javaRoot, name);
      if (exists(join(candidate, "bin", "java"))) return candidate;
    }
  }

  return LINUX_JDK21_CANDIDATES.find((dir) => exists(join(dir, "bin", "java")));
}

/** Returns a shallow copy of `env` with `binDir` prepended to `PATH` (and optional `JAVA_HOME`). */
export function envWithBin(
  env: NodeJS.ProcessEnv,
  binDir: string,
  javaHome?: string,
): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {
    ...env,
    PATH:
      env["PATH"] !== undefined && env["PATH"] !== ""
        ? `${binDir}${delimiter}${env["PATH"]}`
        : binDir,
  };
  if (javaHome !== undefined) next["JAVA_HOME"] = javaHome;
  return next;
}
