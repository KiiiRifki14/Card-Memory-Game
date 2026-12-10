use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use axum::http::StatusCode;
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use rand::seq::SliceRandom;
use rand::{Rng, RngCore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::chat::{contains_dangerous_code_pattern, now_ms, sanitize_chat_text};
use crate::feedback::{FeedbackStore, WINNER_FEEDBACK_REMINDER_HOURS};
use crate::room::registry::timing_safe_eq;

type HmacSha256 = Hmac<Sha256>;

// Unambiguous alphabet (no 0/O/1/I/L per Section 1)
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MAX_TOURNAMENTS: usize = 100;
const OTP_EXPIRY_MS: u64 = 10 * 60 * 1000;
const HOLD_EXPIRY_MS: u64 = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS: u64 = 60 * 1000;
const MAGIC_LINK_EXPIRY_MS: u64 = 7 * 24 * 60 * 60 * 1000;
const MATCH_TICKET_EXPIRY_MS: u64 = 90 * 1000;
const REPORT_WINDOW_MS: u64 = 5 * 60 * 1000;
const FINAL_NOSHOW_AUTO_CLOSE_MS: u64 = 24 * 60 * 60 * 1000;
const CLAIM_DEADLINE_MS: u64 = 7 * 24 * 60 * 60 * 1000;
const CLAIM_LINK_EXPIRY_MS: u64 = 72 * 60 * 60 * 1000;
const CORRECTION_DEADLINE_MS: u64 = 3 * 24 * 60 * 60 * 1000;
const ONE_HOUR_MS: u64 = 60 * 60 * 1000;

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
        "urut-kilat" => Some("Urut Kilat"),
        "uno-klasik" => Some("UNO Klasik"),
        "ludo-kayu" => Some("Ludo Kayu"),
        "ular-tangga" => Some("Ular Tangga Klasik"),
        "sambung-kata" => Some("Sambung Kata"),
        _ => None,
    }
}

