// Makes a PDF from a note, on this device. It looks like the page you wrote on.
//
// The normal letters of a PDF know only a few languages. So the browser draws each page as a picture, which works
// for every language, and the same words lie on it, invisible, so you can still search, select and copy them.

const PAGE = { width: 595, height: 842 }; // A4, in points
const LEFT = 42;
const RIGHT = PAGE.width - 42;
const LINE = 22; // from one line of the page to the next
const TOP = 80;
const BOTTOM = PAGE.height - 50;
const SHARP = 2.5; // pixels for each point
const HAND = '"Annie Use Your Telescope", "Kalam", "DM Sans Variable", system-ui, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const INK = "#1f2629";
const PALE = "#5d686d";
const MARKS = { purple: "#e6d3fa", pink: "#fbd3e2", orange: "#fddcc4", mint: "#c9f0dc", blue: "#cfe3fb" };
const bytes = new TextEncoder();

const letters = (text) => (Intl.Segmenter ? Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment) : [...text]);
const isRtl = (text) => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text);
// A PDF has its letters from left to right, as you see them. Readers turn Arabic and Hebrew around again.
const asSeen = (text) => [...text].reverse().join("").replace(/[\p{Script=Latin}\p{Nd}]+(?:[.,:/-][\p{Script=Latin}\p{Nd}]+)*/gu, (part) => [...part].reverse().join(""));

// ---------- from the note to lines ----------

const SIZES = { 1: 24, 2: 20, 3: 16.5 };

// Returns the paragraphs: { runs: [{ text, bold, italic, underline, strike, mark, mono }], size, indent, sign, quotes, done }
export function paragraphs(doc) {
  const found = [];
  const walk = (node, place) => {
    const all = node.content ?? [];
    if (["paragraph", "heading", "codeBlock"].includes(node.type)) {
      const level = node.type === "heading" ? node.attrs.level : 0;
      const mono = node.type === "codeBlock";
      let runs = [];
      const put = () => {
        found.push({ ...place, runs, size: mono ? 11 : SIZES[level] ?? 16.5, mono });
        runs = [];
        place = { ...place, sign: null }; // only the first line has one
      };
      for (const { type, text = "", marks = [] } of all) {
        const has = (name) => marks.find((mark) => mark.type === name);
        const style = {
          bold: Boolean(level || has("bold")), italic: Boolean(has("italic")), strike: Boolean(has("strike")), mono,
          underline: Boolean(has("underline") || has("link")), mark: has("highlight") && (has("highlight").attrs?.color ?? "purple"),
        };
        if (type === "hardBreak") put();
        else text.replace(/\t/g, "    ").split("\n").forEach((part, n) => {
          if (n) put();
          if (part) runs.push({ ...style, text: part });
        });
      }
      put();
      return;
    }
    const inner = { ...place };
    if (node.type === "blockquote") inner.quotes = [...place.quotes, place.indent], inner.indent += 14;
    all.forEach((child, n) => {
      if (!["listItem", "taskItem"].includes(child.type)) return walk(child, n ? { ...inner, sign: null } : inner);
      const sign = node.type === "orderedList" ? `${(node.attrs?.start ?? 1) + n}.`
        : node.type === "taskList" ? (child.attrs?.checked ? "done" : "open")
        : node.attrs?.dashed ? "–" : "•";
      walk(child, { ...inner, indent: inner.indent + 22, sign });
    });
  };
  walk(doc, { indent: 0, sign: null, quotes: [] });
  return found;
}

const fontOf = ({ bold, italic, mono }, size) => `${italic ? "italic " : ""}${bold ? 700 : 400} ${size}px ${mono ? MONO : HAND}`;

