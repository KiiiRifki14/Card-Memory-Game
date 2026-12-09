use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::chat::{contains_dangerous_code_pattern, now_ms, sanitize_chat_text};

const MAX_FEEDBACK_ITEMS: usize = 2000;
const MAX_FEEDBACK_MSG_LEN: usize = 600;
const MAX_FEEDBACK_NAME_LEN: usize = 24;

pub const APP_VERSION: &str = "2026.12";
pub const MAIN_ANSWER_MIN: usize = 20;
pub const MAIN_ANSWER_MAX: usize = 1000;
pub const BUG_DETAIL_MAX: usize = 1000;
pub const OTHER_SUGGESTION_MAX: usize = 1000;
pub const POST_MATCH_COMMENT_MAX: usize = 500;
pub const PROBLEM_DESC_MIN: usize = 10;
pub const PROBLEM_DESC_MAX: usize = 1000;
pub const LOW_QUALITY_REPEAT_RUN: usize = 6;
pub const LOW_QUALITY_MIN_CHARS_FOR_RATIO: usize = 20;
pub const LOW_QUALITY_MIN_WORDS: usize = 3;

pub const FEEDBACK_TOPICS: [&str; 5] = [
    "Gameplay & Aturan",
    "Alur Turnamen",
    "Tampilan HP / Desktop",
    "Bug / Delay / Koneksi",
    "Lainnya",
];

