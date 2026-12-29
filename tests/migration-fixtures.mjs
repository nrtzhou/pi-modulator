import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PRISMA_STUB = `#!/bin/sh
case "$*" in
  "migrate dev")
    printf 'Error: P3006\\nMigration 20240101000000_init failed to apply cleanly to the shadow database.\\nError: P3018\\nA migration failed to apply. New migrations cannot be applied before the error is recovered from.\\n' >&2
    exit 1
    ;;
  "migrate dev plain")
    printf 'Error: P1001: Cannot reach database server at db:5432\\n'
    exit 1
    ;;
  "migrate dev secret")
    printf 'Error: P3006\\nMigration 20240101000000_init failed to apply cleanly to the shadow database.\\ntoken=ghp_aaaaaaaaaaaaaaaaaaaaaaaa\\n'
    exit 1
    ;;
  "migrate dev sleep")
    sleep 5
    printf 'Error: P3006\\nMigration 20240101000000_init failed to apply cleanly to the shadow database.\\n'
    exit 1
    ;;
  "migrate dev huge")
    printf 'Error: P3006\\n'
    yes '0123456789' | head -c 70000
    printf '\\n'
    exit 1
    ;;
  "migrate deploy")
    printf 'Error: P3018\\nA migration failed to apply. New migrations cannot be applied before the error is recovered from.\\n'
    exit 1
    ;;
  "migrate status")
    printf 'Error: P3009\\nmigrate found failed migrations in the target database, new migrations will not be applied.\\n'
    exit 1
    ;;
  *)
    printf 'unexpected prisma invocation: %s\\n' "$*"
    exit 2
    ;;
esac
`;

const RAILS_STUB = `#!/bin/sh
case "$1" in
  test)
    if [ "$2" = "fail" ]; then
      printf '1 runs, 1 failures, 0 errors, 0 skips\\n'
    else
      printf 'ActiveRecord::PendingMigrationError: Migrations are pending. To resolve this issue, run:\\n\\tbin/rails db:migrate RAILS_ENV=test\\n' >&2
    fi
    exit 1
    ;;
  db:rollback)
    if [ "$2" = "plain" ]; then
      printf 'rails aborted!\\nStandardError: An error has occurred, this and all later migrations canceled\\n'
    else
      printf 'rails aborted!\\nActiveRecord::IrreversibleMigration: original route labels cannot be recovered\\n'
    fi
    exit 1
    ;;
  db:migrate:down|db:migrate:redo)
    printf 'rails aborted!\\nActiveRecord::IrreversibleMigration: original route labels cannot be recovered\\n'
    exit 1
    ;;
  db:migrate)
    printf 'rails aborted!\\nActiveRecord::IrreversibleMigration: original route labels cannot be recovered\\n'
    exit 1
    ;;
  *)
    printf 'unexpected rails invocation: %s\\n' "$*"
    exit 2
    ;;
esac
`;

const DJANGO_STUB = `#!/bin/sh
case "$1" in
  makemigrations)
    if [ "$2" = "plain" ]; then
      printf 'No changes detected\\n'
      exit 0
    fi
    printf 'CommandError: Conflicting migrations detected; multiple leaf nodes in the migration graph: (0042_delivery, 0042_status in orders).\\n' >&2
    exit 1
    ;;
  migrate)
    if [ "$2" = "plain" ]; then
      printf 'django.db.utils.OperationalError: no such table: auth_user\\n' >&2
      exit 1
    fi
    printf 'CommandError: Conflicting migrations detected; multiple leaf nodes in the migration graph: (0042_delivery, 0042_status in orders).\\n' >&2
    exit 1
    ;;
  runserver)
    printf 'CommandError: Conflicting migrations detected; multiple leaf nodes in the migration graph: (0042_delivery, 0042_status in orders).\\n' >&2
    exit 1
    ;;
  *)
    printf 'unexpected django invocation: %s\\n' "$*" >&2
    exit 2
    ;;
esac
`;

function writeExecutable(path, content) {
  writeFileSync(path, content);
  chmodSync(path, 0o755);
}

// Fixed replay stubs for isolated offline Pi sessions. These are scripted
// samples, not real Prisma/Django/Rails tool versions.
export function installMigrationStubs(project) {
  writeExecutable(join(project.binDir, "prisma"), PRISMA_STUB);
  writeExecutable(join(project.binDir, "rails"), RAILS_STUB);
  writeExecutable(join(project.binDir, "django-admin"), DJANGO_STUB);
  writeExecutable(join(project.projectDir, "manage.py"), DJANGO_STUB);
}