// Puts as many words on each line as fit. A longer word, or a language without spaces, breaks anywhere.
function wrap(pen, { runs, size }, room) {
  const lines = [[]];
  let used = 0;
  const widthOf = (parts) => parts.reduce((sum, part) => ((pen.font = fontOf(part, size)), sum + pen.measureText(part.text).width), 0);
  const put = (parts, width) => {
    lines.at(-1).push(...parts);
    used += width;
  };
  const next = () => { lines.push([]); used = 0; };
  let word = [];
  const endWord = () => {
    if (!word.length) return;
    const width = widthOf(word);
    if (used && used + width > room) next();
    if (width <= room) put(word, width);
    else for (const part of word) for (const letter of letters(part.text)) {
      const one = { ...part, text: letter };
      const wide = widthOf([one]);
      if (used && used + wide > room) next();
      put([one], wide);
    }
    word = [];
  };
  for (const run of runs) {
    for (const text of run.text.match(/\s+|\S+/g) ?? []) {
      const part = { ...run, text };
      if (text.trim()) {
        word.push(part);
        continue;
      }
      endWord();
      const width = widthOf([part]);
      if (used + width > room) next(); // the space is the end of the line
      else if (used || lines.length === 1) put([part], width);
    }
  }
  endWord();
  // Neighbours that look the same are one piece again
  const look = ({ text, ...style }) => JSON.stringify(style);
  return lines.map((line) => line.reduce((all, part) => {
    if (all.length && look(all.at(-1)) === look(part)) all[all.length - 1] = { ...part, text: all.at(-1).text + part.text };
    else all.push(part);
    return all;
  }, []));
}

// Returns pages of { y, x, room, parts, size, sign, quotes, rtl }. `y` is where the letters stand.
function layOut(pen, doc) {
  const pages = [[]];
  let y = TOP + LINE;
  for (const paragraph of paragraphs(doc)) {
    const rtl = isRtl(paragraph.runs.map(({ text }) => text).join(""));
    const x = LEFT + paragraph.indent;
    wrap(pen, paragraph, RIGHT - x).forEach((parts, n) => {
      if (y > BOTTOM) {
        pages.push([]);
        y = TOP + LINE;
      }
      pages.at(-1).push({ y, x, parts, rtl, size: paragraph.size, quotes: paragraph.quotes, sign: n ? null : paragraph.sign });
      y += LINE;
    });
  }
  return pages;
}

// ---------- drawing ----------

function drawPaper(pen) {
  pen.setTransform(SHARP, 0, 0, SHARP, 0, 0);
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, PAGE.width, PAGE.height);
  pen.lineWidth = 0.6;
}

// Draws one line, and gives each piece of text to `say`, for the invisible words.
function drawLine(pen, { y, x, parts, rtl, size, sign, quotes }, say) {
  pen.fillStyle = "#f0a27a";
  for (const at of quotes) pen.fillRect(LEFT + at, y - LINE + 6, 2, LINE);
  pen.direction = "ltr";
  if (sign === "open" || sign === "done") {
    pen.beginPath();
    pen.arc(x - 12, y - 4, 5.5, 0, 2 * Math.PI);
    pen.lineWidth = 1;
    pen.strokeStyle = pen.fillStyle = sign === "done" ? "#f05a00" : "#93a0a6";
    if (sign === "done") pen.fill();
    pen.stroke();
    if (sign === "done") {
      pen.strokeStyle = "#fff";
      pen.beginPath();
      pen.moveTo(x - 14.6, y - 3.9);
      pen.lineTo(x - 12.7, y - 2);
      pen.lineTo(x - 9.4, y - 6);
      pen.stroke();
    }
  } else if (sign) {
    pen.font = fontOf({}, 14);
    pen.fillStyle = INK;
    const width = pen.measureText(sign).width;
    pen.fillText(sign, x - 6 - width, y);
    say(sign, x - 6 - width, y, 14, width, false);
  }
  let at = rtl ? RIGHT : x;
  for (const part of parts) {
    pen.font = fontOf(part, size);
    const width = pen.measureText(part.text).width;
    const left = rtl ? at - width : at;
    if (part.mark) {
      pen.fillStyle = MARKS[part.mark] ?? MARKS.purple;
      pen.fillRect(left, y - size * 0.86, width, size * 1.16);
    }
    pen.fillStyle = sign === "done" ? PALE : INK;
    pen.direction = rtl ? "rtl" : "ltr";
    pen.textAlign = "left";
    pen.fillText(part.text, left, y);
    if (part.underline) pen.fillRect(left, y + 2, width, 0.9);
    if (part.strike) pen.fillRect(left, y - size * 0.3, width, 0.9);
    if (part.text.trim()) say(part.text, left, y, size, width, rtl);
    at = rtl ? left : left + width;
  }
}

