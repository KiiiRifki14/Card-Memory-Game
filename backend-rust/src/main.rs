mod chat;
mod config;
mod email;
mod feedback;
mod games;
mod protocol;
mod room;
mod tournament;
mod ws;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, DefaultBodyLimit, Path, Query, Request, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::json;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::ServeDir;
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

use crate::config::AppConfig;
use crate::feedback::{
    sanitize_tech_context, validate_post_match_feedback, validate_problem_report,
    validate_survey_feedback, validate_winner_claim_feedback, FeedbackFilter,
    StructuredFeedbackInput,
};
use crate::protocol::GameId;
use crate::room::{spawn_tournament_room_actor, RoomCommand, RoomRegistry};
use crate::tournament::{
    AdminResolveDisputeInput, AttachRoomInput, AuthByCodeInput, CancelTournamentInput,
    CreateTournamentInput, DisputeMatchInput, DisqualifyParticipantInput, DrawBracketInput,
    JoinTournamentInput, LeaveTournamentInput, MarkPaidInput, MatchResultInput,
    PauseTournamentInput, RequestCorrectionInput, RequestOtpInput, ResendAccessInput,
    ResendOtpInput, StartTournamentInput, SubmitPayoutInput, TournamentError, VerifyOtpInput,
};

const CSP_POLICY: &str = concat!(
    "default-src 'self'; ",
    "script-src 'self' https://*.googlesyndication.com https://*.googleadservices.com https://*.googletagservices.com https://*.doubleclick.net https://*.adtrafficquality.google https://*.google.com https://*.gstatic.com https://adservice.google.co.id; ",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; ",
    "font-src 'self' https://fonts.gstatic.com; ",
    "img-src 'self' data: https:; ",
    "media-src 'self'; ",
    "connect-src 'self' ws: wss: https://*.googlesyndication.com https://*.googleadservices.com https://*.doubleclick.net https://*.adtrafficquality.google https://*.google.com https://*.gstatic.com https://adservice.google.co.id; ",
    "frame-src 'self' https://*.googlesyndication.com https://*.googleadservices.com https://*.doubleclick.net https://*.adtrafficquality.google https://*.google.com; ",
    "object-src 'none'; ",
    "base-uri 'self'; ",
    "frame-ancestors 'none'; ",
    "form-action 'self'"
);

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config = AppConfig::from_env();
    let port = config.port;
    let public_dir = config.public_dir.clone();
    let allowed_origin = config.allowed_origin.clone();

    let registry = Arc::new(RoomRegistry::new(config));
    if let Err(err) = registry.property_store.migrate() {
        tracing::warn!(code = %err.code, "Migrasi Meja Properti dilewati / gagal: {}", err.message);
    }

    let tick_registry = registry.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(2));
        loop {
            interval.tick().await;
            let actions = tick_registry.tournaments.tick_timers();
            for spec in actions.rooms_to_spawn {
                let t_code = spec.tournament_code.clone();
                let m_id = spec.match_id.clone();
                match spawn_tournament_room_actor(tick_registry.clone(), spec) {
                    Ok(room_code) => {
                        tick_registry
                            .tournaments
                            .bind_spawned_room(&t_code, &m_id, &room_code);
                    }
                    Err((code, msg, _)) => {
                        tracing::warn!(
                            tournament = %t_code,
                            match_id = %m_id,
                            err_code = %code,
                            "Gagal membuat room turnamen otomatis: {msg}"
                        );
                    }
                }
            }
            for rem in actions.feedback_reminders_to_send {
                let email_svc = tick_registry.email.clone();
                tokio::spawn(async move {
                    if let Err(err) = email_svc
                        .send_winner_feedback_reminder_email(
                            &rem.email_to,
                            &rem.full_name,
                            &rem.tournament_title,
                            &rem.tournament_code,
                            rem.hours_elapsed,
                        )
                        .await
                    {
                        tracing::warn!(error = %err, "Gagal mengirim email pengingat masukan juara");
                    }
                });
            }
            for sv in actions.surveys_to_send {
                let email_svc = tick_registry.email.clone();
                tokio::spawn(async move {
                    if let Err(err) = email_svc
                        .send_tournament_survey_email(
                            &sv.email_to,
                            &sv.display_name,
                            &sv.tournament_title,
                            &sv.tournament_code,
                            &sv.survey_token,
                        )
                        .await
                    {
                        tracing::warn!(error = %err, "Gagal mengirim email survei peserta");
                    }
                });
            }
        }
    });

    let app = build_router(registry, public_dir, allowed_origin.as_deref());

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Gagal bind TCP listener");

    tracing::info!(%addr, "Meja Main Axum server berjalan");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .expect("Server Axum berhenti dengan error");
}

