import GithubSlugger from "github-slugger";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export type LinkTarget =
  | { kind: "external"; url: string }
  | { kind: "anchor"; fragment: string }
  | { kind: "markdown"; path: string; fragment: string | null };

/** Classify before invoking native capabilities; native commands validate again. */
export function classifyLinkTarget(raw: string): LinkTarget {
  const href = raw.trim();
  if (!href || /[\u0000-\u001f\u007f]/.test(href)) throw new Error("This link has an invalid destination.");
  const windowsPath = /^[a-z]:[\\/]/i.test(href);
  const scheme = !windowsPath && /^([a-z][a-z\d+.-]*):/i.exec(href);
  if (scheme) {
    if (!/^(https?|mailto)$/i.test(scheme[1])) throw new Error("This link type is blocked. Only HTTP, HTTPS, mailto and Markdown documents can be opened.");
    const url = new URL(href);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.hostname) throw new Error("This web address is invalid.");
    if (url.protocol === "mailto:" && !url.pathname) throw new Error("This email address is invalid.");
    return { kind: "external", url: href };
  }
  const hash = href.indexOf("#");
  const fragment = hash < 0 ? null : decodeURIComponent(href.slice(hash + 1));
  if (hash === 0) return { kind: "anchor", fragment: fragment! };
  const path = decodeURIComponent(hash < 0 ? href : href.slice(0, hash));
  if (/[\u0000-\u001f\u007f]/.test(path) || !/\.(md|markdown)$/i.test(path)) {
    throw new Error("Only local Markdown files (.md and .markdown) can be opened.");
  }
  return { kind: "markdown", path, fragment };
}

/** Preserve Markdown paths when inserting a link, while retaining bare web host convenience. */
export function normalizeLinkUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || /^[#/.\\]/.test(value)
    || /\.(md|markdown)(?:#.*)?$/i.test(value)) return value;
  return `https://${value}`;
}

export function resolveVisualAnchor(doc: ProseMirrorNode, fragment: string): number | null {
  if (!fragment) return 1;
  const slugger = new GithubSlugger();
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return true;
    let text = "";
    node.descendants(child => {
      if (child.isText) text += child.text;
      else if (child.type.name === "image") text += child.attrs.alt ?? "";
    });
    if (slugger.slug(text) === fragment && found === null) found = pos + 1;
    return false;
  });
  return found;
}

type MarkdownNode = { type: string; value?: string; alt?: string | null; children?: MarkdownNode[]; position?: { start: { offset?: number } } };
const headingText = (node: MarkdownNode): string => node.type === "html" ? ""
  : node.type === "image" || node.type === "imageReference" ? node.alt ?? "" : node.value ?? node.children?.map(headingText).join("") ?? "";

export function resolveSourceAnchor(markdown: string, fragment: string): number | null {
  if (!fragment) return 0;
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown) as MarkdownNode;
  const slugger = new GithubSlugger();
  let found: number | null = null;
  const visit = (node: MarkdownNode) => {
    if (node.type === "heading" && slugger.slug(headingText(node)) === fragment && found === null) {
      found = node.position?.start.offset ?? null;
    }
    node.children?.forEach(visit);
  };
  visit(tree);
  return found;
}
