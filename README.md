# Notes

A private notebook for https://notes.sixsevenlabs.in. It also opens at the side of a call in [Alap](https://alap.sixsevenlabs.in).

- Styles like in Apple Notes: title, heading, subheading, body, monostyled, three kinds of lists, quotes and checklists, and bold, italic, underline, strikethrough and highlights in five colors. Undo works for each note on its own.
- Every note can be downloaded as a PDF. The page makes it, no server is asked.
- Notes stay in the browser (IndexedDB), locked with a key for the account. They do not move to another browser or computer by themselves. If someone clears the data of the website, they are gone, unless they have a backup: Alap can save them, locked, in their own Google Drive.

## Start it

```bash
npm install
npm run dev
```

It opens at http://localhost:5190. There is no login on this address, and the notes there are not locked.

`npm test` builds the app and tries it in a browser. `npm run build` puts the website into `dist/`.

## How it fits together

- `src/main.js`: the page, the list, the format menu, and the talk with Alap
- `src/editor.js`: the editor (Tiptap) and the styles
- `src/store.js`: saving and locking
- `src/pdf.js`: the PDF
- `src/login.js`: the login with Clerk, the same as in Alap

The website is only files, but its address must also pass `/settings.json` and `/recording-key` on to the server of Alap. The key for the notes comes from `RECORDING_SECRET` there: if that changes, nobody can open their notes again.

In a call, Alap shows this app in a frame and sends it the call and the key with `postMessage`. The names of the keys (`alap notes lock`, `alap notes owner`) must be the same in `src/store.js` here and in `web/recordings.js` there. Only Alap may show this app in a frame, so the server must send `Content-Security-Policy: frame-ancestors 'self' https://alap.sixsevenlabs.in`.