pub fn build_router(
    registry: Arc<RoomRegistry>,
    public_dir: std::path::PathBuf,
    allowed_origin: Option<&str>,
) -> Router {
    let static_service = ServeDir::new(public_dir).append_index_html_on_directories(true);

    let base_router = Router::new()
        .route("/", get(root_index_handler))
        .route("/api/health", get(health_handler))
        .route(
            "/api/sambung-kata/dictionary/snapshot",
            get(sambung_kata_snapshot_handler),
        )
        .route("/api/voice/ice", get(voice_ice_handler))
        .route(
            "/api/feedback",
            post(feedback_submit_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route("/api/feedback/admin", get(feedback_admin_list_handler))
        .route(
            "/api/feedback/admin/read",
            post(feedback_admin_read_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/feedback/admin/delete",
            post(feedback_admin_delete_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments",
            get(tournament_list_handler)
                .post(tournament_create_handler)
                .layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route("/api/tournaments/admin/check", get(tournament_admin_check_handler))
        .route("/api/tournaments/{code}", get(tournament_get_handler))
        .route(
            "/api/tournaments/{code}/register/request-otp",
            post(tournament_request_otp_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/register/resend-otp",
            post(tournament_resend_otp_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/register/verify-otp",
            post(tournament_verify_otp_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/auth/code",
            post(tournament_auth_code_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/auth/resend-access",
            post(tournament_resend_access_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/join",
            post(tournament_join_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/leave",
            post(tournament_leave_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/close-registration",
            post(tournament_close_registration_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/draw-bracket",
            post(tournament_draw_bracket_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/publish-bracket",
            post(tournament_publish_bracket_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/start",
            post(tournament_start_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/pause",
            post(tournament_pause_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/resume",
            post(tournament_resume_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/cancel",
            post(tournament_cancel_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/delete",
            post(tournament_delete_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/checkin",
            post(tournament_checkin_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/ticket",
            post(tournament_match_ticket_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/room",
            post(tournament_attach_room_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/report",
            post(tournament_dispute_match_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/ticket-report",
            post(tournament_dispute_match_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/dispute",
            post(tournament_dispute_match_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/admin-dispute",
            post(tournament_admin_dispute_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/admin-resolve",
            post(tournament_admin_resolve_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/matches/{match_id}/result",
            post(tournament_set_result_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/participants/{participant_id}/disqualify",
            post(tournament_disqualify_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/send-claim",
            post(tournament_payout_send_claim_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/resend-claim",
            post(tournament_payout_resend_claim_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/submit",
            post(tournament_payout_submit_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/admin",
            get(tournament_payout_admin_handler),
        )
        .route(
            "/api/tournaments/{code}/payout/request-correction",
            post(tournament_payout_request_correction_handler)
                .layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/mark-paid",
            post(tournament_payout_mark_paid_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/forfeit-to-runnerup",
            post(tournament_payout_forfeit_runner_up_handler)
                .layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/feedback",
            post(tournament_payout_feedback_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/payout/exempt-feedback",
            post(tournament_payout_exempt_feedback_handler).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/feedback/post-match",
            post(tournament_post_match_feedback_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/feedback/survey",
            get(tournament_survey_get_handler)
                .post(tournament_survey_post_handler)
                .layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/tournaments/{code}/feedback/problem-report",
            post(tournament_problem_report_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/ws",
            get(ws::ws_handler).route_layer(middleware::from_fn_with_state(
                registry.clone(),
                ws::ws_origin_middleware,
            )),
        )
        .fallback_service(static_service)
        .layer(middleware::from_fn_with_state(
            registry.clone(),
            security_and_cache_headers,
        ))
        .layer(CompressionLayer::new());

    let cors_router = match allowed_origin.map(str::trim).filter(|s| !s.is_empty()) {
        Some("*") => base_router.layer(CorsLayer::permissive()),
        Some(origin) => {
            if let Ok(val) = HeaderValue::from_str(origin) {
                base_router.layer(
                    CorsLayer::new()
                        .allow_origin(val)
                        .allow_methods([Method::GET, Method::POST, Method::HEAD])
                        .allow_headers(Any),
                )
            } else {
                base_router
            }
        }
        // Restrictive same-origin default: no wildcard Access-Control-Allow-Origin header emitted
        None => base_router,
    };

    cors_router
        .layer(TraceLayer::new_for_http())
        .with_state(registry)
}

#[derive(Deserialize)]
struct RootIndexQuery {
    tournament: Option<String>,
}

fn escape_html_attr(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

async fn root_index_handler(
    State(registry): State<Arc<RoomRegistry>>,
    Query(query): Query<RootIndexQuery>,
) -> Response {
    let index_path = registry.config.public_dir.join("index.html");
    let Ok(mut html) = tokio::fs::read_to_string(&index_path).await else {
        return (StatusCode::NOT_FOUND, "index.html not found").into_response();
    };

    if let Some(raw_code) = query.tournament.as_deref() {
        let trimmed = raw_code.trim();
        if !trimmed.is_empty() {
            if let Ok(out) = registry.tournaments.get_tournament(trimmed, "", "", "") {
                let t = &out.tournament;
                let title_esc = escape_html_attr(&t.title);
                let game_esc = escape_html_attr(&t.game_name);
                let format_label = if t.format == "points" {
                    format!("Grup Poin ({} Ronde)", t.total_rounds)
                } else {
                    "Bracket 1v1".to_string()
                };
                let format_esc = escape_html_attr(&format_label);
                let prize_esc = escape_html_attr(&t.prize);
                let sched_esc = escape_html_attr(&t.schedule_text);
                let code_esc = escape_html_attr(&t.code);
                let participant_count = t.participants.len();

                let og_title = format!("🏆 {title_esc} — Turnamen {game_esc}");
                let og_desc = if sched_esc.is_empty() {
                    format!(
                        "{format_esc} • Hadiah: {prize_esc} • Peserta: {}/{}",
                        participant_count, t.max_players
                    )
                } else {
                    format!(
                        "{format_esc} • Hadiah: {prize_esc} • Peserta: {}/{} • Jadwal: {sched_esc}",
                        participant_count, t.max_players
                    )
                };
                let og_url = format!("https://mejamain.web.id/?tournament={code_esc}");

                html = html
                    .replace(
                        "<title>Meja Main | Koleksi Permainan Meja &amp; Adu Otak</title>",
                        &format!("<title>{title_esc} | Mini Turnamen Meja Main</title>"),
                    )
                    .replace(
                        "<meta property=\"og:title\" content=\"Meja Main | Koleksi Permainan Meja &amp; Adu Otak\" />",
                        &format!("<meta property=\"og:title\" content=\"{og_title}\" />"),
                    )
                    .replace(
                        "<meta property=\"og:description\" content=\"Main UNO Klasik, UNO No Mercy, Catur Kayu, Ludo Kayu, Ular Tangga, Meja Memori &amp; Turnamen langsung di browser tanpa instalasi.\" />",
                        &format!("<meta property=\"og:description\" content=\"{og_desc}\" />"),
                    )
                    .replace(
                        "<meta property=\"og:url\" content=\"https://mejamain.web.id/\" />",
                        &format!("<meta property=\"og:url\" content=\"{og_url}\" />"),
                    )
                    .replace(
                        "<meta name=\"twitter:title\" content=\"Meja Main | Koleksi Permainan Meja &amp; Adu Otak\" />",
                        &format!("<meta name=\"twitter:title\" content=\"{og_title}\" />"),
                    )
                    .replace(
                        "<meta name=\"twitter:description\" content=\"Main UNO Klasik, UNO No Mercy, Catur Kayu, Ludo Kayu, Ular Tangga, Meja Memori &amp; Turnamen langsung di browser tanpa instalasi.\" />",
                        &format!("<meta name=\"twitter:description\" content=\"{og_desc}\" />"),
                    );
            }
        }
    }

    (
        StatusCode::OK,
        [
            (
                CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            ),
            (CACHE_CONTROL, HeaderValue::from_static("no-cache")),
        ],
        html,
    )
        .into_response()
}

async fn sambung_kata_snapshot_handler() -> impl IntoResponse {
    (
        StatusCode::OK,
        [
            (
                CONTENT_TYPE,
                HeaderValue::from_static("application/json; charset=utf-8"),
            ),
            (
                CACHE_CONTROL,
                HeaderValue::from_static("no-cache, must-revalidate"),
            ),
        ],
        crate::games::sambung_kata::RAW_SNAPSHOT,
    )
}

async fn health_handler(State(registry): State<Arc<RoomRegistry>>) -> impl IntoResponse {
    let total = registry.room_count();
    let mem_rooms = registry.room_count_for_game(GameId::MejaMemori);
    let uno_rooms = registry.room_count_for_game(GameId::UnoKlasik);
    let seq_rooms = registry.room_count_for_game(GameId::UrutKilat);
    let catur_rooms = registry.room_count_for_game(GameId::Catur);
    let ludo_rooms = registry.room_count_for_game(GameId::LudoKayu);
    let snakes_rooms = registry.room_count_for_game(GameId::UlarTangga);
    let sambung_kata_rooms = registry.room_count_for_game(GameId::SambungKata);
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "engine": "rust-axum",
            "ws": true,
            "rooms": total,
            "memRooms": mem_rooms,
            "unoRooms": uno_rooms,
            "seqRooms": seq_rooms,
            "caturRooms": catur_rooms,
            "ludoRooms": ludo_rooms,
            "snakesRooms": snakes_rooms,
            "sambungKataRooms": sambung_kata_rooms,
            "property": {
                "enabled": registry.config.enable_meja_properti,
                "storeReady": registry.property_store.is_durable() || registry.config.property_allow_memory_store,
            },
        })),
    )
}

#[derive(Deserialize)]
struct FeedbackSubmitPayload {
    category: Option<String>,
    name: Option<String>,
    message: String,
    page: Option<String>,
}

#[derive(Deserialize)]
struct FeedbackDeletePayload {
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeedbackReadPayload {
    id: String,
    dibaca: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeedbackAdminQuery {
    source_type: Option<String>,
    tournament_code: Option<String>,
    rating: Option<u8>,
    ada_bug: Option<String>,
    unread_only: Option<String>,
    low_quality_only: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TechContextPayload {
    browser_family: Option<String>,
    viewport: Option<String>,
    app_version: Option<String>,
    timestamp: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PayoutFeedbackPayload {
    claim_token: Option<String>,
    rating: Option<u8>,
    topik: Option<String>,
    jawaban_utama: Option<String>,
    ada_bug: Option<bool>,
    detail_bug: Option<String>,
    saran_lain: Option<String>,
    konteks_teknis: Option<TechContextPayload>,
    client_request_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExemptFeedbackPayload {
    reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PostMatchFeedbackPayload {
    rating: Option<u8>,
    jawaban_utama: Option<String>,
    match_id: Option<String>,
    konteks_teknis: Option<TechContextPayload>,
    client_request_id: Option<String>,
}

#[derive(Deserialize)]
struct SurveyQuery {
    token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SurveyFeedbackPayload {
    survey_token: Option<String>,
    rating: Option<u8>,
    jawaban_utama: Option<String>,
    ada_bug: Option<bool>,
    detail_bug: Option<String>,
    konteks_teknis: Option<TechContextPayload>,
    client_request_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProblemReportPayload {
    topik: Option<String>,
    jawaban_utama: Option<String>,
    match_id: Option<String>,
    konteks_teknis: Option<TechContextPayload>,
    client_request_id: Option<String>,
}

async fn voice_ice_handler(
    State(registry): State<Arc<RoomRegistry>>,
    ws::ClientIp(client_ip): ws::ClientIp,
) -> impl IntoResponse {
    let headers = [(CACHE_CONTROL, HeaderValue::from_static("no-store"))];
    if !registry.allow_rate_limit(&format!("voice_ice:{client_ip}"), 10, 60) {
        return (StatusCode::TOO_MANY_REQUESTS, headers, Json(json!({ "error": "Terlalu banyak permintaan koneksi suara." })));
    }

    let raw_urls = std::env::var("TURN_URLS").unwrap_or_default();
    let urls: Vec<_> = raw_urls.split(',').map(str::trim).filter(|url| {
        url.strip_prefix("turn:").or_else(|| url.strip_prefix("turns:"))
            .is_some_and(|host| !host.is_empty() && !host.chars().any(char::is_whitespace))
    }).collect();
    let expires_in = 3600;
    let mut ice_servers = Vec::new();
    if let Ok(secret) = std::env::var("TURN_SHARED_SECRET") && !secret.is_empty() && !urls.is_empty() {
        let username = format!("{}:{}", crate::chat::now_ms() / 1000 + expires_in, uuid::Uuid::new_v4());
        let mut mac = Hmac::<sha1::Sha1>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
        mac.update(username.as_bytes());
        ice_servers.push(json!({ "urls": urls, "username": username, "credential": STANDARD.encode(mac.finalize().into_bytes()) }));
    }
    (StatusCode::OK, headers, Json(json!({ "iceServers": ice_servers, "expiresIn": expires_in })))
}

async fn feedback_submit_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Json(payload): Json<FeedbackSubmitPayload>,
) -> impl IntoResponse {
    if !ws::is_ws_origin_allowed(&headers, registry.config.allowed_origin.as_deref()) {
        return (
            StatusCode::FORBIDDEN,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Asal permintaan (Origin) tidak diizinkan." })),
        );
    }
    if !registry.allow_rate_limit(&format!("feedback_submit:{client_ip}"), 5, 600) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu sering mengirim masukan. Coba lagi nanti." })),
        );
    }

    match registry.feedback.submit(
        payload.category.as_deref(),
        payload.name.as_deref(),
        &payload.message,
        payload.page.as_deref(),
    ) {
        Ok(entry) => (
            StatusCode::CREATED,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "entry": entry })),
        ),
        Err((status, msg)) => (
            status,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": msg })),
        ),
    }
}

async fn feedback_admin_list_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Query(query): Query<FeedbackAdminQuery>,
) -> impl IntoResponse {
    if !registry.allow_rate_limit(&format!("feedback_admin:{client_ip}"), 20, 300) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak percobaan akses masukan. Coba lagi nanti." })),
        );
    }
    let provided = headers
        .get("x-admin-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if let Err((status, msg)) = registry.feedback.verify_admin_key(provided) {
        return (
            status,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": msg })),
        );
    }
    let parse_opt_bool = |v: Option<&str>| -> Option<bool> {
        match v {
            Some("true") => Some(true),
            Some("false") => Some(false),
            _ => None,
        }
    };
    let filter = FeedbackFilter {
        source_type: query.source_type.filter(|s| !s.trim().is_empty()),
        tournament_code: query.tournament_code.filter(|s| !s.trim().is_empty()),
        rating: query.rating.filter(|r| (1..=5).contains(r)),
        ada_bug: parse_opt_bool(query.ada_bug.as_deref()),
        unread_only: query.unread_only.as_deref() == Some("true"),
        low_quality_only: query.low_quality_only.as_deref() == Some("true"),
    };
    let (items, summary) = registry.feedback.list_filtered(&filter);
    let total = items.len();
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({ "ok": true, "total": total, "items": items, "summary": summary })),
    )
}

async fn feedback_admin_read_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Json(payload): Json<FeedbackReadPayload>,
) -> impl IntoResponse {
    if !ws::is_ws_origin_allowed(&headers, registry.config.allowed_origin.as_deref()) {
        return (
            StatusCode::FORBIDDEN,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Asal permintaan (Origin) tidak diizinkan." })),
        );
    }
    if !registry.allow_rate_limit(&format!("feedback_admin:{client_ip}"), 30, 300) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak percobaan akses masukan. Coba lagi nanti." })),
        );
    }
    let provided = headers
        .get("x-admin-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if let Err((status, msg)) = registry.feedback.verify_admin_key(provided) {
        return (
            status,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": msg })),
        );
    }
    match registry
        .feedback
        .mark_read(&payload.id, payload.dibaca.unwrap_or(true))
    {
        Ok(entry) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "entry": entry })),
        ),
        Err((status, msg)) => (
            status,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": msg })),
        ),
    }
}

async fn feedback_admin_delete_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Json(payload): Json<FeedbackDeletePayload>,
) -> impl IntoResponse {
    if !ws::is_ws_origin_allowed(&headers, registry.config.allowed_origin.as_deref()) {
        return (
            StatusCode::FORBIDDEN,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Asal permintaan (Origin) tidak diizinkan." })),
        );
    }
    if !registry.allow_rate_limit(&format!("feedback_admin:{client_ip}"), 20, 300) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak percobaan akses masukan. Coba lagi nanti." })),
        );
    }
    let provided = headers
        .get("x-admin-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if let Err((status, msg)) = registry.feedback.verify_admin_key(provided) {
        return (
            status,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": msg })),
        );
    }
    let deleted = registry.feedback.delete(&payload.id);
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({ "ok": true, "deleted": deleted })),
    )
}

#[derive(Deserialize)]
struct TournamentListQuery {
    game: Option<String>,
    status: Option<String>,
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
}

fn tournament_err_response(err: TournamentError) -> Response {
    (
        err.status,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({ "error": err.message, "code": err.code })),
    )
        .into_response()
}

fn check_tournament_post_guard(
    registry: &RoomRegistry,
    headers: &HeaderMap,
    client_ip: &str,
    bucket: &str,
    limit: u32,
    window_secs: u64,
    rate_msg: &'static str,
) -> Option<Response> {
    if !ws::is_ws_origin_allowed(headers, registry.config.allowed_origin.as_deref()) {
        return Some(
            (
                StatusCode::FORBIDDEN,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": "Asal permintaan (Origin) tidak diizinkan." })),
            )
                .into_response(),
        );
    }
    if !registry.allow_rate_limit(&format!("{bucket}:{client_ip}"), limit, window_secs) {
        return Some(
            (
                StatusCode::TOO_MANY_REQUESTS,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": rate_msg })),
            )
                .into_response(),
        );
    }
    None
}

async fn tournament_list_handler(
    State(registry): State<Arc<RoomRegistry>>,
    ws::ClientIp(client_ip): ws::ClientIp,
    Query(query): Query<TournamentListQuery>,
) -> impl IntoResponse {
    if !registry.allow_rate_limit(&format!("tournament_read:{client_ip}"), 240, 60) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak permintaan. Coba lagi sebentar." })),
        )
            .into_response();
    }
    let listed = registry
        .tournaments
        .list_public(query.game.as_deref(), query.status.as_deref());
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "tournaments": listed.tournaments,
            "availableGames": listed.available_games
        })),
    )
        .into_response()
}

async fn tournament_admin_check_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
) -> impl IntoResponse {
    if !registry.allow_rate_limit(&format!("tournament_admin:{client_ip}"), 20, 300) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak percobaan akses admin. Coba lagi nanti." })),
        )
            .into_response();
    }
    let admin_key = header_str(&headers, "x-admin-key");
    match registry.tournaments.verify_admin_key(admin_key) {
        Ok(()) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_create_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Json(payload): Json<CreateTournamentInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_admin",
        20,
        300,
        "Terlalu banyak percobaan akses admin. Coba lagi nanti.",
    ) {
        return resp;
    }
    let admin_key = header_str(&headers, "x-admin-key");
    if let Err(err) = registry.tournaments.verify_admin_key(admin_key) {
        return tournament_err_response(err);
    }
    if !registry.allow_rate_limit(&format!("tournament_create:{client_ip}"), 10, 600) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu sering membuat turnamen. Coba lagi sebentar." })),
        )
            .into_response();
    }
    match registry.tournaments.create_tournament(payload) {
        Ok(out) => (
            StatusCode::CREATED,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "code": out.code,
                "hostToken": out.host_token,
                "tournament": out.tournament
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_get_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if !registry.allow_rate_limit(&format!("tournament_read:{client_ip}"), 240, 60) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak permintaan. Coba lagi sebentar." })),
        )
            .into_response();
    }
    let host_token = header_str(&headers, "x-host-token");
    let player_token = header_str(&headers, "x-player-token");
    let admin_key = header_str(&headers, "x-admin-key");
    let claim_token = header_str(&headers, "x-claim-token");
    match registry
        .tournaments
        .get_tournament_with_claim(&code, host_token, player_token, admin_key, claim_token)
    {
        Ok(out) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "isHost": out.is_host,
                "viewerParticipantId": out.viewer_participant_id,
                "claimTokenValid": out.claim_token_valid,
                "viewerFeedback": out.viewer_feedback,
                "tournament": out.tournament
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_request_otp_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<RequestOtpInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_otp",
        8,
        600,
        "Terlalu sering meminta kode OTP. Coba lagi beberapa menit lagi.",
    ) {
        return resp;
    }
    let out = match registry
        .tournaments
        .request_registration_otp(&code, payload, &client_ip)
    {
        Ok(out) => out,
        Err(err) => return tournament_err_response(err),
    };
    if let Err(err_msg) = registry
        .email
        .send_otp_email(
            &out.email_to,
            &out.full_name,
            &out.tournament_title,
            &out.tournament_code,
            &out.otp_plain,
        )
        .await
    {
        tracing::error!("Gagal mengirim email OTP turnamen: {err_msg}");
        return (
            StatusCode::BAD_GATEWAY,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "error": "Gagal mengirim email kode OTP. Periksa alamat email atau coba sebentar lagi."
            })),
        )
            .into_response();
    }
    (
        StatusCode::CREATED,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "pendingId": out.pending_id,
            "maskedEmail": out.masked_email,
            "expiresInSecs": 600,
            "resendAfterSecs": 60
        })),
    )
        .into_response()
}

async fn tournament_resend_otp_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<ResendOtpInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let out = match registry
        .tournaments
        .resend_registration_otp(&code, &payload.pending_id)
    {
        Ok(out) => out,
        Err(err) => return tournament_err_response(err),
    };
    if let Err(err_msg) = registry
        .email
        .send_otp_email(
            &out.email_to,
            &out.full_name,
            &out.tournament_title,
            &out.tournament_code,
            &out.otp_plain,
        )
        .await
    {
        tracing::error!("Gagal mengirim ulang email OTP turnamen: {err_msg}");
        return (
            StatusCode::BAD_GATEWAY,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Gagal mengirim ulang kode OTP. Coba sebentar lagi." })),
        )
            .into_response();
    }
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "pendingId": out.pending_id,
            "maskedEmail": out.masked_email,
            "resendAfterSecs": 60
        })),
    )
        .into_response()
}