pub const WINNER_FEEDBACK_REMINDER_HOURS: [u64; 2] = [24, 72];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TechContext {
    pub tournament_code: Option<String>,
    pub match_id: Option<String>,
    pub browser_family: String,
    pub viewport: String,
    pub app_version: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackEntry {
    pub id: String,
    pub category: String,
    pub name: String,
    pub message: String,
    pub page: String,
    #[serde(default = "default_source_type")]
    pub source_type: String,
    #[serde(default)]
    pub claim_kind: Option<String>,
    #[serde(default)]
    pub source_label: Option<String>,
    #[serde(default)]
    pub tournament_code: Option<String>,
    #[serde(default)]
    pub game_name: Option<String>,
    #[serde(default)]
    pub match_id: Option<String>,
    #[serde(default)]
    pub participant_id: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub rating: Option<u8>,
    #[serde(default)]
    pub topik: Option<String>,
    #[serde(default)]
    pub jawaban_utama: String,
    #[serde(default)]
    pub ada_bug: Option<bool>,
    #[serde(default)]
    pub detail_bug: String,
    #[serde(default)]
    pub saran_lain: String,
    #[serde(default)]
    pub low_quality: bool,
    #[serde(default)]
    pub reward_eligible: bool,
    #[serde(default)]
    pub konteks_teknis: Option<TechContext>,
    #[serde(default)]
    pub client_request_id: Option<String>,
    #[serde(default)]
    pub dibaca: bool,
    #[serde(default)]
    pub anonymized_at: Option<u64>,
    pub created_at: u64,
}

fn default_source_type() -> String {
    "general".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackSummary {
    pub total_count: usize,
    pub unread_count: usize,
    pub winner_count: usize,
    pub winner_avg_rating: Option<f64>,
    pub other_count: usize,
    pub other_avg_rating: Option<f64>,
}

#[derive(Debug, Clone, Default)]
pub struct FeedbackFilter {
    pub source_type: Option<String>,
    pub tournament_code: Option<String>,
    pub rating: Option<u8>,
    pub ada_bug: Option<bool>,
    pub unread_only: bool,
    pub low_quality_only: bool,
}

#[derive(Debug, Clone)]
pub struct ValidatedWinnerFeedback {
    pub rating: u8,
    pub topik: String,
    pub jawaban_utama: String,
    pub ada_bug: bool,
    pub detail_bug: String,
    pub saran_lain: String,
    pub low_quality: bool,
}

#[derive(Debug, Clone)]
pub struct ValidatedPostMatchFeedback {
    pub rating: u8,
    pub jawaban_utama: String,
    pub low_quality: bool,
}

#[derive(Debug, Clone)]
pub struct ValidatedSurveyFeedback {
    pub rating: Option<u8>,
    pub jawaban_utama: String,
    pub ada_bug: Option<bool>,
    pub detail_bug: String,
    pub low_quality: bool,
}

#[derive(Debug, Clone)]
pub struct ValidatedProblemReport {
    pub topik: String,
    pub jawaban_utama: String,
    pub low_quality: bool,
}

#[derive(Debug, Clone)]
pub struct StructuredFeedbackInput {
    pub source_type: String,
    pub claim_kind: Option<String>,
    pub tournament_code: Option<String>,
    pub game_name: Option<String>,
    pub match_id: Option<String>,
    pub participant_id: Option<String>,
    pub display_name: String,
    pub rating: Option<u8>,
    pub topik: Option<String>,
    pub jawaban_utama: String,
    pub ada_bug: Option<bool>,
    pub detail_bug: String,
    pub saran_lain: String,
    pub low_quality: bool,
    pub reward_eligible: bool,
    pub konteks_teknis: Option<TechContext>,
    pub client_request_id: Option<String>,
}

fn compose_combining_pair(base: char, mark: char) -> Option<char> {
    match (base, mark) {
        ('A', '\u{0300}') => Some('\u{00C0}'),
        ('A', '\u{0301}') => Some('\u{00C1}'),
        ('A', '\u{0302}') => Some('\u{00C2}'),
        ('A', '\u{0303}') => Some('\u{00C3}'),
        ('A', '\u{0308}') => Some('\u{00C4}'),
        ('a', '\u{0300}') => Some('\u{00E0}'),
        ('a', '\u{0301}') => Some('\u{00E1}'),
        ('a', '\u{0302}') => Some('\u{00E2}'),
        ('a', '\u{0303}') => Some('\u{00E3}'),
        ('a', '\u{0308}') => Some('\u{00E4}'),
        ('E', '\u{0300}') => Some('\u{00C8}'),
        ('E', '\u{0301}') => Some('\u{00C9}'),
        ('E', '\u{0302}') => Some('\u{00CA}'),
        ('E', '\u{0308}') => Some('\u{00CB}'),
        ('e', '\u{0300}') => Some('\u{00E8}'),
        ('e', '\u{0301}') => Some('\u{00E9}'),
        ('e', '\u{0302}') => Some('\u{00EA}'),
        ('e', '\u{0308}') => Some('\u{00EB}'),
        ('I', '\u{0300}') => Some('\u{00CC}'),
        ('I', '\u{0301}') => Some('\u{00CD}'),
        ('I', '\u{0302}') => Some('\u{00CE}'),
        ('I', '\u{0308}') => Some('\u{00CF}'),
        ('i', '\u{0300}') => Some('\u{00EC}'),
        ('i', '\u{0301}') => Some('\u{00ED}'),
        ('i', '\u{0302}') => Some('\u{00EE}'),
        ('i', '\u{0308}') => Some('\u{00EF}'),
        ('N', '\u{0303}') => Some('\u{00D1}'),
        ('n', '\u{0303}') => Some('\u{00F1}'),
        ('O', '\u{0300}') => Some('\u{00D2}'),
        ('O', '\u{0301}') => Some('\u{00D3}'),
        ('O', '\u{0302}') => Some('\u{00D4}'),
        ('O', '\u{0303}') => Some('\u{00D5}'),
        ('O', '\u{0308}') => Some('\u{00D6}'),
        ('o', '\u{0300}') => Some('\u{00F2}'),
        ('o', '\u{0301}') => Some('\u{00F3}'),
        ('o', '\u{0302}') => Some('\u{00F4}'),
        ('o', '\u{0303}') => Some('\u{00F5}'),
        ('o', '\u{0308}') => Some('\u{00F6}'),
        ('U', '\u{0300}') => Some('\u{00D9}'),
        ('U', '\u{0301}') => Some('\u{00DA}'),
        ('U', '\u{0302}') => Some('\u{00DB}'),
        ('U', '\u{0308}') => Some('\u{00DC}'),
        ('u', '\u{0300}') => Some('\u{00F9}'),
        ('u', '\u{0301}') => Some('\u{00FA}'),
        ('u', '\u{0302}') => Some('\u{00FB}'),
        ('u', '\u{0308}') => Some('\u{00FC}'),
        _ => None,
    }
}

fn compose_nfc_and_fullwidth(raw: &str) -> String {
    let mut folded = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let code = ch as u32;
        let mapped = if (0xFF01..=0xFF5E).contains(&code) {
            char::from_u32(code - 0xFEE0).unwrap_or(ch)
        } else {
            ch
        };
        if let Some(prev) = folded.chars().last() {
            if let Some(composed) = compose_combining_pair(prev, mapped) {
                folded.pop();
                folded.push(composed);
                continue;
            }
        }
        folded.push(mapped);
    }
    folded
}

pub fn normalize_feedback_text(raw: &str) -> String {
    let folded = compose_nfc_and_fullwidth(raw);
    let mut out = String::with_capacity(folded.len());
    let mut prev_space = true;
    for ch in folded.chars() {
        let code = ch as u32;
        if matches!(ch, '\t' | '\n' | '\r' | '\x0B' | '\x0C') || ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
            continue;
        }
        let blocked_invisible_or_control = matches!(
            code,
            0x0000..=0x001F
                | 0x007F..=0x009F
                | 0x00AD
                | 0x034F
                | 0x061C
                | 0x115F
                | 0x1160
                | 0x17B4
                | 0x17B5
                | 0x180E
                | 0x200B..=0x200F
                | 0x2028..=0x202F
                | 0x2060..=0x206F
                | 0x3164
                | 0xFEFF
                | 0xFFA0
        );
        if blocked_invisible_or_control {
            continue;
        }
        out.push(ch);
        prev_space = false;
    }
    out.trim().to_string()
}

