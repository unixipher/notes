import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";

// The login and the key come from other services, so these take their place. The rest is the real app.
const CLERK = `window.Clerk = {
  load: async () => {}, addListener() {}, signOut: async () => { localStorage.who = ""; location.href = "/"; },
  get user() { return localStorage.who ? { id: localStorage.who, fullName: localStorage.who } : null; },
  session: { getToken: async () => localStorage.who }, client: { signIn: { authenticateWithRedirect: async () => { localStorage.who = "Ravi"; location.reload(); } } },
};`;
const keyFor = (who) => Buffer.alloc(32, who);
test.beforeEach(async ({ context }) => {
  await context.route("**/settings.json", (route) => route.fulfill({ json: { clerkKey: `pk_test_${btoa("clerk.test$")}` } }));
  await context.route("https://clerk.test/**", (route) => route.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body: CLERK }));
  await context.route("**/recording-key", (route) => route.fulfill({ body: keyFor(route.request().headers().authorization.slice(7)) }));
});

const button = (page, name) => page.getByRole("button", { name, exact: true });
const words = (page) => page.locator(".tiptap");
const row = (page, name) => page.locator("#list li", { hasText: name });
async function open(context, who = "Asha") {
  const page = await context.newPage();
  page.on("pageerror", (error) => { throw error; });
  await page.addInitScript((who) => { localStorage.who ??= who; }, who);
  await page.goto("/");
  return page;
}
async function style(page, name) {
  await button(page, "Format").click();
  await page.getByRole("option", { name }).click();
}
const saved = (page) => expect.poll(() => page.evaluate(() => new Promise((done) => {
  indexedDB.open("sixsevenlabs notes").onsuccess = ({ target }) => {
    target.result.transaction("notes").objectStore("notes").getAll().onsuccess = (all) => done(all.target.result.length);
    target.result.close();
  };
})));

test("write with every style, and find it again after loading the page", async ({ context }) => {
  const page = await open(context);
  await words(page).click();
  const { keyboard } = page;
  await keyboard.type("Weekly plan\nSome words");
  await expect(words(page).locator("h1")).toHaveText("Weekly plan");
  for (const [name, tag] of [["Heading", "h2"], ["Subheading", "h3"], ["Monostyled", "pre"], ["Bulleted", "ul:not(.dashed) > li"], ["Dashed", "ul.dashed > li"], ["Numbered", "ol > li"], ["Block Quote", "blockquote"]]) {
    await keyboard.press("ControlOrMeta+End");
    await keyboard.press("Enter");
    await style(page, "Body");
    await page.getByRole("button", { name: "Format", exact: true }).click();
    await page.locator("#kinds li", { hasText: new RegExp(name === "Heading" ? "^\\s*Heading" : name) }).click();
    await keyboard.type(`A ${name}`);
    await expect(words(page).locator(tag, { hasText: `A ${name}` })).toBeVisible();
    // Marked in the menu, and only this one
    await button(page, "Format").click();
    await expect(page.locator("#kinds [aria-selected=true]")).toHaveText(new RegExp(name));
    await keyboard.press("Escape");
  }
  await page.waitForTimeout(600);
  await page.reload();
  await expect(words(page).locator("ul.dashed > li")).toHaveText("A Dashed");
  await expect(words(page).locator("blockquote")).toHaveText("A Block Quote");
  await expect(words(page).locator("pre")).toHaveText("A Monostyled");
  await expect(row(page, "Weekly plan")).toHaveCount(1);
});

test("bold, italic, underline, strikethrough, a highlight with a color, and a checklist", async ({ context }) => {
  const page = await open(context);
  await words(page).click();
  await page.keyboard.type("Title\nmarked");
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await button(page, "Format").click();
  for (const name of ["Bold", "Italic", "Underline", "Strikethrough"]) {
    await button(page, name).click();
    await expect(button(page, name)).toHaveAttribute("aria-pressed", "true");
  }
  await button(page, "Highlight color").click();
  await button(page, "Mint").click();
  await expect(words(page).locator("mark")).toHaveText("marked");
  await expect(words(page).locator("mark")).toHaveAttribute("data-color", "mint");
  for (const tag of ["strong", "em", "u", "s"]) await expect(words(page).locator(tag)).toHaveText("marked");
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await button(page, "Checklist").click();
  await page.keyboard.type("Buy milk");
  await page.getByRole("checkbox").check();
  await expect(words(page).locator("li[data-checked=true] > div")).toHaveText("Buy milk");
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByRole("checkbox")).toBeChecked();
});