async fn tournament_verify_otp_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<VerifyOtpInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let out = match registry.tournaments.verify_registration_otp(&code, payload) {
        Ok(out) => out,
        Err(err) => return tournament_err_response(err),
    };
    let reg = registry.clone();
    let email_to = out.email_to.clone();
    let full_name = out.full_name.clone();
    let display_name = out.display_name.clone();
    let title = out.tournament_title.clone();
    let t_code = out.tournament_code.clone();
    let p_code = out.participant_code.clone();
    let magic = out.magic_token.clone();
    let sched = out.schedule_text.clone();
    let prize = out.prize.clone();
    let waitlisted = out.waitlisted;
    let waitlist_pos = out.waitlist_position;
    tokio::spawn(async move {
        if waitlisted {
            if let Err(err_msg) = reg
                .email
                .send_waitlist_confirmed_email(
                    &email_to,
                    &display_name,
                    &title,
                    &t_code,
                    waitlist_pos.unwrap_or(1),
                )
                .await
            {
                tracing::warn!("Gagal kirim email daftar tunggu: {err_msg}");
            }
        } else if let Err(err_msg) = reg
            .email
            .send_registration_confirmed_email(
                &email_to,
                &full_name,
                &display_name,
                &title,
                &t_code,
                &p_code,
                &magic,
                &sched,
                &prize,
            )
            .await
        {
            tracing::warn!("Gagal kirim email konfirmasi pendaftaran: {err_msg}");
        }
    });
    (
        StatusCode::CREATED,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "waitlisted": out.waitlisted,
            "waitlistPosition": out.waitlist_position,
            "participantId": out.participant_id,
            "participantCode": out.participant_code,
            "playerToken": out.player_token,
            "tournament": out.tournament
        })),
    )
        .into_response()
}

