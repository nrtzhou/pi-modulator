const Z_95 = 1.959963984540054;
const UNKNOWN = "unknown";

const LANCZOS_COEFFICIENTS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function logGamma(z) {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let sum = LANCZOS_COEFFICIENTS[0];
  for (let i = 1; i < LANCZOS_COEFFICIENTS.length; i += 1) {
    sum += LANCZOS_COEFFICIENTS[i] / (shifted + i);
  }
  const t = shifted + LANCZOS_COEFFICIENTS.length - 1.5;
  return (
    0.5 * Math.log(2 * Math.PI) +
    (shifted + 0.5) * Math.log(t) -
    t +
    Math.log(sum)
  );
}

function logChoose(n, k) {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

function binomialCdfAtMost(k, n, p) {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  const logP = Math.log(p);
  const logQ = Math.log1p(-p);
  let sum = 0;
  for (let i = 0; i <= k; i += 1) {
    const logTerm = logChoose(n, i) + i * logP + (n - i) * logQ;
    sum += Math.exp(logTerm);
  }
  return Math.min(1, Math.max(0, sum));
}

export function wilsonInterval(successes, total, z = Z_95) {
  if (!Number.isInteger(total) || total <= 0) {
    throw new Error(`total must be a positive integer, got ${String(total)}`);
  }
  if (!Number.isInteger(successes) || successes < 0 || successes > total) {
    throw new Error(
      `successes must be an integer between 0 and total, got ${String(successes)}`,
    );
  }
  const p = successes / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denominator;
  const halfWidth =
    (z / denominator) * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total));
  return {
    lower: Math.max(0, center - halfWidth),
    upper: Math.min(1, center + halfWidth),
  };
}

export function clopperPearson(successes, total, alpha = 0.05) {
  if (!Number.isInteger(total) || total <= 0) {
    throw new Error(`total must be a positive integer, got ${String(total)}`);
  }
  if (!Number.isInteger(successes) || successes < 0 || successes > total) {
    throw new Error(
      `successes must be an integer between 0 and total, got ${String(successes)}`,
    );
  }
  if (!(alpha > 0 && alpha < 1)) {
    throw new Error(`alpha must be between 0 and 1, got ${String(alpha)}`);
  }
  const target = alpha / 2;
  let lower = 0;
  if (successes > 0) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 80; i += 1) {
      const mid = (lo + hi) / 2;
      const tail = 1 - binomialCdfAtMost(successes - 1, total, mid);
      if (tail < target) lo = mid;
      else hi = mid;
    }
    lower = (lo + hi) / 2;
  }
  let upper = 1;
  if (successes < total) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 80; i += 1) {
      const mid = (lo + hi) / 2;
      const cdf = binomialCdfAtMost(successes, total, mid);
      if (cdf > target) lo = mid;
      else hi = mid;
    }
    upper = (lo + hi) / 2;
  }
  return { lower, upper };
}

export function exactMcNemarPValue(rescued, lost) {
  if (!Number.isInteger(rescued) || rescued < 0) {
    throw new Error(`rescued must be a non-negative integer, got ${String(rescued)}`);
  }
  if (!Number.isInteger(lost) || lost < 0) {
    throw new Error(`lost must be a non-negative integer, got ${String(lost)}`);
  }
  const discordant = rescued + lost;
  if (discordant === 0) return 1;
  const tail = binomialCdfAtMost(Math.min(rescued, lost), discordant, 0.5);
  return Math.min(1, Math.max(0, 2 * tail));
}

function exclusionReason(status, prefix) {
  if (status === "interrupted" || status === "invalid") {
    return `${prefix}-${status}`;
  }
  return `${prefix}-${status || UNKNOWN}`;
}

