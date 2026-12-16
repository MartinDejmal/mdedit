use serde::Serialize;

pub fn is_markdown_path(path: &std::path::Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntry {
    name: String,
    path: String,
    is_directory: bool,
}

// Read one level at a time. Do not follow symlinks into cycles or outside the tree.
pub fn markdown_directory_entries(path: &std::path::Path) -> Result<Vec<DirectoryEntry>, String> {
    if !path.is_dir() {
        return Err("Select an existing directory, including directories whose names end in .md.".into());
    }
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(path).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        let entry_path = entry.path();
        let is_markdown = is_markdown_path(&entry_path);
        if kind.is_dir() || (kind.is_file() && is_markdown) {
            entries.push(DirectoryEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: entry_path.to_string_lossy().into_owned(),
                is_directory: kind.is_dir(),
            });
        }
    }
    entries.sort_by(|a, b| {
        b.is_directory
            .cmp(&a.is_directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

/// Create an empty document atomically; never truncate an existing file or symlink.
pub fn create_markdown_file(folder: &std::path::Path) -> Result<String, String> {
    if !folder.is_absolute() {
        return Err("Select an absolute folder path.".into());
    }
    let metadata = std::fs::metadata(folder).map_err(|e| e.to_string())?;
    if !metadata.is_dir() {
        return Err("The selected path is not a folder.".into());
    }
    for index in 1..=10_000 {
        let name = if index == 1 {
            "Untitled.md".to_string()
        } else {
            format!("Untitled {}.md", index)
        };
        let path = folder.join(name);
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => {
                drop(file);
                return Ok(path.to_string_lossy().into_owned());
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            // Windows reports ACCESS_DENIED for create_new on an existing
            // directory. It is still a name collision, so keep numbering.
            Err(error)
                if error.kind() == std::io::ErrorKind::PermissionDenied
                    && std::fs::symlink_metadata(&path).is_ok_and(|entry| entry.is_dir()) =>
            {
                continue
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("Could not find an unused document name in this folder.".into())
}

fn validate_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty()
        || name.ends_with(['.', ' '])
        || name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
    {
        return Err("Enter a valid file or folder name without path separators.".into());
    }
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
    {
        return Err("This name is reserved by the operating system.".into());
    }
    Ok(())
}

fn markdown_file(path: &std::path::Path) -> Result<std::fs::Metadata, String> {
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("md"))
    {
        return Err("Select an absolute Markdown file path.".into());
    }
    let metadata = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("Only regular Markdown files can be changed.".into());
    }
    Ok(metadata)
}

pub fn relocate_markdown_file(
    source: &std::path::Path,
    folder: &std::path::Path,
    name: Option<&str>,
) -> Result<String, String> {
    let metadata = markdown_file(source)?;
    let name = name
        .or_else(|| source.file_name().and_then(|n| n.to_str()))
        .ok_or("Invalid file name.")?;
    validate_name(name)?;
    if !std::path::Path::new(name)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md"))
    {
        return Err("The file name must end with .md.".into());
    }
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Select an existing destination folder.".into());
    }
    let target = folder.join(name);
    if target == source {
        return Ok(source.to_string_lossy().into_owned());
    }
    // Exclusive creation works across filesystems and never replaces a destination.
    let mut input = std::fs::File::open(source).map_err(|e| e.to_string())?;
    let mut output = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| e.to_string())?;
    let result = (|| -> std::io::Result<()> {
        std::io::copy(&mut input, &mut output)?;
        let mut times = std::fs::FileTimes::new();
        if let Ok(modified) = metadata.modified() {
            times = times.set_modified(modified);
        }
        output.set_times(times)?;
        output.set_permissions(metadata.permissions())?;
        output.sync_all()?;
        drop(input);
        drop(output);
        std::fs::remove_file(source)
    })();
    if let Err(error) = result {
        #[cfg(windows)]
        if let Ok(metadata) = std::fs::metadata(&target) {
            let mut permissions = metadata.permissions();
            permissions.set_readonly(false);
            let _ = std::fs::set_permissions(&target, permissions);
        }
        if let Err(cleanup) = std::fs::remove_file(&target) {
            return Err(format!(
                "{}; could not remove incomplete destination {}: {}",
                error,
                target.display(),
                cleanup
            ));
        }
        return Err(error.to_string());
    }
    Ok(target.to_string_lossy().into_owned())
}

pub fn delete_markdown_file(path: &std::path::Path) -> Result<(), String> {
    markdown_file(path)?;
    std::fs::remove_file(path).map_err(|e| e.to_string())
}

pub fn create_directory(parent: &std::path::Path, name: &str) -> Result<String, String> {
    validate_name(name)?;
    if !parent.is_absolute() || !parent.is_dir() {
        return Err("Select an existing parent folder.".into());
    }
    let path = parent.join(name);
    std::fs::create_dir(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Same-parent directory rename with an atomic no-replace OS primitive.
/// A preflight exists check alone would allow another process to create a target
/// between the check and rename, overwriting an empty directory on Unix.
pub fn rename_directory(source: &std::path::Path, name: &str) -> Result<String, String> {
    validate_name(name)?;
    if !source.is_absolute()
        || source.components().any(|part| {
            matches!(
                part,
                std::path::Component::ParentDir | std::path::Component::CurDir
            )
        })
    {
        return Err("Select an absolute folder path without relative components.".into());
    }
    let parent = source
        .parent()
        .ok_or("Filesystem roots cannot be renamed.")?;
    if source.file_name().is_none() {
        return Err("Filesystem roots cannot be renamed.".into());
    }
    let metadata = std::fs::symlink_metadata(source).map_err(|e| e.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Only regular folders can be renamed.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err("Linked folders cannot be renamed.".into());
        }
    }
    let target = parent.join(name);
    if target == source {
        return Ok(source.to_string_lossy().into_owned());
    }
    rename_directory_exclusive(source, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(windows)]
fn rename_directory_exclusive(
    source: &std::path::Path,
    target: &std::path::Path,
) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }
    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let target: Vec<u16> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    // Without MOVEFILE_REPLACE_EXISTING, existing files and folders always fail.
    // SAFETY: Both pointers refer to live, NUL-terminated UTF-16 buffers.
    // No replacement flags are enabled, and the OS call retains no pointers.
    if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0) } == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn rename_directory_exclusive(
    source: &std::path::Path,
    target: &std::path::Path,
) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let source = std::ffi::CString::new(source.as_os_str().as_bytes())?;
    let target = std::ffi::CString::new(target.as_os_str().as_bytes())?;
    #[cfg(target_os = "linux")]
    let result = {
        const AT_FDCWD: i32 = -100;
        const RENAME_NOREPLACE: u32 = 1;
        extern "C" {
            fn renameat2(
                oldfd: i32,
                old: *const std::ffi::c_char,
                newfd: i32,
                new: *const std::ffi::c_char,
                flags: u32,
            ) -> i32;
        }
        // SAFETY: CString owns both live, NUL-terminated absolute paths for the
        // duration of the call; renameat2 retains no pointers.
        unsafe {
            renameat2(
                AT_FDCWD,
                source.as_ptr(),
                AT_FDCWD,
                target.as_ptr(),
                RENAME_NOREPLACE,
            )
        }
    };
    #[cfg(target_os = "macos")]
    let result = {
        const RENAME_EXCL: u32 = 4;
        extern "C" {
            fn renamex_np(
                old: *const std::ffi::c_char,
                new: *const std::ffi::c_char,
                flags: u32,
            ) -> i32;
        }
        // SAFETY: CString owns both live, NUL-terminated absolute paths for the
        // duration of the call; renamex_np retains no pointers.
        unsafe { renamex_np(source.as_ptr(), target.as_ptr(), RENAME_EXCL) }
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn rename_directory_exclusive(_: &std::path::Path, _: &std::path::Path) -> std::io::Result<()> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "Safe folder rename is unavailable on this platform.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static ID: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "mdedit-tree-{}-{}",
                std::process::id(),
                ID.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn lists_only_directories_and_md_files_with_directories_first() {
        let dir = Fixture::new();
        for name in [
            "z.md",
            "A.MD",
            "ignore.txt",
            "ignore.markdown",
            "README",
            "image.png",
        ] {
            std::fs::write(dir.0.join(name), "").unwrap();
        }
        std::fs::create_dir(dir.0.join("subfolder")).unwrap();
        std::fs::write(dir.0.join("subfolder/nested.md"), "").unwrap();
        let entries = markdown_directory_entries(&dir.0).unwrap();
        assert_eq!(
            entries.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["subfolder", "A.MD", "z.md"]
        );
        assert!(entries[0].is_directory);
        assert!(!entries[1].is_directory);
        assert_eq!(PathBuf::from(&entries[1].path), dir.0.join("A.MD"));
        assert_eq!(
            markdown_directory_entries(&dir.0.join("subfolder"))
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn markdown_named_directories_remain_directories() {
        let root = Fixture::new();
        for name in ["notes.md", ".md", "UPPER.MD"] {
            let folder = root.0.join(name);
            std::fs::create_dir(&folder).unwrap();
            let file = create_markdown_file(&folder).unwrap();
            assert!(std::path::Path::new(&file).is_file());
            let children = markdown_directory_entries(&folder).unwrap();
            assert_eq!(children.len(), 1);
            assert!(!children[0].is_directory);
            assert!(delete_markdown_file(&folder).is_err());
            assert!(folder.is_dir());
        }
        let entries = markdown_directory_entries(&root.0).unwrap();
        assert_eq!(entries.len(), 3);
        assert!(entries.iter().all(|entry| entry.is_directory));
        let file = root.0.join("regular.md");
        std::fs::write(&file, "text").unwrap();
        assert!(markdown_directory_entries(&file).is_err());
    }

    #[test]
    fn empty_folders_and_unavailable_paths() {
        let dir = Fixture::new();
        assert!(markdown_directory_entries(&dir.0).unwrap().is_empty());
        assert!(markdown_directory_entries(&dir.0.join("missing")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn skips_symlinks_including_directory_cycles() {
        let dir = Fixture::new();
        std::fs::write(dir.0.join("real.md"), "").unwrap();
        std::os::unix::fs::symlink(&dir.0, dir.0.join("cycle")).unwrap();
        std::os::unix::fs::symlink(dir.0.join("real.md"), dir.0.join("alias.md")).unwrap();
        let entries = markdown_directory_entries(&dir.0).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "real.md");
        assert!(delete_markdown_file(&dir.0.join("alias.md")).is_err());
        assert!(relocate_markdown_file(&dir.0.join("alias.md"), &dir.0, Some("moved.md")).is_err());
        assert!(dir.0.join("real.md").exists());
    }
    #[test]
    fn creates_empty_files_without_overwriting_existing_entries() {
        let dir = Fixture::new();
        std::fs::write(dir.0.join("Untitled.md"), "Keep me").unwrap();
        std::fs::create_dir(dir.0.join("Untitled 2.md")).unwrap();
        let path = create_markdown_file(&dir.0).unwrap();
        assert_eq!(PathBuf::from(&path), dir.0.join("Untitled 3.md"));
        assert_eq!(std::fs::read(&path).unwrap(), Vec::<u8>::new());
        assert_eq!(
            std::fs::read_to_string(dir.0.join("Untitled.md")).unwrap(),
            "Keep me"
        );
        assert!(create_markdown_file(&dir.0.join("missing")).is_err());
        assert!(create_markdown_file(&dir.0.join("Untitled.md")).is_err());
    }

    #[test]
    fn concurrent_creation_gets_distinct_empty_files() {
        let dir = Fixture::new();
        let threads: Vec<_> = (0..4)
            .map(|_| {
                let folder = dir.0.clone();
                std::thread::spawn(move || create_markdown_file(&folder).unwrap())
            })
            .collect();
        let paths: std::collections::HashSet<_> =
            threads.into_iter().map(|t| t.join().unwrap()).collect();
        assert_eq!(paths.len(), 4);
        for path in paths {
            assert_eq!(std::fs::metadata(path).unwrap().len(), 0);
        }
    }
    #[test]
    fn manages_files_without_overwriting_or_losing_contents() {
        let dir = Fixture::new();
        let destination = dir.0.join("nested");
        create_directory(&dir.0, "nested").unwrap();
        assert!(create_directory(&dir.0, "nested").is_err());
        for name in [
            "../outside",
            "..",
            "CON",
            "bad/name",
            "bad\\name",
            "trailing.",
        ] {
            assert!(create_directory(&dir.0, name).is_err());
        }
        let source = dir.0.join("source.md");
        std::fs::write(&source, "Original content").unwrap();
        let modified = std::fs::metadata(&source).unwrap().modified().unwrap();
        std::fs::write(destination.join("source.md"), "Keep target").unwrap();
        assert!(relocate_markdown_file(&source, &destination, None).is_err());
        assert_eq!(
            std::fs::read_to_string(&source).unwrap(),
            "Original content"
        );
        assert_eq!(
            std::fs::read_to_string(destination.join("source.md")).unwrap(),
            "Keep target"
        );
        let moved = relocate_markdown_file(&source, &destination, Some("renamed.md")).unwrap();
        assert!(!source.exists());
        assert_eq!(std::fs::read_to_string(&moved).unwrap(), "Original content");
        assert_eq!(
            std::fs::metadata(&moved).unwrap().modified().unwrap(),
            modified
        );
        assert!(
            relocate_markdown_file(std::path::Path::new(&moved), &dir.0, Some("../escape.md"))
                .is_err()
        );
        assert!(
            relocate_markdown_file(std::path::Path::new(&moved), &dir.0, Some("wrong.txt"))
                .is_err()
        );
        assert!(delete_markdown_file(&destination).is_err());
        delete_markdown_file(std::path::Path::new(&moved)).unwrap();
        assert!(!std::path::Path::new(&moved).exists());
    }

    #[test]
    fn renames_whole_folder_preserving_nested_files_and_siblings() {
        let dir = Fixture::new();
        let source = dir.0.join("project.md");
        std::fs::create_dir_all(source.join("nested")).unwrap();
        std::fs::create_dir(dir.0.join("project.md2")).unwrap();
        std::fs::write(source.join("nested/note.md"), "Keep nested text").unwrap();
        std::fs::write(source.join("attachment.bin"), [0, 1, 255]).unwrap();
        let renamed = rename_directory(&source, "renamed.md").unwrap();
        assert_eq!(PathBuf::from(&renamed), dir.0.join("renamed.md"));
        assert!(!source.exists());
        assert_eq!(
            std::fs::read_to_string(PathBuf::from(&renamed).join("nested/note.md")).unwrap(),
            "Keep nested text"
        );
        assert_eq!(
            std::fs::read(PathBuf::from(&renamed).join("attachment.bin")).unwrap(),
            [0, 1, 255]
        );
        assert!(dir.0.join("project.md2").is_dir());
    }

    #[test]
    fn folder_rename_rejects_collisions_invalid_names_and_roots() {
        let dir = Fixture::new();
        let source = dir.0.join("source");
        std::fs::create_dir(&source).unwrap();
        std::fs::write(source.join("note.md"), "Original").unwrap();
        std::fs::create_dir(dir.0.join("empty")).unwrap();
        std::fs::create_dir(dir.0.join("nonempty")).unwrap();
        std::fs::write(dir.0.join("nonempty/keep.md"), "Destination").unwrap();
        std::fs::write(dir.0.join("file"), "File destination").unwrap();
        for name in [
            "empty",
            "nonempty",
            "file",
            "../escape",
            "..",
            ".",
            "CON",
            "bad/name",
            "bad\\name",
            "trailing.",
        ] {
            assert!(rename_directory(&source, name).is_err(), "Accepted {name}");
            assert_eq!(
                std::fs::read_to_string(source.join("note.md")).unwrap(),
                "Original"
            );
        }
        assert_eq!(
            std::fs::read_to_string(dir.0.join("file")).unwrap(),
            "File destination"
        );
        assert_eq!(
            std::fs::read_to_string(dir.0.join("nonempty/keep.md")).unwrap(),
            "Destination"
        );
        assert!(rename_directory(&dir.0.join("missing"), "new").is_err());
        assert!(rename_directory(&dir.0.join("file"), "new").is_err());
        assert!(rename_directory(std::path::Path::new("relative"), "new").is_err());
        let root = dir.0.ancestors().last().unwrap();
        assert!(rename_directory(root, "new").is_err());
    }

    #[test]
    fn concurrent_folder_rename_never_overwrites_a_winner() {
        let dir = Fixture::new();
        let threads: Vec<_> = (0..4)
            .map(|index| {
                let source = dir.0.join(format!("source-{index}"));
                std::fs::create_dir(&source).unwrap();
                std::fs::write(source.join("note.md"), format!("{index}")).unwrap();
                std::thread::spawn(move || (source.clone(), rename_directory(&source, "winner")))
            })
            .collect();
        let results: Vec<_> = threads
            .into_iter()
            .map(|thread| thread.join().unwrap())
            .collect();
        assert_eq!(
            results.iter().filter(|(_, result)| result.is_ok()).count(),
            1
        );
        for (source, result) in results {
            assert_eq!(source.exists(), result.is_err());
        }
        assert!(dir.0.join("winner/note.md").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn folder_rename_rejects_symlink_source_and_destination() {
        let dir = Fixture::new();
        let source = dir.0.join("source");
        std::fs::create_dir(&source).unwrap();
        std::os::unix::fs::symlink(&source, dir.0.join("alias")).unwrap();
        assert!(rename_directory(&dir.0.join("alias"), "new").is_err());
        assert!(rename_directory(&source, "alias").is_err());
        std::os::unix::fs::symlink(dir.0.join("missing"), dir.0.join("dangling")).unwrap();
        assert!(rename_directory(&source, "dangling").is_err());
        assert!(source.is_dir());
    }
}
