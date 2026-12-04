use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::chat::{contains_dangerous_code_pattern, now_ms, sanitize_chat_text};

const MAX_FEEDBACK_ITEMS: usize = 500;
const MAX_FEEDBACK_MSG_LEN: usize = 600;
const MAX_FEEDBACK_NAME_LEN: usize = 24;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackEntry {
    pub id: String,
    pub category: String,
    pub name: String,
    pub message: String,
    pub page: String,
    pub created_at: u64,
}

pub struct FeedbackStore {
    items: Mutex<VecDeque<FeedbackEntry>>,
    store_path: PathBuf,
    admin_key: Option<String>,
}

impl FeedbackStore {
    pub fn new(store_path: PathBuf, admin_key: Option<String>) -> Self {
        let mut items = VecDeque::new();
        if let Ok(raw) = fs::read_to_string(&store_path) {
            for line in raw.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                if let Ok(entry) = serde_json::from_str::<FeedbackEntry>(trimmed) {
                    if items.len() >= MAX_FEEDBACK_ITEMS {
                        items.pop_front();
                    }
                    items.push_back(entry);
                }
            }
        }
        Self {
            items: Mutex::new(items),
            store_path,
            admin_key: admin_key.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        }
    }

    pub fn submit(
        &self,
        category: Option<&str>,
        name: Option<&str>,
        message: &str,
        page: Option<&str>,
    ) -> Result<FeedbackEntry, (StatusCode, &'static str)> {
        if contains_dangerous_code_pattern(message)
            || name.is_some_and(contains_dangerous_code_pattern)
        {
            return Err((
                StatusCode::BAD_REQUEST,
                "Masukan mengandung pola kode atau skrip yang tidak diizinkan.",
            ));
        }

        let clean_msg = sanitize_feedback_text(message, MAX_FEEDBACK_MSG_LEN);
        if clean_msg.chars().count() < 5 {
            return Err((
                StatusCode::BAD_REQUEST,
                "Isi masukan minimal 5 karakter.",
            ));
        }

        let clean_cat = match category.unwrap_or("saran").trim().to_ascii_lowercase().as_str() {
            "bug" | "ui" | "lainnya" | "saran" => category.unwrap_or("saran").trim().to_ascii_lowercase(),
            _ => "saran".to_string(),
        };

        let raw_name = name.unwrap_or("");
        let clean_name = sanitize_chat_text(raw_name)
            .chars()
            .take(MAX_FEEDBACK_NAME_LEN)
            .collect::<String>();
        let final_name = if clean_name.is_empty() {
            "Anonim".to_string()
        } else {
            clean_name
        };

        let clean_page: String = page
            .unwrap_or("landing")
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .take(40)
            .collect();

        let entry = FeedbackEntry {
            id: format!("fb_{}", &Uuid::new_v4().simple().to_string()[..12]),
            category: clean_cat,
            name: final_name,
            message: clean_msg,
            page: if clean_page.is_empty() {
                "landing".to_string()
            } else {
                clean_page
            },
            created_at: now_ms(),
        };

        {
            let mut guard = self.items.lock().unwrap_or_else(|e| e.into_inner());
            if guard.len() >= MAX_FEEDBACK_ITEMS {
                guard.pop_front();
                guard.push_back(entry.clone());
                self.rewrite_file_locked(&guard);
            } else {
                guard.push_back(entry.clone());
                self.append_file_locked(&entry);
            }
        }

        Ok(entry)
    }

    pub fn verify_admin_key(&self, provided: &str) -> Result<(), (StatusCode, &'static str)> {
        let Some(expected) = self.admin_key.as_deref() else {
            return Err((
                StatusCode::SERVICE_UNAVAILABLE,
                "FEEDBACK_ADMIN_KEY belum dikonfigurasi di server.",
            ));
        };
        let a = expected.as_bytes();
        let b = provided.trim().as_bytes();
        let max_len = a.len().max(b.len());
        let mut diff: u8 = if a.len() == b.len() { 0 } else { 1 };
        for i in 0..max_len {
            let ca = a.get(i).copied().unwrap_or(0);
            let cb = b.get(i).copied().unwrap_or(0);
            diff |= ca ^ cb;
        }
        if diff == 0 {
            Ok(())
        } else {
            Err((StatusCode::UNAUTHORIZED, "Kunci admin tidak valid."))
        }
    }

    pub fn list(&self) -> Vec<FeedbackEntry> {
        let guard = self.items.lock().unwrap_or_else(|e| e.into_inner());
        guard.iter().rev().cloned().collect()
    }

    pub fn delete(&self, id: &str) -> bool {
        let target = id.trim();
        if target.is_empty() {
            return false;
        }
        let mut guard = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let before = guard.len();
        guard.retain(|e| e.id != target);
        let removed = guard.len() < before;
        if removed {
            self.rewrite_file_locked(&guard);
        }
        removed
    }

    fn append_file_locked(&self, entry: &FeedbackEntry) {
        if let Some(parent) = self.store_path.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = fs::create_dir_all(parent);
            }
        }
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.store_path)
        {
            if let Ok(line) = serde_json::to_string(entry) {
                if let Err(e) = writeln!(file, "{line}") {
                    tracing::warn!(error = %e, "Gagal menulis feedback ke disk");
                }
            }
        } else {
            tracing::warn!(path = %self.store_path.display(), "Gagal membuka file feedback");
        }
    }

    fn rewrite_file_locked(&self, entries: &VecDeque<FeedbackEntry>) {
        if let Some(parent) = self.store_path.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = fs::create_dir_all(parent);
            }
        }
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&self.store_path)
        {
            for entry in entries {
                if let Ok(line) = serde_json::to_string(entry) {
                    if let Err(e) = writeln!(file, "{line}") {
                        tracing::warn!(error = %e, "Gagal menulis ulang file feedback");
                        break;
                    }
                }
            }
        }
    }
}

