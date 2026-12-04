use std::collections::{HashMap, VecDeque};
use std::time::{SystemTime, UNIX_EPOCH};

use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::Sha256;

use crate::protocol::ChatMessageDto;

pub const MAX_CHAT_MESSAGE_LENGTH: usize = 200;
pub const MAX_CHAT_HISTORY: usize = 60;
pub const CHAT_MIN_INTERVAL_MS: u64 = 600;
pub const CHAT_BURST_LIMIT: usize = 6;
pub const CHAT_BURST_WINDOW_MS: u64 = 8_000;

type HmacSha256 = Hmac<Sha256>;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn contains_dangerous_code_pattern(raw: &str) -> bool {
    let lower = raw.to_lowercase();
    const PATTERNS: &[&str] = &[
        "<script",
        "</script",
        "<iframe",
        "<svg",
        "<img",
        "<object",
        "<embed",
        "<style",
        "<link",
        "<form",
        "javascript:",
        "vbscript:",
        "data:text/html",
        "onerror=",
        "onload=",
        "onclick=",
        "onmouseover=",
        "onfocus=",
        "eval(",
        "function(",
        "document.cookie",
        "document.write",
        "window.location",
        "innerhtml",
        "outerhtml",
        "<?php",
        "drop table",
        "delete from",
        "union select",
        "insert into",
        ";--",
        "process.env",
        "require(",
    ];
    PATTERNS.iter().any(|pat| lower.contains(pat))
}

pub fn sanitize_chat_text(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len().min(MAX_CHAT_MESSAGE_LENGTH));
    let mut prev_space = true;

    for ch in raw.chars() {
        let is_control_or_bidi = matches!(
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

        let normalized = if is_control_or_bidi || ch.is_whitespace() {
            ' '
        } else {
            ch
        };

        if normalized == ' ' {
            if !prev_space {
                cleaned.push(' ');
            }
            prev_space = true;
        } else {
            cleaned.push(normalized);
            prev_space = false;
        }

        if cleaned.chars().count() >= MAX_CHAT_MESSAGE_LENGTH {
            break;
        }
    }

    cleaned.trim().to_string()
}

pub struct RoomChatState {
    salt: [u8; 16],
    history: VecDeque<(u64, ChatMessageDto)>,
    seq: u64,
    joined_seq: HashMap<String, u64>,
    cooldowns: HashMap<String, Vec<u64>>,
}

impl Default for RoomChatState {
    fn default() -> Self {
        Self::new()
    }
}

impl RoomChatState {
    pub fn new() -> Self {
        let mut salt = [0u8; 16];
        rand::rng().fill_bytes(&mut salt);
        Self {
            salt,
            history: VecDeque::with_capacity(MAX_CHAT_HISTORY),
            seq: 0,
            joined_seq: HashMap::new(),
            cooldowns: HashMap::new(),
        }
    }

    pub fn mark_player_joined(&mut self, player_id: &str) {
        if !player_id.is_empty() {
            self.joined_seq
                .entry(player_id.to_string())
                .or_insert(self.seq);
        }
    }

    pub fn remove_player(&mut self, player_id: &str) {
        self.joined_seq.remove(player_id);
        self.cooldowns.remove(player_id);
    }

    pub fn player_tag(&self, player_id: &str) -> String {
        if player_id.is_empty() {
            return String::new();
        }
        let mut mac = HmacSha256::new_from_slice(&self.salt)
            .expect("HMAC accepts any key length");
        mac.update(player_id.as_bytes());
        let digest = mac.finalize().into_bytes();
        let mut out = String::with_capacity(12);
        for byte in digest.iter().take(6) {
            use std::fmt::Write;
            let _ = write!(&mut out, "{byte:02x}");
        }
        out
    }

