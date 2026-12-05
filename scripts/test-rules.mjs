/* global process */
// Runs the Firestore rules tests, then the field-log reader, in the emulator.
// firebase-tools needs Java 21+; resolves JAVA_HOME_21_X64 (CI), JAVA_HOME,
// working system java, or an installed mise/Linux Java 21 JDK (#831).
import { spawnSync } from "node:child_process";
import { javaEnv } from "../tools/toolchain.ts";

const env = javaEnv();
const result = spawnSync(
  "npx",
  [
    "firebase",
    "emulators:exec",
    "--only",
    "firestore",
    "--project",
    "demo-dad-friendly",
    "vitest run --config rules-test/vitest.config.ts && vitest run --config tools/vitest.config.ts",
  ],
  { stdio: "inherit", env },
);
process.exit(result.status ?? 1);
