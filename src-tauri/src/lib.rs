/**
 * Tauri application entry point and command definitions.
 *
 * Commands form the narrow native bridge between the frontend and
 * the OS. File dialogs use `rfd` with its async API so
 * the GTK/AppKit dialog loop runs on the correct platform thread.
 */
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rfd::AsyncFileDialog;
use serde::Serialize;
use std::time::UNIX_EPOCH;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileMetadata {
    is_directory: bool,
    modified_ms: Option<u64>,
}

mod file_search;
mod editor_links;
use editor_links::{open_external_link, resolve_markdown_link};
mod folder_browser;

#[tauri::command]
fn start_file_search(
    window: tauri::Window,
    state: tauri::State<'_, std::sync::Arc<file_search::SearchJobs>>,
    job_id: String,
    root: String,
    query: String,
    on_event: tauri::ipc::Channel<file_search::FileSearchEvent>,
) {
    let label = window.label().to_owned();
    let jobs = state.inner().clone();
    let token = jobs.start(&label, &job_id);
    tauri::async_runtime::spawn_blocking(move || {
        file_search::search(
            std::path::Path::new(&root),
            &query,
            &job_id,
            &token,
            |event| {
                if on_event.send(event).is_err() {
                    token.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            },
        );
        jobs.finish(&label, &token);
    });
}

#[tauri::command]
fn cancel_file_search(
    window: tauri::Window,
    state: tauri::State<'_, std::sync::Arc<file_search::SearchJobs>>,
    job_id: String,
) {
    state.cancel(window.label(), Some(&job_id));
}

use folder_browser::{create_markdown_file, markdown_directory_entries, DirectoryEntry};

#[tauri::command]
async fn open_folder_dialog() -> Option<String> {
    AsyncFileDialog::new()
        .set_title("Open Markdown Folder")
        .pick_folder()
        .await
        .map(|folder| folder.path().to_string_lossy().into_owned())
}

#[tauri::command]
async fn list_markdown_directory(path: String) -> Result<Vec<DirectoryEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        markdown_directory_entries(std::path::Path::new(&path))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_markdown_document(folder: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_markdown_file(std::path::Path::new(&folder))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn relocate_markdown_document(
    source: String,
    folder: String,
    name: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        folder_browser::relocate_markdown_file(
            std::path::Path::new(&source),
            std::path::Path::new(&folder),
            name.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_markdown_document(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        folder_browser::delete_markdown_file(std::path::Path::new(&path))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_browser_directory(parent: String, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        folder_browser::create_directory(std::path::Path::new(&parent), &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rename_browser_directory(source: String, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        folder_browser::rename_directory(std::path::Path::new(&source), &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
async fn open_file_dialog() -> Option<String> {
    AsyncFileDialog::new()
        .add_filter("Markdown", &["md", "markdown", "txt"])
        .set_title("Open Markdown File")
        .pick_file()
        .await
        .map(|f| f.path().to_string_lossy().to_string())
}

#[tauri::command]
async fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_file_dialog(content: String) -> Result<Option<String>, String> {
    let handle = AsyncFileDialog::new()
        .add_filter("Markdown", &["md", "markdown"])
        .set_title("Save Markdown File")
        .save_file()
        .await;

    match handle {
        Some(file) => {
            let path = file.path().to_string_lossy().to_string();
            std::fs::write(&path, content).map_err(|e| e.to_string())?;
            Ok(Some(path))
        }
        None => Ok(None),
    }
}

#[tauri::command]
async fn choose_save_file_path() -> Option<String> {
    AsyncFileDialog::new()
        .add_filter("Markdown", &["md", "markdown"])
        .set_title("Save Markdown File")
        .save_file()
        .await
        .map(|file| file.path().to_string_lossy().to_string())
}

#[tauri::command]
async fn save_html_file_dialog(
    content: String,
    suggested_file_name: String,
) -> Result<Option<String>, String> {
    let handle = AsyncFileDialog::new()
        .add_filter("HTML", &["html", "htm"])
        .set_title("Export as HTML")
        .set_file_name(&suggested_file_name)
        .save_file()
        .await;

    match handle {
        Some(file) => {
            let path = file.path().to_string_lossy().to_string();
            std::fs::write(&path, content).map_err(|e| e.to_string())?;
            Ok(Some(path))
        }
        None => Ok(None),
    }
}

/// Writes a pre-rendered PDF to disk. The PDF is generated on the JS side
/// (pdfmake) so the document keeps its visual structure and Unicode text
/// (Czech, Polish, German, French, …) survives the round-trip — generating
/// PDFs from Rust against the standard 14 Type1 fonts mangles anything
/// outside WinAnsi.
///
/// Bytes arrive base64-encoded so the IPC payload stays a plain JSON string
/// rather than a (slow, memory-hungry) JSON number array.
#[tauri::command]
async fn save_pdf_file_dialog(
    pdf_base64: String,
    suggested_file_name: String,
) -> Result<Option<String>, String> {
    let pdf_bytes = BASE64
        .decode(pdf_base64.as_bytes())
        .map_err(|e| format!("Invalid PDF payload: {}", e))?;

    let handle = AsyncFileDialog::new()
        .add_filter("PDF", &["pdf"])
        .set_title("Export as PDF")
        .set_file_name(&suggested_file_name)
        .save_file()
        .await;

    match handle {
        Some(file) => {
            let path = file.path().to_string_lossy().to_string();
            std::fs::write(&path, &pdf_bytes).map_err(|e| e.to_string())?;
            Ok(Some(path))
        }
        None => Ok(None),
    }
}

#[tauri::command]
async fn list_font_families() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut families = font_kit::source::SystemSource::new()
            .all_families()
            .map_err(|error| error.to_string())?;
        families.sort_unstable();
        families.dedup();
        Ok(families)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn get_launch_args() -> Vec<String> {
    std::env::args().skip(1).collect()
}

#[tauri::command]
async fn get_file_metadata(path: String) -> Result<FileMetadata, String> {
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64);

    Ok(FileMetadata {
        modified_ms,
        is_directory: metadata.is_dir(),
    })
}

#[tauri::command]
fn open_release_page(url: String) -> Result<(), String> {
    // The update checker may only open the project's version-specific pages.
    let tag = url
        .strip_prefix("https://github.com/MartinDejmal/mdedit/releases/tag/")
        .ok_or("Unsupported release URL")?;
    let version = tag.strip_prefix('v').unwrap_or(tag);
    let parts: Vec<&str> = version.split('.').collect();
    if parts.len() != 3 || parts.iter().any(|part| {
        part.is_empty()
            || !part.bytes().all(|byte| byte.is_ascii_digit())
            || (part.len() > 1 && part.starts_with('0'))
    }) {
        return Err("Unsupported release version".into());
    }
    #[cfg(target_os = "windows")]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", &url]);
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(&url);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(&url);
        command
    };
    command.spawn().map(|_| ()).map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(std::sync::Arc::new(file_search::SearchJobs::default()))
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager;
                window
                    .state::<std::sync::Arc<file_search::SearchJobs>>()
                    .cancel(window.label(), None);
            }
        })
        .invoke_handler(tauri::generate_handler![
            start_file_search,
            open_external_link,
            resolve_markdown_link,
            cancel_file_search,
            open_release_page,
            get_launch_args,
            list_font_families,
            open_file_dialog,
            open_folder_dialog,
            list_markdown_directory,
            create_markdown_document,
            relocate_markdown_document,
            delete_markdown_document,
            create_browser_directory,
            rename_browser_directory,
            read_text_file,
            save_text_file,
            save_file_dialog,
            choose_save_file_path,
            save_html_file_dialog,
            save_pdf_file_dialog,
            get_file_metadata,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(all(test, target_os = "windows"))]
mod font_tests {
    #[test]
    fn lists_installed_windows_font_families() {
        let families = tauri::async_runtime::block_on(super::list_font_families()).unwrap();
        assert!(!families.is_empty());
        assert!(families.iter().all(|name| !name.trim().is_empty()));
        assert!(families.windows(2).all(|pair| pair[0] < pair[1]));
    }
}
