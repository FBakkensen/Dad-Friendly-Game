import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";
import {
  envWithBin,
  javaEnv,
  resolveJavaHome,
  resolveNodeBin,
} from "./toolchain.ts";

describe("resolveNodeBin", () => {
  it("returns undefined when current Node major already matches .nvmrc", () => {
    expect(
      resolveNodeBin({
        wanted: "24.21.0",
        currentVersion: "v24.21.0",
        env: { HOME: "/home/dad" },
        exists: () => true,
        listDir: () => ["24.21.0"],
      }),
    ).toBeUndefined();
    expect(
      resolveNodeBin({
        wanted: "24.21.0",
        currentVersion: "v24.10.0",
        env: { HOME: "/home/dad" },
        exists: () => true,
        listDir: () => ["24.21.0"],
      }),
    ).toBeUndefined();
  });

  it("finds the exact mise Node install when running on a different Node major", () => {
    const target = "/home/dad/.local/share/mise/installs/node/24.21.0/bin";
    expect(
      resolveNodeBin({
        wanted: "24.21.0",
        currentVersion: "v26.14.0",
        env: { HOME: "/home/dad" },
        exists: (p) => p === `${target}/node`,
        listDir: () => [],
      }),
    ).toBe(target);
  });

  it("picks the highest installed matching major in mise when exact version differs", () => {
    const root = "/data/mise/installs/node";
    const target = `${root}/24.22.1/bin`;
    expect(
      resolveNodeBin({
        wanted: "24.21.0",
        currentVersion: "v26.14.0",
        env: { MISE_DATA_DIR: "/data/mise" },
        exists: (p) =>
          p === `${target}/node` || p === `${root}/24.9.0/bin/node`,
        listDir: (dir) =>
          dir === root ? ["24.9.0", "24.22.1", "26.14.0", "latest"] : [],
      }),
    ).toBe(target);
  });

  it("falls back to /opt/nvm or NVM_DIR installs when mise has no matching Node", () => {
    const nvmBin = "/opt/nvm/versions/node/v24.21.0/bin";
    expect(
      resolveNodeBin({
        wanted: "24.21.0",
        currentVersion: "v22.0.0",
        env: { HOME: "/home/dad" },
        exists: (p) => p === `${nvmBin}/node`,
        listDir: (dir) =>
          dir === "/opt/nvm/versions/node" ? ["v22.0.0", "v24.21.0"] : [],
      }),
    ).toBe(nvmBin);
  });

  it("returns undefined without throwing on non-numeric .nvmrc aliases", () => {
    for (const wanted of ["lts/*", "lts/krypton", "node", "[invalid"]) {
      expect(
        resolveNodeBin({
          wanted,
          currentVersion: "v26.14.0",
          env: { HOME: "/home/dad" },
          exists: () => true,
          listDir: () => ["24.21.0"],
        }),
      ).toBeUndefined();
    }
  });

  it("returns undefined when no matching Node binary is installed", () => {
    expect(
      resolveNodeBin({
        wanted: "24.21.0",
        currentVersion: "v26.14.0",
        env: { HOME: "/home/dad" },
        exists: () => false,
        listDir: () => [],
      }),
    ).toBeUndefined();
  });
});

