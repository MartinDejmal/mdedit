import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { RELEASE_API, UPDATE_TIMEOUT_MS, releaseInfo } from "../services/updates";

type Release = ReturnType<typeof releaseInfo>;
type Result = { status: "idle" | "loading" | "error" } | { status: "success"; release: Release };

export default function UpdateChecker({ cs }: { cs: boolean }) {
  const [result, setResult] = useState<Result>({ status: "idle" });
  const [openError, setOpenError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);

  async function checkUpdates() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), UPDATE_TIMEOUT_MS);
    setResult({ status: "loading" });
    setOpenError(false);
    try {
      const response = await fetch(RELEASE_API, {
        signal: controller.signal,
        credentials: "omit",
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!response.ok) throw new Error("Release API unavailable");
      const release = releaseInfo(await response.json(), __APP_VERSION__);
      if (pending.current === controller) setResult({ status: "success", release });
    } catch {
      if (pending.current === controller) setResult({ status: "error" });
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) pending.current = null;
    }
  }

  async function openLink(event: React.MouseEvent<HTMLAnchorElement>, url: string) {
    if (!isTauri()) return;
    event.preventDefault();
    setOpenError(false);
    try { await invoke("open_release_page", { url }); }
    catch { setOpenError(true); }
  }

  return <section aria-label={cs ? "Aktualizace aplikace" : "Application updates"} aria-busy={result.status === "loading"}>
    <button type="button" disabled={result.status === "loading"} onClick={() => void checkUpdates()}>
      {result.status === "error" ? (cs ? "Zkusit znovu" : "Try again") : (cs ? "Zkontrolovat aktualizace…" : "Check for updates…")}
    </button>
    <div role="status" aria-live="polite">
      {result.status === "loading" && <p>{cs ? "Kontroluji aktualizace…" : "Checking for updates…"}</p>}
      {result.status === "success" && (result.release.available ? <>
        <p>{cs ? "Je dostupná nová verze:" : "A new version is available:"} {__APP_VERSION__} → {result.release.version}.</p>
        <details><summary>{cs ? "Poznámky k vydání" : "Release notes"}</summary>
          {result.release.notes ? <pre>{result.release.notes}</pre> : <p>{cs ? "Poznámky najdete na oficiální stránce vydání níže." : "See the official release page below for release notes."}</p>}
        </details>
        <p><a href={result.release.releaseUrl} target="_blank" rel="noopener noreferrer" onClick={event => void openLink(event, result.release.releaseUrl)}>{cs ? "Oficiální stránka vydání" : "Official release page"}</a></p>
      </> : <p>{cs ? "Máte aktuální verzi." : "No newer stable release is available."}</p>)}
    </div>
    {result.status === "error" && <p role="alert">{cs ? "Kontrolu se nepodařilo provést. Ověřte připojení a zkuste to znovu; služba může být dočasně nedostupná nebo omezovat počet požadavků." : "Could not check for updates. Check your connection and try again; the service may be temporarily unavailable or rate limited."}</p>}
    {openError && <p role="alert">{cs ? "Odkaz se nepodařilo otevřít. Zkuste to znovu nebo jej zkopírujte do prohlížeče." : "Could not open the link. Try again or copy it into your browser."}</p>}
  </section>;
}
