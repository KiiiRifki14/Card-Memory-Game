use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::header::{HOST, ORIGIN};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::{mpsc, oneshot};

use crate::games::property::guard::{
    validate_property_frame, PropertyLimitKind, PropertyOutboundGate, ViolationTracker,
};
use crate::protocol::{ClientMessage, GameId, ServerMessage, Visibility};
use crate::room::actor::{spawn_room_actor, RoomCommand};
use crate::room::registry::{RoomRegistry, WsConnectionGuard};

static NEXT_CONN_ID: AtomicU64 = AtomicU64::new(1);

fn extract_origin_host(raw: &str) -> Option<String> {
    let uri: Uri = raw.trim().parse().ok()?;
    uri.authority().map(|a| a.as_str().to_ascii_lowercase())
}

pub fn is_ws_origin_allowed(headers: &HeaderMap, allowed_origin: Option<&str>) -> bool {
    if allowed_origin == Some("*") {
        return true;
    }
    let Some(raw_origin) = headers.get(ORIGIN).and_then(|v| v.to_str().ok()) else {
        // Non-browser clients do not carry Origin; browsers always attach Origin on WS upgrades.
        return true;
    };
    let origin_clean = raw_origin.trim().trim_end_matches('/').to_ascii_lowercase();
    if origin_clean.is_empty() || origin_clean == "null" {
        return false;
    }

    if let Some(cfg_origin) = allowed_origin.map(str::trim).filter(|s| !s.is_empty()) {
        let cfg_clean = cfg_origin.trim_end_matches('/').to_ascii_lowercase();
        if origin_clean == cfg_clean {
            return true;
        }
        return extract_origin_host(&origin_clean)
            .zip(extract_origin_host(&cfg_clean))
            .is_some_and(|(a, b)| a == b);
    }

    let req_host = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get(HOST))
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    let Some(host_val) = req_host else {
        return false;
    };
    extract_origin_host(&origin_clean).is_some_and(|origin_host| origin_host == host_val)
}

pub fn extract_client_ip(
    headers: &HeaderMap,
    peer: Option<SocketAddr>,
    trust_cf_header: bool,
) -> String {
    let cf_ip = if trust_cf_header {
        headers
            .get("cf-connecting-ip")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
    } else {
        None
    };

    // Use the rightmost X-Forwarded-For hop (appended by the trusted reverse proxy) to prevent client header spoofing.
    let forwarded_ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| {
            s.split(',')
                .rev()
                .map(str::trim)
                .find(|part| !part.is_empty())
        });

    let raw = cf_ip
        .or(forwarded_ip)
        .map(ToString::to_string)
        .or_else(|| peer.map(|a| a.ip().to_string()))
        .unwrap_or_else(|| "unknown".to_string());
    raw.chars().take(64).collect()
}

pub struct ClientIp(pub String);

impl FromRequestParts<Arc<RoomRegistry>> for ClientIp {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<RoomRegistry>,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0);
        Ok(Self(extract_client_ip(
            &parts.headers,
            peer,
            state.config.trust_cf_header,
        )))
    }
}

pub async fn ws_origin_middleware(
    State(registry): State<Arc<RoomRegistry>>,
    req: Request,
    next: Next,
) -> Response {
    if !is_ws_origin_allowed(req.headers(), registry.config.allowed_origin.as_deref()) {
        return (
            StatusCode::FORBIDDEN,
            "Asal koneksi WebSocket (Origin) tidak diizinkan.",
        )
            .into_response();
    }
    next.run(req).await
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    headers: HeaderMap,
    ClientIp(client_ip): ClientIp,
    State(registry): State<Arc<RoomRegistry>>,
) -> impl IntoResponse {
    if !is_ws_origin_allowed(&headers, registry.config.allowed_origin.as_deref()) {
        return (
            StatusCode::FORBIDDEN,
            "Asal koneksi WebSocket (Origin) tidak diizinkan.",
        )
            .into_response();
    }

    if !registry.allow_rate_limit(&format!("ws_upgrade:{client_ip}"), 30, 60) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            "Terlalu sering membuka koneksi WebSocket. Tunggu sebentar ya.",
        )
            .into_response();
    }

    let guard = match registry.try_acquire_ws(&client_ip) {
        Ok(g) => g,
        Err((_code, msg, status)) => {
            let st = StatusCode::from_u16(status).unwrap_or(StatusCode::TOO_MANY_REQUESTS);
            return (st, msg).into_response();
        }
    };

    let max_bytes = registry.config.max_ws_message_bytes;
    ws.max_message_size(max_bytes)
        .max_frame_size(max_bytes)
        .on_upgrade(move |socket| handle_socket(socket, registry, client_ip, guard))
}

