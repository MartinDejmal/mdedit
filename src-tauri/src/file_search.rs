//! Bounded-memory, cancellable saved Markdown search. No document text is logged.
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::Read,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

pub const LIMIT: usize = 500;
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchMatch {
    pub path: String,
    pub relative_path: String,
    pub line: usize,
    pub start: usize,
    pub end: usize,
    pub value: String,
    pub snippet: String,
    pub snippet_start: usize,
    pub snippet_end: usize,
    pub line_prefix: String,
    pub line_suffix: String,
}
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchEvent {
    pub r#type: String,
    pub job_id: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub matches: Vec<FileSearchMatch>,
    pub scanned_files: usize,
    pub matched_files: usize,
    pub skipped_files: usize,
    pub skipped_directories: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}
#[derive(Default)]
pub struct SearchJobs(pub Mutex<HashMap<String, (String, Arc<AtomicBool>)>>);
impl SearchJobs {
    pub fn start(&self, window: &str, id: &str) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        if let Some((_, old)) = self
            .0
            .lock()
            .unwrap()
            .insert(window.into(), (id.into(), token.clone()))
        {
            old.store(true, Ordering::Relaxed);
        }
        token
    }
    pub fn cancel(&self, window: &str, id: Option<&str>) {
        if let Some((active, token)) = self.0.lock().unwrap().get(window) {
            if id.is_none_or(|id| id == active) {
                token.store(true, Ordering::Relaxed);
            }
        }
    }
    pub fn finish(&self, window: &str, token: &Arc<AtomicBool>) {
        let mut jobs = self.0.lock().unwrap();
        if jobs
            .get(window)
            .is_some_and(|(_, active)| Arc::ptr_eq(active, token))
        {
            jobs.remove(window);
        }
    }
}
fn cancelled(token: &AtomicBool) -> bool {
    token.load(Ordering::Relaxed)
}
fn utf16(s: &str) -> usize {
    s.encode_utf16().count()
}
fn tail(s: &str, count: usize) -> &str {
    let n = s.chars().count();
    &s[s.char_indices()
        .nth(n.saturating_sub(count))
        .map_or(s.len(), |(i, _)| i)..]
}
fn head(s: &str, count: usize) -> &str {
    &s[..s.char_indices().nth(count).map_or(s.len(), |(i, _)| i)]
}

