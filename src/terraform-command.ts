// Identify the Terraform subcommand while respecting an optional leading
// -chdir=<dir> global option. Only the real terraform binary is accepted.
export function terraformAction(words: string[]): string | null {
  const [binary, ...args] = words;
  if (binary !== "terraform") return null;
  const actionIndex = args.length > 0 && /^-chdir=.+$/.test(args[0]) ? 1 : 0;
  return args[actionIndex] ?? null;
}