async fn handle_socket(
    socket: WebSocket,
    registry: Arc<RoomRegistry>,
    client_ip: String,
    _ws_guard: WsConnectionGuard,
) {
    let conn_id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
    let conn_gate = PropertyOutboundGate::new();
    registry.register_conn_gate(conn_id, conn_gate.clone());

    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (out_tx, mut out_rx) = mpsc::channel::<ServerMessage>(128);
    let (close_tx, mut close_rx) = oneshot::channel::<(u16, String)>();

    let write_gate = conn_gate.clone();
    let write_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                biased;
                res = &mut close_rx => {
                    if let Ok((code, reason)) = res {
                        let _ = ws_sender
                            .send(Message::Close(Some(CloseFrame {
                                code,
                                reason: reason.into(),
                            })))
                            .await;
                    }
                    break;
                }
                maybe_msg = out_rx.recv() => {
                    let Some(msg) = maybe_msg else {
                        break;
                    };
                    if write_gate.is_active() {
                        write_gate.on_dequeued_msg(&msg);
                    }
                    let Ok(text) = serde_json::to_string(&msg) else {
                        continue;
                    };
                    match tokio::time::timeout(
                        Duration::from_secs(15),
                        ws_sender.send(Message::Text(text.into())),
                    )
                    .await
                    {
                        Ok(Ok(())) => {}
                        _ => break,
                    }
                }
            }
        }
        let _ = ws_sender.close().await;
    });

    let mut active_session: Option<(String, String)> = None;
    let mut socket_window_start = Instant::now();
    let mut socket_frames_in_window: u32 = 0;
    let mut socket_abuse_strikes: u32 = 0;
    let mut property_violations = ViolationTracker::new();
    let mut property_close_frame: Option<(u16, String)> = None;
    let idle_timeout = Duration::from_secs(registry.config.ws_idle_timeout_secs);

    while let Ok(Some(Ok(frame))) = tokio::time::timeout(idle_timeout, ws_receiver.next()).await {
        match frame {
            Message::Text(text) => {
                let now = Instant::now();
                if now.duration_since(socket_window_start) >= Duration::from_secs(10) {
                    socket_window_start = now;
                    socket_frames_in_window = 0;
                }
                socket_frames_in_window = socket_frames_in_window.saturating_add(1);
                if socket_frames_in_window > 90 {
                    socket_abuse_strikes = socket_abuse_strikes.saturating_add(1);
                    send_err(
                        &out_tx,
                        "RATE_LIMITED",
                        "Terlalu cepat mengirim aksi. Tunggu sebentar ya.",
                        429,
                    );
                    if socket_abuse_strikes >= 5 {
                        break;
                    }
                    continue;
                }

                let is_property_bound = active_session
                    .as_ref()
                    .and_then(|(code, _)| registry.get_room_game_id(code))
                    == Some(GameId::MejaProperti);
                let is_property_msg = is_property_bound || text.contains("\"property.");

                if is_property_msg {
                    if let Err(g_err) = validate_property_frame(&text) {
                        send_err(&out_tx, g_err.code, &g_err.message, g_err.status);
                        if g_err.close_code == Some(1009) {
                            property_close_frame = Some((1009, g_err.message));
                            break;
                        }
                        if g_err.counts_as_abuse && property_violations.record_violation(now) {
                            property_close_frame = Some((
                                1008,
                                "Pelanggaran berulang pada frame Meja Properti.".to_string(),
                            ));
                            break;
                        }
                        continue;
                    }
                } else if text.len() > registry.config.max_ws_message_bytes {
                    socket_abuse_strikes = socket_abuse_strikes.saturating_add(1);
                    let _ = out_tx.try_send(ServerMessage::Error {
                        code: "PAYLOAD_TOO_LARGE".to_string(),
                        message: "Ukuran pesan melebihi batas maksimum.".to_string(),
                        status: Some(413),
                        retry_after_ms: None,
                    });
                    if socket_abuse_strikes >= 5 {
                        break;
                    }
                    continue;
                }

                let parsed: ClientMessage = match serde_json::from_str(&text) {
                    Ok(m) => m,
                    Err(_) => {
                        socket_abuse_strikes = socket_abuse_strikes.saturating_add(1);
                        let _ = out_tx.try_send(ServerMessage::Error {
                            code: "INVALID_JSON".to_string(),
                            message: "Format pesan WebSocket tidak valid.".to_string(),
                            status: Some(400),
                            retry_after_ms: None,
                        });
                        if is_property_msg && property_violations.record_violation(now) {
                            property_close_frame = Some((
                                1008,
                                "Format pesan Meja Properti berulang kali tidak valid.".to_string(),
                            ));
                            break;
                        }
                        if socket_abuse_strikes >= 5 {
                            break;
                        }
                        continue;
                    }
                };

                process_client_message(
                    parsed,
                    conn_id,
                    &client_ip,
                    &registry,
                    &out_tx,
                    &mut active_session,
                )
                .await;
            }
            Message::Close(_) => break,
            Message::Binary(_) => {
                socket_abuse_strikes = socket_abuse_strikes.saturating_add(1);
                if socket_abuse_strikes >= 5 {
                    break;
                }
            }
            Message::Ping(_) | Message::Pong(_) => {}
        }
    }

    if let Some((room_code, player_id)) = active_session.take() {
        if let Some(sender) = registry.get_sender(&room_code) {
            let cmd = if player_id == "__spectator__" {
                RoomCommand::SpectatorDisconnect { conn_id }
            } else {
                RoomCommand::Disconnect { player_id, conn_id }
            };
            let _ = sender.send(cmd).await;
        }
    }

    if let Some(frame) = property_close_frame {
        let _ = close_tx.send(frame);
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    registry.remove_conn_gate(conn_id);
    drop(out_tx);
    write_task.abort();
}

