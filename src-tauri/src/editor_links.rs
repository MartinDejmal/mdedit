use std::path::{Component, Path, PathBuf};
use tauri::Url;

// Parse again at the native boundary. Only pass the serialized URL to the OS,
// never a document-supplied command line or an arbitrary filesystem path.
fn external_url(raw: &str) -> Result<Url, String> {
    let invalid = "Invalid or unsupported link.";
    if raw.trim() != raw || raw.chars().any(char::is_control) || raw.contains('\\') {
        return Err(invalid.into());
    }
    let url = Url::parse(raw).map_err(|_| invalid)?;
    let target = raw.split_once(':').ok_or(invalid)?.1;
    match url.scheme() {
        "http" | "https"
            if target.starts_with("//")
                && !target.starts_with("///")
                && url.has_host()
                && url.username().is_empty()
                && url.password().is_none() =>
        {
            Ok(url)
        }
        "mailto"
            if url.cannot_be_a_base()
                && !url.path().is_empty()
                && !url.path().starts_with('-')
                && !url.path().contains('"') =>
        {
            Ok(url)
        }
        _ => Err(invalid.into()),
    }
}

#[cfg(windows)]
fn launch(url: Url) -> Result<(), String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let address: Vec<u16> = url.as_str().encode_utf16().chain([0]).collect();
    // SAFETY: address is a live NUL-terminated string. Other arguments are
    // optional. The protocol handler is chosen by Windows, without cmd.exe.
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            windows_sys::core::w!("open"),
            address.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        return Err("Windows could not open this link.".into());
    }
    Ok(())
}

#[cfg(not(windows))]
fn launch(url: Url) -> Result<(), String> {
    let program = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let status = std::process::Command::new(program)
        .arg(url.as_str())
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        return Err("The system could not open this link.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn open_external_link(url: String) -> Result<(), String> {
    let target = external_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || launch(target))
        .await
        .map_err(|error| error.to_string())?
}

// Preserve the spelling used by open tabs (canonicalize adds a device prefix
// on Windows) while collapsing dots relative to the document, never the cwd.
fn markdown_path(document: Option<&Path>, raw: &str) -> Result<PathBuf, String> {
    let target = Path::new(raw);
    let invalid = "Only local Markdown files can be opened.";
    if raw.chars().any(char::is_control)
        || raw.starts_with(['/', '\\']) && raw[1..].starts_with(['/', '\\'])
        || raw.ends_with(['/', '\\'])
        || !target.extension().is_some_and(|ext| {
            ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown")
        })
    {
        return Err(invalid.into());
    }
    #[cfg(windows)]
    let path_part = raw
        .strip_prefix(|c: char| c.is_ascii_alphabetic())
        .and_then(|rest| rest.strip_prefix(':'))
        .filter(|_| target.is_absolute())
        .unwrap_or(raw);
    #[cfg(not(windows))]
    let path_part = raw;
    if path_part.contains(':') || (target.has_root() && !target.is_absolute()) {
        return Err(invalid.into());
    }
    let mut resolved = if target.is_absolute() {
        PathBuf::new()
    } else {
        document
            .filter(|p| p.is_absolute())
            .and_then(Path::parent)
            .ok_or("Save this document before opening a relative link.")?
            .to_owned()
    };
    for part in target.components() {
        match part {
            Component::CurDir => (),
            Component::ParentDir => {
                if !resolved.pop() {
                    return Err(invalid.into());
                }
            }
            _ => resolved.push(part.as_os_str()),
        }
    }
    if !resolved.is_file() {
        return Err("The linked Markdown file was not found or is inaccessible.".into());
    }
    Ok(resolved)
}

#[tauri::command]
pub async fn resolve_markdown_link(
    document_path: Option<String>,
    path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = markdown_path(document_path.as_deref().map(Path::new), &path)?;
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allow_only_explicit_web_and_mail_links() {
        for value in [
            "https://example.org/a?x=1&b=2#header",
            "HTTP://example.org",
            "mailto:a@example.org?subject=Hello",
        ] {
            assert!(external_url(value).is_ok(), "{value}");
        }
        for value in [
            "javascript:alert(1)",
            "data:text/html,test",
            "file:///C:/test.md",
            "cmd:calc",
            "https:example.org",
            "http:///bad",
            "mailto:",
            "mailto://host",
            "mailto:-option",
            "https://example.org@other.com",
            "https://a.org\nx",
            "https://a.org\\b",
            "//example.org",
        ] {
            assert!(external_url(value).is_err(), "{value}");
        }
    }

    #[test]
    fn local_paths_are_document_relative_and_never_launched() {
        let root = std::env::temp_dir().join(format!("mdedit-links-{}", std::process::id()));
        let folder = root.join("docs");
        std::fs::create_dir(&root).unwrap();
        std::fs::create_dir(&folder).unwrap();
        let base = folder.join("index.md");
        let target = root.join("Příloha 1.MD");
        std::fs::write(&target, "test").unwrap();
        assert_eq!(
            markdown_path(Some(&base), "../Příloha 1.MD").unwrap(),
            target
        );
        assert_eq!(
            markdown_path(None, target.to_str().unwrap()).unwrap(),
            target
        );
        assert!(markdown_path(None, "../Příloha 1.MD").is_err());
        for path in [
            "./unknown.md",
            "http://host/example.md",
            "//host/file.md",
            r"\\host\file.md",
            "file:doc.md",
            "thing.exe",
            "thing.pdf",
        ] {
            assert!(markdown_path(Some(&base), path).is_err(), "{path}");
        }
        std::fs::remove_file(target).unwrap();
        std::fs::remove_dir(folder).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
}
