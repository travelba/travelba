import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const ROOT = process.cwd();

function walk(dir: string, acc: string[]) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, acc);
    else acc.push(path);
  }
}

function specifiers(source: string): string[] {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const specs: string[] = [];
  const re =
    /import\s+type\s+[\s\S]*?\bfrom\s+["'][^"']+["']|import\s*\(\s*["']([^"']+)["']\s*\)|\bfrom\s+["']([^"']+)["']/g;
  for (const match of stripped.matchAll(re)) {
    const spec = match[1] || match[2];
    if (spec && (spec.startsWith("@/") || spec.startsWith("."))) specs.push(spec);
  }
  return specs;
}

function resolveSpec(fromFile: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : join(dirname(fromFile), spec);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")];
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
}

function callsEtg(source: string) {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  return /\betg(?:Post|Get|Download)\s*\(/.test(stripped);
}

function reachesEtg(file: string, memo: Map<string, boolean>, stack: Set<string>): boolean {
  const known = memo.get(file);
  if (known != null) return known;
  if (stack.has(file)) return false;
  stack.add(file);
  const source = readFileSync(file, "utf8");
  let hit = callsEtg(source);
  if (!hit) {
    for (const spec of specifiers(source)) {
      const next = resolveSpec(file, spec);
      if (next && reachesEtg(next, memo, stack)) {
        hit = true;
        break;
      }
    }
  }
  stack.delete(file);
  memo.set(file, hit);
  return hit;
}

function entries() {
  const files: string[] = [];
  walk(join(ROOT, "app"), files);
  return files.filter((file) => /\/(route|page)\.tsx?$/.test(file));
}

/** Routes et pages dont le graphe d’import atteint un appel sortant RateHawk. */
export function ratehawkServerEntries(root = ROOT) {
  void root;
  const memo = new Map<string, boolean>();
  const stack = new Set<string>();
  return entries()
    .filter((file) => reachesEtg(file, memo, stack))
    .map((file) => relative(ROOT, file).split("\\").join("/"))
    .sort();
}

export function routePinnedToParis(source: string) {
  return /export const preferredRegion = "cdg1"/.test(source);
}
