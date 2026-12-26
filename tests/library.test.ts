import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeRank,
  clashesOf,
  computeFamilies,
  copyGroups,
  filesInSynced,
  filesToPutBack,
  filesToTurnOff,
  filesToTurnOn,
  formatLabel,
  isDeletable,
  lockOf,
  mainStyle,
  onlyInSynced,
  places,
  previewText,
  representative,
  resolve,
  resting,
  sameStyle,
  styleName,
  type Face,
} from "../src/lib/library.ts";
import { face, ROOT, sha, status, variable } from "./fixtures.ts";

const family = (faces: Face[], name = "Roman") => computeFamilies(faces).get(name)!;
const names = (files: { path: string }[]) => files.map((f) => f.path.split("\\").pop());
const on = { on: "all", synced: ["Roman\\x.ttf"], active: true } as const;

test("a font that is on is listed once, as your own file, in every place it has", () => {
  const mine = face("D:\\Fonts\\Serif\\A.ttf");
  const copy = face("C:\\Windows copies\\a.ttf", {
    contentHash: mine.contentHash,
    syncedSource: `${ROOT}\\Roman\\A.ttf`,
    active: true,
  });
  const sync = status({ "Roman\\A.ttf": mine.contentHash });
  const [only, ...more] = resolve([mine, copy], sync);
  assert.equal(more.length, 0);
  assert.equal(only.id, mine.id);
  assert.equal(only.on, "all");
  assert.deepEqual(places(only, ROOT), [mine.path, `${ROOT}\\Roman\\A.ttf`]);
  // A PC without your library still sees and previews it.
  const [there] = resolve([copy], sync);
  assert.equal(there.id, copy.id);
  assert.deepEqual(places(there, ROOT), [`${ROOT}\\Roman\\A.ttf`]);
  assert.deepEqual(onlyInSynced([only, there]), [there]);
  assert.ok(isDeletable(only) && !isDeletable(there));
});

test("on means that Windows has it: not a font that is waiting, or belongs to nobody", () => {
  const mine = face("D:\\Fonts\\A.ttf");
  const files = { "A.ttf": mine.contentHash };
  assert.equal(resolve([mine], status(files, "waiting"))[0].on, "off");
  assert.equal(resolve([mine], status(files, "error"))[0].on, "off");
  assert.equal(resolve([mine], status(files, "cached"))[0].on, "all");
  assert.equal(resolve([{ ...mine, active: true }], status({}))[0].on, "here");
  const windows = face("C:\\Windows\\Fonts\\arial.ttf", { source: "system", active: true });
  assert.equal(resolve([windows], status({ "A.ttf": windows.contentHash }))[0].on, "windows");
});

test("a family is off, partly on, on for this PC, or on everywhere", () => {
  const off = face("A.ttf"),
    bold = face("B.ttf", { style: "Bold", weight: 700 });
  assert.equal(family([off, bold]).state, "off");
  const some = family([{ ...off, ...on }, bold]);
  assert.deepEqual([some.state, some.onCount, some.switchable], ["some", 1, 2]);
  assert.equal(family([{ ...off, ...on }, { ...bold, ...on }]).state, "on");
  assert.equal(family([{ ...off, on: "here" }]).state, "here");
  assert.equal(family([{ ...off, on: "here" }, { ...bold, ...on }]).state, "some");
  assert.equal(family([{ ...off, source: "system", on: "windows" }]).state, "windows");
});

test("fonts of Windows and of other programs can't be turned off here, and say why", () => {
  const os = face("C:\\Windows\\Fonts\\A.ttf", { source: "system", on: "windows", partOfWindows: true });
  const other = face("C:\\Windows\\Fonts\\B.ttf", { source: "system", on: "windows", style: "Bold", weight: 700 });
  const mine = face("D:\\Fonts\\C.ttf", { style: "Light", weight: 300 });
  assert.deepEqual([[mine], [other, mine], [other, os]].map(lockOf), [null, "other", "os"]);
  // One style with a switch gives the family a switch, next to the mark.
  assert.deepEqual([family([os, other]).state, family([os, mine]).state], ["windows", "off"]);
  const ranks = [[{ ...mine, ...on }, os], [other, mine], [os]].map((faces) => activeRank(family(faces)));
  assert.deepEqual(ranks, [0, 1, 2]);
});

