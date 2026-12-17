import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";

export interface SourceLink { from: number; to: number; href: string }
interface MarkdownNode {
  type: string;
  url?: string;
  identifier?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MarkdownNode[];
}
const parser = unified().use(remarkParse).use(remarkGfm);

/** Use the Markdown syntax tree so code, images and escaped examples stay text. */
export function sourceLinks(text: string): SourceLink[] {
  const tree = parser.parse(text) as MarkdownNode;
  const definitions = new Map<string, string>();
  const normalize = (id: string) => id.replace(/\s+/g, " ").trim().toLowerCase();
  const collect = (node: MarkdownNode) => {
    if (node.type === "definition" && node.identifier && node.url && !definitions.has(normalize(node.identifier))) {
      definitions.set(normalize(node.identifier), node.url);
    }
    node.children?.forEach(collect);
  };
  collect(tree);
  const links: SourceLink[] = [];
  const visit = (node: MarkdownNode) => {
    const href = node.type === "link" ? node.url : node.type === "linkReference" ? definitions.get(normalize(node.identifier ?? "")) : undefined;
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (href && from !== undefined && to !== undefined) links.push({ from, to, href });
    else node.children?.forEach(visit);
  };
  visit(tree);
  return links;
}

interface SourceLinkCache {
  text: string;
  links: SourceLink[];
  geometryKey: string;
  targets: { href: string; rect: DOMRect }[];
}
const hitCaches = new WeakMap<HTMLTextAreaElement, SourceLinkCache>();
let fontRevision = 0;
if (typeof document !== "undefined") document.fonts?.addEventListener("loadingdone", () => { fontRevision++; });

/** Parse lazily on pointer activity; reuse measurements until text/layout changes. */
export function sourceLinkAtPoint(node: HTMLTextAreaElement, x: number, y: number) {
  const bounds = node.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
  let cache = hitCaches.get(node);
  if (!cache || cache.text !== node.value) {
    cache = { text: node.value, links: sourceLinks(node.value), geometryKey: "", targets: [] };
    hitCaches.set(node, cache);
  }
  if (!cache.links.length) return null;
  const scale = bounds.width / node.offsetWidth;
  const style = getComputedStyle(node);
  const geometryKey = [bounds.x, bounds.y, bounds.width, bounds.height, scale, node.scrollLeft, node.scrollTop, fontRevision,
    style.font, style.lineHeight, style.letterSpacing, style.tabSize, style.padding, style.borderTopWidth].join("|");
  const hit = () => cache!.targets.find(({ rect }) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) ?? null;
  if (cache.geometryKey === geometryKey) return hit();
  // A measurement-only mirror preserves textarea tabs, proportional fonts and zoom.
  const mirror = document.createElement("div");
  Object.assign(mirror.style, {
    position: "fixed", left: `${bounds.left}px`, top: `${bounds.top}px`,
    visibility: "hidden", pointerEvents: "none", whiteSpace: "pre", margin: "0",
    font: style.font, letterSpacing: style.letterSpacing, tabSize: style.tabSize,
    padding: style.padding, border: `${style.borderTopWidth} solid transparent`,
    boxSizing: "border-box", transformOrigin: "top left", transform: `scale(${scale})`,
  });
  const content = document.createElement("div");
  content.style.transform = `translate(${-node.scrollLeft}px, ${-node.scrollTop}px)`;
  mirror.append(content);
  let offset = 0;
  const spans = cache.links.map(link => {
    content.append(document.createTextNode(node.value.slice(offset, link.from)));
    const span = document.createElement("span");
    span.textContent = node.value.slice(link.from, link.to);
    content.append(span);
    offset = link.to;
    return { link, span };
  });
  document.body.append(mirror);
  try {
    cache.targets = [];
    for (const { link, span } of spans) {
      for (const rect of span.getClientRects()) {
        cache.targets.push({ href: link.href, rect });
      }
    }
    cache.geometryKey = geometryKey;
    return hit();
  } finally { mirror.remove(); }
}
