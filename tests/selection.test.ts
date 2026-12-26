import { test } from "node:test";
import assert from "node:assert/strict";
import { computeFamilies } from "../src/lib/library.ts";
import { isPicked, nothing, pick, refresh, split, unpick, whereabouts } from "../src/lib/selection.ts";
import { face } from "./fixtures.ts";

const cardo = face("D:\\Fonts\\Serif\\Cardo.ttf", { family: "Cardo" });
const cardoBold = face("D:\\Fonts\\Bold\\Cardo-Bold.ttf", { family: "Cardo", style: "Bold", weight: 700 });
const lato = face("D:\\Fonts\\Sans\\Lato.ttf", { family: "Lato" });

test("ticking adds the files in front of you, once, and leaves the earlier selection as it was", () => {
  const first = pick(nothing, [cardo, cardo]);
  const both = pick(first, [cardoBold, { ...cardo }, lato]);
  assert.deepEqual(first.get("Cardo"), [cardo]);
  assert.deepEqual(both.get("Cardo"), [cardo, cardoBold]);
  assert.deepEqual([...both.keys()], ["Cardo", "Lato"]);
  assert.deepEqual([...unpick(both, [cardo]).values()], [[cardoBold], [lato]]);
  assert.equal(unpick(both, [cardo, cardoBold]).has("Cardo"), false);
  assert.equal(both.size, 2);
});

test("a thousand fonts can be ticked at once", () => {
  const many = Array.from({ length: 1000 }, (_, i) => face(`${i}.ttf`, { family: `Family ${i}` }));
  assert.equal(pick(nothing, many).size, 1000);
});

test("a selection follows a file that was moved, and never picks up a different one", () => {
  const picked = pick(nothing, [cardo, lato]);
  const moved = face("E:\\Elsewhere\\Cardo.ttf", { family: "Cardo", contentHash: cardo.contentHash });
  const replaced = { ...lato, contentHash: "d".repeat(64) };
  const next = refresh(picked, [moved, replaced]);
  assert.deepEqual([...next], [["Cardo", [moved]]]);
  assert.equal(refresh(picked, []).size, 0);
  assert.equal(refresh(nothing, [cardo]), nothing);
});

test("fonts that were ticked somewhere else are told apart from those in the list", () => {
  const picked = pick(nothing, [cardo, lato]);
  const sans = computeFamilies([lato]);
  const { here, away, hereNames, awayNames } = split(picked, sans);
  assert.deepEqual([here, hereNames, away, awayNames], [[lato], ["Lato"], [cardo], ["Cardo"]]);
  // The same family, but with other files than the ones that were ticked.
  const bold = computeFamilies([cardoBold]);
  assert.equal(isPicked(picked, bold.get("Cardo")!), false);
  assert.deepEqual(split(picked, bold).awayNames, ["Cardo", "Lato"]);
  assert.deepEqual(split(picked, computeFamilies([cardo, cardoBold, lato])).awayNames, []);
});

test("the warning says which fonts, and where they are", () => {
  assert.equal(whereabouts(["Cardo", "Lato"], [cardo, lato]), "Cardo and Lato, in Serif and Sans");
  const windows = face("C:\\Windows\\Fonts\\arial.ttf", { source: "system" });
  assert.equal(whereabouts(["Arial"], [windows]), "Arial, in Windows");
  const spread = Array.from({ length: 5 }, (_, i) => face(`D:\\Fonts\\${i}\\a.ttf`));
  assert.equal(whereabouts(["A", "B", "C", "D", "E"], spread), "A, B, C and 2 more, in 5 folders");
});
