import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const CLAUDE_RULES = join(ROOT, ".claude/rules");
const AGENTS_RULES = join(ROOT, ".agents/rules");
const AGENTS_SKILLS = join(ROOT, ".agents/skills");

/** Antigravity caps each rule file at 24,000 bytes. */
const MAX_RULE_BYTES = 24_000;
const VALID_TRIGGERS = new Set([
  "always_on",
  "glob",
  "model_decision",
  "manual",
]);

/**
 * Explicit harness pointer differences allowed between `.agents/rules/*.md`
 * and `.claude/rules/*.md`. Any other divergence fails the test.
 */
const RULE_SUBSTITUTIONS: readonly (readonly [from: string, to: string])[] = [
  [
    "The superpowers skills (`.agents/skills/`) are the workflow",
    "The superpowers plugin is the workflow",
  ],
  [
    "The superpowers skills (`.agents/skills/`, vendored from `obra/superpowers` v7.0.2; Antigravity tool mapping in `.agents/skills/using-superpowers/references/antigravity-tools.md`) are the dev workflow. Use its skills as they say. This file maps a sitting onto those skills and lists the few places the project differs. Session rules, such as committing and pushing as work lands, are in `AGENTS.md`.",
    "The superpowers plugin (`superpowers@claude-plugins-official`, enabled in `.claude/settings.json`) is the dev workflow. Use its skills as they say. This file maps a sitting onto those skills and lists the few places the project differs. Cloud-session rules, such as committing and pushing as work lands, are in `CLAUDE.md`.",
  ],
  [".agents/rules/", ".claude/rules/"],
  [
    "(`AGENTS.md`, Antigravity sessions)",
    "(`CLAUDE.md`, Claude Code cloud sessions)",
  ],
  ["(`AGENTS.md`)", "(`CLAUDE.md`)"],
];

const SUPERPOWERS_SKILLS = [
  "brainstorming",
  "writing-plans",
  "subagent-driven-development",
  "executing-plans",
  "test-driven-development",
  "systematic-debugging",
  "verification-before-completion",
  "requesting-code-review",
  "finishing-a-development-branch",
  "using-git-worktrees",
] as const;

/** Scripts and offers intentionally omitted when vendoring `obra/superpowers` into `.agents/skills/`. */
const REMOVED_VENDORED_REFS = [
  "start-server.sh",
  "stop-server.sh",
  "visual-companion.md",
  "visual companion",
  "condition-based-waiting-example.ts",
  "render-graphs.js",
] as const;

function splitFrontmatter(text: string): {
  readonly frontmatter: string | undefined;
  readonly body: string;
} {
  const match = text.match(/^---\n([\s\S]*?)\n---\n+/);
  if (match === null) {
    return { frontmatter: undefined, body: text };
  }
  return { frontmatter: match[1], body: text.slice(match[0].length) };
}

function normalizeAgentRule(body: string): string {
  let out = body;
  for (const [from, to] of RULE_SUBSTITUTIONS) {
    out = out.replaceAll(from, to);
  }
  for (const skill of SUPERPOWERS_SKILLS) {
    out = out.replaceAll(`\`${skill}\``, `\`superpowers:${skill}\``);
  }
  return out;
}

function claudePaths(frontmatter: string | undefined): readonly string[] {
  if (frontmatter === undefined) return [];
  return [...frontmatter.matchAll(/^\s*-\s*"([^"]+)"\s*$/gm)].map(
    (match) => match[1] ?? "",
  );
}

function agentGlobs(frontmatter: string): readonly string[] {
  const match = frontmatter.match(/^globs:\s*"([^"]+)"\s*$/m);
  if (match?.[1] === undefined) return [];
  return match[1].split(",").map((item) => item.trim());
}

function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(heading);
  if (start === -1) return "";
  const next = markdown.indexOf("\n## ", start + heading.length);
  return (
    next === -1 ? markdown.slice(start) : markdown.slice(start, next)
  ).trim();
}

function walkMarkdown(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkMarkdown(full));
    } else if (entry.name.endsWith(".md")) {
      files.push(full);
    }
  }
  return files;
}

describe(".agents/rules and .claude/rules stay in sync", () => {
  const claudeFiles = readdirSync(CLAUDE_RULES)
    .filter((name) => name.endsWith(".md"))
    .sort();
  const agentFiles = readdirSync(AGENTS_RULES)
    .filter((name) => name.endsWith(".md"))
    .sort();

  it("have the exact same rule file set", () => {
    expect(agentFiles).toEqual(claudeFiles);
  });

  it.each(claudeFiles)(
    "%s keeps valid Antigravity frontmatter and identical body",
    (file) => {
      const claudeText = readFileSync(join(CLAUDE_RULES, file), "utf8");
      const agentText = readFileSync(join(AGENTS_RULES, file), "utf8");

      expect(Buffer.byteLength(agentText, "utf8")).toBeLessThanOrEqual(
        MAX_RULE_BYTES,
      );

      const claude = splitFrontmatter(claudeText);
      const agent = splitFrontmatter(agentText);
      expect(agent.frontmatter).toBeDefined();

      const trigger = agent.frontmatter?.match(/^trigger:\s*(\S+)\s*$/m)?.[1];
      expect(trigger).toBeDefined();
      expect(VALID_TRIGGERS.has(trigger ?? "")).toBe(true);

      const paths = claudePaths(claude.frontmatter);
      if (paths.length > 0) {
        expect(trigger).toBe("glob");
        expect(agentGlobs(agent.frontmatter ?? "")).toEqual(paths);
      } else {
        expect(trigger).toBe("always_on");
      }

      expect(normalizeAgentRule(agent.body)).toBe(claude.body);
    },
  );

  it("keeps the shared Commands section of AGENTS.md and CLAUDE.md in sync", () => {
    const claudeMd = readFileSync(join(ROOT, "CLAUDE.md"), "utf8");
    const agentsMd = readFileSync(join(ROOT, "AGENTS.md"), "utf8");

    expect(
      section(agentsMd, "## Commands").replaceAll(
        ".agents/rules/",
        ".claude/rules/",
      ),
    ).toBe(section(claudeMd, "## Commands"));
  });

  it("has no dangling references to omitted upstream Superpowers scripts", () => {
    const markdownFiles = walkMarkdown(AGENTS_SKILLS);
    expect(markdownFiles.length).toBeGreaterThan(0);
    for (const file of markdownFiles) {
      const content = readFileSync(file, "utf8").toLowerCase();
      for (const removed of REMOVED_VENDORED_REFS) {
        expect(content, `${file} references removed ${removed}`).not.toContain(
          removed,
        );
      }
    }
  });
});
