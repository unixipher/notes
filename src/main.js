// Notes: the list, the page you write on, and what happens at the side of a call in Alap.

import "@fontsource-variable/dm-sans/wght.css";
import "@fontsource/annie-use-your-telescope/400.css";
import "@fontsource/kalam/400.css";
import "@fontsource/kalam/700.css";
import "./style.css";
import { COLORS, EMPTY, STYLES, linesOf, makeEditor, toggleChecks } from "./editor.js";
import * as account from "./login.js";
import * as store from "./store.js";

const $ = (id) => document.getElementById(id);
const inCall = parent !== window; // we are at the side of a call
const isLocal = location.hostname === "localhost";
const isAlap = (origin) => origin === "https://alap.sixsevenlabs.in" || (isLocal && /^http:\/\/localhost:\d+$/.test(origin));
const HALF_DAY = 12 * 3600_000;
const isWide = matchMedia("(min-width: 50.01rem)");
const isPhone = matchMedia("(pointer: coarse)").matches;

let notes = [];
let note = null; // the one on the page: { id, doc, title, text, made, changed, call }
let call = null; // the call that goes on beside us
let alap = null; // tells Alap something

// The page comes only when its letters are here, so nothing jumps. The logo moves until then. On slow internet we do
// not wait for ever: then the letters change when they come. `text` is for letters that need a font of their own.
const LONGEST = 1500;
const enough = new Promise((done) => setTimeout(done, LONGEST));
const loadFont = (font, text) => document.fonts.load(`1rem "${font}"`, text).catch((error) => console.warn(error));
const lettersFor = (text) => Promise.race([enough, Promise.all([
  loadFont("DM Sans Variable"), loadFont("Annie Use Your Telescope"), text && loadFont("Kalam", text),
])]);
lettersFor();

function show(page) {
  document.body.dataset.page = page;
}
function view(name) {
  document.body.dataset.view = name;
  if (name === "list") drawList();
}

// ---------- dark mode ----------

const deviceIsDark = matchMedia("(prefers-color-scheme: dark)");
function drawTheme(theme = localStorage.theme ?? (deviceIsDark.matches ? "dark" : "light")) {
  document.documentElement.dataset.theme = theme;
  document.querySelector("meta[name=theme-color]").content = theme === "dark" ? "#0e1214" : "#edf1f2";
  const label = theme === "dark" ? "Light mode" : "Dark mode";
  $("theme").querySelector("use").setAttribute("href", theme === "dark" ? "#i-sun" : "#i-moon");
  $("theme").ariaLabel = $("theme").title = label;
}
$("theme").onclick = () => {
  localStorage.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  drawTheme();
};
if (!inCall) {
  deviceIsDark.onchange = () => drawTheme();
  drawTheme();
}

// ---------- the list ----------