test("notes are locked, only for their own account, and stay after a logout", async ({ context }) => {
  const sent = [];
  context.on("request", (request) => sent.push(request.url() + (request.postData() ?? "")));
  const page = await open(context);
  await words(page).click();
  await page.keyboard.type("Secret");
  await expect(page.locator("#state")).toHaveText("Saving...");
  await expect(page.locator("#state")).toHaveText("Saved in this browser, only for you.");
  await page.keyboard.type(" bicycle");
  await button(page, "Log out").click(); // at once, so the last words count too
  await expect(page.getByRole("heading", { name: /Write it down/ })).toBeVisible();
  const disk = await page.evaluate(() => new Promise((done) => {
    indexedDB.open("sixsevenlabs notes").onsuccess = ({ target }) => {
      target.result.transaction("notes").objectStore("notes").getAll().onsuccess = (all) =>
        done(all.target.result.map(({ note, ...rest }) => JSON.stringify([rest, Object.keys(note)]) + new TextDecoder().decode(note.data)).join());
      target.result.close();
    };
  }));
  expect(disk).toContain("iv");
  expect(disk).not.toMatch(/bicycle|Asha/);

  await button(page, "Continue with Google").click(); // as Ravi
  await expect(page.locator("#nothing")).toBeVisible();
  await expect(words(page)).toHaveText("");
  await page.evaluate(() => { localStorage.who = "Asha"; });
  await page.reload();
  await expect(words(page)).toHaveText("Secret bicycle");
  expect(sent.join()).not.toContain("bicycle");
});

test("search, a new note, and deleting", async ({ context }) => {
  const page = await open(context);
  await words(page).click();
  await page.keyboard.type("First note\nabout a red kite");
  await button(page, "New note").click();
  await page.keyboard.type("Second note");
  await expect(page.locator("#list li")).toHaveCount(2);
  await button(page, "New note").click(); // an empty note is not kept
  await expect(page.locator("#list li")).toHaveCount(2);
  await page.getByRole("searchbox").fill("KITE red");
  await expect(page.locator("#list li")).toHaveCount(1);
  await row(page, "First note").getByRole("button").click();
  await expect(words(page)).toContainText("red kite");
  // Undo never brings back another note
  await words(page).press("ControlOrMeta+z");
  await expect(words(page)).toContainText("red kite");
  await button(page, "Delete this note").click();
  await button(page, "Keep it").click();
  await button(page, "Delete this note").click();
  await button(page, "Delete it for good").click();
  await page.getByRole("searchbox").fill("");
  await expect(page.locator("#list li")).toHaveCount(1);
  await saved(page).toBe(1);
  await page.reload();
  await expect(row(page, "Second note")).toHaveCount(1);
  await expect(row(page, "First note")).toHaveCount(0);
});

test("the PDF has all words, over more than one page", async ({ context }) => {
  const page = await open(context);
  await words(page).click();
  await page.keyboard.type("My plan: 1/2");
  await page.keyboard.press("Enter");
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/html", `<ul><li>नमस्ते 🎉</li></ul>${Array.from({ length: 70 }, (_, n) => `<p>Line ${n + 1}</p>`).join("")}`);
    document.querySelector(".tiptap").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, "Download as PDF").click()]);
  expect(file.suggestedFilename()).toBe("My plan 1 2.pdf");
  // Each letter is a number, and the file says which letter that is.
  const text = readFileSync(await file.path(), "latin1");
  const letters = new Map(Array.from(text.matchAll(/^<([0-9a-f]{4})> <([0-9a-f]+)>$/gm), ([, number, codes]) =>
    [number, codes.match(/.{4}/g).map((code) => String.fromCharCode(parseInt(code, 16))).join("")]));
  const found = Array.from(text.matchAll(/Tz <([0-9a-f]+)> Tj/g), ([, line]) => line.match(/.{4}/g).map((number) => letters.get(number)).join("")).join("\n");
  for (const line of ["My plan: 1/2", "नमस्ते 🎉", "Line 1\n", "Line 70", "3 / 3"]) expect(found).toContain(line);
});