    pub fn append_message(
        &mut self,
        player_id: &str,
        sender_name: &str,
        sender_seat: isize,
        raw_text: &str,
    ) -> Result<ChatMessageDto, (&'static str, &'static str, u16)> {
        if contains_dangerous_code_pattern(raw_text) {
            return Err((
                "UNSAFE_CHAT_INPUT",
                "Pesan mengandung pola kode atau skrip yang tidak diizinkan.",
                400,
            ));
        }

        let clean_text = sanitize_chat_text(raw_text);
        if clean_text.is_empty() {
            return Err(("INVALID_CHAT", "Pesan chat tidak boleh kosong.", 400));
        }

        let now = now_ms();
        let timestamps = self.cooldowns.entry(player_id.to_string()).or_default();
        let last_at = timestamps.last().copied().unwrap_or(0);
        timestamps.retain(|&t| now.saturating_sub(t) < CHAT_BURST_WINDOW_MS);

        if now.saturating_sub(last_at) < CHAT_MIN_INTERVAL_MS
            || timestamps.len() >= CHAT_BURST_LIMIT
        {
            return Err((
                "CHAT_THROTTLED",
                "Terlalu cepat mengirim pesan. Tunggu sebentar ya.",
                429,
            ));
        }

        timestamps.push(now);
        self.seq += 1;

        let clean_sender = sender_name.trim();
        let dto = ChatMessageDto {
            id: format!("chat_{now}_{}", self.seq),
            sender_tag: self.player_tag(player_id),
            sender_seat,
            sender_name: if clean_sender.is_empty() {
                "Pemain".to_string()
            } else {
                clean_sender.to_string()
            },
            text: clean_text,
            at: now,
        };

        if self.history.len() >= MAX_CHAT_HISTORY {
            self.history.pop_front();
        }
        self.history.push_back((self.seq, dto.clone()));

        Ok(dto)
    }

    pub fn history_for_player(&self, player_id: Option<&str>) -> Vec<ChatMessageDto> {
        let Some(pid) = player_id else {
            return Vec::new();
        };
        let Some(&since_seq) = self.joined_seq.get(pid) else {
            return Vec::new();
        };
        self.history
            .iter()
            .filter(|(seq, _)| *seq > since_seq)
            .map(|(_, dto)| dto.clone())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_control_chars_and_limits_length() {
        let raw = format!("\u{0000}  Halo\t\n{}  ", "a".repeat(250));
        let clean = sanitize_chat_text(&raw);
        assert!(clean.starts_with("Halo "));
        assert!(clean.chars().count() <= MAX_CHAT_MESSAGE_LENGTH);
    }

    #[test]
    fn chat_rate_limit_blocks_rapid_burst() {
        let mut chat = RoomChatState::new();
        assert!(chat.append_message("p1", "Budi", 0, "hai").is_ok());
        let second = chat.append_message("p1", "Budi", 0, "halo");
        assert!(matches!(second, Err(("CHAT_THROTTLED", _, 429))));
    }

    #[test]
    fn blocks_code_and_xss_paste_payloads() {
        let mut chat = RoomChatState::new();
        for payload in [
            "<script>alert(1)</script>",
            "<img src=x onerror=alert(1)>",
            "javascript:alert(1)",
            "DROP TABLE users;",
        ] {
            let res = chat.append_message("p1", "Budi", 0, payload);
            assert!(matches!(res, Err(("UNSAFE_CHAT_INPUT", _, 400))));
        }
        assert!(chat.append_message("p1", "Budi", 0, "Gas main 2+2=4! :)").is_ok());
    }

    #[test]
    fn new_joiner_cannot_read_old_chat_history() {
        let mut chat = RoomChatState::new();
        chat.mark_player_joined("p1");
        assert!(chat.append_message("p1", "Host", 0, "Pesan lama").is_ok());

        chat.mark_player_joined("p2");
        assert!(chat.history_for_player(Some("p2")).is_empty());
        assert_eq!(chat.history_for_player(Some("p1")).len(), 1);

        assert!(chat.append_message("p2", "Tamu", 1, "Pesan baru").is_ok());
        let p2_hist = chat.history_for_player(Some("p2"));
        assert_eq!(p2_hist.len(), 1);
        assert_eq!(p2_hist[0].text, "Pesan baru");
        assert_eq!(chat.history_for_player(Some("p1")).len(), 2);
    }
}
