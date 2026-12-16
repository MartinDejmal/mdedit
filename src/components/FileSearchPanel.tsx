import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Search, X } from "lucide-react";
import * as bridge from "../services/tauriBridge";
import type { FileSearchEvent, FileSearchMatch } from "../services/tauriBridge";
import { basename } from "../lib/utils";
import "./fileSearch.css";

interface Props {
  root: string;
  open: boolean;
  visible: boolean;
  refreshVersion?: number;
  onClose: () => void;
  onResultsVisible: (visible: boolean) => void;
  onOpenResult: (match: FileSearchMatch, shiftKey?: boolean) => Promise<void>;
  onChooseFolder: () => void;
}

function FileSearchPanel({ root, open, visible, refreshVersion, onClose, onResultsVisible, onOpenResult, onChooseFolder }: Props) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<FileSearchMatch[]>([]);
  const [progress, setProgress] = useState<FileSearchEvent | null>(null);
  const [running, setRunning] = useState(false);
  const [stale, setStale] = useState(false);
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const activeJob = useRef<string | null>(null);
  const hasResults = useRef(false);
  const stop = (keepResults = true) => {
    const id = activeJob.current;
    activeJob.current = null;
    if (id) {
      void bridge.cancelFileSearch(id).catch(() => undefined);
      if (keepResults) setProgress(value => value ? { ...value, type: "done", status: "cancelled" } : null);
    }
    setRunning(false);
  };
  useEffect(() => () => {
    const id = activeJob.current;
    activeJob.current = null;
    if (id) void bridge.cancelFileSearch(id).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (open && visible) inputRef.current?.focus();
    else stop();
  }, [open, visible]);
  useEffect(() => { if (hasResults.current) setStale(true); }, [refreshVersion]);
  const resultsVisible = open && query.trim().length > 0 && progress !== null;
  useEffect(() => { onResultsVisible(resultsVisible); }, [resultsVisible, onResultsVisible]);
  const run = async () => {
    if (!query.trim()) return;
    stop(false);
    const jobId = crypto.randomUUID();
    activeJob.current = jobId;
    hasResults.current = true;
    setMatches([]); setUnavailable(new Set()); setCollapsed(new Set()); setStale(false); setRunning(true);
    setProgress({ type: "progress", jobId, scannedFiles: 0, matchedFiles: 0, skippedFiles: 0, skippedDirectories: 0 });
    try {
      await bridge.startFileSearch(jobId, root, query, event => {
        if (activeJob.current !== jobId || event.jobId !== jobId) return;
        if (event.matches?.length) setMatches(current => [...current, ...event.matches!].slice(0, 500));
        setProgress(event);
        if (event.type === "done") { activeJob.current = null; setRunning(false); }
      });
    } catch (cause) {
      if (activeJob.current !== jobId) return;
      activeJob.current = null; setRunning(false);
      setProgress(current => ({ ...current!, type: "done", status: "error", error: String(cause) }));
    }
  };
  const clear = () => {
    stop(false); setQuery(""); setMatches([]); setProgress(null); setStale(false); hasResults.current = false;
    inputRef.current?.focus();
  };
  const groups = useMemo(() => {
    const result = new Map<string, FileSearchMatch[]>();
    for (const match of matches) {
      const group = result.get(match.relativePath);
      if (group) group.push(match); else result.set(match.relativePath, [match]);
    }
    for (const group of result.values()) group.sort((a, b) => a.line - b.line || a.start - b.start);
    return result;
  }, [matches]);
  const skipped = (progress?.skippedFiles ?? 0) + (progress?.skippedDirectories ?? 0);
  const openMatch = async (match: FileSearchMatch, shiftKey: boolean) => {
    try { await onOpenResult(match, shiftKey); }
    catch { setUnavailable(current => new Set([...current, match.path])); }
  };
  const focusMatches = () => panelRef.current?.querySelector<HTMLButtonElement>(".file-search-match")?.focus();
  return <section ref={panelRef} className="file-search-panel" aria-label="Search in files" hidden={!open} onKeyDown={event => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (running) stop(); else onClose();
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && (event.target as HTMLElement).classList.contains("file-search-match")) {
      event.preventDefault();
      const buttons = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>(".file-search-match") ?? []);
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    }
  }}>
    <form onSubmit={event => { event.preventDefault(); void run(); }}>
      <label htmlFor="file-search-input">Search saved Markdown files</label>
      <div className="file-search-input-row">
        <input ref={inputRef} id="file-search-input" type="text" value={query} autoComplete="off" spellCheck={false} onChange={event => {
          stop(false); setQuery(event.target.value); setMatches([]); setProgress(null); setStale(false); hasResults.current = false;
        }} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); focusMatches(); } }} />
        <button type="submit" disabled={!query.trim()} aria-label={progress ? "Search again" : "Search"} title={progress ? "Search again" : "Search"}><Search size={16} /></button>
        <button type="button" onClick={clear} aria-label="Clear file search" title="Clear file search" disabled={!query}><X size={16} /></button>
      </div>
      <p className="file-search-scope">Saved Markdown files · including subfolders<br /><strong title={root} tabIndex={0}>{basename(root) || root}</strong></p>
      <div className="file-search-actions">
        {running && <button type="button" onClick={() => stop()}>Stop</button>}
        <button type="button" onClick={() => { stop(); onClose(); }}>Close search</button>
      </div>
    </form>
    {resultsVisible && <div className="file-search-results">
      <p className="file-search-status" role="status" aria-live="polite">
        {running ? "Searching… · " : progress?.status === "completed" ? "Completed · " : ""}{matches.length === 0 && !running && progress?.status !== "error" ? "No matches" : `${matches.length} ${matches.length === 1 ? "match" : "matches"} in ${groups.size} ${groups.size === 1 ? "file" : "files"}`}
        {` · ${progress?.scannedFiles ?? 0} files searched`}
        {skipped > 0 ? ` · ${progress?.skippedFiles ?? 0} files and ${progress?.skippedDirectories ?? 0} folders skipped · Incomplete results` : ""}
        {progress?.status === "cancelled" ? " · Stopped · Incomplete results" : ""}
        {progress?.status === "limit" ? " · Limit of 500 matches reached. Refine your query." : ""}
      </p>
      {progress?.status === "error" && <div role="alert" className="file-search-error"><p>Could not search this folder: {progress.error}</p><button type="button" onClick={() => void run()}>Retry search</button><button type="button" onClick={onChooseFolder}>Open folder…</button></div>}
      {stale && <p className="file-search-stale" role="status">Files may have changed. <button type="button" onClick={() => void run()}>Search again</button></p>}
      {[...groups].map(([path, items]) => <section key={path} className="file-search-group">
        <button type="button" className="file-search-group-heading" aria-expanded={!collapsed.has(path)} title={items[0].path} onClick={() => setCollapsed(current => { const next = new Set(current); if (next.has(path)) next.delete(path); else next.add(path); return next; })}>
          {collapsed.has(path) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<span className="file-search-relative-path"><span>{path.slice(0, path.length - basename(path).length)}</span><strong>{basename(path)}</strong></span><span>({items.length})</span>
        </button>
        {unavailable.has(items[0].path) && <p className="file-search-unavailable" role="status">File unavailable. Search again to refresh results.</p>}
        {!collapsed.has(path) && <ul>{items.map(match => <li key={`${match.path}:${match.line}:${match.start}`}><button type="button" className="file-search-match" data-path={match.path} data-line={match.line} data-start={match.start} title={`${match.relativePath}:${match.line} — ${match.snippet}`} onClick={event => void openMatch(match, event.shiftKey)}><span className="file-search-line">{match.line}</span><span className="file-search-snippet">{match.snippet.slice(0, match.snippetStart)}<mark>{match.snippet.slice(match.snippetStart, match.snippetEnd)}</mark>{match.snippet.slice(match.snippetEnd)}</span></button></li>)}</ul>}
      </section>)}
    </div>}
  </section>;
}

export default memo(FileSearchPanel);
