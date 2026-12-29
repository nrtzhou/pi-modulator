import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const NEXT_SCRIPT = `#!/bin/sh
if [ -n "$NEXT_STUB_SLEEP" ]; then sleep "$NEXT_STUB_SLEEP"; fi
case "$1" in
  dev)
    cat <<'EOF'
⨯ You are using React Client Hooks inside a Server Component.
https://nextjs.org/docs/messages/react-client-hook-in-server-component
EOF
    exit 1
    ;;
  build)
    case "$*" in
      "build --turbo")
        cat <<'EOF'
You're importing a component that needs \`useState\`. This React hook only works in a client component.
EOF
        exit 1
        ;;
      "build plain-hook")
        cat <<'EOF'
Detected useState in a server component but no Next client hook error.
EOF
        exit 1
        ;;
      "build other-error")
        cat <<'EOF'
Failed to compile: module not found
EOF
        exit 1
        ;;
      "build success")
        cat <<'EOF'
Compiled successfully
EOF
        exit 0
        ;;
      "build --help")
        cat <<'EOF'
You're importing a component that needs \`useState\`.
EOF
        exit 1
        ;;
      "build --sensitive")
        cat <<'EOF'
You're importing a component that needs \`useState\`.
token=ghp_aaaaaaaaaaaaaaaaaaaaaaaa
EOF
        exit 1
        ;;
      build)
        cat <<'EOF'
You're importing a component that needs \`useState\`. This React hook only works in a client component.
EOF
        exit 1
        ;;
      *)
        cat <<'EOF'
next build unexpected scenario
EOF
        exit 1
        ;;
    esac
    ;;
  lint|start)
    cat <<'EOF'
You're importing a component that needs \`useState\`.
EOF
    exit 1
    ;;
  *)
    cat <<'EOF'
next unexpected command
EOF
    exit 1
    ;;
esac
`;

const EXPO_SCRIPT = `#!/bin/sh
if [ "$1" = "install" ]; then
  case "$*" in
    "install --check"|"install --check --help"|"install --check --fix")
      cat <<'EOF'
The following packages should be updated for best compatibility with the installed expo version:
  react-native@0.80.0 - expected version: 0.79.5
EOF
      exit 1
      ;;
    "install --check --sensitive")
      cat <<'EOF'
  react-native@0.80.0 - expected version: 0.79.5
token=ghp_aaaaaaaaaaaaaaaaaaaaaaaa
EOF
      exit 1
      ;;
    "install --help")
      cat <<'EOF'
  react-native@0.80.0 - expected version: 0.79.5
EOF
      exit 1
      ;;
    "install")
      cat <<'EOF'
npm ERR! code ERESOLVE
npm ERR! unable to resolve dependency tree
EOF
      exit 1
      ;;
    *)
      cat <<'EOF'
install failure
EOF
      exit 1
      ;;
  esac
fi
if [ "$1" = "start" ]; then
  cat <<'EOF'
The following packages should be updated for best compatibility with the installed expo version:
EOF
  exit 1
fi
cat <<'EOF'
expo unexpected command
EOF
exit 1
`;

const EXPO_DOCTOR_SCRIPT = `#!/bin/sh
case "$*" in
  ""|"--help")
    cat <<'EOF'
✖ Check that packages match versions required by installed Expo SDK
EOF
    exit 1
    ;;
  "--verbose")
    cat <<'EOF'
Error: expected version: beta
EOF
    exit 1
    ;;
  "--success")
    cat <<'EOF'
✔ Check that packages match versions required by installed Expo SDK
EOF
    exit 0
    ;;
  "--other-error")
    cat <<'EOF'
Error: network timeout while checking project
EOF
    exit 1
    ;;
  *)
    cat <<'EOF'
doctor failure
EOF
    exit 1
    ;;
esac
`;

const FLUTTER_SCRIPT = `#!/bin/sh
case "$1" in
  analyze)
    case "$2" in
      --help)
        cat <<'EOF'
   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously
EOF
        exit 1
        ;;
      --ordinary-mention)
        cat <<'EOF'
Discussion of use_build_context_synchronously
EOF
        exit 1
        ;;
      --suffix)
        cat <<'EOF'
   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously_example
EOF
        exit 1
        ;;
      --no-location)
        cat <<'EOF'
   info • Avoid using context across async gaps • lib/picker.dart:52 • use_build_context_synchronously
EOF
        exit 1
        ;;
      --other-diag)
        cat <<'EOF'
   info • Avoid using context across async gaps • lib/picker.dart:52:11 • avoid_void_async
EOF
        exit 1
        ;;
      --success-info)
        cat <<'EOF'
   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously
EOF
        exit 0
        ;;
      --sensitive)
        cat <<'EOF'
   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously
token=ghp_aaaaaaaaaaaaaaaaaaaaaaaa
EOF
        exit 1
        ;;
      *)
        cat <<'EOF'
Analyzing lib...

   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously

1 issue found.
EOF
        exit 1
        ;;
    esac
    ;;
  test)
    cat <<'EOF'
   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously
EOF
    exit 1
    ;;
  *)
    cat <<'EOF'
flutter unexpected command
EOF
    exit 1
    ;;
esac
`;

const DART_SCRIPT = `#!/bin/sh
case "$1" in
  analyze)
    cat <<'EOF'
info - lib/page.dart:5:8 - Avoid the async gap - use_build_context_synchronously
EOF
    exit 1
    ;;
  fix)
    cat <<'EOF'
info - lib/page.dart:5:8 - Avoid the async gap - use_build_context_synchronously
EOF
    exit 1
    ;;
  *)
    cat <<'EOF'
dart unexpected command
EOF
    exit 1
    ;;
esac
`;

const FVM_SCRIPT = `#!/bin/sh
exec "$@"
`;

const NPX_SCRIPT = `#!/bin/sh
if [ "$1" = "--no-install" ]; then shift; fi
exec "$@"
`;

const JS_LAUNCHER_SCRIPT = `#!/bin/sh
if [ "$1" = "exec" ]; then
  shift
  if [ "$1" = "--" ]; then shift; fi
fi
exec "$@"
`;

const NPM_SCRIPT = `#!/bin/sh
if [ "$1" = "exec" ]; then
  shift
  if [ "$1" = "--" ]; then shift; fi
  exec "$@"
fi
if [ "$1" = "run" ] && [ "$2" = "build" ]; then
  cat <<'EOF'
You're importing a component that needs \`useState\`.
EOF
  exit 1
fi
cat <<'EOF'
npm ERR! code ERESOLVE
npm ERR! unable to resolve dependency tree
EOF
exit 1
`;

const SCRIPTS = {
  next: NEXT_SCRIPT,
  expo: EXPO_SCRIPT,
  "expo-doctor": EXPO_DOCTOR_SCRIPT,
  flutter: FLUTTER_SCRIPT,
  dart: DART_SCRIPT,
  fvm: FVM_SCRIPT,
  npx: NPX_SCRIPT,
  bunx: NPX_SCRIPT,
  pnpm: JS_LAUNCHER_SCRIPT,
  yarn: JS_LAUNCHER_SCRIPT,
  bun: JS_LAUNCHER_SCRIPT,
  npm: NPM_SCRIPT,
};

export function installWebMobileStubs(project) {
  for (const [name, content] of Object.entries(SCRIPTS)) {
    const path = join(project.binDir, name);
    writeFileSync(path, content);
    chmodSync(path, 0o755);
  }
}
