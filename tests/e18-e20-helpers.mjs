import { writeProjectFile } from "./t11-helpers.mjs";

export const QUESTION = "WAIT_CONFIRMATION?";
export const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

export function readCall(path) {
  return { kind: "toolCalls", calls: [{ name: "read", args: { path } }] };
}

export function editCall(path, oldText, newText) {
  return {
    kind: "toolCalls",
    calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }],
  };
}

export function writeCall(path, content) {
  return { kind: "toolCalls", calls: [{ name: "write", args: { path, content } }] };
}

export function expoPackageJson({ name, dependencies, devDependencies, expo }) {
  const pkg = { name };
  if (dependencies) pkg.dependencies = dependencies;
  if (devDependencies) pkg.devDependencies = devDependencies;
  if (expo !== undefined) pkg.expo = expo;
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

export function writeFixtureFiles(project, files) {
  for (const [path, content] of Object.entries(files)) {
    writeProjectFile(project, project.projectDir, path, content);
  }
}