async fn tournament_resend_access_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<ResendAccessInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_otp",
        10,
        300,
        "Terlalu banyak permintaan kirim ulang akses. Coba lagi nanti.",
    ) {
        return resp;
    }
    match registry.tournaments.resend_participant_access(&code, payload) {
        Ok(Some(target)) => {
            let reg = registry.clone();
            tokio::spawn(async move {
                if let Err(err_msg) = reg
                    .email
                    .send_resend_access_email(
                        &target.email_to,
                        &target.display_name,
                        &target.tournament_title,
                        &target.tournament_code,
                        &target.participant_code,
                        &target.magic_token,
                    )
                    .await
                {
                    tracing::warn!("Gagal kirim ulang akses peserta: {err_msg}");
                }
            });
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({
                    "ok": true,
                    "message": "Jika email terdaftar pada turnamen ini, akses masuk baru telah dikirim."
                })),
            )
                .into_response()
        }
        Ok(None) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "message": "Jika email terdaftar pada turnamen ini, akses masuk baru telah dikirim."
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_auth_code_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<AuthByCodeInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    match registry.tournaments.auth_by_code(&code, payload) {
        Ok(out) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "participantId": out.participant_id,
                "playerToken": out.player_token,
                "displayName": out.display_name,
                "tournament": out.tournament
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_join_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<JoinTournamentInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .join_tournament(&code, payload, host_token, admin_key)
    {
        Ok(out) => (
            StatusCode::CREATED,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "participantId": out.participant_id,
                "participantCode": out.participant_code,
                "playerToken": out.player_token,
                "tournament": out.tournament
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_leave_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    payload: Option<Json<LeaveTournamentInput>>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let player_token = header_str(&headers, "x-player-token");
    let admin_key = header_str(&headers, "x-admin-key");
    let participant_id = payload.and_then(|p| p.0.participant_id);
    match registry.tournaments.leave_tournament(
        &code,
        participant_id.as_deref(),
        host_token,
        player_token,
        admin_key,
    ) {
        Ok(out) => {
            if let Some((room_code, pid)) = out.forfeit_room {
                if let Some(sender) = registry.get_sender(&room_code) {
                    let _ = sender
                        .send(RoomCommand::ForceForfeit {
                            participant_id: pid,
                            reason: "MUNDUR".to_string(),
                        })
                        .await;
                }
            }
            if let Some((email_to, dname, title, tcode)) = out.withdraw_email {
                let reg = registry.clone();
                tokio::spawn(async move {
                    let _ = reg
                        .email
                        .send_generic_notice_email(
                            &email_to,
                            &dname,
                            &title,
                            &tcode,
                            "Pengunduran Diri Tercatat",
                            "Kamu telah mengundurkan diri dari turnamen ini.",
                            "withdraw",
                        )
                        .await;
                });
            }
            if let Some(promo) = out.promoted_email {
                let reg = registry.clone();
                tokio::spawn(async move {
                    let _ = reg
                        .email
                        .send_registration_confirmed_email(
                            &promo.email_to,
                            &promo.full_name,
                            &promo.display_name,
                            &promo.tournament_title,
                            &promo.tournament_code,
                            &promo.participant_code,
                            &promo.magic_token,
                            &promo.schedule_text,
                            &promo.prize,
                        )
                        .await;
                });
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_close_registration_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .close_registration(&code, host_token, admin_key)
    {
        Ok(out) => {
            if !out.closed_waitlist_emails.is_empty() {
                let reg = registry.clone();
                let targets = out.closed_waitlist_emails;
                tokio::spawn(async move {
                    for (email_to, dname, title, tcode) in targets {
                        let _ = reg
                            .email
                            .send_generic_notice_email(
                                &email_to,
                                &dname,
                                &title,
                                &tcode,
                                "Pendaftaran Ditutup",
                                "Maaf, pendaftaran turnamen telah ditutup dan semua slot terisi penuh.",
                                "waitlist_closed",
                            )
                            .await;
                    }
                });
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_draw_bracket_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    payload: Option<Json<DrawBracketInput>>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .draw_bracket(&code, payload.map(|p| p.0), host_token, admin_key)
    {
        Ok(tournament) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "tournament": tournament })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_publish_bracket_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .publish_bracket(&code, host_token, admin_key)
    {
        Ok(out) => {
            if !out.email_targets.is_empty() {
                let reg = registry.clone();
                let title = out.tournament.title.clone();
                let t_code = out.tournament.code.clone();
                let sched = out.schedule_text.clone();
                let targets = out.email_targets;
                tokio::spawn(async move {
                    for target in targets {
                        if let Err(err_msg) = reg
                            .email
                            .send_bracket_announced_email(
                                &target.email_to,
                                &target.display_name,
                                &title,
                                &t_code,
                                &target.opponent_text,
                                &sched,
                            )
                            .await
                        {
                            tracing::warn!("Gagal kirim email pengumuman bagan: {err_msg}");
                        }
                    }
                });
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_start_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    payload: Option<Json<StartTournamentInput>>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .start_tournament(&code, payload.map(|p| p.0), host_token, admin_key)
    {
        Ok(out) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "tournament": out.tournament })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_pause_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<PauseTournamentInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .pause_tournament(&code, payload, host_token, admin_key)
    {
        Ok(out) => {
            for rc in out.room_codes {
                if let Some(sender) = registry.get_sender(&rc) {
                    let _ = sender.send(RoomCommand::SetPaused { paused: true }).await;
                }
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_resume_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .resume_tournament(&code, host_token, admin_key)
    {
        Ok(out) => {
            for rc in out.room_codes {
                if let Some(sender) = registry.get_sender(&rc) {
                    let _ = sender.send(RoomCommand::SetPaused { paused: false }).await;
                }
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_cancel_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    payload: Option<Json<CancelTournamentInput>>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .cancel_tournament(&code, payload.map(|p| p.0), host_token, admin_key)
    {
        Ok((tournament, email_targets)) => {
            for m in &tournament.matches {
                if let Some(rc) = &m.room_code {
                    if let Some(sender) = registry.get_sender(rc) {
                        let _ = sender.send(RoomCommand::SealRoom).await;
                    }
                }
            }
            if !email_targets.is_empty() {
                let reg = registry.clone();
                tokio::spawn(async move {
                    for (email_to, dname, title, tcode) in email_targets {
                        let _ = reg
                            .email
                            .send_generic_notice_email(
                                &email_to,
                                &dname,
                                &title,
                                &tcode,
                                "Turnamen Dibatalkan",
                                "Turnamen ini dibatalkan oleh panitia sebelum babak selesai.",
                                "cancelled",
                            )
                            .await;
                    }
                });
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_delete_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .delete_tournament(&code, host_token, admin_key)
    {
        Ok(()) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "deleted": true })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_attach_room_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, match_id)): Path<(String, String)>,
    Json(payload): Json<AttachRoomInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let player_token = header_str(&headers, "x-player-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry.tournaments.attach_match_room(
        &code,
        &match_id,
        &payload.room_code,
        host_token,
        player_token,
        admin_key,
    ) {
        Ok(tournament) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "tournament": tournament })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_set_result_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, match_id)): Path<(String, String)>,
    Json(payload): Json<MatchResultInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .set_match_result(&code, &match_id, payload, host_token, admin_key)
    {
        Ok((tournament, seal_room)) => {
            if let Some(rc) = seal_room {
                if let Some(sender) = registry.get_sender(&rc) {
                    let _ = sender.send(RoomCommand::SealRoom).await;
                }
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_checkin_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, match_id)): Path<(String, String)>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let player_token = header_str(&headers, "x-player-token");
    match registry
        .tournaments
        .checkin_match(&code, &match_id, player_token)
    {
        Ok(mut out) => {
            if let Some(spec) = out.spawn_room {
                match spawn_tournament_room_actor(registry.clone(), spec) {
                    Ok(room_code) => {
                        registry
                            .tournaments
                            .bind_spawned_room(&code, &match_id, &room_code);
                        if let Ok(fresh) =
                            registry
                                .tournaments
                                .get_tournament(&code, "", player_token, "")
                        {
                            out.tournament = fresh.tournament;
                        }
                    }
                    Err((err_code, err_msg, _)) => {
                        tracing::warn!(
                            code = %code,
                            match_id = %match_id,
                            err_code = %err_code,
                            "Gagal spawn room setelah check-in: {err_msg}"
                        );
                    }
                }
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_match_ticket_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, match_id)): Path<(String, String)>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let player_token = header_str(&headers, "x-player-token");
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry.tournaments.issue_match_ticket(
        &code,
        &match_id,
        player_token,
        host_token,
        admin_key,
    ) {
        Ok((ticket, room_code)) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "ticket": ticket, "roomCode": room_code })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_dispute_match_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, match_id)): Path<(String, String)>,
    Json(payload): Json<DisputeMatchInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let player_token = header_str(&headers, "x-player-token");
    match registry
        .tournaments
        .report_match_issue(&code, &match_id, payload, player_token)
    {
        Ok(tournament) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "tournament": tournament })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_admin_dispute_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, match_id)): Path<(String, String)>,
    Json(payload): Json<DisputeMatchInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .admin_dispute_match(&code, &match_id, payload, host_token, admin_key)
    {
        Ok((tournament, pause_room)) => {
            if let Some(rc) = pause_room {
                if let Some(sender) = registry.get_sender(&rc) {
                    let _ = sender.send(RoomCommand::SetPaused { paused: true }).await;
                }
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_admin_resolve_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, match_id)): Path<(String, String)>,
    Json(payload): Json<AdminResolveDisputeInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .admin_resolve_dispute(&code, &match_id, payload, host_token, admin_key)
    {
        Ok(out) => {
            if let Some((rc, paused)) = out.pause_room {
                if let Some(sender) = registry.get_sender(&rc) {
                    let _ = sender.send(RoomCommand::SetPaused { paused }).await;
                }
            }
            if let Some(rc) = out.seal_room {
                if let Some(sender) = registry.get_sender(&rc) {
                    let _ = sender.send(RoomCommand::SealRoom).await;
                }
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_disqualify_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path((code, participant_id)): Path<(String, String)>,
    payload: Option<Json<DisqualifyParticipantInput>>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry.tournaments.disqualify_participant(
        &code,
        &participant_id,
        payload.map(|p| p.0),
        host_token,
        admin_key,
    ) {
        Ok(out) => {
            if let Some((rc, pid)) = out.forfeit_room {
                if let Some(sender) = registry.get_sender(&rc) {
                    let _ = sender
                        .send(RoomCommand::ForceForfeit {
                            participant_id: pid,
                            reason: "LAWAN_DISKUALIFIKASI".to_string(),
                        })
                        .await;
                }
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": out.tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_payout_send_claim_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    let out = match registry
        .tournaments
        .send_winner_claim(&code, host_token, admin_key)
    {
        Ok(out) => out,
        Err(err) => return tournament_err_response(err),
    };
    let mut manual_claim_token: Option<String> = None;
    if let Some(email) = out.email_to {
        if let Err(err_msg) = registry
            .email
            .send_winner_claim_email(
                &email,
                &out.full_name,
                &out.tournament_title,
                &out.tournament_code,
                &out.prize,
                &out.claim_token,
            )
            .await
        {
            tracing::error!("Gagal kirim email klaim juara: {err_msg}");
            return (
                StatusCode::BAD_GATEWAY,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": "Gagal mengirim email klaim juara." })),
            )
                .into_response();
        }
    } else {
        manual_claim_token = Some(out.claim_token);
    }
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "claimToken": manual_claim_token,
            "tournament": out.tournament
        })),
    )
        .into_response()
}

async fn tournament_payout_submit_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<SubmitPayoutInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    match registry.tournaments.submit_winner_payout(&code, payload) {
        Ok(out) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "nextStep": out.next_step,
                "viewerFeedback": out.viewer_feedback,
                "tournament": out.tournament
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

fn map_tech_context(
    payload: Option<&TechContextPayload>,
    tournament_code: &str,
    match_id: Option<&str>,
) -> Option<crate::feedback::TechContext> {
    payload.map(|tc| {
        sanitize_tech_context(
            tc.browser_family.as_deref(),
            tc.viewport.as_deref(),
            tc.app_version.as_deref(),
            tc.timestamp.as_deref(),
            Some(tournament_code),
            match_id,
        )
    })
}

async fn tournament_payout_feedback_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<PayoutFeedbackPayload>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "feedback_submit",
        15,
        600,
        "Terlalu sering mengirim masukan. Coba lagi nanti.",
    ) {
        return resp;
    }
    let player_token = header_str(&headers, "x-player-token");
    let header_claim = header_str(&headers, "x-claim-token");
    let claim_tok = payload.claim_token.as_deref().unwrap_or(header_claim);
    let auth = match registry
        .tournaments
        .resolve_claim_auth(&code, claim_tok, player_token)
    {
        Ok(ctx) => ctx,
        Err(err) => return tournament_err_response(err),
    };
    let valid = match validate_winner_claim_feedback(
        payload.rating,
        payload.topik.as_deref(),
        payload.jawaban_utama.as_deref(),
        payload.ada_bug,
        payload.detail_bug.as_deref(),
        payload.saran_lain.as_deref(),
    ) {
        Ok(v) => v,
        Err(msg) => {
            return (
                StatusCode::BAD_REQUEST,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "INVALID_FEEDBACK" })),
            )
                .into_response();
        }
    };
    let tech = map_tech_context(
        payload.konteks_teknis.as_ref(),
        &auth.tournament_code,
        None,
    );
    let (entry, duplicate) = match registry.feedback.submit_structured(StructuredFeedbackInput {
        source_type: "winner_claim".to_string(),
        claim_kind: Some(auth.claim_kind.clone()),
        tournament_code: Some(auth.tournament_code.clone()),
        game_name: Some(auth.game_name.clone()),
        match_id: None,
        participant_id: Some(auth.participant_id.clone()),
        display_name: auth.display_name.clone(),
        rating: Some(valid.rating),
        topik: Some(valid.topik),
        jawaban_utama: valid.jawaban_utama,
        ada_bug: Some(valid.ada_bug),
        detail_bug: valid.detail_bug,
        saran_lain: valid.saran_lain,
        low_quality: valid.low_quality,
        reward_eligible: true,
        konteks_teknis: tech,
        client_request_id: payload.client_request_id,
    }) {
        Ok(res) => res,
        Err((status, msg)) => {
            return (
                status,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "FEEDBACK_PERSIST_FAILED" })),
            )
                .into_response();
        }
    };
    match registry.tournaments.mark_winner_feedback_submitted(
        &code,
        &auth.participant_id,
        &entry.id,
        &auth.claim_kind,
    ) {
        Ok((vf, tournament)) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "duplicate": duplicate,
                "entry": entry,
                "viewerFeedback": vf,
                "tournament": tournament
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_payout_exempt_feedback_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<ExemptFeedbackPayload>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_admin",
        20,
        300,
        "Terlalu banyak percobaan akses admin. Coba lagi nanti.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry.tournaments.exempt_winner_feedback(
        &code,
        payload.reason.as_deref().unwrap_or(""),
        host_token,
        admin_key,
    ) {
        Ok(tournament) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "tournament": tournament })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_post_match_feedback_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<PostMatchFeedbackPayload>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "feedback_submit",
        15,
        600,
        "Terlalu sering mengirim masukan. Coba lagi nanti.",
    ) {
        return resp;
    }
    let player_token = header_str(&headers, "x-player-token");
    let auth = match registry
        .tournaments
        .resolve_participant_auth(&code, player_token, "", "", false)
    {
        Ok(ctx) => ctx,
        Err(err) => return tournament_err_response(err),
    };
    let valid = match validate_post_match_feedback(payload.rating, payload.jawaban_utama.as_deref()) {
        Ok(v) => v,
        Err(msg) => {
            return (
                StatusCode::BAD_REQUEST,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "INVALID_FEEDBACK" })),
            )
                .into_response();
        }
    };
    let clean_match_id = payload
        .match_id
        .as_deref()
        .map(|s| s.trim().chars().take(32).collect::<String>())
        .filter(|s| !s.is_empty());
    let tech = map_tech_context(
        payload.konteks_teknis.as_ref(),
        &auth.tournament_code,
        clean_match_id.as_deref(),
    );
    let (entry, duplicate) = match registry.feedback.submit_structured(StructuredFeedbackInput {
        source_type: "participant_post_match".to_string(),
        claim_kind: None,
        tournament_code: Some(auth.tournament_code.clone()),
        game_name: Some(auth.game_name.clone()),
        match_id: clean_match_id.clone(),
        participant_id: Some(auth.participant_id.clone()),
        display_name: auth.display_name.clone(),
        rating: Some(valid.rating),
        topik: None,
        jawaban_utama: valid.jawaban_utama,
        ada_bug: None,
        detail_bug: String::new(),
        saran_lain: String::new(),
        low_quality: valid.low_quality,
        reward_eligible: true,
        konteks_teknis: tech,
        client_request_id: payload.client_request_id,
    }) {
        Ok(res) => res,
        Err((status, msg)) => {
            return (
                status,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "FEEDBACK_PERSIST_FAILED" })),
            )
                .into_response();
        }
    };
    let vf = registry.tournaments.record_participant_feedback(
        &code,
        &auth.participant_id,
        "participant_post_match",
        clean_match_id.as_deref(),
        &entry.id,
    );
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "duplicate": duplicate,
            "entry": entry,
            "viewerFeedback": vf
        })),
    )
        .into_response()
}

