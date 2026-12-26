// Plain names for the codes inside font files.
export const scriptNames: Record<string, string> = {
  latin: "Latin",
  cyrillic: "Cyrillic",
  greek: "Greek",
  arabic: "Arabic",
  hebrew: "Hebrew",
  devanagari: "Devanagari",
  thai: "Thai",
  cjk: "Chinese and Japanese",
  korean: "Korean",
  vietnamese: "Vietnamese",
};
export const featureNames: Record<string, string> = {
  liga: "Ligatures",
  dlig: "Discretionary ligatures",
  calt: "Contextual alternates",
  smcp: "Small caps",
  c2sc: "Caps to small caps",
  onum: "Oldstyle figures",
  lnum: "Lining figures",
  tnum: "Tabular figures",
  pnum: "Proportional figures",
  frac: "Fractions",
  ordn: "Ordinals",
  sups: "Superscript",
  subs: "Subscript",
  zero: "Slashed zero",
  salt: "Stylistic alternates",
  swsh: "Swashes",
  titl: "Titling",
  hist: "Historical forms",
};
export function featureName(tag: string): string | null {
  const set = /^ss(\d\d)$/.exec(tag);
  return set ? `Stylistic set ${Number(set[1])}` : (featureNames[tag] ?? null);
}
export const axisNames: Record<string, string> = {
  wght: "Weight",
  wdth: "Width",
  slnt: "Slant",
  ital: "Italic",
  opsz: "Optical size",
  GRAD: "Grade",
};
export const classNames: Record<string, string> = {
  serif: "Serif",
  sans: "Sans",
  mono: "Mono",
  display: "Display",
  script: "Script",
};
