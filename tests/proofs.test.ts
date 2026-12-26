import { test } from "node:test";
import assert from "node:assert/strict";
import { faceKey, representative } from "../src/lib/library.ts";
import { alphabet, describeGlyph, subjects, uniqueFaces } from "../src/lib/proofModel.ts";
import { face, sha } from "./fixtures.ts";

const regular = face("A/Shared.ttf");
const bold = face("B/Shared.ttf", { style: "Bold", weight: 700 });
const book = face("B/Book.otf", { style: "Book", format: "otf" });
const light = face("D/Light.ttf", { style: "Light", weight: 300 });
const other = face("A/More/Alternate.ttf", { family: "Alternate" });

test("the same font in two folders gets one page", () => {
  const copy = { ...bold, id: "copy", path: "Z/new.ttf" };
  assert.deepEqual(uniqueFaces([bold, copy]), [copy]);
  assert.equal(subjects([bold, copy, regular], "style").length, 2);
});

test("font collections retain different faces backed by one file", () => {
  const one = face("local.ttc", { style: "Bold", weight: 700, contentHash: sha("ttc") });
  const two = face("local.ttc", { style: "Italic", faceIndex: 1, contentHash: sha("ttc") });
  assert.notEqual(faceKey(one), faceKey(two));
  assert.equal(subjects([one, two], "style").length, 2);
  assert.deepEqual(subjects([one, two], "custom", new Set([faceKey(two)])), [two]);
});

test("one per family prefers Regular, then the closest among the selected files", () => {
  assert.equal(representative([bold, book, regular]), regular);
  assert.equal(representative([light, bold, book]), book);
  assert.equal(representative([light, bold]), light);
  assert.deepEqual(subjects([bold, other, regular], "family"), [regular, other]);
  assert.deepEqual(subjects([bold, other], "family"), [bold, other]);
});

test("one per style groups duplicate formats, while a choice of styles can name an exact file", () => {
  const web = face("font.woff", { format: "woff", installable: false });
  assert.deepEqual(subjects([web, bold, regular], "style"), [regular, bold]);
  assert.deepEqual(subjects([web, bold, regular], "custom", new Set([faceKey(web)])), [web]);
  assert.deepEqual(subjects([regular, bold], "custom"), []);
});

test("the character set on a page has every sign on a keyboard, and typographic quotes and dashes", () => {
  const printed = alphabet.join("");
  for (let i = 33; i < 127; i++) assert(printed.includes(String.fromCharCode(i)), String.fromCharCode(i));
  for (const c of "‘’“”–—…") assert(printed.includes(c), c);
  assert.equal(describeGlyph("é"), "é (U+00E9)");
  assert.equal(describeGlyph("🦉"), "🦉 (U+1F989)");
});