export function computePairedStats({
  records,
  baselineGroup = "baseline",
  experimentGroup,
  taskIds,
  scope = "all",
}) {
  if (!experimentGroup) {
    throw new Error("experimentGroup is required");
  }
  const baselineMap = new Map();
  const experimentMap = new Map();
  for (const record of records) {
    if (record.group !== baselineGroup && record.group !== experimentGroup) continue;
    const map = record.group === baselineGroup ? baselineMap : experimentMap;
    if (map.has(record.taskId)) {
      throw new Error(
        `Duplicate run record for task ${record.taskId} in group ${record.group}`,
      );
    }
    map.set(record.taskId, record);
  }

  const candidates =
    taskIds ?? [...new Set([...baselineMap.keys(), ...experimentMap.keys()])].sort();

  const pairs = [];
  const excludedPairs = [];
  const counts = { rescued: 0, lost: 0, bothPass: 0, bothFail: 0 };

  for (const taskId of candidates) {
    const baseline = baselineMap.get(taskId);
    const experiment = experimentMap.get(taskId);
    if (!baseline || !experiment) {
      excludedPairs.push({
        taskId,
        reason: !baseline ? "missing-baseline-run" : "missing-experiment-run",
        baselineStatus: baseline?.status ?? "missing",
        baselineReason: baseline?.reason ?? null,
        experimentStatus: experiment?.status ?? "missing",
        experimentReason: experiment?.reason ?? null,
      });
      continue;
    }
    if (baseline.status !== "completed" || experiment.status !== "completed") {
      const baselineFailed = baseline.status !== "completed";
      excludedPairs.push({
        taskId,
        reason: baselineFailed
          ? exclusionReason(baseline.status, "baseline")
          : exclusionReason(experiment.status, "experiment"),
        baselineStatus: baseline.status,
        baselineReason: baseline.reason ?? null,
        experimentStatus: experiment.status,
        experimentReason: experiment.reason ?? null,
      });
      continue;
    }
    if (typeof baseline.passed !== "boolean" || typeof experiment.passed !== "boolean") {
      excludedPairs.push({
        taskId,
        reason:
          typeof baseline.passed !== "boolean"
            ? "missing-baseline-score"
            : "missing-experiment-score",
        baselineStatus: baseline.status,
        baselineReason: baseline.reason ?? null,
        experimentStatus: experiment.status,
        experimentReason: experiment.reason ?? null,
      });
      continue;
    }

    let outcome;
    if (!baseline.passed && experiment.passed) {
      outcome = "rescued";
      counts.rescued += 1;
    } else if (baseline.passed && !experiment.passed) {
      outcome = "lost";
      counts.lost += 1;
    } else if (baseline.passed && experiment.passed) {
      outcome = "both-pass";
      counts.bothPass += 1;
    } else {
      outcome = "both-fail";
      counts.bothFail += 1;
    }
    pairs.push({
      taskId,
      split: experiment.split ?? baseline.split ?? UNKNOWN,
      baselinePassed: baseline.passed,
      experimentPassed: experiment.passed,
      outcome,
    });
  }

  const validPairs = pairs.length;
  const baselinePassed = counts.bothPass + counts.lost;
  const experimentPassed = counts.bothPass + counts.rescued;

  let passRate;
  if (validPairs === 0) {
    passRate = {
      baseline: {
        passed: 0,
        total: 0,
        rate: UNKNOWN,
        ci95: { lower: UNKNOWN, upper: UNKNOWN },
      },
      experiment: {
        passed: 0,
        total: 0,
        rate: UNKNOWN,
        ci95: { lower: UNKNOWN, upper: UNKNOWN },
      },
      difference: UNKNOWN,
      differenceCi95: {
        method: "exact-conditional-clopper-pearson",
        status: UNKNOWN,
        reason: "no-valid-pairs",
      },
      mcnemarExactPValue: UNKNOWN,
    };
  } else {
    const baselineRate = baselinePassed / validPairs;
    const experimentRate = experimentPassed / validPairs;
    const difference = (counts.rescued - counts.lost) / validPairs;
    const discordant = counts.rescued + counts.lost;
    let differenceCi95;
    if (discordant === 0) {
      differenceCi95 = {
        method: "exact-conditional-clopper-pearson",
        status: UNKNOWN,
        reason: "no-discordant-pairs",
      };
    } else {
      const discordantInterval = clopperPearson(counts.rescued, discordant);
      const scale = discordant / validPairs;
      differenceCi95 = {
        method: "exact-conditional-clopper-pearson",
        status: "known",
        lower: (2 * discordantInterval.lower - 1) * scale,
        upper: (2 * discordantInterval.upper - 1) * scale,
      };
    }
    passRate = {
      baseline: {
        passed: baselinePassed,
        total: validPairs,
        rate: baselineRate,
        ci95: wilsonInterval(baselinePassed, validPairs),
      },
      experiment: {
        passed: experimentPassed,
        total: validPairs,
        rate: experimentRate,
        ci95: wilsonInterval(experimentPassed, validPairs),
      },
      difference,
      differenceCi95,
      mcnemarExactPValue: exactMcNemarPValue(counts.rescued, counts.lost),
    };
  }

  return {
    baselineGroup,
    experiment: experimentGroup,
    scope,
    validPairs,
    counts,
    passRate,
    pairs,
    excludedPairs,
  };
}