const startOf = (at) => new Date(at).setHours(0, 0, 0, 0);
const daysAgo = (at) => Math.round((startOf(Date.now()) - startOf(at)) / 86_400_000);
function groupOf(at) {
  const days = daysAgo(at);
  const day = new Date(at);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days <= 7 ? "Previous 7 days" : days <= 30 ? "Previous 30 days"
    : day.getFullYear() === new Date().getFullYear() ? day.toLocaleDateString("en-US", { month: "long" }) : String(day.getFullYear());
}
function whenShort(at) {
  const days = daysAgo(at);
  return days <= 1 ? new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : new Date(at).toLocaleDateString("en-US", days <= 7 ? { weekday: "long" } : { month: "short", day: "numeric", year: "numeric" });
}
const whenLong = (at) => `${new Date(at).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" })} at ${new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
const list = (names) => names.join(", ").replace(/, ([^,]*)$/, " and $1");
const callOf = ({ call }) => (call ? (call.names.length ? `Call with ${list(call.names)}` : "Video call") : "");

const aboutOf = (one) => [callOf(one), whenLong(one.made)].filter(Boolean).join(" \u2022 ");

function drawList() {
  const words = $("find").value.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text) => words.every((word) => text.toLowerCase().includes(word));
  const found = notes.filter((one) => has(`${one.text} ${callOf(one)}`));
  const groups = new Map();
  for (const one of found) {
    const group = groupOf(one.changed);
    groups.set(group, [...(groups.get(group) ?? []), one]);
  }
  $("list").replaceChildren(...[...groups].flatMap(([name, some]) => {
    const all = document.createElement("ul");
    all.append(...some.map((one) => {
      const row = $("note").content.cloneNode(true).firstElementChild;
      const lines = one.text.split("\n");
      const hit = words.length && lines.slice(1).find((line) => words.some((word) => line.toLowerCase().includes(word)));
      row.querySelector("strong").textContent = one.title;
      row.querySelector("time").textContent = whenShort(one.changed);
      row.querySelector("time + span").textContent = hit || callOf(one) || lines[1] || "";
      row.ariaCurrent = String(one.id === note?.id);
      row.querySelector("button").onclick = () => open(one);
      return row;
    }));
    return [Object.assign(document.createElement("h2"), { textContent: name }), all];
  }));
  $("nothing").hidden = found.length > 0;
  $("nothing").textContent = words.length ? "No notes found." : "No notes yet. Press the plus to write one.";
}
$("find").oninput = drawList;
$("find").onkeydown = ({ key }) => {
  if (key !== "Escape" || !$("find").value) return;
  $("find").value = "";
  drawList();
};

async function load() {
  notes = await store.list();
  drawList();
}

// ---------- the page ----------

const fresh = () => ({ id: crypto.randomUUID(), doc: EMPTY, title: "", text: "", made: Date.now(), changed: Date.now(), call: call && { ...call } });

function open(next, focus = !isPhone) {
  flush();
  note = next;
  ask(false);
  toggleStyles(false);
  rebuild(next.doc);
  drawPage();
  view("page");
  $("paper").scrollTop = 0;
  drawList();
  if (focus) {
    // Not the "focus" command: it waits for the next picture, and quick words would go to the wrong place.
    editor.commands.setTextSelection(editor.state.doc.content.size);
    editor.view.focus();
  }
}

function drawPage() {
  if (!note) return;
  $("date").textContent = aboutOf(note);
  $("save").disabled = $("save-too").disabled = $("delete").disabled = !note.text;
  $("over").hidden = !(isOver && note.text && $("ask").hidden);
  $("state").hidden = !$("over").hidden || !$("ask").hidden;
  $("state").role = problem ? "alert" : null; // the rest changes too often to be read out
  $("state").textContent = problem ? problem
    : !store.canSave() ? "Not saved in this browser. Download it before you leave."
    : timer || waiting ? "Saving..."
    : note.text ? "Saved in this browser, only for you."
    : inCall ? "Only you see this, unless you share your whole screen." : "Only you can read this.";
}

// The editor starts anew for each note, so undo never brings back words of another one.
let editor = null;
function rebuild(doc) {
  editor?.destroy();
  editor = makeEditor($("editor"), doc, { changed: typed, moved: drawStyles });
  drawStyles();
}

let timer = 0;
let problem = "";
let waiting = 0; // how many are being saved right now
let saving = Promise.resolve(); // one after the other, so the newest is always the last

function typed() {
  const doc = editor.getJSON();
  const lines = linesOf(doc);
  note = { ...note, doc, title: lines[0] ?? "", text: lines.join("\n"), changed: Date.now() };
  notes = [...(note.text ? [note] : []), ...notes.filter(({ id }) => id !== note.id)];
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
  drawPage();
  drawList();
  tellAlap();
}

function flush() {
  if (!timer) return saving;
  clearTimeout(timer);
  timer = 0;
  const now = note;
  // The key is taken at once, as someone may log out right after this.
  const work = now.text ? store.save(now) : store.remove(now.id);
  waiting += 1;
  saving = Promise.allSettled([saving, work]).then(([, { reason }]) => {
    waiting -= 1;
    if (reason) console.warn("Could not save", reason);
    problem = reason ? "Could not save. Download it before you leave." : "";
    drawPage();
    tellAlap();
  });
  return saving;
}
document.addEventListener("visibilitychange", () => document.hidden && flush());
addEventListener("pagehide", flush);

// The same note may be open in a call and in another tab. What you write last is what counts.
store.onOthers(async (id) => {
  await load().catch((error) => console.warn(error));
  if (id !== note?.id || timer) return;
  const newer = notes.find((one) => one.id === id);
  if (!newer) return note.text && startNew(false);
  if (newer.changed <= note.changed) return;
  note = newer;
  editor.chain().setMeta("addToHistory", false).setContent(newer.doc, { emitUpdate: false }).run();
  drawPage();
});

function startNew(focus = true) {
  open(fresh(), focus);
}
$("new").onclick = () => startNew();
$("back").onclick = () => { flush(); view("list"); };
// A click on the empty paper goes to the last line.
$("paper").onmousedown = (event) => {
  if (event.target.closest(".tiptap > *, #date") || !event.target.closest("#paper")) return;
  if (event.target.classList.contains("tiptap") && event.offsetY < editor.view.dom.lastElementChild?.offsetTop) return;
  event.preventDefault();
  editor.commands.focus("end");
};

// ---------- the format menu ----------

let color = COLORS.includes(localStorage.color) ? localStorage.color : COLORS[0];
let active = 0;
const kinds = [...$("kinds").children];

$("colors").append(...COLORS.map((name) => {
  const button = Object.assign(document.createElement("button"), { className: "circle", ariaLabel: name[0].toUpperCase() + name.slice(1) });
  button.dataset.ink = name;
  button.append(Object.assign(document.createElement("span"), { className: "dot" }));
  button.onclick = () => {
    color = localStorage.color = name;
    editor.chain().focus().setHighlight({ color }).run();
    toggleColors(false);
    drawStyles();
  };
  return button;
}));

function drawStyles() {
  if (!editor) return;
  $("checks").ariaPressed = String(editor.isActive("taskList"));
  if ($("styles").hidden) return;
  for (const button of document.querySelectorAll("[data-mark]")) button.ariaPressed = String(editor.isActive(button.dataset.mark));
  $("mark").ariaPressed = String(editor.isActive("highlight"));
  $("color").dataset.ink = color;
  for (const button of $("colors").children) button.ariaPressed = String(button.dataset.ink === color);
  kinds.forEach((kind, n) => {
    kind.ariaSelected = String(STYLES[kind.dataset.style].is(editor));
    kind.classList.toggle("active", n === active);
  });
  $("kinds").setAttribute("aria-activedescendant", kinds[active].id);
}

function toggleColors(open) {
  $("colors").hidden = !open;
  $("color").ariaExpanded = String(open);
}
function toggleStyles(open) {
  $("styles").hidden = !open;
  $("format").ariaExpanded = String(open);
  toggleColors(false);
  if (!open || !editor) return;
  active = Math.max(0, kinds.findIndex((kind) => STYLES[kind.dataset.style].is(editor)));
  drawStyles();
}
$("format").onclick = () => toggleStyles($("styles").hidden);
$("color").onclick = () => toggleColors($("colors").hidden);
$("mark").onclick = () => editor.chain().focus().toggleHighlight({ color }).run();
$("checks").onclick = () => toggleChecks(editor);
for (const button of document.querySelectorAll("[data-mark]")) button.onclick = () => editor.chain().focus().toggleMark(button.dataset.mark).run();
// A press on a button must not take the marked words away.
for (const part of ["styles", "format", "checks"]) $(part).onmousedown = (event) => event.preventDefault();

function choose(n) {
  active = n;
  STYLES[kinds[n].dataset.style].set(editor);
  toggleStyles(false);
}
$("kinds").onclick = ({ target }) => target.closest("li") && choose(kinds.indexOf(target.closest("li")));
$("kinds").onpointermove = ({ target }) => {
  const n = kinds.indexOf(target.closest("li"));
  if (n >= 0 && n !== active) { active = n; drawStyles(); }
};
$("kinds").onkeydown = (event) => {
  const last = kinds.length - 1;
  const to = { ArrowDown: Math.min(last, active + 1), ArrowUp: Math.max(0, active - 1), Home: 0, End: last }[event.key];
  if (to !== undefined) { active = to; drawStyles(); }
  else if (event.key === "Enter" || event.key === " ") choose(active);
  else return;
  event.preventDefault();
};
document.addEventListener("pointerdown", ({ target }) => target.closest("#styles, #format") || toggleStyles(false));
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!$("styles").hidden) {
    toggleStyles(false);
    editor.commands.focus();
  } else if (inCall && !event.defaultPrevented && event.target !== $("find")) close();
});

// ---------- the PDF, and deleting ----------

$("save").onclick = $("save-too").onclick = async ({ currentTarget }) => {
  const mine = note;
  currentTarget.disabled = true;
  try {
    const { makePdf } = await import("./pdf.js");
    const url = URL.createObjectURL(await makePdf({ doc: mine.doc, about: aboutOf(mine) }));
    const name = mine.title.replace(/[^\p{L}\p{M}\p{N} _.-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/^\.+/, "") || "Note";
    Object.assign(document.createElement("a"), { href: url, download: `${name}.pdf` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    drawPage();
  } catch (error) {
    console.warn(error);
    drawPage();
    $("state").hidden = false;
    $("state").textContent = "Could not make the PDF. Please try again.";
  }
};

// The first click only asks.
function ask(yes) {
  $("ask").hidden = !yes;
  drawPage();
}
$("delete").onclick = () => { ask(true); $("keep").focus(); };
$("keep").onclick = () => { ask(false); $("delete").focus(); };
$("gone").onclick = async () => {
  clearTimeout(timer);
  timer = 0;
  const { id } = note;
  notes = notes.filter((one) => one.id !== id);
  if (!isWide.matches || !notes.length) {
    startNew(false);
    if (!call) view("list");
  } else open(notes[0], false);
  await saving; // what was on its way comes first
  await store.remove(id).catch((error) => console.warn(error));
};

// ---------- at the side of a call ----------
//
// Alap tells us which call it is, and gives us the key for your notes. We tell it only if something could not be saved,
// because then it must not close the notes when the call ends.

let isOver = false;
const tellAlap = () => alap?.({ type: "written", unsaved: Boolean(note?.text && (problem || !store.canSave())) });
const close = () => { flush(); alap?.({ type: "close" }); };
for (const button of document.querySelectorAll("[data-close]")) button.onclick = close;

async function besideCall(message) {
  isOver = false;
  call = { room: message.room, names: message.names, at: message.at };
  store.start(message.account ?? null);
  drawTheme(message.theme);
  notes = await store.list().catch((error) => (console.warn(error), []));
  await lettersFor(notes.map(({ text }) => text).join(""));
  const old = notes.find((one) => one.call?.room === call.room && Date.now() - one.call.at < HALF_DAY);
  show("app");
  open(old ?? fresh());
  tellAlap();
}

// Alap makes the backup, and has the key for your notes anyway. It opens us in a frame that nobody sees. In Safari it
// also opens us in a tab, as a frame there has other notes than a tab.
async function forAlap({ type, account: who, notes, gone, back, close: isDone }, answer) {
  try {
    if (!who?.key || !who.owner) throw new Error("No key");
    let count = 0;
    if (type === "bring back") count = await store.bringBack(who, notes);
    if (type === "meet") {
      count = await store.bringBack(who, back ?? []);
      await store.meet(who, { notes, gone });
    }
    answer({ type: "backup", count, ...(type !== "bring back" && await store.everything(who)) });
    if (isDone && !inCall) setTimeout(() => window.close(), 300);
  } catch (error) {
    console.error(error);
    answer({ type: "backup", problem: true });
  }
}
const FOR_ALAP = ["read all", "bring back", "meet"];

function hear({ origin, source, data }) {
  if (source !== parent || !isAlap(origin)) return;
  alap = (message) => parent.postMessage(message, origin);
  if (data.type === "call") besideCall(data);
  else if (FOR_ALAP.includes(data.type)) forAlap(data, alap);
  else if (data.type === "theme") drawTheme(data.theme);
  else if (data.type === "focus" && !isPhone) editor?.commands.focus();
  else if (data.type === "names" && call) {
    call.names = data.names;
    if (note?.call?.room !== call.room) return;
    note = { ...note, call: { ...note.call, names: [...new Set([...note.call.names, ...data.names])] } };
    notes = notes.map((one) => (one.id === note.id ? note : one));
    if (note.text) timer ||= setTimeout(flush, 400);
    drawPage();
  } else if (data.type === "over") {
    call = null;
    isOver = true;
    flush();
    drawPage();
  } else if (data.type === "forget") {
    flush().then(() => alap({ type: "forgotten" }));
    store.forget();
    notes = [];
    note = null;
    editor?.destroy();
    editor = null;
    show("loading");
  }
}

// ---------- start ----------

async function begin() {
  await load();
  await lettersFor(notes.map(({ text }) => text).join(""));
  show("app");
  if (isWide.matches) open(notes[0] ?? fresh());
  else view("list");
}
isWide.onchange = () => {
  if (isWide.matches && document.body.dataset.page === "app" && !note) open(notes[0] ?? fresh(), false);
};

async function fail(error) {
  console.error(error);
  await lettersFor();
  show("login");
  $("login-problem").textContent = error.constructor === Error ? error.message : "Something went wrong. Please load this page again.";
}

$("google").onclick = () => account.login().catch(fail);
$("logout").onclick = async () => {
  await flush();
  account.logout();
};

if (inCall) {
  addEventListener("message", hear);
  parent.postMessage({ type: "ready" }, "*"); // says nothing about you, so everyone may hear it
} else if (window.opener) {
  const from = window.opener;
  addEventListener("message", ({ source, origin, data }) => {
    if (source === from && isAlap(origin) && FOR_ALAP.includes(data.type)) forAlap(data, (message) => from.postMessage(message, origin));
  });
  from.postMessage({ type: "ready" }, "*");
}

if (inCall) {
  // Alap tells us what to show.
} else if (import.meta.env.DEV && location.search === "?loading") {
  drawTheme(); // only to look at the loading screen
} else if (import.meta.env.DEV) {
  store.startHere();
  begin().catch(fail);
} else {
  account.onUser(async (user) => {
    await flush();
    store.forget();
    notes = [];
    note = null;
    $("editor").replaceChildren();
    editor?.destroy();
    editor = null;
    $("find").value = "";
    $("logout").hidden = !user;
    if (!user) {
      await lettersFor();
      return show("login");
    }
    show("loading");
    await store.openWith(await account.noteKey());
    await begin();
  }).catch(fail);
}
