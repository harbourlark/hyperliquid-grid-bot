#!/usr/bin/env node
import { USAGE, parseCliArgs } from './args.js';
import { runCancel } from './commands/cancel.js';
import { runPlan } from './commands/plan.js';
import { runGrid } from './commands/run.js';
import { runStatus } from './commands/status.js';
import { loadDotEnv } from './hyperliquid.js';

async function main(): Promise<void> {
  loadDotEnv();
  const parsed = parseCliArgs(process.argv.slice(2));
  switch (parsed.command) {
    case 'help':
      console.log(USAGE);
      return;
    case 'plan':
      await runPlan(parsed);
      return;
    case 'run':
      await runGrid(parsed);
      return;
    case 'status':
      await runStatus(parsed);
      return;
    case 'cancel':
      await runCancel(parsed);
      return;
  }
}

main().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