async fn process_client_message(
    msg: ClientMessage,
    conn_id: u64,
    client_ip: &str,
    registry: &Arc<RoomRegistry>,
    out_tx: &mpsc::Sender<ServerMessage>,
    active_session: &mut Option<(String, String)>,
) {
    match msg {
        ClientMessage::Ping => {
            let _ = out_tx.try_send(ServerMessage::Pong);
        }
        ClientMessage::ListRooms { game } => {
            if !registry.allow_rate_limit(&format!("list:{client_ip}"), 30, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu sering memuat daftar room. Tunggu sebentar ya.",
                    429,
                );
                return;
            }
            let rooms = registry.list_rooms(game);
            let _ = out_tx.try_send(ServerMessage::RoomList { game, rooms });
        }
        ClientMessage::GetRoomInfo { code } => {
            if !registry.allow_rate_limit(&format!("lookup:{client_ip}"), 30, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu banyak memeriksa room. Tunggu sebentar ya.",
                    429,
                );
                return;
            }
            let Some(sender) = registry.get_sender(&code) else {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room tidak ditemukan.", 404);
                return;
            };
            let (tx, rx) = oneshot::channel();
            if sender.send(RoomCommand::GetPublicInfo { reply: tx }).await.is_err() {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room tidak ditemukan.", 404);
                return;
            }
            match rx.await {
                Ok(info) => {
                    let _ = out_tx.try_send(ServerMessage::RoomInfo { info });
                }
                Err(_) => send_err(out_tx, "ROOM_NOT_FOUND", "Room tidak ditemukan.", 404),
            }
        }
        ClientMessage::CreateRoom {
            game,
            player_name,
            visibility,
            max_players,
            config,
        } => {
            if game == GameId::MejaProperti {
                if !registry.config.enable_meja_properti {
                    send_err(
                        out_tx,
                        "FEATURE_DISABLED",
                        "Fitur Meja Properti saat ini sedang dinonaktifkan.",
                        403,
                    );
                    return;
                }
                if !registry.property_store.is_durable()
                    && !registry.config.property_allow_memory_store
                {
                    send_err(
                        out_tx,
                        "DURABLE_STORE_REQUIRED",
                        "Meja Properti memerlukan database PostgreSQL durable (DATABASE_URL).",
                        503,
                    );
                    return;
                }
            }
            if !registry.allow_rate_limit(&format!("create:{client_ip}"), 15, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu banyak membuat room. Tunggu sebentar ya.",
                    429,
                );
                return;
            }
            detach_previous_session(registry, active_session, conn_id).await;
            let default_max = match game {
                crate::protocol::GameId::UnoKlasik
                | crate::protocol::GameId::LudoKayu
                | crate::protocol::GameId::UlarTangga
                | crate::protocol::GameId::SambungKata
                | crate::protocol::GameId::MejaProperti => 4,
                _ => 2,
            };
            let resolved_max = max_players.unwrap_or(default_max);
            match spawn_room_actor(
                registry.clone(),
                game,
                player_name.as_deref(),
                visibility.unwrap_or(Visibility::Public),
                resolved_max,
                config,
                conn_id,
                out_tx.clone(),
                client_ip,
            ) {
                Ok(launched) => {
                    if game == GameId::MejaProperti {
                        if let Some(gate) = registry.get_conn_gate(conn_id) {
                            gate.activate();
                        }
                    }
                    *active_session = Some((launched.code.clone(), launched.player_id.clone()));
                    let _ = out_tx.try_send(ServerMessage::RoomJoined {
                        code: launched.code,
                        game_id: game,
                        player_id: launched.player_id,
                        player_token: launched.player_token,
                        player_index: 0,
                        room: launched.room_snapshot,
                    });
                }
                Err((code, message, status)) => send_err(out_tx, code, &message, status),
            }
        }
        ClientMessage::JoinRoom {
            code,
            guest_name,
            player_id,
            player_token,
            expected_game_id,
            via_directory,
        } => {
            // Rate limit fresh room joins (code guessing prevention); token reconnect bypasses tight cap
            if player_id.as_deref().map(str::trim).unwrap_or("").is_empty()
                && !registry.allow_rate_limit(&format!("lookup:{client_ip}"), 30, 60)
            {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu banyak percobaan masuk room. Tunggu sebentar ya.",
                    429,
                );
                return;
            }
            let Some(sender) = registry.get_sender(&code) else {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room tidak ditemukan.", 404);
                return;
            };
            let normalized = RoomRegistry::normalize_code(&code);
            let (tx, rx) = oneshot::channel();
            if sender
                .send(RoomCommand::Join {
                    conn_id,
                    outbound: out_tx.clone(),
                    guest_name,
                    player_id,
                    player_token,
                    expected_game_id,
                    via_directory,
                    reply: tx,
                })
                .await
                .is_err()
            {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room tidak ditemukan.", 404);
                return;
            }
            match rx.await {
                Ok(Ok((pid, ptoken, pidx, snapshot))) => {
                    if active_session
                        .as_ref()
                        .is_some_and(|(old_code, old_pid)| old_code != &normalized || old_pid != &pid)
                    {
                        detach_previous_session(registry, active_session, conn_id).await;
                    }
                    let game_id = expected_game_id.unwrap_or(crate::protocol::GameId::MejaMemori);
                    let resolved_game = snapshot
                        .get("gameId")
                        .and_then(|v| serde_json::from_value(v.clone()).ok())
                        .unwrap_or(game_id);

                    if resolved_game == GameId::MejaProperti {
                        if let Some(gate) = registry.get_conn_gate(conn_id) {
                            gate.activate();
                        }
                    }

                    *active_session = Some((normalized.clone(), pid.clone()));
                    let _ = out_tx.try_send(ServerMessage::RoomJoined {
                        code: normalized,
                        game_id: resolved_game,
                        player_id: pid,
                        player_token: ptoken,
                        player_index: pidx,
                        room: snapshot,
                    });
                }
                Ok(Err((err_code, message, status))) => send_err(out_tx, err_code, &message, status),
                Err(_) => send_err(out_tx, "ROOM_UNAVAILABLE", "Room sedang tidak tersedia.", 503),
            }
        }
        ClientMessage::RequestJoin {
            code,
            guest_name,
            expected_game_id,
        } => {
            if !registry.allow_rate_limit(&format!("lookup:{client_ip}"), 30, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu banyak mengirim permintaan masuk. Tunggu sebentar ya.",
                    429,
                );
                return;
            }
            let Some(sender) = registry.get_sender(&code) else {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room tidak ditemukan.", 404);
                return;
            };
            let (tx, rx) = oneshot::channel();
            if sender
                .send(RoomCommand::RequestJoin {
                    guest_name,
                    expected_game_id,
                    reply: tx,
                })
                .await
                .is_err()
            {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room tidak ditemukan.", 404);
                return;
            }
            match rx.await {
                Ok(Ok(reply_msg)) => {
                    let _ = out_tx.try_send(reply_msg);
                }
                Ok(Err((err_code, msg, status))) => send_err(out_tx, err_code, &msg, status),
                Err(_) => send_err(out_tx, "ROOM_UNAVAILABLE", "Room tidak merespons.", 503),
            }
        }
        ClientMessage::CheckJoinRequest {
            code,
            request_id,
            request_token,
        } => {
            if !registry.allow_rate_limit(&format!("reqpoll:{client_ip}"), 120, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu sering memeriksa status permintaan masuk.",
                    429,
                );
                return;
            }
            let Some(sender) = registry.get_sender(&code) else {
                let _ = out_tx.try_send(ServerMessage::JoinRequestStatus {
                    status: "expired".to_string(),
                    code: None,
                    player_id: None,
                    player_token: None,
                    player_index: None,
                    room: None,
                    message: Some("Room sudah ditutup atau tidak ditemukan.".to_string()),
                });
                return;
            };
            let (tx, rx) = oneshot::channel();
            if sender
                .send(RoomCommand::CheckJoinRequest {
                    request_id,
                    request_token,
                    reply: tx,
                })
                .await
                .is_err()
            {
                send_err(out_tx, "ROOM_UNAVAILABLE", "Room tidak merespons.", 503);
                return;
            }
            match rx.await {
                Ok(Ok(reply_msg)) => {
                    let _ = out_tx.try_send(reply_msg);
                }
                Ok(Err((err_code, msg, status))) => send_err(out_tx, err_code, &msg, status),
                Err(_) => send_err(out_tx, "ROOM_UNAVAILABLE", "Room tidak merespons.", 503),
            }
        }
        ClientMessage::CancelJoinRequest {
            code,
            request_id,
            request_token,
        } => {
            if !registry.allow_rate_limit(&format!("reqpoll:{client_ip}"), 120, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu sering membatalkan permintaan masuk.",
                    429,
                );
                return;
            }
            let Some(sender) = registry.get_sender(&code) else {
                return;
            };
            let (tx, rx) = oneshot::channel();
            let _ = sender
                .send(RoomCommand::CancelJoinRequest {
                    request_id,
                    request_token,
                    reply: tx,
                })
                .await;
            if let Ok(Err((err_code, msg, status))) = rx.await {
                send_err(out_tx, err_code, &msg, status);
            }
        }
        ClientMessage::JoinTournamentRoom {
            code,
            ticket,
            take_over,
        } => {
            if !registry.allow_rate_limit(&format!("lookup:{client_ip}"), 40, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu banyak percobaan masuk room. Tunggu sebentar ya.",
                    429,
                );
                return;
            }
            let normalized = RoomRegistry::normalize_code(&code);
            let record = match registry
                .tournaments
                .consume_match_ticket(&ticket, &normalized)
            {
                Ok(rec) => rec,
                Err((err_code, msg, status)) => {
                    send_err(out_tx, err_code, &msg, status);
                    return;
                }
            };
            let Some(sender) = registry.get_sender(&normalized) else {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room meja pertandingan belum tersedia.", 404);
                return;
            };
            let (tx, rx) = oneshot::channel();
            if sender
                .send(RoomCommand::JoinTournament {
                    conn_id,
                    outbound: out_tx.clone(),
                    participant_id: record.participant_id,
                    display_name: record.display_name,
                    take_over,
                    reply: tx,
                })
                .await
                .is_err()
            {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room meja pertandingan sudah ditutup.", 404);
                return;
            }
            match rx.await {
                Ok(Ok((pid, ptoken, pidx, snapshot))) => {
                    if active_session
                        .as_ref()
                        .is_some_and(|(old_code, old_pid)| old_code != &normalized || old_pid != &pid)
                    {
                        detach_previous_session(registry, active_session, conn_id).await;
                    }
                    let resolved_game = snapshot
                        .get("gameId")
                        .and_then(|v| serde_json::from_value(v.clone()).ok())
                        .unwrap_or(crate::protocol::GameId::Catur);

                    *active_session = Some((normalized.clone(), pid.clone()));
                    let _ = out_tx.try_send(ServerMessage::RoomJoined {
                        code: normalized,
                        game_id: resolved_game,
                        player_id: pid,
                        player_token: ptoken,
                        player_index: pidx,
                        room: snapshot,
                    });
                }
                Ok(Err((err_code, message, status))) => send_err(out_tx, err_code, &message, status),
                Err(_) => send_err(out_tx, "ROOM_UNAVAILABLE", "Room sedang tidak tersedia.", 503),
            }
        }
        ClientMessage::SpectateTournamentRoom { code } => {
            if !registry.allow_rate_limit(&format!("lookup:{client_ip}"), 40, 60) {
                send_err(
                    out_tx,
                    "RATE_LIMITED",
                    "Terlalu banyak percobaan menonton room. Tunggu sebentar ya.",
                    429,
                );
                return;
            }
            let normalized = RoomRegistry::normalize_code(&code);
            let Some(sender) = registry.get_sender(&normalized) else {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room meja pertandingan tidak ditemukan.", 404);
                return;
            };
            let (tx, rx) = oneshot::channel();
            if sender
                .send(RoomCommand::Spectate {
                    conn_id,
                    outbound: out_tx.clone(),
                    reply: tx,
                })
                .await
                .is_err()
            {
                send_err(out_tx, "ROOM_NOT_FOUND", "Room meja pertandingan sudah ditutup.", 404);
                return;
            }
            match rx.await {
                Ok(Ok((resolved_game, snapshot))) => {
                    detach_previous_session(registry, active_session, conn_id).await;
                    *active_session = Some((normalized.clone(), "__spectator__".to_string()));
                    let _ = out_tx.try_send(ServerMessage::RoomJoined {
                        code: normalized,
                        game_id: resolved_game,
                        player_id: "__spectator__".to_string(),
                        player_token: String::new(),
                        player_index: 99,
                        room: snapshot,
                    });
                }
                Ok(Err((err_code, message, status))) => send_err(out_tx, err_code, &message, status),
                Err(_) => send_err(out_tx, "ROOM_UNAVAILABLE", "Room sedang tidak tersedia.", 503),
            }
        }
        other => {
            let Some((room_code, player_id)) = active_session.clone() else {
                send_err(
                    out_tx,
                    "NOT_IN_ROOM",
                    "Anda belum terhubung ke room mana pun.",
                    401,
                );
                return;
            };
            if matches!(
                other,
                ClientMessage::PropertyAction(_) | ClientMessage::PropertySync(_)
            ) {
                if registry.get_room_game_id(&room_code) != Some(GameId::MejaProperti) {
                    send_err(
                        out_tx,
                        "WRONG_GAME",
                        "Pesan property.* hanya berlaku di room Meja Properti.",
                        400,
                    );
                    return;
                }
                let is_spectator = player_id == "__spectator__";
                let kind = match &other {
                    ClientMessage::PropertySync(_) => PropertyLimitKind::Sync,
                    _ => PropertyLimitKind::Action,
                };
                if is_spectator && matches!(kind, PropertyLimitKind::Action) {
                    send_err(
                        out_tx,
                        "SPECTATOR_READ_ONLY",
                        "Mode penonton hanya dapat melihat pertandingan.",
                        403,
                    );
                    return;
                }
                if let Err(retry_ms) = registry.property_rate_limiter.check_and_consume(
                    conn_id,
                    &player_id,
                    &room_code,
                    kind,
                    Instant::now(),
                ) {
                    let _ = out_tx.try_send(ServerMessage::Error {
                        code: "RATE_LIMITED".to_string(),
                        message: "Terlalu cepat mengirim aksi Meja Properti.".to_string(),
                        status: Some(429),
                        retry_after_ms: Some(retry_ms),
                    });
                    return;
                }
                let Some(sender) = registry.get_sender(&room_code) else {
                    *active_session = None;
                    send_err(out_tx, "ROOM_NOT_FOUND", "Room sudah ditutup.", 404);
                    return;
                };
                let (tx, rx) = oneshot::channel();
                let cmd = match other {
                    ClientMessage::PropertyAction(wire) => RoomCommand::PropertyAction {
                        player_id,
                        wire,
                        reply: tx,
                    },
                    ClientMessage::PropertySync(sync) => RoomCommand::PropertySync {
                        viewer_id: (!is_spectator).then_some(player_id),
                        room_id: sync.room_id,
                        match_id: sync.match_id,
                        last_revision: sync.last_revision,
                        outbound: out_tx.clone(),
                        reply: tx,
                    },
                    _ => unreachable!(),
                };
                match sender.try_send(cmd) {
                    Ok(()) => {}
                    Err(tokio::sync::mpsc::error::TrySendError::Full(_)) => {
                        let _ = out_tx.try_send(ServerMessage::Error {
                            code: "SERVER_BUSY".to_string(),
                            message: "Antrean room sedang penuh, coba lagi sebentar.".to_string(),
                            status: Some(503),
                            retry_after_ms: Some(200),
                        });
                        return;
                    }
                    Err(tokio::sync::mpsc::error::TrySendError::Closed(_)) => {
                        *active_session = None;
                        send_err(out_tx, "ROOM_CLOSED", "Room sudah ditutup.", 404);
                        return;
                    }
                }
                if let Ok(Err((err_code, message, status))) = rx.await {
                    send_err(out_tx, err_code, &message, status);
                }
                return;
            }
            let is_leave = matches!(other, ClientMessage::LeaveRoom);
            if player_id == "__spectator__" {
                if is_leave {
                    detach_previous_session(registry, active_session, conn_id).await;
                } else {
                    send_err(
                        out_tx,
                        "SPECTATOR_READ_ONLY",
                        "Mode penonton hanya dapat melihat pertandingan.",
                        403,
                    );
                }
                return;
            }
            let Some(sender) = registry.get_sender(&room_code) else {
                *active_session = None;
                send_err(out_tx, "ROOM_NOT_FOUND", "Room sudah ditutup.", 404);
                return;
            };
            let (tx, rx) = oneshot::channel();
            if sender
                .send(RoomCommand::PlayerAction {
                    player_id,
                    msg: other,
                    reply: tx,
                })
                .await
                .is_err()
            {
                *active_session = None;
                send_err(out_tx, "ROOM_CLOSED", "Room sudah ditutup.", 404);
                return;
            }
            if is_leave {
                *active_session = None;
            }
            if let Ok(Err((err_code, message, status))) = rx.await {
                send_err(out_tx, err_code, &message, status);
            }
        }
    }
}

