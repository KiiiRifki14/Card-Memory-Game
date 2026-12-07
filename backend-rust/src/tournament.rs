use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use axum::http::StatusCode;
use hmac::{Hmac, Mac};
use rand::seq::SliceRandom;
use rand::{Rng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::chat::{contains_dangerous_code_pattern, now_ms, sanitize_chat_text};
use crate::room::registry::timing_safe_eq;

type HmacSha256 = Hmac<Sha256>;

// Unambiguous alphabet (no 0/O/1/I/L)
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MAX_TOURNAMENTS: usize = 100;
const OTP_EXPIRY_MS: u64 = 10 * 60 * 1000;
const HOLD_EXPIRY_MS: u64 = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS: u64 = 60 * 1000;
const CLAIM_EXPIRY_MS: u64 = 72 * 60 * 60 * 1000;

const DISPOSABLE_DOMAINS: &[&str] = &[
    "mailinator.com",
    "tempmail.com",
    "temp-mail.org",
    "guerrillamail.com",
    "guerrillamailblock.com",
    "10minutemail.com",
    "yopmail.com",
    "sharklasers.com",
    "trashmail.com",
    "getnada.com",
    "dispostable.com",
    "throwawaymail.com",
    "fakeinbox.com",
    "maildrop.cc",
    "mintemail.com",
    "mohmal.com",
];

const IMPERSONATION_WORDS: &[&str] = &[
    "admin",
    "panitia",
    "meja main",
    "mejamain",
    "moderator",
    "official",
    "staff",
    "owner",
    "http://",
    "https://",
    "www.",
    ".com",
    ".id",
    ".net",
];

pub fn game_display_name(game_id: &str) -> Option<&'static str> {
    match game_id {
        "catur" => Some("Catur Kayu"),
        "meja-memori" => Some("Meja Memori"),
        "uno-klasik" => Some("UNO Klasik"),
        "ludo-kayu" => Some("Ludo Kayu"),
        "ular-tangga" => Some("Ular Tangga Klasik"),
        _ => None,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReport {
    pub reported_by_id: String,
    pub reported_by_name: String,
    pub winner_id: String,
    pub placements: Vec<String>,
    pub reported_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchDispute {
    pub reported_by_id: String,
    pub reported_by_name: String,
    pub reason: String,
    pub reported_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRegistrationRecord {
    pub pending_id: String,
    pub full_name: String,
    pub display_name: String,
    pub email: String,
    pub normalized_email: String,
    #[serde(default)]
    pub whatsapp: String,
    #[serde(default)]
    pub ip_hash: String,
    pub otp_hash: String,
    pub otp_attempts: u32,
    pub otp_expires_at: u64,
    pub hold_expires_at: u64,
    pub resend_available_at: u64,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TournamentParticipantRecord {
    pub id: String,
    pub token: String,
    #[serde(default)]
    pub participant_code: String,
    #[serde(default)]
    pub magic_token: String,
    pub name: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub full_name: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub normalized_email: String,
    #[serde(default)]
    pub whatsapp: String,
    #[serde(default)]
    pub contact: String,
    #[serde(default)]
    pub ip_hash: String,
    #[serde(default)]
    pub seed: Option<u32>,
    #[serde(default = "default_participant_status")]
    pub status: String,
    pub points: u32,
    pub wins: u32,
    #[serde(default)]
    pub losses: u32,
    pub matches_played: u32,
    pub joined_at: u64,
}

fn default_participant_status() -> String {
    "registered".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TournamentMatchRecord {
    pub id: String,
    pub round: u32,
    pub match_number: u32,
    pub player_ids: Vec<Option<String>>,
    #[serde(default)]
    pub checked_in_player_ids: Vec<String>,
    pub room_code: Option<String>,
    pub status: String,
    pub winner_id: Option<String>,
    #[serde(default)]
    pub reason_type: Option<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub placements: Vec<String>,
    #[serde(default)]
    pub pending_report: Option<PendingReport>,
    #[serde(default)]
    pub dispute: Option<MatchDispute>,
    pub completed_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PayoutRecord {
    #[serde(default = "default_payout_status")]
    pub status: String,
    pub method_type: Option<String>,
    pub provider_name: Option<String>,
    pub account_masked: Option<String>,
    pub account_encrypted: Option<String>,
    pub account_name: Option<String>,
    pub name_matches: Option<bool>,
    pub claim_token_hash: Option<String>,
    pub claim_expires_at: Option<u64>,
    #[serde(default)]
    pub proof_note: String,
    pub submitted_at: Option<u64>,
    pub paid_at: Option<u64>,
}

fn default_payout_status() -> String {
    "unpaid".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogEntry {
    pub id: String,
    pub action: String,
    pub detail: String,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TournamentRecord {
    pub code: String,
    pub host_token: String,
    pub title: String,
    pub host_name: String,
    pub game_id: String,
    pub format: String,
    pub visibility: String,
    pub status: String,
    #[serde(default = "default_min_players")]
    pub min_players: usize,
    pub max_players: usize,
    pub table_size: usize,
    pub total_rounds: u32,
    #[serde(default)]
    pub schedule_text: String,
    pub prize: String,
    #[serde(default = "default_prize_source")]
    pub prize_source: String,
    #[serde(default = "default_true")]
    pub prize_ready: bool,
    #[serde(default = "default_dispute_hours")]
    pub dispute_window_hours: u32,
    pub dispute_window_ends_at: Option<u64>,
    #[serde(default = "default_tier")]
    pub tier: u32,
    pub next_tournament_code: Option<String>,
    pub rules: String,
    pub draw_commit_hash: Option<String>,
    pub draw_seed_reveal: Option<String>,
    #[serde(default)]
    pub pending_registrations: Vec<PendingRegistrationRecord>,
    #[serde(default)]
    pub participants: Vec<TournamentParticipantRecord>,
    #[serde(default)]
    pub matches: Vec<TournamentMatchRecord>,
    #[serde(default)]
    pub payout: PayoutRecord,
    #[serde(default)]
    pub audit_log: Vec<AuditLogEntry>,
    pub champion_id: Option<String>,
    pub runner_up_id: Option<String>,
    pub third_place_id: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
}

fn default_min_players() -> usize {
    4
}
fn default_prize_source() -> String {
    "Dana Penyelenggara".to_string()
}
fn default_true() -> bool {
    true
}
fn default_dispute_hours() -> u32 {
    24
}
fn default_tier() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedStore {
    tournaments: Vec<TournamentRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicParticipantDto {
    pub id: String,
    pub name: String,
    pub display_name: String,
    pub full_name: Option<String>,
    pub email: Option<String>,
    pub whatsapp: Option<String>,
    pub contact: Option<String>,
    pub ip_flag: bool,
    pub seed: Option<u32>,
    pub status: String,
    pub points: u32,
    pub wins: u32,
    pub losses: u32,
    pub matches_played: u32,
    pub joined_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicPayoutDto {
    pub status: String,
    pub method_type: Option<String>,
    pub provider_name: Option<String>,
    pub account_masked: Option<String>,
    pub name_matches: Option<bool>,
    pub proof_note: String,
    pub submitted_at: Option<u64>,
    pub paid_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StandingEntryDto {
    pub rank: usize,
    pub id: String,
    pub name: String,
    pub points: u32,
    pub wins: u32,
    pub losses: u32,
    pub matches_played: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicTournamentDto {
    pub code: String,
    pub title: String,
    pub host_name: String,
    pub game_id: String,
    pub game_name: String,
    pub format: String,
    pub visibility: String,
    pub status: String,
    pub min_players: usize,
    pub max_players: usize,
    pub table_size: usize,
    pub total_rounds: u32,
    pub schedule_text: String,
    pub prize: String,
    pub prize_source: String,
    pub prize_ready: bool,
    pub dispute_window_hours: u32,
    pub dispute_window_ends_at: Option<u64>,
    pub tier: u32,
    pub next_tournament_code: Option<String>,
    pub rules: String,
    pub draw_commit_hash: Option<String>,
    pub draw_seed_reveal: Option<String>,
    pub participant_count: usize,
    pub pending_hold_count: usize,
    pub participants: Vec<PublicParticipantDto>,
    pub standings: Vec<StandingEntryDto>,
    pub matches: Vec<TournamentMatchRecord>,
    pub payout: PublicPayoutDto,
    pub audit_log: Vec<AuditLogEntry>,
    pub champion_id: Option<String>,
    pub runner_up_id: Option<String>,
    pub third_place_id: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TournamentSummaryDto {
    pub code: String,
    pub title: String,
    pub host_name: String,
    pub game_id: String,
    pub game_name: String,
    pub format: String,
    pub visibility: String,
    pub status: String,
    pub min_players: usize,
    pub max_players: usize,
    pub table_size: usize,
    pub total_rounds: u32,
    pub schedule_text: String,
    pub prize: String,
    pub prize_ready: bool,
    pub participant_count: usize,
    pub pending_hold_count: usize,
    pub champion_id: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableGameDto {
    pub id: String,
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPublicOutput {
    pub tournaments: Vec<TournamentSummaryDto>,
    pub available_games: Vec<AvailableGameDto>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTournamentInput {
    pub title: Option<String>,
    pub host_name: Option<String>,
    pub game_id: Option<String>,
    pub format: Option<String>,
    pub min_players: Option<usize>,
    pub max_players: Option<usize>,
    pub table_size: Option<usize>,
    pub total_rounds: Option<u32>,
    pub schedule_text: Option<String>,
    pub prize: Option<String>,
    pub prize_source: Option<String>,
    pub prize_ready: Option<bool>,
    pub dispute_window_hours: Option<u32>,
    pub rules: Option<String>,
    pub visibility: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestOtpInput {
    pub full_name: String,
    pub display_name: Option<String>,
    pub email: String,
    pub whatsapp: Option<String>,
    #[serde(default)]
    pub age_confirmed: bool,
    #[serde(default)]
    pub rules_accepted: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResendOtpInput {
    pub pending_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyOtpInput {
    pub pending_id: String,
    pub otp: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthByCodeInput {
    pub participant_code: Option<String>,
    pub magic_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinTournamentInput {
    pub name: String,
    pub full_name: Option<String>,
    pub email: Option<String>,
    pub contact: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaveTournamentInput {
    pub participant_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachRoomInput {
    pub room_code: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisputeMatchInput {
    pub reason: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchResultInput {
    pub winner_id: Option<String>,
    pub placements: Option<Vec<String>>,
    pub reason_type: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitPayoutInput {
    pub claim_token: String,
    pub method_type: String,
    pub provider_name: String,
    pub account_number: String,
    pub account_name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkPaidInput {
    pub proof_note: Option<String>,
}

#[derive(Debug)]
pub struct TournamentError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
}

impl TournamentError {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
        }
    }
}

pub struct CreateTournamentOutput {
    pub code: String,
    pub host_token: String,
    pub tournament: PublicTournamentDto,
}

pub struct GetTournamentOutput {
    pub is_host: bool,
    pub viewer_participant_id: Option<String>,
    pub tournament: PublicTournamentDto,
}

pub struct RequestOtpOutput {
    pub pending_id: String,
    pub masked_email: String,
    pub email_to: String,
    pub full_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub otp_plain: String,
}

pub struct VerifyOtpOutput {
    pub participant_id: String,
    pub participant_code: String,
    pub player_token: String,
    pub magic_token: String,
    pub email_to: String,
    pub full_name: String,
    pub display_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub schedule_text: String,
    pub prize: String,
    pub tournament: PublicTournamentDto,
}

pub struct AuthByCodeOutput {
    pub participant_id: String,
    pub player_token: String,
    pub display_name: String,
    pub tournament: PublicTournamentDto,
}

pub struct JoinTournamentOutput {
    pub participant_id: String,
    pub participant_code: String,
    pub player_token: String,
    pub tournament: PublicTournamentDto,
}

pub struct BracketEmailTarget {
    pub email_to: String,
    pub display_name: String,
    pub opponent_text: String,
}

pub struct StartTournamentOutput {
    pub tournament: PublicTournamentDto,
    pub schedule_text: String,
    pub email_targets: Vec<BracketEmailTarget>,
}

pub struct SendClaimOutput {
    pub tournament: PublicTournamentDto,
    pub email_to: Option<String>,
    pub full_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub prize: String,
    pub claim_token: String,
}

pub struct MarkPaidOutput {
    pub tournament: PublicTournamentDto,
    pub email_to: Option<String>,
    pub full_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub prize: String,
    pub account_masked: String,
    pub proof_note: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminPayoutDetailDto {
    pub status: String,
    pub method_type: Option<String>,
    pub provider_name: Option<String>,
    pub account_number: String,
    pub account_masked: Option<String>,
    pub account_name: Option<String>,
    pub registered_full_name: Option<String>,
    pub name_matches: Option<bool>,
    pub proof_note: String,
    pub submitted_at: Option<u64>,
    pub paid_at: Option<u64>,
}

pub struct TournamentStore {
    tournaments: Mutex<HashMap<String, TournamentRecord>>,
    store_path: PathBuf,
    admin_key: Option<String>,
    crypto_key: [u8; 32],
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn hex_decode(raw: &str) -> Option<Vec<u8>> {
    let clean = raw.trim();
    if !clean.len().is_multiple_of(2) {
        return None;
    }
    let mut out = Vec::with_capacity(clean.len() / 2);
    for i in (0..clean.len()).step_by(2) {
        let byte = u8::from_str_radix(&clean[i..i + 2], 16).ok()?;
        out.push(byte);
    }
    Some(out)
}

fn sha256_hex(raw: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(raw.as_bytes());
    hex_encode(&hasher.finalize())
}

fn strip_control_chars(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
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
        let mapped = if blocked || ch.is_whitespace() {
            ' '
        } else if ch == '\u{2014}' {
            '-'
        } else {
            ch
        };
        if mapped == ' ' {
            if !prev_space {
                cleaned.push(' ');
            }
            prev_space = true;
        } else {
            cleaned.push(mapped);
            prev_space = false;
        }
    }
    cleaned.trim().to_string()
}

fn sanitize_field(raw: Option<&str>, fallback: &str, max_chars: usize) -> String {
    let text = raw.map(strip_control_chars).unwrap_or_default();
    let truncated: String = text.chars().take(max_chars).collect();
    let trimmed = truncated.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

fn normalize_code(raw: &str) -> String {
    raw.trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

fn random_code_from_alphabet(len: usize) -> String {
    let mut rng = rand::rng();
    let mut out = String::with_capacity(len);
    for _ in 0..len {
        let idx = rng.random_range(0..CODE_ALPHABET.len());
        out.push(CODE_ALPHABET[idx] as char);
    }
    out
}

fn normalize_email(raw: &str) -> Option<(String, String, String)> {
    let clean = strip_control_chars(raw).to_ascii_lowercase();
    if clean.is_empty() || clean.len() > 120 || clean.contains(char::is_whitespace) {
        return None;
    }
    let at_idx = clean.find('@')?;
    if clean[at_idx + 1..].contains('@') {
        return None;
    }
    let local = &clean[..at_idx];
    let raw_domain = &clean[at_idx + 1..];
    if local.is_empty() || raw_domain.len() < 4 || !raw_domain.contains('.') {
        return None;
    }
    if raw_domain.starts_with('.') || raw_domain.ends_with('.') {
        return None;
    }
    let domain = if raw_domain == "googlemail.com" {
        "gmail.com".to_string()
    } else {
        raw_domain.to_string()
    };

    let mut canonical_local = local.to_string();
    if domain == "gmail.com" {
        if let Some(plus) = canonical_local.find('+') {
            canonical_local.truncate(plus);
        }
        canonical_local.retain(|c| c != '.');
        if canonical_local.is_empty() {
            return None;
        }
    }

    let normalized = format!("{canonical_local}@{domain}");
    Some((clean, domain, normalized))
}

fn mask_email(email: &str) -> String {
    if let Some((local, domain)) = email.split_once('@') {
        let head: String = local.chars().take(2).collect();
        format!("{head}***@{domain}")
    } else {
        "***".to_string()
    }
}

fn default_display_name(full_name: &str) -> String {
    let parts: Vec<&str> = full_name.split_whitespace().collect();
    if parts.is_empty() {
        return "Peserta".to_string();
    }
    if parts.len() == 1 {
        return parts[0].chars().take(24).collect();
    }
    let first: String = parts[0].chars().take(18).collect();
    let initial = parts[parts.len() - 1]
        .chars()
        .next()
        .map(|c| c.to_ascii_uppercase())
        .unwrap_or(' ');
    format!("{first} {initial}.").chars().take(24).collect()
}

fn contains_impersonation_or_url(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    IMPERSONATION_WORDS.iter().any(|w| lower.contains(w))
}

fn mask_account_number(raw: &str) -> String {
    let clean: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    let len = clean.chars().count();
    if len <= 4 {
        return "****".to_string();
    }
    let tail: String = clean.chars().skip(len - 4).collect();
    format!("••••{tail}")
}

fn build_standard_seed_order(bracket_size: usize) -> Vec<usize> {
    let mut order = vec![1usize, 2usize];
    while order.len() < bracket_size {
        let next_sum = order.len() * 2 + 1;
        let mut next = Vec::with_capacity(order.len() * 2);
        for s in order {
            next.push(s);
            next.push(next_sum - s);
        }
        order = next;
    }
    order
}

fn build_sorted_standings(t: &TournamentRecord) -> Vec<StandingEntryDto> {
    let mut sorted = t.participants.clone();
    sorted.sort_by(|a, b| {
        b.points
            .cmp(&a.points)
            .then_with(|| b.wins.cmp(&a.wins))
            .then_with(|| a.joined_at.cmp(&b.joined_at))
    });
    sorted
        .into_iter()
        .enumerate()
        .map(|(idx, p)| StandingEntryDto {
            rank: idx + 1,
            id: p.id,
            name: if p.display_name.is_empty() {
                p.name
            } else {
                p.display_name
            },
            points: p.points,
            wins: p.wins,
            losses: p.losses,
            matches_played: p.matches_played,
        })
        .collect()
}

fn recompute_points_standings(t: &mut TournamentRecord) {
    for p in &mut t.participants {
        p.points = 0;
        p.wins = 0;
        p.losses = 0;
        p.matches_played = 0;
    }

    let mut acc: HashMap<String, (u32, u32, u32, u32)> = HashMap::new();
    for m in &t.matches {
        if m.status != "completed" || m.placements.is_empty() {
            continue;
        }
        let table_count = m.placements.len();
        for (rank_idx, pid) in m.placements.iter().enumerate() {
            let entry = acc.entry(pid.clone()).or_insert((0, 0, 0, 0));
            entry.3 += 1;
            let pts = if table_count <= 2 {
                if rank_idx == 0 {
                    3
                } else {
                    1
                }
            } else {
                match rank_idx {
                    0 => 3,
                    1 => 2,
                    2 => 1,
                    _ => 0,
                }
            };
            entry.0 += pts;
            if rank_idx == 0 {
                entry.1 += 1;
            } else {
                entry.2 += 1;
            }
        }
    }

    for p in &mut t.participants {
        if let Some((pts, wins, losses, played)) = acc.get(&p.id) {
            p.points = *pts;
            p.wins = *wins;
            p.losses = *losses;
            p.matches_played = *played;
        }
    }
}

fn build_bracket_matches(participant_ids: &[String]) -> (Vec<TournamentMatchRecord>, u32, Vec<String>) {
    let mut rng = rand::rng();
    let mut shuffled = participant_ids.to_vec();
    shuffled.shuffle(&mut rng);

    let n = shuffled.len();
    let mut bracket_size = 2usize;
    while bracket_size < n {
        bracket_size *= 2;
    }
    let total_rounds = bracket_size.trailing_zeros();
    let seed_order = build_standard_seed_order(bracket_size);
    let half = bracket_size / 2;
    let now = now_ms();

    let mut matches = Vec::new();
    for idx in 0..half {
        let match_number = (idx + 1) as u32;
        let seed_a = seed_order[2 * idx];
        let seed_b = seed_order[2 * idx + 1];
        let p_a = if seed_a <= n {
            Some(shuffled[seed_a - 1].clone())
        } else {
            None
        };
        let p_b = if seed_b <= n {
            Some(shuffled[seed_b - 1].clone())
        } else {
            None
        };

        if p_a.is_some() && p_b.is_some() {
            matches.push(TournamentMatchRecord {
                id: format!("m_r1_{match_number}"),
                round: 1,
                match_number,
                player_ids: vec![p_a, p_b],
                checked_in_player_ids: Vec::new(),
                room_code: None,
                status: "ready".to_string(),
                winner_id: None,
                reason_type: None,
                note: String::new(),
                placements: Vec::new(),
                pending_report: None,
                dispute: None,
                completed_at: None,
            });
        } else {
            let winner = p_a.clone().or_else(|| p_b.clone());
            let placements = winner.clone().into_iter().collect();
            matches.push(TournamentMatchRecord {
                id: format!("m_r1_{match_number}"),
                round: 1,
                match_number,
                player_ids: vec![p_a, p_b],
                checked_in_player_ids: Vec::new(),
                room_code: None,
                status: "completed".to_string(),
                winner_id: winner,
                reason_type: Some("bye".to_string()),
                note: "BYE otomatis".to_string(),
                placements,
                pending_report: None,
                dispute: None,
                completed_at: Some(now),
            });
        }
    }

    for round in 2..=total_rounds {
        let count = bracket_size / (1usize << round);
        for idx in 0..count {
            let match_number = (idx + 1) as u32;
            matches.push(TournamentMatchRecord {
                id: format!("m_r{round}_{match_number}"),
                round,
                match_number,
                player_ids: vec![None, None],
                checked_in_player_ids: Vec::new(),
                room_code: None,
                status: "pending".to_string(),
                winner_id: None,
                reason_type: None,
                note: String::new(),
                placements: Vec::new(),
                pending_report: None,
                dispute: None,
                completed_at: None,
            });
        }
    }

    if total_rounds >= 2 {
        let mut r2_updates: Vec<(String, usize, String)> = Vec::new();
        for idx in 0..half {
            let r1 = &matches[idx];
            if r1.status == "completed" {
                if let Some(winner) = &r1.winner_id {
                    let next_match_num = (idx / 2) + 1;
                    let next_slot = idx % 2;
                    r2_updates.push((format!("m_r2_{next_match_num}"), next_slot, winner.clone()));
                }
            }
        }
        for (next_id, slot, winner) in r2_updates {
            if let Some(next_match) = matches.iter_mut().find(|m| m.id == next_id) {
                if next_match.player_ids.len() == 2 {
                    next_match.player_ids[slot] = Some(winner);
                    if next_match.player_ids[0].is_some() && next_match.player_ids[1].is_some() {
                        next_match.status = "ready".to_string();
                    }
                }
            }
        }
    }

    (matches, total_rounds, shuffled)
}

fn build_points_matches(
    participant_ids: &[String],
    table_size: usize,
    total_rounds: u32,
) -> (Vec<TournamentMatchRecord>, u32) {
    let mut rng = rand::rng();
    let n = participant_ids.len();
    let max_tables = n.div_ceil(table_size);
    let safe_cap = (n / 2).max(1);
    let num_tables = max_tables.min(safe_cap).max(1);

    let mut matches = Vec::new();
    for round in 1..=total_rounds {
        let mut shuffled = participant_ids.to_vec();
        shuffled.shuffle(&mut rng);
        let mut tables: Vec<Vec<Option<String>>> = vec![Vec::new(); num_tables];
        for (idx, pid) in shuffled.into_iter().enumerate() {
            tables[idx % num_tables].push(Some(pid));
        }
        for (t_idx, player_ids) in tables.into_iter().enumerate() {
            let match_number = (t_idx + 1) as u32;
            matches.push(TournamentMatchRecord {
                id: format!("m_r{round}_{match_number}"),
                round,
                match_number,
                player_ids,
                checked_in_player_ids: Vec::new(),
                room_code: None,
                status: "ready".to_string(),
                winner_id: None,
                reason_type: None,
                note: String::new(),
                placements: Vec::new(),
                pending_report: None,
                dispute: None,
                completed_at: None,
            });
        }
    }

    (matches, total_rounds)
}

impl TournamentStore {
    pub fn new(
        store_path: PathBuf,
        admin_key: Option<String>,
        payout_key: Option<String>,
    ) -> Self {
        let mut map = HashMap::new();
        if let Ok(raw) = fs::read_to_string(&store_path) {
            if let Ok(parsed) = serde_json::from_str::<PersistedStore>(&raw) {
                for item in parsed.tournaments {
                    map.insert(item.code.clone(), item);
                }
            }
        }
        let clean_admin = admin_key
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let secret = payout_key
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| clean_admin.clone())
            .unwrap_or_else(|| "meja-main-dev-payout".to_string());
        let mut hasher = Sha256::new();
        hasher.update(secret.as_bytes());
        let crypto_key: [u8; 32] = hasher.finalize().into();

        Self {
            tournaments: Mutex::new(map),
            store_path,
            admin_key: clean_admin,
            crypto_key,
        }
    }

    fn encrypt_secret(&self, plain: &str) -> String {
        let mut nonce = [0u8; 16];
        rand::rng().fill_bytes(&mut nonce);

        let mut mac = <HmacSha256 as Mac>::new_from_slice(&self.crypto_key).unwrap();
        mac.update(&nonce);
        mac.update(plain.as_bytes());
        let tag = mac.finalize().into_bytes();

        let mut cipher = Vec::with_capacity(plain.len());
        let mut counter: u32 = 0;
        for chunk in plain.as_bytes().chunks(32) {
            let mut h = Sha256::new();
            h.update(self.crypto_key);
            h.update(nonce);
            h.update(counter.to_le_bytes());
            let stream = h.finalize();
            for (b, k) in chunk.iter().zip(stream.iter()) {
                cipher.push(b ^ k);
            }
            counter += 1;
        }

        format!(
            "{}:{}:{}",
            hex_encode(&nonce),
            hex_encode(&tag),
            hex_encode(&cipher)
        )
    }

    fn decrypt_secret(&self, encoded: &str) -> String {
        let parts: Vec<&str> = encoded.split(':').collect();
        if parts.len() != 3 {
            return String::new();
        }
        let Some(nonce) = hex_decode(parts[0]) else {
            return String::new();
        };
        let Some(tag) = hex_decode(parts[1]) else {
            return String::new();
        };
        let Some(cipher) = hex_decode(parts[2]) else {
            return String::new();
        };
        if nonce.len() != 16 {
            return String::new();
        }

        let mut plain = Vec::with_capacity(cipher.len());
        let mut counter: u32 = 0;
        for chunk in cipher.chunks(32) {
            let mut h = Sha256::new();
            h.update(self.crypto_key);
            h.update(&nonce);
            h.update(counter.to_le_bytes());
            let stream = h.finalize();
            for (b, k) in chunk.iter().zip(stream.iter()) {
                plain.push(b ^ k);
            }
            counter += 1;
        }

        let mut mac = <HmacSha256 as Mac>::new_from_slice(&self.crypto_key).unwrap();
        mac.update(&nonce);
        mac.update(&plain);
        if mac.verify_slice(&tag).is_err() {
            return String::new();
        }
        String::from_utf8(plain).unwrap_or_default()
    }

    pub fn verify_admin_key(&self, provided: &str) -> Result<(), TournamentError> {
        let Some(expected) = self.admin_key.as_deref() else {
            return Err(TournamentError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "ADMIN_KEY_NOT_CONFIGURED",
                "TOURNAMENT_ADMIN_KEY atau FEEDBACK_ADMIN_KEY belum dikonfigurasi di server.",
            ));
        };
        if timing_safe_eq(expected, provided.trim()) {
            Ok(())
        } else {
            Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Kunci admin turnamen tidak valid.",
            ))
        }
    }

    fn is_admin_match(&self, provided: &str) -> bool {
        self.admin_key
            .as_deref()
            .is_some_and(|expected| timing_safe_eq(expected, provided.trim()))
    }

    fn append_audit(t: &mut TournamentRecord, action: &str, detail: &str) {
        t.audit_log.push(AuditLogEntry {
            id: format!("aud_{}", &Uuid::new_v4().simple().to_string()[..8]),
            action: action.to_string(),
            detail: detail.chars().take(200).collect(),
            at: now_ms(),
        });
        if t.audit_log.len() > 150 {
            let excess = t.audit_log.len() - 150;
            t.audit_log.drain(0..excess);
        }
    }

    fn prune_pending(t: &mut TournamentRecord) {
        let now = now_ms();
        t.pending_registrations.retain(|p| p.hold_expires_at > now);
    }

    fn persist_locked(&self, map: &HashMap<String, TournamentRecord>) {
        if let Some(parent) = self.store_path.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = fs::create_dir_all(parent);
            }
        }
        let payload = PersistedStore {
            tournaments: map.values().cloned().collect(),
        };
        if let Ok(json_str) = serde_json::to_string_pretty(&payload) {
            let tmp_path = self
                .store_path
                .with_extension(format!("{}.tmp", std::process::id()));
            if fs::write(&tmp_path, json_str).is_ok() {
                let _ = fs::rename(&tmp_path, &self.store_path);
            }
        }
    }

    fn generate_code_locked(map: &HashMap<String, TournamentRecord>) -> Option<String> {
        for _ in 0..30 {
            let code = random_code_from_alphabet(6);
            if !map.contains_key(&code) {
                return Some(code);
            }
        }
        None
    }

    fn generate_participant_code(t: &TournamentRecord) -> String {
        let existing: HashSet<&str> = t
            .participants
            .iter()
            .map(|p| p.participant_code.as_str())
            .collect();
        for _ in 0..30 {
            let c = random_code_from_alphabet(8);
            if !existing.contains(c.as_str()) {
                return c;
            }
        }
        random_code_from_alphabet(8)
    }

    fn evict_if_needed_locked(map: &mut HashMap<String, TournamentRecord>) {
        if map.len() < MAX_TOURNAMENTS {
            return;
        }
        let victim = map
            .values()
            .min_by_key(|t| {
                let finished_rank = if t.status == "finished" || t.status == "cancelled" {
                    0u8
                } else {
                    1u8
                };
                (finished_rank, t.updated_at)
            })
            .map(|t| t.code.clone());
        if let Some(code) = victim {
            map.remove(&code);
        }
    }

    fn resolve_viewer(
        &self,
        t: &TournamentRecord,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
    ) -> (bool, Option<String>) {
        let is_host =
            timing_safe_eq(&t.host_token, host_token.trim()) || self.is_admin_match(admin_key);
        let viewer_pid = if !player_token.trim().is_empty() {
            t.participants
                .iter()
                .find(|p| timing_safe_eq(&p.token, player_token.trim()))
                .map(|p| p.id.clone())
        } else {
            None
        };
        (is_host, viewer_pid)
    }

    fn serialize_tournament(
        t: &TournamentRecord,
        is_host: bool,
        viewer_pid: Option<&str>,
    ) -> PublicTournamentDto {
        let mut ip_counts: HashMap<&str, usize> = HashMap::new();
        for p in &t.participants {
            if !p.ip_hash.is_empty() {
                *ip_counts.entry(p.ip_hash.as_str()).or_insert(0) += 1;
            }
        }

        let participants = t
            .participants
            .iter()
            .map(|p| {
                let display_name = if p.display_name.is_empty() {
                    p.name.clone()
                } else {
                    p.display_name.clone()
                };
                let can_see_private = is_host || viewer_pid == Some(p.id.as_str());
                let full_name_val = if p.full_name.is_empty() {
                    p.name.clone()
                } else {
                    p.full_name.clone()
                };
                PublicParticipantDto {
                    id: p.id.clone(),
                    name: display_name.clone(),
                    display_name,
                    full_name: if can_see_private {
                        Some(full_name_val)
                    } else {
                        None
                    },
                    email: if can_see_private && !p.email.is_empty() {
                        Some(p.email.clone())
                    } else {
                        None
                    },
                    whatsapp: if can_see_private && !p.whatsapp.is_empty() {
                        Some(p.whatsapp.clone())
                    } else {
                        None
                    },
                    contact: if can_see_private {
                        Some(p.contact.clone())
                    } else {
                        None
                    },
                    ip_flag: is_host
                        && !p.ip_hash.is_empty()
                        && ip_counts.get(p.ip_hash.as_str()).copied().unwrap_or(0) > 1,
                    seed: p.seed,
                    status: p.status.clone(),
                    points: p.points,
                    wins: p.wins,
                    losses: p.losses,
                    matches_played: p.matches_played,
                    joined_at: p.joined_at,
                }
            })
            .collect();

        let reveal_seed = if matches!(
            t.status.as_str(),
            "active" | "dispute_window" | "payout_pending" | "finished"
        ) {
            t.draw_seed_reveal.clone()
        } else {
            None
        };

        PublicTournamentDto {
            code: t.code.clone(),
            title: t.title.clone(),
            host_name: t.host_name.clone(),
            game_id: t.game_id.clone(),
            game_name: game_display_name(&t.game_id)
                .unwrap_or(&t.game_id)
                .to_string(),
            format: t.format.clone(),
            visibility: t.visibility.clone(),
            status: t.status.clone(),
            min_players: t.min_players,
            max_players: t.max_players,
            table_size: t.table_size,
            total_rounds: t.total_rounds,
            schedule_text: t.schedule_text.clone(),
            prize: t.prize.clone(),
            prize_source: t.prize_source.clone(),
            prize_ready: t.prize_ready,
            dispute_window_hours: t.dispute_window_hours,
            dispute_window_ends_at: t.dispute_window_ends_at,
            tier: t.tier,
            next_tournament_code: t.next_tournament_code.clone(),
            rules: t.rules.clone(),
            draw_commit_hash: t.draw_commit_hash.clone(),
            draw_seed_reveal: reveal_seed,
            participant_count: t.participants.len(),
            pending_hold_count: t.pending_registrations.len(),
            participants,
            standings: build_sorted_standings(t),
            matches: t.matches.clone(),
            payout: PublicPayoutDto {
                status: t.payout.status.clone(),
                method_type: t.payout.method_type.clone(),
                provider_name: t.payout.provider_name.clone(),
                account_masked: t.payout.account_masked.clone(),
                name_matches: t.payout.name_matches,
                proof_note: t.payout.proof_note.clone(),
                submitted_at: t.payout.submitted_at,
                paid_at: t.payout.paid_at,
            },
            audit_log: if is_host {
                t.audit_log.iter().rev().take(40).rev().cloned().collect()
            } else {
                Vec::new()
            },
            champion_id: t.champion_id.clone(),
            runner_up_id: t.runner_up_id.clone(),
            third_place_id: t.third_place_id.clone(),
            created_at: t.created_at,
            updated_at: t.updated_at,
            started_at: t.started_at,
            finished_at: t.finished_at,
        }
    }

    pub fn list_public(
        &self,
        game_filter: Option<&str>,
        status_filter: Option<&str>,
    ) -> ListPublicOutput {
        let clean_game = game_filter
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty());
        let clean_status = status_filter
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty());

        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let mut game_counts: HashMap<String, usize> = HashMap::new();
        for t in guard.values_mut() {
            Self::prune_pending(t);
            if t.visibility == "public" {
                *game_counts.entry(t.game_id.clone()).or_insert(0) += 1;
            }
        }

        let available_games: Vec<AvailableGameDto> = game_counts
            .into_iter()
            .map(|(id, count)| AvailableGameDto {
                name: game_display_name(&id).unwrap_or(&id).to_string(),
                id,
                count,
            })
            .collect();

        let mut items: Vec<&TournamentRecord> = guard
            .values()
            .filter(|t| {
                t.visibility == "public"
                    && clean_game.as_ref().is_none_or(|g| &t.game_id == g)
                    && clean_status.as_ref().is_none_or(|s| &t.status == s)
            })
            .collect();

        items.sort_by(|a, b| {
            let rank = |s: &str| match s {
                "registration" => 0u8,
                "active" | "dispute_window" | "payout_pending" => 1u8,
                "finished" => 2u8,
                _ => 3u8,
            };
            rank(&a.status)
                .cmp(&rank(&b.status))
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });

        let tournaments = items
            .into_iter()
            .map(|t| TournamentSummaryDto {
                code: t.code.clone(),
                title: t.title.clone(),
                host_name: t.host_name.clone(),
                game_id: t.game_id.clone(),
                game_name: game_display_name(&t.game_id)
                    .unwrap_or(&t.game_id)
                    .to_string(),
                format: t.format.clone(),
                visibility: t.visibility.clone(),
                status: t.status.clone(),
                min_players: t.min_players,
                max_players: t.max_players,
                table_size: t.table_size,
                total_rounds: t.total_rounds,
                schedule_text: t.schedule_text.clone(),
                prize: t.prize.clone(),
                prize_ready: t.prize_ready,
                participant_count: t.participants.len(),
                pending_hold_count: t.pending_registrations.len(),
                champion_id: t.champion_id.clone(),
                created_at: t.created_at,
                updated_at: t.updated_at,
            })
            .collect();

        ListPublicOutput {
            tournaments,
            available_games,
        }
    }

    pub fn create_tournament(
        &self,
        input: CreateTournamentInput,
    ) -> Result<CreateTournamentOutput, TournamentError> {
        let text_checks = [
            input.title.as_deref(),
            input.host_name.as_deref(),
            input.prize.as_deref(),
            input.prize_source.as_deref(),
            input.schedule_text.as_deref(),
            input.rules.as_deref(),
        ];
        if text_checks
            .into_iter()
            .flatten()
            .any(contains_dangerous_code_pattern)
        {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Input mengandung pola kode atau skrip yang tidak diizinkan.",
            ));
        }

        let raw_title = input
            .title
            .as_deref()
            .map(strip_control_chars)
            .unwrap_or_default()
            .chars()
            .take(60)
            .collect::<String>();
        if !raw_title.is_empty() && raw_title.chars().count() < 3 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_TITLE",
                "Nama turnamen minimal 3 karakter.",
            ));
        }
        let title = if raw_title.is_empty() {
            "Piala Santai Catur 10K".to_string()
        } else {
            raw_title
        };

        let host_name = sanitize_field(input.host_name.as_deref(), "Panitia", 24);
        let prize = sanitize_field(input.prize.as_deref(), "Rp 10.000", 60);
        let prize_source = sanitize_field(input.prize_source.as_deref(), "Dana Penyelenggara", 60);
        let schedule_text = sanitize_field(input.schedule_text.as_deref(), "", 80);
        let rules = sanitize_field(input.rules.as_deref(), "", 280);
        let prize_ready = input.prize_ready.unwrap_or(true);
        let dispute_window_hours = input.dispute_window_hours.unwrap_or(24).min(72);

        let game_id = input
            .game_id
            .as_deref()
            .unwrap_or("catur")
            .trim()
            .to_ascii_lowercase();
        if game_display_name(&game_id).is_none() {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_GAME",
                "Pilihan game turnamen tidak valid.",
            ));
        }

        let mut format = if input.format.as_deref() == Some("points") {
            "points".to_string()
        } else {
            "bracket".to_string()
        };
        if game_id == "catur" {
            format = "bracket".to_string();
        }

        let (max_players, table_size, total_rounds) = if format == "bracket" {
            let max_p: usize = match input.max_players {
                Some(4) => 4,
                Some(16) => 16,
                _ => 8,
            };
            (max_p, 2usize, max_p.trailing_zeros())
        } else {
            let max_p = input.max_players.unwrap_or(8).clamp(4, 16);
            let t_size = input.table_size.unwrap_or(4).clamp(2, 4);
            let rounds = input.total_rounds.unwrap_or(2).clamp(1, 3);
            (max_p, t_size, rounds)
        };
        let min_players = input
            .min_players
            .unwrap_or_else(|| 4.min(max_players))
            .clamp(2, max_players);

        let visibility = if input.visibility.as_deref() == Some("private") {
            "private".to_string()
        } else {
            "public".to_string()
        };

        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        Self::evict_if_needed_locked(&mut guard);
        let code = Self::generate_code_locked(&guard).ok_or_else(|| {
            TournamentError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "CODE_GEN_FAILED",
                "Gagal membuat kode turnamen baru.",
            )
        })?;

        let host_token = Uuid::new_v4().simple().to_string();
        let now = now_ms();
        let mut record = TournamentRecord {
            code: code.clone(),
            host_token: host_token.clone(),
            title: title.clone(),
            host_name,
            game_id: game_id.clone(),
            format,
            visibility,
            status: "registration".to_string(),
            min_players,
            max_players,
            table_size,
            total_rounds,
            schedule_text,
            prize,
            prize_source,
            prize_ready,
            dispute_window_hours,
            dispute_window_ends_at: None,
            tier: 1,
            next_tournament_code: None,
            rules,
            draw_commit_hash: None,
            draw_seed_reveal: None,
            pending_registrations: Vec::new(),
            participants: Vec::new(),
            matches: Vec::new(),
            payout: PayoutRecord::default(),
            audit_log: Vec::new(),
            champion_id: None,
            runner_up_id: None,
            third_place_id: None,
            created_at: now,
            updated_at: now,
            started_at: None,
            finished_at: None,
        };
        Self::append_audit(
            &mut record,
            "CREATE_TOURNAMENT",
            &format!("{title} ({})", game_display_name(&game_id).unwrap_or(&game_id)),
        );

        let dto = Self::serialize_tournament(&record, true, None);
        guard.insert(code.clone(), record);
        self.persist_locked(&guard);

        Ok(CreateTournamentOutput {
            code,
            host_token,
            tournament: dto,
        })
    }

    pub fn get_tournament(
        &self,
        raw_code: &str,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
    ) -> Result<GetTournamentOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        Self::prune_pending(t);
        let (is_host, viewer_pid) = self.resolve_viewer(t, host_token, player_token, admin_key);
        let dto = Self::serialize_tournament(t, is_host, viewer_pid.as_deref());
        Ok(GetTournamentOutput {
            is_host,
            viewer_participant_id: viewer_pid,
            tournament: dto,
        })
    }

    pub fn request_registration_otp(
        &self,
        raw_code: &str,
        input: RequestOtpInput,
        client_ip: &str,
    ) -> Result<RequestOtpOutput, TournamentError> {
        if contains_dangerous_code_pattern(&input.full_name)
            || contains_dangerous_code_pattern(&input.email)
            || input
                .display_name
                .as_deref()
                .is_some_and(contains_dangerous_code_pattern)
            || input
                .whatsapp
                .as_deref()
                .is_some_and(contains_dangerous_code_pattern)
        {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Input mengandung pola kode atau skrip yang tidak diizinkan.",
            ));
        }

        if !input.age_confirmed {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "AGE_REQUIRED",
                "Konfirmasi usia 18+ atau izin orang tua/wali wajib dicentang.",
            ));
        }
        if !input.rules_accepted {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "RULES_REQUIRED",
                "Persetujuan aturan turnamen dan kebijakan privasi wajib dicentang.",
            ));
        }

        let clean_full_name: String = strip_control_chars(&input.full_name)
            .split_whitespace()
            .collect::<Vec<&str>>()
            .join(" ");
        let full_len = clean_full_name.chars().count();
        let full_letters_only = !clean_full_name.is_empty()
            && clean_full_name
                .chars()
                .all(|c| c.is_ascii_alphabetic() || c == ' ');
        if !full_letters_only || !(3..=60).contains(&full_len) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_FULL_NAME",
                "Nama lengkap hanya boleh berisi huruf dan spasi (3-60 karakter).",
            ));
        }

        let raw_display: String = sanitize_chat_text(input.display_name.as_deref().unwrap_or(""))
            .replace('\u{2014}', "-")
            .split_whitespace()
            .collect::<Vec<&str>>()
            .join(" ");
        let clean_display = if raw_display.is_empty() {
            default_display_name(&clean_full_name)
        } else {
            let disp_len = raw_display.chars().count();
            let disp_letters_only = raw_display
                .chars()
                .all(|c| c.is_ascii_alphabetic() || c == ' ');
            if !disp_letters_only || !(2..=24).contains(&disp_len) {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_DISPLAY_NAME",
                    "Nama tampilan hanya boleh berisi huruf dan spasi (2-24 karakter).",
                ));
            }
            raw_display
        };
        if clean_display.chars().count() < 2 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_DISPLAY_NAME",
                "Nama tampilan minimal 2 karakter.",
            ));
        }
        if contains_impersonation_or_url(&clean_display) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "DISPLAY_NAME_BLOCKED",
                "Nama tampilan tidak boleh memakai kata admin/panitia/resmi atau tautan.",
            ));
        }

        let Some((email_raw, domain, normalized_email)) = normalize_email(&input.email) else {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_EMAIL",
                "Format alamat email tidak valid.",
            ));
        };
        if DISPOSABLE_DOMAINS.contains(&domain.as_str()) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "DISPOSABLE_EMAIL_BLOCKED",
                "Domain email sementara/sekali-pakai tidak diizinkan. Gunakan email utama kamu.",
            ));
        }

        let clean_wa = strip_control_chars(input.whatsapp.as_deref().unwrap_or(""))
            .trim()
            .to_string();
        if !clean_wa.is_empty()
            && (!clean_wa.chars().all(|c| c.is_ascii_digit())
                || !(8..=16).contains(&clean_wa.len()))
        {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_WHATSAPP",
                "Nomor WhatsApp hanya boleh berisi angka (8-16 digit).",
            ));
        }

        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "registration" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "REGISTRATION_CLOSED",
                "Pendaftaran turnamen sudah ditutup.",
            ));
        }
        Self::prune_pending(t);

        if t.participants
            .iter()
            .any(|p| !p.normalized_email.is_empty() && p.normalized_email == normalized_email)
        {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "EMAIL_ALREADY_REGISTERED",
                "Email ini sudah terdaftar di turnamen ini. Gunakan Kode Peserta atau Magic Link dari email konfirmasi.",
            ));
        }
        if t.participants.iter().any(|p| {
            let d = if p.display_name.is_empty() {
                &p.name
            } else {
                &p.display_name
            };
            d.eq_ignore_ascii_case(&clean_display)
        }) {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "DUPLICATE_NAME",
                format!("Nama tampilan \"{clean_display}\" sudah dipakai peserta lain."),
            ));
        }

        let existing_idx = t
            .pending_registrations
            .iter()
            .position(|item| item.normalized_email == normalized_email);
        let effective_count =
            t.participants.len() + t.pending_registrations.len() - usize::from(existing_idx.is_some());
        if effective_count >= t.max_players {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_FULL",
                format!(
                    "Kuota turnamen penuh ({} slot termasuk peserta yang sedang verifikasi email).",
                    t.max_players
                ),
            ));
        }

        let now = now_ms();
        if let Some(idx) = existing_idx {
            let avail = t.pending_registrations[idx].resend_available_at;
            if avail > now {
                let wait_secs = (avail - now).div_ceil(1000);
                return Err(TournamentError::new(
                    StatusCode::TOO_MANY_REQUESTS,
                    "OTP_COOLDOWN",
                    format!("Tunggu {wait_secs} detik sebelum meminta kode OTP baru."),
                ));
            }
        }

        let otp = format!("{:06}", rand::rng().random_range(100_000..1_000_000));
        let pending_id = format!("pend_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let ip_hash = if client_ip.is_empty() {
            String::new()
        } else {
            sha256_hex(client_ip).chars().take(16).collect()
        };

        let entry = PendingRegistrationRecord {
            pending_id: pending_id.clone(),
            full_name: clean_full_name.clone(),
            display_name: clean_display,
            email: email_raw.clone(),
            normalized_email,
            whatsapp: clean_wa,
            ip_hash,
            otp_hash: sha256_hex(&otp),
            otp_attempts: 0,
            otp_expires_at: now + OTP_EXPIRY_MS,
            hold_expires_at: now + HOLD_EXPIRY_MS,
            resend_available_at: now + RESEND_COOLDOWN_MS,
            created_at: now,
        };

        if let Some(idx) = existing_idx {
            t.pending_registrations[idx] = entry;
        } else {
            t.pending_registrations.push(entry);
        }
        t.updated_at = now;
        let t_title = t.title.clone();
        let t_code = t.code.clone();
        self.persist_locked(&guard);

        Ok(RequestOtpOutput {
            pending_id,
            masked_email: mask_email(&email_raw),
            email_to: email_raw,
            full_name: clean_full_name,
            tournament_title: t_title,
            tournament_code: t_code,
            otp_plain: otp,
        })
    }

    pub fn resend_registration_otp(
        &self,
        raw_code: &str,
        pending_id: &str,
    ) -> Result<RequestOtpOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "registration" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "REGISTRATION_CLOSED",
                "Pendaftaran turnamen sudah ditutup.",
            ));
        }
        Self::prune_pending(t);
        let idx = t
            .pending_registrations
            .iter()
            .position(|item| item.pending_id == pending_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "PENDING_NOT_FOUND",
                    "Sesi OTP tidak ditemukan atau sudah kedaluwarsa. Silakan daftar ulang.",
                )
            })?;

        let now = now_ms();
        let avail = t.pending_registrations[idx].resend_available_at;
        if avail > now {
            let wait_secs = (avail - now).div_ceil(1000);
            return Err(TournamentError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "OTP_COOLDOWN",
                format!("Tunggu {wait_secs} detik sebelum kirim ulang OTP."),
            ));
        }

        let otp = format!("{:06}", rand::rng().random_range(100_000..1_000_000));
        t.pending_registrations[idx].otp_hash = sha256_hex(&otp);
        t.pending_registrations[idx].otp_attempts = 0;
        t.pending_registrations[idx].otp_expires_at = now + OTP_EXPIRY_MS;
        t.pending_registrations[idx].hold_expires_at = now + HOLD_EXPIRY_MS;
        t.pending_registrations[idx].resend_available_at = now + RESEND_COOLDOWN_MS;
        t.updated_at = now;

        let out = RequestOtpOutput {
            pending_id: t.pending_registrations[idx].pending_id.clone(),
            masked_email: mask_email(&t.pending_registrations[idx].email),
            email_to: t.pending_registrations[idx].email.clone(),
            full_name: t.pending_registrations[idx].full_name.clone(),
            tournament_title: t.title.clone(),
            tournament_code: t.code.clone(),
            otp_plain: otp,
        };
        self.persist_locked(&guard);
        Ok(out)
    }

    pub fn verify_registration_otp(
        &self,
        raw_code: &str,
        input: VerifyOtpInput,
    ) -> Result<VerifyOtpOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "registration" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "REGISTRATION_CLOSED",
                "Pendaftaran turnamen sudah ditutup.",
            ));
        }
        Self::prune_pending(t);
        let idx = t
            .pending_registrations
            .iter()
            .position(|item| item.pending_id == input.pending_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "PENDING_NOT_FOUND",
                    "Sesi verifikasi kedaluwarsa. Silakan ulangi pendaftaran.",
                )
            })?;

        let now = now_ms();
        if t.pending_registrations[idx].otp_expires_at < now {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "OTP_EXPIRED",
                "Kode OTP sudah kedaluwarsa. Klik Kirim Ulang OTP.",
            ));
        }
        if t.pending_registrations[idx].otp_attempts >= 5 {
            t.pending_registrations.remove(idx);
            self.persist_locked(&guard);
            return Err(TournamentError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "OTP_TOO_MANY_ATTEMPTS",
                "Terlalu banyak percobaan OTP salah. Silakan daftar ulang.",
            ));
        }

        let clean_otp: String = input.otp.chars().filter(|c| c.is_ascii_digit()).collect();
        if clean_otp.len() != 6
            || !timing_safe_eq(&t.pending_registrations[idx].otp_hash, &sha256_hex(&clean_otp))
        {
            t.pending_registrations[idx].otp_attempts += 1;
            let left = 5u32.saturating_sub(t.pending_registrations[idx].otp_attempts);
            t.updated_at = now;
            self.persist_locked(&guard);
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "OTP_INVALID",
                format!("Kode OTP salah. Sisa percobaan: {left}."),
            ));
        }

        let max_players = t.max_players;
        if t.participants.len() >= max_players {
            t.pending_registrations.remove(idx);
            self.persist_locked(&guard);
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_FULL",
                format!("Kuota turnamen sudah penuh ({max_players} peserta)."),
            ));
        }

        let entry = t.pending_registrations.remove(idx);
        let participant_id = format!("tp_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let player_token = Uuid::new_v4().simple().to_string();
        let participant_code = Self::generate_participant_code(t);
        let magic_token = Uuid::new_v4().simple().to_string();

        t.participants.push(TournamentParticipantRecord {
            id: participant_id.clone(),
            token: player_token.clone(),
            participant_code: participant_code.clone(),
            magic_token: magic_token.clone(),
            name: entry.display_name.clone(),
            display_name: entry.display_name.clone(),
            full_name: entry.full_name.clone(),
            email: entry.email.clone(),
            normalized_email: entry.normalized_email,
            whatsapp: entry.whatsapp,
            contact: String::new(),
            ip_hash: entry.ip_hash,
            seed: None,
            status: "registered".to_string(),
            points: 0,
            wins: 0,
            losses: 0,
            matches_played: 0,
            joined_at: now,
        });
        Self::append_audit(
            t,
            "PARTICIPANT_VERIFIED",
            &format!("{} ({})", entry.display_name, mask_email(&entry.email)),
        );
        t.updated_at = now;
        let dto = Self::serialize_tournament(t, false, Some(&participant_id));
        let out = VerifyOtpOutput {
            participant_id,
            participant_code,
            player_token,
            magic_token,
            email_to: entry.email,
            full_name: entry.full_name,
            display_name: entry.display_name,
            tournament_title: t.title.clone(),
            tournament_code: t.code.clone(),
            schedule_text: t.schedule_text.clone(),
            prize: t.prize.clone(),
            tournament: dto,
        };
        self.persist_locked(&guard);
        Ok(out)
    }

    pub fn auth_by_code(
        &self,
        raw_code: &str,
        input: AuthByCodeInput,
    ) -> Result<AuthByCodeOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        let clean_pcode = input
            .participant_code
            .as_deref()
            .map(normalize_code)
            .unwrap_or_default();
        let clean_magic = input
            .magic_token
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .to_string();

        let matched = t
            .participants
            .iter()
            .find(|p| {
                (!clean_pcode.is_empty()
                    && !p.participant_code.is_empty()
                    && timing_safe_eq(&p.participant_code, &clean_pcode))
                    || (!clean_magic.is_empty()
                        && !p.magic_token.is_empty()
                        && timing_safe_eq(&p.magic_token, &clean_magic))
            })
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::UNAUTHORIZED,
                    "INVALID_PARTICIPANT_CODE",
                    "Kode Peserta atau Magic Link tidak valid.",
                )
            })?;

        let display_name = if matched.display_name.is_empty() {
            matched.name.clone()
        } else {
            matched.display_name.clone()
        };
        let dto = Self::serialize_tournament(t, false, Some(&matched.id));
        Ok(AuthByCodeOutput {
            participant_id: matched.id.clone(),
            player_token: matched.token.clone(),
            display_name,
            tournament: dto,
        })
    }

    pub fn join_tournament(
        &self,
        raw_code: &str,
        input: JoinTournamentInput,
        host_token: &str,
        admin_key: &str,
    ) -> Result<JoinTournamentOutput, TournamentError> {
        if contains_dangerous_code_pattern(&input.name)
            || input
                .contact
                .as_deref()
                .is_some_and(contains_dangerous_code_pattern)
        {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Input mengandung pola kode atau skrip yang tidak diizinkan.",
            ));
        }

        let clean_name: String = sanitize_chat_text(&input.name)
            .replace('\u{2014}', "-")
            .chars()
            .take(24)
            .collect::<String>()
            .trim()
            .to_string();
        if clean_name.is_empty() {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_NAME",
                "Masukkan nama peserta terlebih dahulu.",
            ));
        }
        let clean_full = sanitize_field(input.full_name.as_deref(), &clean_name, 60);
        let clean_contact = sanitize_field(input.contact.as_deref(), "", 60);

        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        let is_host =
            timing_safe_eq(&t.host_token, host_token.trim()) || self.is_admin_match(admin_key);
        if !is_host {
            return Err(TournamentError::new(
                StatusCode::FORBIDDEN,
                "OTP_REQUIRED",
                "Pendaftaran peserta wajib melalui verifikasi OTP email.",
            ));
        }

        if t.status != "registration" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "REGISTRATION_CLOSED",
                "Pendaftaran turnamen sudah ditutup.",
            ));
        }
        if t.participants.len() >= t.max_players {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_FULL",
                format!("Kuota turnamen sudah penuh ({} peserta).", t.max_players),
            ));
        }
        if t.participants.iter().any(|p| {
            let d = if p.display_name.is_empty() {
                &p.name
            } else {
                &p.display_name
            };
            d.eq_ignore_ascii_case(&clean_name)
        }) {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "DUPLICATE_NAME",
                format!("Nama \"{clean_name}\" sudah terdaftar di turnamen ini."),
            ));
        }

        let participant_id = format!("tp_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let player_token = Uuid::new_v4().simple().to_string();
        let participant_code = Self::generate_participant_code(t);
        let magic_token = Uuid::new_v4().simple().to_string();
        let now = now_ms();

        t.participants.push(TournamentParticipantRecord {
            id: participant_id.clone(),
            token: player_token.clone(),
            participant_code: participant_code.clone(),
            magic_token,
            name: clean_name.clone(),
            display_name: clean_name.clone(),
            full_name: clean_full,
            email: input.email.unwrap_or_default().trim().to_ascii_lowercase(),
            normalized_email: String::new(),
            whatsapp: String::new(),
            contact: clean_contact,
            ip_hash: String::new(),
            seed: None,
            status: "registered".to_string(),
            points: 0,
            wins: 0,
            losses: 0,
            matches_played: 0,
            joined_at: now,
        });
        Self::append_audit(t, "ADMIN_ADD_PARTICIPANT", &clean_name);
        t.updated_at = now;
        let dto = Self::serialize_tournament(t, true, Some(&participant_id));
        self.persist_locked(&guard);

        Ok(JoinTournamentOutput {
            participant_id,
            participant_code,
            player_token,
            tournament: dto,
        })
    }

    pub fn leave_tournament(
        &self,
        raw_code: &str,
        participant_id: Option<&str>,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
    ) -> Result<PublicTournamentDto, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "registration" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "ALREADY_STARTED",
                "Turnamen sudah berjalan, peserta tidak dapat keluar dari daftar.",
            ));
        }

        let (is_host, viewer_pid) = self.resolve_viewer(t, host_token, player_token, admin_key);
        if !is_host && viewer_pid.is_none() {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Token peserta atau host tidak valid.",
            ));
        }

        let requested = participant_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let target_id = if is_host {
            requested.or_else(|| viewer_pid.clone())
        } else {
            viewer_pid.clone()
        }
        .ok_or_else(|| {
            TournamentError::new(
                StatusCode::BAD_REQUEST,
                "MISSING_PARTICIPANT",
                "Pilih peserta yang ingin dihapus.",
            )
        })?;

        if !is_host && viewer_pid.as_deref() != Some(target_id.as_str()) {
            return Err(TournamentError::new(
                StatusCode::FORBIDDEN,
                "FORBIDDEN",
                "Anda hanya bisa membatalkan pendaftaran diri sendiri.",
            ));
        }

        let pos = t
            .participants
            .iter()
            .position(|p| p.id == target_id)
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "PARTICIPANT_NOT_FOUND",
                    "Peserta tidak ditemukan.",
                )
            })?;
        let removed = t.participants.remove(pos);
        let removed_label = if removed.display_name.is_empty() {
            removed.name
        } else {
            removed.display_name
        };
        Self::append_audit(
            t,
            if is_host {
                "ADMIN_REMOVE_PARTICIPANT"
            } else {
                "PARTICIPANT_WITHDRAW"
            },
            &removed_label,
        );
        t.updated_at = now_ms();
        let (next_is_host, next_viewer_pid) =
            self.resolve_viewer(t, host_token, player_token, admin_key);
        let dto = Self::serialize_tournament(t, next_is_host, next_viewer_pid.as_deref());
        self.persist_locked(&guard);

        Ok(dto)
    }

    pub fn start_tournament(
        &self,
        raw_code: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<StartTournamentOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !timing_safe_eq(&t.host_token, host_token.trim()) && !self.is_admin_match(admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia (Host) yang dapat memulai turnamen.",
            ));
        }
        if t.status != "registration" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "ALREADY_STARTED",
                "Turnamen sudah dimulai.",
            ));
        }
        if t.participants.len() < 2 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "NOT_ENOUGH_PLAYERS",
                "Minimal dibutuhkan 2 peserta untuk memulai turnamen.",
            ));
        }

        let seed_reveal = Uuid::new_v4().simple().to_string();
        let commit_hash = sha256_hex(&seed_reveal);
        t.draw_seed_reveal = Some(seed_reveal);
        t.draw_commit_hash = Some(commit_hash.clone());
        t.pending_registrations.clear();

        let ids: Vec<String> = t.participants.iter().map(|p| p.id.clone()).collect();
        if t.format == "bracket" {
            let (matches, rounds, seed_map) = build_bracket_matches(&ids);
            t.matches = matches;
            t.total_rounds = rounds;
            for (idx, pid) in seed_map.iter().enumerate() {
                if let Some(p) = t.participants.iter_mut().find(|item| &item.id == pid) {
                    p.seed = Some((idx + 1) as u32);
                }
            }
        } else {
            let (matches, rounds) = build_points_matches(&ids, t.table_size, t.total_rounds);
            t.matches = matches;
            t.total_rounds = rounds;
        }

        let now = now_ms();
        t.status = "active".to_string();
        t.started_at = Some(now);
        t.updated_at = now;
        Self::append_audit(
            t,
            "START_TOURNAMENT",
            &format!(
                "{} peserta, hash={}",
                t.participants.len(),
                &commit_hash[..12]
            ),
        );

        let name_map: HashMap<String, String> = t
            .participants
            .iter()
            .map(|p| {
                let d = if p.display_name.is_empty() {
                    p.name.clone()
                } else {
                    p.display_name.clone()
                };
                (p.id.clone(), d)
            })
            .collect();

        let mut email_targets = Vec::new();
        for p in &t.participants {
            if p.email.is_empty() {
                continue;
            }
            let d_name = name_map.get(&p.id).cloned().unwrap_or_else(|| p.name.clone());
            let mut opponent_text = "Cek halaman bagan untuk lawan kamu.".to_string();
            if let Some(r1) = t
                .matches
                .iter()
                .find(|m| m.round == 1 && m.player_ids.iter().any(|s| s.as_deref() == Some(&p.id)))
            {
                if r1.reason_type.as_deref() == Some("bye") {
                    opponent_text = "Lolos otomatis (BYE) ke ronde berikutnya!".to_string();
                } else {
                    let others: Vec<String> = r1
                        .player_ids
                        .iter()
                        .filter_map(|s| s.as_ref())
                        .filter(|pid| *pid != &p.id)
                        .filter_map(|pid| name_map.get(pid).cloned())
                        .collect();
                    if !others.is_empty() {
                        opponent_text = format!("Lawan: {}", others.join(", "));
                    }
                }
            }
            email_targets.push(BracketEmailTarget {
                email_to: p.email.clone(),
                display_name: d_name,
                opponent_text,
            });
        }

        let dto = Self::serialize_tournament(t, true, None);
        let schedule_text = t.schedule_text.clone();
        self.persist_locked(&guard);

        Ok(StartTournamentOutput {
            tournament: dto,
            schedule_text,
            email_targets,
        })
    }

    pub fn checkin_match(
        &self,
        raw_code: &str,
        match_id: &str,
        player_token: &str,
    ) -> Result<PublicTournamentDto, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "active" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_NOT_ACTIVE",
                "Turnamen belum aktif.",
            ));
        }

        let (_, viewer_pid) = self.resolve_viewer(t, "", player_token, "");
        let pid = viewer_pid.ok_or_else(|| {
            TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya peserta di match ini yang bisa melakukan check-in.",
            )
        })?;

        let m_idx = t
            .matches
            .iter()
            .position(|m| m.id == match_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "MATCH_NOT_FOUND",
                    "Pertandingan tidak ditemukan.",
                )
            })?;
        if !t.matches[m_idx]
            .player_ids
            .iter()
            .any(|s| s.as_deref() == Some(pid.as_str()))
        {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya peserta di match ini yang bisa melakukan check-in.",
            ));
        }
        if t.matches[m_idx].status != "ready" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "MATCH_NOT_READY",
                "Match ini belum siap untuk check-in.",
            ));
        }

        if !t.matches[m_idx].checked_in_player_ids.contains(&pid) {
            t.matches[m_idx].checked_in_player_ids.push(pid.clone());
        }
        if let Some(p) = t.participants.iter_mut().find(|item| item.id == pid) {
            if p.status == "registered" {
                p.status = "checked_in".to_string();
            }
        }
        t.updated_at = now_ms();
        let dto = Self::serialize_tournament(t, false, Some(&pid));
        self.persist_locked(&guard);
        Ok(dto)
    }

    pub fn attach_match_room(
        &self,
        raw_code: &str,
        match_id: &str,
        room_code: &str,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
    ) -> Result<PublicTournamentDto, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "active" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_NOT_ACTIVE",
                "Turnamen belum aktif atau sudah selesai.",
            ));
        }

        let (is_host, viewer_pid) = self.resolve_viewer(t, host_token, player_token, admin_key);
        let m_idx = t
            .matches
            .iter()
            .position(|m| m.id == match_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "MATCH_NOT_FOUND",
                    "Pertandingan tidak ditemukan.",
                )
            })?;

        let in_match = viewer_pid.as_ref().is_some_and(|pid| {
            t.matches[m_idx]
                .player_ids
                .iter()
                .any(|slot| slot.as_deref() == Some(pid.as_str()))
        });
        if !is_host && !in_match {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia atau pemain di meja ini yang dapat menautkan kode room.",
            ));
        }
        if t.matches[m_idx].status != "ready" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "MATCH_NOT_READY",
                "Meja pertandingan ini belum siap atau sudah selesai.",
            ));
        }

        let clean_room = normalize_code(room_code);
        if clean_room.len() < 4 || clean_room.len() > 12 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_ROOM_CODE",
                "Kode room harus 4 hingga 12 huruf/angka.",
            ));
        }

        t.matches[m_idx].room_code = Some(clean_room);
        t.updated_at = now_ms();
        let dto = Self::serialize_tournament(t, is_host, viewer_pid.as_deref());
        self.persist_locked(&guard);

        Ok(dto)
    }

    pub fn report_match_result(
        &self,
        raw_code: &str,
        match_id: &str,
        input: MatchResultInput,
        player_token: &str,
    ) -> Result<PublicTournamentDto, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "active" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_NOT_ACTIVE",
                "Turnamen belum aktif atau sudah selesai.",
            ));
        }

        let (_is_host, viewer_pid) = self.resolve_viewer(t, "", player_token, "");
        let reporter_id = viewer_pid.clone().ok_or_else(|| {
            TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya peserta di pertandingan ini yang dapat melapor hasil.",
            )
        })?;

        let m_idx = t
            .matches
            .iter()
            .position(|m| m.id == match_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "MATCH_NOT_FOUND",
                    "Pertandingan tidak ditemukan.",
                )
            })?;

        let match_players: Vec<String> = t.matches[m_idx]
            .player_ids
            .iter()
            .filter_map(|s| s.clone())
            .collect();
        if !match_players.contains(&reporter_id) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya peserta di pertandingan ini yang dapat melapor hasil.",
            ));
        }
        if t.matches[m_idx].status != "ready" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "MATCH_NOT_READY",
                "Pertandingan belum siap atau sudah disahkan.",
            ));
        }

        let (winner_id, placements) = if t.format == "bracket" {
            let clean_w = input.winner_id.unwrap_or_default().trim().to_string();
            if clean_w.is_empty() || !match_players.contains(&clean_w) {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_WINNER",
                    "Pemenang harus merupakan peserta di pertandingan ini.",
                ));
            }
            (clean_w.clone(), vec![clean_w])
        } else {
            let raw_pl = input.placements.unwrap_or_default();
            if raw_pl.len() != match_players.len() {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_PLACEMENTS",
                    "Urutan juara harus mencakup semua pemain di meja ini.",
                ));
            }
            let unique: HashSet<&String> = raw_pl.iter().collect();
            if unique.len() != match_players.len()
                || !match_players.iter().all(|pid| unique.contains(pid))
            {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_PLACEMENTS",
                    "Urutan juara tidak cocok dengan pemain di meja ini.",
                ));
            }
            (raw_pl[0].clone(), raw_pl)
        };

        let reporter_name = t
            .participants
            .iter()
            .find(|p| p.id == reporter_id)
            .map(|p| {
                if p.display_name.is_empty() {
                    p.name.clone()
                } else {
                    p.display_name.clone()
                }
            })
            .unwrap_or_else(|| "Peserta".to_string());
        let now = now_ms();

        t.matches[m_idx].pending_report = Some(PendingReport {
            reported_by_id: reporter_id.clone(),
            reported_by_name: reporter_name,
            winner_id,
            placements,
            reported_at: now,
        });
        t.updated_at = now;
        let dto = Self::serialize_tournament(t, false, Some(&reporter_id));
        self.persist_locked(&guard);

        Ok(dto)
    }

    pub fn dispute_match(
        &self,
        raw_code: &str,
        match_id: &str,
        input: DisputeMatchInput,
        player_token: &str,
    ) -> Result<PublicTournamentDto, TournamentError> {
        if contains_dangerous_code_pattern(&input.reason) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Alasan sengketa mengandung karakter yang tidak diizinkan.",
            ));
        }
        let clean_reason = sanitize_field(Some(&input.reason), "", 240);
        if clean_reason.chars().count() < 5 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_REASON",
                "Tuliskan alasan laporan/sengketa minimal 5 karakter.",
            ));
        }

        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status != "active" && t.status != "dispute_window" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_NOT_ACTIVE",
                "Turnamen tidak dalam masa pertandingan atau sanggahan.",
            ));
        }

        let (_, viewer_pid) = self.resolve_viewer(t, "", player_token, "");
        let reporter_id = viewer_pid.ok_or_else(|| {
            TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya peserta di pertandingan ini yang dapat mengajukan sengketa.",
            )
        })?;
        let m_idx = t
            .matches
            .iter()
            .position(|m| m.id == match_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "MATCH_NOT_FOUND",
                    "Pertandingan tidak ditemukan.",
                )
            })?;
        if !t.matches[m_idx]
            .player_ids
            .iter()
            .any(|s| s.as_deref() == Some(reporter_id.as_str()))
        {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya peserta di pertandingan ini yang dapat mengajukan sengketa.",
            ));
        }

        let reporter_name = t
            .participants
            .iter()
            .find(|p| p.id == reporter_id)
            .map(|p| {
                if p.display_name.is_empty() {
                    p.name.clone()
                } else {
                    p.display_name.clone()
                }
            })
            .unwrap_or_else(|| "Peserta".to_string());
        let now = now_ms();
        t.matches[m_idx].status = "disputed".to_string();
        t.matches[m_idx].dispute = Some(MatchDispute {
            reported_by_id: reporter_id.clone(),
            reported_by_name: reporter_name,
            reason: clean_reason.clone(),
            reported_at: now,
        });
        let mid = t.matches[m_idx].id.clone();
        Self::append_audit(t, "MATCH_DISPUTED", &format!("{mid}: {clean_reason}"));
        t.updated_at = now;
        let dto = Self::serialize_tournament(t, false, Some(&reporter_id));
        self.persist_locked(&guard);
        Ok(dto)
    }

    pub fn set_match_result(
        &self,
        raw_code: &str,
        match_id: &str,
        input: MatchResultInput,
        host_token: &str,
        admin_key: &str,
    ) -> Result<PublicTournamentDto, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !timing_safe_eq(&t.host_token, host_token.trim()) && !self.is_admin_match(admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia (Host) yang dapat mengesahkan hasil pertandingan.",
            ));
        }
        if t.status != "active" && t.status != "dispute_window" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_NOT_ACTIVE",
                "Turnamen belum aktif atau sudah selesai.",
            ));
        }

        let m_idx = t
            .matches
            .iter()
            .position(|m| m.id == match_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "MATCH_NOT_FOUND",
                    "Pertandingan tidak ditemukan.",
                )
            })?;
        if t.matches[m_idx].status == "pending" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "MATCH_NOT_READY",
                "Pertandingan ini masih menunggu pemenang babak sebelumnya.",
            ));
        }

        let reason_type = match input
            .reason_type
            .as_deref()
            .unwrap_or("normal")
            .to_ascii_lowercase()
            .as_str()
        {
            "wo" => "wo",
            "timeout" => "timeout",
            "dispute_decision" => "dispute_decision",
            "dq" => "dq",
            _ => "normal",
        }
        .to_string();
        let clean_note = sanitize_field(input.note.as_deref(), "", 180);
        let now = now_ms();

        if t.format == "bracket" {
            if t.matches[m_idx].player_ids.iter().any(|s| s.is_none()) {
                return Err(TournamentError::new(
                    StatusCode::CONFLICT,
                    "MATCH_BYE_LOCKED",
                    "Pertandingan BYE otomatis sudah selesai.",
                ));
            }
            let match_players: Vec<String> = t.matches[m_idx]
                .player_ids
                .iter()
                .filter_map(|s| s.clone())
                .collect();
            let clean_w = input.winner_id.unwrap_or_default().trim().to_string();
            if clean_w.is_empty() || !match_players.contains(&clean_w) {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_WINNER",
                    "Pemenang harus merupakan peserta di pertandingan ini.",
                ));
            }
            let loser = match_players.iter().find(|pid| *pid != &clean_w).cloned();

            let cur_round = t.matches[m_idx].round;
            let cur_num = t.matches[m_idx].match_number;

            if cur_round < t.total_rounds {
                let next_round = cur_round + 1;
                let next_num = (cur_num - 1) / 2 + 1;
                let next_slot = ((cur_num - 1) % 2) as usize;
                let next_id = format!("m_r{next_round}_{next_num}");
                if let Some(next_m) = t.matches.iter_mut().find(|m| m.id == next_id) {
                    if next_m.status == "completed" {
                        return Err(TournamentError::new(
                            StatusCode::CONFLICT,
                            "NEXT_MATCH_COMPLETED",
                            "Babak selanjutnya sudah selesai sehingga hasil ini tidak dapat diubah.",
                        ));
                    }
                    if next_m.player_ids.len() == 2 {
                        let changed =
                            next_m.player_ids[next_slot].as_deref() != Some(clean_w.as_str());
                        next_m.player_ids[next_slot] = Some(clean_w.clone());
                        if changed {
                            next_m.room_code = None;
                            next_m.pending_report = None;
                            next_m.checked_in_player_ids.clear();
                        }
                        if next_m.player_ids[0].is_some() && next_m.player_ids[1].is_some() {
                            next_m.status = "ready".to_string();
                        }
                    }
                }
            } else {
                t.champion_id = Some(clean_w.clone());
                t.runner_up_id = loser.clone();
                t.third_place_id = None;
                if t.dispute_window_hours > 0 {
                    t.status = "dispute_window".to_string();
                    t.dispute_window_ends_at =
                        Some(now + u64::from(t.dispute_window_hours) * 60 * 60 * 1000);
                } else {
                    t.status = "payout_pending".to_string();
                    t.dispute_window_ends_at = Some(now);
                }
            }

            let is_final = cur_round == t.total_rounds;
            let mut winner_label = clean_w.clone();
            if let Some(wp) = t.participants.iter_mut().find(|p| p.id == clean_w) {
                wp.wins += 1;
                wp.matches_played += 1;
                wp.status = if is_final {
                    "champion".to_string()
                } else {
                    "active".to_string()
                };
                winner_label = if wp.display_name.is_empty() {
                    wp.name.clone()
                } else {
                    wp.display_name.clone()
                };
            }
            if let Some(lid) = loser {
                if let Some(lp) = t.participants.iter_mut().find(|p| p.id == lid) {
                    lp.losses += 1;
                    lp.matches_played += 1;
                    lp.status = match reason_type.as_str() {
                        "wo" => "wo".to_string(),
                        "dq" => "dq".to_string(),
                        _ => "eliminated".to_string(),
                    };
                }
            }

            t.matches[m_idx].winner_id = Some(clean_w.clone());
            t.matches[m_idx].placements = vec![clean_w];
            t.matches[m_idx].reason_type = Some(reason_type.clone());
            t.matches[m_idx].note = clean_note;
            t.matches[m_idx].status = "completed".to_string();
            t.matches[m_idx].pending_report = None;
            t.matches[m_idx].dispute = None;
            t.matches[m_idx].completed_at = Some(now);
            let mid = t.matches[m_idx].id.clone();
            Self::append_audit(
                t,
                "SET_MATCH_RESULT",
                &format!("{mid} -> {winner_label} ({reason_type})"),
            );
        } else {
            let match_players: Vec<String> = t.matches[m_idx]
                .player_ids
                .iter()
                .filter_map(|s| s.clone())
                .collect();
            let raw_pl = input.placements.unwrap_or_default();
            if raw_pl.len() != match_players.len() {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_PLACEMENTS",
                    "Urutan juara harus mencakup semua pemain di meja ini.",
                ));
            }
            let unique: HashSet<&String> = raw_pl.iter().collect();
            if unique.len() != match_players.len()
                || !match_players.iter().all(|pid| unique.contains(pid))
            {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_PLACEMENTS",
                    "Urutan juara tidak cocok dengan pemain di meja ini.",
                ));
            }

            t.matches[m_idx].winner_id = Some(raw_pl[0].clone());
            t.matches[m_idx].placements = raw_pl;
            t.matches[m_idx].reason_type = Some(reason_type.clone());
            t.matches[m_idx].note = clean_note;
            t.matches[m_idx].status = "completed".to_string();
            t.matches[m_idx].pending_report = None;
            t.matches[m_idx].dispute = None;
            t.matches[m_idx].completed_at = Some(now);

            recompute_points_standings(t);
            if t.matches.iter().all(|m| m.status == "completed") {
                let standings = build_sorted_standings(t);
                t.champion_id = standings.first().map(|s| s.id.clone());
                t.runner_up_id = standings.get(1).map(|s| s.id.clone());
                t.third_place_id = standings.get(2).map(|s| s.id.clone());
                if let Some(cid) = t.champion_id.clone() {
                    if let Some(cp) = t.participants.iter_mut().find(|p| p.id == cid) {
                        cp.status = "champion".to_string();
                    }
                }
                if t.dispute_window_hours > 0 {
                    t.status = "dispute_window".to_string();
                    t.dispute_window_ends_at =
                        Some(now + u64::from(t.dispute_window_hours) * 60 * 60 * 1000);
                } else {
                    t.status = "payout_pending".to_string();
                    t.dispute_window_ends_at = Some(now);
                }
            }
            let mid = t.matches[m_idx].id.clone();
            Self::append_audit(t, "SET_MATCH_RESULT", &format!("{mid} ({reason_type})"));
        }

        t.updated_at = now;
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);

        Ok(dto)
    }

    pub fn send_winner_claim(
        &self,
        raw_code: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<SendClaimOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !timing_safe_eq(&t.host_token, host_token.trim()) && !self.is_admin_match(admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mengirim tautan klaim hadiah.",
            ));
        }
        let champ_id = t.champion_id.clone().ok_or_else(|| {
            TournamentError::new(
                StatusCode::CONFLICT,
                "NO_CHAMPION",
                "Belum ada juara yang ditetapkan.",
            )
        })?;
        if t.matches.iter().any(|m| m.status == "disputed") {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "DISPUTE_OPEN",
                "Selesaikan sengketa yang masih terbuka sebelum memproses hadiah.",
            ));
        }
        let champ = t
            .participants
            .iter()
            .find(|p| p.id == champ_id)
            .cloned()
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "CHAMPION_NOT_FOUND",
                    "Data pemenang tidak ditemukan.",
                )
            })?;

        let claim_token = Uuid::new_v4().simple().to_string();
        let now = now_ms();
        t.status = "payout_pending".to_string();
        t.payout.status = "claim_sent".to_string();
        t.payout.claim_token_hash = Some(sha256_hex(&claim_token));
        t.payout.claim_expires_at = Some(now + CLAIM_EXPIRY_MS);

        let d_name = if champ.display_name.is_empty() {
            champ.name.clone()
        } else {
            champ.display_name.clone()
        };
        let f_name = if champ.full_name.is_empty() {
            d_name.clone()
        } else {
            champ.full_name.clone()
        };
        Self::append_audit(t, "SEND_WINNER_CLAIM", &format!("Dikirim ke {d_name}"));
        t.updated_at = now;
        let dto = Self::serialize_tournament(t, true, None);
        let out = SendClaimOutput {
            tournament: dto,
            email_to: if champ.email.is_empty() {
                None
            } else {
                Some(champ.email)
            },
            full_name: f_name,
            tournament_title: t.title.clone(),
            tournament_code: t.code.clone(),
            prize: t.prize.clone(),
            claim_token,
        };
        self.persist_locked(&guard);
        Ok(out)
    }

    pub fn submit_winner_payout(
        &self,
        raw_code: &str,
        input: SubmitPayoutInput,
    ) -> Result<PublicTournamentDto, TournamentError> {
        if contains_dangerous_code_pattern(&input.provider_name)
            || contains_dangerous_code_pattern(&input.account_number)
            || contains_dangerous_code_pattern(&input.account_name)
        {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Input mengandung pola yang tidak diizinkan.",
            ));
        }

        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        let Some(expected_hash) = t.payout.claim_token_hash.as_deref() else {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "INVALID_CLAIM_TOKEN",
                "Tautan klaim hadiah tidak valid.",
            ));
        };
        if !timing_safe_eq(expected_hash, &sha256_hex(input.claim_token.trim())) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "INVALID_CLAIM_TOKEN",
                "Tautan klaim hadiah tidak cocok.",
            ));
        }
        let now = now_ms();
        if t.payout.claim_expires_at.is_some_and(|exp| exp < now) {
            return Err(TournamentError::new(
                StatusCode::GONE,
                "CLAIM_EXPIRED",
                "Tautan klaim hadiah sudah kedaluwarsa (72 jam). Hubungi panitia.",
            ));
        }

        let method = if input.method_type.trim() == "bank" {
            "bank".to_string()
        } else {
            "ewallet".to_string()
        };
        let provider = sanitize_field(Some(&input.provider_name), "", 32);
        let acc_num: String = input
            .account_number
            .chars()
            .filter(|c| c.is_ascii_digit())
            .collect();
        let acc_name: String = strip_control_chars(&input.account_name)
            .chars()
            .take(60)
            .collect();

        if provider.is_empty() {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_PROVIDER",
                "Pilih nama e-wallet atau bank tujuan.",
            ));
        }
        if method == "ewallet" {
            let valid_ewallet = (acc_num.starts_with("08") || acc_num.starts_with("628"))
                && (9..=15).contains(&acc_num.len());
            if !valid_ewallet {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_EWALLET",
                    "Nomor e-wallet harus nomor ponsel valid (08... / 628...).",
                ));
            }
        } else if !(6..=20).contains(&acc_num.len()) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_BANK_ACCOUNT",
                "Nomor rekening bank harus 6 hingga 20 digit.",
            ));
        }
        if acc_name.chars().count() < 3 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_ACCOUNT_NAME",
                "Masukkan nama pemilik rekening/e-wallet.",
            ));
        }

        let champ_full = t
            .champion_id
            .as_ref()
            .and_then(|cid| t.participants.iter().find(|p| &p.id == cid))
            .map(|p| {
                if p.full_name.is_empty() {
                    p.name.clone()
                } else {
                    p.full_name.clone()
                }
            })
            .unwrap_or_default();
        let name_matches = !champ_full.is_empty() && acc_name.eq_ignore_ascii_case(champ_full.trim());
        let masked = mask_account_number(&acc_num);
        let encrypted = self.encrypt_secret(&acc_num);

        t.payout.status = "submitted".to_string();
        t.payout.method_type = Some(method);
        t.payout.provider_name = Some(provider.clone());
        t.payout.account_masked = Some(masked.clone());
        t.payout.account_encrypted = Some(encrypted);
        t.payout.account_name = Some(acc_name);
        t.payout.name_matches = Some(name_matches);
        t.payout.submitted_at = Some(now);
        Self::append_audit(
            t,
            "WINNER_SUBMITTED_PAYOUT",
            &format!(
                "{provider} {masked} (cocok nama: {})",
                if name_matches { "YA" } else { "TIDAK" }
            ),
        );
        t.updated_at = now;
        let champ_id = t.champion_id.clone();
        let dto = Self::serialize_tournament(t, false, champ_id.as_deref());
        self.persist_locked(&guard);
        Ok(dto)
    }

    pub fn get_admin_payout(
        &self,
        raw_code: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<AdminPayoutDetailDto, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !timing_safe_eq(&t.host_token, host_token.trim()) && !self.is_admin_match(admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat membuka data pencairan hadiah.",
            ));
        }

        let champ = t
            .champion_id
            .as_ref()
            .and_then(|cid| t.participants.iter().find(|p| &p.id == cid))
            .cloned();
        let decrypted = t
            .payout
            .account_encrypted
            .as_deref()
            .map(|enc| self.decrypt_secret(enc))
            .unwrap_or_default();

        let champ_display = champ
            .as_ref()
            .map(|c| {
                if c.display_name.is_empty() {
                    c.name.clone()
                } else {
                    c.display_name.clone()
                }
            })
            .unwrap_or_else(|| "-".to_string());
        Self::append_audit(
            t,
            "VIEW_PAYOUT_DATA",
            &format!("Admin membuka data pencairan {champ_display}"),
        );
        t.updated_at = now_ms();

        let detail = AdminPayoutDetailDto {
            status: t.payout.status.clone(),
            method_type: t.payout.method_type.clone(),
            provider_name: t.payout.provider_name.clone(),
            account_number: decrypted,
            account_masked: t.payout.account_masked.clone(),
            account_name: t.payout.account_name.clone(),
            registered_full_name: champ.map(|c| {
                if c.full_name.is_empty() {
                    c.name
                } else {
                    c.full_name
                }
            }),
            name_matches: t.payout.name_matches,
            proof_note: t.payout.proof_note.clone(),
            submitted_at: t.payout.submitted_at,
            paid_at: t.payout.paid_at,
        };
        self.persist_locked(&guard);
        Ok(detail)
    }

    pub fn mark_payout_paid(
        &self,
        raw_code: &str,
        proof_note: Option<&str>,
        host_token: &str,
        admin_key: &str,
    ) -> Result<MarkPaidOutput, TournamentError> {
        if proof_note.is_some_and(contains_dangerous_code_pattern) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Catatan bukti mengandung pola yang tidak diizinkan.",
            ));
        }
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !timing_safe_eq(&t.host_token, host_token.trim()) && !self.is_admin_match(admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat menandai hadiah sudah dibayar.",
            ));
        }
        if t.champion_id.is_none() {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "NO_CHAMPION",
                "Belum ada juara yang ditetapkan.",
            ));
        }
        let clean_proof = sanitize_field(proof_note, "Transfer selesai oleh panitia", 180);
        let now = now_ms();

        t.payout.status = "paid".to_string();
        t.payout.proof_note = clean_proof.clone();
        t.payout.paid_at = Some(now);
        t.status = "finished".to_string();
        t.finished_at = Some(now);
        Self::append_audit(t, "MARK_PAYOUT_PAID", &clean_proof);
        t.updated_at = now;

        let champ = t
            .champion_id
            .as_ref()
            .and_then(|cid| t.participants.iter().find(|p| &p.id == cid))
            .cloned();
        let full_name = champ
            .as_ref()
            .map(|c| {
                if c.full_name.is_empty() {
                    c.name.clone()
                } else {
                    c.full_name.clone()
                }
            })
            .unwrap_or_else(|| "Juara".to_string());
        let dto = Self::serialize_tournament(t, true, None);
        let out = MarkPaidOutput {
            tournament: dto,
            email_to: champ.and_then(|c| if c.email.is_empty() { None } else { Some(c.email) }),
            full_name,
            tournament_title: t.title.clone(),
            tournament_code: t.code.clone(),
            prize: t.prize.clone(),
            account_masked: t
                .payout
                .account_masked
                .clone()
                .unwrap_or_else(|| "E-Wallet/Rekening".to_string()),
            proof_note: clean_proof,
        };
        self.persist_locked(&guard);
        Ok(out)
    }

    pub fn delete_tournament(
        &self,
        raw_code: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<(), TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !timing_safe_eq(&t.host_token, host_token.trim()) && !self.is_admin_match(admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia (Host) yang dapat menghapus turnamen.",
            ));
        }
        guard.remove(&code);
        self.persist_locked(&guard);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phase1_otp_bracket_and_encrypted_payout() {
        let tmp = std::env::temp_dir().join(format!("mm_trn_p1_{}.json", Uuid::new_v4().simple()));
        let store = TournamentStore::new(
            tmp.clone(),
            Some("kunci_admin_tes".to_string()),
            Some("kunci_enkripsi_tes".to_string()),
        );
        assert!(store.verify_admin_key("kunci_admin_tes").is_ok());

        let created = store
            .create_tournament(CreateTournamentInput {
                title: Some("Piala Catur 10K".to_string()),
                host_name: Some("Rifki".to_string()),
                game_id: Some("catur".to_string()),
                format: None,
                min_players: Some(2),
                max_players: Some(4),
                table_size: None,
                total_rounds: None,
                schedule_text: Some("Sabtu 19:00 WIB".to_string()),
                prize: Some("Rp 10.000".to_string()),
                prize_source: None,
                prize_ready: Some(true),
                dispute_window_hours: Some(24),
                rules: None,
                visibility: Some("public".to_string()),
            })
            .unwrap();

        let otp1 = store
            .request_registration_otp(
                &created.code,
                RequestOtpInput {
                    full_name: "Andi Pratama".to_string(),
                    display_name: None,
                    email: "a.n.d.i+1@gmail.com".to_string(),
                    whatsapp: None,
                    age_confirmed: true,
                    rules_accepted: true,
                },
                "127.0.0.1",
            )
            .unwrap();

        // Duplicate Gmail alias blocked while pending hold active? Check after verify
        let p1 = store
            .verify_registration_otp(
                &created.code,
                VerifyOtpInput {
                    pending_id: otp1.pending_id,
                    otp: otp1.otp_plain,
                },
            )
            .unwrap();

        let dup = store.request_registration_otp(
            &created.code,
            RequestOtpInput {
                full_name: "Andi Lagi".to_string(),
                display_name: Some("Andi2".to_string()),
                email: "andi@gmail.com".to_string(),
                whatsapp: None,
                age_confirmed: true,
                rules_accepted: true,
            },
            "127.0.0.1",
        );
        assert!(dup.is_err());

        let otp2 = store
            .request_registration_otp(
                &created.code,
                RequestOtpInput {
                    full_name: "Budi Santoso".to_string(),
                    display_name: Some("Budi S.".to_string()),
                    email: "budi@example.com".to_string(),
                    whatsapp: None,
                    age_confirmed: true,
                    rules_accepted: true,
                },
                "127.0.0.1",
            )
            .unwrap();
        let _p2 = store
            .verify_registration_otp(
                &created.code,
                VerifyOtpInput {
                    pending_id: otp2.pending_id,
                    otp: otp2.otp_plain,
                },
            )
            .unwrap();

        let started = store
            .start_tournament(&created.code, &created.host_token, "")
            .unwrap();
        let m_id = started.tournament.matches[0].id.clone();
        let w_id = p1.participant_id.clone();

        let after_final = store
            .set_match_result(
                &created.code,
                &m_id,
                MatchResultInput {
                    winner_id: Some(w_id),
                    placements: None,
                    reason_type: Some("normal".to_string()),
                    note: None,
                },
                &created.host_token,
                "",
            )
            .unwrap();
        assert_eq!(after_final.status, "dispute_window");

        let claim = store
            .send_winner_claim(&created.code, &created.host_token, "")
            .unwrap();
        let after_sub = store
            .submit_winner_payout(
                &created.code,
                SubmitPayoutInput {
                    claim_token: claim.claim_token,
                    method_type: "ewallet".to_string(),
                    provider_name: "DANA".to_string(),
                    account_number: "081234567890".to_string(),
                    account_name: "Andi Pratama".to_string(),
                },
            )
            .unwrap();
        assert_eq!(after_sub.payout.account_masked.as_deref(), Some("••••7890"));
        assert_eq!(after_sub.payout.name_matches, Some(true));

        let admin_detail = store
            .get_admin_payout(&created.code, &created.host_token, "")
            .unwrap();
        assert_eq!(admin_detail.account_number, "081234567890");

        let paid = store
            .mark_payout_paid(&created.code, Some("TRF-10K"), &created.host_token, "")
            .unwrap();
        assert_eq!(paid.tournament.status, "finished");

        let _ = fs::remove_file(tmp);
    }
}
