import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closestNode,
  folderKey,
  folderLabel,
  folderTrail,
  folderTree,
  inFolder,
  isWithin,
  watchedRoots,
} from "../src/lib/folders.ts";

test("a font belongs to the watched folder it sits in, at any depth", () => {
  assert.ok(inFolder("/home/me/Fonts/Lato.ttf", "/home/me/Fonts"));
  assert.ok(inFolder("/home/me/Fonts/sub/dir/Lato.ttf", "/home/me/Fonts/"));
  assert.ok(inFolder("D:\\Fonts\\Client\\Lato.ttf", "D:\\Fonts"));
  assert.ok(inFolder("D:\\Fonts\\Lato.ttf", "D:\\Fonts\\"));
});

test("a folder whose name only starts the same doesn't match", () => {
  assert.ok(!inFolder("/home/me/Fonts2/Lato.ttf", "/home/me/Fonts"));
  assert.ok(!inFolder("D:\\FontsOld\\Lato.ttf", "D:\\Fonts"));
  assert.ok(!inFolder("/home/me/Fonts", "/home/me/Fonts"));
  assert.ok(isWithin("d:/fonts/", "D:\\Fonts"));
  assert.ok(!isWithin("D:\\FontsOld", "D:\\Fonts"));
  assert.ok(!isWithin("D:\\Fonts", null));
});

test("folder labels are the last path segment", () => {
  assert.equal(folderLabel("/home/me/Fonts/Client A/"), "Client A");
  assert.equal(folderLabel("D:\\Fonts\\English"), "English");
  assert.equal(folderLabel("C:\\"), "C:");
});

test("nested and duplicate watches merge without swallowing similarly named siblings", () => {
  assert.deepEqual(watchedRoots(["D:\\Fonts\\A", "D:\\Fonts2", "D:\\Fonts\\B", "d:/FONTS/", "D:/Fonts", "E:\\Fonts"]),
    ["d:/FONTS/", "D:\\Fonts2", "E:\\Fonts"]);
  assert.equal(folderKey("\\\\?\\C:\\Fonts\\"), folderKey("c:/fonts"));
  assert.ok(!inFolder("D:/Fonts/ABC/A.ttf","D:/FONTS/A/"));
  assert.ok(inFolder("D:/FONTS/A/a.ttf","d:\\Fonts\\a\\"));
  assert.deepEqual(folderTrail("D:\\", "D:\\Fonts\\A"), ["D:\\","D:\\Fonts","D:\\Fonts\\A"]);
});

test("one root includes loose files, deeper branches, empty folders and distinct family counts", () => {
  const tree = folderTree(["D:\\Fonts","D:\\Fonts\\A","E:\\Fonts"],["D:\\Fonts\\Empty"],[
    {path:"D:/fonts/Loose.otf",family:"Loose"},
    {path:"D:/Fonts/B/Regular.ttf",family:"Shared"},
    {path:"D:/Fonts/A/Bold.ttf",family:"Shared"},
    {path:"D:/Fonts/A/Alt/Novel.ttf",family:"Novel"},
    {path:"D:/Fonts/A/Alt/Novel-Italic.ttf",family:"Novel"},
    {path:"D:/FontsOld/Ignore.ttf",family:"Unrelated"},
  ]);
  assert.equal(tree.roots.length,2);
  const [root,offline]=tree.roots;
  assert.equal(root.count,3);
  assert.deepEqual(root.children.map(x=>[x.label,x.count]),[["A",2],["B",1],["Empty",0]]);
  assert.equal(root.children[0].children[0].count,1);
  assert.ok(root.children[2].available);
  assert.equal(offline.available,false);
  assert.equal(closestNode(tree,"D:\\Fonts\\A\\Missing")?.label,"A");
  assert.equal(closestNode(tree,"D:\\Fonts\\BB")?.label,"Fonts");
  assert.equal(closestNode(tree,"D:\\FontsOld"),undefined);
});

test("subfolder ordering is natural and branches with the same label stay distinct",()=>{
  const tree=folderTree(["C:\\Fonts","D:\\Fonts"],["C:\\Fonts\\Set10","C:\\Fonts\\Set2","D:\\Fonts\\Set2"],[]);
  assert.deepEqual(tree.roots[0].children.map(n=>n.label),["Set2","Set10"]);
  assert.notEqual(tree.roots[0].children[0].key,tree.roots[1].children[0].key);
});
