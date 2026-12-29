import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { runPi } from "./harness.mjs";

export function runT03(project, options = {}) {
  return runPi(project, {
    ...options,
    interfereFixture: "t03-interfere.ts",
    interfereEnvKey: "PI_MOD_T03_INTERFERE",
  });
}

export function runT03BaselineAndLoaded(project, options = {}) {
  const baseline = runT03(project, { ...options, product: false });
  const loaded = runT03(project, { ...options, product: true });
  return { baseline, loaded };
}

export function createT03ProjectFiles(project) {
  const srcDir = join(project.projectDir, "src");
  mkdirSync(srcDir, { recursive: true });
  return srcDir;
}
