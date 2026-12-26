import { test } from "node:test";
import assert from "node:assert/strict";
import { countWords, decode, firstWords, tidy, upTo } from "../src/lib/sampleText.ts";

const text = "She said, “Café—naïve,” and left…";
const bytes = (...parts: (number[] | Buffer)[]) => {
  const all = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
};
const utf16be = (s: string) => Buffer.from(s, "utf16le").swap16();
// The same line as Windows-1252, the encoding of Word's plain text.
const windows = Buffer.from(
  [...text].map((c) => ({ "“": 0x93, "”": 0x94, "—": 0x97, "…": 0x85 })[c] ?? c.charCodeAt(0)),
);

test("text files read the same in every encoding that Windows programs write", () => {
  assert.equal(decode(bytes(Buffer.from(text))), text);
  assert.equal(decode(bytes([0xef, 0xbb, 0xbf], Buffer.from(text))), text);
  assert.equal(decode(bytes(windows)), text);
  assert.equal(decode(bytes([0xff, 0xfe], Buffer.from(text, "utf16le"))), text);
  assert.equal(decode(bytes([0xfe, 0xff], utf16be(text))), text);
  assert.equal(decode(bytes([])), "");
});

test("the start of a long file is still UTF-8 when it ends inside a character", () => {
  const start = Buffer.from("Café").subarray(0, 4);
  assert.equal(decode(bytes(start), true), "Caf");
  assert.equal(decode(bytes(start)), "CafÃ", "a whole file that ends like this isn't UTF-8");
});

test("Word documents, PDFs and other files that aren't text are recognized", () => {
  assert.equal(decode(bytes(Buffer.from("PK\x03\x04\x14\0\x06\0word/document.xml"))), null);
  assert.equal(decode(bytes(Buffer.from("%PDF-1.7 …"))), null);
  assert.equal(decode(bytes(Buffer.from("{\\rtf1\\ansi Hello}"))), null);
});

const line = "This line is about as long as the lines in an old text file or email,";
test("lines that a program broke are joined, paragraph by paragraph", () => {
  const wrapped = `${line}\r\n${line}\r\n${line}\r\nand ends.\r\n\r\n\r\n\r\n${line}\r\n${line} \r\nshort.\r\n`;
  assert.equal(tidy(wrapped), `${line} ${line} ${line} and ends.\n\n${line} ${line} short.`);
});

test("poems, lists and ordinary paragraphs keep their lines", () => {
  const poem = "Roses are red,\nViolets are blue,\nSugar is sweet,\nAnd so are you.\n\nThe end";
  assert.equal(tidy(poem), poem);
  const paragraphs = [line.repeat(4), line.repeat(3), line.repeat(5), line.repeat(2)].join("\n");
  assert.equal(tidy(paragraphs), paragraphs);
  assert.equal(tidy("\n\n  Indented\n\n"), "  Indented");
  assert.equal(tidy(" \r\n \r\n"), "");
});

test("a whole book on one line, or without a single space, takes no time", () => {
  const start = performance.now();
  const book = "word ".repeat(200_000).trim();
  assert.equal(tidy(book), book);
  assert.equal(countWords(book), 200_000);
  assert.equal(firstWords(book, 2), "word word");
  const solid = "x".repeat(1_000_000);
  assert.equal(tidy(solid), solid);
  assert.equal(upTo(solid, 500_000).length, 500_000);
  assert(performance.now() - start < 2000);
});

test("the first words of a text, with its paragraphs", () => {
  const two = "One two  three.\n\nFour five.";
  assert.equal(countWords(two), 5);
  assert.equal(firstWords(two, 2), "One two");
  assert.equal(firstWords(two, 4), "One two  three.\n\nFour");
  assert.equal(firstWords(two, 99), two);
  assert.deepEqual([countWords(" \n"), firstWords(" \n", 3)], [0, ""]);
});

test("a text that is too long ends after a whole word", () => {
  assert.equal(upTo("One two three", 20), "One two three");
  assert.equal(upTo("One two three", 9), "One two");
  assert.equal(upTo("One two three", 7), "One two");
  assert.equal(upTo("One two three", 3), "One");
  assert.equal(upTo("Unbreakable", 4), "Unbr");
  assert.equal(upTo("One two", 0), "");
});
