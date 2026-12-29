const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;

const PRISMA_SHADOW = /^(?:Error(?: code)?:[ \t]*)?P3006\b/im;
const PRISMA_FAILED = /^(?:Error(?: code)?:[ \t]*)?(?:P3009|P3018|MIGRATION\.EXECUTION_FAILED)\b/im;
const PRISMA_FAILED_MARKER = /^(?:A migration failed to apply\b|migrate found failed migrations?\b)/im;
const DJANGO_CONFLICT = /\bmultiple leaf nodes in the migration graph\b/i;
const RAILS_PENDING = /^(?:ActiveRecord::PendingMigrationError\b|Migrations are pending\b)/im;
const RAILS_IRREVERSIBLE = /^[ \t]*ActiveRecord::IrreversibleMigration\b/m;

export function normalizeMigrationOutput(text: unknown): string | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  return text.replace(ANSI_ESCAPE, "").replace(/\r\n?/g, "\n");
}

export function hasPrismaShadowDatabaseError(output: string): boolean {
  return PRISMA_SHADOW.test(output);
}

export function hasPrismaFailedMigration(output: string): boolean {
  return PRISMA_FAILED.test(output) || PRISMA_FAILED_MARKER.test(output);
}

export function hasDjangoMigrationConflict(output: string): boolean {
  return DJANGO_CONFLICT.test(output);
}

export function hasRailsPendingMigration(output: string): boolean {
  return RAILS_PENDING.test(output);
}

export function hasRailsIrreversibleMigration(output: string): boolean {
  return RAILS_IRREVERSIBLE.test(output);
}
