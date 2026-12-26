"""Makes the two tiny fonts in src/lib/missing.ts. Needs fontTools and brotli.

Each has one picture, an empty box, for every character there is. The second
font's box is twice as wide, which is how TypeCast finds out what was drawn
as a box: it is what changes width when the second font takes over.
"""
import base64
import io

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable

# Spaces, controls, joiners and other characters without a picture, and surrogates.
BLANK = [
    (0x00, 0x20), (0x7F, 0xA0), (0xAD, 0xAD), (0x34F, 0x34F), (0x61C, 0x61C), (0x115F, 0x1160),
    (0x1680, 0x1680), (0x17B4, 0x17B5), (0x180B, 0x180F), (0x2000, 0x200F), (0x2028, 0x202F),
    (0x205F, 0x206F), (0x3000, 0x3000), (0x3164, 0x3164), (0xD800, 0xDFFF), (0xFE00, 0xFE0F),
    (0xFEFF, 0xFEFF), (0xFFA0, 0xFFA0), (0xFFF0, 0xFFF8), (0x1BCA0, 0x1BCA3), (0x1D173, 0x1D17A),
    (0xE0000, 0xE0FFF),
]


def box(stretch):
    pen = TTGlyphPen(None)
    for corners in (
        ((60, 0), (60, 700), (540, 700), (540, 0)),
        ((110, 50), (490, 50), (490, 650), (110, 650)),
    ):
        first, *rest = [(x * stretch, y) for x, y in corners]
        pen.moveTo(first)
        for point in rest:
            pen.lineTo(point)
        pen.closePath()
    return pen.glyph()


def font(stretch):
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder([".notdef", "box"])
    fb.setupCharacterMap({0x21: "box"})
    fb.setupGlyf({name: box(stretch) for name in (".notdef", "box")})
    fb.setupHorizontalMetrics({name: (600 * stretch, 60 * stretch) for name in (".notdef", "box")})
    fb.setupHorizontalHeader(ascent=700, descent=0)
    fb.setupNameTable({"familyName": "TypeCast Missing", "styleName": "Regular"})
    fb.setupOS2(sTypoAscender=700, sTypoDescender=0, usWinAscent=700, usWinDescent=0)
    fb.setupPost()
    # Format 13 gives a whole range of characters the same picture.
    table = CmapSubtable.newSubtable(13)
    table.platformID, table.platEncID, table.language = 3, 10, 0
    table.cmap = {c: "box" for c in range(0x110000) if not any(a <= c <= b for a, b in BLANK)}
    fb.font["cmap"].tables = [table]
    # A fixed date, so that the same script makes the same bytes.
    fb.font["head"].created = fb.font["head"].modified = 3_850_000_000
    fb.font.recalcTimestamp = False
    fb.font.flavor = "woff2"
    out = io.BytesIO()
    fb.save(out)
    return base64.b64encode(out.getvalue()).decode()


if __name__ == "__main__":
    for stretch in (1, 2):
        print(font(stretch))
