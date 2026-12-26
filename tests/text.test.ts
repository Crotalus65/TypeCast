import { test } from "node:test";
import assert from "node:assert/strict";
import { bytes, fileName, listed, named, plural, readJson } from "../src/lib/text.ts";

test("counts read like a sentence", () => {
  assert.deepEqual([0, 1, 2, 1204].map((n) => plural(n, "font")), ["0 fonts", "1 font", "2 fonts", "1,204 fonts"]);
  assert.equal(plural(2, "match", "matches"), "2 matches");
});

test("lists name a few and count the rest, but never count just one", () => {
  assert.equal(listed([]), "");
  assert.equal(listed(["A", "B"]), "A and B");
  assert.equal(listed(["A", "B", "C", "D"]), "A, B, C and D");
  assert.equal(listed(["A", "B", "C", "D", "E"]), "A, B, C and 2 more");
  assert.equal(named(["A", "B"]), "A and B");
  assert.equal(named(["A", "B", "C"]), "3 fonts");
});

test("sizes, file names and files that aren't JSON", () => {
  assert.deepEqual([512, 2048, 3 * 1024 * 1024].map(bytes), ["512 B", "2 KB", "3.0 MB"]);
  assert.equal(fileName("D:\\Fonts/Serif\\A.ttf"), "A.ttf");
  assert.deepEqual([readJson('{"a":1}'), readJson("not json")], [{ a: 1 }, null]);
});
