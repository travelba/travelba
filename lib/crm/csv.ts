/** CSV tableur : virgule, comme le journal d’agence, BOM UTF-8, guillemets et formules neutralisées. */

export const CSV_BOM = "\uFEFF";

const FORMULA = /^[=+\-@\t\r]/;

/** Une cellule. `=`, `+`, `-` et `@` en tête ne deviennent pas une formule Excel. */
export function csvCell(value: unknown) {
  let text = value == null ? "" : String(value);
  if (FORMULA.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function csvDocument(headers: readonly string[], rows: readonly (readonly unknown[])[]) {
  const lines = [headers.map((cell) => csvCell(cell)).join(",")];
  for (const row of rows) lines.push(row.map((cell) => csvCell(cell)).join(","));
  return `${CSV_BOM}${lines.join("\n")}\n`;
}