async fn tournament_survey_get_handler(
    State(registry): State<Arc<RoomRegistry>>,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Query(query): Query<SurveyQuery>,
) -> impl IntoResponse {
    if !registry.allow_rate_limit(&format!("tournament_read:{client_ip}"), 120, 60) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak permintaan. Coba lagi sebentar." })),
        )
            .into_response();
    }
    match registry
        .tournaments
        .validate_survey_token(&code, query.token.as_deref().unwrap_or(""))
    {
        Ok(info) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "ok": true,
                "tournamentCode": info.tournament_code,
                "tournamentTitle": info.tournament_title,
                "gameName": info.game_name,
                "displayName": info.display_name
            })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_survey_post_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<SurveyFeedbackPayload>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "feedback_submit",
        15,
        600,
        "Terlalu sering mengirim masukan. Coba lagi nanti.",
    ) {
        return resp;
    }
    let sv_tok = payload.survey_token.as_deref().unwrap_or("");
    let info = match registry.tournaments.validate_survey_token(&code, sv_tok) {
        Ok(info) => info,
        Err(err) => return tournament_err_response(err),
    };
    let valid = match validate_survey_feedback(
        payload.rating,
        payload.jawaban_utama.as_deref(),
        payload.ada_bug,
        payload.detail_bug.as_deref(),
    ) {
        Ok(v) => v,
        Err(msg) => {
            return (
                StatusCode::BAD_REQUEST,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "INVALID_FEEDBACK" })),
            )
                .into_response();
        }
    };
    let tech = map_tech_context(
        payload.konteks_teknis.as_ref(),
        &info.tournament_code,
        None,
    );
    let (entry, duplicate) = match registry.feedback.submit_structured(StructuredFeedbackInput {
        source_type: "participant_survey".to_string(),
        claim_kind: None,
        tournament_code: Some(info.tournament_code.clone()),
        game_name: Some(info.game_name.clone()),
        match_id: None,
        participant_id: Some(info.participant_id.clone()),
        display_name: info.display_name.clone(),
        rating: valid.rating,
        topik: None,
        jawaban_utama: valid.jawaban_utama,
        ada_bug: valid.ada_bug,
        detail_bug: valid.detail_bug,
        saran_lain: String::new(),
        low_quality: valid.low_quality,
        reward_eligible: true,
        konteks_teknis: tech,
        client_request_id: payload.client_request_id,
    }) {
        Ok(res) => res,
        Err((status, msg)) => {
            return (
                status,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "FEEDBACK_PERSIST_FAILED" })),
            )
                .into_response();
        }
    };
    if let Err(err) = registry
        .tournaments
        .consume_survey_token(&code, sv_tok, &entry.id)
    {
        return tournament_err_response(err);
    }
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "duplicate": duplicate,
            "entry": entry
        })),
    )
        .into_response()
}

