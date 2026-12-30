import { AsyncLocalStorage } from "node:async_hooks";

const toolStore = new AsyncLocalStorage<string>();

export function runWithMcpTool<T>(tool: string, run: () => T): T {
  return toolStore.run(tool, run);
}

export function currentMcpTool(): string | null {
  return toolStore.getStore() ?? null;
}
