use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::Manager;

const CONFIG_FILE_NAME: &str = "wordloom.json";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct VocabularyConfig {
    vault_path: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthReport {
    issues: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VocabularyItem {
    id: String,
    title: String,
    kind: String,
    definition: String,
    examples: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    image_note: Option<String>,
    path: String,
}

fn normalize_path(path: PathBuf) -> PathBuf {
    let value = path.to_string_lossy();
    value
        .strip_prefix(r"\\?\")
        .map(PathBuf::from)
        .unwrap_or(path)
}

fn read_config(config_path: &Path) -> Result<VocabularyConfig, String> {
    let payload = fs::read_to_string(config_path)
        .map_err(|error| format!("Could not read {}: {error}", config_path.display()))?;
    let mut config: VocabularyConfig = serde_json::from_str(&payload).map_err(|error| {
        format!(
            "Invalid configuration in {}: {error}",
            config_path.display()
        )
    })?;
    config.vault_path = normalize_path(config.vault_path);
    Ok(config)
}

fn write_config(config_path: &Path, config: &VocabularyConfig) -> Result<(), String> {
    if !config.vault_path.join("word").is_dir() {
        return Err(format!(
            "The selected folder does not contain a word directory: {}",
            config.vault_path.display()
        ));
    }
    let parent = config_path
        .parent()
        .ok_or_else(|| format!("Invalid configuration path: {}", config_path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
    let payload = serde_json::to_string_pretty(config)
        .map_err(|error| format!("Could not serialize configuration: {error}"))?;
    fs::write(config_path, format!("{payload}\n"))
        .map_err(|error| format!("Could not write {}: {error}", config_path.display()))
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join(CONFIG_FILE_NAME))
        .map_err(|error| {
            format!("Could not locate the application configuration directory: {error}")
        })
}

fn configured_vault_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let path = config_path(app)?;
    if path.is_file() {
        let config = read_config(&path)?;
        return Ok(config.vault_path);
    }

    Err("No vocabulary vault is configured. Open Vocabulary settings and choose your Obsidian vault.".into())
}

#[tauri::command]
fn get_vocabulary_config(app: tauri::AppHandle) -> Result<VocabularyConfig, String> {
    configured_vault_path(&app).map(|vault_path| VocabularyConfig { vault_path })
}

#[tauri::command]
fn set_vocabulary_config(
    app: tauri::AppHandle,
    vault_path: PathBuf,
) -> Result<VocabularyConfig, String> {
    let vault_path = normalize_path(
        vault_path
            .canonicalize()
            .map_err(|error| format!("Could not open {}: {error}", vault_path.display()))?,
    );
    let config = VocabularyConfig { vault_path };
    write_config(&config_path(&app)?, &config)?;
    Ok(config)
}

fn is_heading(line: &str) -> bool {
    let trimmed = line.trim();
    let markdown_heading = trimmed.starts_with('#')
        && trimmed
            .chars()
            .skip_while(|character| *character == '#')
            .next()
            == Some(' ');
    let numbered_bold_heading =
        trimmed.starts_with("**") && trimmed.ends_with("**") && trimmed.contains('.');
    let bold_numbered_heading = trimmed
        .chars()
        .next()
        .is_some_and(|character| character.is_ascii_digit())
        && trimmed.contains(". **")
        && trimmed.ends_with("**");
    markdown_heading || numbered_bold_heading || bold_numbered_heading
}

fn clean_markdown(value: &str) -> String {
    value
        .lines()
        .filter_map(|line| {
            let mut cleaned = line.trim_start();
            if cleaned.starts_with("> [!") && cleaned.ends_with(']') {
                return None;
            }
            if let Some(rest) = cleaned.strip_prefix('>') {
                cleaned = rest.trim_start();
            }
            if let Some(rest) = cleaned
                .strip_prefix("- ")
                .or_else(|| cleaned.strip_prefix("* "))
            {
                cleaned = rest;
            }
            Some(cleaned.replace("**", "").replace('*', "").replace('_', ""))
        })
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_owned()
}

fn extract_section(markdown: &str, heading_names: &[&str]) -> String {
    let lines = markdown.lines().collect::<Vec<_>>();
    let Some(start) = lines.iter().position(|line| {
        let lowercase = line.to_lowercase();
        is_heading(line) && heading_names.iter().any(|name| lowercase.contains(name))
    }) else {
        return String::new();
    };

    let section = lines[start + 1..]
        .iter()
        .take_while(|line| {
            !is_heading(line) && line.trim().chars().any(|character| character != '-')
        })
        .copied()
        .collect::<Vec<_>>()
        .join("\n");
    clean_markdown(&section)
}

fn truncate_chars(value: String, limit: usize) -> String {
    value.chars().take(limit).collect()
}

fn image_mime_type(path: &str) -> Option<&'static str> {
    match Path::new(path)
        .extension()?
        .to_str()?
        .to_ascii_lowercase()
        .as_str()
    {
        "avif" => Some("image/avif"),
        "gif" => Some("image/gif"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "png" => Some("image/png"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn embedded_image_paths(markdown: &str) -> Vec<(usize, String)> {
    let mut paths = Vec::new();
    let mut offset = 0;
    while let Some(start) = markdown[offset..].find("![[") {
        let content_start = offset + start + 3;
        let Some(end) = markdown[content_start..].find("]]") else {
            break;
        };
        let path = markdown[content_start..content_start + end]
            .split(['|', '#'])
            .next()
            .unwrap_or_default()
            .trim();
        if image_mime_type(path).is_some() {
            paths.push((offset + start, path.to_owned()));
        }
        offset = content_start + end + 2;
    }

    offset = 0;
    while let Some(start) = markdown[offset..].find("![") {
        let absolute_start = offset + start;
        let Some(label_end) = markdown[absolute_start + 2..].find("](") else {
            break;
        };
        let content_start = absolute_start + 2 + label_end + 2;
        let Some(end) = markdown[content_start..].find(')') else {
            break;
        };
        let target = markdown[content_start..content_start + end].trim();
        let path = if let Some(target) = target.strip_prefix('<') {
            target.split('>').next().unwrap_or_default()
        } else {
            target.split_whitespace().next().unwrap_or_default()
        };
        if image_mime_type(path).is_some() {
            paths.push((absolute_start, path.replace("%20", " ")));
        }
        offset = content_start + end + 1;
    }

    paths.sort_by_key(|(position, _)| *position);
    paths
}

fn embedded_image_data_url(note_path: &Path, markdown: &str) -> Option<String> {
    let word_directory = note_path.parent()?;
    let vault_directory = word_directory.parent()?;
    let configured_attachment_directory =
        fs::read_to_string(vault_directory.join(".obsidian").join("app.json"))
            .ok()
            .and_then(|payload| serde_json::from_str::<serde_json::Value>(&payload).ok())
            .and_then(|config| config["attachmentFolderPath"].as_str().map(str::to_owned))
            .map(|path| vault_directory.join(path));

    for (_, embedded_path) in embedded_image_paths(markdown) {
        let mime_type = image_mime_type(&embedded_path)?;
        let embedded_path = PathBuf::from(&embedded_path);
        let file_name = embedded_path.file_name()?;
        let mut candidates = vec![
            word_directory.join(&embedded_path),
            vault_directory.join(&embedded_path),
        ];
        if let Some(directory) = &configured_attachment_directory {
            candidates.push(directory.join(&embedded_path));
            candidates.push(directory.join(file_name));
        }
        candidates.push(vault_directory.join("pic").join(&embedded_path));
        candidates.push(vault_directory.join("pic").join(file_name));

        if let Some(image) = candidates.iter().find_map(|path| {
            let path = path.canonicalize().ok()?;
            if !path.starts_with(vault_directory) {
                return None;
            }
            fs::read(path).ok()
        }) {
            return Some(format!("data:{mime_type};base64,{}", BASE64.encode(image)));
        }
    }
    None
}

fn parse_vocabulary_note(note_path: &Path, markdown: &str) -> Result<VocabularyItem, String> {
    let title = note_path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or_else(|| format!("Invalid vocabulary filename: {}", note_path.display()))?
        .to_owned();
    let relative_path = format!("word/{title}.md");

    Ok(VocabularyItem {
        id: relative_path.clone(),
        kind: if title.contains(' ') {
            "phrase"
        } else {
            "word"
        }
        .to_owned(),
        title,
        definition: truncate_chars(
            extract_section(markdown, &["definition(s)", "definition"]),
            700,
        ),
        examples: truncate_chars(extract_section(markdown, &["example sentence"]), 500),
        image_note: note_path
            .file_name()
            .filter(|_| !embedded_image_paths(markdown).is_empty())
            .map(|name| name.to_string_lossy().into_owned()),
        path: relative_path,
    })
}

fn obsidian_registry_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        env::var_os("APPDATA")
            .map(|path| PathBuf::from(path).join("obsidian").join("obsidian.json"))
    }
    #[cfg(target_os = "macos")]
    {
        env::var_os("HOME").map(|path| {
            PathBuf::from(path)
                .join("Library")
                .join("Application Support")
                .join("obsidian")
                .join("obsidian.json")
        })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| env::var_os("HOME").map(|path| PathBuf::from(path).join(".config")))
            .map(|path| path.join("obsidian").join("obsidian.json"))
    }
}

fn registered_obsidian_vaults(registry_path: &Path) -> Vec<PathBuf> {
    fs::read_to_string(registry_path)
        .ok()
        .and_then(|payload| serde_json::from_str::<serde_json::Value>(&payload).ok())
        .and_then(|registry| {
            registry["vaults"].as_object().map(|vaults| {
                vaults
                    .values()
                    .filter_map(|entry| entry["path"].as_str().map(PathBuf::from))
                    .collect()
            })
        })
        .unwrap_or_default()
}

fn paths_refer_to_same_location(left: &Path, right: &Path) -> bool {
    let normalize = |path: &Path| {
        let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        let mut text = normalize_path(resolved).to_string_lossy().replace('\\', "/");
        while text.ends_with('/') {
            text.pop();
        }
        if cfg!(windows) {
            text = text.to_lowercase();
        }
        text
    };
    normalize(left) == normalize(right)
}

#[tauri::command]
fn check_health(app: tauri::AppHandle) -> HealthReport {
    let vault_path = match configured_vault_path(&app) {
        Ok(path) => path,
        Err(error) => {
            return HealthReport {
                issues: vec![error],
            }
        }
    };
    let mut issues = Vec::new();

    if !vault_path.is_dir() {
        issues.push(format!(
            "The configured vault folder no longer exists: {}",
            vault_path.display()
        ));
        return HealthReport { issues };
    }

    let word_path = vault_path.join("word");
    if !word_path.is_dir() {
        issues.push(format!(
            "The vault has no word directory: {}",
            word_path.display()
        ));
    } else {
        let note_count = fs::read_dir(&word_path)
            .map(|entries| {
                entries
                    .filter_map(|entry| entry.ok())
                    .filter(|entry| {
                        entry
                            .path()
                            .extension()
                            .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
                    })
                    .count()
            })
            .unwrap_or(0);
        if note_count == 0 {
            issues.push(format!(
                "No vocabulary notes were found in {}.",
                word_path.display()
            ));
        }
    }

    match obsidian_registry_path() {
        Some(registry_path) if registry_path.is_file() => {
            let registered = registered_obsidian_vaults(&registry_path);
            if registered.is_empty() {
                issues.push(
                    "Obsidian has no registered vaults. Open the vault in Obsidian at least once."
                        .to_owned(),
                );
            } else if !registered
                .iter()
                .any(|registered_path| paths_refer_to_same_location(registered_path, &vault_path))
            {
                let vault_name = vault_path
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_else(|| vault_path.display().to_string());
                issues.push(format!(
                    "Obsidian has not registered the vault \"{vault_name}\" ({}). \"Open in Obsidian\" links will fail until this folder is opened as a vault in Obsidian.",
                    vault_path.display()
                ));
            }
        }
        _ => issues.push(
            "Obsidian does not appear to be installed on this machine, so \"Open in Obsidian\" links cannot work."
                .to_owned(),
        ),
    }

    HealthReport { issues }
}

#[tauri::command]
async fn load_vocabulary(app: tauri::AppHandle) -> Result<Vec<VocabularyItem>, String> {
    let word_path = configured_vault_path(&app)?.join("word");
    tauri::async_runtime::spawn_blocking(move || read_vocabulary(word_path))
        .await
        .map_err(|error| format!("Could not load vocabulary: {error}"))?
}

#[tauri::command]
async fn load_vocabulary_image(
    app: tauri::AppHandle,
    note: String,
) -> Result<Option<String>, String> {
    let vault = configured_vault_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_vocabulary_image(&vault, &note))
        .await
        .map_err(|error| format!("Could not load vocabulary image: {error}"))?
}

fn read_vocabulary_image(vault: &Path, note: &str) -> Result<Option<String>, String> {
    let name = Path::new(note);
    if name.file_name() != Some(name.as_os_str())
        || !name
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
    {
        return Err("Expected a vocabulary note filename.".into());
    }
    let vault = vault
        .canonicalize()
        .map_err(|error| format!("Could not open vault: {error}"))?;
    let path = vault.join("word").join(name);
    let resolved = path
        .canonicalize()
        .map_err(|error| format!("Could not open {note}: {error}"))?;
    if !resolved.starts_with(&vault) {
        return Err("Vocabulary note is outside the configured vault.".into());
    }
    let markdown =
        fs::read_to_string(&resolved).map_err(|error| format!("Could not read {note}: {error}"))?;
    Ok(embedded_image_data_url(&path, &markdown))
}

fn read_vocabulary(word_path: PathBuf) -> Result<Vec<VocabularyItem>, String> {
    let mut note_paths = fs::read_dir(&word_path)
        .map_err(|error| format!("Could not read {}: {error}", word_path.display()))?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
        })
        .collect::<Vec<_>>();
    note_paths.sort_by_cached_key(|path| {
        path.file_name()
            .map(|name| name.to_string_lossy().to_lowercase())
    });

    note_paths
        .into_iter()
        .map(|note_path| {
            let markdown = fs::read_to_string(&note_path)
                .map_err(|error| format!("Could not read {}: {error}", note_path.display()))?;
            parse_vocabulary_note(&note_path, &markdown)
        })
        .collect()
}

