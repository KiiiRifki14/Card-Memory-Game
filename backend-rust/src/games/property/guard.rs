use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::protocol::ServerMessage;

pub const PROPERTY_MAX_FRAME_BYTES: usize = 16 * 1024;
pub const PROPERTY_MAX_JSON_DEPTH: usize = 12;
pub const PROPERTY_MAX_STRING_LEN: usize = 256;
pub const PROPERTY_MAX_ACTION_ID_LEN: usize = 64;
pub const PROPERTY_MAX_TITLES_ARRAY: usize = 28;
pub const PROPERTY_MAX_CARDS_ARRAY: usize = 2;

pub const PROPERTY_OUTBOUND_MAX_MSGS: usize = 32;
pub const PROPERTY_OUTBOUND_MAX_BYTES: usize = 512 * 1024;
pub const PROPERTY_ABUSE_STRIKE_LIMIT: usize = 5;
pub const PROPERTY_ABUSE_WINDOW_SECS: u64 = 60;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PropertyGuardError {
    pub code: &'static str,
    pub message: String,
    pub status: u16,
    pub close_code: Option<u16>,
    pub counts_as_abuse: bool,
}

impl PropertyGuardError {
    pub fn new(
        code: &'static str,
        message: impl Into<String>,
        status: u16,
        close_code: Option<u16>,
        counts_as_abuse: bool,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            status,
            close_code,
            counts_as_abuse,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PropertyActionWire {
    pub room_id: String,
    pub match_id: String,
    pub action_id: String,
    pub expected_revision: u64,
    pub turn_id: u64,
    #[serde(default)]
    pub decision_id: Option<u64>,
    #[serde(rename = "type")]
    pub action_type: String,
    #[serde(default)]
    pub payload: Value,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PropertySyncWire {
    pub room_id: String,
    pub match_id: String,
    pub last_revision: u64,
}

/// Scanner JSON ketat (§19.1) sebelum `serde_json` agar dapat menolak:
/// - ukuran UTF-8 > 16 KiB (close 1009)
/// - depth > 12
/// - duplicate keys pada objek mana pun
/// - non-integer / float / NaN / overflow
/// - string > 256 (`actionId` > 64)
/// - array `titles`/`titleIds` > 28 dan `cards`/`heldCardIds` > 2
pub fn validate_property_frame(raw: &str) -> Result<(), PropertyGuardError> {
    if raw.len() > PROPERTY_MAX_FRAME_BYTES {
        return Err(PropertyGuardError::new(
            "PAYLOAD_TOO_LARGE",
            "Ukuran pesan melebihi batas 16 KiB.",
            413,
            Some(1009),
            true,
        ));
    }

    let bytes = raw.as_bytes();
    let mut pos = 0usize;
    skip_ws(bytes, &mut pos);
    parse_value(bytes, &mut pos, 1, None)?;
    skip_ws(bytes, &mut pos);
    if pos != bytes.len() {
        return Err(PropertyGuardError::new(
            "INVALID_JSON",
            "Terdapat karakter sisa setelah akhir JSON.",
            400,
            None,
            true,
        ));
    }
    Ok(())
}

fn skip_ws(bytes: &[u8], pos: &mut usize) {
    while *pos < bytes.len() && matches!(bytes[*pos], b' ' | b'\t' | b'\r' | b'\n') {
        *pos += 1;
    }
}

fn parse_value(
    bytes: &[u8],
    pos: &mut usize,
    depth: usize,
    key_ctx: Option<&str>,
) -> Result<(), PropertyGuardError> {
    if depth > PROPERTY_MAX_JSON_DEPTH {
        return Err(PropertyGuardError::new(
            "INVALID_JSON_DEPTH",
            "Kedalaman JSON melebihi batas maksimum 12.",
            400,
            None,
            true,
        ));
    }
    skip_ws(bytes, pos);
    let Some(&b) = bytes.get(*pos) else {
        return Err(PropertyGuardError::new(
            "INVALID_JSON",
            "JSON terpotong tidak lengkap.",
            400,
            None,
            true,
        ));
    };
    match b {
        b'{' => parse_object(bytes, pos, depth),
        b'[' => parse_array(bytes, pos, depth, key_ctx),
        b'"' => {
            let s = parse_string(bytes, pos)?;
            let char_len = s.chars().count();
            if key_ctx == Some("actionId") && (char_len == 0 || char_len > PROPERTY_MAX_ACTION_ID_LEN) {
                return Err(PropertyGuardError::new(
                    "INVALID_FIELD_LENGTH",
                    "actionId harus berukuran 1..=64 karakter.",
                    400,
                    None,
                    true,
                ));
            }
            if char_len > PROPERTY_MAX_STRING_LEN {
                return Err(PropertyGuardError::new(
                    "INVALID_FIELD_LENGTH",
                    "Panjang string melebihi batas 256 karakter.",
                    400,
                    None,
                    true,
                ));
            }
            Ok(())
        }
        b't' => parse_literal(bytes, pos, b"true"),
        b'f' => parse_literal(bytes, pos, b"false"),
        b'n' => parse_literal(bytes, pos, b"null"),
        b'-' | b'0'..=b'9' => parse_integer(bytes, pos),
        _ => Err(PropertyGuardError::new(
            "INVALID_JSON",
            "Token JSON tidak sah.",
            400,
            None,
            true,
        )),
    }
}

fn parse_literal(bytes: &[u8], pos: &mut usize, lit: &[u8]) -> Result<(), PropertyGuardError> {
    if bytes.get(*pos..*pos + lit.len()) == Some(lit) {
        *pos += lit.len();
        Ok(())
    } else {
        Err(PropertyGuardError::new(
            "INVALID_JSON",
            "Literal JSON tidak valid.",
            400,
            None,
            true,
        ))
    }
}

fn parse_integer(bytes: &[u8], pos: &mut usize) -> Result<(), PropertyGuardError> {
    let start = *pos;
    if bytes.get(*pos) == Some(&b'-') {
        *pos += 1;
    }
    match bytes.get(*pos) {
        Some(b'0') => {
            *pos += 1;
            if matches!(bytes.get(*pos), Some(b'0'..=b'9')) {
                return Err(PropertyGuardError::new(
                    "INVALID_NUMBER",
                    "Angka integer dengan leading zero tidak diizinkan.",
                    400,
                    None,
                    true,
                ));
            }
        }
        Some(b'1'..=b'9') => {
            *pos += 1;
            while matches!(bytes.get(*pos), Some(b'0'..=b'9')) {
                *pos += 1;
            }
        }
        _ => {
            return Err(PropertyGuardError::new(
                "INVALID_NUMBER",
                "Nilai angka tidak valid.",
                400,
                None,
                true,
            ));
        }
    }
    if matches!(bytes.get(*pos), Some(b'.' | b'e' | b'E')) {
        return Err(PropertyGuardError::new(
            "NON_INTEGER_REJECTED",
            "Nilai pecahan/float/eksponen ditolak oleh aturan integer Meja Properti.",
            400,
            None,
            true,
        ));
    }
    let slice = std::str::from_utf8(&bytes[start..*pos]).map_err(|_| {
        PropertyGuardError::new("INVALID_NUMBER", "Angka UTF-8 tidak valid.", 400, None, true)
    })?;
    slice.parse::<i64>().map_err(|_| {
        PropertyGuardError::new(
            "NUMBER_OVERFLOW",
            "Angka melampaui batas aman integer i64.",
            400,
            None,
            true,
        )
    })?;
    Ok(())
}

fn parse_string(bytes: &[u8], pos: &mut usize) -> Result<String, PropertyGuardError> {
    if bytes.get(*pos) != Some(&b'"') {
        return Err(PropertyGuardError::new(
            "INVALID_JSON",
            "Diharapkan pembuka string.",
            400,
            None,
            true,
        ));
    }
    *pos += 1;
    let mut out = String::new();
    while *pos < bytes.len() {
        let b = bytes[*pos];
        if b == b'"' {
            *pos += 1;
            return Ok(out);
        }
        if b < 0x20 {
            return Err(PropertyGuardError::new(
                "INVALID_JSON",
                "Karakter kontrol mentah di dalam string tidak diizinkan.",
                400,
                None,
                true,
            ));
        }
        if b == b'\\' {
            *pos += 1;
            let Some(&esc) = bytes.get(*pos) else {
                return Err(PropertyGuardError::new(
                    "INVALID_JSON",
                    "Escape sequence tidak lengkap.",
                    400,
                    None,
                    true,
                ));
            };
            *pos += 1;
            match esc {
                b'"' => out.push('"'),
                b'\\' => out.push('\\'),
                b'/' => out.push('/'),
                b'b' => out.push('\u{0008}'),
                b'f' => out.push('\u{000C}'),
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'u' => {
                    let Some(hex_slice) = bytes.get(*pos..*pos + 4) else {
                        return Err(PropertyGuardError::new(
                            "INVALID_JSON",
                            "Unicode escape tidak lengkap.",
                            400,
                            None,
                            true,
                        ));
                    };
                    let hex_str = std::str::from_utf8(hex_slice).map_err(|_| {
                        PropertyGuardError::new("INVALID_JSON", "Unicode escape rusak.", 400, None, true)
                    })?;
                    let code = u32::from_str_radix(hex_str, 16).map_err(|_| {
                        PropertyGuardError::new("INVALID_JSON", "Hex unicode tidak sah.", 400, None, true)
                    })?;
                    *pos += 4;
                    let ch = char::from_u32(code).ok_or_else(|| {
                        PropertyGuardError::new(
                            "INVALID_JSON",
                            "Kode unicode surrogate/invalid ditolak.",
                            400,
                            None,
                            true,
                        )
                    })?;
                    out.push(ch);
                }
                _ => {
                    return Err(PropertyGuardError::new(
                        "INVALID_JSON",
                        "Karakter escape tidak dikenal.",
                        400,
                        None,
                        true,
                    ));
                }
            }
        } else {
            let slice = std::str::from_utf8(&bytes[*pos..]).map_err(|_| {
                PropertyGuardError::new("INVALID_JSON", "UTF-8 string tidak valid.", 400, None, true)
            })?;
            let ch = slice.chars().next().ok_or_else(|| {
                PropertyGuardError::new("INVALID_JSON", "String terpotong.", 400, None, true)
            })?;
            out.push(ch);
            *pos += ch.len_utf8();
        }
    }
    Err(PropertyGuardError::new(
        "INVALID_JSON",
        "String JSON tidak ditutup.",
        400,
        None,
        true,
    ))
}

fn parse_object(bytes: &[u8], pos: &mut usize, depth: usize) -> Result<(), PropertyGuardError> {
    *pos += 1; // '{'
    skip_ws(bytes, pos);
    if bytes.get(*pos) == Some(&b'}') {
        *pos += 1;
        return Ok(());
    }
    let mut keys = HashSet::new();
    loop {
        skip_ws(bytes, pos);
        let key = parse_string(bytes, pos)?;
        if key.chars().count() > PROPERTY_MAX_STRING_LEN {
            return Err(PropertyGuardError::new(
                "INVALID_FIELD_LENGTH",
                "Nama key melebihi 256 karakter.",
                400,
                None,
                true,
            ));
        }
        if !keys.insert(key.clone()) {
            return Err(PropertyGuardError::new(
                "DUPLICATE_JSON_KEY",
                "Key JSON duplikat ditolak.",
                400,
                None,
                true,
            ));
        }
        skip_ws(bytes, pos);
        if bytes.get(*pos) != Some(&b':') {
            return Err(PropertyGuardError::new(
                "INVALID_JSON",
                "Diharapkan ':' setelah key objek.",
                400,
                None,
                true,
            ));
        }
        *pos += 1;
        parse_value(bytes, pos, depth + 1, Some(key.as_str()))?;
        skip_ws(bytes, pos);
        match bytes.get(*pos) {
            Some(b',') => *pos += 1,
            Some(b'}') => {
                *pos += 1;
                return Ok(());
            }
            _ => {
                return Err(PropertyGuardError::new(
                    "INVALID_JSON",
                    "Diharapkan ',' atau '}' di akhir entri objek.",
                    400,
                    None,
                    true,
                ));
            }
        }
    }
}

fn parse_array(
    bytes: &[u8],
    pos: &mut usize,
    depth: usize,
    key_ctx: Option<&str>,
) -> Result<(), PropertyGuardError> {
    *pos += 1; // '['
    skip_ws(bytes, pos);
    if bytes.get(*pos) == Some(&b']') {
        *pos += 1;
        return Ok(());
    }
    let limit = match key_ctx {
        Some("titles") | Some("titleIds") => PROPERTY_MAX_TITLES_ARRAY,
        Some("cards") | Some("heldCardIds") => PROPERTY_MAX_CARDS_ARRAY,
        _ => PROPERTY_MAX_TITLES_ARRAY,
    };
    let mut count = 0usize;
    loop {
        count += 1;
        if count > limit {
            return Err(PropertyGuardError::new(
                "ARRAY_LIMIT_EXCEEDED",
                format!("Panjang array untuk '{}' melebihi batas maksimum {limit}.", key_ctx.unwrap_or("array")),
                400,
                None,
                true,
            ));
        }
        parse_value(bytes, pos, depth + 1, None)?;
        skip_ws(bytes, pos);
        match bytes.get(*pos) {
            Some(b',') => *pos += 1,
            Some(b']') => {
                *pos += 1;
                return Ok(());
            }
            _ => {
                return Err(PropertyGuardError::new(
                    "INVALID_JSON",
                    "Diharapkan ',' atau ']' di array.",
                    400,
                    None,
                    true,
                ));
            }
        }
    }
}

#[derive(Debug, Clone)]
pub struct TokenBucket {
    tokens: f64,
    capacity: f64,
    refill_per_sec: f64,
    last_refill: Instant,
}

impl TokenBucket {
    pub fn new(rate_per_sec: f64, burst: usize, now: Instant) -> Self {
        let cap = burst.max(1) as f64;
        Self {
            tokens: cap,
            capacity: cap,
            refill_per_sec: rate_per_sec.max(0.1),
            last_refill: now,
        }
    }

    pub fn try_consume_at(&mut self, now: Instant) -> Result<(), u64> {
        let elapsed = now.saturating_duration_since(self.last_refill).as_secs_f64();
        if elapsed > 0.0 {
            self.tokens = (self.tokens + elapsed * self.refill_per_sec).min(self.capacity);
            self.last_refill = now;
        }
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            Ok(())
        } else {
            let deficit = 1.0 - self.tokens;
            let wait_ms = ((deficit / self.refill_per_sec) * 1000.0).ceil() as u64;
            Err(wait_ms.max(1))
        }
    }
}

#[derive(Debug, Clone)]
pub enum PropertyLimitKind {
    Action,
    Sync,
}

/// Rate limiter token-bucket khusus Meja Properti (§19.1):
/// - Koneksi: 10/s burst 20
/// - `playerId` lintas reconnect: 5/s burst 10
/// - `property.sync`: 1/s burst 3
/// - Room: 40/s burst 80
pub struct PropertyRateLimiter {
    conn_buckets: DashMap<u64, TokenBucket>,
    player_buckets: DashMap<String, TokenBucket>,
    sync_buckets: DashMap<String, TokenBucket>,
    room_buckets: DashMap<String, TokenBucket>,
}

impl Default for PropertyRateLimiter {
    fn default() -> Self {
        Self::new()
    }
}

impl PropertyRateLimiter {
    pub fn new() -> Self {
        Self {
            conn_buckets: DashMap::new(),
            player_buckets: DashMap::new(),
            sync_buckets: DashMap::new(),
            room_buckets: DashMap::new(),
        }
    }

    pub fn check_and_consume(
        &self,
        conn_id: u64,
        player_id: &str,
        room_code: &str,
        kind: PropertyLimitKind,
        now: Instant,
    ) -> Result<(), u64> {
        let mut conn_b = self
            .conn_buckets
            .entry(conn_id)
            .or_insert_with(|| TokenBucket::new(10.0, 20, now));
        conn_b.try_consume_at(now)?;
        drop(conn_b);

        if matches!(kind, PropertyLimitKind::Sync) {
            let mut sync_b = self
                .sync_buckets
                .entry(format!("{room_code}:{player_id}"))
                .or_insert_with(|| TokenBucket::new(1.0, 3, now));
            sync_b.try_consume_at(now)?;
            return Ok(());
        }

        let mut player_b = self
            .player_buckets
            .entry(format!("{room_code}:{player_id}"))
            .or_insert_with(|| TokenBucket::new(5.0, 10, now));
        player_b.try_consume_at(now)?;
        drop(player_b);

        let mut room_b = self
            .room_buckets
            .entry(room_code.to_string())
            .or_insert_with(|| TokenBucket::new(40.0, 80, now));
        room_b.try_consume_at(now)?;
        Ok(())
    }

    pub fn cleanup_connection(&self, conn_id: u64) {
        self.conn_buckets.remove(&conn_id);
    }
}

/// Melacak pelanggaran malformed/unauthorized dalam 60 detik terakhir (close 1008 pada pelanggaran ke-5).
pub struct ViolationTracker {
    strikes: VecDeque<Instant>,
}

impl Default for ViolationTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl ViolationTracker {
    pub fn new() -> Self {
        Self {
            strikes: VecDeque::new(),
        }
    }

    pub fn record_violation(&mut self, now: Instant) -> bool {
        let cutoff = Duration::from_secs(PROPERTY_ABUSE_WINDOW_SECS);
        while let Some(&front) = self.strikes.front() {
            if now.saturating_duration_since(front) >= cutoff {
                self.strikes.pop_front();
            } else {
                break;
            }
        }
        self.strikes.push_back(now);
        self.strikes.len() >= PROPERTY_ABUSE_STRIKE_LIMIT
    }
}

/// Tracker kapasitas antrean outbound khusus Meja Properti: maks 32 pesan ATAU 512 KiB.
#[derive(Clone, Default)]
pub struct PropertyOutboundGate {
    inner: Arc<Mutex<PropertyOutboundInner>>,
}

#[derive(Default)]
struct PropertyOutboundInner {
    active: bool,
    queued_sizes: VecDeque<usize>,
    queued_bytes: usize,
    slow_closed: bool,
}

impl PropertyOutboundGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn activate(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.active = true;
            g.queued_sizes.clear();
            g.queued_bytes = 0;
            g.slow_closed = false;
        }
    }