pub fn normalize_reason_code(raw: Option<&str>) -> String {
    match raw.unwrap_or("MENANG_BIASA").trim() {
        "normal" | "MENANG_BIASA" => "MENANG_BIASA".to_string(),
        "LAWAN_MENYERAH" => "LAWAN_MENYERAH".to_string(),
        "timeout" | "LAWAN_WAKTU_HABIS" => "LAWAN_WAKTU_HABIS".to_string(),
        "LAWAN_TERPUTUS" => "LAWAN_TERPUTUS".to_string(),
        "wo" | "LAWAN_TIDAK_HADIR" => "LAWAN_TIDAK_HADIR".to_string(),
        "LAWAN_MUNDUR" => "LAWAN_MUNDUR".to_string(),
        "dq" | "LAWAN_DISKUALIFIKASI" => "LAWAN_DISKUALIFIKASI".to_string(),
        "dispute_decision" | "KEPUTUSAN_ADMIN" => "KEPUTUSAN_ADMIN".to_string(),
        "TANPA_PEMENANG" => "TANPA_PEMENANG".to_string(),
        _ => "MENANG_BIASA".to_string(),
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
pub struct MatchReportTicket {
    pub id: String,
    pub match_id: String,
    pub reported_by_id: String,
    pub reported_by_name: String,
    pub category: String,
    pub reason: String,
    pub status: String,
    pub held_match: bool,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaitlistRecord {
    pub id: String,
    pub full_name: String,
    pub display_name: String,
    pub email: String,
    pub normalized_email: String,
    #[serde(default)]
    pub whatsapp: String,
    #[serde(default)]
    pub ip_hash: String,
    pub verified_at: u64,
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
    #[serde(default)]
    pub is_waitlist: bool,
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
    pub extra_tokens: Vec<String>,
    #[serde(default)]
    pub participant_code: String,
    #[serde(default)]
    pub magic_token: String,
    #[serde(default)]
    pub magic_expires_at: Option<u64>,
    #[serde(default)]
    pub magic_used: bool,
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
    #[serde(default)]
    pub auto_advance_round: Option<u32>,
    #[serde(default)]
    pub eliminated_round_name: Option<String>,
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
    #[serde(default)]
    pub round_name: String,
    #[serde(default)]
    pub is_preliminary: bool,
    pub match_number: u32,
    pub player_ids: Vec<Option<String>>,
    #[serde(default)]
    pub source_match_ids: Vec<Option<String>>,
    #[serde(default)]
    pub slot_empty: Vec<bool>,
    #[serde(default)]
    pub next_match_id: Option<String>,
    #[serde(default)]
    pub next_slot: Option<usize>,
    #[serde(default = "default_match_format")]
    pub match_format: String,
    #[serde(default)]
    pub score: String,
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
    #[serde(default)]
    pub scheduled_start_at: Option<u64>,
    #[serde(default)]
    pub checkin_opens_at: Option<u64>,
    #[serde(default)]
    pub checkin_deadline_at: Option<u64>,
    #[serde(default)]
    pub report_window_ends_at: Option<u64>,
    #[serde(default)]
    pub held_by_dispute_match_id: Option<String>,
    #[serde(default)]
    pub reported_by_player_ids: Vec<String>,
    #[serde(default)]
    pub final_rescheduled_count: u32,
    #[serde(default)]
    pub dispute_opened_at: Option<u64>,
    #[serde(default)]
    pub is_sealed: bool,
    pub completed_at: Option<u64>,
}

fn default_match_format() -> String {
    "bo1".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PayoutRecord {
    #[serde(default = "default_payout_status")]
    pub status: String,
    #[serde(default = "default_feedback_status")]
    pub feedback_status: String,
    #[serde(default)]
    pub feedback_exempt_reason: String,
    #[serde(default)]
    pub feedback_exempted_at: Option<u64>,
    #[serde(default)]
    pub feedback_reminders_sent: Vec<u64>,
    pub method_type: Option<String>,
    pub provider_name: Option<String>,
    pub account_masked: Option<String>,
    pub account_encrypted: Option<String>,
    #[serde(default)]
    pub account_hash: Option<String>,
    pub account_name: Option<String>,
    pub name_matches: Option<bool>,
    pub claim_token_hash: Option<String>,
    pub claim_expires_at: Option<u64>,
    #[serde(default)]
    pub claim_deadline_at: Option<u64>,
    #[serde(default)]
    pub correction_deadline_at: Option<u64>,
    #[serde(default)]
    pub correction_reason: String,
    #[serde(default)]
    pub transferred_to_runner_up: bool,
    #[serde(default)]
    pub active_claimant_id: Option<String>,
    #[serde(default)]
    pub is_guardian_account: bool,
    #[serde(default)]
    pub guardian_name: Option<String>,
    #[serde(default)]
    pub guardian_relation: Option<String>,
    #[serde(default)]
    pub guardian_consent: bool,
    #[serde(default)]
    pub proof_note: String,
    pub submitted_at: Option<u64>,
    pub paid_at: Option<u64>,
}

fn default_payout_status() -> String {
    "unpaid".to_string()
}

fn default_feedback_status() -> String {
    "pending".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParticipantFeedbackLogEntry {
    pub feedback_id: String,
    pub participant_id: String,
    pub source_type: String,
    #[serde(default)]
    pub claim_kind: Option<String>,
    #[serde(default)]
    pub match_id: Option<String>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurveyTokenRecord {
    pub token_hash: String,
    pub participant_id: String,
    pub display_name: String,
    #[serde(default)]
    pub used_at: Option<u64>,
    pub created_at: u64,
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
    #[serde(default = "default_version")]
    pub version: u64,
    #[serde(default = "default_min_players")]
    pub min_players: usize,
    pub max_players: usize,
    pub table_size: usize,
    pub total_rounds: u32,
    #[serde(default)]
    pub schedule_text: String,
    #[serde(default = "default_schedule_mode")]
    pub schedule_mode: String,
    #[serde(default)]
    pub checkin_delay_secs: u64,
    #[serde(default = "default_checkin_tolerance_secs")]
    pub checkin_tolerance_secs: u64,
    #[serde(default)]
    pub round_schedules: HashMap<u32, u64>,
    #[serde(default = "default_chess_format")]
    pub chess_format: String,
    #[serde(default = "default_chess_time_control")]
    pub chess_time_control: String,
    #[serde(default)]
    pub paused_at: Option<u64>,
    #[serde(default)]
    pub pause_reason: String,
    #[serde(default)]
    pub status_before_pause: Option<String>,
    #[serde(default)]
    pub no_champion: bool,
    #[serde(default)]
    pub cancel_reason: String,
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
    #[serde(default)]
    pub feedback_required: bool,
    pub rules: String,
    pub draw_commit_hash: Option<String>,
    pub draw_seed_reveal: Option<String>,
    #[serde(default)]
    pub pending_registrations: Vec<PendingRegistrationRecord>,
    #[serde(default)]
    pub waitlist: Vec<WaitlistRecord>,
    #[serde(default)]
    pub participants: Vec<TournamentParticipantRecord>,
    #[serde(default)]
    pub matches: Vec<TournamentMatchRecord>,
    #[serde(default)]
    pub reports: Vec<MatchReportTicket>,
    #[serde(default)]
    pub participant_feedback_log: Vec<ParticipantFeedbackLogEntry>,
    #[serde(default)]
    pub survey_tokens: Vec<SurveyTokenRecord>,
    #[serde(default)]
    pub surveys_dispatched_at: Option<u64>,
    #[serde(skip)]
    pub pending_survey_emails: Vec<SurveyEmailTarget>,
    #[serde(default)]
    pub payout: PayoutRecord,
    #[serde(default)]
    pub payout_account_hashes: Vec<String>,
    #[serde(default)]
    pub access_resend_log: HashMap<String, Vec<u64>>,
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

fn default_version() -> u64 {
    1
}
fn default_min_players() -> usize {
    4
}
fn default_schedule_mode() -> String {
    "auto_advance".to_string()
}
fn default_checkin_tolerance_secs() -> u64 {
    600
}
fn default_chess_format() -> String {
    "bo3_semi_final".to_string()
}
fn default_chess_time_control() -> String {
    "10+5".to_string()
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
pub struct BracketRoundSummaryDto {
    pub round: u32,
    pub name: String,
    pub match_count: usize,
    pub is_preliminary: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoAdvanceSummaryDto {
    pub participant_id: String,
    pub display_name: String,
    pub seed: u32,
    pub target_round: u32,
    pub target_round_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BracketSummaryDto {
    pub participant_count: usize,
    pub total_matches: usize,
    pub rounds: Vec<BracketRoundSummaryDto>,
    pub auto_advance: Vec<AutoAdvanceSummaryDto>,
    pub summary_text: String,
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
    pub auto_advance_round: Option<u32>,
    pub eliminated_round_name: Option<String>,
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
    pub feedback_status: String,
    pub feedback_exempt_reason: String,
    pub feedback_exempted_at: Option<u64>,
    pub feedback_reminders_sent: Vec<u64>,
    pub ready_to_pay: bool,
    pub method_type: Option<String>,
    pub provider_name: Option<String>,
    pub account_masked: Option<String>,
    pub name_matches: Option<bool>,
    pub claim_deadline_at: Option<u64>,
    pub claim_expires_at: Option<u64>,
    pub correction_deadline_at: Option<u64>,
    pub correction_reason: String,
    pub transferred_to_runner_up: bool,
    pub active_claimant_id: Option<String>,
    pub is_guardian_account: bool,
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
    pub version: u64,
    pub min_players: usize,
    pub max_players: usize,
    pub is_full: bool,
    pub waitlist_count: usize,
    pub table_size: usize,
    pub total_rounds: u32,
    pub schedule_text: String,
    pub schedule_mode: String,
    pub checkin_delay_secs: u64,
    pub checkin_tolerance_secs: u64,
    pub chess_format: String,
    pub chess_time_control: String,
    pub paused_at: Option<u64>,
    pub pause_reason: String,
    pub no_champion: bool,
    pub cancel_reason: String,
    pub prize: String,
    pub prize_source: String,
    pub prize_ready: bool,
    pub dispute_window_hours: u32,
    pub dispute_window_ends_at: Option<u64>,
    pub tier: u32,
    pub next_tournament_code: Option<String>,
    pub feedback_required: bool,
    pub rules: String,
    pub draw_commit_hash: Option<String>,
    pub draw_seed_reveal: Option<String>,
    pub participant_count: usize,
    pub pending_hold_count: usize,
    pub participants: Vec<PublicParticipantDto>,
    pub standings: Vec<StandingEntryDto>,
    pub matches: Vec<TournamentMatchRecord>,
    pub bracket_summary: Option<BracketSummaryDto>,
    pub reports: Vec<MatchReportTicket>,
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
    pub is_full: bool,
    pub waitlist_count: usize,
    pub table_size: usize,
    pub total_rounds: u32,
    pub schedule_text: String,
    pub schedule_mode: String,
    pub prize: String,
    pub prize_ready: bool,
    pub participant_count: usize,
    pub pending_hold_count: usize,
    pub no_champion: bool,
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

#[derive(Debug, Clone)]
pub struct TournamentRoomSpec {
    pub tournament_code: String,
    pub match_id: String,
    pub game_id: String,
    pub match_format: String,
    pub seats: Vec<(String, String)>,
    pub locked_rules: Value,
}

#[derive(Debug, Clone)]
pub struct MatchTicketRecord {
    pub ticket: String,
    pub tournament_code: String,
    pub match_id: String,
    pub room_code: String,
    pub participant_id: String,
    pub display_name: String,
    pub expires_at: u64,
    pub used: bool,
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
    pub schedule_mode: Option<String>,
    pub checkin_delay_secs: Option<u64>,
    pub checkin_tolerance_secs: Option<u64>,
    pub chess_format: Option<String>,
    pub chess_time_control: Option<String>,
    pub prize: Option<String>,
    pub prize_source: Option<String>,
    pub prize_ready: Option<bool>,
    pub dispute_window_hours: Option<u32>,
    pub feedback_required: Option<bool>,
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
    #[serde(default)]
    pub feedback_accepted: bool,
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
    pub email: Option<String>,
    pub magic_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResendAccessInput {
    pub email: String,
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
pub struct DrawBracketInput {
    pub swap_a: Option<String>,
    pub swap_b: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartTournamentInput {
    pub round_schedules: Option<HashMap<u32, u64>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PauseTournamentInput {
    pub reason: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelTournamentInput {
    pub reason: Option<String>,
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
    pub category: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminResolveDisputeInput {
    pub action: String, // "reject_report" | "resume_match" | "rematch" | "set_result" | "reschedule_final" | "close_no_champion"
    pub winner_id: Option<String>,
    pub placements: Option<Vec<String>>,
    pub reason_type: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisqualifyParticipantInput {
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchResultInput {
    pub winner_id: Option<String>,
    pub placements: Option<Vec<String>>,
    pub reason_type: Option<String>,
    pub note: Option<String>,
    #[serde(default)]
    pub confirm_cascade: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitPayoutInput {
    pub claim_token: String,
    pub method_type: String,
    pub provider_name: String,
    pub account_number: String,
    pub account_name: String,
    #[serde(default)]
    pub is_guardian_account: bool,
    pub guardian_name: Option<String>,
    pub guardian_relation: Option<String>,
    #[serde(default)]
    pub guardian_consent: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestCorrectionInput {
    pub reason: String,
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerFeedbackDto {
    pub post_match_submitted: bool,
    pub winner_claim_submitted: bool,
    pub winner_claim_exempted: bool,
    pub survey_submitted: bool,
    pub eligible_for_post_match: bool,
    pub last_completed_match_id: Option<String>,
}

pub struct GetTournamentOutput {
    pub is_host: bool,
    pub viewer_participant_id: Option<String>,
    pub claim_token_valid: bool,
    pub viewer_feedback: Option<ViewerFeedbackDto>,
    pub tournament: PublicTournamentDto,
}

pub struct SubmitPayoutOutput {
    pub next_step: String,
    pub viewer_feedback: Option<ViewerFeedbackDto>,
    pub tournament: PublicTournamentDto,
}

pub struct ClaimAuthContext {
    pub tournament_code: String,
    pub game_name: String,
    pub participant_id: String,
    pub display_name: String,
    pub claim_kind: String,
}

pub struct ParticipantAuthContext {
    pub tournament_code: String,
    pub game_name: String,
    pub participant_id: String,
    pub display_name: String,
}

pub struct SurveyTokenInfo {
    pub tournament_code: String,
    pub tournament_title: String,
    pub game_name: String,
    pub participant_id: String,
    pub display_name: String,
}

#[derive(Debug, Clone)]
pub struct FeedbackReminderTarget {
    pub email_to: String,
    pub full_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub hours_elapsed: u64,
}

#[derive(Debug, Clone)]
pub struct SurveyEmailTarget {
    pub email_to: String,
    pub display_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub survey_token: String,
}

pub struct RequestOtpOutput {
    pub pending_id: String,
    pub masked_email: String,
    pub is_waitlist: bool,
    pub email_to: String,
    pub full_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub otp_plain: String,
}

pub struct VerifyOtpOutput {
    pub waitlisted: bool,
    pub waitlist_position: Option<usize>,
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

pub struct ResendAccessEmailTarget {
    pub email_to: String,
    pub display_name: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub participant_code: String,
    pub magic_token: String,
}

pub struct JoinTournamentOutput {
    pub participant_id: String,
    pub participant_code: String,
    pub player_token: String,
    pub tournament: PublicTournamentDto,
}

pub struct WaitlistPromotedEmail {
    pub email_to: String,
    pub full_name: String,
    pub display_name: String,
    pub participant_code: String,
    pub magic_token: String,
    pub tournament_title: String,
    pub tournament_code: String,
    pub schedule_text: String,
    pub prize: String,
}

pub struct LeaveTournamentOutput {
    pub tournament: PublicTournamentDto,
    pub promoted_email: Option<WaitlistPromotedEmail>,
    pub withdraw_email: Option<(String, String, String, String)>,
    pub forfeit_room: Option<(String, String)>, // (room_code, participant_id)
}

pub struct CloseRegistrationOutput {
    pub tournament: PublicTournamentDto,
    pub closed_waitlist_emails: Vec<(String, String, String, String)>,
}

pub struct BracketEmailTarget {
    pub email_to: String,
    pub display_name: String,
    pub opponent_text: String,
}

pub struct PublishBracketOutput {
    pub tournament: PublicTournamentDto,
    pub schedule_text: String,
    pub email_targets: Vec<BracketEmailTarget>,
}

pub struct StartTournamentOutput {
    pub tournament: PublicTournamentDto,
}

pub struct CheckinMatchOutput {
    pub tournament: PublicTournamentDto,
    pub spawn_room: Option<TournamentRoomSpec>,
}

pub struct PauseResumeOutput {
    pub tournament: PublicTournamentDto,
    pub room_codes: Vec<String>,
}

pub struct DisqualifyOutput {
    pub tournament: PublicTournamentDto,
    pub forfeit_room: Option<(String, String)>,
}

pub struct AdminResolveOutput {
    pub tournament: PublicTournamentDto,
    pub pause_room: Option<(String, bool)>,
    pub seal_room: Option<String>,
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
    pub feedback_required: bool,
    pub feedback_status: String,
    pub feedback_exempt_reason: String,
    pub ready_to_pay: bool,
    pub method_type: Option<String>,
    pub provider_name: Option<String>,
    pub account_number: String,
    pub account_masked: Option<String>,
    pub account_name: Option<String>,
    pub registered_full_name: Option<String>,
    pub name_matches: Option<bool>,
    pub duplicate_account_flag: bool,
    pub is_guardian_account: bool,
    pub guardian_name: Option<String>,
    pub guardian_relation: Option<String>,
    pub guardian_consent: bool,
    pub proof_note: String,
    pub submitted_at: Option<u64>,
    pub paid_at: Option<u64>,
}

pub struct TickActions {
    pub rooms_to_spawn: Vec<TournamentRoomSpec>,
    pub feedback_reminders_to_send: Vec<FeedbackReminderTarget>,
    pub surveys_to_send: Vec<SurveyEmailTarget>,
}

pub struct TournamentStore {
    tournaments: Mutex<HashMap<String, TournamentRecord>>,
    match_tickets: Mutex<HashMap<String, MatchTicketRecord>>,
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

fn make_unique_default_display_name(full_name: &str, existing_names: &[String]) -> String {
    let is_taken = |cand: &str| existing_names.iter().any(|n| n.eq_ignore_ascii_case(cand));
    let parts: Vec<&str> = full_name.split_whitespace().collect();
    if parts.is_empty() {
        let base = "Peserta";
        if !is_taken(base) {
            return base.to_string();
        }
        for i in 2..=999 {
            let cand = format!("{base} {i}");
            if !is_taken(&cand) {
                return cand;
            }
        }
        return format!("{base} {}", now_ms() % 1000);
    }

    if parts.len() >= 2 {
        let first: String = parts[0].chars().take(16).collect();
        let last_chars: Vec<char> = parts[parts.len() - 1].chars().collect();
        for take_len in 1..=last_chars.len().min(6) {
            let mut prefix = String::new();
            for (i, ch) in last_chars.iter().take(take_len).enumerate() {
                if i == 0 {
                    prefix.push(ch.to_ascii_uppercase());
                } else {
                    prefix.push(ch.to_ascii_lowercase());
                }
            }
            let cand = format!("{first} {prefix}.").chars().take(24).collect::<String>();
            if !is_taken(&cand) {
                return cand;
            }
        }
    }

    let base = default_display_name(full_name);
    if !is_taken(&base) {
        return base;
    }
    for i in 2..=999 {
        let suffix = format!(" {i}");
        let max_head = 24usize.saturating_sub(suffix.len());
        let head: String = base.chars().take(max_head).collect();
        let cand = format!("{head}{suffix}");
        if !is_taken(&cand) {
            return cand;
        }
    }
    format!("Peserta {}", now_ms() % 1000)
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

fn bank_digit_bounds(provider: &str) -> (usize, usize) {
    match provider.trim().to_ascii_lowercase().as_str() {
        "bca" | "bni" | "bsi" | "permata" | "maybank" => (10, 10),
        "jenius" => (11, 11),
        "ocbc" | "seabank" | "bank jago" | "blu by bca digital" | "superbank" | "krom bank" => {
            (12, 12)
        }
        "mandiri" => (13, 13),
        "bri" => (15, 15),
        "btn" => (16, 16),
        "danamon" | "bank saqu" => (10, 12),
        "line bank" => (11, 12),
        "cimb niaga" => (10, 13),
        "allo bank" => (10, 14),
        "bank neo commerce" => (11, 16),
        _ => (10, 16),
    }
}

fn has_spam_digit_pattern(digits: &str, check_sequential: bool) -> bool {
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return true;
    }
    let bytes = digits.as_bytes();
    if bytes.iter().all(|&b| b == bytes[0]) {
        return true;
    }
    let mut run = 1usize;
    let mut seen = [false; 10];
    for i in 0..bytes.len() {
        seen[(bytes[i] - b'0') as usize] = true;
        if i > 0 {
            if bytes[i] == bytes[i - 1] {
                run += 1;
                if run >= 7 {
                    return true;
                }
            } else {
                run = 1;
            }
        }
    }
    let unique_count = seen.iter().filter(|&&v| v).count();
    if unique_count <= 2 {
        return true;
    }
    if check_sequential {
        const ASC: &str = "01234567890123456789";
        const DESC: &str = "98765432109876543210";
        if ASC.contains(digits) || DESC.contains(digits) {
            return true;
        }
    }
    false
}

fn is_valid_indonesian_phone_digits(digits: &str) -> bool {
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let (prefix_len, valid_len) = if digits.starts_with("08") {
        (2usize, (10..=14).contains(&digits.len()))
    } else if digits.starts_with("628") {
        (3usize, (11..=15).contains(&digits.len()))
    } else {
        return false;
    };
    if !valid_len {
        return false;
    }
    let bytes = digits.as_bytes();
    if bytes.get(prefix_len).copied().is_none_or(|b| b == b'0') {
        return false;
    }
    let suffix = &bytes[prefix_len..];
    if suffix.iter().all(|&b| b == suffix[0]) {
        return false;
    }
    !has_spam_digit_pattern(digits, false)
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

fn round_name_for_match_count(match_count: usize, is_preliminary: bool, round_idx: u32) -> String {
    if is_preliminary {
        return "Babak Pendahuluan".to_string();
    }
    match match_count {
        1 => "Final".to_string(),
        2 => "Semifinal".to_string(),
        4 => "Perempat Final".to_string(),
        8 => "Babak 16 Besar".to_string(),
        16 => "Babak 32 Besar".to_string(),
        _ => format!("Babak {round_idx}"),
    }
}

fn participant_display(p: &TournamentParticipantRecord) -> String {
    if p.display_name.is_empty() {
        p.name.clone()
    } else {
        p.display_name.clone()
    }
}

fn build_sorted_standings(t: &TournamentRecord) -> Vec<StandingEntryDto> {
    let mut sorted: Vec<&TournamentParticipantRecord> = t
        .participants
        .iter()
        .filter(|p| p.status != "withdrawn")
        .collect();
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
            id: p.id.clone(),
            name: participant_display(p),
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
                if rank_idx == 0 { 3 } else { 1 }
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

/// Section 6.1: Real-match-only elimination bracket builder.
/// Always generates exactly N - 1 real matches, zero BYE match cards.
fn build_bracket_from_seeded_ids(
    seeded_ids: &[String],
    game_id: &str,
    chess_format: &str,
) -> (Vec<TournamentMatchRecord>, u32, HashMap<String, u32>) {
    let n = seeded_ids.len();
    if n < 2 {
        return (Vec::new(), 0, HashMap::new());
    }

    let floor_log2 = usize::BITS - 1 - n.leading_zeros();
    let p_size = 1usize << floor_log2; // largest power of 2 <= n
    let e_count = n - p_size; // number of preliminary matches
    let main_rounds = floor_log2;
    let total_rounds = if e_count > 0 { main_rounds + 1 } else { main_rounds };
    let main_round_start = if e_count > 0 { 2u32 } else { 1u32 };

    let mut auto_advance_map: HashMap<String, u32> = HashMap::new();
    let mut matches: Vec<TournamentMatchRecord> = Vec::with_capacity(n - 1);
    let mut global_match_no: u32 = 1;

    // Virtual seed (1..=p_size) -> either direct participant ID or prelim match ID
    let mut prelim_for_virtual_seed: HashMap<usize, String> = HashMap::new();

    if e_count > 0 {
        // Top (p_size - e_count) seeds auto-advance to Round 2
        let auto_count = p_size - e_count;
        for pid in seeded_ids.iter().take(auto_count) {
            auto_advance_map.insert(pid.clone(), main_round_start);
        }

        // Bottom 2 * e_count seeds play E preliminary matches: strongest vs weakest
        let prelim_start_idx = auto_count; // 0-based index for seed (p_size - e_count + 1)
        for k in 0..e_count {
            let strong_idx = prelim_start_idx + k;
            let weak_idx = n - 1 - k;
            let virtual_seed = prelim_start_idx + k + 1; // 1-based seed in [auto_count+1 ..= p_size]
            let match_num = global_match_no;
            global_match_no += 1;
            let mid = format!("m_r1_{match_num}");
            prelim_for_virtual_seed.insert(virtual_seed, mid.clone());

            matches.push(TournamentMatchRecord {
                id: mid,
                round: 1,
                round_name: "Babak Pendahuluan".to_string(),
                is_preliminary: true,
                match_number: match_num,
                player_ids: vec![
                    Some(seeded_ids[strong_idx].clone()),
                    Some(seeded_ids[weak_idx].clone()),
                ],
                source_match_ids: vec![None, None],
                slot_empty: vec![false, false],
                next_match_id: None,
                next_slot: None,
                match_format: "bo1".to_string(),
                score: String::new(),
                checked_in_player_ids: Vec::new(),
                room_code: None,
                status: "ready".to_string(),
                winner_id: None,
                reason_type: None,
                note: String::new(),
                placements: Vec::new(),
                pending_report: None,
                dispute: None,
                scheduled_start_at: None,
                checkin_opens_at: None,
                checkin_deadline_at: None,
                report_window_ends_at: None,
                held_by_dispute_match_id: None,
                reported_by_player_ids: Vec::new(),
                final_rescheduled_count: 0,
                dispute_opened_at: None,
                is_sealed: false,
                completed_at: None,
            });
        }
    }

    // Build main rounds (size p_size -> p_size/2 matches in first main round, ..., 1 in Final)
    let seed_order = build_standard_seed_order(p_size);
    let mut prev_round_ids: Vec<String> = Vec::new();

    for r_offset in 0..main_rounds {
        let round_num = main_round_start + r_offset;
        let match_count = p_size >> (r_offset + 1);
        let r_name = round_name_for_match_count(match_count, false, round_num);
        let match_format = if game_id == "catur" {
            match chess_format {
                "bo3" => "bo3",
                "bo1" => "bo1",
                _ => {
                    if match_count <= 2 {
                        "bo3"
                    } else {
                        "bo1"
                    }
                }
            }
        } else if game_id == "meja-memori" {
            "bo3"
        } else {
            "bo1"
        }
        .to_string();

        let mut cur_round_ids: Vec<String> = Vec::with_capacity(match_count);
        for idx in 0..match_count {
            let match_num = global_match_no;
            global_match_no += 1;
            let mid = format!("m_r{round_num}_{match_num}");
            cur_round_ids.push(mid.clone());

            let (player_ids, source_match_ids, status) = if r_offset == 0 {
                let s_a = seed_order[2 * idx];
                let s_b = seed_order[2 * idx + 1];
                let (p_a, src_a) = if let Some(prelim_id) = prelim_for_virtual_seed.get(&s_a) {
                    (None, Some(prelim_id.clone()))
                } else {
                    (Some(seeded_ids[s_a - 1].clone()), None)
                };
                let (p_b, src_b) = if let Some(prelim_id) = prelim_for_virtual_seed.get(&s_b) {
                    (None, Some(prelim_id.clone()))
                } else {
                    (Some(seeded_ids[s_b - 1].clone()), None)
                };
                let st = if p_a.is_some() && p_b.is_some() {
                    "ready".to_string()
                } else {
                    "waiting".to_string()
                };
                (vec![p_a, p_b], vec![src_a, src_b], st)
            } else {
                let src_a = prev_round_ids[2 * idx].clone();
                let src_b = prev_round_ids[2 * idx + 1].clone();
                (vec![None, None], vec![Some(src_a), Some(src_b)], "waiting".to_string())
            };

            // Link upstream source matches to this match
            for (slot_idx, src_opt) in source_match_ids.iter().enumerate() {
                if let Some(src_id) = src_opt {
                    if let Some(src_m) = matches.iter_mut().find(|m| &m.id == src_id) {
                        src_m.next_match_id = Some(mid.clone());
                        src_m.next_slot = Some(slot_idx);
                    }
                }
            }

            matches.push(TournamentMatchRecord {
                id: mid,
                round: round_num,
                round_name: r_name.clone(),
                is_preliminary: false,
                match_number: match_num,
                player_ids,
                source_match_ids,
                slot_empty: vec![false, false],
                next_match_id: None,
                next_slot: None,
                match_format: match_format.clone(),
                score: String::new(),
                checked_in_player_ids: Vec::new(),
                room_code: None,
                status,
                winner_id: None,
                reason_type: None,
                note: String::new(),
                placements: Vec::new(),
                pending_report: None,
                dispute: None,
                scheduled_start_at: None,
                checkin_opens_at: None,
                checkin_deadline_at: None,
                report_window_ends_at: None,
                held_by_dispute_match_id: None,
                reported_by_player_ids: Vec::new(),
                final_rescheduled_count: 0,
                dispute_opened_at: None,
                is_sealed: false,
                completed_at: None,
            });
        }
        prev_round_ids = cur_round_ids;
    }

    (matches, total_rounds, auto_advance_map)
}

fn build_bracket_summary(t: &TournamentRecord) -> Option<BracketSummaryDto> {
    if t.format != "bracket" || t.matches.is_empty() {
        return None;
    }
    let mut round_counts: Vec<(u32, String, usize, bool)> = Vec::new();
    for m in &t.matches {
        if let Some(existing) = round_counts.iter_mut().find(|r| r.0 == m.round) {
            existing.2 += 1;
        } else {
            round_counts.push((m.round, m.round_name.clone(), 1, m.is_preliminary));
        }
    }
    round_counts.sort_by_key(|r| r.0);

    let rounds: Vec<BracketRoundSummaryDto> = round_counts
        .iter()
        .map(|(round, name, count, is_prelim)| BracketRoundSummaryDto {
            round: *round,
            name: name.clone(),
            match_count: *count,
            is_preliminary: *is_prelim,
        })
        .collect();

    let mut auto_advance: Vec<AutoAdvanceSummaryDto> = t
        .participants
        .iter()
        .filter(|p| p.status != "withdrawn")
        .filter_map(|p| {
            let target_r = p.auto_advance_round?;
            let target_name = rounds
                .iter()
                .find(|r| r.round == target_r)
                .map(|r| r.name.clone())
                .unwrap_or_else(|| format!("Babak {target_r}"));
            Some(AutoAdvanceSummaryDto {
                participant_id: p.id.clone(),
                display_name: participant_display(p),
                seed: p.seed.unwrap_or(0),
                target_round: target_r,
                target_round_name: target_name,
            })
        })
        .collect();
    auto_advance.sort_by_key(|a| a.seed);

    let active_count = t
        .participants
        .iter()
        .filter(|p| p.status != "withdrawn")
        .count();
    let round_parts: Vec<String> = rounds
        .iter()
        .map(|r| format!("{} {} ({})", r.match_count, r.name, if r.match_count == 1 { "1 match" } else { "match" }))
        .collect();
    let auto_str = if auto_advance.is_empty() {
        String::new()
    } else {
        let seeds: Vec<String> = auto_advance.iter().map(|a| format!("#{}", a.seed)).collect();
        let target_name = &auto_advance[0].target_round_name;
        format!(" Lolos otomatis ke {target_name}: Unggulan {}.", seeds.join(", "))
    };
    let summary_text = format!(
        "{active_count} peserta: {}. Total {} pertandingan.{auto_str}",
        round_parts.join(", "),
        t.matches.len()
    );

    Some(BracketSummaryDto {
        participant_count: active_count,
        total_matches: t.matches.len(),
        rounds,
        auto_advance,
        summary_text,
    })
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
    let mut global_no = 1u32;
    for round in 1..=total_rounds {
        let mut shuffled = participant_ids.to_vec();
        shuffled.shuffle(&mut rng);
        let mut tables: Vec<Vec<Option<String>>> = vec![Vec::new(); num_tables];
        for (idx, pid) in shuffled.into_iter().enumerate() {
            tables[idx % num_tables].push(Some(pid));
        }
        for player_ids in tables {
            let match_number = global_no;
            global_no += 1;
            matches.push(TournamentMatchRecord {
                id: format!("m_r{round}_{match_number}"),
                round,
                round_name: format!("Ronde {round}"),
                is_preliminary: false,
                match_number,
                player_ids,
                source_match_ids: Vec::new(),
                slot_empty: Vec::new(),
                next_match_id: None,
                next_slot: None,
                match_format: "bo1".to_string(),
                score: String::new(),
                checked_in_player_ids: Vec::new(),
                room_code: None,
                status: "ready".to_string(),
                winner_id: None,
                reason_type: None,
                note: String::new(),
                placements: Vec::new(),
                pending_report: None,
                dispute: None,
                scheduled_start_at: None,
                checkin_opens_at: None,
                checkin_deadline_at: None,
                report_window_ends_at: None,
                held_by_dispute_match_id: None,
                reported_by_player_ids: Vec::new(),
                final_rescheduled_count: 0,
                dispute_opened_at: None,
                is_sealed: false,
                completed_at: None,
            });
        }
    }

    (matches, total_rounds)
}

#[derive(Clone)]
enum FinalizeSource {
    Room,
    Timer,
    Admin { confirm_cascade: bool, note: String },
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
            match_tickets: Mutex::new(HashMap::new()),
            store_path,
            admin_key: clean_admin,
            crypto_key,
        }
    }

    fn encrypt_secret(&self, plain: &str) -> String {
        let mut nonce = [0u8; 12];
        rand::rng().fill_bytes(&mut nonce);
        let encryption = Aes256Gcm::new((&self.crypto_key).into());
        let sealed = encryption.encrypt(Nonce::from_slice(&nonce), plain.as_bytes())
            .expect("payout data is smaller than the AES-GCM limit");
        let (cipher, tag) = sealed.split_at(sealed.len() - 16);

        format!(
            "{}:{}:{}",
            STANDARD.encode(nonce),
            STANDARD.encode(tag),
            STANDARD.encode(cipher)
        )
    }

    fn decrypt_secret(&self, encoded: &str) -> String {
        let parts: Vec<&str> = encoded.split(':').collect();
        if parts.len() != 3 {
            return String::new();
        }
        if let (Ok(nonce), Ok(tag), Ok(mut cipher)) = (
            STANDARD.decode(parts[0]), STANDARD.decode(parts[1]), STANDARD.decode(parts[2]),
        ) && nonce.len() == 12 && tag.len() == 16
        {
            cipher.extend_from_slice(&tag);
            return Aes256Gcm::new((&self.crypto_key).into())
                .decrypt(Nonce::from_slice(&nonce), cipher.as_slice())
                .ok()
                .and_then(|value| String::from_utf8(value).ok())
                .unwrap_or_default();
        }

        // Preserve payouts saved by Rust before both backends adopted AES-GCM.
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

    fn is_authorized_host(&self, t: &TournamentRecord, host_token: &str, admin_key: &str) -> bool {
        timing_safe_eq(&t.host_token, host_token.trim()) || self.is_admin_match(admin_key)
    }

    fn append_audit(t: &mut TournamentRecord, action: &str, detail: &str) {
        t.audit_log.push(AuditLogEntry {
            id: format!("aud_{}", &Uuid::new_v4().simple().to_string()[..8]),
            action: action.to_string(),
            detail: detail.chars().take(200).collect(),
            at: now_ms(),
        });
        if t.audit_log.len() > 200 {
            let excess = t.audit_log.len() - 200;
            t.audit_log.drain(0..excess);
        }
    }

    fn bump_version(t: &mut TournamentRecord) {
        t.version = t.version.saturating_add(1);
        t.updated_at = now_ms();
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

    /// Section 2.3: Admin session NEVER carries a participantId.
    fn resolve_viewer(
        &self,
        t: &TournamentRecord,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
    ) -> (bool, Option<String>) {
        let is_host = self.is_authorized_host(t, host_token, admin_key);
        if is_host {
            return (true, None);
        }
        let tok = player_token.trim();
        let viewer_pid = if !tok.is_empty() {
            t.participants
                .iter()
                .find(|p| {
                    timing_safe_eq(&p.token, tok)
                        || p.extra_tokens.iter().any(|et| timing_safe_eq(et, tok))
                })
                .map(|p| p.id.clone())
        } else {
            None
        };
        (false, viewer_pid)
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
                let display_name = participant_display(p);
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
                    full_name: if can_see_private { Some(full_name_val) } else { None },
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
                    seed: if t.status == "bracket_draft" && !is_host {
                        None
                    } else {
                        p.seed
                    },
                    auto_advance_round: if t.status == "bracket_draft" && !is_host {
                        None
                    } else {
                        p.auto_advance_round
                    },
                    eliminated_round_name: p.eliminated_round_name.clone(),
                    status: p.status.clone(),
                    points: p.points,
                    wins: p.wins,
                    losses: p.losses,
                    matches_played: p.matches_played,
                    joined_at: p.joined_at,
                }
            })
            .collect();

        let hide_draft = t.status == "bracket_draft" && !is_host;
        let visible_status = if hide_draft {
            "registration_closed".to_string()
        } else {
            t.status.clone()
        };

        let reveal_seed = if matches!(
            t.status.as_str(),
            "dispute_window" | "payout_pending" | "finished"
        ) {
            t.draw_seed_reveal.clone()
        } else {
            None
        };

        let active_count = t
            .participants
            .iter()
            .filter(|p| p.status != "withdrawn")
            .count();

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
            status: visible_status,
            version: t.version,
            min_players: t.min_players,
            max_players: t.max_players,
            is_full: active_count >= t.max_players,
            waitlist_count: t.waitlist.len(),
            table_size: t.table_size,
            total_rounds: t.total_rounds,
            schedule_text: t.schedule_text.clone(),
            schedule_mode: t.schedule_mode.clone(),
            checkin_delay_secs: t.checkin_delay_secs,
            checkin_tolerance_secs: t.checkin_tolerance_secs,
            chess_format: t.chess_format.clone(),
            chess_time_control: t.chess_time_control.clone(),
            paused_at: t.paused_at,
            pause_reason: t.pause_reason.clone(),
            no_champion: t.no_champion,
            cancel_reason: t.cancel_reason.clone(),
            prize: t.prize.clone(),
            prize_source: t.prize_source.clone(),
            prize_ready: t.prize_ready,
            dispute_window_hours: t.dispute_window_hours,
            dispute_window_ends_at: t.dispute_window_ends_at,
            tier: t.tier,
            next_tournament_code: t.next_tournament_code.clone(),
            feedback_required: t.feedback_required,
            rules: t.rules.clone(),
            draw_commit_hash: if hide_draft { None } else { t.draw_commit_hash.clone() },
            draw_seed_reveal: reveal_seed,
            participant_count: active_count,
            pending_hold_count: t.pending_registrations.len(),
            participants,
            standings: build_sorted_standings(t),
            matches: if hide_draft { Vec::new() } else { t.matches.clone() },
            bracket_summary: if hide_draft { None } else { build_bracket_summary(t) },
            reports: if is_host { t.reports.clone() } else { Vec::new() },
            payout: PublicPayoutDto {
                status: t.payout.status.clone(),
                feedback_status: if t.payout.feedback_status.is_empty() {
                    "pending".to_string()
                } else {
                    t.payout.feedback_status.clone()
                },
                feedback_exempt_reason: t.payout.feedback_exempt_reason.clone(),
                feedback_exempted_at: t.payout.feedback_exempted_at,
                feedback_reminders_sent: t.payout.feedback_reminders_sent.clone(),
                ready_to_pay: Self::compute_payout_ready_to_pay(t),
                method_type: t.payout.method_type.clone(),
                provider_name: t.payout.provider_name.clone(),
                account_masked: t.payout.account_masked.clone(),
                name_matches: t.payout.name_matches,
                claim_deadline_at: t.payout.claim_deadline_at,
                claim_expires_at: t.payout.claim_expires_at,
                correction_deadline_at: t.payout.correction_deadline_at,
                correction_reason: t.payout.correction_reason.clone(),
                transferred_to_runner_up: t.payout.transferred_to_runner_up,
                active_claimant_id: t.payout.active_claimant_id.clone(),
                is_guardian_account: t.payout.is_guardian_account,
                proof_note: t.payout.proof_note.clone(),
                submitted_at: t.payout.submitted_at,
                paid_at: t.payout.paid_at,
            },
            audit_log: if is_host {
                t.audit_log.iter().rev().take(60).rev().cloned().collect()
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

    fn build_room_spec_for_match(t: &TournamentRecord, m: &TournamentMatchRecord) -> TournamentRoomSpec {
        let name_map: HashMap<&str, String> = t
            .participants
            .iter()
            .map(|p| (p.id.as_str(), participant_display(p)))
            .collect();
        let seats: Vec<(String, String)> = m
            .player_ids
            .iter()
            .filter_map(|opt| opt.as_ref())
            .map(|pid| {
                let dname = name_map
                    .get(pid.as_str())
                    .cloned()
                    .unwrap_or_else(|| "Peserta".to_string());
                (pid.clone(), dname)
            })
            .collect();

        let locked_rules = match t.game_id.as_str() {
            "catur" => json!({
                "timePreset": t.chess_time_control,
                "sideSelection": "RANDOM",
                "allowUndo": false,
                "tournamentMode": true,
            }),
            "meja-memori" => json!({
                "cardCount": 24,
                "peekSeconds": 3,
                "turnSeconds": 20,
                "skillsEnabled": true,
            }),
            "uno-klasik" => json!({
                "variant": "classic",
                "gameMode": "quick",
                "turnSeconds": 45,
                "fillWithBots": false,
            }),
            "urut-kilat" => json!({ "tileCount": 6, "speedMode": "normal" }),
            "ludo-kayu" => json!({
                "mode": "quick",
                "endOnFirstWinner": true,
            }),
            "ular-tangga" => json!({
                "boardId": "classic",
            }),
            "sambung-kata" => json!({
                "prefixMode": "1",
                "turnTimerSeconds": 15,
                "initialLives": 3,
                "accelerateTimer": true,
                "fillWithBots": false,
            }),
            _ => json!({}),
        };

        TournamentRoomSpec {
            tournament_code: t.code.clone(),
            match_id: m.id.clone(),
            game_id: t.game_id.clone(),
            match_format: m.match_format.clone(),
            seats,
            locked_rules,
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
                if t.visibility != "public" {
                    return false;
                }
                if clean_game.as_ref().is_some_and(|g| &t.game_id != g) {
                    return false;
                }
                if let Some(st) = clean_status.as_deref() {
                    match st {
                        "registration" => t.status == "registration",
                        "running" => matches!(
                            t.status.as_str(),
                            "registration_closed" | "bracket_draft" | "bracket_published" | "active" | "paused"
                        ),
                        "finished" => matches!(
                            t.status.as_str(),
                            "dispute_window" | "payout_pending" | "finished"
                        ),
                        other => t.status == other,
                    }
                } else {
                    true
                }
            })
            .collect();

        items.sort_by(|a, b| {
            let rank = |s: &str| match s {
                "registration" => 0u8,
                "active" | "paused" | "bracket_published" | "registration_closed" | "bracket_draft" => 1u8,
                "dispute_window" | "payout_pending" | "finished" => 2u8,
                _ => 3u8,
            };
            rank(&a.status)
                .cmp(&rank(&b.status))
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });

        let tournaments = items
            .into_iter()
            .map(|t| {
                let active_count = t
                    .participants
                    .iter()
                    .filter(|p| p.status != "withdrawn")
                    .count();
                let public_status = if t.status == "bracket_draft" {
                    "registration_closed".to_string()
                } else {
                    t.status.clone()
                };
                TournamentSummaryDto {
                    code: t.code.clone(),
                    title: t.title.clone(),
                    host_name: t.host_name.clone(),
                    game_id: t.game_id.clone(),
                    game_name: game_display_name(&t.game_id)
                        .unwrap_or(&t.game_id)
                        .to_string(),
                    format: t.format.clone(),
                    visibility: t.visibility.clone(),
                    status: public_status,
                    min_players: t.min_players,
                    max_players: t.max_players,
                    is_full: active_count >= t.max_players,
                    waitlist_count: t.waitlist.len(),
                    table_size: t.table_size,
                    total_rounds: t.total_rounds,
                    schedule_text: t.schedule_text.clone(),
                    schedule_mode: t.schedule_mode.clone(),
                    prize: t.prize.clone(),
                    prize_ready: t.prize_ready,
                    participant_count: active_count,
                    pending_hold_count: t.pending_registrations.len(),
                    no_champion: t.no_champion,
                    champion_id: t.champion_id.clone(),
                    created_at: t.created_at,
                    updated_at: t.updated_at,
                }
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
        if matches!(game_id.as_str(), "catur" | "urut-kilat") {
            format = "bracket".to_string();
        }

        let (max_players, table_size, total_rounds) = if format == "bracket" {
            let max_p = input.max_players.unwrap_or(8).clamp(2, 32);
            (max_p, 2usize, 1u32)
        } else {
            let max_p = input.max_players.unwrap_or(8).clamp(4, 32);
            let t_size = input.table_size.unwrap_or(4).clamp(2, 6);
            let rounds = input.total_rounds.unwrap_or(2).clamp(1, 3);
            (max_p, t_size, rounds)
        };
        let min_players = input
            .min_players
            .unwrap_or_else(|| 4.min(max_players))
            .clamp(2, max_players);

        let schedule_mode = if input.schedule_mode.as_deref() == Some("synchronized") {
            "synchronized".to_string()
        } else {
            "auto_advance".to_string()
        };
        let checkin_delay_secs = input.checkin_delay_secs.unwrap_or(0).min(1800);
        let checkin_tolerance_secs = input.checkin_tolerance_secs.unwrap_or(600).clamp(30, 3600);
        let chess_format = match input.chess_format.as_deref() {
            Some("bo1") => "bo1".to_string(),
            Some("bo3") => "bo3".to_string(),
            _ => "bo3_semi_final".to_string(),
        };
        let chess_time_control = match input.chess_time_control.as_deref() {
            Some("5+3") => "5+3".to_string(),
            _ => "10+5".to_string(),
        };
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
            version: 1,
            min_players,
            max_players,
            table_size,
            total_rounds,
            schedule_text,
            schedule_mode,
            checkin_delay_secs,
            checkin_tolerance_secs,
            round_schedules: HashMap::new(),
            chess_format,
            chess_time_control,
            paused_at: None,
            pause_reason: String::new(),
            status_before_pause: None,
            no_champion: false,
            cancel_reason: String::new(),
            prize,
            prize_source,
            prize_ready,
            dispute_window_hours,
            dispute_window_ends_at: None,
            tier: 1,
            next_tournament_code: None,
            feedback_required: input.feedback_required.unwrap_or(true),
            rules,
            draw_commit_hash: None,
            draw_seed_reveal: None,
            pending_registrations: Vec::new(),
            waitlist: Vec::new(),
            participants: Vec::new(),
            matches: Vec::new(),
            reports: Vec::new(),
            participant_feedback_log: Vec::new(),
            survey_tokens: Vec::new(),
            surveys_dispatched_at: None,
            pending_survey_emails: Vec::new(),
            payout: PayoutRecord {
                feedback_status: "pending".to_string(),
                ..PayoutRecord::default()
            },
            payout_account_hashes: Vec::new(),
            access_resend_log: HashMap::new(),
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

    fn has_winner_feedback_for_participant(t: &TournamentRecord, pid: &str) -> bool {
        t.participant_feedback_log
            .iter()
            .any(|e| e.source_type == "winner_claim" && e.participant_id == pid)
    }

    fn compute_payout_ready_to_pay(t: &TournamentRecord) -> bool {
        let has_payout_data = t.payout.account_encrypted.is_some()
            && matches!(
                t.payout.status.as_str(),
                "payout_submitted" | "claim_complete" | "submitted"
            );
        if !has_payout_data {
            return false;
        }
        if !t.feedback_required {
            return true;
        }
        matches!(
            t.payout.feedback_status.as_str(),
            "submitted" | "exempted"
        )
    }

    fn is_claim_token_valid_for_record(t: &TournamentRecord, claim_token: &str) -> bool {
        let clean = claim_token.trim();
        if clean.is_empty() {
            return false;
        }
        let Some(expected) = t.payout.claim_token_hash.as_deref() else {
            return false;
        };
        if !timing_safe_eq(expected, &sha256_hex(clean)) {
            return false;
        }
        let now = now_ms();
        if t.payout.status == "correction_requested" {
            if t.payout.correction_deadline_at.is_some_and(|exp| exp < now) {
                return false;
            }
        } else {
            if t.payout.claim_deadline_at.is_some_and(|dl| dl < now) {
                return false;
            }
            if t.payout.claim_expires_at.is_some_and(|exp| exp < now) {
                return false;
            }
        }
        true
    }

    fn build_viewer_feedback(
        t: &TournamentRecord,
        viewer_pid: Option<&str>,
        claim_token_valid: bool,
    ) -> Option<ViewerFeedbackDto> {
        let claimant_id = t
            .payout
            .active_claimant_id
            .as_deref()
            .or(t.champion_id.as_deref());
        let effective_id = viewer_pid.or(if claim_token_valid { claimant_id } else { None })?;

        let post_match_submitted = t
            .participant_feedback_log
            .iter()
            .any(|e| e.source_type == "participant_post_match" && e.participant_id == effective_id);
        let winner_claim_submitted = Self::has_winner_feedback_for_participant(t, effective_id);
        let winner_claim_exempted =
            claimant_id == Some(effective_id) && t.payout.feedback_status == "exempted";
        let survey_submitted = t
            .participant_feedback_log
            .iter()
            .any(|e| e.source_type == "participant_survey" && e.participant_id == effective_id);

        let participant = t.participants.iter().find(|p| p.id == effective_id);
        let last_completed_match = t
            .matches
            .iter()
            .rev()
            .find(|m| {
                m.status == "completed"
                    && m.player_ids
                        .iter()
                        .any(|slot| slot.as_deref() == Some(effective_id))
            });
        let is_champ_or_claimant =
            t.champion_id.as_deref() == Some(effective_id) || claimant_id == Some(effective_id);
        let is_trn_ended = matches!(
            t.status.as_str(),
            "dispute_window" | "payout_pending" | "finished"
        );
        let is_participant_done = participant
            .is_some_and(|p| matches!(p.status.as_str(), "eliminated" | "wo" | "dq"));
        let eligible_for_post_match = !is_champ_or_claimant
            && !post_match_submitted
            && last_completed_match.is_some()
            && (is_participant_done || is_trn_ended);

        Some(ViewerFeedbackDto {
            post_match_submitted,
            winner_claim_submitted,
            winner_claim_exempted,
            survey_submitted,
            eligible_for_post_match,
            last_completed_match_id: last_completed_match.map(|m| m.id.clone()),
        })
    }

    fn ensure_survey_tokens_locked(t: &mut TournamentRecord, now: u64) {
        if t.surveys_dispatched_at.is_some() {
            return;
        }
        t.surveys_dispatched_at = Some(now);
        for p in &t.participants {
            if p.status == "withdrawn" || t.champion_id.as_deref() == Some(p.id.as_str()) {
                continue;
            }
            let raw_token = format!(
                "{}{}",
                Uuid::new_v4().simple(),
                &Uuid::new_v4().simple().to_string()[..4]
            );
            let dname = participant_display(p);
            t.survey_tokens.push(SurveyTokenRecord {
                token_hash: sha256_hex(&raw_token),
                participant_id: p.id.clone(),
                display_name: dname.clone(),
                used_at: None,
                created_at: now,
            });
            if !p.email.is_empty() {
                t.pending_survey_emails.push(SurveyEmailTarget {
                    email_to: p.email.clone(),
                    display_name: dname,
                    tournament_title: t.title.clone(),
                    tournament_code: t.code.clone(),
                    survey_token: raw_token,
                });
            }
        }
    }

    pub fn get_tournament(
        &self,
        raw_code: &str,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
    ) -> Result<GetTournamentOutput, TournamentError> {
        self.get_tournament_with_claim(raw_code, host_token, player_token, admin_key, "")
    }

    pub fn get_tournament_with_claim(
        &self,
        raw_code: &str,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
        claim_token: &str,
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
        let claim_token_valid = Self::is_claim_token_valid_for_record(t, claim_token);
        let viewer_feedback =
            Self::build_viewer_feedback(t, viewer_pid.as_deref(), claim_token_valid);
        let dto = Self::serialize_tournament(t, is_host, viewer_pid.as_deref());
        Ok(GetTournamentOutput {
            is_host,
            viewer_participant_id: viewer_pid,
            claim_token_valid,
            viewer_feedback,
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
        let full_valid = !clean_full_name.is_empty()
            && clean_full_name
                .chars()
                .all(|c| c.is_ascii_alphabetic() || matches!(c, ' ' | '-' | '.'));
        if !full_valid || !(3..=60).contains(&full_len) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_FULL_NAME",
                "Nama lengkap hanya boleh berisi huruf, spasi, tanda hubung, atau titik (3-60 karakter).",
            ));
        }

        let raw_display: String = sanitize_chat_text(input.display_name.as_deref().unwrap_or(""))
            .replace('\u{2014}', "-")
            .split_whitespace()
            .collect::<Vec<&str>>()
            .join(" ");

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
        if !clean_wa.is_empty() && !is_valid_indonesian_phone_digits(&clean_wa) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_WHATSAPP",
                "Nomor WhatsApp harus nomor ponsel Indonesia valid (08... / 628..., 10-14 digit).",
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
        if t.feedback_required && !input.feedback_accepted {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "FEEDBACK_ACK_REQUIRED",
                "Konfirmasi kewajiban masukan pemenang wajib dicentang sebelum mendaftar.",
            ));
        }
        Self::prune_pending(t);

        if t.participants
            .iter()
            .any(|p| p.status != "withdrawn" && !p.normalized_email.is_empty() && p.normalized_email == normalized_email)
        {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "EMAIL_ALREADY_REGISTERED",
                "Email ini sudah terdaftar di turnamen ini. Gunakan Kode Peserta atau Magic Link dari email konfirmasi.",
            ));
        }
        if t.waitlist
            .iter()
            .any(|w| w.normalized_email == normalized_email)
        {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "EMAIL_ALREADY_WAITLISTED",
                "Email ini sudah berada di daftar tunggu turnamen ini.",
            ));
        }

        let mut existing_names: Vec<String> = t
            .participants
            .iter()
            .filter(|p| p.status != "withdrawn")
            .map(participant_display)
            .collect();
        for w in &t.waitlist {
            existing_names.push(w.display_name.clone());
        }

        let clean_display = if raw_display.is_empty() {
            make_unique_default_display_name(&clean_full_name, &existing_names)
        } else {
            let disp_len = raw_display.chars().count();
            let disp_valid = raw_display
                .chars()
                .all(|c| c.is_ascii_alphabetic() || matches!(c, ' ' | '-' | '.'));
            if !disp_valid || !(2..=24).contains(&disp_len) {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_DISPLAY_NAME",
                    "Nama tampilan hanya boleh berisi huruf, spasi, titik, atau tanda hubung (2-24 karakter).",
                ));
            }
            if contains_impersonation_or_url(&raw_display) {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "DISPLAY_NAME_BLOCKED",
                    "Nama tampilan tidak boleh memakai kata admin/panitia/resmi atau tautan.",
                ));
            }
            if existing_names
                .iter()
                .any(|d| d.eq_ignore_ascii_case(&raw_display))
            {
                return Err(TournamentError::new(
                    StatusCode::CONFLICT,
                    "DUPLICATE_NAME",
                    format!("Nama tampilan \"{raw_display}\" sudah dipakai peserta lain."),
                ));
            }
            raw_display
        };

        if contains_impersonation_or_url(&clean_display) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "DISPLAY_NAME_BLOCKED",
                "Nama tampilan tidak boleh memakai kata admin/panitia/resmi atau tautan.",
            ));
        }

        let existing_idx = t
            .pending_registrations
            .iter()
            .position(|item| item.normalized_email == normalized_email);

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

        let active_count = t
            .participants
            .iter()
            .filter(|p| p.status != "withdrawn")
            .count();
        let active_holds = t
            .pending_registrations
            .iter()
            .filter(|p| !p.is_waitlist)
            .count()
            .saturating_sub(usize::from(
                existing_idx.is_some_and(|i| !t.pending_registrations[i].is_waitlist),
            ));
        // Section 3 & 4.6: When quota is full, registration stays open as Waitlist (still OTP-verified!)
        let is_waitlist = active_count + active_holds >= t.max_players;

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
            is_waitlist,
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
        Self::bump_version(t);
        let t_title = t.title.clone();
        let t_code = t.code.clone();
        self.persist_locked(&guard);

        Ok(RequestOtpOutput {
            pending_id,
            masked_email: mask_email(&email_raw),
            is_waitlist,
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
        Self::bump_version(t);

        let out = RequestOtpOutput {
            pending_id: t.pending_registrations[idx].pending_id.clone(),
            masked_email: mask_email(&t.pending_registrations[idx].email),
            is_waitlist: t.pending_registrations[idx].is_waitlist,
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
            Self::bump_version(t);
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
            Self::bump_version(t);
            self.persist_locked(&guard);
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "OTP_INVALID",
                format!("Kode OTP salah. Sisa percobaan: {left}."),
            ));
        }

        let entry = t.pending_registrations.remove(idx);
        let active_count = t
            .participants
            .iter()
            .filter(|p| p.status != "withdrawn")
            .count();

        if active_count >= t.max_players {
            let wid = format!("wl_{}", &Uuid::new_v4().simple().to_string()[..12]);
            t.waitlist.push(WaitlistRecord {
                id: wid.clone(),
                full_name: entry.full_name.clone(),
                display_name: entry.display_name.clone(),
                email: entry.email.clone(),
                normalized_email: entry.normalized_email,
                whatsapp: entry.whatsapp,
                ip_hash: entry.ip_hash,
                verified_at: now,
            });
            let pos = t.waitlist.len();
            Self::append_audit(
                t,
                "WAITLIST_VERIFIED",
                &format!("{} (#{pos}, {})", entry.display_name, mask_email(&entry.email)),
            );
            Self::bump_version(t);
            let dto = Self::serialize_tournament(t, false, None);
            let out = VerifyOtpOutput {
                waitlisted: true,
                waitlist_position: Some(pos),
                participant_id: wid,
                participant_code: String::new(),
                player_token: String::new(),
                magic_token: String::new(),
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
            return Ok(out);
        }

        let participant_id = format!("tp_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let player_token = Uuid::new_v4().simple().to_string();
        let participant_code = Self::generate_participant_code(t);
        let magic_token = Uuid::new_v4().simple().to_string();

        t.participants.push(TournamentParticipantRecord {
            id: participant_id.clone(),
            token: player_token.clone(),
            extra_tokens: Vec::new(),
            participant_code: participant_code.clone(),
            magic_token: magic_token.clone(),
            magic_expires_at: Some(now + MAGIC_LINK_EXPIRY_MS),
            magic_used: false,
            name: entry.display_name.clone(),
            display_name: entry.display_name.clone(),
            full_name: entry.full_name.clone(),
            email: entry.email.clone(),
            normalized_email: entry.normalized_email,
            whatsapp: entry.whatsapp,
            contact: String::new(),
            ip_hash: entry.ip_hash,
            seed: None,
            auto_advance_round: None,
            eliminated_round_name: None,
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
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, false, Some(&participant_id));
        let out = VerifyOtpOutput {
            waitlisted: false,
            waitlist_position: None,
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

    /// Section 2.2 & 5.4: Login using (Kode Peserta + email) OR single-use 7-day magic link.
    /// Generates a new browser session token without invalidating another browser's token
    /// (device conflict detection in rooms is keyed by `participantId`, not token).
    pub fn auth_by_code(
        &self,
        raw_code: &str,
        input: AuthByCodeInput,
    ) -> Result<AuthByCodeOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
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
        let norm_input_email = input
            .email
            .as_deref()
            .and_then(normalize_email)
            .map(|(_, _, n)| n);

        let now = now_ms();
        let p_idx = t
            .participants
            .iter()
            .position(|p| {
                if !clean_magic.is_empty()
                    && !p.magic_token.is_empty()
                    && timing_safe_eq(&p.magic_token, &clean_magic)
                {
                    return true;
                }
                if !clean_pcode.is_empty()
                    && !p.participant_code.is_empty()
                    && timing_safe_eq(&p.participant_code, &clean_pcode)
                {
                    if !p.normalized_email.is_empty() {
                        return norm_input_email.as_deref() == Some(p.normalized_email.as_str());
                    }
                    return true;
                }
                false
            })
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::UNAUTHORIZED,
                    "INVALID_PARTICIPANT_CODE",
                    "Kode Peserta, email, atau Magic Link tidak valid.",
                )
            })?;

        if !clean_magic.is_empty() {
            if t.status == "finished" || t.status == "cancelled" {
                return Err(TournamentError::new(
                    StatusCode::GONE,
                    "MAGIC_LINK_EXPIRED",
                    "Turnamen sudah selesai sehingga Magic Link tidak lagi berlaku.",
                ));
            }
            if t.participants[p_idx].magic_used {
                return Err(TournamentError::new(
                    StatusCode::UNAUTHORIZED,
                    "MAGIC_LINK_USED",
                    "Magic Link sudah pernah dipakai. Gunakan 'Kirim ulang akses masuk'.",
                ));
            }
            if t.participants[p_idx]
                .magic_expires_at
                .is_some_and(|exp| exp < now)
            {
                return Err(TournamentError::new(
                    StatusCode::GONE,
                    "MAGIC_LINK_EXPIRED",
                    "Magic Link sudah kedaluwarsa (7 hari). Gunakan 'Kirim ulang akses masuk'.",
                ));
            }
            t.participants[p_idx].magic_used = true;
        }

        let new_browser_token = Uuid::new_v4().simple().to_string();
        t.participants[p_idx]
            .extra_tokens
            .push(new_browser_token.clone());
        if t.participants[p_idx].extra_tokens.len() > 8 {
            let excess = t.participants[p_idx].extra_tokens.len() - 8;
            t.participants[p_idx].extra_tokens.drain(0..excess);
        }

        let pid = t.participants[p_idx].id.clone();
        let display_name = participant_display(&t.participants[p_idx]);
        let dto = Self::serialize_tournament(t, false, Some(&pid));
        self.persist_locked(&guard);

        Ok(AuthByCodeOutput {
            participant_id: pid,
            player_token: new_browser_token,
            display_name,
            tournament: dto,
        })
    }

    /// Section 5.4: Resend participant code + fresh 7-day magic link even after registration closes.
    pub fn resend_participant_access(
        &self,
        raw_code: &str,
        input: ResendAccessInput,
    ) -> Result<Option<ResendAccessEmailTarget>, TournamentError> {
        let Some((_, _, normalized_email)) = normalize_email(&input.email) else {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_EMAIL",
                "Format alamat email tidak valid.",
            ));
        };
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.status == "cancelled" {
            return Ok(None);
        }

        let now = now_ms();
        let history = t
            .access_resend_log
            .entry(normalized_email.clone())
            .or_default();
        history.retain(|ts| now.saturating_sub(*ts) < ONE_HOUR_MS);
        if let Some(&last) = history.last() {
            if now.saturating_sub(last) < RESEND_COOLDOWN_MS {
                let wait_secs = (RESEND_COOLDOWN_MS - now.saturating_sub(last)).div_ceil(1000);
                return Err(TournamentError::new(
                    StatusCode::TOO_MANY_REQUESTS,
                    "ACCESS_RESEND_COOLDOWN",
                    format!("Tunggu {wait_secs} detik sebelum mengirim ulang akses masuk."),
                ));
            }
        }
        if history.len() >= 5 {
            return Err(TournamentError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "ACCESS_RESEND_LIMIT",
                "Batas kirim ulang akses (5 kali/jam) sudah tercapai.",
            ));
        }
        history.push(now);

        let Some(p) = t
            .participants
            .iter_mut()
            .find(|p| p.status != "withdrawn" && p.normalized_email == normalized_email)
        else {
            self.persist_locked(&guard);
            return Ok(None);
        };

        let new_magic = Uuid::new_v4().simple().to_string();
        p.magic_token = new_magic.clone();
        p.magic_expires_at = Some(now + MAGIC_LINK_EXPIRY_MS);
        p.magic_used = false;
        let target = ResendAccessEmailTarget {
            email_to: p.email.clone(),
            display_name: participant_display(p),
            tournament_title: t.title.clone(),
            tournament_code: t.code.clone(),
            participant_code: p.participant_code.clone(),
            magic_token: new_magic,
        };
        Self::append_audit(
            t,
            "RESEND_PARTICIPANT_ACCESS",
            &format!("{} ({})", target.display_name, mask_email(&target.email_to)),
        );
        self.persist_locked(&guard);
        Ok(Some(target))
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
        if !self.is_authorized_host(t, host_token, admin_key) {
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
        let active_count = t
            .participants
            .iter()
            .filter(|p| p.status != "withdrawn")
            .count();
        if active_count >= t.max_players {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_FULL",
                format!("Kuota turnamen sudah penuh ({} peserta).", t.max_players),
            ));
        }
        if t.participants
            .iter()
            .any(|p| p.status != "withdrawn" && participant_display(p).eq_ignore_ascii_case(&clean_name))
        {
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
            extra_tokens: Vec::new(),
            participant_code: participant_code.clone(),
            magic_token,
            magic_expires_at: Some(now + MAGIC_LINK_EXPIRY_MS),
            magic_used: false,
            name: clean_name.clone(),
            display_name: clean_name.clone(),
            full_name: clean_full,
            email: input.email.unwrap_or_default().trim().to_ascii_lowercase(),
            normalized_email: String::new(),
            whatsapp: String::new(),
            contact: clean_contact,
            ip_hash: String::new(),
            seed: None,
            auto_advance_round: None,
            eliminated_round_name: None,
            status: "registered".to_string(),
            points: 0,
            wins: 0,
            losses: 0,
            matches_played: 0,
            joined_at: now,
        });
        Self::append_audit(t, "ADMIN_ADD_PARTICIPANT", &clean_name);
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);

        Ok(JoinTournamentOutput {
            participant_id,
            participant_code,
            player_token,
            tournament: dto,
        })
    }

    /// Section 4.5, 4.6, 6.2: Withdraw before/after close, auto-promote waitlist, or WO/cascade if published/active.
    pub fn leave_tournament(
        &self,
        raw_code: &str,
        participant_id: Option<&str>,
        host_token: &str,
        player_token: &str,
        admin_key: &str,
    ) -> Result<LeaveTournamentOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if matches!(
            t.status.as_str(),
            "dispute_window" | "payout_pending" | "finished" | "cancelled"
        ) {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_ALREADY_ENDED",
                "Turnamen sudah selesai.",
            ));
        }

        let (is_host, viewer_pid) = self.resolve_viewer(t, host_token, player_token, admin_key);
        if !is_host && viewer_pid.is_none() {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Token peserta atau panitia tidak valid.",
            ));
        }

        let requested = participant_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let target_id = if is_host {
            requested.or(viewer_pid)
        } else {
            viewer_pid
        }
        .ok_or_else(|| {
            TournamentError::new(
                StatusCode::BAD_REQUEST,
                "MISSING_PARTICIPANT",
                "Pilih peserta yang ingin mundur / dikeluarkan.",
            )
        })?;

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

        let mut promoted_email: Option<WaitlistPromotedEmail> = None;
        let mut withdraw_email: Option<(String, String, String, String)> = None;
        let mut forfeit_room: Option<(String, String)> = None;
        let now = now_ms();

        if matches!(
            t.status.as_str(),
            "registration" | "registration_closed" | "bracket_draft"
        ) {
            let removed = t.participants.remove(pos);
            let removed_label = participant_display(&removed);
            if !removed.email.is_empty() {
                withdraw_email = Some((
                    removed.email.clone(),
                    removed_label.clone(),
                    t.title.clone(),
                    format!("Pendaftaran kamu di turnamen {} telah dibatalkan sebelum bagan diumumkan.", t.title),
                ));
            }
            Self::append_audit(
                t,
                if is_host {
                    "ADMIN_REMOVE_PARTICIPANT"
                } else {
                    "PARTICIPANT_WITHDRAW"
                },
                &removed_label,
            );

            if t.status == "registration" && !t.waitlist.is_empty() {
                let promoted = t.waitlist.remove(0);
                let new_pid = format!("tp_{}", &Uuid::new_v4().simple().to_string()[..12]);
                let new_token = Uuid::new_v4().simple().to_string();
                let new_pcode = Self::generate_participant_code(t);
                let new_magic = Uuid::new_v4().simple().to_string();
                t.participants.push(TournamentParticipantRecord {
                    id: new_pid,
                    token: new_token,
                    extra_tokens: Vec::new(),
                    participant_code: new_pcode.clone(),
                    magic_token: new_magic.clone(),
                    magic_expires_at: Some(now + MAGIC_LINK_EXPIRY_MS),
                    magic_used: false,
                    name: promoted.display_name.clone(),
                    display_name: promoted.display_name.clone(),
                    full_name: promoted.full_name.clone(),
                    email: promoted.email.clone(),
                    normalized_email: promoted.normalized_email,
                    whatsapp: promoted.whatsapp,
                    contact: String::new(),
                    ip_hash: promoted.ip_hash,
                    seed: None,
                    auto_advance_round: None,
                    eliminated_round_name: None,
                    status: "registered".to_string(),
                    points: 0,
                    wins: 0,
                    losses: 0,
                    matches_played: 0,
                    joined_at: now,
                });
                Self::append_audit(
                    t,
                    "WAITLIST_PROMOTED",
                    &format!("{} otomatis naik dari daftar tunggu", promoted.display_name),
                );
                if !promoted.email.is_empty() {
                    promoted_email = Some(WaitlistPromotedEmail {
                        email_to: promoted.email,
                        full_name: promoted.full_name,
                        display_name: promoted.display_name,
                        participant_code: new_pcode,
                        magic_token: new_magic,
                        tournament_title: t.title.clone(),
                        tournament_code: t.code.clone(),
                        schedule_text: t.schedule_text.clone(),
                        prize: t.prize.clone(),
                    });
                }
            } else if t.status == "bracket_draft" {
                t.matches.clear();
                t.draw_commit_hash = None;
                t.draw_seed_reveal = None;
                t.status = "registration_closed".to_string();
                Self::append_audit(
                    t,
                    "DRAFT_CLEARED_ON_WITHDRAW",
                    "Peserta mundur sebelum bagan diumumkan; draft bagan direset.",
                );
            }
        } else {
            // bracket_published | active | paused -> WO / empty slot cascade
            let label = participant_display(&t.participants[pos]);
            let email_copy = t.participants[pos].email.clone();
            t.participants[pos].status = "withdrawn".to_string();
            Self::append_audit(t, "PARTICIPANT_WITHDRAW_WO", &label);
            if !email_copy.is_empty() {
                withdraw_email = Some((
                    email_copy,
                    label,
                    t.title.clone(),
                    "Kamu telah mengundurkan diri setelah bagan diumumkan (dihitung WO).".to_string(),
                ));
            }
            forfeit_room = Self::apply_participant_forfeit_locked(t, &target_id, "LAWAN_MUNDUR")?;
        }

        Self::bump_version(t);
        let (next_is_host, next_viewer_pid) =
            self.resolve_viewer(t, host_token, player_token, admin_key);
        let dto = Self::serialize_tournament(t, next_is_host, next_viewer_pid.as_deref());
        self.persist_locked(&guard);

        Ok(LeaveTournamentOutput {
            tournament: dto,
            promoted_email,
            withdraw_email,
            forfeit_room,
        })
    }

    /// Section 3A Step 1: Close registration (freezes roster, releases pending holds, closes waitlist).
    pub fn close_registration(
        &self,
        raw_code: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<CloseRegistrationOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat menutup pendaftaran.",
            ));
        }
        if t.status != "registration" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "INVALID_STATE",
                "Pendaftaran sudah ditutup sebelumnya.",
            ));
        }
        let active_count = t
            .participants
            .iter()
            .filter(|p| p.status != "withdrawn")
            .count();
        if active_count < t.min_players {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "BELOW_MINIMUM_PARTICIPANTS",
                format!(
                    "Peserta terverifikasi ({active_count}) masih di bawah minimum ({}). Perpanjang pendaftaran atau batalkan turnamen.",
                    t.min_players
                ),
            ));
        }

        t.pending_registrations.clear();
        let closed_waitlist_emails: Vec<(String, String, String, String)> = t
            .waitlist
            .drain(..)
            .filter(|w| !w.email.is_empty())
            .map(|w| {
                (
                    w.email,
                    w.display_name,
                    t.title.clone(),
                    format!("Pendaftaran turnamen {} telah ditutup dan daftar tunggu tidak terangkut.", t.title),
                )
            })
            .collect();
        t.status = "registration_closed".to_string();
        Self::append_audit(
            t,
            "CLOSE_REGISTRATION",
            &format!("{active_count} peserta terverifikasi"),
        );
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(CloseRegistrationOutput {
            tournament: dto,
            closed_waitlist_emails,
        })
    }

    /// Section 3A Step 2: Draw preview bracket (or redraw / swap in draft). Hidden from public!
    pub fn draw_bracket(
        &self,
        raw_code: &str,
        input: Option<DrawBracketInput>,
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mengundi bagan.",
            ));
        }
        if t.status != "registration_closed" && t.status != "bracket_draft" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "INVALID_STEP_ORDER",
                if t.status == "registration" {
                    "Tutup pendaftaran terlebih dahulu (Langkah 1) sebelum mengundi bagan."
                } else {
                    "Bagan sudah diumumkan/terkunci sehingga tidak dapat diundi ulang."
                },
            ));
        }

        let mut active_ids: Vec<String> = t
            .participants
            .iter()
            .filter(|p| p.status != "withdrawn")
            .map(|p| p.id.clone())
            .collect();
        if active_ids.len() < t.min_players {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "BELOW_MINIMUM_PARTICIPANTS",
                format!("Minimal {} peserta dibutuhkan untuk mengundi bagan.", t.min_players),
            ));
        }

        let is_swap = input
            .as_ref()
            .is_some_and(|i| i.swap_a.is_some() && i.swap_b.is_some());

        if is_swap && t.status == "bracket_draft" && t.format == "bracket" {
            let swap = input.unwrap();
            let a_id = swap.swap_a.unwrap_or_default();
            let b_id = swap.swap_b.unwrap_or_default();
            let mut seeded_pairs: Vec<(u32, String)> = t
                .participants
                .iter()
                .filter(|p| p.status != "withdrawn")
                .map(|p| (p.seed.unwrap_or(999), p.id.clone()))
                .collect();
            seeded_pairs.sort_by_key(|x| x.0);
            let mut seeded_ids: Vec<String> = seeded_pairs.into_iter().map(|x| x.1).collect();
            let pos_a = seeded_ids.iter().position(|id| id == &a_id);
            let pos_b = seeded_ids.iter().position(|id| id == &b_id);
            if let (Some(ia), Some(ib)) = (pos_a, pos_b) {
                seeded_ids.swap(ia, ib);
                for p in &mut t.participants {
                    p.seed = None;
                    p.auto_advance_round = None;
                    if p.status == "auto_advance" {
                        p.status = "registered".to_string();
                    }
                }
                let (matches, rounds, auto_map) =
                    build_bracket_from_seeded_ids(&seeded_ids, &t.game_id, &t.chess_format);
                t.matches = matches;
                t.total_rounds = rounds;
                for (idx, pid) in seeded_ids.iter().enumerate() {
                    if let Some(p) = t.participants.iter_mut().find(|item| &item.id == pid) {
                        p.seed = Some((idx + 1) as u32);
                        if let Some(&target_r) = auto_map.get(pid) {
                            p.auto_advance_round = Some(target_r);
                            p.status = "auto_advance".to_string();
                        }
                    }
                }
                Self::append_audit(t, "SWAP_BRACKET_SEED", &format!("{a_id} <-> {b_id}"));
            } else {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_SWAP",
                    "Peserta yang ditukar tidak ditemukan di bagan draft.",
                ));
            }
        } else {
            let seed_reveal = Uuid::new_v4().simple().to_string();
            let commit_hash = sha256_hex(&seed_reveal);
            t.draw_seed_reveal = Some(seed_reveal);
            t.draw_commit_hash = Some(commit_hash.clone());
            for p in &mut t.participants {
                p.seed = None;
                p.auto_advance_round = None;
                if p.status == "auto_advance" {
                    p.status = "registered".to_string();
                }
            }

            if t.format == "bracket" {
                let mut rng = rand::rng();
                active_ids.shuffle(&mut rng);
                let (matches, rounds, auto_map) =
                    build_bracket_from_seeded_ids(&active_ids, &t.game_id, &t.chess_format);
                t.matches = matches;
                t.total_rounds = rounds;
                for (idx, pid) in active_ids.iter().enumerate() {
                    if let Some(p) = t.participants.iter_mut().find(|item| &item.id == pid) {
                        p.seed = Some((idx + 1) as u32);
                        if let Some(&target_r) = auto_map.get(pid) {
                            p.auto_advance_round = Some(target_r);
                            p.status = "auto_advance".to_string();
                        }
                    }
                }
            } else {
                let (matches, rounds) =
                    build_points_matches(&active_ids, t.table_size, t.total_rounds);
                t.matches = matches;
                t.total_rounds = rounds;
            }
            let action_lbl = if t.status == "bracket_draft" {
                "REDRAW_BRACKET"
            } else {
                "DRAW_BRACKET"
            };
            t.status = "bracket_draft".to_string();
            Self::append_audit(
                t,
                action_lbl,
                &format!("{} peserta, hash={}", active_ids.len(), &commit_hash[..12]),
            );
        }

        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(dto)
    }

    /// Section 3A Step 3: Publish & lock bracket (publicly visible, sends emails, NO check-in yet).
    pub fn publish_bracket(
        &self,
        raw_code: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<PublishBracketOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mengumumkan bagan.",
            ));
        }
        if t.status != "bracket_draft" || t.matches.is_empty() {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "INVALID_STEP_ORDER",
                "Undi bagan draft terlebih dahulu (Langkah 2) sebelum mengumumkan bagan.",
            ));
        }

        t.status = "bracket_published".to_string();
        Self::append_audit(t, "PUBLISH_BRACKET", "Bagan dikunci dan diumumkan ke publik");
        Self::bump_version(t);

        let name_map: HashMap<String, String> = t
            .participants
            .iter()
            .map(|p| (p.id.clone(), participant_display(p)))
            .collect();

        let mut email_targets = Vec::new();
        for p in &t.participants {
            if p.email.is_empty() || p.status == "withdrawn" {
                continue;
            }
            let d_name = name_map.get(&p.id).cloned().unwrap_or_else(|| p.name.clone());
            let opponent_text = if let Some(target_r) = p.auto_advance_round {
                format!("Kamu lolos otomatis ke Babak {target_r} (Unggulan #{}).", p.seed.unwrap_or(1))
            } else if let Some(first_m) = t
                .matches
                .iter()
                .find(|m| m.player_ids.iter().any(|s| s.as_deref() == Some(&p.id)))
            {
                let others: Vec<String> = first_m
                    .player_ids
                    .iter()
                    .filter_map(|s| s.as_ref())
                    .filter(|pid| *pid != &p.id)
                    .filter_map(|pid| name_map.get(pid).cloned())
                    .collect();
                if others.is_empty() {
                    format!("Menunggu lawan di {} (Match #{}).", first_m.round_name, first_m.match_number)
                } else {
                    format!("{} (Match #{}): Lawan {}", first_m.round_name, first_m.match_number, others.join(", "))
                }
            } else {
                "Cek halaman bagan turnamen.".to_string()
            };
            email_targets.push(BracketEmailTarget {
                email_to: p.email.clone(),
                display_name: d_name,
                opponent_text,
            });
        }

        let dto = Self::serialize_tournament(t, true, None);
        let schedule_text = t.schedule_text.clone();
        self.persist_locked(&guard);
        Ok(PublishBracketOutput {
            tournament: dto,
            schedule_text,
            email_targets,
        })
    }

    /// Section 3A Step 4: Start tournament (requires bracket_published; NEVER redraws or alters bracket!).
    pub fn start_tournament(
        &self,
        raw_code: &str,
        input: Option<StartTournamentInput>,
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat memulai turnamen.",
            ));
        }
        if t.status != "bracket_published" {
            let reason = match t.status.as_str() {
                "registration" => "Langkah 1 (Tutup Pendaftaran), Langkah 2 (Undi Bagan), dan Langkah 3 (Umumkan Bagan) harus diselesaikan dulu.",
                "registration_closed" => "Undi dan umumkan bagan terlebih dahulu sebelum memulai turnamen.",
                "bracket_draft" => "Umumkan bagan terlebih dahulu (Langkah 3) sebelum memulai turnamen.",
                _ => "Turnamen sudah dimulai atau selesai.",
            };
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "INVALID_STEP_ORDER",
                reason,
            ));
        }

        if let Some(scheds) = input.and_then(|i| i.round_schedules) {
            t.round_schedules = scheds;
        }

        let now = now_ms();
        let delay_ms = t.checkin_delay_secs * 1000;
        let tolerance_ms = t.checkin_tolerance_secs * 1000;
        t.status = "active".to_string();
        t.started_at = Some(now);

        for m in &mut t.matches {
            if m.status != "ready" {
                continue;
            }
            if t.schedule_mode == "synchronized" {
                let start_at = t.round_schedules.get(&m.round).copied().unwrap_or(now);
                let opens_at = start_at.saturating_sub(10 * 60 * 1000);
                m.scheduled_start_at = Some(start_at);
                m.checkin_opens_at = Some(opens_at);
                m.checkin_deadline_at = Some(start_at + tolerance_ms);
                if now >= opens_at {
                    m.status = "checkin".to_string();
                }
            } else if delay_ms == 0 {
                m.checkin_opens_at = Some(now);
                m.scheduled_start_at = Some(now);
                m.checkin_deadline_at = Some(now + tolerance_ms);
                m.status = "checkin".to_string();
            } else {
                let opens = now + delay_ms;
                m.checkin_opens_at = Some(opens);
                m.scheduled_start_at = Some(opens);
                m.checkin_deadline_at = Some(opens + tolerance_ms);
            }
        }

        Self::append_audit(t, "START_TOURNAMENT", "Turnamen resmi dimulai");
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(StartTournamentOutput { tournament: dto })
    }

    pub fn pause_tournament(
        &self,
        raw_code: &str,
        input: PauseTournamentInput,
        host_token: &str,
        admin_key: &str,
    ) -> Result<PauseResumeOutput, TournamentError> {
        if contains_dangerous_code_pattern(&input.reason) {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Alasan jeda mengandung karakter tidak diizinkan.",
            ));
        }
        let clean_reason = sanitize_field(Some(&input.reason), "", 180);
        if clean_reason.chars().count() < 3 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "REASON_REQUIRED",
                "Masukkan alasan jeda turnamen (minimal 3 karakter).",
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat menjeda turnamen.",
            ));
        }
        if t.status != "active" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "INVALID_STATE",
                "Hanya turnamen yang sedang berlangsung yang dapat dijeda.",
            ));
        }

        let now = now_ms();
        t.status_before_pause = Some(t.status.clone());
        t.status = "paused".to_string();
        t.paused_at = Some(now);
        t.pause_reason = clean_reason.clone();
        let room_codes: Vec<String> = t
            .matches
            .iter()
            .filter(|m| m.status == "playing")
            .filter_map(|m| m.room_code.clone())
            .collect();
        Self::append_audit(t, "PAUSE_TOURNAMENT", &clean_reason);
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(PauseResumeOutput {
            tournament: dto,
            room_codes,
        })
    }

    pub fn resume_tournament(
        &self,
        raw_code: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<PauseResumeOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat melanjutkan turnamen.",
            ));
        }
        if t.status != "paused" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "INVALID_STATE",
                "Turnamen tidak sedang dalam status dijeda.",
            ));
        }

        let now = now_ms();
        let delta = now.saturating_sub(t.paused_at.unwrap_or(now));
        for m in &mut t.matches {
            if m.status == "completed" {
                if let Some(rw) = m.report_window_ends_at.as_mut() {
                    *rw = rw.saturating_add(delta);
                }
                continue;
            }
            if let Some(v) = m.checkin_opens_at.as_mut() {
                *v = v.saturating_add(delta);
            }
            if let Some(v) = m.checkin_deadline_at.as_mut() {
                *v = v.saturating_add(delta);
            }
            if let Some(v) = m.scheduled_start_at.as_mut() {
                *v = v.saturating_add(delta);
            }
            if let Some(v) = m.dispute_opened_at.as_mut() {
                *v = v.saturating_add(delta);
            }
        }
        t.status = t
            .status_before_pause
            .take()
            .unwrap_or_else(|| "active".to_string());
        t.paused_at = None;
        t.pause_reason.clear();
        let room_codes: Vec<String> = t
            .matches
            .iter()
            .filter(|m| m.status == "playing")
            .filter_map(|m| m.room_code.clone())
            .collect();
        Self::append_audit(
            t,
            "RESUME_TOURNAMENT",
            &format!("Dilanjutkan (+{} dtk jeda)", delta / 1000),
        );
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(PauseResumeOutput {
            tournament: dto,
            room_codes,
        })
    }

    pub fn cancel_tournament(
        &self,
        raw_code: &str,
        input: Option<CancelTournamentInput>,
        host_token: &str,
        admin_key: &str,
    ) -> Result<(PublicTournamentDto, Vec<(String, String, String, String)>), TournamentError> {
        let reason = sanitize_field(
            input.as_ref().and_then(|i| i.reason.as_deref()),
            "Dibatalkan oleh panitia",
            200,
        );
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat membatalkan turnamen.",
            ));
        }
        if t.status == "finished" || t.status == "cancelled" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "INVALID_STATE",
                "Turnamen sudah selesai atau dibatalkan.",
            ));
        }

        let now = now_ms();
        t.status = "cancelled".to_string();
        t.cancel_reason = reason.clone();
        t.no_champion = true;
        t.finished_at = Some(now);
        Self::append_audit(t, "CANCEL_TOURNAMENT", &reason);
        Self::bump_version(t);

        let emails: Vec<(String, String, String, String)> = t
            .participants
            .iter()
            .filter(|p| !p.email.is_empty() && p.status != "withdrawn")
            .map(|p| {
                (
                    p.email.clone(),
                    participant_display(p),
                    t.title.clone(),
                    format!("Turnamen {} dibatalkan. Alasan: {reason}", t.title),
                )
            })
            .collect();

        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok((dto, emails))
    }

    pub fn checkin_match(
        &self,
        raw_code: &str,
        match_id: &str,
        player_token: &str,
    ) -> Result<CheckinMatchOutput, TournamentError> {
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
                if t.status == "paused" {
                    "Turnamen sedang dijeda oleh panitia."
                } else {
                    "Turnamen belum berjalan."
                },
            ));
        }

        let (is_host, viewer_pid) = self.resolve_viewer(t, "", player_token, "");
        if is_host {
            return Err(TournamentError::new(
                StatusCode::FORBIDDEN,
                "ADMIN_CANNOT_CHECKIN",
                "Admin tidak memiliki kursi pertandingan.",
            ));
        }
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
        if t.matches[m_idx].held_by_dispute_match_id.is_some() {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "MATCH_HELD_BY_DISPUTE",
                "Check-in ditahan sementara karena match sebelumnya sedang ditinjau panitia.",
            ));
        }
        if t.matches[m_idx].status != "checkin" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "CHECKIN_NOT_OPEN",
                "Check-in untuk match ini belum dibuka atau sudah selesai.",
            ));
        }

        if !t.matches[m_idx].checked_in_player_ids.contains(&pid) {
            t.matches[m_idx].checked_in_player_ids.push(pid.clone());
        }
        if let Some(p) = t.participants.iter_mut().find(|item| item.id == pid) {
            if matches!(p.status.as_str(), "registered" | "auto_advance" | "active") {
                p.status = "checked_in".to_string();
            }
        }

        let required_players: Vec<String> = t.matches[m_idx]
            .player_ids
            .iter()
            .filter_map(|s| s.clone())
            .collect();
        let all_checked = !required_players.is_empty()
            && required_players
                .iter()
                .all(|req| t.matches[m_idx].checked_in_player_ids.contains(req));

        let now = now_ms();
        let can_start_now = if t.schedule_mode == "synchronized" {
            t.matches[m_idx]
                .scheduled_start_at
                .is_none_or(|sched| now >= sched)
        } else {
            true
        };

        let mut spawn_room: Option<TournamentRoomSpec> = None;
        if all_checked && can_start_now {
            t.matches[m_idx].status = "playing".to_string();
            for req in &required_players {
                if let Some(p) = t.participants.iter_mut().find(|item| &item.id == req) {
                    p.status = "playing".to_string();
                }
            }
            spawn_room = Some(Self::build_room_spec_for_match(t, &t.matches[m_idx]));
        }

        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, false, Some(&pid));
        self.persist_locked(&guard);
        Ok(CheckinMatchOutput {
            tournament: dto,
            spawn_room,
        })
    }

    pub fn bind_spawned_room(&self, raw_code: &str, match_id: &str, room_code: &str) {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(t) = guard.get_mut(&code) {
            if let Some(m) = t.matches.iter_mut().find(|m| m.id == match_id) {
                m.room_code = Some(room_code.to_string());
                Self::append_audit(t, "ROOM_CREATED", &format!("{match_id} -> {room_code}"));
                Self::bump_version(t);
                self.persist_locked(&guard);
            }
        }
    }

    pub fn issue_match_ticket(
        &self,
        raw_code: &str,
        match_id: &str,
        player_token: &str,
        host_token: &str,
        admin_key: &str,
    ) -> Result<(String, String), TournamentError> {
        let code = normalize_code(raw_code);
        let guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        let (is_host, viewer_pid) = self.resolve_viewer(t, host_token, player_token, admin_key);
        if is_host {
            return Err(TournamentError::new(
                StatusCode::FORBIDDEN,
                "ADMIN_NO_SEAT",
                "Admin tidak memiliki kursi pertandingan. Gunakan mode Pantau/Tonton.",
            ));
        }
        let pid = viewer_pid.ok_or_else(|| {
            TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Sesi peserta tidak valid.",
            )
        })?;
        let m = t
            .matches
            .iter()
            .find(|m| m.id == match_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "MATCH_NOT_FOUND",
                    "Pertandingan tidak ditemukan.",
                )
            })?;
        if !m.player_ids.iter().any(|s| s.as_deref() == Some(pid.as_str())) {
            return Err(TournamentError::new(
                StatusCode::FORBIDDEN,
                "NOT_SEAT_OWNER",
                "Kursi match ini terkunci untuk pemilik kursi saja.",
            ));
        }
        if m.status != "playing" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "MATCH_NOT_PLAYING",
                "Room pertandingan belum dibuat atau match sudah selesai.",
            ));
        }
        let room_code = m.room_code.clone().ok_or_else(|| {
            TournamentError::new(
                StatusCode::CONFLICT,
                "ROOM_NOT_READY",
                "Room pertandingan sedang disiapkan oleh sistem.",
            )
        })?;

        let display_name = t
            .participants
            .iter()
            .find(|p| p.id == pid)
            .map(participant_display)
            .unwrap_or_else(|| "Peserta".to_string());
        drop(guard);

        let now = now_ms();
        let ticket = Uuid::new_v4().simple().to_string();
        let mut tguard = self.match_tickets.lock().unwrap_or_else(|e| e.into_inner());
        tguard.retain(|_, rec| !rec.used && rec.expires_at > now);
        tguard.insert(
            ticket.clone(),
            MatchTicketRecord {
                ticket: ticket.clone(),
                tournament_code: code,
                match_id: match_id.trim().to_string(),
                room_code: room_code.clone(),
                participant_id: pid,
                display_name,
                expires_at: now + MATCH_TICKET_EXPIRY_MS,
                used: false,
            },
        );
        Ok((ticket, room_code))
    }

    pub fn consume_match_ticket(
        &self,
        ticket: &str,
        room_code: &str,
    ) -> Result<MatchTicketRecord, (&'static str, String, u16)> {
        let now = now_ms();
        let mut tguard = self.match_tickets.lock().unwrap_or_else(|e| e.into_inner());
        let Some(rec) = tguard.get_mut(ticket.trim()) else {
            return Err((
                "INVALID_MATCH_TICKET",
                "Tiket match tidak valid atau sudah kedaluwarsa.".to_string(),
                401,
            ));
        };
        if rec.used || rec.expires_at < now {
            return Err((
                "INVALID_MATCH_TICKET",
                "Tiket match sekali pakai sudah terpakai atau kedaluwarsa.".to_string(),
                401,
            ));
        }
        if !rec.room_code.eq_ignore_ascii_case(room_code.trim()) {
            return Err((
                "TICKET_ROOM_MISMATCH",
                "Tiket match tidak cocok dengan room ini.".to_string(),
                403,
            ));
        }
        rec.used = true;
        Ok(rec.clone())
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::FORBIDDEN,
                "SYSTEM_MANAGED_ROOM",
                "Room turnamen dibuat otomatis oleh sistem setelah kedua pemain check-in.",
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
        let clean_room = normalize_code(room_code);
        t.matches[m_idx].room_code = Some(clean_room);
        Self::bump_version(t);
        let (is_host, viewer_pid) = self.resolve_viewer(t, host_token, player_token, admin_key);
        let dto = Self::serialize_tournament(t, is_host, viewer_pid.as_deref());
        self.persist_locked(&guard);
        Ok(dto)
    }

    /// Section 6.6: Single atomic finalization path used by RoomActor, Timer, and Admin.
    #[allow(clippy::too_many_arguments)]
    fn finalize_match_locked(
        t: &mut TournamentRecord,
        match_id: &str,
        winner_id: Option<String>,
        placements: Vec<String>,
        reason_code: &str,
        score: &str,
        source: FinalizeSource,
    ) -> Result<(), TournamentError> {
        let m_idx = t
            .matches
            .iter()
            .position(|m| m.id == match_id)
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "MATCH_NOT_FOUND",
                    "Pertandingan tidak ditemukan.",
                )
            })?;

        let now = now_ms();
        let norm_reason = normalize_reason_code(Some(reason_code));
        let cur_status = t.matches[m_idx].status.clone();

        // Idempotency check (Golden Rule 4)
        if cur_status == "completed" {
            match &source {
                FinalizeSource::Room | FinalizeSource::Timer => {
                    if t.matches[m_idx].winner_id == winner_id
                        && t.matches[m_idx].reason_type.as_deref() == Some(norm_reason.as_str())
                    {
                        return Ok(());
                    }
                    Self::append_audit(
                        t,
                        "CONFLICTING_MATCH_REPORT",
                        &format!("{match_id}: ditolak laporan bertentangan ({winner_id:?}, {norm_reason})"),
                    );
                    return Err(TournamentError::new(
                        StatusCode::CONFLICT,
                        "MATCH_ALREADY_FINALIZED",
                        "Match sudah selesai dengan hasil berbeda.",
                    ));
                }
                FinalizeSource::Admin { confirm_cascade, .. } => {
                    if t.format == "bracket" {
                        let affected = Self::count_active_or_completed_downstream(t, match_id);
                        if affected > 0 && !confirm_cascade {
                            return Err(TournamentError::new(
                                StatusCode::CONFLICT,
                                "CASCADE_CONFIRMATION_REQUIRED",
                                format!(
                                    "{affected} match turunan sudah berjalan atau selesai dan akan dibatalkan/dibuat ulang. Konfirmasi untuk melanjutkan."
                                ),
                            ));
                        }
                        if affected > 0 {
                            Self::reset_downstream_matches_locked(t, match_id);
                        }
                    }
                }
            }
        }

        if t.format == "bracket" {
            let match_players: Vec<String> = t.matches[m_idx]
                .player_ids
                .iter()
                .filter_map(|s| s.clone())
                .collect();
            if let Some(ref w) = winner_id {
                if !match_players.contains(w) {
                    Self::append_audit(
                        t,
                        "INVALID_MATCH_WINNER",
                        &format!("{match_id}: pemenang {w} bukan pemilik kursi"),
                    );
                    return Err(TournamentError::new(
                        StatusCode::BAD_REQUEST,
                        "INVALID_WINNER",
                        "Pemenang harus merupakan pemilik kursi di match ini.",
                    ));
                }
            } else if norm_reason != "TANPA_PEMENANG" {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_WINNER",
                    "Pemenang wajib diisi kecuali TANPA_PEMENANG.",
                ));
            }

            let is_final = t.matches[m_idx].next_match_id.is_none();
            let round_name = t.matches[m_idx].round_name.clone();
            let next_id_opt = t.matches[m_idx].next_match_id.clone();
            let next_slot_opt = t.matches[m_idx].next_slot;

            // Check special Section 6.7 case: final double no-show / simultaneous disconnect
            if is_final
                && winner_id.is_none()
                && norm_reason == "TANPA_PEMENANG"
                && matches!(source, FinalizeSource::Timer | FinalizeSource::Room)
                && t.matches[m_idx].player_ids.iter().all(|s| s.is_some())
                && t.matches[m_idx].final_rescheduled_count == 0
            {
                t.matches[m_idx].status = "disputed".to_string();
                t.matches[m_idx].reason_type = Some("TANPA_PEMENANG".to_string());
                t.matches[m_idx].dispute_opened_at = Some(now);
                t.matches[m_idx].dispute = Some(MatchDispute {
                    reported_by_id: "system".to_string(),
                    reported_by_name: "Sistem".to_string(),
                    reason: "Kedua finalis tidak hadir / habis jatah sambung ulang bersamaan. Menunggu keputusan panitia (jadwal ulang 1x atau tanpa juara).".to_string(),
                    reported_at: now,
                });
                Self::append_audit(
                    t,
                    "FINAL_DOUBLE_NO_SHOW",
                    "Final masuk DISENGKETAKAN karena kedua finalis tidak hadir / terputus bersamaan.",
                );
                return Ok(());
            }

            t.matches[m_idx].status = "completed".to_string();
            t.matches[m_idx].winner_id = winner_id.clone();
            t.matches[m_idx].placements = winner_id.clone().into_iter().collect();
            t.matches[m_idx].reason_type = Some(norm_reason.clone());
            t.matches[m_idx].score = score.to_string();
            t.matches[m_idx].is_sealed = true;
            t.matches[m_idx].pending_report = None;
            t.matches[m_idx].dispute = None;
            t.matches[m_idx].completed_at = Some(now);
            t.matches[m_idx].report_window_ends_at = if is_final {
                None
            } else {
                Some(now + REPORT_WINDOW_MS)
            };
            if let FinalizeSource::Admin { note, .. } = &source {
                if !note.is_empty() {
                    t.matches[m_idx].note = note.clone();
                }
            }

            // Update participant win/loss/status
            let had_both_players = t.matches[m_idx].player_ids.iter().all(|s| s.is_some());
            if let Some(ref w) = winner_id {
                if had_both_players {
                    if let Some(wp) = t.participants.iter_mut().find(|p| &p.id == w) {
                        wp.wins += 1;
                        wp.matches_played += 1;
                        wp.status = if is_final {
                            "champion".to_string()
                        } else {
                            "active".to_string()
                        };
                    }
                } else if is_final {
                    if let Some(wp) = t.participants.iter_mut().find(|p| &p.id == w) {
                        wp.status = "champion".to_string();
                    }
                }
                for pid in &match_players {
                    if pid != w {
                        if let Some(lp) = t.participants.iter_mut().find(|p| &p.id == pid) {
                            lp.losses += 1;
                            lp.matches_played += 1;
                            lp.eliminated_round_name = Some(round_name.clone());
                            if lp.status != "withdrawn" && lp.status != "dq" {
                                lp.status = match norm_reason.as_str() {
                                    "LAWAN_TIDAK_HADIR" | "LAWAN_MUNDUR" => "wo".to_string(),
                                    "LAWAN_DISKUALIFIKASI" => "dq".to_string(),
                                    _ => "eliminated".to_string(),
                                };
                            }
                        }
                    }
                }
            } else {
                // Both players out (double no-show / double DQ / double disconnect)
                for pid in &match_players {
                    if let Some(lp) = t.participants.iter_mut().find(|p| &p.id == pid) {
                        lp.losses += 1;
                        lp.matches_played += 1;
                        lp.eliminated_round_name = Some(round_name.clone());
                        if lp.status != "withdrawn" && lp.status != "dq" {
                            lp.status = "wo".to_string();
                        }
                    }
                }
            }

            let winner_label = winner_id
                .as_ref()
                .and_then(|wid| t.participants.iter().find(|p| &p.id == wid))
                .map(participant_display)
                .unwrap_or_else(|| "Tanpa Pemenang".to_string());
            Self::append_audit(
                t,
                "FINALIZE_MATCH",
                &format!("{match_id} -> {winner_label} ({norm_reason})"),
            );

            if is_final {
                if let Some(w) = winner_id {
                    let runner = match_players.into_iter().find(|pid| pid != &w);
                    t.champion_id = Some(w.clone());
                    t.runner_up_id = runner;
                    t.payout.active_claimant_id = Some(w);
                    t.no_champion = false;
                    if t.dispute_window_hours > 0 {
                        t.status = "dispute_window".to_string();
                        t.dispute_window_ends_at =
                            Some(now + u64::from(t.dispute_window_hours) * 60 * 60 * 1000);
                    } else {
                        t.status = "payout_pending".to_string();
                        t.dispute_window_ends_at = Some(now);
                    }
                    Self::ensure_survey_tokens_locked(t, now);
                } else {
                    t.champion_id = None;
                    t.runner_up_id = None;
                    t.no_champion = true;
                    t.status = "finished".to_string();
                    t.finished_at = Some(now);
                    Self::ensure_survey_tokens_locked(t, now);
                    Self::append_audit(t, "TOURNAMENT_NO_CHAMPION", "Final selesai tanpa pemenang");
                }
            } else if let (Some(next_id), Some(slot)) = (next_id_opt, next_slot_opt) {
                if let Some(next_idx) = t.matches.iter().position(|m| m.id == next_id) {
                    if t.matches[next_idx].slot_empty.len() < 2 {
                        t.matches[next_idx].slot_empty = vec![false, false];
                    }
                    if let Some(w) = winner_id {
                        t.matches[next_idx].player_ids[slot] = Some(w);
                        t.matches[next_idx].slot_empty[slot] = false;
                    } else {
                        t.matches[next_idx].player_ids[slot] = None;
                        t.matches[next_idx].slot_empty[slot] = true;
                    }
                    Self::evaluate_next_match_locked(t, &next_id)?;
                }
            }
        } else {
            // Points table match
            let match_players: Vec<String> = t.matches[m_idx]
                .player_ids
                .iter()
                .filter_map(|s| s.clone())
                .collect();
            if placements.len() != match_players.len() {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_PLACEMENTS",
                    "Urutan juara harus mencakup semua pemain di meja ini.",
                ));
            }
            let unique: HashSet<&String> = placements.iter().collect();
            if unique.len() != match_players.len()
                || !match_players.iter().all(|pid| unique.contains(pid))
            {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_PLACEMENTS",
                    "Urutan juara tidak cocok dengan pemain di meja ini.",
                ));
            }
            t.matches[m_idx].winner_id = Some(placements[0].clone());
            t.matches[m_idx].placements = placements;
            t.matches[m_idx].reason_type = Some(norm_reason.clone());
            t.matches[m_idx].status = "completed".to_string();
            t.matches[m_idx].is_sealed = true;
            t.matches[m_idx].pending_report = None;
            t.matches[m_idx].dispute = None;
            t.matches[m_idx].completed_at = Some(now);
            recompute_points_standings(t);
            if t.matches.iter().all(|m| m.status == "completed") {
                let standings = build_sorted_standings(t);
                t.champion_id = standings.first().map(|s| s.id.clone());
                t.runner_up_id = standings.get(1).map(|s| s.id.clone());
                t.third_place_id = standings.get(2).map(|s| s.id.clone());
                t.payout.active_claimant_id = t.champion_id.clone();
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
                Self::ensure_survey_tokens_locked(t, now);
            }
            Self::append_audit(t, "FINALIZE_MATCH", &format!("{match_id} ({norm_reason})"));
        }

        Ok(())
    }

    fn evaluate_next_match_locked(
        t: &mut TournamentRecord,
        next_id: &str,
    ) -> Result<(), TournamentError> {
        let Some(idx) = t.matches.iter().position(|m| m.id == next_id) else {
            return Ok(());
        };
        let p0 = t.matches[idx].player_ids.first().cloned().flatten();
        let p1 = t.matches[idx].player_ids.get(1).cloned().flatten();
        let e0 = t.matches[idx].slot_empty.first().copied().unwrap_or(false);
        let e1 = t.matches[idx].slot_empty.get(1).copied().unwrap_or(false);
        let now = now_ms();

        if p0.is_some() && p1.is_some() {
            t.matches[idx].status = "ready".to_string();
            let held = t.matches[idx].held_by_dispute_match_id.is_some();
            if t.status == "active" && !held {
                let delay_ms = t.checkin_delay_secs * 1000;
                let tol_ms = t.checkin_tolerance_secs * 1000;
                if t.schedule_mode == "synchronized" {
                    let sched = t
                        .round_schedules
                        .get(&t.matches[idx].round)
                        .copied()
                        .unwrap_or(now);
                    let opens = sched.saturating_sub(10 * 60 * 1000).max(now);
                    t.matches[idx].scheduled_start_at = Some(sched.max(now));
                    t.matches[idx].checkin_opens_at = Some(opens);
                    t.matches[idx].checkin_deadline_at = Some(sched.max(now) + tol_ms);
                    if now >= opens {
                        t.matches[idx].status = "checkin".to_string();
                    }
                } else if delay_ms == 0 {
                    t.matches[idx].checkin_opens_at = Some(now);
                    t.matches[idx].scheduled_start_at = Some(now);
                    t.matches[idx].checkin_deadline_at = Some(now + tol_ms);
                    t.matches[idx].status = "checkin".to_string();
                } else {
                    let opens = now + delay_ms;
                    t.matches[idx].checkin_opens_at = Some(opens);
                    t.matches[idx].scheduled_start_at = Some(opens);
                    t.matches[idx].checkin_deadline_at = Some(opens + tol_ms);
                }
            }
        } else if (p0.is_some() && e1) || (p1.is_some() && e0) {
            // One player certain, other slot permanently empty -> auto-advance without check-in
            let adv_winner = p0.or(p1);
            let id_copy = t.matches[idx].id.clone();
            Self::finalize_match_locked(
                t,
                &id_copy,
                adv_winner,
                Vec::new(),
                "LAWAN_TIDAK_HADIR",
                "",
                FinalizeSource::Timer,
            )?;
        } else if e0 && e1 {
            let id_copy = t.matches[idx].id.clone();
            Self::finalize_match_locked(
                t,
                &id_copy,
                None,
                Vec::new(),
                "TANPA_PEMENANG",
                "",
                FinalizeSource::Timer,
            )?;
        } else {
            t.matches[idx].status = "waiting".to_string();
        }
        Ok(())
    }

    fn count_active_or_completed_downstream(t: &TournamentRecord, match_id: &str) -> usize {
        let mut count = 0usize;
        let mut cur_id = t
            .matches
            .iter()
            .find(|m| m.id == match_id)
            .and_then(|m| m.next_match_id.clone());
        while let Some(nid) = cur_id {
            if let Some(nm) = t.matches.iter().find(|m| m.id == nid) {
                if matches!(nm.status.as_str(), "playing" | "completed" | "disputed") {
                    count += 1;
                }
                cur_id = nm.next_match_id.clone();
            } else {
                break;
            }
        }
        count
    }

    fn reset_downstream_matches_locked(t: &mut TournamentRecord, match_id: &str) {
        let mut cur = t
            .matches
            .iter()
            .find(|m| m.id == match_id)
            .and_then(|m| m.next_match_id.clone().zip(m.next_slot));
        let mut to_clear: Vec<(String, usize)> = Vec::new();
        while let Some((nid, slot)) = cur {
            to_clear.push((nid.clone(), slot));
            cur = t
                .matches
                .iter()
                .find(|m| m.id == nid)
                .and_then(|m| m.next_match_id.clone().zip(m.next_slot));
        }
        for (nid, slot) in to_clear {
            if let Some(nm) = t.matches.iter_mut().find(|m| m.id == nid) {
                if nm.player_ids.len() > slot {
                    nm.player_ids[slot] = None;
                }
                if nm.slot_empty.len() > slot {
                    nm.slot_empty[slot] = false;
                }
                nm.status = "waiting".to_string();
                nm.winner_id = None;
                nm.reason_type = None;
                nm.score.clear();
                nm.placements.clear();
                nm.room_code = None;
                nm.checked_in_player_ids.clear();
                nm.is_sealed = false;
                nm.completed_at = None;
            }
        }
        t.champion_id = None;
        t.runner_up_id = None;
        t.no_champion = false;
        t.status = "active".to_string();
    }

    fn apply_participant_forfeit_locked(
        t: &mut TournamentRecord,
        pid: &str,
        reason: &str,
    ) -> Result<Option<(String, String)>, TournamentError> {
        let m_idx = t.matches.iter().position(|m| {
            m.status != "completed"
                && m.player_ids.iter().any(|s| s.as_deref() == Some(pid))
        });
        let Some(idx) = m_idx else {
            return Ok(None);
        };

        let status = t.matches[idx].status.clone();
        let match_id = t.matches[idx].id.clone();
        if status == "playing" {
            if let Some(rc) = t.matches[idx].room_code.clone() {
                return Ok(Some((rc, pid.to_string())));
            }
            let opp = t.matches[idx]
                .player_ids
                .iter()
                .filter_map(|s| s.clone())
                .find(|id| id != pid);
            Self::finalize_match_locked(t, &match_id, opp, Vec::new(), reason, "", FinalizeSource::Timer)?;
            return Ok(None);
        }

        if status == "waiting" {
            if let Some(slot) = t.matches[idx]
                .player_ids
                .iter()
                .position(|s| s.as_deref() == Some(pid))
            {
                t.matches[idx].player_ids[slot] = None;
                if t.matches[idx].slot_empty.len() < 2 {
                    t.matches[idx].slot_empty = vec![false, false];
                }
                t.matches[idx].slot_empty[slot] = true;
                Self::evaluate_next_match_locked(t, &match_id)?;
            }
            return Ok(None);
        }

        // ready | checkin -> opponent wins WO immediately!
        let opp = t.matches[idx]
            .player_ids
            .iter()
            .filter_map(|s| s.clone())
            .find(|id| id != pid);
        Self::finalize_match_locked(t, &match_id, opp, Vec::new(), reason, "", FinalizeSource::Timer)?;
        Ok(None)
    }

    /// Section 6.9: Called by RoomActor when a tournament match completes.
    pub fn finalize_match_from_room(
        &self,
        raw_code: &str,
        match_id: &str,
        winner_participant_id: Option<String>,
        placements: Vec<String>,
        reason: &str,
        score: &str,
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
        Self::finalize_match_locked(
            t,
            match_id,
            winner_participant_id,
            placements,
            reason,
            score,
            FinalizeSource::Room,
        )?;
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(dto)
    }

    /// Section 6.7: Separate Report vs Dispute rules.
    /// - During `playing`: creates ticket only; match keeps running.
    /// - After `completed` (within 5-min window, non-final, by participant): sets DISENGKETAKAN & holds downstream.
    /// - After final within `dispute_window`: sets final DISENGKETAKAN & holds payout.
    /// - Otherwise: ticket only.
    pub fn report_match_issue(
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
                "Alasan laporan mengandung karakter yang tidak diizinkan.",
            ));
        }
        let clean_reason = sanitize_field(Some(&input.reason), "", 240);
        if clean_reason.chars().count() < 5 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_REASON",
                "Tuliskan alasan laporan minimal 5 karakter.",
            ));
        }
        let category = sanitize_field(input.category.as_deref(), "umum", 32);

        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !matches!(
            t.status.as_str(),
            "active" | "paused" | "dispute_window"
        ) {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "TOURNAMENT_NOT_ACTIVE",
                "Turnamen tidak sedang aktif atau dalam masa sanggahan.",
            ));
        }

        let (_, viewer_pid) = self.resolve_viewer(t, "", player_token, "");
        let reporter_id = viewer_pid.ok_or_else(|| {
            TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Silakan masuk sebagai peserta untuk mengirim laporan.",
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

        let reporter_name = t
            .participants
            .iter()
            .find(|p| p.id == reporter_id)
            .map(participant_display)
            .unwrap_or_else(|| "Peserta".to_string());
        let is_match_participant = t.matches[m_idx]
            .player_ids
            .iter()
            .any(|s| s.as_deref() == Some(reporter_id.as_str()));

        let now = now_ms();
        let is_final = t.matches[m_idx].next_match_id.is_none();
        let mut held_match = false;

        if is_match_participant && t.matches[m_idx].status == "completed" {
            let can_hold = if is_final {
                t.status == "dispute_window"
                    && t.dispute_window_ends_at.is_none_or(|end| now <= end)
            } else {
                t.matches[m_idx]
                    .report_window_ends_at
                    .is_some_and(|end| now <= end)
            };

            if can_hold && !t.matches[m_idx].reported_by_player_ids.contains(&reporter_id) {
                let next_id_opt = t.matches[m_idx].next_match_id.clone();
                let downstream_already_playing = next_id_opt
                    .as_ref()
                    .and_then(|nid| t.matches.iter().find(|m| &m.id == nid))
                    .is_some_and(|nm| matches!(nm.status.as_str(), "playing" | "completed"));

                if !downstream_already_playing {
                    t.matches[m_idx].reported_by_player_ids.push(reporter_id.clone());
                    t.matches[m_idx].status = "disputed".to_string();
                    t.matches[m_idx].dispute_opened_at = Some(now);
                    t.matches[m_idx].dispute = Some(MatchDispute {
                        reported_by_id: reporter_id.clone(),
                        reported_by_name: reporter_name.clone(),
                        reason: clean_reason.clone(),
                        reported_at: now,
                    });
                    if let Some(nid) = next_id_opt {
                        let disputed_id = t.matches[m_idx].id.clone();
                        if let Some(nm) = t.matches.iter_mut().find(|m| m.id == nid) {
                            nm.held_by_dispute_match_id = Some(disputed_id);
                            if nm.status == "checkin" {
                                nm.status = "ready".to_string();
                            }
                        }
                    }
                    held_match = true;
                }
            }
        }

        let ticket_id = format!("rep_{}", &Uuid::new_v4().simple().to_string()[..8]);
        t.reports.push(MatchReportTicket {
            id: ticket_id,
            match_id: t.matches[m_idx].id.clone(),
            reported_by_id: reporter_id.clone(),
            reported_by_name: reporter_name,
            category,
            reason: clean_reason.clone(),
            status: "open".to_string(),
            held_match,
            created_at: now,
        });
        let mid = t.matches[m_idx].id.clone();
        Self::append_audit(
            t,
            if held_match { "MATCH_DISPUTED" } else { "MATCH_REPORT_TICKET" },
            &format!("{mid}: {clean_reason}"),
        );
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, false, Some(&reporter_id));
        self.persist_locked(&guard);
        Ok(dto)
    }

    pub fn admin_dispute_match(
        &self,
        raw_code: &str,
        match_id: &str,
        input: DisputeMatchInput,
        host_token: &str,
        admin_key: &str,
    ) -> Result<(PublicTournamentDto, Option<String>), TournamentError> {
        let clean_reason = sanitize_field(Some(&input.reason), "", 240);
        if clean_reason.chars().count() < 3 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_REASON",
                "Alasan sengketa minimal 3 karakter.",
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mengubah match menjadi DISENGKETAKAN.",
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
        let now = now_ms();
        let pause_room = if t.matches[m_idx].status == "playing" {
            t.matches[m_idx].room_code.clone()
        } else {
            None
        };
        t.matches[m_idx].status = "disputed".to_string();
        t.matches[m_idx].dispute_opened_at = Some(now);
        t.matches[m_idx].dispute = Some(MatchDispute {
            reported_by_id: "admin".to_string(),
            reported_by_name: "Panitia".to_string(),
            reason: clean_reason.clone(),
            reported_at: now,
        });
        Self::append_audit(t, "ADMIN_FREEZE_DISPUTE", &format!("{match_id}: {clean_reason}"));
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok((dto, pause_room))
    }

    pub fn admin_resolve_dispute(
        &self,
        raw_code: &str,
        match_id: &str,
        input: AdminResolveDisputeInput,
        host_token: &str,
        admin_key: &str,
    ) -> Result<AdminResolveOutput, TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat menyelesaikan sengketa.",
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
        let clean_note = sanitize_field(input.note.as_deref(), "", 200);
        let now = now_ms();
        let mut pause_room: Option<(String, bool)> = None;
        let mut seal_room: Option<String> = None;

        for rep in &mut t.reports {
            if rep.match_id == match_id.trim() {
                rep.status = "resolved".to_string();
            }
        }

        match input.action.trim() {
            "reject_report" => {
                if t.matches[m_idx].completed_at.is_none() {
                    return Err(TournamentError::new(
                        StatusCode::CONFLICT,
                        "INVALID_STATE",
                        "Match ini belum memiliki hasil sebelumnya.",
                    ));
                }
                t.matches[m_idx].status = "completed".to_string();
                t.matches[m_idx].dispute = None;
                let mid = t.matches[m_idx].id.clone();
                if let Some(nid) = t.matches[m_idx].next_match_id.clone() {
                    if let Some(nm) = t.matches.iter_mut().find(|m| m.id == nid) {
                        if nm.held_by_dispute_match_id.as_deref() == Some(mid.as_str()) {
                            nm.held_by_dispute_match_id = None;
                        }
                    }
                    Self::evaluate_next_match_locked(t, &nid)?;
                }
                Self::append_audit(t, "DISPUTE_REJECTED", &format!("{mid}: {clean_note}"));
            }
            "resume_match" => {
                if let Some(rc) = t.matches[m_idx].room_code.clone() {
                    t.matches[m_idx].status = "playing".to_string();
                    t.matches[m_idx].dispute = None;
                    pause_room = Some((rc, false));
                    Self::append_audit(t, "DISPUTE_RESUME_MATCH", &format!("{match_id}: {clean_note}"));
                } else {
                    return Err(TournamentError::new(
                        StatusCode::CONFLICT,
                        "NO_ACTIVE_ROOM",
                        "Match tidak memiliki room aktif untuk dilanjutkan.",
                    ));
                }
            }
            "rematch" | "reschedule_final" => {
                let is_final = t.matches[m_idx].next_match_id.is_none();
                if input.action.trim() == "reschedule_final" {
                    if !is_final || t.matches[m_idx].final_rescheduled_count >= 1 {
                        return Err(TournamentError::new(
                            StatusCode::CONFLICT,
                            "FINAL_RESCHEDULE_LIMIT",
                            "Final hanya dapat dijadwal ulang maksimal 1 kali.",
                        ));
                    }
                    t.matches[m_idx].final_rescheduled_count += 1;
                }
                if let Some(rc) = t.matches[m_idx].room_code.take() {
                    seal_room = Some(rc);
                }
                let mid = t.matches[m_idx].id.clone();
                Self::reset_downstream_matches_locked(t, &mid);
                t.matches[m_idx].status = "checkin".to_string();
                t.matches[m_idx].winner_id = None;
                t.matches[m_idx].reason_type = None;
                t.matches[m_idx].dispute = None;
                t.matches[m_idx].dispute_opened_at = None;
                t.matches[m_idx].completed_at = None;
                t.matches[m_idx].is_sealed = false;
                t.matches[m_idx].checked_in_player_ids.clear();
                t.matches[m_idx].checkin_opens_at = Some(now);
                t.matches[m_idx].scheduled_start_at = Some(now);
                t.matches[m_idx].checkin_deadline_at = Some(now + t.checkin_tolerance_secs * 1000);
                Self::append_audit(t, "DISPUTE_REMATCH", &format!("{mid}: {clean_note}"));
            }
            "close_no_champion" => {
                if let Some(rc) = t.matches[m_idx].room_code.clone() {
                    seal_room = Some(rc);
                }
                Self::finalize_match_locked(
                    t,
                    match_id.trim(),
                    None,
                    Vec::new(),
                    "TANPA_PEMENANG",
                    "",
                    FinalizeSource::Admin {
                        confirm_cascade: true,
                        note: clean_note,
                    },
                )?;
            }
            "set_result" => {
                if let Some(rc) = t.matches[m_idx].room_code.clone() {
                    seal_room = Some(rc);
                }
                Self::finalize_match_locked(
                    t,
                    match_id.trim(),
                    input.winner_id,
                    input.placements.unwrap_or_default(),
                    input.reason_type.as_deref().unwrap_or("KEPUTUSAN_ADMIN"),
                    "",
                    FinalizeSource::Admin {
                        confirm_cascade: true,
                        note: clean_note,
                    },
                )?;
            }
            _ => {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_ACTION",
                    "Aksi penyelesaian sengketa tidak dikenal.",
                ));
            }
        }

        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(AdminResolveOutput {
            tournament: dto,
            pause_room,
            seal_room,
        })
    }

    pub fn set_match_result(
        &self,
        raw_code: &str,
        match_id: &str,
        input: MatchResultInput,
        host_token: &str,
        admin_key: &str,
    ) -> Result<(PublicTournamentDto, Option<String>), TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mengesahkan atau mengoreksi hasil pertandingan.",
            ));
        }
        if !matches!(
            t.status.as_str(),
            "active" | "paused" | "dispute_window"
        ) {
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
        if t.matches[m_idx].status == "waiting" {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "MATCH_NOT_READY",
                "Pertandingan ini masih menunggu pemenang babak sebelumnya.",
            ));
        }
        let seal_room = t.matches[m_idx].room_code.clone();
        let clean_note = sanitize_field(input.note.as_deref(), "", 180);

        Self::finalize_match_locked(
            t,
            match_id.trim(),
            input.winner_id,
            input.placements.unwrap_or_default(),
            input.reason_type.as_deref().unwrap_or("KEPUTUSAN_ADMIN"),
            "",
            FinalizeSource::Admin {
                confirm_cascade: input.confirm_cascade,
                note: clean_note,
            },
        )?;

        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok((dto, seal_room))
    }

    /// Section 6.7: Mid-tournament DQ without reviving already defeated opponents.
    pub fn disqualify_participant(
        &self,
        raw_code: &str,
        participant_id: &str,
        input: Option<DisqualifyParticipantInput>,
        host_token: &str,
        admin_key: &str,
    ) -> Result<DisqualifyOutput, TournamentError> {
        let reason = sanitize_field(
            input.as_ref().and_then(|i| i.reason.as_deref()),
            "Diskualifikasi oleh panitia",
            200,
        );
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mendiskualifikasi peserta.",
            ));
        }
        let pos = t
            .participants
            .iter()
            .position(|p| p.id == participant_id.trim())
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "PARTICIPANT_NOT_FOUND",
                    "Peserta tidak ditemukan.",
                )
            })?;

        let label = participant_display(&t.participants[pos]);
        t.participants[pos].status = "dq".to_string();
        Self::append_audit(t, "DISQUALIFY_PARTICIPANT", &format!("{label}: {reason}"));

        let mut forfeit_room: Option<(String, String)> = None;
        if t.champion_id.as_deref() == Some(participant_id.trim()) && t.status == "dispute_window" {
            // Champion disqualified during dispute window -> promote runner-up (or no champion)
            if let Some(ru) = t.runner_up_id.clone() {
                let ru_valid = t
                    .participants
                    .iter()
                    .any(|p| p.id == ru && p.status != "dq" && p.status != "withdrawn");
                if ru_valid {
                    t.champion_id = Some(ru.clone());
                    t.runner_up_id = None;
                    t.payout.active_claimant_id = Some(ru.clone());
                    if let Some(rp) = t.participants.iter_mut().find(|p| p.id == ru) {
                        rp.status = "champion".to_string();
                    }
                } else {
                    t.champion_id = None;
                    t.no_champion = true;
                    t.status = "finished".to_string();
                    t.finished_at = Some(now_ms());
                }
            } else {
                t.champion_id = None;
                t.no_champion = true;
                t.status = "finished".to_string();
                t.finished_at = Some(now_ms());
            }
        } else if matches!(
            t.status.as_str(),
            "bracket_published" | "active" | "paused"
        ) {
            forfeit_room = Self::apply_participant_forfeit_locked(
                t,
                participant_id.trim(),
                "LAWAN_DISKUALIFIKASI",
            )?;
        }

        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(DisqualifyOutput {
            tournament: dto,
            forfeit_room,
        })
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mengirim tautan klaim hadiah.",
            ));
        }
        if t.no_champion {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "NO_CHAMPION",
                "Turnamen selesai tanpa juara; tidak ada hadiah yang dicairkan.",
            ));
        }
        let claimant_id = t
            .payout
            .active_claimant_id
            .clone()
            .or_else(|| t.champion_id.clone())
            .ok_or_else(|| {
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
            .find(|p| p.id == claimant_id)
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
        let deadline = t
            .payout
            .claim_deadline_at
            .unwrap_or(now + CLAIM_DEADLINE_MS);
        t.status = "payout_pending".to_string();
        t.payout.status = "claim_sent".to_string();
        t.payout.active_claimant_id = Some(claimant_id);
        t.payout.claim_deadline_at = Some(deadline);
        t.payout.claim_token_hash = Some(sha256_hex(&claim_token));
        t.payout.claim_expires_at = Some((now + CLAIM_LINK_EXPIRY_MS).min(deadline));

        let d_name = participant_display(&champ);
        let f_name = if champ.full_name.is_empty() {
            d_name.clone()
        } else {
            champ.full_name.clone()
        };
        Self::append_audit(t, "SEND_WINNER_CLAIM", &format!("Dikirim ke {d_name}"));
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        let out = SendClaimOutput {
            tournament: dto,
            email_to: if champ.email.is_empty() { None } else { Some(champ.email) },
            full_name: f_name,
            tournament_title: t.title.clone(),
            tournament_code: t.code.clone(),
            prize: t.prize.clone(),
            claim_token,
        };
        self.persist_locked(&guard);
        Ok(out)
    }

    /// Section 8.4: Winner requests new 72h claim link before day 7 (does NOT extend 7-day limit).
    pub fn resend_winner_claim(
        &self,
        raw_code: &str,
        player_token: &str,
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
        let (_, viewer_pid) = self.resolve_viewer(t, "", player_token, "");
        let claimant_id = t
            .payout
            .active_claimant_id
            .clone()
            .or_else(|| t.champion_id.clone());
        if viewer_pid.is_none() || viewer_pid != claimant_id {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya pemenang aktif yang dapat meminta ulang tautan klaim.",
            ));
        }
        let now = now_ms();
        let Some(deadline) = t.payout.claim_deadline_at else {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "CLAIM_NOT_STARTED",
                "Tautan klaim belum diterbitkan panitia.",
            ));
        };
        if now > deadline {
            return Err(TournamentError::new(
                StatusCode::GONE,
                "CLAIM_DEADLINE_PASSED",
                "Batas waktu klaim 7 hari sudah berakhir.",
            ));
        }
        let cid = claimant_id.unwrap();
        let champ = t
            .participants
            .iter()
            .find(|p| p.id == cid)
            .cloned()
            .ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "CHAMPION_NOT_FOUND",
                    "Data pemenang tidak ditemukan.",
                )
            })?;

        let claim_token = Uuid::new_v4().simple().to_string();
        t.payout.claim_token_hash = Some(sha256_hex(&claim_token));
        t.payout.claim_expires_at = Some((now + CLAIM_LINK_EXPIRY_MS).min(deadline));
        Self::append_audit(t, "RESEND_WINNER_CLAIM", "Tautan klaim baru diterbitkan (batas 7 hari tetap)");
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, false, Some(&cid));
        let f_name = if champ.full_name.is_empty() {
            participant_display(&champ)
        } else {
            champ.full_name.clone()
        };
        let out = SendClaimOutput {
            tournament: dto,
            email_to: if champ.email.is_empty() { None } else { Some(champ.email) },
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
    ) -> Result<SubmitPayoutOutput, TournamentError> {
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
        if t.payout.status == "correction_requested" {
            if t.payout.correction_deadline_at.is_some_and(|exp| exp < now) {
                return Err(TournamentError::new(
                    StatusCode::GONE,
                    "CORRECTION_EXPIRED",
                    "Batas waktu koreksi data 3 hari sudah berakhir.",
                ));
            }
        } else {
            if t.payout.claim_deadline_at.is_some_and(|dl| dl < now) {
                return Err(TournamentError::new(
                    StatusCode::GONE,
                    "CLAIM_DEADLINE_PASSED",
                    "Batas klaim hadiah 7 hari sudah berakhir.",
                ));
            }
            if t.payout.claim_expires_at.is_some_and(|exp| exp < now) {
                return Err(TournamentError::new(
                    StatusCode::GONE,
                    "CLAIM_EXPIRED",
                    "Tautan klaim hadiah sudah kedaluwarsa (72 jam). Gunakan Kirim Ulang Tautan Klaim.",
                ));
            }
        }

        let method = match input.method_type.trim() {
            "bank" => "bank".to_string(),
            "digital_bank" => "digital_bank".to_string(),
            _ => "ewallet".to_string(),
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

        if provider.chars().count() < 2 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_PROVIDER",
                "Pilih nama e-wallet atau bank tujuan.",
            ));
        }
        if method == "ewallet" {
            if !is_valid_indonesian_phone_digits(&acc_num) {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_EWALLET",
                    "Nomor e-wallet harus nomor ponsel valid (08... / 628..., 10-14 digit) dan bukan angka asal.",
                ));
            }
        } else {
            let (min_len, max_len) = bank_digit_bounds(&provider);
            if !(min_len..=max_len).contains(&acc_num.len()) {
                let msg = if min_len == max_len {
                    format!("Nomor rekening {provider} harus tepat {min_len} digit.")
                } else {
                    format!("Nomor rekening {provider} harus {min_len} hingga {max_len} digit.")
                };
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_BANK_ACCOUNT",
                    msg,
                ));
            }
            if has_spam_digit_pattern(&acc_num, true) {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "INVALID_BANK_ACCOUNT",
                    "Nomor rekening tidak valid (terdeteksi pola angka berulang atau berurutan).",
                ));
            }
        }
        if acc_name.chars().count() < 3 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_ACCOUNT_NAME",
                "Masukkan nama pemilik rekening/e-wallet.",
            ));
        }

        if input.is_guardian_account {
            let g_name = sanitize_field(input.guardian_name.as_deref(), "", 60);
            let g_rel = sanitize_field(input.guardian_relation.as_deref(), "", 32);
            if g_name.chars().count() < 3 || g_rel.is_empty() || !input.guardian_consent {
                return Err(TournamentError::new(
                    StatusCode::BAD_REQUEST,
                    "GUARDIAN_INFO_REQUIRED",
                    "Data rekening wali (<18 tahun) memerlukan nama wali, hubungan, dan persetujuan wali.",
                ));
            }
            t.payout.is_guardian_account = true;
            t.payout.guardian_name = Some(g_name);
            t.payout.guardian_relation = Some(g_rel);
            t.payout.guardian_consent = true;
        } else {
            t.payout.is_guardian_account = false;
            t.payout.guardian_name = None;
            t.payout.guardian_relation = None;
            t.payout.guardian_consent = false;
        }

        let claimant_id = t
            .payout
            .active_claimant_id
            .clone()
            .or_else(|| t.champion_id.clone());
        let champ_full = claimant_id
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
        let name_matches =
            !champ_full.is_empty() && acc_name.eq_ignore_ascii_case(champ_full.trim());
        let masked = mask_account_number(&acc_num);
        let encrypted = self.encrypt_secret(&acc_num);
        let acc_hash = sha256_hex(&acc_num);
        if !t.payout_account_hashes.contains(&acc_hash) {
            t.payout_account_hashes.push(acc_hash.clone());
        }

        let already_has_feedback = claimant_id
            .as_deref()
            .is_some_and(|cid| Self::has_winner_feedback_for_participant(t, cid));
        let is_exempted = t.payout.feedback_status == "exempted";
        let next_fb_status = if already_has_feedback {
            "submitted".to_string()
        } else if is_exempted {
            "exempted".to_string()
        } else {
            "pending".to_string()
        };
        let needs_feedback = t.feedback_required && !already_has_feedback && !is_exempted;
        let next_status = if needs_feedback {
            "payout_submitted".to_string()
        } else {
            "claim_complete".to_string()
        };

        t.payout.status = next_status;
        t.payout.feedback_status = next_fb_status;
        t.payout.method_type = Some(method);
        t.payout.provider_name = Some(provider.clone());
        t.payout.account_masked = Some(masked.clone());
        t.payout.account_encrypted = Some(encrypted);
        t.payout.account_hash = Some(acc_hash);
        t.payout.account_name = Some(acc_name);
        t.payout.name_matches = Some(name_matches);
        t.payout.correction_reason.clear();
        t.payout.correction_deadline_at = None;
        t.payout.submitted_at = Some(now);
        Self::append_audit(
            t,
            "WINNER_SUBMITTED_PAYOUT",
            &format!(
                "{provider} {masked} (cocok nama: {}, wali: {})",
                if name_matches { "YA" } else { "TIDAK" },
                if t.payout.is_guardian_account { "YA" } else { "TIDAK" }
            ),
        );
        Self::bump_version(t);
        let viewer_feedback =
            Self::build_viewer_feedback(t, claimant_id.as_deref(), true);
        let dto = Self::serialize_tournament(t, false, claimant_id.as_deref());
        self.persist_locked(&guard);
        Ok(SubmitPayoutOutput {
            next_step: if needs_feedback {
                "feedback".to_string()
            } else {
                "complete".to_string()
            },
            viewer_feedback,
            tournament: dto,
        })
    }

    pub fn request_payout_correction(
        &self,
        raw_code: &str,
        input: RequestCorrectionInput,
        host_token: &str,
        admin_key: &str,
    ) -> Result<(PublicTournamentDto, Option<(String, String, String, String)>), TournamentError> {
        let clean_reason = sanitize_field(Some(&input.reason), "", 200);
        if clean_reason.chars().count() < 4 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_REASON",
                "Tuliskan alasan permintaan koreksi data rekening.",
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat meminta koreksi data pencairan.",
            ));
        }

        let now = now_ms();
        t.payout.status = "correction_requested".to_string();
        t.payout.correction_reason = clean_reason.clone();
        t.payout.correction_deadline_at = Some(now + CORRECTION_DEADLINE_MS);
        Self::append_audit(t, "PAYOUT_CORRECTION_REQUESTED", &clean_reason);
        Self::bump_version(t);

        let claimant_id = t
            .payout
            .active_claimant_id
            .clone()
            .or_else(|| t.champion_id.clone());
        let notice = claimant_id
            .as_ref()
            .and_then(|cid| t.participants.iter().find(|p| &p.id == cid))
            .filter(|p| !p.email.is_empty())
            .map(|p| {
                (
                    p.email.clone(),
                    participant_display(p),
                    t.title.clone(),
                    format!("Panitia meminta koreksi data rekening pencairan hadiah ({clean_reason}). Batas koreksi 3 hari."),
                )
            });

        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok((dto, notice))
    }

    pub fn forfeit_payout_to_runner_up(
        &self,
        raw_code: &str,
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat mengalihkan atau menghanguskan hak klaim.",
            ));
        }

        let now = now_ms();
        if !t.payout.transferred_to_runner_up {
            if let Some(ru) = t.runner_up_id.clone() {
                let ru_has_fb = Self::has_winner_feedback_for_participant(t, &ru);
                t.payout.transferred_to_runner_up = true;
                t.payout.active_claimant_id = Some(ru);
                t.payout.status = "unpaid".to_string();
                t.payout.feedback_status = if ru_has_fb {
                    "submitted".to_string()
                } else {
                    "pending".to_string()
                };
                t.payout.feedback_exempt_reason.clear();
                t.payout.feedback_exempted_at = None;
                t.payout.feedback_reminders_sent.clear();
                t.payout.claim_token_hash = None;
                t.payout.claim_expires_at = None;
                t.payout.claim_deadline_at = None;
                t.payout.correction_deadline_at = None;
                t.payout.correction_reason.clear();
                t.payout.account_masked = None;
                t.payout.account_encrypted = None;
                t.payout.account_name = None;
                t.payout.name_matches = None;
                Self::append_audit(
                    t,
                    "PAYOUT_TRANSFERRED_RUNNER_UP",
                    "Hak klaim hadiah dialihkan 1 kali ke runner-up.",
                );
                Self::bump_version(t);
                let dto = Self::serialize_tournament(t, true, None);
                self.persist_locked(&guard);
                return Ok(dto);
            }
        }

        t.payout.status = "forfeited".to_string();
        t.status = "finished".to_string();
        t.finished_at = Some(now);
        Self::append_audit(t, "PAYOUT_FORFEITED", "Hak klaim hadiah hangus");
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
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
        let dup_flag = {
            let t_ro = guard.get(&code).ok_or_else(|| {
                TournamentError::new(
                    StatusCode::NOT_FOUND,
                    "TOURNAMENT_NOT_FOUND",
                    "Turnamen tidak ditemukan.",
                )
            })?;
            t_ro.payout.account_hash.as_ref().is_some_and(|ah| {
                guard
                    .values()
                    .filter(|other| other.code != t_ro.code)
                    .any(|other| other.payout_account_hashes.contains(ah))
            })
        };
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat membuka data pencairan hadiah.",
            ));
        }

        let claimant_id = t
            .payout
            .active_claimant_id
            .clone()
            .or_else(|| t.champion_id.clone());
        let champ = claimant_id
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
            .map(participant_display)
            .unwrap_or_else(|| "-".to_string());
        Self::append_audit(
            t,
            "VIEW_PAYOUT_DATA",
            &format!("Admin membuka data pencairan {champ_display}"),
        );
        t.updated_at = now_ms();

        let detail = AdminPayoutDetailDto {
            status: t.payout.status.clone(),
            feedback_required: t.feedback_required,
            feedback_status: if t.payout.feedback_status.is_empty() {
                "pending".to_string()
            } else {
                t.payout.feedback_status.clone()
            },
            feedback_exempt_reason: t.payout.feedback_exempt_reason.clone(),
            ready_to_pay: Self::compute_payout_ready_to_pay(t),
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
            duplicate_account_flag: dup_flag,
            is_guardian_account: t.payout.is_guardian_account,
            guardian_name: t.payout.guardian_name.clone(),
            guardian_relation: t.payout.guardian_relation.clone(),
            guardian_consent: t.payout.guardian_consent,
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat menandai hadiah sudah dibayar.",
            ));
        }
        if t.champion_id.is_none() || t.no_champion {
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
        Self::bump_version(t);

        let claimant_id = t
            .payout
            .active_claimant_id
            .clone()
            .or_else(|| t.champion_id.clone());
        let champ = claimant_id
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

    pub fn resolve_claim_auth(
        &self,
        raw_code: &str,
        claim_token: &str,
        player_token: &str,
    ) -> Result<ClaimAuthContext, TournamentError> {
        let code = normalize_code(raw_code);
        let guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if t.no_champion {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "NO_CHAMPION",
                "Turnamen selesai tanpa juara.",
            ));
        }
        let Some(claimant_id) = t
            .payout
            .active_claimant_id
            .clone()
            .or_else(|| t.champion_id.clone())
        else {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "NO_CHAMPION",
                "Belum ada pemenang yang ditetapkan.",
            ));
        };
        let Some(claimant) = t.participants.iter().find(|p| p.id == claimant_id) else {
            return Err(TournamentError::new(
                StatusCode::NOT_FOUND,
                "CHAMPION_NOT_FOUND",
                "Data pemenang tidak ditemukan.",
            ));
        };

        let (_, viewer_pid) = self.resolve_viewer(t, "", player_token, "");
        let clean_claim = claim_token.trim();
        let has_valid_claim = !clean_claim.is_empty()
            && t.payout
                .claim_token_hash
                .as_deref()
                .is_some_and(|exp| timing_safe_eq(exp, &sha256_hex(clean_claim)));
        let is_claimant_player = viewer_pid.as_deref() == Some(claimant_id.as_str());

        if !has_valid_claim && !is_claimant_player {
            return Err(TournamentError::new(
                StatusCode::FORBIDDEN,
                "FORBIDDEN_CLAIM_FEEDBACK",
                "Hanya pemenang sah turnamen ini yang dapat mengirim masukan klaim hadiah.",
            ));
        }

        if has_valid_claim {
            let now = now_ms();
            if t.payout.status == "correction_requested" {
                if t.payout.correction_deadline_at.is_some_and(|dl| dl < now) {
                    return Err(TournamentError::new(
                        StatusCode::GONE,
                        "CORRECTION_EXPIRED",
                        "Batas waktu koreksi data 3 hari sudah berakhir.",
                    ));
                }
            } else {
                if t.payout.claim_deadline_at.is_some_and(|dl| dl < now) {
                    return Err(TournamentError::new(
                        StatusCode::GONE,
                        "CLAIM_DEADLINE_PASSED",
                        "Batas klaim hadiah 7 hari sudah berakhir.",
                    ));
                }
                if t.payout.claim_expires_at.is_some_and(|exp| exp < now)
                    && t.payout.submitted_at.is_none()
                {
                    return Err(TournamentError::new(
                        StatusCode::GONE,
                        "CLAIM_EXPIRED",
                        "Tautan klaim hadiah sudah kedaluwarsa.",
                    ));
                }
            }
        } else if t.payout.submitted_at.is_none() {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "PAYOUT_NOT_SUBMITTED",
                "Simpan data pencairan hadiah (Langkah 1) terlebih dahulu.",
            ));
        }

        Ok(ClaimAuthContext {
            tournament_code: t.code.clone(),
            game_name: game_display_name(&t.game_id)
                .unwrap_or(&t.game_id)
                .to_string(),
            participant_id: claimant_id,
            display_name: participant_display(claimant),
            claim_kind: if t.payout.transferred_to_runner_up {
                "runner_up_transfer".to_string()
            } else {
                "winner_original".to_string()
            },
        })
    }

    pub fn mark_winner_feedback_submitted(
        &self,
        raw_code: &str,
        participant_id: &str,
        feedback_id: &str,
        claim_kind: &str,
    ) -> Result<(Option<ViewerFeedbackDto>, PublicTournamentDto), TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        if !t
            .participant_feedback_log
            .iter()
            .any(|e| e.feedback_id == feedback_id)
        {
            t.participant_feedback_log.push(ParticipantFeedbackLogEntry {
                feedback_id: feedback_id.to_string(),
                participant_id: participant_id.to_string(),
                source_type: "winner_claim".to_string(),
                claim_kind: Some(claim_kind.to_string()),
                match_id: None,
                created_at: now_ms(),
            });
        }
        let claimant_id = t
            .payout
            .active_claimant_id
            .as_deref()
            .or(t.champion_id.as_deref());
        if claimant_id == Some(participant_id) {
            t.payout.feedback_status = "submitted".to_string();
            if matches!(
                t.payout.status.as_str(),
                "payout_submitted" | "submitted" | "claim_sent"
            ) && t.payout.account_encrypted.is_some()
            {
                t.payout.status = "claim_complete".to_string();
            }
        }
        Self::append_audit(
            t,
            "WINNER_SUBMITTED_FEEDBACK",
            &format!("Masukan pemenang ({claim_kind})"),
        );
        Self::bump_version(t);
        let vf = Self::build_viewer_feedback(t, Some(participant_id), true);
        let dto = Self::serialize_tournament(t, false, Some(participant_id));
        self.persist_locked(&guard);
        Ok((vf, dto))
    }

    pub fn exempt_winner_feedback(
        &self,
        raw_code: &str,
        reason: &str,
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat membebaskan masukan pemenang.",
            ));
        }
        let clean_reason = sanitize_field(Some(reason), "", 200);
        if clean_reason.chars().count() < 4 {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_REASON",
                "Tuliskan alasan pembebasan masukan minimal 4 karakter.",
            ));
        }
        t.payout.feedback_status = "exempted".to_string();
        t.payout.feedback_exempt_reason = clean_reason.clone();
        t.payout.feedback_exempted_at = Some(now_ms());
        if matches!(t.payout.status.as_str(), "payout_submitted" | "submitted")
            && t.payout.account_encrypted.is_some()
        {
            t.payout.status = "claim_complete".to_string();
        }
        Self::append_audit(t, "PAYOUT_FEEDBACK_EXEMPTED", &clean_reason);
        Self::bump_version(t);
        let dto = Self::serialize_tournament(t, true, None);
        self.persist_locked(&guard);
        Ok(dto)
    }

    pub fn resolve_participant_auth(
        &self,
        raw_code: &str,
        player_token: &str,
        host_token: &str,
        admin_key: &str,
        allow_host: bool,
    ) -> Result<ParticipantAuthContext, TournamentError> {
        let code = normalize_code(raw_code);
        let guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        let (is_host, viewer_pid) = self.resolve_viewer(t, host_token, player_token, admin_key);
        if let Some(pid) = viewer_pid {
            if let Some(p) = t.participants.iter().find(|item| item.id == pid) {
                return Ok(ParticipantAuthContext {
                    tournament_code: t.code.clone(),
                    game_name: game_display_name(&t.game_id)
                        .unwrap_or(&t.game_id)
                        .to_string(),
                    participant_id: p.id.clone(),
                    display_name: participant_display(p),
                });
            }
        }
        if allow_host && is_host {
            return Ok(ParticipantAuthContext {
                tournament_code: t.code.clone(),
                game_name: game_display_name(&t.game_id)
                    .unwrap_or(&t.game_id)
                    .to_string(),
                participant_id: "host".to_string(),
                display_name: if t.host_name.is_empty() {
                    "Panitia".to_string()
                } else {
                    t.host_name.clone()
                },
            });
        }
        Err(TournamentError::new(
            StatusCode::FORBIDDEN,
            "PARTICIPANT_AUTH_REQUIRED",
            "Hanya peserta terverifikasi turnamen ini yang dapat mengirim masukan.",
        ))
    }

    pub fn record_participant_feedback(
        &self,
        raw_code: &str,
        participant_id: &str,
        source_type: &str,
        match_id: Option<&str>,
        feedback_id: &str,
    ) -> Option<ViewerFeedbackDto> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code)?;
        if !t
            .participant_feedback_log
            .iter()
            .any(|e| e.feedback_id == feedback_id)
        {
            t.participant_feedback_log.push(ParticipantFeedbackLogEntry {
                feedback_id: feedback_id.to_string(),
                participant_id: participant_id.to_string(),
                source_type: source_type.to_string(),
                claim_kind: None,
                match_id: match_id.map(|m| m.to_string()),
                created_at: now_ms(),
            });
        }
        t.updated_at = now_ms();
        let vf = Self::build_viewer_feedback(t, Some(participant_id), false);
        self.persist_locked(&guard);
        vf
    }

    pub fn validate_survey_token(
        &self,
        raw_code: &str,
        raw_token: &str,
    ) -> Result<SurveyTokenInfo, TournamentError> {
        let code = normalize_code(raw_code);
        let guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        let token = raw_token.trim();
        if token.is_empty() {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_SURVEY_TOKEN",
                "Token survei tidak valid.",
            ));
        }
        let token_hash = sha256_hex(token);
        let Some(found) = t
            .survey_tokens
            .iter()
            .find(|st| timing_safe_eq(&st.token_hash, &token_hash))
        else {
            return Err(TournamentError::new(
                StatusCode::NOT_FOUND,
                "INVALID_SURVEY_TOKEN",
                "Tautan survei tidak ditemukan atau tidak valid.",
            ));
        };
        if found.used_at.is_some() {
            return Err(TournamentError::new(
                StatusCode::CONFLICT,
                "SURVEY_ALREADY_USED",
                "Survei untuk tautan ini sudah pernah diisi. Terima kasih!",
            ));
        }
        Ok(SurveyTokenInfo {
            tournament_code: t.code.clone(),
            tournament_title: t.title.clone(),
            game_name: game_display_name(&t.game_id)
                .unwrap_or(&t.game_id)
                .to_string(),
            participant_id: found.participant_id.clone(),
            display_name: found.display_name.clone(),
        })
    }

    pub fn consume_survey_token(
        &self,
        raw_code: &str,
        raw_token: &str,
        feedback_id: &str,
    ) -> Result<(), TournamentError> {
        let code = normalize_code(raw_code);
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        let t = guard.get_mut(&code).ok_or_else(|| {
            TournamentError::new(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_NOT_FOUND",
                "Turnamen tidak ditemukan.",
            )
        })?;
        let token_hash = sha256_hex(raw_token.trim());
        let Some(pos) = t
            .survey_tokens
            .iter()
            .position(|st| timing_safe_eq(&st.token_hash, &token_hash))
        else {
            return Err(TournamentError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_SURVEY_TOKEN",
                "Tautan survei tidak valid.",
            ));
        };
        let now = now_ms();
        if t.survey_tokens[pos].used_at.is_none() {
            t.survey_tokens[pos].used_at = Some(now);
        }
        let pid = t.survey_tokens[pos].participant_id.clone();
        if !t
            .participant_feedback_log
            .iter()
            .any(|e| e.feedback_id == feedback_id)
        {
            t.participant_feedback_log.push(ParticipantFeedbackLogEntry {
                feedback_id: feedback_id.to_string(),
                participant_id: pid,
                source_type: "participant_survey".to_string(),
                claim_kind: None,
                match_id: None,
                created_at: now,
            });
        }
        t.updated_at = now;
        self.persist_locked(&guard);
        Ok(())
    }

    pub fn anonymize_participant_data(
        &self,
        raw_code: &str,
        participant_id: &str,
        feedback_store: &FeedbackStore,
    ) -> usize {
        let code = normalize_code(raw_code);
        let count = feedback_store.anonymize_participant(participant_id, Some(&code));
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(t) = guard.get_mut(&code) {
            for st in &mut t.survey_tokens {
                if st.participant_id == participant_id {
                    st.display_name = "Peserta Dihapus".to_string();
                }
            }
            self.persist_locked(&guard);
        }
        count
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
        if !self.is_authorized_host(t, host_token, admin_key) {
            return Err(TournamentError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Hanya Panitia yang dapat menghapus turnamen.",
            ));
        }
        guard.remove(&code);
        self.persist_locked(&guard);
        Ok(())
    }

    /// Periodic background tick: opens due check-ins, spawns synchronized rooms,
    /// enforces check-in no-show tolerances, closes 24h final double-no-shows,
    /// and transitions expired dispute windows.
    pub fn tick_timers(&self) -> TickActions {
        let now = now_ms();
        let mut rooms_to_spawn = Vec::new();
        let mut feedback_reminders_to_send = Vec::new();
        let mut surveys_to_send = Vec::new();
        let mut changed = false;
        let mut guard = self.tournaments.lock().unwrap_or_else(|e| e.into_inner());

        for t in guard.values_mut() {
            if !t.pending_survey_emails.is_empty() {
                surveys_to_send.append(&mut t.pending_survey_emails);
            }
            if t.status == "paused" || t.status == "finished" || t.status == "cancelled" {
                continue;
            }
            let before_count = t.pending_registrations.len();
            Self::prune_pending(t);
            if t.pending_registrations.len() != before_count {
                changed = true;
            }

            if t.status == "dispute_window"
                && t.dispute_window_ends_at.is_some_and(|end| now >= end)
                && !t.matches.iter().any(|m| m.status == "disputed")
            {
                t.status = "payout_pending".to_string();
                Self::append_audit(t, "DISPUTE_WINDOW_CLOSED", "Masa sanggahan selesai tanpa sengketa terbuka");
                Self::bump_version(t);
                changed = true;
            }

            if t.feedback_required
                && matches!(t.payout.status.as_str(), "payout_submitted" | "submitted")
                && t.payout.feedback_status == "pending"
            {
                if let Some(sub_at) = t.payout.submitted_at {
                    let claimant_id = t
                        .payout
                        .active_claimant_id
                        .clone()
                        .or_else(|| t.champion_id.clone());
                    let champ = claimant_id
                        .as_deref()
                        .and_then(|cid| t.participants.iter().find(|p| p.id == cid))
                        .cloned();
                    for hrs in WINNER_FEEDBACK_REMINDER_HOURS {
                        let threshold_ms = hrs * ONE_HOUR_MS;
                        if now.saturating_sub(sub_at) >= threshold_ms
                            && !t.payout.feedback_reminders_sent.contains(&hrs)
                        {
                            t.payout.feedback_reminders_sent.push(hrs);
                            Self::append_audit(
                                t,
                                "WINNER_FEEDBACK_REMINDER",
                                &format!("Pengingat masukan juara ({hrs} jam)"),
                            );
                            changed = true;
                            if let Some(ref c) = champ {
                                if !c.email.is_empty() {
                                    feedback_reminders_to_send.push(FeedbackReminderTarget {
                                        email_to: c.email.clone(),
                                        full_name: if c.full_name.is_empty() {
                                            participant_display(c)
                                        } else {
                                            c.full_name.clone()
                                        },
                                        tournament_title: t.title.clone(),
                                        tournament_code: t.code.clone(),
                                        hours_elapsed: hrs,
                                    });
                                }
                            }
                        }
                    }
                }
            }

            if t.status != "active" {
                continue;
            }

            let match_ids: Vec<String> = t.matches.iter().map(|m| m.id.clone()).collect();
            for mid in match_ids {
                let Some(idx) = t.matches.iter().position(|m| m.id == mid) else {
                    continue;
                };
                if t.matches[idx].held_by_dispute_match_id.is_some() {
                    continue;
                }
                match t.matches[idx].status.as_str() {
                    "ready" => {
                        if t.matches[idx].checkin_opens_at.is_some_and(|op| now >= op) {
                            t.matches[idx].status = "checkin".to_string();
                            Self::bump_version(t);
                            changed = true;
                        }
                    }
                    "checkin" => {
                        let req: Vec<String> = t.matches[idx]
                            .player_ids
                            .iter()
                            .filter_map(|s| s.clone())
                            .collect();
                        let all_checked = !req.is_empty()
                            && req.iter().all(|p| t.matches[idx].checked_in_player_ids.contains(p));
                        if all_checked && t.matches[idx].scheduled_start_at.is_none_or(|s| now >= s) {
                            t.matches[idx].status = "playing".to_string();
                            for p_id in &req {
                                if let Some(p) = t.participants.iter_mut().find(|item| &item.id == p_id) {
                                    p.status = "playing".to_string();
                                }
                            }
                            rooms_to_spawn.push(Self::build_room_spec_for_match(t, &t.matches[idx]));
                            Self::bump_version(t);
                            changed = true;
                        } else if t.matches[idx].checkin_deadline_at.is_some_and(|dl| now >= dl) {
                            let checked = t.matches[idx].checked_in_player_ids.clone();
                            if checked.len() == 1 {
                                let winner = checked[0].clone();
                                let _ = Self::finalize_match_locked(
                                    t,
                                    &mid,
                                    Some(winner),
                                    Vec::new(),
                                    "LAWAN_TIDAK_HADIR",
                                    "",
                                    FinalizeSource::Timer,
                                );
                                Self::bump_version(t);
                                changed = true;
                            } else if checked.is_empty() {
                                let _ = Self::finalize_match_locked(
                                    t,
                                    &mid,
                                    None,
                                    Vec::new(),
                                    "TANPA_PEMENANG",
                                    "",
                                    FinalizeSource::Timer,
                                );
                                Self::bump_version(t);
                                changed = true;
                            }
                        }
                    }
                    "disputed" => {
                        let is_final = t.matches[idx].next_match_id.is_none();
                        if is_final
                            && t.matches[idx].reason_type.as_deref() == Some("TANPA_PEMENANG")
                            && t.matches[idx]
                                .dispute_opened_at
                                .is_some_and(|op| now.saturating_sub(op) >= FINAL_NOSHOW_AUTO_CLOSE_MS)
                        {
                            let _ = Self::finalize_match_locked(
                                t,
                                &mid,
                                None,
                                Vec::new(),
                                "TANPA_PEMENANG",
                                "",
                                FinalizeSource::Admin {
                                    confirm_cascade: true,
                                    note: "Ditutup otomatis 24 jam tanpa juara".to_string(),
                                },
                            );
                            Self::bump_version(t);
                            changed = true;
                        }
                    }
                    _ => {}
                }
            }
        }

        if changed {
            self.persist_locked(&guard);
        }
        TickActions {
            rooms_to_spawn,
            feedback_reminders_to_send,
            surveys_to_send,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_store() -> (TournamentStore, PathBuf) {
        let tmp = std::env::temp_dir().join(format!("mm_trn_r3_{}.json", Uuid::new_v4().simple()));
        let store = TournamentStore::new(
            tmp.clone(),
            Some("kunci_admin_tes".to_string()),
            Some("kunci_enkripsi_tes".to_string()),
        );
        (store, tmp)
    }

    #[test]
    fn reads_node_aes_gcm_payouts_and_authenticates_new_writes() {
        let (store, _) = make_store();
        let node_fixture = "BwcHBwcHBwcHBwcH:TmC1ANjKtWvvu2yvIjjn2A==:Ux2YZ4CNI57x3g==";
        assert_eq!(store.decrypt_secret(node_fixture), "1234567890");
        let encoded = store.encrypt_secret("0123456789");
        assert_eq!(store.decrypt_secret(&encoded), "0123456789");
        let (nonce, rest) = encoded.split_once(':').unwrap();
        let (_, ciphertext) = rest.split_once(':').unwrap();
        let bad_tag = STANDARD.encode([0u8; 16]);
        assert_eq!(store.decrypt_secret(&format!("{nonce}:{bad_tag}:{ciphertext}")), "");
    }

    #[test]
    fn rev3_bracket_real_matches_no_bye_cards_n2_to_16() {
        let (store, tmp) = make_store();
        for n in 2..=16usize {
            let created = store
                .create_tournament(CreateTournamentInput {
                    title: Some(format!("Bracket {n}")),
                    host_name: Some("Panitia".to_string()),
                    game_id: Some("catur".to_string()),
                    format: Some("bracket".to_string()),
                    min_players: Some(2),
                    max_players: Some(16),
                    table_size: None,
                    total_rounds: None,
                    schedule_text: None,
                    schedule_mode: Some("auto_advance".to_string()),
                    checkin_delay_secs: Some(0),
                    checkin_tolerance_secs: Some(600),
                    chess_format: Some("bo3_semi_final".to_string()),
                    chess_time_control: Some("10+5".to_string()),
                    prize: Some("Rp 10.000".to_string()),
                    prize_source: None,
                    prize_ready: Some(true),
                    dispute_window_hours: Some(0),
                    feedback_required: None,
                    rules: None,
                    visibility: Some("public".to_string()),
                })
                .unwrap();

            for i in 1..=n {
                store
                    .join_tournament(
                        &created.code,
                        JoinTournamentInput {
                            name: format!("Pemain{i}"),
                            full_name: None,
                            email: None,
                            contact: None,
                        },
                        &created.host_token,
                        "",
                    )
                    .unwrap();
            }

            // Out-of-order start must fail (T20)
            assert!(store
                .start_tournament(&created.code, None, &created.host_token, "")
                .is_err());

            store
                .close_registration(&created.code, &created.host_token, "")
                .unwrap();
            let draft = store
                .draw_bracket(&created.code, None, &created.host_token, "")
                .unwrap();
            assert_eq!(draft.matches.len(), n - 1, "N={n}: total matches must equal N-1");
            for m in &draft.matches {
                assert_ne!(m.reason_type.as_deref(), Some("bye"));
            }

            // Draft must be hidden from public view (T1)
            let pub_draft = store.get_tournament(&created.code, "", "", "").unwrap();
            assert!(pub_draft.tournament.matches.is_empty());

            store
                .publish_bracket(&created.code, &created.host_token, "")
                .unwrap();
            let started = store
                .start_tournament(&created.code, None, &created.host_token, "")
                .unwrap();
            assert_eq!(started.tournament.status, "active");

            // Play every match via finalize_match_from_room
            let mut guard_loop = 0;
            loop {
                guard_loop += 1;
                assert!(guard_loop < 40);
                let cur = store
                    .get_tournament(&created.code, &created.host_token, "", "")
                    .unwrap()
                    .tournament;
                if cur.status != "active" {
                    assert_eq!(cur.status, "payout_pending");
                    assert!(cur.champion_id.is_some());
                    break;
                }
                let next_m = cur
                    .matches
                    .iter()
                    .find(|m| m.status == "checkin" || m.status == "ready")
                    .expect("expected active match");
                let winner = next_m.player_ids[0].clone().unwrap();
                store
                    .finalize_match_from_room(
                        &created.code,
                        &next_m.id,
                        Some(winner),
                        Vec::new(),
                        "MENANG_BIASA",
                        "1-0",
                    )
                    .unwrap();
            }
        }
        let _ = fs::remove_file(tmp);
    }

    #[test]
    fn rev3_admin_is_never_participant_and_unique_default_names() {
        let (store, tmp) = make_store();
        let created = store
            .create_tournament(CreateTournamentInput {
                title: Some("Tes Identitas".to_string()),
                host_name: Some("Admin".to_string()),
                game_id: Some("catur".to_string()),
                format: None,
                min_players: Some(2),
                max_players: Some(2),
                table_size: None,
                total_rounds: None,
                schedule_text: None,
                schedule_mode: None,
                checkin_delay_secs: None,
                checkin_tolerance_secs: None,
                chess_format: None,
                chess_time_control: None,
                prize: None,
                prize_source: None,
                prize_ready: None,
                dispute_window_hours: Some(0),
                feedback_required: None,
                rules: None,
                visibility: None,
            })
            .unwrap();

        let admin_view = store
            .get_tournament(&created.code, "", "", "kunci_admin_tes")
            .unwrap();
        assert!(admin_view.is_host);
        assert!(admin_view.viewer_participant_id.is_none());

        // Default display name auto-variation (T34)
        let r1 = store
            .request_registration_otp(
                &created.code,
                RequestOtpInput {
                    full_name: "Rifki Hidayat".to_string(),
                    display_name: None,
                    email: "r1@gmail.com".to_string(),
                    whatsapp: None,
                    age_confirmed: true,
                    rules_accepted: true,
                    feedback_accepted: true,
                },
                "1.1.1.1",
            )
            .unwrap();
        let v1 = store
            .verify_registration_otp(
                &created.code,
                VerifyOtpInput {
                    pending_id: r1.pending_id,
                    otp: r1.otp_plain,
                },
            )
            .unwrap();
        assert_eq!(v1.display_name, "Rifki H.");

        let r2 = store
            .request_registration_otp(
                &created.code,
                RequestOtpInput {
                    full_name: "Rifki Hakim".to_string(),
                    display_name: None,
                    email: "r2@gmail.com".to_string(),
                    whatsapp: None,
                    age_confirmed: true,
                    rules_accepted: true,
                    feedback_accepted: true,
                },
                "1.1.1.2",
            )
            .unwrap();
        let v2 = store
            .verify_registration_otp(
                &created.code,
                VerifyOtpInput {
                    pending_id: r2.pending_id,
                    otp: r2.otp_plain,
                },
            )
            .unwrap();
        assert_eq!(v2.display_name, "Rifki Ha.");

        // Waitlist when full + auto-promotion on withdrawal (T33)
        let r3 = store
            .request_registration_otp(
                &created.code,
                RequestOtpInput {
                    full_name: "Jajang Nurjaman".to_string(),
                    display_name: None,
                    email: "jajang@gmail.com".to_string(),
                    whatsapp: None,
                    age_confirmed: true,
                    rules_accepted: true,
                    feedback_accepted: true,
                },
                "1.1.1.3",
            )
            .unwrap();
        assert!(r3.is_waitlist);
        let v3 = store
            .verify_registration_otp(
                &created.code,
                VerifyOtpInput {
                    pending_id: r3.pending_id,
                    otp: r3.otp_plain,
                },
            )
            .unwrap();
        assert!(v3.waitlisted);
        assert_eq!(v3.waitlist_position, Some(1));

        let left = store
            .leave_tournament(&created.code, None, "", &v1.player_token, "")
            .unwrap();
        assert!(left.promoted_email.is_some());
        assert_eq!(left.tournament.participant_count, 2);
        assert_eq!(left.tournament.waitlist_count, 0);

        let _ = fs::remove_file(tmp);
    }
}
