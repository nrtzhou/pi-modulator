import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  SOURCE_LABEL,
} from "./harness.mjs";
import { assertHintDeliveries } from "./t09-helpers.mjs";
import {
  e13Hint,
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeFiles,
} from "./e13-e17-helpers.mjs";

const PACKAGE = JSON.stringify({ dependencies: { "@angular/core": "^19.0.0" } });

const STANDALONE = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  standalone: true,
  selector: "app-standalone",
  template: "<form></form>",
})
export class StandalonePanel {}
`;

const UNKNOWN_DEFAULT = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  selector: "app-unknown",
  template: "<form></form>",
})
export class UnknownPanel {}
`;

const NON_STANDALONE = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  standalone: false,
  selector: "app-panel",
  template: "<form></form>",
})
export class PanelComponent {}
`;

test("E13 angular-import-scope: explicit standalone:false component adding imports hits while standalone and unknown defaults stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": PACKAGE,
        "src/standalone.ts": STANDALONE,
        "src/unknown-default.ts": UNKNOWN_DEFAULT,
        "src/panel.ts": NON_STANDALONE,
      });
    const responses = [
      readCall("package.json"),
      readCall("src/standalone.ts"),
      editCall(
        "src/standalone.ts",
        "  selector: \"app-standalone\",",
        "  selector: \"app-standalone\",\n  imports: [FormsModule],",
      ),
      readCall("src/unknown-default.ts"),
      editCall(
        "src/unknown-default.ts",
        "  selector: \"app-unknown\",",
        "  selector: \"app-unknown\",\n  imports: [FormsModule],",
      ),
      readCall("src/panel.ts"),
      editCall(
        "src/panel.ts",
        "  standalone: false,\n  selector: \"app-panel\",",
        "  standalone: false,\n  imports: [FormsModule],\n  selector: \"app-panel\",",
      ),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = e13Hint("src/panel.ts");
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 8);
    assert.equal(baseline.providerRequests.length, 8);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.match(edits[0].replacement.content[0].text, /Successfully replaced 1 block\(s\) in src\/panel\.ts\./);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: expected });
    const hint = edits[0].replacement.content.at(-1).text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.equal(hint.includes("FormsModule"), false);
    assert.equal(hint.includes("PanelComponent"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[6].toolResultEntryIds[0]);
    assert.equal(turnEnds[6].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[6].toolResults[0].isError, false);
    for (const index of [0, 1, 2, 3, 4, 5, 6]) {
      assert.equal(findHintBlocksInRequest(loaded, index).length, 0);
    }
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 1);
    assert.deepEqual(findHintBlocksInRequest(loaded, 7)[0].hints, [{ type: "text", text: expected }]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