async fn tournament_problem_report_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<ProblemReportPayload>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "feedback_submit",
        15,
        600,
        "Terlalu sering mengirim masukan. Coba lagi nanti.",
    ) {
        return resp;
    }
    let player_token = header_str(&headers, "x-player-token");
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    let auth = match registry.tournaments.resolve_participant_auth(
        &code,
        player_token,
        host_token,
        admin_key,
        true,
    ) {
        Ok(ctx) => ctx,
        Err(err) => return tournament_err_response(err),
    };
    let valid = match validate_problem_report(payload.topik.as_deref(), payload.jawaban_utama.as_deref()) {
        Ok(v) => v,
        Err(msg) => {
            return (
                StatusCode::BAD_REQUEST,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "INVALID_FEEDBACK" })),
            )
                .into_response();
        }
    };
    let clean_match_id = payload
        .match_id
        .as_deref()
        .map(|s| s.trim().chars().take(32).collect::<String>())
        .filter(|s| !s.is_empty());
    let tech = map_tech_context(
        payload.konteks_teknis.as_ref(),
        &auth.tournament_code,
        clean_match_id.as_deref(),
    );
    let (entry, duplicate) = match registry.feedback.submit_structured(StructuredFeedbackInput {
        source_type: "problem_report".to_string(),
        claim_kind: None,
        tournament_code: Some(auth.tournament_code.clone()),
        game_name: Some(auth.game_name.clone()),
        match_id: clean_match_id.clone(),
        participant_id: Some(auth.participant_id.clone()),
        display_name: auth.display_name.clone(),
        rating: None,
        topik: Some(valid.topik),
        jawaban_utama: valid.jawaban_utama,
        ada_bug: Some(true),
        detail_bug: String::new(),
        saran_lain: String::new(),
        low_quality: valid.low_quality,
        reward_eligible: true,
        konteks_teknis: tech,
        client_request_id: payload.client_request_id,
    }) {
        Ok(res) => res,
        Err((status, msg)) => {
            return (
                status,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": msg, "code": "FEEDBACK_PERSIST_FAILED" })),
            )
                .into_response();
        }
    };
    if auth.participant_id != "host" {
        let _ = registry.tournaments.record_participant_feedback(
            &code,
            &auth.participant_id,
            "problem_report",
            clean_match_id.as_deref(),
            &entry.id,
        );
    }
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "duplicate": duplicate,
            "entry": entry
        })),
    )
        .into_response()
}

