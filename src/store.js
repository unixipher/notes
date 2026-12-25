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
  let found = [...kept.values()];
  if (who) {
    const notes = (await database()).transaction("notes").objectStore("notes").index("owner");
    const locked = await new Promise((done, fail) => {
      const asked = notes.getAll(who.owner);
      asked.onsuccess = () => done(asked.result);
      asked.onerror = () => fail(asked.error);
    });
    found = await Promise.all(locked.map((one) => unlock(who, one).catch((error) => console.warn("Could not open a note", error))));
  }
  return who === account ? found.filter(Boolean).sort((a, b) => b.changed - a.changed) : [];
}

export async function save(note) {
  const who = account;
  if (!who) return kept.set(note.id, note);
  const locked = await lock(who, note);
  await change(who, note.id, (notes) => notes.put({ id: note.id, owner: who.owner, note: locked }));
}

export async function remove(id) {
  const who = account;
  if (!who) return kept.delete(id);
  await change(who, id, (notes) => notes.delete(id));
  localStorage[`deleted ${who.owner}`] = JSON.stringify([...new Set([...deleted(), id])]);
}

// ---------- for the backup of Alap ----------

// The ids of the notes that you deleted, so the backup can forget them too
export function deleted() {
  try {
    return JSON.parse(localStorage[`deleted ${account.owner}`]) ?? [];
  } catch {
    return [];
  }
}

// Notes from a backup. A newer one that is here stays. Returns how many came.
export async function bringBack(notes) {
  const here = new Map((await list()).map((note) => [note.id, note]));
  const wanted = notes.filter((note) => typeof note?.id === "string" && !(here.get(note.id)?.changed >= note.changed));
  for (const note of wanted) await save(note);
  const back = new Set(wanted.map(({ id }) => id));
  localStorage[`deleted ${account.owner}`] = JSON.stringify(deleted().filter((id) => !back.has(id)));
  return wanted.length;
}