test("web fonts can be looked at, and never decide what the switch shows", () => {
  const web = face("A.woff2", { format: "woff2", installable: false });
  assert.equal(family([web]).state, "web");
  assert.deepEqual(filesToTurnOn([web]), []);
  const bold = face("B.woff2", { format: "woff2", installable: false, style: "Bold", weight: 700 });
  assert.equal(family([{ ...face("A.ttf"), ...on }, bold]).state, "on");
  // The desktop file of the same style is the one to show and to turn on.
  const mixed = family([web, face("A.ttf")]);
  assert.equal(mixed.styles.length, 1);
  assert.equal(mixed.styles[0].lead.format, "ttf");
  assert.deepEqual(names(filesToTurnOn([web, face("A.ttf")])), ["A.ttf"]);
});

test("the switch sends one file for each style that is missing", () => {
  const otf = face("A.otf", { format: "otf" });
  const bold = face("Bold.ttf", { style: "Bold", weight: 700, ...on });
  assert.deepEqual(names(filesToTurnOn([face("A.ttf"), otf, bold])), ["A.otf"]);
  const collection = ["Regular", "Bold"].map((style, faceIndex) =>
    face("Both.ttc", { style, faceIndex, contentHash: sha("ttc"), weight: 400 + faceIndex * 300 }),
  );
  assert.deepEqual(names(filesToTurnOn(collection)), ["Both.ttc"]);
  // Of two files, take the one that this PC already uses.
  const used = face("B.ttf", { on: "here", active: true });
  assert.deepEqual(names(filesToTurnOn([otf, used])), ["B.ttf"]);
});

test("turning off ends every copy in the synced folder and a registration on this PC", () => {
  const twice = face("A.ttf", { on: "all", synced: ["Roman\\A.ttf", "Old\\A copy.ttf"], active: true });
  const windows = face("W.ttf", { source: "system", on: "windows", active: true });
  assert.deepEqual(filesToTurnOff([twice, windows]), {
    fonts: [
      { relative: "Roman\\A.ttf", family: "Roman" },
      { relative: "Old\\A copy.ttf", family: "Roman" },
    ],
    here: ["A.ttf"],
  });
});

test("separate files and a variable font of the same family don't both go on", () => {
  const separate = [
    face("Thin.ttf", { style: "Thin", weight: 100 }),
    face("Regular.ttf"),
    face("Italic.ttf", { style: "Italic" }),
  ];
  const all = variable("All.ttf");
  const off = family([...separate, all]);
  assert.equal(off.switchable, 3);
  assert.deepEqual(names(filesToTurnOn([...separate, all])), ["Thin.ttf", "Regular.ttf", "Italic.ttf"]);
  assert.equal(family([...separate.map((f) => ({ ...f, ...on })), all]).state, "on");
  // If you chose the variable font, the switch goes along with that.
  const chosen = [...separate, { ...all, ...on }];
  assert.equal(family(chosen).state, "some");
  assert.deepEqual(names(filesToTurnOn(chosen)), ["Italic.ttf"]);
  assert.equal(family([all]).switchable, 1);
});

test("a variable font is not called Thin while it shows its regular weight", () => {
  const all = variable("All.ttf"),
    slanted = variable("All-Italic.ttf", { style: "Thin Italic", italic: true });
  assert.deepEqual([styleName(all), styleName(slanted)], ["Variable", "Variable Italic"]);
  assert.equal(styleName(face("Thin.ttf", { style: "Thin", weight: 100 })), "Thin");
  assert.equal(family([all]).styles[0].weight, 400);
  assert.equal(family([all, face("Thin.ttf", { style: "Thin", weight: 100 })]).styles.length, 2);
  const axis = (tag: string, min: number, start: number, max: number) => ({ tag, min, default: start, max });
  assert.equal(resting(axis("wght", 500, 500, 900)), 500);
  assert.equal(resting(axis("wdth", 25, 25, 151)), 100);
  assert.equal(resting(axis("opsz", 8, 14, 144)), 14);
  // So it also makes a better sample than the light and the medium file.
  const light = face("Light.ttf", { style: "Light", weight: 300 });
  assert.equal(representative([light, all]), all);
});