pub fn detect_low_quality(normalized: &str) -> bool {
    if normalized.is_empty() {
        return false;
    }
    let chars: Vec<char> = normalized.chars().collect();
    let len = chars.len();
    if len == 0 {
        return false;
    }

    let mut run: usize = 0;
    let mut prev: Option<char> = None;
    let mut unique_set: HashSet<char> = HashSet::new();
    for ch in &chars {
        let low = ch.to_ascii_lowercase();
        unique_set.insert(low);
        if low != ' ' && Some(low) == prev {
            run += 1;
            if run >= LOW_QUALITY_REPEAT_RUN {
                return true;
            }
        } else {
            prev = Some(low);
            run = if low == ' ' { 0 } else { 1 };
        }
    }

    if len >= LOW_QUALITY_MIN_CHARS_FOR_RATIO && unique_set.len() * 4 < len {
        return true;
    }

    const EDGE_PUNCT: &[char] = &[
        '.', ',', '!', '?', ';', ':', '\'', '"', '(', ')', '-', '_', '[', ']', '{', '}', '<', '>',
    ];
    let words: Vec<String> = normalized
        .split(' ')
        .map(|tok| tok.trim_matches(EDGE_PUNCT).to_ascii_lowercase())
        .filter(|w| !w.is_empty())
        .collect();

    if words.len() < LOW_QUALITY_MIN_WORDS {
        return true;
    }

    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut max_count: usize = 0;
    for w in &words {
        let entry = counts.entry(w.clone()).or_insert(0);
        *entry += 1;
        if *entry > max_count {
            max_count = *entry;
        }
    }
    if max_count * 5 > words.len() * 3 {
        return true;
    }

    false
}

pub fn is_valid_topic(topic: &str) -> bool {
    FEEDBACK_TOPICS.contains(&topic)
}

