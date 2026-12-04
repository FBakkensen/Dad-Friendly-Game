import { GOOD_IDS, type GoodId } from "./stock";

function goodAfterPrefix(key: string, prefix: string): GoodId | undefined {
  if (!key.startsWith(prefix)) {
    return undefined;
  }
  const suffix = key.slice(prefix.length);
  return GOOD_IDS.find((id) => id === suffix);
}

/**
 * Drops positive `assignedRuns` entries whose key starts with `prefix` and
 * whose good fails `keepGood`. Returns the original reference unchanged when
 * nothing is dropped, keeping `assignedRuns` sparse (spec rule 2.5, #781).
 */
export function pruneAssignedRunsByPrefix(
  assignedRuns: Readonly<Record<string, number>>,
  prefix: string,
  keepGood: (good: GoodId) => boolean,
): Readonly<Record<string, number>> {
  const shouldDrop = (key: string, count: number): boolean => {
    const good = goodAfterPrefix(key, prefix);
    return good !== undefined && count > 0 && !keepGood(good);
  };
  const entries = Object.entries(assignedRuns);
  if (!entries.some(([key, count]) => shouldDrop(key, count))) {
    return assignedRuns;
  }
  const next: Record<string, number> = {};
  for (const [key, count] of entries) {
    if (count > 0 && !shouldDrop(key, count)) {
      next[key] = count;
    }
  }
  return next;
}