struct Line<'a> {
    buffer: String,
    base: usize,
    next: usize,
    number: usize,
    regex: &'a Regex,
    query_chars: usize,
}
impl Line<'_> {
    fn process(
        &mut self,
        final_line: bool,
        path: &Path,
        root: &Path,
        remaining: usize,
        found: &mut Vec<FileSearchMatch>,
    ) {
        if final_line && self.buffer.ends_with('\r') {
            self.buffer.pop();
        }
        let safe = if final_line {
            self.buffer.len()
        } else {
            self.buffer
                .char_indices()
                .nth(
                    self.buffer
                        .chars()
                        .count()
                        .saturating_sub(self.query_chars + 40),
                )
                .map_or(self.buffer.len(), |(i, _)| i)
        };
        let mut units = self.base;
        let from = self
            .buffer
            .char_indices()
            .find(|(_, c)| {
                let reached = units >= self.next;
                units += c.len_utf16();
                reached
            })
            .map_or(self.buffer.len(), |(i, _)| i);
        let mut searched = safe;
        for hit in self.regex.find_iter(&self.buffer[from..]) {
            if found.len() >= remaining {
                break;
            }
            let start = from + hit.start();
            let end = from + hit.end();
            if !final_line && start >= safe {
                break;
            }
            searched = searched.max(end);
            if found.len() < remaining {
                let prefix = tail(&self.buffer[..start], 40);
                let suffix = head(&self.buffer[end..], 40);
                let before = if self.base > 0 || prefix.len() < start {
                    "…"
                } else {
                    ""
                };
                let after = if !final_line || end + suffix.len() < self.buffer.len() {
                    "…"
                } else {
                    ""
                };
                let snippet_start = utf16(before) + utf16(prefix);
                found.push(FileSearchMatch {
                    path: path.to_string_lossy().into_owned(),
                    relative_path: path
                        .strip_prefix(root)
                        .unwrap_or(path)
                        .to_string_lossy()
                        .replace('\\', "/"),
                    line: self.number,
                    start: self.base + utf16(&self.buffer[..start]),
                    end: self.base + utf16(&self.buffer[..end]),
                    value: hit.as_str().into(),
                    snippet: format!("{before}{prefix}{}{suffix}{after}", hit.as_str()),
                    snippet_start,
                    snippet_end: snippet_start + utf16(hit.as_str()),
                    line_prefix: prefix.into(),
                    line_suffix: suffix.into(),
                });
            }
        }
        self.next = self.base + utf16(&self.buffer[..searched]);
        if !final_line {
            let keep = tail(&self.buffer[..searched], 40).len();
            let trim = searched - keep;
            self.base += utf16(&self.buffer[..trim]);
            self.buffer.drain(..trim);
        }
    }
}
fn scan_file(
    path: &Path,
    root: &Path,
    regex: &Regex,
    query_chars: usize,
    remaining: usize,
    token: &AtomicBool,
    mut progress: impl FnMut(),
) -> Result<Vec<FileSearchMatch>, std::io::Error> {
    let mut file = std::fs::File::open(path)?;
    let mut bytes = vec![0u8; 32768];
    let mut carry = Vec::new();
    let mut found = Vec::new();
    let mut line = Line {
        buffer: String::new(),
        base: 0,
        next: 0,
        number: 1,
        regex,
        query_chars,
    };
    loop {
        if cancelled(token) {
            return Ok(Vec::new());
        }
        progress();
        let count = file.read(&mut bytes)?;
        carry.extend_from_slice(&bytes[..count]);
        let valid = match std::str::from_utf8(&carry) {
            Ok(_) => carry.len(),
            Err(e) if e.error_len().is_none() && count > 0 => e.valid_up_to(),
            Err(_) => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Invalid UTF-8",
                ))
            }
        };
        let text = std::str::from_utf8(&carry[..valid]).unwrap();
        if found.len() < remaining {
            for piece in text.split_inclusive('\n') {
                if cancelled(token) {
                    return Ok(Vec::new());
                }
                let ended = piece.ends_with('\n');
                line.buffer.push_str(if ended {
                    &piece[..piece.len() - 1]
                } else {
                    piece
                });
                line.process(ended, path, root, remaining, &mut found);
                if ended {
                    line.buffer.clear();
                    line.base = 0;
                    line.next = 0;
                    line.number += 1;
                }
            }
        }
        carry.drain(..valid);
        if count == 0 {
            if found.len() < remaining {
                line.process(true, path, root, remaining, &mut found);
            }
            break;
        }
    }
    Ok(found)
}