#[tauri::command]
fn open_vscode_project(app: tauri::AppHandle) -> Result<(), String> {
    let project_path = configured_vault_path(&app)?;

    let mut candidates = Vec::new();
    if let Some(local_app_data) = env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local_app_data).join("Programs/Microsoft VS Code/Code.exe"));
    }
    if let Some(program_files) = env::var_os("ProgramFiles") {
        candidates.push(PathBuf::from(program_files).join("Microsoft VS Code/Code.exe"));
    }
    candidates.push(PathBuf::from("code"));

    for executable in candidates {
        if Command::new(&executable).arg(&project_path).spawn().is_ok() {
            return Ok(());
        }
    }

    Err("VS Code could not be found. Install VS Code or add the 'code' command to PATH.".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![tauri_plugin_sql::Migration {
    version: 1,
    description: "create_review_state",
    sql: "CREATE TABLE review_state (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL, updated_at TEXT NOT NULL);",
    kind: tauri_plugin_sql::MigrationKind::Up,
  }];

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            check_health,
            get_vocabulary_config,
            load_vocabulary,
            load_vocabulary_image,
            open_vscode_project,
            set_vocabulary_config
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:wordloom.db", migrations)
                .build(),
        )
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_image_requests_for_paths_and_non_notes() {
        for note in ["../outside.md", "folder/note.md", "photo.png"] {
            assert_eq!(
                read_vocabulary_image(Path::new("."), note).unwrap_err(),
                "Expected a vocabulary note filename."
            );
        }
    }

    #[test]
    fn saves_and_loads_vocabulary_config() {
        let root = env::temp_dir().join(format!("wordloom-config-{}", std::process::id()));
        let vault_path = root.join("vault");
        fs::create_dir_all(vault_path.join("word")).unwrap();
        let config_path = root.join(CONFIG_FILE_NAME);
        let config = VocabularyConfig {
            vault_path: vault_path.clone(),
        };

        write_config(&config_path, &config).unwrap();
        let loaded = read_config(&config_path).unwrap();
        let payload = fs::read_to_string(&config_path).unwrap();

        assert_eq!(loaded.vault_path, vault_path);
        assert!(!payload.contains(r"\\?\"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn parses_current_vocabulary_note_format() {
        let markdown = "# Linguistic Analysis: \"Geometry\"\n\n## 3. Definition(s)\n- **Noun**: The study of shapes.\n\n## 4. Typical Example Sentences\n> [!NOTE]\n> - We studied **geometry** today.\n\n## 5. Synonyms";
        let item = parse_vocabulary_note(Path::new("geometry.md"), markdown).unwrap();

        assert_eq!(item.id, "word/geometry.md");
        assert_eq!(item.title, "geometry");
        assert!(item.image_note.is_none());
        assert_eq!(item.definition, "Noun: The study of shapes.");
        assert_eq!(item.examples, "We studied geometry today.");
    }

    #[test]
    fn loads_an_embedded_vocabulary_image() {
        let root = env::temp_dir().join(format!("wordloom-image-{}", std::process::id()));
        let note_path = root.join("word").join("scroll.md");
        let image_path = root.join("pic").join("scroll.png");
        fs::create_dir_all(note_path.parent().unwrap()).unwrap();
        fs::create_dir_all(image_path.parent().unwrap()).unwrap();
        fs::write(
            &note_path,
            "# Scroll\n\n![[Hub of English learning]]\n\n![[scroll.png|640]]",
        )
        .unwrap();

        let items = read_vocabulary(root.join("word")).unwrap();
        assert_eq!(items[0].image_note.as_deref(), Some("scroll.md"));
        assert_eq!(read_vocabulary_image(&root, "scroll.md").unwrap(), None);
        fs::write(&image_path, [0x89, b'P', b'N', b'G']).unwrap();
        let refreshed = read_vocabulary(root.join("word")).unwrap();
        assert_eq!(
            serde_json::to_value(items).unwrap(),
            serde_json::to_value(refreshed).unwrap()
        );
        assert_eq!(
            read_vocabulary_image(&root, "scroll.md")
                .unwrap()
                .as_deref(),
            Some("data:image/png;base64,iVBORw==")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn loads_a_markdown_image_from_the_configured_attachment_folder() {
        let root = env::temp_dir().join(format!("wordloom-custom-image-{}", std::process::id()));
        let note_path = root.join("word").join("pipeline.md");
        let image_path = root.join("assets").join("vocabulary").join("pipeline.webp");
        fs::create_dir_all(note_path.parent().unwrap()).unwrap();
        fs::create_dir_all(image_path.parent().unwrap()).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(&image_path, [1, 2, 3]).unwrap();
        fs::write(
            root.join(".obsidian").join("app.json"),
            r#"{"attachmentFolderPath":"assets/vocabulary"}"#,
        )
        .unwrap();

        fs::write(&note_path, "# Pipeline\n\n![A pipeline](<pipeline.webp>)").unwrap();

        let image = read_vocabulary_image(&root, "pipeline.md").unwrap();
        assert_eq!(image.as_deref(), Some("data:image/webp;base64,AQID"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_registered_obsidian_vaults() {
        let root = env::temp_dir().join(format!("wordloom-registry-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let registry_path = root.join("obsidian.json");
        fs::write(
            &registry_path,
            r#"{"vaults":{"a1b2c3":{"path":"C:/Users/me/Obsidian Vault/app_english","ts":1},"d4e5f6":{"path":"/home/me/notes"}}}"#,
        )
        .unwrap();

        let vaults = registered_obsidian_vaults(&registry_path);

        assert_eq!(vaults.len(), 2);
        assert!(vaults.contains(&PathBuf::from("C:/Users/me/Obsidian Vault/app_english")));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn matches_vault_paths_despite_separators_and_trailing_slash() {
        assert!(paths_refer_to_same_location(
            Path::new("C:/Vaults/English"),
            Path::new(r"C:\Vaults\English\")
        ));
        assert!(!paths_refer_to_same_location(
            Path::new("C:/Vaults/English"),
            Path::new("C:/Vaults/French")
        ));
    }
}