async fn detach_previous_session(
    registry: &Arc<RoomRegistry>,
    active_session: &mut Option<(String, String)>,
    conn_id: u64,
) {
    if let Some((old_code, old_pid)) = active_session.take() {
        if let Some(old_sender) = registry.get_sender(&old_code) {
            let cmd = if old_pid == "__spectator__" {
                RoomCommand::SpectatorDisconnect { conn_id }
            } else {
                RoomCommand::Disconnect {
                    player_id: old_pid,
                    conn_id,
                }
            };
            let _ = old_sender.send(cmd).await;
        }
    }
}

fn send_err(
    out_tx: &mpsc::Sender<ServerMessage>,
    code: &str,
    message: &str,
    status: u16,
) {
    let _ = out_tx.try_send(ServerMessage::Error {
        code: code.to_string(),
        message: message.to_string(),
        status: Some(status),
        retry_after_ms: None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;

    #[test]
    fn ws_origin_check_blocks_cross_origin_and_null() {
        let mut h_bad = HeaderMap::new();
        h_bad.insert(HOST, "mejamain.web.id".parse().unwrap());
        h_bad.insert(ORIGIN, "https://evil.example".parse().unwrap());
        assert!(!is_ws_origin_allowed(&h_bad, None));

        let mut h_null = HeaderMap::new();
        h_null.insert(HOST, "mejamain.web.id".parse().unwrap());
        h_null.insert(ORIGIN, "null".parse().unwrap());
        assert!(!is_ws_origin_allowed(&h_null, None));

        let mut h_ok = HeaderMap::new();
        h_ok.insert("x-forwarded-host", "mejamain.web.id".parse().unwrap());
        h_ok.insert(ORIGIN, "https://mejamain.web.id".parse().unwrap());
        assert!(is_ws_origin_allowed(&h_ok, None));
        assert!(!is_ws_origin_allowed(&h_bad, Some("https://mejamain.web.id")));
        assert!(is_ws_origin_allowed(&h_ok, Some("https://mejamain.web.id")));
    }

    #[test]
    fn registry_rate_limit_and_ws_cap_enforced() {
        let mut cfg = AppConfig::from_env();
        cfg.max_ws_per_ip = 2;
        let reg = Arc::new(RoomRegistry::new(cfg));

        let g1 = reg.try_acquire_ws("1.2.3.4").unwrap();
        let g2 = reg.try_acquire_ws("1.2.3.4").unwrap();
        assert!(reg.try_acquire_ws("1.2.3.4").is_err());
        drop(g1);
        drop(g2);
        assert!(reg.try_acquire_ws("1.2.3.4").is_ok());

        for _ in 0..15 {
            assert!(reg.allow_rate_limit("create:1.2.3.4", 15, 60));
        }
        assert!(!reg.allow_rate_limit("create:1.2.3.4", 15, 60));
    }

    #[test]
    fn extract_client_ip_uses_rightmost_xff_and_ignores_spoofed_cf_by_default() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", "9.9.9.9, 203.0.113.5".parse().unwrap());
        h.insert("cf-connecting-ip", "1.1.1.1".parse().unwrap());
        assert_eq!(extract_client_ip(&h, None, false), "203.0.113.5");
        assert_eq!(extract_client_ip(&h, None, true), "1.1.1.1");
    }
}
