import assert from "node:assert/strict";
import test from "node:test";
import { read, readError } from "./t27-cases.mjs";
import { createProductSession } from "./t27-harness.mjs";

test("modulator command updates footer status and reports state", () => {
  const session = createProductSession({ hasUI: true });
  assert.equal(session.commands.has("modulator"), true);
  assert.deepEqual(session.state.statuses.at(-1), { key: "pi-modulator", text: "modulator on" });

  session.runCommand("modulator", "status");
  assert.equal(session.state.notifications.at(-1), "modulator: on");

  const beforeToggle = session.state.notifications.length;
  session.runCommand("modulator", "off");
  assert.equal(session.state.notifications.length, beforeToggle);
  assert.deepEqual(session.state.statuses.at(-1), { key: "pi-modulator", text: "modulator off" });

  session.runCommand("modulator", "status");
  assert.equal(session.state.notifications.at(-1), "modulator: off");

  session.runCommand("modulator", "on");
  assert.deepEqual(session.state.statuses.at(-1), { key: "pi-modulator", text: "modulator on" });

  session.runCommand("modulator", "");
  assert.match(session.state.notifications.at(-1), /^usage:/);
  session.runCommand("modulator", "bogus");
  assert.match(session.state.notifications.at(-1), /^bad_args:/);
});

test("modulator off suppresses hints and toggling clears observation history", () => {
  const session = createProductSession();
  session.userMessage("audit");
  session.runTurn(read("src/paid.ts", "export const n = 1;\n"));
  session.runCommand("modulator", "off");
  const offTurn = session.runTurn(readError("src/paids.ts"));
  assert.equal(offTurn.delivered, false);

  session.runCommand("modulator", "on");
  const staleAfterToggle = session.runTurn(readError("src/paids.ts"));
  assert.equal(staleAfterToggle.delivered, false);

  session.runTurn(read("src/fresh.ts", "export const n = 2;\n"));
  const hit = session.runTurn(readError("src/freshh.ts"));
  assert.equal(hit.delivered, true);
});

test("modulator status survives reload and resets for new sessions", () => {
  const sessionId = "modulator-reload-session";
  const first = createProductSession({ hasUI: true, sessionId });
  first.runCommand("modulator", "off");
  first.emit("session_shutdown", { reason: "reload" }, first.makeContext());
  assert.deepEqual(first.state.statuses.at(-1), { key: "pi-modulator", text: undefined });

  const reloaded = createProductSession({
    hasUI: true,
    sessionId,
    sessionStartEvent: { reason: "reload" },
  });
  assert.deepEqual(reloaded.state.statuses.at(-1), { key: "pi-modulator", text: "modulator off" });
  reloaded.runCommand("modulator", "status");
  assert.equal(reloaded.state.notifications.at(-1), "modulator: off");

  const fresh = createProductSession({
    hasUI: true,
    sessionId,
    sessionStartEvent: { reason: "new" },
  });
  assert.deepEqual(fresh.state.statuses.at(-1), { key: "pi-modulator", text: "modulator on" });
});

test("modulator without UI records no footer status but keeps command state", () => {
  const session = createProductSession();
  session.runCommand("modulator", "off");
  assert.equal(session.state.statuses.length, 0);
  session.runCommand("modulator", "status");
  assert.equal(session.state.notifications.at(-1), "modulator: off");
});