// ---------- at the side of a call ----------

let host;
test.beforeAll(async () => {
  host = createServer((_, reply) => reply.setHeader("content-type", "text/html").end(HOST));
  await new Promise((done) => host.listen(0, done));
});
test.afterAll(() => host.close());
const HOST = `<iframe src="http://localhost:5192" style="width:360px;height:700px"></iframe><script>
    window.heard = [];
    window.tell = (message) => frames[0].postMessage(message, "http://localhost:5192");
    addEventListener("message", ({ data }) => heard.push(data));
    // As in recordings.js of Alap
    window.call = async (letters, room = "abc-defg-hij") => {
      const words = new TextEncoder();
      const base = await crypto.subtle.importKey("raw", new Uint8Array(letters), "HKDF", false, ["deriveKey", "deriveBits"]);
      const use = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: words.encode("alap notes " + info) });
      const key = await crypto.subtle.deriveKey(use("lock"), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      const owner = Array.from(new Uint8Array(await crypto.subtle.deriveBits(use("owner"), base, 128)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      window.account = { key, owner };
      tell({ type: "call", room, names: ["Ravi Das"], at: Date.now(), theme: "dark", account: { key, owner } });
    };
  </script>`;
async function beside(context, name = "localhost") {
  const page = await context.newPage();
  await page.goto(`http://${name}:${host.address().port}/`);
  await expect.poll(() => page.evaluate(() => heard[0]?.type)).toBe("ready");
  return [page, page.frameLocator("iframe")];
}

test("at the side of a call, and the same note later on its own page", async ({ context }) => {
  const [alap, notes] = await beside(context);
  const letters = [...keyFor("Asha")];
  await alap.evaluate((letters) => call(letters), letters);
  await expect(notes.getByText(/^Call with Ravi Das/)).toBeVisible();
  await expect(notes.locator("html")).toHaveAttribute("data-theme", "dark");
  await words(notes).click();
  await alap.keyboard.type("Ask about the budget");
  await alap.evaluate(() => tell({ type: "names", names: ["Ravi Das", "Mina Roy"] }));
  await expect(notes.locator("#date")).toContainText("Call with Ravi Das and Mina Roy");
  await expect.poll(() => alap.evaluate(() => heard.at(-1))).toEqual({ type: "written", unsaved: false });
  await alap.evaluate(() => tell({ type: "over" }));
  await expect(button(notes, "Download these notes")).toBeVisible();
  await button(notes, "Close the notes").click();
  await expect.poll(() => alap.evaluate(() => heard.at(-1).type)).toBe("close");
  await alap.evaluate(() => tell({ type: "forget" }));
  await expect.poll(() => alap.evaluate(() => heard.at(-1).type)).toBe("forgotten");
  await expect(words(notes)).toHaveCount(0);
  expect(JSON.stringify(await alap.evaluate(() => heard))).not.toContain("budget");

  // The page was loaded again, and the call goes on: the same note
  await alap.reload();
  await expect.poll(() => alap.evaluate(() => heard[0]?.type)).toBe("ready");
  await alap.evaluate((letters) => call(letters), letters);
  await expect(words(notes)).toHaveText("Ask about the budget");
  const page = await open(context);
  await expect(words(page)).toHaveText("Ask about the budget");
  // What you write in one place comes to the other
  await words(page).press("ControlOrMeta+End");
  await page.keyboard.type(" today");
  await expect(words(notes)).toHaveText("Ask about the budget today");
});