pub fn search(
    root: &Path,
    query: &str,
    job_id: &str,
    token: &AtomicBool,
    mut emit: impl FnMut(FileSearchEvent),
) {
    let mut event = FileSearchEvent {
        job_id: job_id.into(),
        ..Default::default()
    };
    let result = (|| -> Result<&str, String> {
        if query.trim().is_empty() {
            return Err("Enter a search term.".into());
        }
        if query.chars().count() > 4096 || query.contains(['\n', '\r']) {
            return Err("Use a single-line search term of at most 4096 characters.".into());
        }
        let metadata = std::fs::symlink_metadata(root).map_err(|e| e.to_string())?;
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return Err("Select an accessible regular folder.".into());
        }
        let regex = RegexBuilder::new(&regex::escape(query))
            .case_insensitive(true)
            .build()
            .map_err(|e| e.to_string())?;
        let mut directories = vec![(root.to_path_buf(), true)];
        let mut total = 0;
        let mut last = Instant::now();
        while let Some((directory, is_root)) = directories.pop() {
            if cancelled(token) {
                return Ok("cancelled");
            }
            let entries = match std::fs::read_dir(&directory) {
                Ok(e) => e,
                Err(e) if is_root => return Err(e.to_string()),
                Err(_) => {
                    event.skipped_directories += 1;
                    continue;
                }
            };
            for entry in entries {
                if cancelled(token) {
                    return Ok("cancelled");
                }
                let entry = match entry {
                    Ok(e) => e,
                    Err(_) => {
                        event.skipped_files += 1;
                        continue;
                    }
                };
                let path = entry.path();
                let metadata = match std::fs::symlink_metadata(&path) {
                    Ok(m) => m,
                    Err(_) => {
                        event.skipped_files += 1;
                        continue;
                    }
                };
                if metadata.file_type().is_symlink() {
                    continue;
                }
                if metadata.is_dir() {
                    directories.push((path, false));
                } else if metadata.is_file() && crate::folder_browser::is_markdown_path(&path) {
                    match scan_file(
                        &path,
                        root,
                        &regex,
                        query.chars().count(),
                        LIMIT - total,
                        token,
                        || {
                            if last.elapsed() >= Duration::from_millis(100) {
                                event.r#type = "progress".into();
                                emit(event.clone());
                                last = Instant::now();
                            }
                        },
                    ) {
                        Ok(matches) => {
                            if cancelled(token) {
                                return Ok("cancelled");
                            }
                            event.scanned_files += 1;
                            if !matches.is_empty() {
                                event.matched_files += 1;
                            }
                            total += matches.len();
                            for batch in matches.chunks(25) {
                                event.r#type = "batch".into();
                                event.matches = batch.to_vec();
                                emit(event.clone());
                                event.matches.clear();
                            }
                        }
                        Err(_) => {
                            event.skipped_files += 1;
                        }
                    }
                    if total == LIMIT {
                        return Ok("limit");
                    }
                }
                if last.elapsed() >= Duration::from_millis(100) {
                    event.r#type = "progress".into();
                    emit(event.clone());
                    last = Instant::now();
                }
            }
        }
        Ok(if cancelled(token) {
            "cancelled"
        } else {
            "completed"
        })
    })();
    event.r#type = "done".into();
    match result {
        Ok(status) => event.status = Some(status.into()),
        Err(error) => {
            event.status = Some("error".into());
            event.error = Some(error);
        }
    }
    emit(event);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{path::PathBuf, sync::atomic::AtomicUsize};
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static ID: AtomicUsize = AtomicUsize::new(0);
            let root = std::env::temp_dir().join(format!(
                "mdedit-search-{}-{}",
                std::process::id(),
                ID.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn write(&self, path: &str, text: impl AsRef<[u8]>) {
            let path = self.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        fn run(&self, query: &str) -> Vec<FileSearchEvent> {
            let mut events = Vec::new();
            search(&self.0, query, "test", &AtomicBool::new(false), |event| {
                events.push(event)
            });
            events
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn matches(events: &[FileSearchEvent]) -> Vec<&FileSearchMatch> {
        events.iter().flat_map(|e| e.matches.iter()).collect()
    }
    #[test]
    fn recursive_filter_literal_unicode_crlf_and_utf16() {
        let root = Fixture::new();
        root.write("a/note.MD", "one\r\n😀 ČÁST část [a.*] [a.*]\r\n");
        root.write("b/note.md", "část");
        root.write("archiv.md/inner.md", "část");
        root.write("ignored.txt", "část");
        let events = root.run("část");
        let hits = matches(&events);
        assert_eq!(hits.len(), 4);
        assert_eq!(events.last().unwrap().scanned_files, 3);
        let first = hits
            .iter()
            .find(|h| h.relative_path == "a/note.MD" && h.start == 3)
            .unwrap();
        assert_eq!((first.line, first.start, first.end), (2, 3, 7));
        assert_eq!(first.value, "ČÁST");
        let literal = root.run("[a.*]");
        let hits = matches(&literal);
        assert_eq!(hits.len(), 2);
        assert_eq!((hits[0].start, hits[1].start), (13, 19));
        assert!(matches(&root.run("cast")).is_empty());
        assert_eq!(
            root.run(" ").last().unwrap().status.as_deref(),
            Some("error")
        );
    }
    #[test]
    fn utf8_chunk_boundaries_long_lines_and_context_are_bounded() {
        let root = Fixture::new();
        let text = format!("{}😀 ČÁST{} část", "x".repeat(32765), "z".repeat(150000));
        root.write("long.md", &text);
        let events = root.run("část");
        let hits = matches(&events);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].start, 32768);
        assert!(hits.iter().all(|h| h.snippet.chars().count() <= 86));
        for hit in hits {
            let selected: String = hit
                .snippet
                .encode_utf16()
                .skip(hit.snippet_start)
                .take(hit.snippet_end - hit.snippet_start)
                .map(|u| char::from_u32(u as u32).unwrap())
                .collect();
            assert_eq!(selected, hit.value);
        }
    }
    #[test]
    fn invalid_utf8_discards_even_earlier_hits_and_missing_root_is_error() {
        let root = Fixture::new();
        let mut bytes = format!("needle{}", "x".repeat(70000)).into_bytes();
        bytes.push(255);
        root.write("bad.md", bytes);
        root.write("good.md", "needle");
        let events = root.run("needle");
        assert_eq!(matches(&events).len(), 1);
        assert_eq!(events.last().unwrap().skipped_files, 1);
        assert_eq!(events.last().unwrap().scanned_files, 1);
        let mut events = Vec::new();
        search(
            &root.0.join("missing"),
            "needle",
            "id",
            &AtomicBool::new(false),
            |e| events.push(e),
        );
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].status.as_deref(), Some("error"));
    }
    #[test]
    fn hard_limit_and_nonoverlapping_occurrences() {
        for count in [499, 500, 501] {
            let root = Fixture::new();
            root.write("many.md", "a ".repeat(count));
            let events = root.run("a");
            assert_eq!(matches(&events).len(), count.min(LIMIT));
            assert_eq!(
                events.last().unwrap().status.as_deref(),
                Some(if count >= LIMIT { "limit" } else { "completed" })
            );
            assert!(events.iter().all(|e| e.matches.len() <= 25));
        }
        let root = Fixture::new();
        root.write("overlap.md", "aaaaa");
        assert_eq!(matches(&root.run("aa")).len(), 2);
    }
    #[test]
    fn cancellation_and_window_job_identity() {
        let jobs = SearchJobs::default();
        let a = jobs.start("one", "a");
        let other = jobs.start("two", "b");
        let b = jobs.start("one", "b");
        assert!(cancelled(&a));
        assert!(!cancelled(&other));
        jobs.cancel("one", Some("a"));
        assert!(!cancelled(&b));
        jobs.finish("one", &a);
        jobs.cancel("one", Some("b"));
        assert!(cancelled(&b));
        jobs.cancel("two", None);
        assert!(cancelled(&other));
        let root = Fixture::new();
        root.write("file.md", "x");
        let mut events = Vec::new();
        search(&root.0, "x", "id", &AtomicBool::new(true), |e| {
            events.push(e)
        });
        assert_eq!(events.last().unwrap().status.as_deref(), Some("cancelled"));
        assert!(matches(&events).is_empty());
        let regex = Regex::new("x").unwrap();
        assert!(scan_file(
            &root.0.join("file.md"),
            &root.0,
            &regex,
            1,
            500,
            &AtomicBool::new(true),
            || {},
        )
        .unwrap()
        .is_empty());
    }
    #[cfg(unix)]
    #[test]
    fn skips_symlinks_and_cycles() {
        let root = Fixture::new();
        root.write("real.md", "needle");
        std::os::unix::fs::symlink(&root.0, root.0.join("cycle")).unwrap();
        std::os::unix::fs::symlink(root.0.join("real.md"), root.0.join("alias.md")).unwrap();
        assert_eq!(matches(&root.run("needle")).len(), 1);
    }
    #[cfg(windows)]
    #[test]
    fn skips_windows_junctions() {
        use std::os::windows::process::CommandExt;
        let root = Fixture::new();
        root.write("real.md", "needle");
        let junction = root.0.join("cycle");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction)
            .arg(&root.0)
            .creation_flags(0x08000000)
            .output()
            .unwrap();
        assert!(status.status.success());
        assert!(std::fs::symlink_metadata(&junction)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(matches(&root.run("needle")).len(), 1);
        std::fs::remove_dir(junction).unwrap();
    }
}
