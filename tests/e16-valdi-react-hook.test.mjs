import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
} from "./harness.mjs";
import { assertHintDeliveries } from "./t09-helpers.mjs";
import {
  e16Hint,
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeFiles,
} from "./e13-e17-helpers.mjs";

const PACKAGE = JSON.stringify({ dependencies: { valdi_core: "*", react: "^19" } });
const WEB_PACKAGE = JSON.stringify({ dependencies: { react: "^19" } });

test("E16 valdi-react-hook: Valdi class file adding React hook hits while TSX suffix, same-name methods and non-Valdi packages stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": PACKAGE,
        "web/package.json": WEB_PACKAGE,
        "web/WebCounter.tsx": `import { useState } from "react";
export function WebCounter() {
  const count = 0;
  return <label>{count}</label>;
}
`,
        "src/Method.tsx": `import { Component } from "valdi_core/src/Component";
export class MethodBadge extends Component {
  onRender() {
    return null;
  }
}
`,
        "src/LocalHook.tsx": `import { Component } from "valdi_core/src/Component";
function useState(value) { return [value, () => {}]; }
export class LocalBadge extends Component {
  onRender() {
    return null;
  }
}
function helper() {
  const count = 0;
  return count;
}
`,
        "src/NoClass.tsx": `import { useState } from "react";
export function UtilityCounter() {
  const count = 0;
  return count;
}
`,
        "src/Existing.tsx": `import { Component } from "valdi_core/src/Component";
import { useState } from "react";
export class ExistingBadge extends Component {
  onRender() {}
}
export function ExistingCounter() {
  const [count, setCount] = useState(0);
  const label = "a";
  return <label>{count}{label}</label>;
}
`,
        "src/Counter.tsx": `import { Component } from "valdi_core/src/Component";
import { useState } from "react";
export class Badge extends Component {
  onRender() {}
}
export function Counter() {
  const count = 0;
  return <label>{count}</label>;
}
`,
      });
    const responses = [
      readCall("package.json"),
      readCall("web/package.json"),
      readCall("web/WebCounter.tsx"),
      editCall("web/WebCounter.tsx", "  const count = 0;", "  const [count, setCount] = useState(0);"),
      readCall("src/Method.tsx"),
      editCall("src/Method.tsx", "    return null;", "    return this.useState(0);"),
      readCall("src/LocalHook.tsx"),
      editCall("src/LocalHook.tsx", "  const count = 0;", "  const [count] = useState(0);"),
      readCall("src/NoClass.tsx"),
      editCall("src/NoClass.tsx", "  const count = 0;", "  const [count, setCount] = useState(0);"),
      readCall("src/Existing.tsx"),
      editCall("src/Existing.tsx", '  const label = "a";', '  const label = "b";'),
      readCall("src/Counter.tsx"),
      editCall("src/Counter.tsx", "  const count = 0;", "  const [count, setCount] = useState(0);"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = e16Hint("src/Counter.tsx");
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 15);
    assert.equal(baseline.providerRequests.length, 15);
    const hint = edits[0].replacement.content.at(-1).text;
    assert.equal(hint.includes("useState"), false);
    assert.equal(hint.includes("Badge"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[13].toolResultEntryIds[0]);
    for (const turn of turnEnds.slice(0, 14)) assert.equal(turn.toolResults[0].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 13).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 14).length, 1);
    assert.deepEqual(findHintBlocksInRequest(loaded, 14)[0].hints, [{ type: "text", text: expected }]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
