/** Shared utility helpers. */

/** Returns the filename portion of a file path, cross-platform. */
export function basename(filePath: string): string {
  return filePath.replace(/.*[\\/]/, "");
}

const cleanBranchPath = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");

export function isPathInBranch(path: string, source: string): boolean {
  const original = cleanBranchPath(path), base = cleanBranchPath(source);
  const windows = /^[a-z]:\//i.test(base) || base.startsWith("//");
  const comparable = windows ? original.toLowerCase() : original;
  const prefix = windows ? base.toLowerCase() : base;
  return comparable === prefix || comparable.startsWith(prefix + "/");
}

/** Remap a complete path branch; a sibling with a shared name prefix is untouched. */
export function remapPathBranch(path: string, source: string, target: string): string {
  if (!isPathInBranch(path, source)) return path;
  const suffix = cleanBranchPath(path).slice(cleanBranchPath(source).length);
  return target.replace(/[\\/]+$/, "") + (target.includes("\\") ? suffix.replace(/\//g, "\\") : suffix);
}

/** Parent of a POSIX, drive-letter or UNC path; filesystem roots stay put. */
export function parentDirectory(path: string): string {
  const separator = path.includes("\\") ? "\\" : "/";
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normalized) return "/";
  if (/^[A-Za-z]:$/.test(normalized)) return normalized + separator;
  if (normalized.startsWith("//") && normalized.slice(2).split("/").length <= 2) return normalized.replace(/\//g, separator);
  const index = normalized.lastIndexOf("/");
  const parent = index < 0 ? normalized : index === 0 ? "/" : normalized.slice(0, index);
  return (/^[A-Za-z]:$/.test(parent) ? parent + "/" : parent).replace(/\//g, separator);
}

export function validEntryName(name: string): boolean {
  return Boolean(name.trim()) && !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[. ]$/.test(name)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}
