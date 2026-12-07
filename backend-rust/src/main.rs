mod chat;
mod config;
mod feedback;
mod games;
mod protocol;
mod room;
mod ws;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, DefaultBodyLimit, Request, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::ServeDir;
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

use crate::config::AppConfig;
use crate::protocol::GameId;
use crate::room::RoomRegistry;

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
        .route("/api/health", get(health_handler))
        .route(
            "/api/feedback",
            post(feedback_submit_handler).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route("/api/feedback/admin", get(feedback_admin_list_handler))
        .route(
            "/api/feedback/admin/delete",
            post(feedback_admin_delete_handler).layer(DefaultBodyLimit::max(4 * 1024)),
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

async fn health_handler(State(registry): State<Arc<RoomRegistry>>) -> impl IntoResponse {
    let total = registry.room_count();
    let mem_rooms = registry.room_count_for_game(GameId::MejaMemori);
    let uno_rooms = registry.room_count_for_game(GameId::UnoKlasik);
    let seq_rooms = registry.room_count_for_game(GameId::UrutKilat);
    let catur_rooms = registry.room_count_for_game(GameId::Catur);
    let ludo_rooms = registry.room_count_for_game(GameId::LudoKayu);
    let snakes_rooms = registry.room_count_for_game(GameId::UlarTangga);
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
    let items = registry.feedback.list();
    let total = items.len();
    (
        StatusCode::OK,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({ "ok": true, "total": total, "items": items })),
    )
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
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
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
            "max-age=31536000; includeSubDomains"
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