async fn tournament_payout_admin_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if !registry.allow_rate_limit(&format!("tournament_admin:{client_ip}"), 20, 300) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Terlalu banyak percobaan akses admin. Coba lagi nanti." })),
        )
            .into_response();
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .get_admin_payout(&code, host_token, admin_key)
    {
        Ok(payout_detail) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "payoutDetail": payout_detail })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_payout_mark_paid_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    payload: Option<Json<MarkPaidInput>>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    let proof_note = payload.and_then(|p| p.0.proof_note);
    let out = match registry.tournaments.mark_payout_paid(
        &code,
        proof_note.as_deref(),
        host_token,
        admin_key,
    ) {
        Ok(out) => out,
        Err(err) => return tournament_err_response(err),
    };
    if let Some(email) = out.email_to {
        let reg = registry.clone();
        let full_name = out.full_name;
        let title = out.tournament_title;
        let t_code = out.tournament_code;
        let prize = out.prize;
        let masked = out.account_masked;
        let note = out.proof_note;
        tokio::spawn(async move {
            if let Err(err_msg) = reg
                .email
                .send_payout_paid_email(&email, &full_name, &title, &t_code, &prize, &masked, &note)
                .await
            {
                tracing::warn!("Gagal kirim email konfirmasi transfer hadiah: {err_msg}");
            }
        });
    }
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({ "ok": true, "tournament": out.tournament })),
    )
        .into_response()
}

async fn tournament_payout_resend_claim_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_otp",
        10,
        300,
        "Terlalu banyak permintaan kirim ulang tautan klaim.",
    ) {
        return resp;
    }
    let player_token = header_str(&headers, "x-player-token");
    let out = match registry
        .tournaments
        .resend_winner_claim(&code, player_token)
    {
        Ok(out) => out,
        Err(err) => return tournament_err_response(err),
    };
    let mut manual_claim_token: Option<String> = None;
    if let Some(email) = out.email_to {
        if let Err(err_msg) = registry
            .email
            .send_winner_claim_email(
                &email,
                &out.full_name,
                &out.tournament_title,
                &out.tournament_code,
                &out.prize,
                &out.claim_token,
            )
            .await
        {
            tracing::error!("Gagal kirim ulang email klaim juara: {err_msg}");
            return (
                StatusCode::BAD_GATEWAY,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "error": "Gagal mengirim ulang email klaim hadiah." })),
            )
                .into_response();
        }
    } else {
        manual_claim_token = Some(out.claim_token);
    }
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({
            "ok": true,
            "claimToken": manual_claim_token,
            "tournament": out.tournament
        })),
    )
        .into_response()
}

