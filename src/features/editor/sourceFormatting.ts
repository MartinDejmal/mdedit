export interface SourceEdit {
  text: string;
  start: number;
  end: number;
}

function starRun(text: string, offset: number, direction: -1 | 1): number {
  const start = offset;
  let count = 0;
  while (text[offset] === "*") {
    count++;
    offset += direction;
  }
  let escapeOffset = direction === -1 ? offset : start - 1;
  let escapes = 0;
  while (text[escapeOffset--] === "\\") escapes++;
  if (escapes % 2) return 0;
  return count;
}

function containsMark(count: number, width: 1 | 2): boolean {
  return count === width || count === 3;
}

/** Toggle only the requested mark, retaining the selection and other marks. */
export function toggleSourceMark(text: string, start: number, end: number, width: 1 | 2): SourceEdit {
  const marker = "*".repeat(width);
  const before = starRun(text, start - 1, -1);
  const after = starRun(text, end, 1);
  if (before === after && containsMark(before, width)) {
    return {
      text: text.slice(0, start - width) + text.slice(start, end) + text.slice(end + width),
      start: start - width,
      end: end - width,
    };
  }

  // Also accept a manually selected complete marked span. A run of three
  // stars contains both marks; removing one leaves the other intact.
  const selected = text.slice(start, end);
  const leading = starRun(selected, 0, 1);
  const trailing = starRun(selected, selected.length - 1, -1);
  if (leading === trailing && leading * 2 <= selected.length && containsMark(leading, width)) {
    return {
      text: text.slice(0, start) + selected.slice(width, -width) + text.slice(end),
      start,
      end: end - width * 2,
    };
  }

  return {
    text: text.slice(0, start) + marker + selected + marker + text.slice(end),
    start: start + width,
    end: end + width,
  };
}

function escapeLinkLabel(value: string): string {
  return value.replace(/[\\`*_\[\]|<>~&]/g, "\\$&");
}

export function insertSourceLink(text: string, start: number, end: number, url: string): SourceEdit {
  const label = escapeLinkLabel(text.slice(start, end) || url);
  // Escape destination delimiters without changing literal URL parentheses.
  // Whitespace must be encoded to avoid ending the URL or introducing a title.
  const destination = url.replace(/[\\()<>]/g, "\\$&")
    .replace(/\s/gu, character => encodeURIComponent(character));
  const link = `[${label}](${destination})`;
  return {
    text: text.slice(0, start) + link + text.slice(end),
    start: start + 1,
    end: start + 1 + label.length,
  };
}