test("Alap reads the notes for a backup and brings them back, and a newer one stays", async ({ context }) => {
  const [alap, notes] = await beside(context);
  await alap.evaluate((letters) => call(letters), [...keyFor("Asha")]);
  await words(notes).click();
  await alap.keyboard.type("Ask about the budget");
  await saved(alap.frames()[1]).toBe(1);
  const ask = async (message) => {
    await alap.evaluate((message) => tell({ ...message, account }), message);
    await expect.poll(() => alap.evaluate(() => heard.at(-1).type)).toBe("backup");
    return alap.evaluate(() => heard.pop());
  };
  const { notes: [note], gone } = await ask({ type: "read all" });
  expect(note.text).toContain("Ask about the budget");
  expect(gone).toEqual([]);
  const old = { ...note, text: "Old", changed: note.changed - 1000 };
  expect((await ask({ type: "bring back", notes: [old, { ...note, id: "another" }] })).count).toBe(1);
  const page = await open(context);
  await expect(page.locator("#list li", { hasText: "Ask about the budget" })).toHaveCount(2);

  await button(page, "Delete this note").click();
  await button(page, "Delete it for good").click();
  await saved(page).toBe(1);
  expect((await ask({ type: "read all" })).gone).toHaveLength(1);
});

test("Alap opens this app in a tab, and both have the same notes after that", async ({ context }) => {
  const [alap] = await beside(context);
  await alap.evaluate((letters) => call(letters), [...keyFor("Asha")]);
  const own = await open(context);
  await words(own).click();
  await own.keyboard.type("Written in the app");
  await saved(own).toBe(1);
  const [tab] = await Promise.all([alap.waitForEvent("popup"), alap.evaluate(() => { window.tab = window.open("http://localhost:5192"); heard.length = 0; })]);
  await expect.poll(() => alap.evaluate(() => heard.some(({ type }) => type === "ready"))).toBe(true);
  const from = { doc: { type: "doc", content: [{ type: "paragraph" }] }, title: "From a call", text: "From a call", made: 1, changed: 2, call: null };
  await alap.evaluate((notes) => tab.postMessage({ type: "meet", account, notes, gone: ["old"], close: true }, "http://localhost:5192"), [{ id: "one", ...from }, { id: "old", ...from }]);
  await expect.poll(() => tab.isClosed()).toBe(true);
  const { notes, gone } = await alap.evaluate(() => heard.find(({ type }) => type === "backup"));
  expect(notes.map(({ text }) => text.trim()).sort()).toEqual(["From a call", "Written in the app"]);
  expect(gone).toEqual(["old"]);
  await expect(own.locator("#list li", { hasText: "From a call" })).toHaveCount(1);
});

test("without a key, Alap hears that the notes are not saved", async ({ context }) => {
  const [alap, notes] = await beside(context);
  await alap.evaluate(() => tell({ type: "call", room: "abc-defg-hij", names: [], at: Date.now(), account: null }));
  await words(notes).click();
  await alap.keyboard.type("Only here");
  await expect(notes.getByText(/^Not saved in this browser/)).toBeVisible();
  await expect.poll(() => alap.evaluate(() => heard.at(-1))).toEqual({ type: "written", unsaved: true });
  await alap.evaluate(() => tell({ type: "over" }));
  await expect(button(notes, "Download these notes")).toBeVisible();
});

test("another website gets nothing, even if it asks like Alap", async ({ context }) => {
  const [page, notes] = await beside(context, "127.0.0.1");
  await page.evaluate(() => tell({ type: "call", room: "abc-defg-hij", names: [], at: Date.now(), account: null }));
  await page.evaluate(() => tell({ type: "read all", account: { owner: "someone", key: null } }));
  await page.waitForTimeout(500);
  await expect(notes.locator("body")).toHaveAttribute("data-page", "loading");
  expect(await page.evaluate(() => heard)).toEqual([{ type: "ready" }]);
});

test("a phone shows the list or one note, and every button is a circle", async ({ context }) => {
  const page = await open(context);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.reload();
  await button(page, "New note").click();
  await words(page).click();
  await page.keyboard.type("On the phone");
  await button(page, "Format").click();
  const shapes = await page.locator(".circle:visible").evaluateAll((all) => all.map((one) => [one.offsetWidth, one.offsetHeight, getComputedStyle(one).borderRadius]));
  expect(shapes.length).toBeGreaterThan(8);
  for (const [width, height, round] of shapes) expect([width === height, round]).toEqual([true, "50%"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.keyboard.press("Escape");
  await button(page, "All notes").click();
  await expect(row(page, "On the phone")).toBeVisible();
  await expect(page.locator("#page")).toBeHidden();
});
