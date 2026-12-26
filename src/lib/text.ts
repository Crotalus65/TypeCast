export const number = (n: number) => n.toLocaleString("en-US");

export function plural(n: number, one: string, many = one + "s"): string {
  return `${number(n)} ${n === 1 ? one : many}`;
}

/** "A", "A and B", "A, B and C", "A, B, C and 4 more" */
export function listed(names: string[], most = 3): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length > most + 1)
    return `${names.slice(0, most).join(", ")} and ${number(names.length - most)} more`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Fonts by name when there are few of them, otherwise by number. */
export function named(names: string[]): string {
  return names.length <= 2 ? listed(names) : plural(names.length, "font");
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Null for text that isn't JSON. Whoever reads it says what is wrong. */
export function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
