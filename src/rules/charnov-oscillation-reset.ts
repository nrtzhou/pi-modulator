import { applyEditFragments, type RepairEvent, type RepairModification } from "../repair-evidence.ts";

// Upstream ID: guard / charnov-oscillation-reset (independent implementation).
// This module only enhances R08; it never emits a standalone candidate, reads
// files, runs Git or clears history.

export interface OscillationInput {
  events: RepairEvent[];
  streakStartOrder: number;
  modifications: RepairModification[];
  baselineStates: Map<string, string>;
}

export interface OscillationSummary {
  path: string;
  pathCount: number;
  roundTrips: number;
  statePhrase: string;
  factKey: string;
}

interface PathStep {
  order: number;
  text?: string;
  modification?: RepairModification;
}

const PHRASE_REVERTED = "已回到修改前内容";
const PHRASE_RETURNED = "回到此前状态";
const PHRASE_REMAINING = "仍有修改保留";

function fragmentKey(oldText: string, newText: string): string {
  return JSON.stringify([oldText, newText]);
}

function trackFragmentInverse(
  unmatched: Map<string, number>,
  modification: RepairModification,
): number {
  if (modification.kind === "write") {
    unmatched.clear();
    return 0;
  }
  let matches = 0;
  for (const fragment of modification.fragments) {
    const inverse = fragmentKey(fragment.newText, fragment.oldText);
    const available = unmatched.get(inverse) ?? 0;
    if (available > 0) {
      if (available === 1) unmatched.delete(inverse);
      else unmatched.set(inverse, available - 1);
      matches += 1;
    } else {
      const key = fragmentKey(fragment.oldText, fragment.newText);
      unmatched.set(key, (unmatched.get(key) ?? 0) + 1);
    }
  }
  return matches;
}

function applyStepState(state: string | null, modification: RepairModification): string | null {
  if (modification.kind === "write") return modification.content;
  if (state === null) return null;
  return applyEditFragments(state, modification.fragments);
}

interface PathAnalysis {
  path: string;
  lastOrder: number;
  roundTrips: number;
  phrase: string;
}

function pathPhrase(
  initialState: string | null,
  state: string | null,
  statesBeforeLastModification: Set<string>,
  unmatched: Map<string, number>,
  hadModification: boolean,
  roundTrips: number,
): string {
  if (!hadModification) return PHRASE_REMAINING;
  if (initialState !== null && state === initialState) return PHRASE_REVERTED;
  if (state !== null && statesBeforeLastModification.has(state)) return PHRASE_RETURNED;
  if (initialState === null && state === null && unmatched.size === 0 && roundTrips > 0) return PHRASE_REVERTED;
  return PHRASE_REMAINING;
}

function analyzePath(
  path: string,
  modifications: RepairModification[],
  reads: Array<{ order: number; text: string }>,
  initialState: string | null,
): PathAnalysis {
  const steps: PathStep[] = [
    ...reads.map((read) => ({ order: read.order, text: read.text })),
    ...modifications.map((modification) => ({ order: modification.order, modification })),
  ].sort((left, right) => left.order - right.order);
  let state = initialState;
  const seenStates = new Set<string>();
  if (state !== null) seenStates.add(state);
  let statesBeforeLastModification = new Set(seenStates);
  const unmatched = new Map<string, number>();
  let roundTrips = 0;
  let hadModification = false;
  let lastModificationOrder = -1;
  for (const step of steps) {
    if (step.modification === undefined) {
      if (step.text !== undefined) {
        state = step.text;
        seenStates.add(state);
      }
      continue;
    }
    const modification = step.modification;
    hadModification = true;
    lastModificationOrder = modification.order;
    statesBeforeLastModification = new Set(seenStates);
    const inverseMatches = trackFragmentInverse(unmatched, modification);
    const nextState = applyStepState(state, modification);
    const stateReturned =
      nextState !== null && nextState !== state && statesBeforeLastModification.has(nextState);
    if (stateReturned || inverseMatches > 0) roundTrips += Math.max(stateReturned ? 1 : 0, inverseMatches);
    state = nextState;
    if (state !== null) seenStates.add(state);
  }
  const phrase = pathPhrase(initialState, state, statesBeforeLastModification, unmatched, hadModification, roundTrips);
  return { path, lastOrder: lastModificationOrder, roundTrips, phrase };
}

function aggregatePhrase(analyses: PathAnalysis[]): string {
  if (analyses.every((item) => item.phrase === PHRASE_REVERTED)) return PHRASE_REVERTED;
  if (analyses.every((item) => item.phrase !== PHRASE_REMAINING)) return PHRASE_RETURNED;
  return PHRASE_REMAINING;
}

export function collectOscillationSummary(input: OscillationInput): OscillationSummary | null {
  const modificationsByPath = new Map<string, RepairModification[]>();
  for (const modification of input.modifications) {
    const list = modificationsByPath.get(modification.path) ?? [];
    list.push(modification);
    modificationsByPath.set(modification.path, list);
  }
  if (modificationsByPath.size === 0) return null;
  const readsByPath = new Map<string, Array<{ order: number; text: string }>>();
  for (const event of input.events) {
    if (event.type !== "read" || event.order <= input.streakStartOrder) continue;
    const list = readsByPath.get(event.path) ?? [];
    list.push({ order: event.order, text: event.text });
    readsByPath.set(event.path, list);
  }
  const oscillating: PathAnalysis[] = [];
  for (const [path, modifications] of modificationsByPath) {
    const analysis = analyzePath(
      path,
      modifications,
      readsByPath.get(path) ?? [],
      input.baselineStates.get(path) ?? null,
    );
    if (analysis.roundTrips > 0) oscillating.push(analysis);
  }
  if (oscillating.length === 0) return null;
  oscillating.sort((left, right) => right.lastOrder - left.lastOrder || left.path.localeCompare(right.path));
  const primary = oscillating[0];
  const roundTrips = oscillating.reduce((total, item) => total + item.roundTrips, 0);
  const statePhrase = aggregatePhrase(oscillating);
  return {
    path: primary.path,
    pathCount: oscillating.length,
    roundTrips,
    statePhrase,
    factKey: JSON.stringify([primary.path, oscillating.length, roundTrips, statePhrase]),
  };
}

export function buildOscillationHintFragment(summary: OscillationSummary, includePath: boolean): string {
  let scope: string;
  if (includePath) {
    scope = summary.pathCount > 1 ? `${summary.path} 等 ${summary.pathCount} 个文件` : summary.path;
    return `当前变化：${scope} 往返 ${summary.roundTrips} 次（${summary.statePhrase}，未重新检查）。`;
  }
  if (summary.pathCount > 1) scope = `${summary.pathCount} 个文件的已验证修改往返 ${summary.roundTrips} 次`;
  else scope = `已验证修改往返 ${summary.roundTrips} 次`;
  return `当前变化：${scope}（${summary.statePhrase}，未重新检查）。`;
}
