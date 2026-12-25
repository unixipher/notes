// The notes. They stay in this browser and never go to a server.
//
// Each note is locked with a key that belongs to one account. Our server gives it only to someone who is logged in
// with that account, and this page never saves it. During a call, Alap hands over the same key.

const words = new TextEncoder();
const HERE = "here"; // while you develop on this computer, there is no login and no lock

let account = null; // { owner, key }
let kept = new Map(); // without an account, the notes live only in this page
let tell = () => {};
const others = new BroadcastChannel("notes"); // the same notes may be open in a call and in another tab

export const canSave = () => Boolean(account);
export const mine = () => account?.owner;

// The same steps as in recordings.js of Alap. Both must get the same key, or notes from a call do not open here.
export async function openWith(base) {
  const from = await crypto.subtle.importKey("raw", base, "HKDF", false, ["deriveKey", "deriveBits"]);
  const use = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: words.encode(`alap notes ${info}`) });
  const key = await crypto.subtle.deriveKey(use("lock"), from, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const mark = new Uint8Array(await crypto.subtle.deriveBits(use("owner"), from, 128));
  start({ key, owner: Array.from(mark, (byte) => byte.toString(16).padStart(2, "0")).join("") });
}
export const start = (next) => { account = next; kept = new Map(); };
export const startHere = () => start({ owner: HERE, key: null });
export const forget = () => start(null);

export function onOthers(heard) {
  tell = heard;
}
others.onmessage = ({ data }) => data.owner === account?.owner && tell(data.id);

let opened = null;
const database = () => (opened ??= new Promise((done, fail) => {
  const asked = indexedDB.open("sixsevenlabs notes", 1);
  asked.onupgradeneeded = () => asked.result.createObjectStore("notes", { keyPath: "id" }).createIndex("owner", "owner");
  asked.onsuccess = () => {
    asked.result.onversionchange = () => { asked.result.close(); opened = null; };
    done(asked.result);
  };
  asked.onerror = () => { opened = null; fail(asked.error); };
}));

async function change(who, id, work) {
  const all = (await database()).transaction("notes", "readwrite");
  await new Promise((done, fail) => {
    all.oncomplete = done;
    all.onerror = all.onabort = () => fail(all.error ?? new Error("Could not save"));
    work(all.objectStore("notes"));
  });
  others.postMessage({ owner: who.owner, id });
}

// The id is part of the lock, so nobody can put one note in the place of another.
async function lock({ key }, { id, ...rest }) {
  if (!key) return rest;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: words.encode(id) }, key, words.encode(JSON.stringify(rest)));
  return { iv, data };
}
async function unlock({ key }, { id, note }) {
  if (!key) return { ...note, id };
  const text = await crypto.subtle.decrypt({ name: "AES-GCM", iv: note.iv, additionalData: words.encode(id) }, key, note.data);
  return { ...JSON.parse(new TextDecoder().decode(text)), id };
}

// All notes of this account, the newest first. A note is { id, doc, title, text, made, changed, call }.
export async function list() {
  const who = account;
  const found = who ? await notesOf(who) : [...kept.values()];
  return who === account ? found.sort((a, b) => b.changed - a.changed) : [];
}
async function notesOf(who) {
  const notes = (await database()).transaction("notes").objectStore("notes").index("owner");
  const locked = await new Promise((done, fail) => {
    const asked = notes.getAll(who.owner);
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => fail(asked.error);
  });
  const found = await Promise.all(locked.map((one) => unlock(who, one).catch((error) => console.warn("Could not open a note", error))));
  return found.filter(Boolean);
}

export async function save(note, who = account) {
  if (!who) return kept.set(note.id, note);
  const locked = await lock(who, note);
  await change(who, note.id, (notes) => notes.put({ id: note.id, owner: who.owner, note: locked }));
}

export async function remove(id, who = account) {
  if (!who) return kept.delete(id);
  await change(who, id, (notes) => notes.delete(id));
  setDeleted(who, [...deleted(who), id]);
}

// ---------- for Alap ----------
//
// Alap makes the backup. It also carries notes between the two places where Safari keeps them: one for this app in its
// own tab, and another for this app in a frame of Alap. `who` is the account that Alap gives us.

// The ids of the notes that you deleted, so the backup and the other place can forget them too
function deleted(who) {
  try {
    return JSON.parse(localStorage[`deleted ${who.owner}`]) ?? [];
  } catch {
    return [];
  }
}
const setDeleted = (who, ids) => (localStorage[`deleted ${who.owner}`] = JSON.stringify([...new Set(ids)]));

export const everything = async (who) => ({ notes: await notesOf(who), gone: deleted(who) });

// A newer one that is here stays. Returns the ids of those that came.
async function take(who, notes) {
  const here = new Map((await notesOf(who)).map((note) => [note.id, note]));
  const wanted = notes.filter((note) => typeof note?.id === "string" && !(here.get(note.id)?.changed >= note.changed));
  for (const note of wanted) await save(note, who);
  return wanted.map(({ id }) => id);
}

// Notes from a backup. They come back even if you deleted them here. Returns how many came.
export async function bringBack(who, notes) {
  const back = await take(who, notes);
  setDeleted(who, deleted(who).filter((id) => !back.includes(id)));
  show(who, back);
  return back.length;
}

// What the other place has. After this, both have the same.
export async function meet(who, { notes, gone }) {
  const here = new Set((await notesOf(who)).map(({ id }) => id));
  const left = gone.filter((id) => here.has(id));
  for (const id of left) await remove(id, who);
  setDeleted(who, [...deleted(who), ...gone]);
  const without = new Set(deleted(who));
  show(who, [...left, ...await take(who, notes.filter((note) => !without.has(note?.id)))]);
}

// This page may show them already.
const show = (who, ids) => who.owner === account?.owner && ids.forEach((id) => tell(id));
