use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};
use tokio::sync::{mpsc, oneshot};

use crate::protocol::{ClientMessage, ServerMessage, Visibility};
use crate::room::actor::{spawn_room_actor, RoomCommand};
use crate::room::registry::RoomRegistry;

static NEXT_CONN_ID: AtomicU64 = AtomicU64::new(1);

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(registry): State<Arc<RoomRegistry>>,
) -> impl IntoResponse {
    let max_bytes = registry.config.max_ws_message_bytes;
    ws.max_message_size(max_bytes)
        .max_frame_size(max_bytes)
        .on_upgrade(move |socket| handle_socket(socket, registry))
}

async fn handle_socket(socket: WebSocket, registry: Arc<RoomRegistry>) {
    let conn_id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<ServerMessage>();

    let write_task = tokio::spawn(async move {
        while let Some(msg) = out_rx.recv().await {
            let Ok(text) = serde_json::to_string(&msg) else {
                continue;
            };
            if ws_sender.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
        let _ = ws_sender.close().await;
    });

    let mut active_session: Option<(String, String)> = None;

    while let Some(Ok(frame)) = ws_receiver.next().await {
        match frame {
            Message::Text(text) => {
                if text.len() > registry.config.max_ws_message_bytes {
                    let _ = out_tx.send(ServerMessage::Error {
                        code: "PAYLOAD_TOO_LARGE".to_string(),
                        message: "Ukuran pesan melebihi batas maksimum.".to_string(),
                        status: Some(413),
                    });
                    continue;
                }

                let parsed: ClientMessage = match serde_json::from_str(&text) {
                    Ok(m) => m,
                    Err(_) => {
                        let _ = out_tx.send(ServerMessage::Error {
                            code: "INVALID_JSON".to_string(),
                            message: "Format pesan WebSocket tidak valid.".to_string(),
                            status: Some(400),
                        });
                        continue;
                    }
                };

                process_client_message(
                    parsed,
                    conn_id,
                    &registry,
                    &out_tx,
                    &mut active_session,
                )
                .await;
            }
            Message::Close(_) => break,
            Message::Ping(_) | Message::Pong(_) | Message::Binary(_) => {}
        }
    }

    if let Some((room_code, player_id)) = active_session.take() {
        if let Some(sender) = registry.get_sender(&room_code) {
            let _ = sender
                .send(RoomCommand::Disconnect { player_id, conn_id })
                .await;
        }
    }

    drop(out_tx);
    write_task.abort();
}

async fn process_client_message(
    msg: ClientMessage,
    conn_id: u64,
    registry: &Arc<RoomRegistry>,
    out_tx: &mpsc::UnboundedSender<ServerMessage>,
    active_session: &mut Option<(String, String)>,
) {
    match msg {
        ClientMessage::Ping => {
            let _ = out_tx.send(ServerMessage::Pong);
        }
        ClientMessage::ListRooms { game } => {
            let rooms = registry.list_rooms(game);
            let _ = out_tx.send(ServerMessage::RoomList { game, rooms });
        }
        ClientMessage::GetRoomInfo { code } => {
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
                    let _ = out_tx.send(ServerMessage::RoomInfo { info });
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
            detach_previous_session(registry, active_session, conn_id).await;
            let default_max = match game {
                crate::protocol::GameId::UnoKlasik => 4,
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
            ) {
                Ok(launched) => {
                    *active_session = Some((launched.code.clone(), launched.player_id.clone()));
                    let _ = out_tx.send(ServerMessage::RoomJoined {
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

                    *active_session = Some((normalized.clone(), pid.clone()));
                    let _ = out_tx.send(ServerMessage::RoomJoined {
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
                    let _ = out_tx.send(reply_msg);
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
            let Some(sender) = registry.get_sender(&code) else {
                let _ = out_tx.send(ServerMessage::JoinRequestStatus {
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
                    let _ = out_tx.send(reply_msg);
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
            let is_leave = matches!(other, ClientMessage::LeaveRoom);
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
            let _ = old_sender
                .send(RoomCommand::Disconnect {
                    player_id: old_pid,
                    conn_id,
                })
                .await;
        }
    }
}

fn send_err(
    out_tx: &mpsc::UnboundedSender<ServerMessage>,
    code: &str,
    message: &str,
    status: u16,
) {
    let _ = out_tx.send(ServerMessage::Error {
        code: code.to_string(),
        message: message.to_string(),
        status: Some(status),
    });
}
