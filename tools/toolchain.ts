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

const MIN_JAVA_MAJOR = 21;
const LINUX_JDK21_CANDIDATES = [
  "/usr/lib/jvm/java-21-openjdk",
  "/usr/lib/jvm/java-21-openjdk-amd64",
  "/usr/lib/jvm/temurin-21-jdk-amd64",
];

/** Lists directory entries, returning `[]` if the directory does not exist or cannot be read. */
export function safeListDir(dir: string): readonly string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function defaultJavaVersion(bin: string): string | undefined {
  const result = spawnSync(bin, ["-version"], { encoding: "utf8" });
  if (result.error !== undefined || result.status !== 0) return undefined;
  return `${result.stderr}${result.stdout}`;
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

/** Extracts the JDK major version from `java -version` output (e.g. `version "21.0.13.1"` -> 21). */
function javaOutputMajor(output: string | undefined): number {
  if (output === undefined) return 0;
  const match = /version\s+"(\d+)/.exec(output);
  return match === null ? 0 : Number(match[1]);
}

/** Extracts the JDK major from a mise install folder (e.g. `21+35` or `temurin-21.0.5+11.0.LTS` -> 21). */
function javaDirMajor(name: string): number {
  const match = /(?:^|-)(\d+)/.exec(name);
  return match === null ? 0 : Number(match[1]);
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
 * when already matching, when `wanted` is not a numeric version, or when no
 * matching install is found.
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
  if (!/^\d+$/.test(major) || majorOf(currentVersion) === major) {
    return undefined;
  }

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

  const nvmDir = nonEmpty(env["NVM_DIR"]);
  const home = nonEmpty(env["HOME"]);
  const nvmRoots = [
    nvmDir !== undefined ? join(nvmDir, "versions", "node") : undefined,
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
  readonly javaVersion?: (bin: string) => string | undefined;
}

/**
 * Returns a Java 21+ `JAVA_HOME` when one is explicitly configured and passes
 * the Java 21+ version check, or when `java` on `PATH` is missing, failing
 * (e.g. an unpinned `mise` shim), or older than Java 21. Returns `undefined`
 * when `java` on `PATH` is already Java 21+ or when no fallback JDK is found.
 */
export function resolveJavaHome({
  env = process.env,
  exists = existsSync,
  listDir = safeListDir,
  javaVersion = defaultJavaVersion,
}: ResolveJavaOptions = {}): string | undefined {
  for (const key of ["JAVA_HOME_21_X64", "JAVA_HOME"] as const) {
    const dir = nonEmpty(env[key]);
    if (
      dir !== undefined &&
      javaOutputMajor(javaVersion(join(dir, "bin", "java"))) >= MIN_JAVA_MAJOR
    ) {
      return dir;
    }
  }
  if (javaOutputMajor(javaVersion("java")) >= MIN_JAVA_MAJOR) return undefined;

  const mise = miseDataDir(env);
  if (mise !== undefined) {
    const javaRoot = join(mise, "installs", "java");
    const direct21 = join(javaRoot, "21");
    if (exists(join(direct21, "bin", "java"))) return direct21;
    const versions = listDir(javaRoot)
      .filter((name) => javaDirMajor(name) >= MIN_JAVA_MAJOR)
      .sort(compareDesc);
    for (const name of versions) {
      const candidate = join(javaRoot, name);
      if (exists(join(candidate, "bin", "java"))) return candidate;
    }
  }

  return LINUX_JDK21_CANDIDATES.find((dir) => exists(join(dir, "bin", "java")));
}

/**
 * Builds the child env for tools that need Java 21+ (such as firebase-tools):
 * sets `JAVA_HOME` and prepends its `bin` when a JDK 21+ home is resolved, or
 * strips any stale `JAVA_HOME` (< 21) so the verified `java` on `PATH` is used.
 */
export function javaEnv(options: ResolveJavaOptions = {}): NodeJS.ProcessEnv {
  const base = options.env ?? process.env;
  const javaHome = resolveJavaHome(options);
  if (javaHome !== undefined) {
    return envWithBin(base, join(javaHome, "bin"), javaHome);
  }
  const next: NodeJS.ProcessEnv = { ...base };
  delete next["JAVA_HOME"];
  return next;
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