    pub fn is_active(&self) -> bool {
        self.inner.lock().map(|g| g.active).unwrap_or(false)
    }

    pub fn is_tracked_msg(msg: &ServerMessage) -> bool {
        match msg {
            ServerMessage::PropertyReceipt { .. }
            | ServerMessage::PropertyEvent { .. }
            | ServerMessage::PropertyPrivate { .. }
            | ServerMessage::PropertySnapshot { .. } => true,
            ServerMessage::RoomState(val) => {
                val.get("publicState").is_some()
                    || val
                        .get("config")
                        .and_then(|c| c.get("botTakeoverEnabled"))
                        .is_some()
            }
            _ => false,
        }
    }

    pub fn try_reserve(&self, byte_len: usize) -> Result<(), &'static str> {
        let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if g.slow_closed {
            return Err("SLOW_CONSUMER_DISCONNECTED");
        }
        if g.queued_sizes.len() + 1 > PROPERTY_OUTBOUND_MAX_MSGS
            || g.queued_bytes.saturating_add(byte_len) > PROPERTY_OUTBOUND_MAX_BYTES
        {
            g.slow_closed = true;
            return Err("SLOW_CONSUMER_DISCONNECTED");
        }
        g.queued_sizes.push_back(byte_len);
        g.queued_bytes = g.queued_bytes.saturating_add(byte_len);
        Ok(())
    }

    pub fn on_dequeued_msg(&self, msg: &ServerMessage) {
        if !Self::is_tracked_msg(msg) {
            return;
        }
        if let Ok(mut g) = self.inner.lock() {
            if let Some(sz) = g.queued_sizes.pop_front() {
                g.queued_bytes = g.queued_bytes.saturating_sub(sz);
            }
        }
    }

    pub fn queued_counts(&self) -> (usize, usize) {
        let g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        (g.queued_sizes.len(), g.queued_bytes)
    }

    pub fn is_closed(&self) -> bool {
        self.inner.lock().map(|g| g.slow_closed).unwrap_or(false)
    }
}
