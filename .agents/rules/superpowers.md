---
trigger: always_on
description: Superpowers autonomous dev workflow (vendored in .agents/skills/) and Dad-Friendly Game project overrides.
---

# Superpowers

The superpowers skills (`.agents/skills/`, vendored from `obra/superpowers` v7.0.2; Antigravity tool mapping in `.agents/skills/using-superpowers/references/antigravity-tools.md`) are the dev workflow. Use its skills as they say. This file maps a sitting onto those skills and lists the few places the project differs. Session rules, such as committing and pushing as work lands, are in `AGENTS.md`.

## A sitting, start to finish

1. **Pick:** the what-next skill (ours; superpowers has no work picker). A thread started on an issue has its pick. Claim it with the triage labels (github-issues). Work is picked in the road's order (#563), foundations first.
2. **Issue:** the github-issues skill (ours). Every sliver has an issue before code. An idea of Flemming's is recorded as an `idea` issue and answered at once (github-issues, Ideas). It reaches Design only when its turn on the road comes.
3. **Design:** `brainstorming`.
4. **Plan:** `writing-plans`, for one sliver only. A design that spans several slivers is split first (Specs and plans, below).
5. **Build:** `subagent-driven-development`, or `executing-plans` for a plan of a few tasks. `test-driven-development` and `systematic-debugging` as they say.
6. **Prove:** `verification-before-completion`. The evidence is the gate and `npm run play` (`dad-friendly-work.md`).
7. **Review and ship:** the ship-sitting skill (ours). It runs `requesting-code-review`, then `finishing-a-development-branch` with the PR option, opens the PR after the fast gate, resolves every Claude review thread on the fast gate first, then runs the full gate and signoff once on the final commit, and squash-merges once every check is green. The sitting ends at the merge.

## Where we differ

- **Specs for big designs.** A brainstorm whose design spans several slivers produces one spec. After the spec is approved, do not go to writing-plans (this replaces brainstorming's handoff). The spec ships as its own PR on a parent issue and is split into sliver issues under it. Each later sitting plans one sliver from that spec (no new brainstorm), builds it, and ships one PR. A small change does its short design, plan, and build in one sitting and one PR. Plans are committed with the sliver.
- **Name the shared module.** A plan names the existing module each new behaviour goes into, or says why it needs a new one. A mechanism that already exists (a guard, a hold, a helper) is extended, never copied into a second home.
- **Finishing is always a PR.** In `finishing-a-development-branch`, do not show the menu: the choice is "Push and create a Pull Request" against `main`. A local merge would stay in a cloud container that gets thrown away. Its test suite before the PR is `npm run gate -- fast`; the full gate runs once on the final commit after `claude-review` is green and every thread is resolved (#813). When a plan says to use finishing-a-development-branch, use the ship-sitting skill instead; it reviews, calls finishing, and merges.
- **Three stops while running a plan.** Besides superpowers' own stop reasons, stop for only three things:
  - a guardrail limit in `src/lab/targets.ts`;
  - an approved milestone mark, line of copy, or piece of art;
  - PixelLab spend (the pixellab skill always asks first).

  Ask it as one question with three options and one recommended. Everything else is a ruling, as superpowers says: decide, record it in the ledger, and keep going. That includes prices, growth rates, and band scales inside the levers the plan agreed on. Rulings also go in the PR body (ship-sitting).

- **Agent-run sittings.** A thread on a claimed issue with no one in the conversation answers brainstorming's questions as rulings, approves its own design, and records both in the ledger and the PR body. A product or design call that is Flemming's, or one of the three stops, swaps the issue to `needs-you` (github-issues, Triage) and waits. The design of an `idea` is the exception: shaping ends with Flemming's yes, never the thread's own (github-issues, Ideas).
- **Worktrees.** None. Work in place on the sitting's branch. That is the declared preference `using-git-worktrees` asks for.
- **Style.** The three-option question is for picking work (what-next) and the three stops. Brainstorming asks its own way. Commit messages follow the repo's style (`M13-5: ...` or a plain sentence), not `feat:` prefixes.
