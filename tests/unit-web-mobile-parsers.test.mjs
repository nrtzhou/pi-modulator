import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDirectExpoCheckCommand,
  parseDirectFlutterAnalyzeCommand,
  parseDirectNextCommand,
} from "../src/web-mobile-command.ts";
import {
  isExpoDependencyMismatchOutput,
  isFlutterAsyncContextOutput,
  isNextClientHookErrorOutput,
} from "../src/web-mobile-output.ts";

test("command parser: next accepts direct dev/build and explicit launchers, rejects other commands and shell syntax", () => {
  for (const command of [
    "next dev",
    "next build --turbo",
    "next build --",
    "npx next build",
    "npx --no-install next dev",
    "bunx next build",
    "pnpm exec next build",
    "pnpm exec -- next dev",
    "pnpm next build",
    "yarn next dev",
    "NODE_ENV=production next build",
  ]) {
    assert.notEqual(parseDirectNextCommand(command), null, command);
  }
  for (const command of [
    "next lint",
    "next start",
    "npm run build",
    "npm next build",
    "bun next build",
    "pnpm dlx next build",
    "next build --help",
    "next build -h",
    "next build --version",
    "next build -V",
    "next build | cat",
    "next build && echo done",
    "next build || true",
    "next build $(echo x)",
    "next build $FLAG",
    "next build tests/*",
    "cd app && next build",
    "timeout 10 next build",
    "echo next build",
    "npx --yes next build",
  ]) {
    assert.equal(parseDirectNextCommand(command), null, command);
  }
});

test("command parser: expo install --check and expo-doctor accept explicit launchers and reject ordinary installs", () => {
  for (const command of [
    "expo install --check",
    "expo install --check react-native",
    "expo-doctor",
    "expo-doctor --verbose",
    "npx expo-doctor",
    "npx --no-install expo-doctor",
    "bunx expo-doctor",
    "pnpm exec expo install --check",
    "pnpm exec -- expo install --check",
    "pnpm expo install --check",
    "pnpm expo-doctor",
    "yarn expo install --check",
    "npm exec -- expo-doctor",
    "EXPO_NO_TELEMETRY=1 expo install --check",
  ]) {
    assert.notEqual(parseDirectExpoCheckCommand(command), null, command);
  }
  for (const command of [
    "expo install",
    "expo install react-native",
    "expo start",
    "expo doctor",
    "npx expo install",
    "npm install",
    "npm expo-doctor",
    "bun expo-doctor",
    "expo install --check --help",
    "expo-doctor --version",
    "expo install --check && echo done",
    "expo install --check | cat",
    "expo install --check $PKG",
    "timeout 10 expo-doctor",
  ]) {
    assert.equal(parseDirectExpoCheckCommand(command), null, command);
  }
});

test("command parser: flutter and dart analyze accept direct and fvm launchers only", () => {
  for (const command of [
    "flutter analyze",
    "flutter analyze lib",
    "flutter analyze --no-pub",
    "dart analyze lib",
    "dart analyze --no-fatal-infos",
    "fvm flutter analyze",
    "fvm dart analyze lib",
    "FOO=1 flutter analyze",
  ]) {
    assert.notEqual(parseDirectFlutterAnalyzeCommand(command), null, command);
  }
  for (const command of [
    "flutter test",
    "dart test",
    "flutter pub get",
    "flutter build apk",
    "dart fix",
    "fvm test",
    "npx dart analyze",
    "flutter analyze --help",
    "dart analyze --version",
    "flutter analyze && echo done",
    "flutter analyze | cat",
    "flutter analyze $DIR",
    "timeout 10 flutter analyze",
    "fvm --version flutter analyze",
    "fvm flutter",
    "flutter",
  ]) {
    assert.equal(parseDirectFlutterAnalyzeCommand(command), null, command);
  }
});