pub fn validate_winner_claim_feedback(
    rating: Option<u8>,
    topik: Option<&str>,
    jawaban_utama: Option<&str>,
    ada_bug: Option<bool>,
    detail_bug: Option<&str>,
    saran_lain: Option<&str>,
) -> Result<ValidatedWinnerFeedback, String> {
    let Some(r) = rating else {
        return Err("Pilih rating pengalaman antara 1 sampai 5.".to_string());
    };
    if !(1..=5).contains(&r) {
        return Err("Pilih rating pengalaman antara 1 sampai 5.".to_string());
    }
    let clean_topic = normalize_feedback_text(topik.unwrap_or(""));
    if !is_valid_topic(&clean_topic) {
        return Err("Pilih salah satu topik utama masukan.".to_string());
    }
    let clean_main = normalize_feedback_text(jawaban_utama.unwrap_or(""));
    let main_len = clean_main.chars().count();
    if main_len < MAIN_ANSWER_MIN {
        return Err(format!(
            "Ceritakan minimal {MAIN_ANSWER_MIN} karakter agar kami bisa memahami masukanmu."
        ));
    }
    if main_len > MAIN_ANSWER_MAX {
        return Err(format!("Jawaban utama maksimal {MAIN_ANSWER_MAX} karakter."));
    }
    let Some(has_bug) = ada_bug else {
        return Err("Pilih apakah kamu mengalami bug atau lag.".to_string());
    };
    let clean_bug_detail = if has_bug {
        let d = normalize_feedback_text(detail_bug.unwrap_or(""));
        if d.chars().count() > BUG_DETAIL_MAX {
            return Err(format!("Penjelasan bug maksimal {BUG_DETAIL_MAX} karakter."));
        }
        d
    } else {
        String::new()
    };
    let clean_other = normalize_feedback_text(saran_lain.unwrap_or(""));
    if clean_other.chars().count() > OTHER_SUGGESTION_MAX {
        return Err(format!("Saran lain maksimal {OTHER_SUGGESTION_MAX} karakter."));
    }
    let low_quality = detect_low_quality(&clean_main);
    Ok(ValidatedWinnerFeedback {
        rating: r,
        topik: clean_topic,
        jawaban_utama: clean_main,
        ada_bug: has_bug,
        detail_bug: clean_bug_detail,
        saran_lain: clean_other,
        low_quality,
    })
}

pub fn validate_post_match_feedback(
    rating: Option<u8>,
    jawaban_utama: Option<&str>,
) -> Result<ValidatedPostMatchFeedback, String> {
    let Some(r) = rating else {
        return Err("Pilih rating pengalaman antara 1 sampai 5.".to_string());
    };
    if !(1..=5).contains(&r) {
        return Err("Pilih rating pengalaman antara 1 sampai 5.".to_string());
    }
    let clean_main = normalize_feedback_text(jawaban_utama.unwrap_or(""));
    if clean_main.chars().count() > POST_MATCH_COMMENT_MAX {
        return Err(format!(
            "Komentar maksimal {POST_MATCH_COMMENT_MAX} karakter."
        ));
    }
    let low_quality = if clean_main.is_empty() {
        false
    } else {
        detect_low_quality(&clean_main)
    };
    Ok(ValidatedPostMatchFeedback {
        rating: r,
        jawaban_utama: clean_main,
        low_quality,
    })
}