fn sanitize_feedback_text(raw: &str, max_chars: usize) -> String {
    let mut cleaned = String::with_capacity(raw.len().min(max_chars));
    let mut prev_space = true;
    for ch in raw.chars() {
        let blocked = matches!(
            ch,
            '\u{0000}'..='\u{001F}'
                | '\u{007F}'..='\u{009F}'
                | '\u{200B}'..='\u{200F}'
                | '\u{202A}'..='\u{202E}'
                | '\u{2066}'..='\u{2069}'
                | '\u{FEFF}'
                | '<'
                | '>'
        );
        let normalized = if blocked || ch.is_whitespace() { ' ' } else { ch };
        if normalized == ' ' {
            if !prev_space {
                cleaned.push(' ');
            }
            prev_space = true;
        } else {
            cleaned.push(normalized);
            prev_space = false;
        }
        if cleaned.chars().count() >= max_chars {
            break;
        }
    }
    cleaned.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn submit_list_delete_and_blocks_xss() {
        let tmp = std::env::temp_dir().join(format!("mm_fb_{}.jsonl", Uuid::new_v4().simple()));
        let store = FeedbackStore::new(tmp.clone(), Some("rahasia123".to_string()));

        assert!(matches!(
            store.submit(Some("bug"), Some("Rifki"), "<script>alert(1)</script>", Some("landing")),
            Err((StatusCode::BAD_REQUEST, _))
        ));
        assert!(matches!(
            store.submit(Some("bug"), Some("Rifki"), "abc", Some("landing")),
            Err((StatusCode::BAD_REQUEST, _))
        ));

        let created = store
            .submit(Some("ui"), Some("Budi"), "Tampilan mobile makin mantap!", Some("hub"))
            .unwrap();
        assert_eq!(store.list().len(), 1);
        assert!(store.verify_admin_key("salah").is_err());
        assert!(store.verify_admin_key("rahasia123").is_ok());
        assert!(store.delete(&created.id));
        assert!(store.list().is_empty());

        let _ = fs::remove_file(tmp);
    }
}
