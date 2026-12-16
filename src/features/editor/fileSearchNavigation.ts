import { DOMParser, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import type { Schema } from "@tiptap/pm/model";
import type { FileSearchMatch } from "../../services/tauriBridge";
import { parseMarkdownToEditorContent } from "../../services/markdownService";
import { searchDocument } from "./search";

export interface SourceSearchSelection { from: number; to: number; text: string; request: number }

const equalFold = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** Validate the saved occurrence against current text, relocating only unique contextual matches. */
export function resolveFileSearchSource(text: string, match: FileSearchMatch): { from: number; to: number } | null {
  if (!match.value || match.end <= match.start || match.line < 1) return null;
  const lines = text.split("\n");
  const contextual = (line: string, from: number, to: number) => equalFold(line.slice(from, to), match.value)
    && equalFold(line.slice(Math.max(0, from - match.linePrefix.length), from), match.linePrefix)
    && equalFold(line.slice(to, to + match.lineSuffix.length), match.lineSuffix);
  const original = lines[match.line - 1]?.replace(/\r$/, "");
  if (original !== undefined && contextual(original, match.start, match.end)) {
    const offset = lines.slice(0, match.line - 1).reduce((sum, line) => sum + line.length + 1, 0);
    return { from: offset + match.start, to: offset + match.end };
  }
  const expression = new RegExp(match.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  let offset = 0;
  let found: { from: number; to: number } | null = null;
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    for (const candidate of line.matchAll(expression)) {
      const from = candidate.index!;
      const to = from + candidate[0].length;
      if (!contextual(line, from, to)) continue;
      if (found) return null;
      found = { from: offset + from, to: offset + to };
    }
    offset += rawLine.length + 1;
  }
  return found;
}

/** Parse a detached projection. A hidden target never becomes an unrelated visible match. */
export async function resolveFileSearchVisual(markdown: string, range: { from: number; to: number }, schema: Schema, current: ProseMirrorNode) {
  const marker = `mdeditsearch${crypto.randomUUID().replace(/-/g, "")}target`;
  const parsed = await parseMarkdownToEditorContent(markdown.slice(0, range.from) + marker + markdown.slice(range.to));
  const container = document.createElement("div");
  container.innerHTML = parsed.editorContent;
  const projection = DOMParser.fromSchema(schema).parse(container);
  const matches = searchDocument(projection, marker, false, true).matches;
  if (matches.length !== 1) return null;
  const candidate = matches[0];
  const value = markdown.slice(range.from, range.to);
  const restored = new Transform(projection).replaceWith(candidate.from, candidate.to, schema.text(value, projection.nodeAt(candidate.from)?.marks)).doc;
  if (!restored.eq(current)) return null;
  return { from: candidate.from, to: candidate.from + value.length };
}
