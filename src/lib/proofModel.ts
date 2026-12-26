import { computeFamilies, faceKey, type Face } from "./library.ts";

export type ProofMode = "family" | "style" | "custom";

export function uniqueFaces(faces: Face[]) {
  return [...new Map(faces.map((f) => [faceKey(f), f])).values()];
}
/** The faces that get a page: one per family, one per style, or your own pick. */
export function subjects(faces: Face[], mode: ProofMode, checked: ReadonlySet<string> = new Set()) {
  const unique = uniqueFaces(faces);
  if (mode === "custom") return unique.filter((f) => checked.has(faceKey(f)));
  const families = [...computeFamilies(unique).values()];
  return mode === "family"
    ? families.map((family) => family.lead)
    : families.flatMap((family) => family.styles.map((style) => style.lead));
}

export const alphabet = [
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "abcdefghijklmnopqrstuvwxyz",
  "0123456789",
  "! \" # $ % & ' ( ) * + , - . / : ; < = > ? @",
  "[ \\ ] ^ _ ` { | } ~",
  "“ ” ‘ ’ – — …",
];
export const pangram = "The quick brown fox jumps over the lazy dog.";
/** "é (U+00E9)" */
export const describeGlyph = (character: string) =>
  `${character} (U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`;