pub fn validate_survey_feedback(
    rating: Option<u8>,
    jawaban_utama: Option<&str>,
    ada_bug: Option<bool>,
    detail_bug: Option<&str>,
) -> Result<ValidatedSurveyFeedback, String> {
    if let Some(r) = rating {
        if !(1..=5).contains(&r) {
            return Err("Rating survei harus antara 1 sampai 5.".to_string());
        }
    }
    let clean_main = normalize_feedback_text(jawaban_utama.unwrap_or(""));
    if clean_main.chars().count() > MAIN_ANSWER_MAX {
        return Err(format!(
            "Jawaban survei maksimal {MAIN_ANSWER_MAX} karakter."
        ));
    }
    let clean_bug_detail = if ada_bug == Some(true) {
        let d = normalize_feedback_text(detail_bug.unwrap_or(""));
        if d.chars().count() > BUG_DETAIL_MAX {
            return Err(format!("Penjelasan bug maksimal {BUG_DETAIL_MAX} karakter."));
        }
        d
    } else {
        String::new()
    };
    if rating.is_none() && clean_main.is_empty() && ada_bug.is_none() {
        return Err("Isi minimal satu pertanyaan sebelum mengirim survei.".to_string());
    }
    let low_quality = if clean_main.is_empty() {
        false
    } else {
        detect_low_quality(&clean_main)
    };
    Ok(ValidatedSurveyFeedback {
        rating,
        jawaban_utama: clean_main,
        ada_bug,
        detail_bug: clean_bug_detail,
        low_quality,
    })
}

pub fn validate_problem_report(
    topik: Option<&str>,
    jawaban_utama: Option<&str>,
) -> Result<ValidatedProblemReport, String> {
    let clean_topic = normalize_feedback_text(topik.unwrap_or(""));
    if !is_valid_topic(&clean_topic) {
        return Err("Pilih salah satu topik masalah.".to_string());
    }
    let clean_main = normalize_feedback_text(jawaban_utama.unwrap_or(""));
    let len = clean_main.chars().count();
    if len < PROBLEM_DESC_MIN {
        return Err(format!(
            "Jelaskan masalah minimal {PROBLEM_DESC_MIN} karakter."
        ));
    }
    if len > PROBLEM_DESC_MAX {
        return Err(format!(
            "Deskripsi masalah maksimal {PROBLEM_DESC_MAX} karakter."
        ));
    }
    let low_quality = detect_low_quality(&clean_main);
    Ok(ValidatedProblemReport {
        topik: clean_topic,
        jawaban_utama: clean_main,
        low_quality,
    })
}

