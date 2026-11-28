const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const shared = require("../lib/shared.js");
const humanize = require("../lib/humanize.js");

test("PDF setup runs before typing and cannot replace an active session", async () => {
  const calls = [];
  const editor = {};
  let listener;
  let typing;
  let engine;
  let prepareCalls = 0;
  let resolveLayout;
  const setup = new Promise((resolve) => { resolveLayout = resolve; });
  const extension = { runtime: { onMessage: { addListener: (fn) => { listener = fn; } } } };
  const context = {
    location: { href: "https://docs.google.com/document/d/sample/edit" },
    DocuType: {
      shared,
      humanize,
      browserApi: { getExtensionApi: () => extension },
      pdfPageSetup: {
        prepare() {
          prepareCalls += 1;
          return setup;
        },
      },
      docsInput: {
        findEditor: () => editor,
        insertPdfCharacter(target, char, run, paragraph) {
          assert.equal(target, editor);
          calls.push({ char, bold: run.bold, alignment: paragraph?.alignment });
          return { ok: true };
        },
        insertUnit(target, char) {
          assert.equal(target, editor);
          calls.push({ char });
          return { ok: true };
        },
      },
      ControlBar: class { setProgress() {} },
      TypingEngine: class {
        constructor(options) {
          typing = options;
          engine = this;
        }
        start() {
          this.state = "running";
          return true;
        }
      },
    },
  };
  const contentPath = path.join(__dirname, "../content/content.js");
  vm.runInNewContext(fs.readFileSync(contentPath, "utf8"), context);
  const pdfRows = [
    { alignment: "center", runs: [{ text: "A", bold: true }, { text: "😀" }] },
    { alignment: "justify", gap: 16, lineHeight: 16, runs: [{ text: "B", size: 12 }] },
    { alignment: "left", gap: 0, runs: [{ text: "C", size: 12 }] },
  ];
  const response = new Promise((resolve) => {
    const asynchronous = listener({
      type: shared.START_SESSION_MESSAGE,
      pdfRows,
      wpm: 45,
      humanizeLevel: 0,
    }, {}, resolve);
    assert.equal(asynchronous, true);
  });
  assert.equal(typing, undefined);
  resolveLayout({ ok: true });
  assert.equal((await response).ok, true);

  assert.equal(typing.text, "A😀\n\nB C");
  assert.equal(typing.wpm, 45);
  for (const state of ["running", "paused"]) {
    engine.state = state;
    const replacement = await new Promise((resolve) => {
      listener({ type: shared.START_SESSION_MESSAGE, pdfRows, wpm: 65 }, {}, resolve);
    });
    assert.equal(replacement.ok, false);
    assert.equal(replacement.code, "SESSION_ACTIVE");
    assert.equal(prepareCalls, 1);
    assert.equal(typing.wpm, 45);
  }
  const characters = Array.from(typing.text);
  for (const [index, char] of characters.entries()) {
    typing.onReveal({ char, index: index + 1, total: characters.length });
    assert.equal(calls.length, index + 1);
  }
  assert.deepEqual(calls, [
    { char: "A", bold: true, alignment: "center" },
    { char: "😀", bold: undefined, alignment: undefined },
    { char: "\n" },
    { char: "\n" },
    { char: "B", bold: undefined, alignment: "justify" },
    { char: " " },
    { char: "C", bold: undefined, alignment: undefined },
  ]);
});
