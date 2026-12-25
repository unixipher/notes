// The page you write on. Tiptap does the typing, and this file says what a note can have in it.

import { Editor, Extension } from "@tiptap/core";
import CodeBlock from "@tiptap/extension-code-block";
import Highlight from "@tiptap/extension-highlight";
import { BulletList, TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";

export const COLORS = ["purple", "pink", "orange", "mint", "blue"];

const Bullets = BulletList.extend({
  addAttributes: () => ({
    dashed: { default: false, parseHTML: (list) => list.classList.contains("dashed"), renderHTML: ({ dashed }) => (dashed ? { class: "dashed" } : {}) },
  }),
});
// Each line is a block of its own, so changing the style of one line leaves the others alone.
const Mono = CodeBlock.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Enter: ({ editor }) => {
        if (!editor.isActive("codeBlock")) return false;
        if (!editor.state.selection.$from.parent.textContent) return editor.commands.setParagraph();
        return editor.chain().splitBlock().setNode("codeBlock").run();
      },
    };
  },
});
const Marker = Highlight.extend({
  addAttributes: () => ({
    color: {
      default: COLORS[0],
      parseHTML: (mark) => (COLORS.includes(mark.dataset.color) ? mark.dataset.color : COLORS[0]),
      renderHTML: ({ color }) => ({ "data-color": color }),
    },
  }),
}).configure({ multicolor: false });

// After a title or a heading comes normal text. In a new note, the first line is the title.
export const EMPTY = { type: "doc", content: [{ type: "heading", attrs: { level: 1 } }] };

export function makeEditor(element, doc, { changed, moved }) {
  return new Editor({
    element,
    content: doc,
    textDirection: "auto", // each line starts where its language starts
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] }, bulletList: false, codeBlock: false, horizontalRule: false, code: false,
        trailingNode: { notAfter: ["paragraph", "heading", "bulletList", "orderedList", "taskList"] }, // the others need a line below, to get out
        link: { openOnClick: true, autolink: true, protocols: [], HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } },
      }),
      Bullets, Mono, TaskList, TaskItem.configure({ nested: true }), Marker,
      Placeholder.configure({ placeholder: ({ editor }) => (editor.isEmpty ? "Write here" : ""), showOnlyCurrent: false }),
      Extension.create({ name: "checklist", addKeyboardShortcuts: () => ({ "Mod-Shift-l": ({ editor }) => editor.commands.toggleTaskList() }) }),
    ],
    editorProps: { attributes: { "aria-label": "Note", role: "textbox", "aria-multiline": "true", spellcheck: "true" } },
    onUpdate: changed,
    onTransaction: moved,
  });
}

const bullets = (dashed) => ({
  is: (editor) => editor.isActive("bulletList", { dashed }),
  set: (editor) => {
    if (editor.isActive("bulletList", { dashed: !dashed })) return editor.chain().focus().updateAttributes("bulletList", { dashed }).run();
    if (editor.isActive("bulletList")) return plain(editor).run();
    plain(editor).wrapInList("bulletList", { dashed }).run(); // unlike "toggle", this never joins a list with other signs above it
  },
});
const heading = (level) => ({
  is: (editor) => editor.isActive("heading", { level }),
  set: (editor) => plain(editor).setHeading({ level }).run(),
});
// A line is one thing at a time, so it first becomes normal text.
function plain(editor, except) {
  const next = editor.chain().focus();
  return ["bulletList", "orderedList", "taskList", "blockquote"].includes(except) && editor.isActive(except) ? next : next.clearNodes();
}

export const STYLES = {
  title: heading(1),
  heading: heading(2),
  subheading: heading(3),
  body: { is: (editor) => !Object.entries(STYLES).some(([name, style]) => name !== "body" && style.is(editor)) && !editor.isActive("taskList"), set: (editor) => plain(editor).setParagraph().run() },
  mono: { is: (editor) => editor.isActive("codeBlock"), set: (editor) => plain(editor).setCodeBlock().run() },
  bullets: bullets(false),
  dashes: bullets(true),
  numbers: { is: (editor) => editor.isActive("orderedList"), set: (editor) => plain(editor, "orderedList").toggleOrderedList().run() },
  quote: { is: (editor) => editor.isActive("blockquote"), set: (editor) => plain(editor, "blockquote").toggleBlockquote().run() },
};
export const toggleChecks = (editor) => plain(editor, "taskList").toggleTaskList().run();

// The lines of a note as plain text, for the list and the search
export function linesOf(doc) {
  const lines = [];
  const walk = (node) => {
    if (!node.content?.some(({ type }) => type === "text")) return node.content?.forEach(walk);
    lines.push(...node.content.map(({ type, text }) => (type === "hardBreak" ? "\n" : text ?? "")).join("").split("\n"));
  };
  walk(doc);
  return lines.map((line) => line.trim()).filter(Boolean);
}