test("output matcher: next client hook requires the explicit error message or message URL, not a bare hook name", () => {
  assert.equal(isNextClientHookErrorOutput("You're importing a component that needs `useState`. This React hook only works in a client component."), true);
  assert.equal(isNextClientHookErrorOutput("You're importing a component that needs useEffect"), true);
  assert.equal(isNextClientHookErrorOutput("You're importing a component that needs useContext."), true);
  assert.equal(isNextClientHookErrorOutput("https://nextjs.org/docs/messages/react-client-hook-in-server-component"), true);
  assert.equal(isNextClientHookErrorOutput("\u001b[31mYou're importing a component that needs `useRef`.\u001b[0m"), true);
  assert.equal(isNextClientHookErrorOutput("You're importing a component that needs `useState`.\r\n"), true);
  assert.equal(isNextClientHookErrorOutput("Detected useState in a server component but no Next client hook error."), false);
  assert.equal(isNextClientHookErrorOutput("useState is imported here"), false);
  assert.equal(isNextClientHookErrorOutput("You're importing a component that needs something else."), false);
  assert.equal(isNextClientHookErrorOutput("https://nextjs.org/docs/messages/react-client-hook-in-server-componentish"), false);
  assert.equal(isNextClientHookErrorOutput(""), false);
  assert.equal(isNextClientHookErrorOutput("   "), false);
});

test("output matcher: expo mismatch requires header, package expected version or doctor failure mark", () => {
  assert.equal(isExpoDependencyMismatchOutput("The following packages should be updated for best compatibility with the installed expo version:"), true);
  assert.equal(isExpoDependencyMismatchOutput("  react-native@0.80.0 - expected version: 0.79.5"), true);
  assert.equal(isExpoDependencyMismatchOutput("expo-camera@15.0.0 - expected version: ~15.0.1"), true);
  assert.equal(isExpoDependencyMismatchOutput("@scope/pkg@1.2.3 - expected version: ^2.0.0"), true);
  assert.equal(isExpoDependencyMismatchOutput("✖ Check that packages match versions required by installed Expo SDK"), true);
  assert.equal(isExpoDependencyMismatchOutput("  ✖ Check that packages match versions required by installed Expo SDK"), true);
  assert.equal(isExpoDependencyMismatchOutput("\u001b[31m  react-native@0.80.0 - expected version: 0.79.5\u001b[0m"), true);
  assert.equal(isExpoDependencyMismatchOutput("Error: expected version: beta"), false);
  assert.equal(isExpoDependencyMismatchOutput("expected version: 1.2.3"), false);
  assert.equal(isExpoDependencyMismatchOutput("✔ Check that packages match versions required by installed Expo SDK"), false);
  assert.equal(isExpoDependencyMismatchOutput("npm ERR! code ERESOLVE"), false);
  assert.equal(isExpoDependencyMismatchOutput(""), false);
});

test("output matcher: flutter async context requires a located dart diagnostic line ending with the code", () => {
  assert.equal(
    isFlutterAsyncContextOutput(
      "   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously",
    ),
    true,
  );
  assert.equal(isFlutterAsyncContextOutput("info - lib/page.dart:5:8 - Avoid the async gap - use_build_context_synchronously"), true);
  assert.equal(
    isFlutterAsyncContextOutput(
      "\u001b[31m   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously\u001b[0m",
    ),
    true,
  );
  assert.equal(
    isFlutterAsyncContextOutput("   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously\r\n"),
    true,
  );
  assert.equal(isFlutterAsyncContextOutput("Discussion of use_build_context_synchronously"), false);
  assert.equal(
    isFlutterAsyncContextOutput(
      "   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously_example",
    ),
    false,
  );
  assert.equal(
    isFlutterAsyncContextOutput("   info • Avoid using context across async gaps • lib/picker.dart:52 • use_build_context_synchronously"),
    false,
  );
  assert.equal(
    isFlutterAsyncContextOutput("   info • Avoid using context across async gaps • lib/picker.dart:52:11 • avoid_void_async"),
    false,
  );
  assert.equal(isFlutterAsyncContextOutput("lib/picker.dart:52:11 use_build_context_synchronously"), false);
  assert.equal(isFlutterAsyncContextOutput("analyzing... use_build_context_synchronously"), false);
  assert.equal(isFlutterAsyncContextOutput(""), false);
});