pub fn sanitize_tech_context(
    browser_family: Option<&str>,
    viewport: Option<&str>,
    app_version: Option<&str>,
    timestamp: Option<&str>,
    tournament_code: Option<&str>,
    match_id: Option<&str>,
) -> TechContext {
    let take_clean = |raw: Option<&str>, max_len: usize, fallback: &str| -> String {
        let cleaned = normalize_feedback_text(raw.unwrap_or(""));
        let sliced: String = cleaned.chars().take(max_len).collect();
        if sliced.is_empty() {
            fallback.to_string()
        } else {
            sliced
        }
    };
    TechContext {
        tournament_code: tournament_code.map(|c| {
            normalize_feedback_text(c)
                .chars()
                .take(16)
                .collect()
        }),
        match_id: match_id
            .map(|m| normalize_feedback_text(m).chars().take(32).collect::<String>())
            .filter(|m| !m.is_empty()),
        browser_family: take_clean(browser_family, 40, "Tidak diketahui"),
        viewport: take_clean(viewport, 24, "-"),
        app_version: take_clean(app_version, 24, APP_VERSION),
        timestamp: take_clean(timestamp, 32, &now_ms().to_string()),
    }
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
            name: final_name.clone(),
            message: clean_msg.clone(),
            page: if clean_page.is_empty() {
                "landing".to_string()
            } else {
                clean_page
            },
            source_type: "general".to_string(),
            claim_kind: None,
            source_label: None,
            tournament_code: None,
            game_name: None,
            match_id: None,
            participant_id: None,
            display_name: Some(final_name),
            rating: None,
            topik: None,
            jawaban_utama: clean_msg,
            ada_bug: None,
            detail_bug: String::new(),
            saran_lain: String::new(),
            low_quality: false,
            reward_eligible: false,
            konteks_teknis: None,
            client_request_id: None,
            dibaca: false,
            anonymized_at: None,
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

    pub fn submit_structured(
        &self,
        input: StructuredFeedbackInput,
    ) -> Result<(FeedbackEntry, bool), (StatusCode, &'static str)> {
        let mut guard = self.items.lock().unwrap_or_else(|e| e.into_inner());

        let clean_req_id = input
            .client_request_id
            .as_deref()
            .map(normalize_feedback_text)
            .map(|s| s.chars().take(80).collect::<String>())
            .filter(|s| !s.is_empty());

        if let Some(ref req_id) = clean_req_id {
            if let Some(existing) = guard
                .iter()
                .find(|item| item.client_request_id.as_deref() == Some(req_id.as_str()))
            {
                return Ok((existing.clone(), true));
            }
        }

        let clean_claim_kind = if input.source_type == "winner_claim" {
            Some(if input.claim_kind.as_deref() == Some("runner_up_transfer") {
                "runner_up_transfer".to_string()
            } else {
                "winner_original".to_string()
            })
        } else {
            None
        };

        if let (Some(tcode), Some(pid)) = (
            input.tournament_code.as_deref(),
            input.participant_id.as_deref(),
        ) {
            if input.source_type == "winner_claim" {
                if let Some(existing) = guard.iter().find(|item| {
                    item.source_type == "winner_claim"
                        && item.tournament_code.as_deref() == Some(tcode)
                        && item.participant_id.as_deref() == Some(pid)
                        && item.claim_kind == clean_claim_kind
                }) {
                    return Ok((existing.clone(), true));
                }
            } else if matches!(
                input.source_type.as_str(),
                "participant_post_match" | "participant_survey"
            ) {
                if let Some(existing) = guard.iter().find(|item| {
                    item.source_type == input.source_type
                        && item.tournament_code.as_deref() == Some(tcode)
                        && item.participant_id.as_deref() == Some(pid)
                        && item.match_id == input.match_id
                }) {
                    return Ok((existing.clone(), true));
                }
            } else if input.source_type == "problem_report" {
                if let Some(existing) = guard.iter().find(|item| {
                    item.source_type == "problem_report"
                        && item.tournament_code.as_deref() == Some(tcode)
                        && item.participant_id.as_deref() == Some(pid)
                        && item.match_id == input.match_id
                        && item.jawaban_utama == input.jawaban_utama
                }) {
                    return Ok((existing.clone(), true));
                }
            }
        }

        let clean_display = sanitize_chat_text(&input.display_name)
            .chars()
            .take(MAX_FEEDBACK_NAME_LEN)
            .collect::<String>();
        let final_display = if clean_display.is_empty() {
            "Peserta".to_string()
        } else {
            clean_display
        };

        let source_label = if input.source_type == "winner_claim" {
            input.tournament_code.as_ref().map(|code| {
                let gname = input.game_name.as_deref().unwrap_or(code.as_str());
                format!("Juara Turnamen {code} - {gname}")
            })
        } else {
            input.tournament_code.as_ref().map(|code| {
                if let Some(ref gname) = input.game_name {
                    format!("Turnamen {code} - {gname}")
                } else {
                    format!("Turnamen {code}")
                }
            })
        };

        let category = match input.topik.as_deref() {
            Some("Bug / Delay / Koneksi") => "bug",
            _ if input.ada_bug == Some(true) => "bug",
            Some("Tampilan HP / Desktop") => "ui",
            Some("Lainnya") => "lainnya",
            _ => "saran",
        }
        .to_string();

        let summary_msg: String = if !input.jawaban_utama.is_empty() {
            input.jawaban_utama.chars().take(1000).collect()
        } else if !input.detail_bug.is_empty() {
            input.detail_bug.chars().take(1000).collect()
        } else if !input.saran_lain.is_empty() {
            input.saran_lain.chars().take(1000).collect()
        } else if let Some(r) = input.rating {
            format!("Rating {r}/5")
        } else {
            "-".to_string()
        };

        let page = input
            .tournament_code
            .as_ref()
            .map(|c| format!("turnamen-{c}"))
            .unwrap_or_else(|| "turnamen".to_string());

        let entry = FeedbackEntry {
            id: format!("fb_{}", &Uuid::new_v4().simple().to_string()[..12]),
            category,
            name: final_display.clone(),
            message: summary_msg,
            page,
            source_type: input.source_type,
            claim_kind: clean_claim_kind,
            source_label,
            tournament_code: input.tournament_code,
            game_name: input.game_name,
            match_id: input.match_id,
            participant_id: input.participant_id,
            display_name: Some(final_display),
            rating: input.rating,
            topik: input.topik,
            jawaban_utama: input.jawaban_utama,
            ada_bug: input.ada_bug,
            detail_bug: input.detail_bug,
            saran_lain: input.saran_lain,
            low_quality: input.low_quality,
            reward_eligible: input.reward_eligible,
            konteks_teknis: input.konteks_teknis,
            client_request_id: clean_req_id,
            dibaca: false,
            anonymized_at: None,
            created_at: now_ms(),
        };

        if guard.len() >= MAX_FEEDBACK_ITEMS {
            let mut snapshot = guard.clone();
            snapshot.pop_front();
            snapshot.push_back(entry.clone());
            self.rewrite_file_strict(&snapshot).map_err(|_| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Masukan belum tersimpan, coba lagi.",
                )
            })?;
            *guard = snapshot;
        } else {
            self.append_file_strict(&entry).map_err(|_| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Masukan belum tersimpan, coba lagi.",
                )
            })?;
            guard.push_back(entry.clone());
        }

        Ok((entry, false))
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

    pub fn list_filtered(&self, filter: &FeedbackFilter) -> (Vec<FeedbackEntry>, FeedbackSummary) {
        let guard = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let mut winner_count: usize = 0;
        let mut winner_sum: u64 = 0;
        let mut other_count: usize = 0;
        let mut other_sum: u64 = 0;
        let mut unread_count: usize = 0;

        for item in guard.iter() {
            if !item.dibaca {
                unread_count += 1;
            }
            if let Some(r) = item.rating {
                if item.source_type == "winner_claim" {
                    winner_count += 1;
                    winner_sum += u64::from(r);
                } else {
                    other_count += 1;
                    other_sum += u64::from(r);
                }
            }
        }

        let summary = FeedbackSummary {
            total_count: guard.len(),
            unread_count,
            winner_count,
            winner_avg_rating: if winner_count > 0 {
                Some(((winner_sum as f64 / winner_count as f64) * 100.0).round() / 100.0)
            } else {
                None
            },
            other_count,
            other_avg_rating: if other_count > 0 {
                Some(((other_sum as f64 / other_count as f64) * 100.0).round() / 100.0)
            } else {
                None
            },
        };

        let items = guard
            .iter()
            .rev()
            .filter(|item| {
                if let Some(ref st) = filter.source_type {
                    if !st.is_empty() && item.source_type != *st {
                        return false;
                    }
                }
                if let Some(ref tc) = filter.tournament_code {
                    if !tc.is_empty()
                        && item
                            .tournament_code
                            .as_deref()
                            .unwrap_or("")
                            .to_ascii_uppercase()
                            != tc.to_ascii_uppercase()
                    {
                        return false;
                    }
                }
                if let Some(r) = filter.rating {
                    if item.rating != Some(r) {
                        return false;
                    }
                }
                if let Some(ab) = filter.ada_bug {
                    if item.ada_bug != Some(ab) {
                        return false;
                    }
                }
                if filter.unread_only && item.dibaca {
                    return false;
                }
                if filter.low_quality_only && !item.low_quality {
                    return false;
                }
                true
            })
            .cloned()
            .collect();

        (items, summary)
    }

    pub fn mark_read(&self, id: &str, dibaca: bool) -> Result<FeedbackEntry, (StatusCode, &'static str)> {
        let target = id.trim();
        if target.is_empty() {
            return Err((StatusCode::BAD_REQUEST, "ID masukan wajib diisi."));
        }
        let mut guard = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let Some(pos) = guard.iter().position(|e| e.id == target) else {
            return Err((StatusCode::NOT_FOUND, "Masukan tidak ditemukan."));
        };
        guard[pos].dibaca = dibaca;
        let updated = guard[pos].clone();
        self.rewrite_file_locked(&guard);
        Ok(updated)
    }

    pub fn anonymize_participant(&self, participant_id: &str, tournament_code: Option<&str>) -> usize {
        let target_pid = participant_id.trim();
        if target_pid.is_empty() {
            return 0;
        }
        let target_code = tournament_code.map(|c| c.trim().to_ascii_uppercase());
        let mut guard = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let mut count = 0;
        let now = now_ms();
        for item in guard.iter_mut() {
            if item.participant_id.as_deref() == Some(target_pid)
                && target_code
                    .as_deref()
                    .is_none_or(|c| item.tournament_code.as_deref() == Some(c))
            {
                item.name = "Peserta Dihapus".to_string();
                item.display_name = Some("Peserta Dihapus".to_string());
                item.participant_id = None;
                item.anonymized_at = Some(now);
                count += 1;
            }
        }
        if count > 0 {
            self.rewrite_file_locked(&guard);
        }
        count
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

    fn append_file_strict(&self, entry: &FeedbackEntry) -> Result<(), String> {
        if let Some(parent) = self.store_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
        }
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.store_path)
            .map_err(|e| e.to_string())?;
        let line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
        writeln!(file, "{line}").map_err(|e| e.to_string())?;
        Ok(())
    }

    fn rewrite_file_strict(&self, entries: &VecDeque<FeedbackEntry>) -> Result<(), String> {
        if let Some(parent) = self.store_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
        }
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&self.store_path)
            .map_err(|e| e.to_string())?;
        for entry in entries {
            let line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
            writeln!(file, "{line}").map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn append_file_locked(&self, entry: &FeedbackEntry) {
        if let Err(e) = self.append_file_strict(entry) {
            tracing::warn!(error = %e, path = %self.store_path.display(), "Gagal menulis feedback ke disk");
        }
    }

    fn rewrite_file_locked(&self, entries: &VecDeque<FeedbackEntry>) {
        if let Err(e) = self.rewrite_file_strict(entries) {
            tracing::warn!(error = %e, path = %self.store_path.display(), "Gagal menulis ulang file feedback");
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

    const CONTRACT_JSON: &str = include_str!("../../shared/feedbackContract.json");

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

    #[test]
    fn contract_fixtures_match_shared_json() {
        let parsed: serde_json::Value = serde_json::from_str(CONTRACT_JSON).expect("valid contract json");
        let fixtures = parsed["fixtures"].as_array().expect("fixtures array");
        for fx in fixtures {
            let name = fx["name"].as_str().unwrap_or("fixture");
            let rating = fx["rating"].as_u64().map(|n| n as u8);
            let topik = fx["topik"].as_str();
            let base_j = fx["jawabanUtama"].as_str().unwrap_or("");
            let rep = fx["repeatJawaban"].as_u64().unwrap_or(1) as usize;
            let full_j = base_j.repeat(rep);
            let ada_bug = fx["adaBug"].as_bool();
            let detail_bug = fx["detailBug"].as_str();
            let res = validate_winner_claim_feedback(
                rating,
                topik,
                Some(&full_j),
                ada_bug,
                detail_bug,
                None,
            );
            let expected_ok = fx["expectedOk"].as_bool().unwrap();
            assert_eq!(res.is_ok(), expected_ok, "fixture {name} ok mismatch: {res:?}");
            if let Ok(valid) = res {
                if let Some(exp_low) = fx["expectedLowQuality"].as_bool() {
                    assert_eq!(valid.low_quality, exp_low, "fixture {name} lowQuality mismatch");
                }
                if let Some(exp_norm) = fx["expectedNormalized"].as_str() {
                    assert_eq!(valid.jawaban_utama, exp_norm, "fixture {name} normalized mismatch");
                }
            }
        }
    }
}
