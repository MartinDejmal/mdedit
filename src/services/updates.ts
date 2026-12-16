export const RELEASE_API = "https://api.github.com/repos/MartinDejmal/mdedit/releases/latest";
export const UPDATE_TIMEOUT_MS = 15_000;

export function stableVersion(value: string): bigint[] {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match) throw new Error("Invalid stable version");
  return match.slice(1).map(part => BigInt(part));
}

export function releaseInfo(data: unknown, installed: string) {
  if (!data || typeof data !== "object") throw new Error("Invalid release");
  const { tag_name: tag, draft, prerelease, body } = data as Record<string, unknown>;
  if (typeof tag !== "string" || draft !== false || prerelease !== false) throw new Error("Invalid stable release");
  const latest = stableVersion(tag), current = stableVersion(installed);
  const difference = latest.findIndex((part, index) => part !== current[index]);
  const version = tag.replace(/^v/, "");
  return {
    available: difference >= 0 && latest[difference] > current[difference],
    version,
    // Construct official URLs from a validated tag; never open arbitrary API URLs.
    releaseUrl: `https://github.com/MartinDejmal/mdedit/releases/tag/${tag}`,
    notes: typeof body === "string" ? body.trim() : "",
  };
}