test("the next font shows the same style, or the closest one that it has", () => {
  const styles = (family: string, ...list: [string, number][]) => {
    const faces = list.map(([style, weight]) => face(`${family}/${style}.ttf`, { family, style, weight }));
    return computeFamilies(faces).get(family)!;
  };
  const cardo = styles("Cardo", ["Regular", 400], ["Bold", 700], ["Italic", 400]);
  const lato = styles("Lato", ["Light", 300], ["Roman", 400], ["Black", 900], ["Light Italic", 300]);
  const in_ = (family: typeof lato, like: string) =>
    sameStyle(family, cardo.styles.find((s) => s.style === like)!).style;
  assert.equal(mainStyle(lato).style, "Roman");
  assert.equal(sameStyle(lato, null).style, "Roman");
  assert.deepEqual(["Regular", "Bold", "Italic"].map((s) => in_(lato, s)), ["Roman", "Black", "Light Italic"]);
  assert.equal(in_(styles("Anton", ["Regular", 400]), "Italic"), "Regular", "there is no italic");
  const jost = computeFamilies([variable("Jost.ttf", { family: "Jost" })]).get("Jost")!;
  assert.equal(in_(jost, "Bold"), "Variable");
  // Badly made families have two styles of one name. Both can be shown.
  const twins = styles("Twins", ["Regular", 400], ["Regular", 500]);
  assert.deepEqual(twins.styles.map((s) => sameStyle(twins, s)), twins.styles);
});

test("two different files of one font clash, and more so when both are on", () => {
  const regular = { postscriptName: "Roman-Regular" };
  const old = face("Old.ttf", regular),
    fresh = face("New.ttf", regular),
    same = face("Same.ttf", { ...regular, contentHash: old.contentHash });
  assert.equal(clashesOf([old, same]).size, 0);
  assert.equal(clashesOf([old, fresh, same]).get("Roman")![0].live, false);
  const [clash] = clashesOf([{ ...old, ...on }, { ...fresh, on: "here" }]).get("Roman")!;
  assert.deepEqual([clash.name, clash.files.length, clash.live], ["Roman-Regular", 2, true]);
});

test("fonts keep their folders when they move to another synced folder, or go back", () => {
  const mine = face("D:\\Fonts\\A.ttf", { on: "all", synced: ["Set 1\\Serif\\A.ttf"] });
  const top = face("D:\\Fonts\\B.ttf", { on: "all", synced: ["B.ttf"] });
  const theirs = face("C:\\Windows copies\\c.ttf", { ...on, syncedSource: `${ROOT}\\Roman\\x.ttf` });
  const all = [mine, top, theirs, face("Off.ttf")];
  assert.deepEqual(filesInSynced(all, ROOT), [
    { path: `${ROOT}\\Set 1\\Serif\\A.ttf`, family: "Roman", folder: "Set 1\\Serif" },
    { path: `${ROOT}\\B.ttf`, family: "Roman", folder: "" },
    { path: `${ROOT}\\Roman\\x.ttf`, family: "Roman", folder: "Roman" },
  ]);
  assert.deepEqual(filesToPutBack(all), [
    { path: mine.path, family: "Roman", folder: "Set 1\\Serif" },
    { path: top.path, family: "Roman", folder: "" },
  ]);
});

test("copying files makes one group per family with each file once", () => {
  const a = face("A.ttf"),
    again = face("Copy.ttf", { contentHash: a.contentHash }),
    there = face("C:\\Windows copies\\b.ttf", { style: "Bold", syncedSource: `${ROOT}\\B.ttf` });
  const [group, ...more] = copyGroups(computeFamilies([a, again, there]).values());
  assert.equal(more.length, 0);
  assert.equal(group.files.length, 2);
  assert.deepEqual(group.files[1], { path: `${ROOT}\\B.ttf`, readFrom: there.path });
});

test("a label names every format, desktop formats first, up to the limit", () => {
  const formats = (["woff", "woff2", "ttf", "otf"] as const).map((format) => face(`A.${format}`, { format }));
  assert.equal(formatLabel(family(formats).formats), "OTF · TTF · WOFF2 · WOFF");
  assert.equal(formatLabel(["otf", "ttf", "woff2"], 2), "OTF · TTF +1");
});

test("previews use the sample text, or the name when it is empty", () => {
  assert.equal(previewText("  Hamburg ", "Lato", false), "Hamburg");
  assert.equal(previewText("   ", "Lato", false), "Lato");
  assert.equal(previewText("Hamburg", "Lato", true), "HAMBURG");
});
