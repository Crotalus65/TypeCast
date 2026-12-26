// A browser quietly takes a character that a font lacks from another font.
// These two tiny fonts, made by tools/missing-font.py, put a stop to that.
// They have an empty box for every character. Behind a font, the first one
// shows what is missing. In the second one the box is twice as wide, so what
// changes width when it takes over isn't in the font.
const boxes = [
  "d09GMgABAAAAAAG0AAoAAAAAA7QAAAFrAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgiQKUFQBNgIkAwYLBgAEIAV7Byob/AIAjtRgrTKLEURrWfXsBnjzhBv1klETKWD0JBxLAnXGRMU+kHsFPJXa+vS4lXjAUZxqK9DDAQ/C307H+EYnPKBeb9iueZTIKY9juVGRNsYtTUrGAVg4RV/OqQHOgPWfCIV2dOqCGAEYhj5cQuAuHiLwmGI5gmIlzaMRNI+ldxOC3q0Mu4xg2FWGv0Aw/DUj2hGMqBifEdQV9QQE9STqTQjqI0zMCCYFk7cjmLyTgYzgDf5lBP8r/v9HkJFvI8h3yV8R5F+icRshGg9E/zGE6D+vK2eE7ooqZwRIoESJCkMAJUhSWZZlR1NXua2rqZOLeY03jZMvbLyA50AgGLju2uaeed9ai+ILfDy3/gpq80hjUgOFBIKJ6o3mmZfGCBLdjUDSKkFmydIMAVjVIGlRKUTZJtSG1yPpNnNt/JKXCmCppPUe1jrriJ2W2uq4E2rL7HXccXsdsttqO+120gFbHZOEljy627cdPgMAAA==",
  "d09GMgABAAAAAAGwAAoAAAAAA7QAAAFnAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgiQKUFYBNgIkAwYLBgAEIAV7Byob/gIAHoVxMz2K9tHFYf9Y4uFpf3znzpsPv79E2mhmKcFKyVFIr5SftgltEzxVAlnA+BC5498v4acwOMBU2wINAgyE0zAOpAWcRJjesH0UJcvtcSwvqvKjqEVmFpDFXUwsJTWQBjphX6h0olsPxAjAMEzEFQRu4R4CD6hWclaraR0Nto6lfwvYv51hV8Fh1xn+FBz+ghGd4Iia8QUyoU2YBC5T3BYcY3IBpwRTd4JTd/OywL/BP/6v+f8fQUG5Ibf0K5VforkBo7krBk7AGLiopxR8b019AhLIyKgxDJBBknLOuaulP1/oa+ntb881mpmm3Zwvg0Bw7adXW/sWfGuvqi/w8cLGa9hzjjwnNagkEKQG8iPnnMtzBAAgpgOBpF2CiDGbJUDrOUja1CqRO4QJhvOW9Jq9OOmWlzXAspbWf1jvvGN2W267k06ZYIX9TjppvyP2Wmu3vU47ZLsTklKSV3frjqPnAAAA",
];
export const MISSING = "TypeCast Missing";
const WIDE = MISSING + " Wide";

let ready: Promise<unknown> | undefined;
/** Has to be there before the text is, or the boxes come later than the text. */
export function loadBoxes(): Promise<unknown> {
  ready ??= Promise.allSettled(
    [MISSING, WIDE].map((name, i) => {
      const font = new FontFace(name, `url(data:font/woff2;base64,${boxes[i]})`);
      document.fonts.add(font);
      return font.load();
    }),
  );
  return ready;
}

/** Characters that have something to show. */
const visible = /[^\s\p{Cc}\p{Default_Ignorable_Code_Point}]/u;

/** Each character of the text that this loaded font has no picture for, once. */
export async function missingFrom(family: string, text: string): Promise<string[]> {
  await loadBoxes();
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return [];
  const characters = [...new Set(text.normalize("NFC"))].filter((c) => visible.test(c));
  const [narrow, wide] = [MISSING, WIDE].map((behind) => {
    context.font = `100px "${family}", "${behind}"`;
    return characters.map((c) => context.measureText(c));
  });
  return characters.filter(
    // An accent on its own takes up no room, so look at its picture as well.
    (_, i) =>
      narrow[i].width !== wide[i].width ||
      narrow[i].actualBoundingBoxRight !== wide[i].actualBoundingBoxRight,
  );
}