export async function makePdf({ doc, about }) {
  const everything = about + JSON.stringify(doc);
  await Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 14px ${HAND}`, everything).catch(() => {})));
  const page = Object.assign(document.createElement("canvas"), { width: PAGE.width * SHARP, height: PAGE.height * SHARP });
  const pen = page.getContext("2d", { alpha: false });
  const pages = layOut(pen, doc);

  const parts = [];
  const places = []; // where each object starts
  let size = 0;
  const write = (part) => {
    const data = typeof part === "string" ? bytes.encode(part) : part;
    parts.push(data);
    size += data.length;
  };
  const object = (id, about, data) => {
    places[id] = size;
    if (!data) return write(`${id} 0 obj\n${about}\nendobj\n`);
    write(`${id} 0 obj\n<<${about}/Length ${data.length}>>\nstream\n`);
    write(data);
    write("\nendstream\nendobj\n");
  };

  // Every letter gets a number, and the file says which letter that is.
  const numbers = new Map();
  const hex = (n) => n.toString(16).padStart(4, "0");
  const numberOf = (letter) => {
    if (!numbers.has(letter)) numbers.set(letter, hex(numbers.size + 1));
    return numbers.get(letter);
  };

  write("%PDF-1.5\n%\u00e2\u00e3\n");
  const FIRST = 7; // 1 to 6 are for the whole file
  for (const [n, lines] of pages.entries()) {
    const hidden = [];
    const say = (text, x, y, size, width, rtl) => {
      const all = [...(rtl ? asSeen(text) : text)];
      const wide = (100 * width) / (all.length * size); // so the invisible words are as wide as the picture of them
      hidden.push(`${size} 0 0 ${size} ${x.toFixed(2)} ${(PAGE.height - y).toFixed(2)} Tm ${wide.toFixed(2)} Tz <${all.map(numberOf).join("")}> Tj`);
    };
    const small = (text, y) => {
      pen.font = `400 9px "DM Sans Variable", system-ui, sans-serif`;
      pen.fillStyle = PALE;
      pen.direction = "ltr";
      pen.textAlign = "left";
      pen.fillText(text, LEFT, y);
      say(text, LEFT, y, 9, pen.measureText(text).width, false);
    };
    drawPaper(pen);
    if (!n) small(about, 52);
    for (const line of lines) drawLine(pen, line, say);
    if (pages.length > 1) small(`${n + 1} / ${pages.length}`, PAGE.height - 22);
    const picture = await new Promise((done, fail) => page.toBlob((blob) => (blob ? done(blob) : fail(new Error("No picture"))), "image/jpeg", 0.9));
    const id = FIRST + n * 3;
    object(id, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE.width} ${PAGE.height}]/Contents ${id + 1} 0 R/Resources<</Font<</F 3 0 R>>/XObject<</P ${id + 2} 0 R>>>>>>`);
    object(id + 1, "", bytes.encode(`q ${PAGE.width} 0 0 ${PAGE.height} 0 0 cm /P Do Q\nBT /F 1 Tf 3 Tr\n${hidden.join("\n")}\nET`));
    object(id + 2, `/Type/XObject/Subtype/Image/Width ${page.width}/Height ${page.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, new Uint8Array(await picture.arrayBuffer()));
  }

  const utf16 = (text) => Array.from({ length: text.length }, (_, n) => hex(text.charCodeAt(n))).join("");
  const known = Array.from(numbers, ([letter, number]) => `<${number}> <${utf16(letter)}>`);
  const map = [];
  while (known.length) {
    const some = known.splice(0, 100); // the most that one block may have
    map.push(`${some.length} beginbfchar\n${some.join("\n")}\nendbfchar`);
  }
  object(1, "<</Type/Catalog/Pages 2 0 R>>");
  object(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, n) => `${FIRST + n * 3} 0 R`).join(" ")}]>>`);
  object(3, "<</Type/Font/Subtype/Type0/BaseFont/Helvetica/Encoding/Identity-H/DescendantFonts[4 0 R]/ToUnicode 6 0 R>>");
  object(4, "<</Type/Font/Subtype/CIDFontType2/BaseFont/Helvetica/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/DW 1000/FontDescriptor 5 0 R>>");
  object(5, "<</Type/FontDescriptor/FontName/Helvetica/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 900/Descent -200/CapHeight 700/StemV 80>>");
  object(6, "", bytes.encode(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo <</Registry(Adobe)/Ordering(UCS)/Supplement 0>> def\n/CMapName /Words def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${map.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`));
  const table = size;
  write(`xref\n0 ${places.length}\n0000000000 65535 f \n${places.slice(1).map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`);
  write(`trailer\n<</Size ${places.length}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`);
  page.width = page.height = 0; // Safari keeps the memory otherwise
  return new Blob(parts, { type: "application/pdf" });
}
