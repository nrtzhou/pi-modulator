function createSeededPrng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(values, nextRandom) {
  const shuffled = [...values];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRandom() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export function randomizeGroupOrder({ taskIds, groups, seed }) {
  if (!Array.isArray(taskIds) || taskIds.length === 0) {
    throw new Error("taskIds must be a non-empty array");
  }
  if (!Array.isArray(groups) || groups.length === 0) {
    throw new Error("groups must be a non-empty array");
  }
  if (new Set(taskIds).size !== taskIds.length) {
    throw new Error("taskIds must be unique");
  }
  if (new Set(groups).size !== groups.length) {
    throw new Error("groups must be unique");
  }
  if (!Number.isInteger(seed)) {
    throw new Error(`seed must be an integer, got ${String(seed)}`);
  }

  const nextRandom = createSeededPrng(seed);
  const orders = {};
  for (const taskId of [...taskIds].sort()) {
    orders[taskId] = shuffle([...groups].sort(), nextRandom);
  }
  return { seed, orders };
}

function validateMetadata(metadata) {
  if (!metadata || typeof metadata !== "object") {
    throw new Error("metadata is required");
  }
  for (const key of ["provenance", "permissions", "inference", "budget"]) {
    if (metadata[key] === undefined || metadata[key] === null) {
      throw new Error(`manifest metadata.${key} is required`);
    }
  }
  if (!Number.isInteger(metadata.randomOrderSeed)) {
    throw new Error(
      `metadata.randomOrderSeed must be an integer, got ${String(metadata.randomOrderSeed)}`,
    );
  }
}

function buildStartingPointFixtures(tasks, startingPoints) {
  if (!startingPoints || typeof startingPoints !== "object") {
    throw new Error("startingPoints are required for every task");
  }
  return tasks.map((task) => {
    if (task.split !== "tuning" && task.split !== "holdout") {
      throw new Error(`task ${task.id} has invalid split: ${String(task.split)}`);
    }
    const startingPoint = startingPoints[task.id];
    if (
      !startingPoint ||
      typeof startingPoint.fixtureDigest !== "string" ||
      typeof startingPoint.baseCommit !== "string"
    ) {
      throw new Error(`missing starting point for task ${task.id}`);
    }
    return {
      taskId: task.id,
      split: task.split,
      fixtureDigest: startingPoint.fixtureDigest,
      baseCommit: startingPoint.baseCommit,
    };
  });
}

export function buildEvaluationManifest({ metadata, tasks, startingPoints, groups }) {
  validateMetadata(metadata);
  if (!groups || typeof groups !== "object" || Object.keys(groups).length === 0) {
    throw new Error("groups must be a non-empty group definition object");
  }
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error("tasks must be a non-empty array");
  }
  const fixtures = buildStartingPointFixtures(tasks, startingPoints);
  return {
    schemaVersion: 1,
    provenance: metadata.provenance,
    startingPoint: { fixtures },
    permissions: metadata.permissions,
    inference: metadata.inference,
    budget: metadata.budget,
    randomOrder: randomizeGroupOrder({
      taskIds: tasks.map((task) => task.id),
      groups: Object.keys(groups),
      seed: metadata.randomOrderSeed,
    }),
    holdout: {
      taskIds: tasks.filter((task) => task.split === "holdout").map((task) => task.id),
      tuningTaskIds: tasks.filter((task) => task.split === "tuning").map((task) => task.id),
    },
  };
}
