// The production interface in a simulated page, with a stand-in for Windows.
// Build the interface first, then: node tests/ui/portable.cjs [scenario]
const { JSDOM, VirtualConsole } = require("jsdom");
const { fireEvent } = require("@testing-library/dom");
const fs = require("fs");
const assert = require("node:assert/strict");

const assets = "dist/assets/";
const bundle = fs.readFileSync(assets + fs.readdirSync(assets).find((p) => p.endsWith(".js")), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const ROOT = "C:\\Sync\\Fonts";
const font = (path, family, style = "Regular", over = {}) => ({
  id: path + "#0",
  path,
  previewPath: null,
  contentHash: Buffer.from(over.contents ?? path).toString("hex").padEnd(64, "0").slice(-64),
  syncedSource: null,
  faceIndex: 0,
  family,
  style,
  postscriptName: `${family.replace(/ /g, "")}-${style}`,
  foundry: null,
  format: "ttf",
  isVariable: false,
  axes: [],
  weight: style === "Bold" ? 700 : 400,
  italic: false,
  monospaced: false,
  classification: "serif",
  scripts: ["latin"],
  features: [],
  glyphCount: 200,
  fileSize: 40000,
  source: "user",
  partOfWindows: false,
  installable: true,
  active: false,
  ...over,
});
const LIBRARY = [
  font("D:\\Fonts\\Serif\\Cardo-Regular.ttf", "Cardo"),
  font("D:\\Fonts\\Serif\\Cardo-Bold.ttf", "Cardo", "Bold"),
  font("D:\\Fonts\\Serif\\Lora.ttf", "Lora"),
  font("D:\\Fonts\\Sans\\Lato.ttf", "Lato"),
  font("D:\\Fonts\\Sans\\Roboto.ttf", "Roboto"),
  font("D:\\Fonts\\Sans\\Jost.ttf", "Jost", "Thin", {
    weight: 100,
    isVariable: true,
    axes: [{ tag: "wght", min: 100, default: 100, max: 900 }],
  }),
  font("C:\\Windows\\Fonts\\arial.ttf", "Arial", "Regular", { source: "system", partOfWindows: true, active: true }),
];

/** Keeps files, registrations and tags the way the Rust side does. */
function windows(over) {
  const s = {
    lib: LIBRARY,
    known: [...LIBRARY],
    watched: ["D:\\Fonts"],
    root: ROOT,
    synced: [], // [relative, font]
    here: new Set(),
    prefs: null,
    tags: null,
    collections: {},
    favorites: [],
    notes: {},
    shared: {},
    autostart: false,
    picks: [],
    count: 0,
    broken: new Set(),
    away: [],
    fail: {},
    charset: [65, 66, 67],
    lacks: "", // characters that none of the fonts have
    calls: [],
    ...over,
  };
  const name = (path) => path.split("\\").pop();
  const status = () => ({
    path: s.root,
    running: false,
    lastSync: 1,
    problems: [],
    folders: [],
    entries: s.synced.map(([relative, f]) => ({
      relative,
      contentHash: f.contentHash,
      copyPath: "C:\\Windows copies\\" + f.contentHash,
      kind: "active",
      message: null,
    })),
  });
  function scan() {
    const own = s.lib
      .filter((f) => f.source === "system" || s.watched.some((d) => f.path.startsWith(d + "\\")))
      .map((f) => ({ ...f, active: f.source === "system" || s.here.has(f.path) }));
    const mine = new Set(own.map((f) => f.contentHash));
    const copies = s.synced
      .filter(([, f]) => !mine.has(f.contentHash))
      .map(([relative, f]) => {
        const path = "C:\\Windows copies\\" + f.contentHash;
        return { ...f, id: path + "#0", path, syncedSource: `${s.root}\\${relative}`, active: true };
      });
    const fonts = [...own, ...copies];
    const folders = s.watched.flatMap((d) => [d, d + "\\Sans", d + "\\Serif"]);
    return { revision: JSON.stringify([fonts, s.away]), found: { fonts, folders, away: s.away } };
  }
  const commands = {
    get_prefs: () => s.prefs,
    set_prefs: (a) => void (s.prefs = a.prefs),
    set_ui_scale: () => 1,
    starts_hidden: () => false,
    portable_dir: () => "C:\\TypeCast\\data",
    computer_name: () => "LAPTOP",
    get_autostart: () => s.autostart,
    set_autostart: (a) => void (s.autostart = a.enabled),
    get_folders: () => s.watched,
    set_folders: (a) => void (s.watched = a.folders),
    linked_fonts: () => [],
    count_fonts: () => s.count,
    download_fonts: (a) => a.paths.length,
    synced_folder_status: status,
    sync_synced_folder: status,
    set_synced_folder: (a) => ((s.root = a.path), status()),
    scan_fonts: (a) => {
      const r = scan();
      return r.revision === a.known ? { revision: r.revision, found: null } : r;
    },
    turn_on: (a) => {
      const [changed, failed] = [[], []];
      for (const { path, family, folder } of a.fonts) {
        const f = s.known.find((x) => x.path === path);
        if (s.broken.has(path)) failed.push(name(path) + ": This font file cannot be read.");
        else if (!s.synced.some(([, x]) => x.contentHash === f.contentHash)) {
          const relative = [folder ?? family, name(path)].filter(Boolean).join("\\");
          s.synced.push([relative, f]);
          changed.push(relative);
        }
        s.here.delete(path);
      }
      return { status: status(), changed, failed };
    },
    turn_off: (a) => {
      const gone = new Set(a.fonts.map((f) => f.relative));
      s.synced = s.synced.filter(([relative]) => !gone.has(relative));
      a.here.forEach((path) => s.here.delete(path));
      return { status: status(), changed: [...gone], failed: [] };
    },
    set_fonts_active: (a) => a.paths.forEach((p) => (a.active ? s.here.add(p) : s.here.delete(p))),
    delete_fonts: (a) => {
      s.lib = s.lib.filter((f) => !a.paths.includes(f.path));
      return a.paths.map((path) => ({ path, error: null }));
    },
    get_tag_workspace: () => s.tags,
    save_tag_workspace: (a) => void (s.tags = a.workspace),
    tag_exchange: (a) => {
      if (a.payload != null) s.shared[a.directory] = a.payload;
      const text = s.shared[a.directory] ?? null;
      return { text, revision: text && String(text.length) };
    },
    get_tags: () => ({}),
    get_collections: () => s.collections,
    get_favorites: () => s.favorites,
    get_notes: () => s.notes,
    set_note: (a) => void (s.notes = { ...s.notes, [a.family]: a.note }),
    list_trash: () => [],
    get_preview_font: () => new ArrayBuffer(8),
    proof_data: () => new ArrayBuffer(16),
    get_charset: () => s.charset,
    fonts_with_char: (a) => a.paths.filter((p) => !p.includes("Lato")),
    get_features: () => ["liga"],
    font_license: () => ({ text: null, url: null }),
    "plugin:dialog|open": () => s.picks.shift() ?? null,
  };
  return { s, commands, status };
}

async function open(over = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(e.stack?.slice(0, 600))).on("error", (e) => errors.push(String(e)));
  const dom = new JSDOM('<html lang="en"><body><div id="root"></div></body></html>', {
    url: "http://tauri.localhost",
    pretendToBeVisual: true,
    runScripts: "outside-only",
    virtualConsole: vc,
  });
  const w = dom.window;
  const d = w.document;
  const { s, commands, status } = windows(over);
  const callbacks = {};
  const events = {};
  const outside = [];
  let next = 0;
  class Watcher {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.assign(w, {
    ResizeObserver: Watcher,
    IntersectionObserver: Watcher,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    FontFace: class {
      async load() {
        return this;
      }
    },
    CSS: { escape: (text) => text.replace(/["\\]/g, "\\$&") },
    TextDecoder,
    print: () => (s.printed = d.querySelectorAll("#typecast-pages .pf-sheet").length),
    fetch: async (url) => outside.push(url),
    open: (url) => outside.push(url),
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: (fn) => ((callbacks[++next] = fn), next),
      unregisterCallback() {},
      invoke: async (cmd, args = {}) => {
        s.calls.push([cmd, copy(args)]);
        if (cmd === "plugin:event|listen") return (events[args.event] = callbacks[args.handler]), next;
        if (s.fail[cmd]) throw s.fail[cmd];
        if (!commands[cmd] && !cmd.startsWith("plugin:")) throw Error("No stand-in for " + cmd);
        const result = commands[cmd]?.(copy(args)) ?? null;
        return result instanceof ArrayBuffer ? result : copy(result);
      },
    },
  });
  w.HTMLCanvasElement.prototype.getContext = () => {
    const context = {
      font: "",
      measureText: (text) => ({
        width: context.font.includes("Missing Wide") && s.lacks.includes(text) ? 100 : 50,
        actualBoundingBoxAscent: 20,
        actualBoundingBoxDescent: 2,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: 50,
      }),
    };
    return context;
  };
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.Element.prototype.scrollIntoView = w.Element.prototype.scrollTo = () => {};
  d.fonts = { add() {}, delete() {} };
  // The list only draws rows for a visible area, and paper has a size.
  const size = (name, scroller, page) =>
    Object.defineProperty(w.HTMLElement.prototype, name, {
      configurable: true,
      get() {
        return this.matches(".grid-scroll, .list-scroll") ? scroller : this.classList.contains("pf-sheet") ? page : 0;
      },
    });
  size("offsetHeight", 900, 0);
  size("offsetWidth", 1000, 0);
  size("clientHeight", 900, 1056);

  w.eval(bundle);
  const all = (selector) => [...d.querySelectorAll(selector)];
  const app = {
    s,
    w,
    d,
    all,
    text: (selector) => all(selector).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
    calls: (cmd) => s.calls.filter(([c]) => c === cmd).map(([, args]) => args),
    click: async (el, init) => {
      assert(el, "Missing control");
      fireEvent.click(el, init);
      await sleep(60);
    },
    button: (label, inside = "") => {
      const found = all(`${inside} button`).find((b) => b.textContent.trim().startsWith(label));
      assert(found, `No button "${label}" ${inside}`);
      return app.click(found);
    },
    type: async (selector, value) => {
      fireEvent.input(d.querySelector(selector), { target: { value } });
      await sleep(40);
    },
    key: async (key, init, el = d.body) => {
      fireEvent.keyDown(el, { key, ...init });
      await sleep(60);
    },
    card: (family, part = "") => d.querySelector(`[data-family="${family}"] ${part}`.trim()),
    cards: () => all("[data-family]").map((el) => el.dataset.family),
    tick: (family, init) => app.click(app.card(family, ".select-target"), init),
    switch: (family) => app.click(app.card(family, ".pill-toggle")),
    state: (family) => app.card(family, ".pill-toggle")?.getAttribute("aria-checked"),
    folder: (path) => app.click(all(".folder-choice").find((el) => el.dataset.path === path)),
    unfold: (path) => {
      const choice = all(".folder-choice").find((el) => el.dataset.path === path);
      return app.click(choice.parentElement.querySelector(".folder-disclosure"));
    },
    nav: (label) => app.click(all(".sidebar .nav-row").find((el) => el.textContent.startsWith(label))),
    question: () => app.text("dialog.ask")[0] ?? null,
    answer: (label) => app.button(label, "dialog.ask"),
    emit: async (name, payload) => {
      events[name]({ event: name, payload, id: 1 });
      await sleep(60);
    },
    status,
    done: () => {
      assert.deepEqual(errors, []);
      assert.deepEqual(outside, [], "nothing goes online");
      w.close();
    },
  };
  await sleep(250);
  return app;
}

const scenarios = {
  async "first use"() {
    const a = await open({ root: null, watched: [] });
    assert.deepEqual(a.cards(), ["Arial"]);
    a.s.picks.push("D:\\Fonts");
    await a.button("Add folder…", ".welcome");
    assert.deepEqual(a.cards(), ["Cardo", "Jost", "Lato", "Lora", "Roboto"]);
    assert.equal(a.d.querySelector(".welcome"), null);
    // The first switch asks where the fonts that are on should live.
    await a.switch("Cardo");
    assert.match(a.question(), /^Choose your synced folder first/);
    await a.answer("Cancel");
    assert.equal(a.calls("turn_on").length, 0);
    a.s.picks.push("D:\\Whole library", ROOT);
    a.s.count = 1204;
    await a.switch("Cardo");
    await a.answer("Choose folder…");
    assert.match(a.question(), /^Turn on all 1,204 fonts in this folder\?/);
    a.s.count = 0;
    await a.answer("Choose another folder…");
    assert.equal(a.s.root, ROOT);
    assert.equal(a.s.autostart, true);
    await sleep(100);
    assert.deepEqual(a.s.synced.map(([p]) => p), ["Cardo\\Cardo-Regular.ttf", "Cardo\\Cardo-Bold.ttf"]);
    assert.equal(a.state("Cardo"), "true");
    a.done();
  },

  async "one selection, with a warning"() {
    const a = await open();
    await a.unfold("D:\\Fonts");
    await a.folder("D:\\Fonts\\Serif");
    assert.deepEqual(a.cards(), ["Cardo", "Lora"]);
    // Looking at a font, by mouse or keyboard, never selects it.
    await a.click(a.card("Cardo"));
    await a.key("ArrowDown");
    assert.equal(a.text(".detail-name")[0], "Lora");
    assert.equal(a.d.querySelector(".picked"), null);
    await a.key("Escape");
    await a.tick("Cardo");
    await a.tick("Lora");
    assert.equal(a.d.querySelector(".picked-away"), null);
    // In another folder they are still selected, and the bar says so.
    await a.folder("D:\\Fonts\\Sans");
    await a.tick("Lato");
    assert.match(a.text(".picked-away")[0], /^2 of these aren't in the list above: Cardo and Lora, in Serif\./);
    // Tagging asks first. The suggested answer leaves the strays alone.
    await a.button("Tag", ".picked");
    assert.match(a.question(), /^Tag all 3 fonts\?2 of them aren't in the list you're looking at: Cardo and Lora/);
    await a.answer("Only the 1 here");
    await a.type("dialog input[type=text]", "Handouts");
    await a.key("Enter", {}, a.d.querySelector("dialog input[type=text]"));
    await a.button("Done", "dialog");
    const { labels, family } = a.s.tags.book;
    assert.deepEqual([labels.map((l) => l.name), Object.keys(family)], [["Handouts"], ["Lato"]]);
    assert.equal(a.d.querySelector(".picked"), null, "a finished action ends the selection");
    // A card's own switch acts on that card, whatever else is ticked.
    await a.folder("D:\\Fonts");
    await a.key("a", { ctrlKey: true });
    assert.equal(a.text(".picked-row strong")[0], "5 fonts selected");
    await a.switch("Roboto");
    assert.deepEqual(a.calls("turn_on").at(-1).fonts.map((f) => f.family), ["Roboto"]);
    assert.equal(a.text(".picked-row strong")[0], "5 fonts selected");
    // Show them, go back, print them. They stay ticked for the next step.
    await a.type("#global-search", "lora");
    await a.button("Show selected", ".picked");
    assert.equal(a.cards().length, 5);
    await a.button("Back", ".view-head");
    assert.deepEqual(a.cards(), ["Lora"]);
    await a.button("Deselect those 4", ".picked");
    await a.button("Print", ".picked");
    await sleep(100);
    await a.button("Print", "dialog footer");
    await sleep(200);
    assert.equal(a.s.printed, 1);
    await a.button("Close", "dialog footer");
    assert.equal(a.text(".picked-row strong")[0], "1 font selected");
    await a.button("Clear", ".picked");
    await a.button("Undo", ".toaster");
    assert.equal(a.text(".picked-row strong")[0], "1 font selected");
    a.done();
  },

  async "a sample paragraph, on the screen and on paper"() {
    const a = await open({ lacks: "“”" });
    const paper = () => a.d.querySelector(".sample-paper");
    const at = () => [a.text(".sample-head h2")[0], a.text(".sample-steps span")[0]].join(", ");
    const load = async (name, bytes) => {
      const file = { name, size: bytes.length, slice: () => ({ arrayBuffer: async () => new Uint8Array(bytes).buffer }) };
      fireEvent.change(a.d.querySelector(".sample-tools input[type=file]"), { target: { files: [file] } });
      await sleep(60);
    };
    await a.click(a.card("Cardo", ".sample-button"));
    assert.equal(at(), "Cardo, 2 of 6");
    assert.match(paper().value, /^At 8:15 on Monday/);
    assert.equal(a.text(".sample-note")[0], "Not in this font, shown as boxes: “ ”");
    // The arrow keys go through the list, in the style that you chose.
    const style = () => a.d.querySelector(".sample-head select");
    fireEvent.change(style(), { target: { value: [...style().options].find((o) => o.textContent === "Bold").value } });
    const key = (name) => a.key(name, {}, a.d.querySelector(".sample-box"));
    await key("End");
    assert.equal(at(), "Roboto, 6 of 6");
    await key("ArrowRight");
    assert.equal(at(), "Roboto, 6 of 6");
    await key(" ");
    await key("ArrowLeft");
    await key(" ");
    assert.equal(at(), "Lora, 5 of 6");
    assert.equal(a.calls("turn_on").length, 0, "looking turns nothing on");
    // Word's plain text: Windows characters, as many words as you want.
    await load("Essay.txt", Buffer.from("\x93Caf\xe9\x94 one two three\r\n\r\nfour", "latin1"));
    assert.equal(paper().value, "“Café” one two three\n\nfour");
    assert.match(a.text(".sample-words")[0], /of 5 words in Essay\.txt$/);
    await a.type(".sample-words input", "3");
    assert.equal(paper().value, "“Café” one two");
    // Cancel in the file picker is not Cancel for the window.
    fireEvent(a.d.querySelector(".sample-tools input[type=file]"), new a.w.Event("cancel", { bubbles: true }));
    await sleep(40);
    assert(a.d.querySelector(".sample-window"));
    await load("Essay.docx", Buffer.from("PK\x03\x04\0\0"));
    assert.match(a.text(".sample-note")[0], /^Couldn't read Essay\.docx\. It isn't plain text/);
    assert.equal(paper().value, "“Café” one two", "what was there stays");
    fireEvent.change(a.d.querySelector(".sample-tools select"), { target: { value: "16" } });
    // Closing leaves you at the font that you saw last.
    await key("Escape");
    assert.equal(a.d.querySelector(".sample-window"), null);
    assert.equal(a.text(".detail-name")[0], "Lora");
    // From the bar: the selected fonts and no others.
    await a.button("Sample", ".picked");
    assert.equal(at(), "Lora, 1 of 2 selected");
    await key("Escape");
    // The page has the same paragraph, at the same size.
    await a.button("Print", ".picked");
    await sleep(250);
    assert.equal(a.d.querySelector("#pf-body").value, "“Café” one two");
    assert.deepEqual(a.text(".pf-body"), ["“Café” one two"]);
    assert.equal(a.d.querySelector(".pf-body").style.fontSize, "16pt");
    assert.match(a.text(".pf-warning")[0], /^2 missing characters: “ \(U\+201C\), ” \(U\+201D\)/);
    await a.button("Close", "dialog footer");
    await sleep(700);
    const { paragraph, paragraphPoints, paragraphWords } = a.s.prefs;
    assert.deepEqual([paragraph, paragraphPoints, paragraphWords], ["“Café” one two", 16, 3]);
    const { prefs } = copy({ ...a.s, here: 0 });
    a.done();
    const b = await open({ prefs });
    await b.click(b.card("Lato", ".sample-button"));
    assert.equal(b.d.querySelector(".sample-paper").value, "“Café” one two");
    assert.equal(b.d.querySelector(".sample-tools select").value, "16");
    await b.button("Standard text", ".sample-tools");
    assert.match(b.d.querySelector(".sample-paper").value, /^At 8:15 on Monday/);
    b.done();
  },

  async "families and single fonts"() {
    const a = await open();
    // The number of styles is a button right next to the switch. A single font has none.
    const button = a.card("Cardo", ".card-head .on-switch > .card-expand");
    assert.equal(button.textContent, "2 styles");
    assert(button.nextElementSibling.matches(".pill-toggle"));
    for (const name of ["Lato", "Lora", "Roboto", "Jost"]) assert.equal(a.card(name, ".card-expand"), null, name);
    const lines = () => [...a.d.querySelectorAll("[data-family='Cardo'] .face-style")].map((e) => e.textContent);
    await a.click(button);
    assert.deepEqual(lines(), ["Regular", "Bold"]);
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.equal(a.d.querySelector(".detail"), null, "it opens no details");
    assert.equal(a.d.querySelector(".picked"), null, "and selects nothing");
    await a.click(button);
    assert.deepEqual(lines(), []);
    // The compact list has the number for families only.
    await a.click(a.d.querySelector("button[aria-label='Compact list']"));
    const rows = [...a.d.querySelectorAll(".list-row[data-family]")];
    assert.deepEqual(
      rows.filter((row) => row.querySelector(".list-styles").textContent).map((row) => row.dataset.family),
      ["Cardo"],
    );
    a.done();
  },

  async "turning off and deleting"() {
    const [cardo, bold, lora] = LIBRARY;
    const gone = font("E:\\Old PC\\Crimson.ttf", "Crimson");
    const a = await open({
      synced: [["Set 1\\Cardo-Regular.ttf", cardo], ["Set 1\\Cardo-Bold.ttf", bold], ["Lora\\Lora.ttf", lora], ["Crimson\\Crimson.ttf", gone]],
      here: new Set(["D:\\Fonts\\Sans\\Lato.ttf"]),
    });
    await a.nav("Active");
    assert.deepEqual(a.cards(), ["Cardo", "Crimson", "Lato", "Lora", "Arial"]);
    assert.equal(a.state("Lato"), "mixed", "on for this PC only");
    // Your folders have Cardo, so nothing can get lost. Undo puts it back in place.
    await a.tick("Cardo");
    await a.tick("Lato");
    await a.button("Turn off", ".picked");
    assert.equal(a.question(), null);
    assert.deepEqual(a.cards(), ["Crimson", "Lora", "Arial"]);
    await a.button("Undo", ".toaster");
    await sleep(100);
    assert.deepEqual(a.cards(), ["Cardo", "Crimson", "Lato", "Lora", "Arial"]);
    assert(a.s.synced.some(([p]) => p === "Set 1\\Cardo-Bold.ttf") && a.s.here.size === 1);
    // This is the last copy that this PC knows of.
    await a.switch("Crimson");
    assert.match(a.question(), /^Turn off Crimson\?.*nowhere else/);
    await a.answer("Turn off");
    assert.deepEqual(a.cards(), ["Cardo", "Lato", "Lora", "Arial"]);
    // From the bar, Undo is only offered for what it can put back.
    a.s.synced.push(["Crimson\\Crimson.ttf", gone]);
    await a.emit("fonts:changed");
    await a.emit("sync:status", a.status());
    await sleep(1200);
    await a.tick("Crimson");
    await a.button("Turn off", ".picked");
    await a.answer("Turn off");
    assert.match(a.text(".toast").at(-1), /^Turned off CrimsonOn all your PCs\. Crimson can only come back from the Recycle Bin\.$/);
    a.s.synced.push(["Crimson\\Crimson.ttf", gone]);
    await a.emit("fonts:changed");
    await a.emit("sync:status", a.status());
    await sleep(1200);
    await a.tick("Crimson");
    await a.tick("Lora");
    await a.button("Turn off", ".picked");
    await a.answer("Turn off");
    assert.match(a.text(".toast").at(-1), /Crimson can only come back from the Recycle Bin\.Undo$/);
    await a.button("Undo", ".toaster");
    await sleep(100);
    assert.deepEqual(a.cards(), ["Cardo", "Lato", "Lora", "Arial"]);
    // Deleting a font that is on turns it off first, and always asks.
    await a.nav("All fonts");
    await a.click(a.card("Lora"));
    await a.key("Delete");
    assert.match(a.question(), /^Delete Lora\?1 file will go to the Windows Recycle Bin\. Lora is on/);
    await a.answer("Cancel");
    assert.equal(a.calls("delete_fonts").length, 0);
    await a.key("Delete");
    await a.answer("Delete");
    await sleep(100);
    const order = a.s.calls.map(([c]) => c);
    assert(order.lastIndexOf("turn_off") < order.lastIndexOf("delete_fonts"));
    assert.deepEqual(a.calls("delete_fonts"), [{ paths: [lora.path] }]);
    assert(!a.cards().includes("Lora") && !a.s.synced.some(([p]) => p.startsWith("Lora")));
    a.done();
  },

  async "active fonts, also those that others turned on"() {
    const [cardo, bold, lora] = LIBRARY;
    const system = (file, family, over) =>
      font("C:\\Windows\\Fonts\\" + file, family, "Regular", { source: "system", active: true, ...over });
    const lib = [
      ...LIBRARY,
      // Installed by another font manager. Of Lato, your folder has a copy.
      system("Bembo.ttf", "Bembo"),
      system("Lato.ttf", "Lato", { contents: "D:\\Fonts\\Sans\\Lato.ttf" }),
      // Part of Windows, in two families of which one also has a file of yours.
      system("msyh.ttc", "Microsoft YaHei", { partOfWindows: true }),
      system("georgia.ttf", "Georgia", { partOfWindows: true }),
      font("D:\\Fonts\\Serif\\Georgia-Bold.ttf", "Georgia", "Bold"),
    ];
    const a = await open({ lib, synced: [["Cardo\\Cardo-Regular.ttf", cardo], ["Cardo\\Cardo-Bold.ttf", bold], ["Lora\\Lora.ttf", lora]] });
    await a.nav("Active");
    assert.equal(a.text(".view-title")[0], "Active");
    assert.equal(a.text(".sidebar .nav-row")[1], "Active7");
    // Yours come first, then those of the other program, then those of Windows.
    const active = ["Cardo", "Lora", "Bembo", "Lato", "Arial", "Georgia", "Microsoft YaHei"];
    assert.deepEqual(a.cards(), active);
    const mark = (family) => a.card(family, ":is(.os-mark, .fixed-state)")?.textContent ?? null;
    assert.deepEqual(active.map(mark), [null, null, "Other program", "Other program", "OS", "OS", "OS"]);
    assert.deepEqual(active.map(a.state), ["true", "true", undefined, undefined, undefined, "false", undefined]);
    // A font that you turn off leaves the list, with a way back.
    await a.switch("Lora");
    assert.deepEqual(a.cards(), active.filter((f) => f !== "Lora"));
    assert.match(a.text(".toast").at(-1), /^Turned off LoraOn all your PCs\.Undo$/);
    await a.button("Undo", ".toaster");
    await sleep(100);
    assert.deepEqual(a.cards(), active);
    // Everywhere else, the switch itself is enough.
    const toasts = a.all(".toast").length;
    await a.nav("All fonts");
    await a.switch("Lora");
    assert.equal(a.state("Lora"), "false");
    assert.equal(a.all(".toast").length, toasts);
    // The filter finds what the other program installed, to move it.
    await a.click(a.d.querySelector("button[aria-label='Filters']"));
    await a.button("Other programs", ".filters");
    assert.deepEqual(a.cards(), ["Bembo", "Lato"]);
    await a.button("OS", ".filters");
    assert.deepEqual(a.cards(), ["Arial", "Georgia", "Microsoft YaHei"]);
    await a.button("Yours", ".filters");
    assert.deepEqual(a.cards(), ["Cardo", "Georgia", "Jost", "Lato", "Lora", "Roboto"]);
    await a.click(a.card("Lato"));
    assert.match(a.text(".on-row")[0], /^On, from another program/);
    await a.click(a.card("Georgia"));
    assert.match(a.text(".on-row")[0], /^Your own files are off/);
    // The other font manager lets go of Lato. Now it has its switch.
    a.s.lib = a.s.lib.filter((f) => f.path !== "C:\\Windows\\Fonts\\Lato.ttf");
    await a.emit("fonts:changed");
    await sleep(1200);
    assert.deepEqual([mark("Lato"), a.state("Lato")], [null, "false"]);
    a.done();
  },

  async "hiding a sample"() {
    const a = await open();
    const hide = (family) => a.card(family, ".hide-button");
    const shows = (family) => !!a.card(family, ":is(.card-preview, .card-styles)");
    const pressed = (family) => hide(family).getAttribute("aria-pressed");
    assert(shows("Arial") && shows("Cardo"));
    await a.click(hide("Arial"));
    assert.deepEqual([shows("Arial"), pressed("Arial"), hide("Arial").textContent], [false, "true", "Hidden"]);
    assert.equal(a.d.querySelector(".detail"), null, "it opens no details");
    // Name, tags and the mark or switch stay. The button says it, so no tag has to.
    assert(a.card("Arial", ".card-name") && a.card("Arial", ".tag-add") && a.card("Arial", ".os-mark"));
    assert.equal(a.card("Arial", ".tag-chip"), null);
    // A family rolls up with its styles. "Show every style" leaves it alone, its own button doesn't.
    await a.click(a.card("Cardo", ".card-expand"));
    await a.click(hide("Cardo"));
    assert(!shows("Cardo") && a.card("Cardo", ".pill-toggle"));
    await a.click(a.d.querySelector("button[aria-label='Show every style']"));
    assert(!shows("Cardo"));
    await a.click(a.card("Cardo", ".card-expand"));
    assert(shows("Cardo"));
    // It is a tag, so it lists what is hidden and goes to your other PCs.
    const tags = () => a.text(".sidebar .tag-line, .sidebar .nav-row").filter((t) => /^(Hidden|Untagged)/.test(t));
    assert.deepEqual([...new Set(tags())], ["Hidden2", "Untagged6"], "hidden fonts still count as untagged");
    assert.deepEqual(Object.keys(JSON.parse(a.s.shared[ROOT]).book.family).sort(), ["Arial", "Cardo"]);
    const shared = copy(a.s.shared);
    const b = await open({ shared });
    assert.equal(b.card("Arial", ".hide-button").getAttribute("aria-pressed"), "true");
    assert.equal(b.card("Arial", ".card-preview"), null);
    b.done();
    await a.click(hide("Arial"));
    assert.deepEqual([shows("Arial"), pressed("Arial")], [true, "false"]);
    assert.deepEqual(Object.keys(a.s.tags.book.family), ["Cardo"]);
    // The compact list has no samples, so it has no button for this.
    await a.click(a.d.querySelector("button[aria-label='Compact list']"));
    assert.equal(a.d.querySelector(".hide-button"), null);
    a.done();
    // A whole folder can have the tag. Then the button says where to take it off.
    const { tags: saved } = copy({ ...a.s, here: 0 });
    saved.book.family = {};
    saved.book.folder = { "local:d:/fonts/sans": ["hidden"] };
    const c = await open({ tags: saved });
    assert.deepEqual(c.all(".hide-button.is-hidden").map((el) => el.closest("[data-family]").dataset.family), ["Jost", "Lato", "Roboto"]);
    await c.click(c.card("Lato", ".hide-button"));
    assert.match(c.text(".toast").at(-1), /^Lato is still hiddenThe tag Hidden is on the folder .*sans\. Take it off there\.$/i);
    c.done();
  },

  async "an earlier version's collections, favorites and settings"() {
    const book = { labels: [{ id: "t1", name: "Posters", color: "#2366BD" }], family: { Lato: ["t1"] }, file: {}, folder: {} };
    const a = await open({
      prefs: { sampleText: "Hamburg", previewUppercase: true, sizeIndex: 5, sidebarOrder: ["favorites"], locale: "de" },
      tags: { version: 1, book, share: null },
      collections: { posters: ["Lora"], Slides: ["Cardo"] },
      favorites: ["Cardo", "Not here"],
    });
    assert.deepEqual(a.text(".tag-line .nav-label"), ["Favorites", "Posters", "Slides"]);
    assert.match(a.text(".toast")[0], /^Collections and favorites are tags now/);
    assert.equal(a.text(".card-preview")[1], "HAMBURG");
    const names = Object.fromEntries(a.s.tags.book.labels.map((l) => [l.id, l.name]));
    const family = Object.fromEntries(Object.entries(a.s.tags.book.family).map(([f, t]) => [f, t.map((id) => names[id])]));
    assert.deepEqual(family, { Lato: ["Posters"], Lora: ["Posters"], Cardo: ["Slides", "Favorites"], "Not here": ["Favorites"] });
    const shared = JSON.parse(a.s.shared[ROOT]);
    assert.equal(shared.book.labels.length, 3);
    const { tags, collections, favorites } = copy({ ...a.s, here: 0 });
    a.done();
    const b = await open({ tags, collections, favorites, shared: { [ROOT]: "{ damaged" } });
    assert.equal(b.d.querySelector(".toast"), null, "only once");
    assert.equal(b.s.shared[ROOT], "{ damaged", "never replaced on its own");
    assert.equal(b.s.tags.book.labels.length, 3);
    await b.nav("Settings");
    await b.button("Write a new one", ".settings");
    assert.equal(JSON.parse(b.s.shared[ROOT]).book.labels.length, 3);
    b.done();
  },

  async "two PCs tag before the folder has synced"() {
    const a = await open();
    const tag = async (family, name) => {
      await a.click(a.card(family, ".tag-add"));
      await a.type("dialog input[type=text]", name);
      await a.key("Enter", {}, a.d.querySelector("dialog input[type=text]"));
      await a.button("Done", "dialog");
      await sleep(60);
    };
    await tag("Cardo", "Body");
    const before = a.s.shared[ROOT];
    await tag("Lora", "Poster");
    assert.notEqual(a.s.shared[ROOT], before);
    // The other PC only knew the first version. The sync app keeps its file.
    const other = JSON.parse(before);
    other.book.family.Lato = [other.book.labels[0].id];
    other.seen = { ...other.seen, tother: 1 };
    a.s.shared[ROOT] = JSON.stringify(other);
    fireEvent(a.w, new a.w.Event("focus"));
    await sleep(100);
    for (const book of [a.s.tags.book, JSON.parse(a.s.shared[ROOT]).book]) {
      assert.deepEqual(book.labels.map((l) => l.name).sort(), ["Body", "Poster"]);
      assert.deepEqual(Object.keys(book.family).sort(), ["Cardo", "Lato", "Lora"]);
    }
    a.done();
  },

  async "families that get their English name"() {
    const book = {
      labels: [{ id: "t1", name: "Posters", color: "#2366BD" }, { id: "t2", name: "Body", color: "#078778" }],
      family: { "文泉驛正黑": ["t1"], "WenQuanYi Zen Hei": ["t2"], Lora: ["t2"] },
      file: {},
      folder: {},
    };
    const named = font("D:\\Fonts\\Sans\\wqy.ttc", "WenQuanYi Zen Hei", "Regular", { formerly: "文泉驛正黑" });
    const over = { lib: [...LIBRARY, named], notes: { "文泉驛正黑": "For Taipei" }, tags: { version: 1, book, share: null } };
    const a = await open(over);
    assert.deepEqual(a.s.tags.book.family["WenQuanYi Zen Hei"], ["t2", "t1"]);
    assert.deepEqual(a.calls("set_note"), [{ family: "WenQuanYi Zen Hei", note: "For Taipei" }]);
    assert.deepEqual(a.s.tags.book.family.Lora, ["t2"]);
    // Only once. What you remove afterwards stays away.
    const tags = copy(a.s.tags);
    a.done();
    tags.book.family["WenQuanYi Zen Hei"] = ["t2"];
    const b = await open({ ...over, tags });
    assert.deepEqual(b.s.tags.book.family["WenQuanYi Zen Hei"], ["t2"]);
    assert.equal(b.calls("set_note").length, 0);
    b.done();
  },

  async "characters: the filter and the list"() {
    const a = await open({ charset: Array.from({ length: 9000 }, (_, i) => 0x4e00 + i) });
    await a.click(a.d.querySelector("button[aria-label='Filters']"));
    const look = (char) => a.type(".character input", char);
    await look("ß");
    assert.deepEqual(a.cards(), ["Arial", "Cardo", "Jost", "Lora", "Roboto"]);
    const asked = () => a.calls("fonts_with_char").map((c) => c.paths.length);
    assert.deepEqual(asked(), [LIBRARY.length]);
    // A switch, a scan and the same character again: nothing is read twice.
    await a.switch("Lora");
    await sleep(100);
    await look("");
    assert.equal(a.cards().length, 6);
    await look("ß");
    assert.equal(a.cards().length, 5);
    assert.deepEqual(asked(), [LIBRARY.length]);
    // One new font: only that one is read.
    a.s.lib = [...a.s.lib, font("D:\\Fonts\\Sans\\Karla.ttf", "Karla")];
    await a.emit("fonts:changed");
    await sleep(1200);
    assert.deepEqual(asked(), [LIBRARY.length, 1]);
    assert.deepEqual(a.cards(), ["Arial", "Cardo", "Jost", "Karla", "Lora", "Roboto"]);
    // The details list every character, in steps.
    await a.click(a.card("Karla"));
    const count = () => a.all(".glyphs button").length;
    const more = () => a.all(".detail button").find((b) => /^Show .*\d/.test(b.textContent));
    assert.deepEqual([count(), more().textContent], [512, "Show 4,096 more of 9,000"]);
    await a.click(more());
    await a.click(more());
    assert.deepEqual([count(), more().textContent], [8704, "Show all 9,000"]);
    await a.click(more());
    assert.deepEqual([count(), more()], [9000, undefined]);
    a.done();
  },

  async "tags that can't be loaded"() {
    const a = await open({ fail: { get_tag_workspace: "Disk error" } });
    fireEvent(a.w, new a.w.Event("focus"));
    await sleep(60);
    assert(a.text(".sidebar .nav-hint").includes("Disk error"), "the reason stays");
    assert.equal(a.s.shared[ROOT], undefined);
    a.done();
  },

  async "changes that come from elsewhere"() {
    const [cardo, , lora, lato] = LIBRARY;
    const a = await open({ synced: [["Cardo\\Cardo-Regular.ttf", cardo]] });
    assert.equal(a.state("Cardo"), "mixed", "one of two styles");
    await a.tick("Lato");
    // Another PC turned Cardo off and Lora on.
    a.s.synced = [["Lora\\Lora.ttf", lora]];
    await a.emit("sync:status", a.status());
    assert.deepEqual([a.state("Cardo"), a.state("Lora")], ["false", "true"]);
    // The list and the selection survive a scan that fails.
    a.s.fail.scan_fonts = "Disk error";
    await a.emit("fonts:changed");
    await sleep(1100);
    assert.equal(a.cards().length, 6);
    assert.match(a.text(".toast").at(-1), /Couldn't read your fonts\.Disk error/);
    delete a.s.fail.scan_fonts;
    // A file that moved is still selected. One that is gone is not.
    a.s.lib = a.s.lib.map((f) => (f === lato ? { ...f, path: "D:\\Fonts\\Lato.ttf", id: "D:\\Fonts\\Lato.ttf#0" } : f));
    await a.emit("fonts:changed");
    await sleep(1200);
    assert.equal(a.text(".picked-row strong")[0], "1 font selected");
    a.s.lib = a.s.lib.filter((f) => f.family !== "Lato");
    await a.emit("fonts:changed");
    await sleep(1200);
    assert.equal(a.d.querySelector(".picked"), null);
    // F5 looks for new fonts. It must not reload the page.
    const scans = a.calls("scan_fonts").length;
    const f5 = fireEvent.keyDown(a.d.body, { key: "F5" });
    assert.deepEqual([f5, a.calls("scan_fonts").length], [false, scans + 1]);
    // Fonts that the sync app keeps online are not left out in silence.
    a.s.away = ["D:\\Fonts\\Sans\\Online 1.ttf", "D:\\Fonts\\Sans\\Online 2.ttf"];
    await a.emit("fonts:changed");
    await sleep(1200);
    assert.match(a.text(".status-line")[0], /^2 font files are online-only on this PC/);
    await a.button("Download…", ".status-line");
    await a.answer("Download");
    assert.deepEqual(a.calls("download_fonts"), [{ paths: a.s.away }]);
    a.done();
  },

  async "problems are shown, not hidden"() {
    const a = await open({ broken: new Set(["D:\\Fonts\\Sans\\Lato.ttf"]) });
    await a.switch("Lato");
    assert.match(a.text(".toast")[0], /1 file couldn't be changedLato\.ttf: This font file cannot be read/);
    assert.equal(a.state("Lato"), "false");
    a.s.fail.save_tag_workspace = "Disk full";
    await a.click(a.card("Cardo", ".tag-add"));
    await a.type("dialog input[type=text]", "Lost");
    await a.key("Enter", {}, a.d.querySelector("dialog input[type=text]"));
    assert.match(a.text(".toast").at(-1), /Couldn't save your tags\.Disk full/);
    assert.deepEqual(a.s.tags.book.labels, []);
    assert.equal(a.d.querySelector("dialog input[type=text]").value, "Lost", "ready to try again");
    a.done();
  },
};

(async () => {
  const only = process.argv[2];
  const run = Object.entries(scenarios).filter(([name]) => !only || name.includes(only));
  assert(run.length, "No scenario called " + only);
  for (const [name, scenario] of run) {
    await scenario();
    console.log("ok   " + name);
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