async fn tournament_payout_request_correction_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
    Json(payload): Json<RequestCorrectionInput>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry.tournaments.request_payout_correction(
        &code,
        payload,
        host_token,
        admin_key,
    ) {
        Ok((tournament, notice)) => {
            if let Some((email_to, dname, title, tcode)) = notice {
                let reg = registry.clone();
                tokio::spawn(async move {
                    let _ = reg
                        .email
                        .send_generic_notice_email(
                            &email_to,
                            &dname,
                            &title,
                            &tcode,
                            "Perbaikan Data Pencairan Hadiah Diperlukan",
                            "Panitia meminta kamu memperbaiki/mengisi ulang data e-wallet atau rekening tujuan klaim hadiah di halaman turnamen.",
                            "payout_correction",
                        )
                        .await;
                });
            }
            (
                StatusCode::OK,
                [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Json(json!({ "ok": true, "tournament": tournament })),
            )
                .into_response()
        }
        Err(err) => tournament_err_response(err),
    }
}

async fn tournament_payout_forfeit_runner_up_handler(
    State(registry): State<Arc<RoomRegistry>>,
    headers: HeaderMap,
    ws::ClientIp(client_ip): ws::ClientIp,
    Path(code): Path<String>,
) -> impl IntoResponse {
    if let Some(resp) = check_tournament_post_guard(
        &registry,
        &headers,
        &client_ip,
        "tournament_write",
        40,
        60,
        "Terlalu banyak aksi turnamen. Tunggu sebentar ya.",
    ) {
        return resp;
    }
    let host_token = header_str(&headers, "x-host-token");
    let admin_key = header_str(&headers, "x-admin-key");
    match registry
        .tournaments
        .forfeit_payout_to_runner_up(&code, host_token, admin_key)
    {
        Ok(tournament) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "ok": true, "tournament": tournament })),
        )
            .into_response(),
        Err(err) => tournament_err_response(err),
    }
}

fn is_unsafe_request_path(raw_uri: &str, decoded_path: &str) -> bool {
    let raw_lower = raw_uri.to_ascii_lowercase();
    if raw_lower.contains("..")
        || raw_lower.contains("%2e%2e")
        || raw_lower.contains("%00")
        || raw_lower.contains('\\')
        || raw_lower.contains("%5c")
        || decoded_path.contains('\0')
        || decoded_path.contains("..")
        || decoded_path.contains('\\')
    {
        return true;
    }
    // Block hidden dotfiles/directories (e.g. /.env, /.git/config)
    decoded_path
        .split('/')
        .any(|seg| !seg.is_empty() && seg.starts_with('.'))
}

async fn security_and_cache_headers(
    State(registry): State<Arc<RoomRegistry>>,
    req: Request,
    next: Next,
) -> Response {
    let raw_uri = req.uri().to_string();
    let path = req.uri().path().to_string();
    let has_query = req.uri().query().is_some_and(|q| !q.is_empty());
    let is_https_proxy = req
        .headers()
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(',')
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case("https")
        });
    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0);
    let client_ip = ws::extract_client_ip(req.headers(), peer, registry.config.trust_cf_header);

    let mut res = if is_unsafe_request_path(&raw_uri, &path) {
        (
            StatusCode::FORBIDDEN,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "error": "Akses ditolak." })),
        )
            .into_response()
    } else if !registry.allow_rate_limit(&format!("http:{client_ip}"), 300, 60) {
        (
            StatusCode::TOO_MANY_REQUESTS,
            [
                (CACHE_CONTROL, HeaderValue::from_static("no-store")),
                (
                    HeaderName::from_static("retry-after"),
                    HeaderValue::from_static("10"),
                ),
            ],
            Json(json!({ "error": "Terlalu banyak permintaan. Coba lagi sebentar." })),
        )
            .into_response()
    } else {
        next.run(req).await
    };

    let headers = res.headers_mut();
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(self), geolocation=(), payment=()"),
    );
    headers.insert(
        HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_static(CSP_POLICY),
    );
    if is_https_proxy {
        headers.insert(
            HeaderName::from_static("strict-transport-security"),
            HeaderValue::from_static("max-age=31536000; includeSubDomains; preload"),
        );
    }

    // Apply Cache-Control only if route didn't explicitly set one (like /api/health)
    if !headers.contains_key(CACHE_CONTROL) {
        let cache_val = cache_control_for_path(&path, has_query, headers.get(CONTENT_TYPE));
        headers.insert(CACHE_CONTROL, HeaderValue::from_static(cache_val));
    }

    res
}

fn cache_control_for_path(
    path: &str,
    has_query: bool,
    _content_type: Option<&HeaderValue>,
) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".webp")
        || lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".svg")
        || lower.ends_with(".ico")
        || lower.ends_with(".mp3")
        || lower.ends_with(".ogg")
        || lower.ends_with(".wav")
        || lower.ends_with(".m4a")
        || lower.ends_with(".woff2")
    {
        "public, max-age=31536000, immutable"
    } else if lower.ends_with(".css") || lower.ends_with(".js") {
        if has_query {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache, must-revalidate"
        }
    } else {
        "no-cache, no-store, must-revalidate"
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }

    tracing::info!("Shutdown signal diterima, menutup server dengan aman...");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use tower::ServiceExt;

    #[tokio::test]
    async fn blocks_dotfiles_traversal_and_sets_security_headers() {
        let cfg = AppConfig::from_env();
        let registry = Arc::new(RoomRegistry::new(cfg.clone()));
        let app = build_router(registry, cfg.public_dir.clone(), None);

        let health_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(health_res.status(), StatusCode::OK);
        assert_eq!(
            health_res.headers().get("x-frame-options").unwrap(),
            "DENY"
        );
        assert_eq!(
            health_res.headers().get("x-content-type-options").unwrap(),
            "nosniff"
        );
        assert!(health_res.headers().get("access-control-allow-origin").is_none());
        assert!(health_res.headers().get("strict-transport-security").is_none());

        let https_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .header("x-forwarded-proto", "https")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(https_res.status(), StatusCode::OK);
        assert_eq!(
            https_res
                .headers()
                .get("strict-transport-security")
                .unwrap(),
            "max-age=31536000; includeSubDomains; preload"
        );

        for bad in ["/.env", "/.git/config", "/%2e%2e/Cargo.toml", "/assets/%00a.png"] {
            let res = app
                .clone()
                .oneshot(Request::builder().uri(bad).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "expected 403 for {bad}");
        }

        // Cross-origin WebSocket upgrade attempt MUST be blocked (CSWSH defense)
        let ws_evil = app
            .oneshot(
                Request::builder()
                    .uri("/ws")
                    .header("host", "mejamain.web.id")
                    .header("origin", "https://evil.example")
                    .header("connection", "upgrade")
                    .header("upgrade", "websocket")
                    .header("sec-websocket-version", "13")
                    .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ws_evil.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn never_caches_unversioned_js_or_css_without_revalidation() {
        assert_eq!(
            cache_control_for_path("/js/core/ruleCardsRenderer.js", false, None),
            "no-cache, must-revalidate"
        );
        assert_eq!(
            cache_control_for_path("/styles.css", false, None),
            "no-cache, must-revalidate"
        );
        assert_eq!(
            cache_control_for_path("/js/core/app.js", true, None),
            "public, max-age=31536000, immutable"
        );
        assert_eq!(
            cache_control_for_path("/assets/logo-meja-main.svg", false, None),
            "public, max-age=31536000, immutable"
        );
        assert_eq!(
            cache_control_for_path("/", false, None),
            "no-cache, no-store, must-revalidate"
        );
    }
}
