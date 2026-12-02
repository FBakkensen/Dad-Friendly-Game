import { parentPort, workerData } from "node:worker_threads";
import type { BuildingId } from "../src/city";
import { withFactors } from "../src/economy/factors";
import type { LedgerEntry } from "../src/lab/ledger";
import type { DecisionSample } from "../src/lab/measure";
import { parsePolicyExport, type Policy } from "../src/lab/policy";
import { discover } from "../src/lab/registry";
import type { RunLogData } from "../src/lab/run-log";
import { samplePolicy } from "../src/lab/tournament";

export type LabWorkerInit = {
  readonly policiesDir: string;
  readonly factors: Readonly<Record<string, number>>;
  readonly days: number;
  readonly untilBuilding?: BuildingId;
};

export type LabWorkerTask = {
  readonly index: number;
  readonly policyId: string;
  readonly seed: number;
};

type LabWorkerReply = {
  readonly kind: "done";
  readonly index: number;
  readonly samples: readonly DecisionSample[];
  readonly ledger?: LedgerEntry;
  readonly log?: RunLogData;
};

export type LabWorkerMessage = { readonly kind: "ready" } | LabWorkerReply;

/**
 * Worker thread for parallel strategy-lab runs (#813, #806). Discovers policies
 * once and returns only structured-cloneable samples, ledger, and run log (never
 * `Policy` functions), so the parent thread re-attaches `Policy` and merges in
 * exact deterministic order.
 */
async function start(): Promise<void> {
  const port = parentPort;
  if (port === null) {
    throw new Error("lab-worker must run inside a worker thread.");
  }
  const init = workerData as LabWorkerInit;
  const loaded = await discover(init.policiesDir, parsePolicyExport);
  const byId = new Map<string, Policy>(
    loaded.map((policy) => [policy.id, policy]),
  );
  const untilBuilding = init.untilBuilding;
  const sampleOptions =
    untilBuilding === undefined
      ? undefined
      : {
          until: (world: {
            readonly mountain: { readonly operational: readonly BuildingId[] };
          }) => world.mountain.operational.includes(untilBuilding),
        };
  port.on("message", (task: LabWorkerTask) => {
    const policy = byId.get(task.policyId);
    if (policy === undefined) {
      throw new Error(`lab-worker: unknown policy "${task.policyId}".`);
    }
    const result = withFactors(init.factors, () =>
      samplePolicy(policy, task.seed, init.days, sampleOptions),
    );
    const reply: LabWorkerReply = {
      kind: "done",
      index: task.index,
      samples: result.samples,
      ...(result.ledger === undefined ? {} : { ledger: result.ledger }),
      ...(result.log === undefined ? {} : { log: result.log }),
    };
    port.postMessage(reply);
  });
  const ready: LabWorkerMessage = { kind: "ready" };
  port.postMessage(ready);
}

void start();