describe("resolveJavaHome", () => {
  const jdk21 = 'openjdk version "21.0.13.1" 2026-11-17 LTS';
  const jdk17 = 'openjdk version "17.0.12" 2024-07-16';

  it("prefers JAVA_HOME_21_X64 over JAVA_HOME and system java when it is Java 21+", () => {
    expect(
      resolveJavaHome({
        env: {
          JAVA_HOME_21_X64: "/usr/lib/jvm/temurin-21",
          JAVA_HOME: "/usr/lib/jvm/default",
        },
        exists: () => false,
        listDir: () => [],
        javaVersion: (bin) =>
          bin === "/usr/lib/jvm/temurin-21/bin/java" ? jdk21 : jdk17,
      }),
    ).toBe("/usr/lib/jvm/temurin-21");
  });

  it("uses JAVA_HOME when JAVA_HOME_21_X64 is unset and JAVA_HOME is Java 21+", () => {
    expect(
      resolveJavaHome({
        env: { JAVA_HOME: "/usr/lib/jvm/java-21" },
        exists: () => false,
        listDir: () => [],
        javaVersion: (bin) =>
          bin === "/usr/lib/jvm/java-21/bin/java" ? jdk21 : undefined,
      }),
    ).toBe("/usr/lib/jvm/java-21");
  });

  it("falls through when JAVA_HOME points to Java < 21", () => {
    const mise21 = "/home/dad/.local/share/mise/installs/java/21";
    expect(
      resolveJavaHome({
        env: { HOME: "/home/dad", JAVA_HOME: "/usr/lib/jvm/java-17" },
        exists: (p) => p === `${mise21}/bin/java`,
        listDir: () => ["21"],
        javaVersion: (bin) =>
          bin === "/usr/lib/jvm/java-17/bin/java" ? jdk17 : undefined,
      }),
    ).toBe(mise21);

    expect(
      resolveJavaHome({
        env: { HOME: "/home/dad", JAVA_HOME: "/usr/lib/jvm/java-17" },
        exists: () => false,
        listDir: () => [],
        javaVersion: (bin) => (bin === "java" ? jdk21 : jdk17),
      }),
    ).toBeUndefined();
  });

  it("returns undefined when java on PATH is already Java 21+ and no JAVA_HOME is set", () => {
    expect(
      resolveJavaHome({
        env: { HOME: "/home/dad" },
        exists: () => true,
        listDir: () => ["21"],
        javaVersion: () => jdk21,
      }),
    ).toBeUndefined();
  });

  it("falls back to mise Java 21 when java on PATH is older than 21", () => {
    const javaHome = "/home/dad/.local/share/mise/installs/java/21";
    expect(
      resolveJavaHome({
        env: { HOME: "/home/dad" },
        exists: (p) => p === `${javaHome}/bin/java`,
        listDir: () => ["21"],
        javaVersion: () => jdk17,
      }),
    ).toBe(javaHome);
  });

  it("finds mise Java 21 when the default java shim fails", () => {
    const javaHome = "/home/dad/.local/share/mise/installs/java/21";
    expect(
      resolveJavaHome({
        env: { HOME: "/home/dad" },
        exists: (p) => p === `${javaHome}/bin/java`,
        listDir: () => ["21", "21.0.13.1+2.0.LTS"],
        javaVersion: () => undefined,
      }),
    ).toBe(javaHome);
  });

  it("finds dotless GA and vendor-prefixed mise Java >= 21 installs", () => {
    const root = "/xdg/mise/installs/java";
    const gaHome = `${root}/21+35`;
    expect(
      resolveJavaHome({
        env: { XDG_DATA_HOME: "/xdg" },
        exists: (p) => p === `${gaHome}/bin/java`,
        listDir: (dir) => (dir === root ? ["17.0.9", "21+35"] : []),
        javaVersion: () => undefined,
      }),
    ).toBe(gaHome);

    const vendorHome = `${root}/temurin-21.0.5+11.0.LTS`;
    expect(
      resolveJavaHome({
        env: { XDG_DATA_HOME: "/xdg" },
        exists: (p) => p === `${vendorHome}/bin/java`,
        listDir: (dir) =>
          dir === root ? ["openjdk-17.0.2", "temurin-21.0.5+11.0.LTS"] : [],
        javaVersion: () => undefined,
      }),
    ).toBe(vendorHome);
  });

  it("falls back to standard Linux JDK paths when mise has no Java", () => {
    const jdk = "/usr/lib/jvm/java-21-openjdk";
    expect(
      resolveJavaHome({
        env: { HOME: "/home/dad" },
        exists: (p) => p === `${jdk}/bin/java`,
        listDir: () => [],
        javaVersion: () => undefined,
      }),
    ).toBe(jdk);
  });

  it("returns undefined when no working Java can be found", () => {
    expect(
      resolveJavaHome({
        env: { HOME: "/home/dad" },
        exists: () => false,
        listDir: () => [],
        javaVersion: () => undefined,
      }),
    ).toBeUndefined();
  });
});

describe("javaEnv", () => {
  const jdk21 = 'openjdk version "21.0.13.1" 2026-11-17 LTS';
  const jdk17 = 'openjdk version "17.0.12" 2024-07-16';

  it("drops a stale JAVA_HOME (< 21) when java on PATH is already Java 21+", () => {
    const base: NodeJS.ProcessEnv = {
      PATH: "/usr/bin",
      JAVA_HOME: "/usr/lib/jvm/java-17",
    };
    const next = javaEnv({
      env: base,
      exists: () => false,
      listDir: () => [],
      javaVersion: (bin) => (bin === "java" ? jdk21 : jdk17),
    });
    expect(next["JAVA_HOME"]).toBeUndefined();
    expect("JAVA_HOME" in next).toBe(false);
    expect(next["PATH"]).toBe("/usr/bin");
    expect(base["JAVA_HOME"]).toBe("/usr/lib/jvm/java-17");
  });

  it("sets JAVA_HOME and prepends bin to PATH when a fallback JDK 21 is resolved", () => {
    const mise21 = "/home/dad/.local/share/mise/installs/java/21";
    const next = javaEnv({
      env: {
        HOME: "/home/dad",
        PATH: "/usr/bin",
        JAVA_HOME: "/usr/lib/jvm/java-17",
      },
      exists: (p) => p === `${mise21}/bin/java`,
      listDir: () => ["21"],
      javaVersion: (bin) =>
        bin === "/usr/lib/jvm/java-17/bin/java" ? jdk17 : undefined,
    });
    expect(next["JAVA_HOME"]).toBe(mise21);
    expect(next["PATH"]).toBe(`${mise21}/bin${delimiter}/usr/bin`);
  });
});

describe("envWithBin", () => {
  it("prepends binDir to PATH and optionally sets JAVA_HOME without mutating input", () => {
    const base: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin", KEEP: "1" };
    const next = envWithBin(base, "/opt/jdk/bin", "/opt/jdk");
    expect(next["PATH"]).toBe(`/opt/jdk/bin${delimiter}/usr/bin:/bin`);
    expect(next["JAVA_HOME"]).toBe("/opt/jdk");
    expect(next["KEEP"]).toBe("1");
    expect(base["PATH"]).toBe("/usr/bin:/bin");
    expect(base["JAVA_HOME"]).toBeUndefined();
  });
});
