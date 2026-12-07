use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

use crate::chat::{now_ms, RoomChatState};
use crate::games::chess::CaturEngine;
use crate::games::ludo::LudoEngine;
use crate::games::memory::MejaMemoriEngine;
use crate::games::sequence::UrutKilatEngine;
use crate::games::snakes::UlarTanggaEngine;
use crate::games::uno::UnoEngine;
use crate::games::{GameEngine, GameError, RoomPlayerMeta};
use crate::protocol::{
    ClientMessage, EmotePayload, GameId, JoinRequestDto, RoomPublicInfo, RoomSummary,
    ServerMessage, Visibility, VoiceSignalPayload,
};
use crate::room::registry::{sanitize_name, timing_safe_eq, RoomRegistry};

const ALLOWED_EMOTES: &[&str] = &[
    "mock", "laugh", "smug", "sweat", "angry", "clap", "cry", "gloom", "star",
];

#[derive(Debug, Clone, PartialEq, Eq)]
enum RequestStatus {
    Pending,
    Approved,
    Rejected,
}

#[derive(Debug, Clone)]
struct JoinRequestEntry {
    id: String,
    token: String,
    name: String,
    status: RequestStatus,
    reason: Option<String>,
    approved_player_id: Option<String>,
    approved_player_token: Option<String>,
    approved_player_index: Option<usize>,
    created_at_ms: u64,
    updated_at_ms: u64,
}

struct SeatConnection {
    token: String,
    active_conn_id: Option<u64>,
    outbound: Option<mpsc::Sender<ServerMessage>>,
    grace_deadline: Option<Instant>,
    last_emote_ms: u64,
}

pub enum RoomCommand {
    GetPublicInfo {
        reply: oneshot::Sender<RoomPublicInfo>,
    },
    Join {
        conn_id: u64,
        outbound: mpsc::Sender<ServerMessage>,
        guest_name: Option<String>,
        player_id: Option<String>,
        player_token: Option<String>,
        expected_game_id: Option<GameId>,
        via_directory: bool,
        reply: oneshot::Sender<Result<(String, String, usize, Value), (&'static str, String, u16)>>,
    },
    RequestJoin {
        guest_name: Option<String>,
        expected_game_id: Option<GameId>,
        reply: oneshot::Sender<Result<ServerMessage, (&'static str, String, u16)>>,
    },
    CheckJoinRequest {
        request_id: String,
        request_token: String,
        reply: oneshot::Sender<Result<ServerMessage, (&'static str, String, u16)>>,
    },
    CancelJoinRequest {
        request_id: String,
        request_token: String,
        reply: oneshot::Sender<Result<(), (&'static str, String, u16)>>,
    },
    PlayerAction {
        player_id: String,
        msg: ClientMessage,
        reply: oneshot::Sender<Result<(), (&'static str, String, u16)>>,
    },
    Disconnect {
        player_id: String,
        conn_id: u64,
    },
    Shutdown,
}

pub fn clamp_max_players(game_id: GameId, raw: usize) -> usize {
    match game_id {
        GameId::UnoKlasik | GameId::UlarTangga => raw.clamp(2, 6),
        GameId::Catur => 2,
        GameId::MejaMemori | GameId::UrutKilat | GameId::LudoKayu => raw.clamp(2, 4),
    }
}

pub fn create_engine(
    game_id: GameId,
    max_players: usize,
    config: &Value,
) -> Result<Box<dyn GameEngine>, GameError> {
    let clamped = clamp_max_players(game_id, max_players);
    match game_id {
        GameId::MejaMemori => Ok(Box::new(MejaMemoriEngine::new(clamped, config)?)),
        GameId::UnoKlasik => Ok(Box::new(UnoEngine::new(clamped, config)?)),
        GameId::UrutKilat => Ok(Box::new(UrutKilatEngine::new(clamped, config)?)),
        GameId::Catur => Ok(Box::new(CaturEngine::new(clamped, config)?)),
        GameId::LudoKayu => Ok(Box::new(LudoEngine::new(clamped, config)?)),
        GameId::UlarTangga => Ok(Box::new(UlarTanggaEngine::new(clamped, config)?)),
    }
}

pub struct RoomLaunchResult {
    pub code: String,
    pub player_id: String,
    pub player_token: String,
    pub room_snapshot: Value,
}

#[allow(clippy::too_many_arguments)]
pub fn spawn_room_actor(
    registry: Arc<RoomRegistry>,
    game_id: GameId,
    host_name: Option<&str>,
    visibility: Visibility,
    max_players: usize,
    config: Value,
    host_conn_id: u64,
    host_outbound: mpsc::Sender<ServerMessage>,
    creator_ip: &str,
) -> Result<RoomLaunchResult, (&'static str, String, u16)> {
    if registry.room_count() >= registry.config.max_rooms {
        return Err((
            "SERVER_FULL",
            "Kapasitas room server sedang penuh. Coba lagi sebentar.".to_string(),
            503,
        ));
    }
    if !registry.can_create_room_for_ip(creator_ip) {
        return Err((
            "TOO_MANY_ROOMS",
            "Batas maksimum room aktif per koneksi sudah tercapai. Tutup room lama dulu.".to_string(),
            429,
        ));
    }

    let max_players = clamp_max_players(game_id, max_players);
    let code = registry.generate_code().ok_or((
        "CODE_GEN_FAILED",
        "Gagal membuat kode room baru. Silakan coba lagi.".to_string(),
        500,
    ))?;

    let mut engine = create_engine(game_id, max_players, &config)
        .map_err(|e| (e.code, e.message, e.status))?;

    let host_id = format!("p_{}", Uuid::new_v4().simple());
    let host_token = Uuid::new_v4().simple().to_string();
    let clean_host_name = sanitize_name(host_name, "Pemain 1");

    let host_meta = RoomPlayerMeta {
        id: host_id.clone(),
        name: clean_host_name,
        is_bot: false,
        connected: true,
        ready: true,
        surrendered: false,
    };
    engine.on_player_joined(&host_meta);

    let now_instant = Instant::now();
    let now_epoch = now_ms();

    let mut actor = RoomActor {
        code: code.clone(),
        registry: registry.clone(),
        visibility,
        max_players,
        host_player_id: host_id.clone(),
        players: vec![host_meta],
        seats: HashMap::new(),
        join_requests: HashMap::new(),
        chat: RoomChatState::new(),
        engine,
        emote_seq: 0,
        created_at_ms: now_epoch,
        updated_at_ms: now_epoch,
        last_activity: now_instant,
    };
    actor.chat.mark_player_joined(&host_id);

    actor.seats.insert(
        host_id.clone(),
        SeatConnection {
            token: host_token.clone(),
            active_conn_id: Some(host_conn_id),
            outbound: Some(host_outbound),
            grace_deadline: None,
            last_emote_ms: 0,
        },
    );

    let snapshot = actor.serialize_for_viewer(Some(&host_id));
    let summary = actor.build_summary();
    let (tx, rx) = mpsc::channel(128);
    registry.insert_room(code.clone(), tx, summary, creator_ip);

    tokio::spawn(async move {
        actor.run(rx).await;
    });

    Ok(RoomLaunchResult {
        code,
        player_id: host_id,
        player_token: host_token,
        room_snapshot: snapshot,
    })
}

struct RoomActor {
    code: String,
    registry: Arc<RoomRegistry>,
    visibility: Visibility,
    max_players: usize,
    host_player_id: String,
    players: Vec<RoomPlayerMeta>,
    seats: HashMap<String, SeatConnection>,
    join_requests: HashMap<String, JoinRequestEntry>,
    chat: RoomChatState,
    engine: Box<dyn GameEngine>,
    emote_seq: u64,
    created_at_ms: u64,
    updated_at_ms: u64,
    last_activity: Instant,
}

impl RoomActor {
    async fn run(mut self, mut rx: mpsc::Receiver<RoomCommand>) {
        loop {
            let next_wake = self.next_wake_instant();
            tokio::select! {
                maybe_cmd = rx.recv() => {
                    let Some(cmd) = maybe_cmd else {
                        break;
                    };
                    if !self.handle_command(cmd) {
                        break;
                    }
                }
                _ = tokio::time::sleep_until(tokio::time::Instant::from_std(next_wake)) => {
                    if !self.handle_tick(Instant::now()) {
                        break;
                    }
                }
            }
        }

        // Reject any pending join requests and remove all entries from DashMap
        self.reject_all_pending("Room telah ditutup.");
        self.registry.remove_room(&self.code);
        tracing::debug!(room = %self.code, "RoomActor stopped and cleaned up");
    }

    fn next_wake_instant(&self) -> Instant {
        let mut wake = self.last_activity
            + Duration::from_secs(self.registry.config.room_idle_ttl_secs);

        for seat in self.seats.values() {
            if let Some(dl) = seat.grace_deadline {
                if dl < wake {
                    wake = dl;
                }
            }
        }
        if let Some(engine_dl) = self.engine.next_deadline() {
            if engine_dl < wake {
                wake = engine_dl;
            }
        }
        wake
    }

    fn handle_tick(&mut self, now: Instant) -> bool {
        // 1. Check expired grace periods for disconnected players
        let expired_ids: Vec<String> = self
            .seats
            .iter()
            .filter_map(|(pid, seat)| match seat.grace_deadline {
                Some(dl) if !self.is_connected(pid) && now >= dl => Some(pid.clone()),
                _ => None,
            })
            .collect();

        if !expired_ids.is_empty() {
            for pid in expired_ids {
                self.evict_after_grace(&pid);
            }
            if !self.has_any_humans() {
                return false;
            }
            self.broadcast_state();
            self.registry.update_summary(self.build_summary());
        }

        // 2. Engine timer tick
        let step = self.engine.on_timer(&mut self.players);
        if step.state_changed {
            self.reassign_host_if_needed();
            self.touch();
            self.broadcast_state();
            self.registry.update_summary(self.build_summary());
        }

        // 3. Idle room TTL check when no socket is currently attached
        let active_conns = self.players.iter().filter(|p| p.connected).count();
        let idle_limit = Duration::from_secs(self.registry.config.room_idle_ttl_secs);
        if active_conns == 0 && now.duration_since(self.last_activity) >= idle_limit {
            return false;
        }

        true
    }

    fn is_connected(&self, player_id: &str) -> bool {
        self.players
            .iter()
            .find(|p| p.id == player_id)
            .is_some_and(|p| p.connected)
    }

    fn has_any_humans(&self) -> bool {
        self.players.iter().any(|p| !p.is_bot)
    }

    fn touch(&mut self) {
        self.updated_at_ms = now_ms();
        self.last_activity = Instant::now();
    }

    fn build_summary(&self) -> RoomSummary {
        let host_name = self
            .players
            .iter()
            .find(|p| p.id == self.host_player_id)
            .or_else(|| self.players.first())
            .map(|p| p.name.clone())
            .unwrap_or_else(|| "Host".to_string());

        RoomSummary {
            code: self.code.clone(),
            game_id: self.engine.game_id(),
            host_name,
            status: self.engine.summary_status().to_string(),
            raw_status: self.engine.status_str(),
            visibility: self.visibility,
            player_count: self.players.len(),
            max_players: self.max_players,
            created_at: self.created_at_ms,
            updated_at: self.updated_at_ms,
            extra: self.engine.summary_extra(),
        }
    }

    fn build_public_info(&self) -> RoomPublicInfo {
        RoomPublicInfo {
            code: self.code.clone(),
            game_id: self.engine.game_id(),
            game_name: self.engine.game_id().display_name().to_string(),
            status: self.engine.status_str(),
            player_count: self.players.len(),
            max_players: self.max_players,
        }
    }

    fn serialize_for_viewer(&mut self, viewer_id: Option<&str>) -> Value {
        self.prune_join_requests();
        let mut obj = self.engine.serialize_for_viewer(viewer_id, &self.players);
        if let Some(map) = obj.as_object_mut() {
            map.insert("code".into(), json!(self.code));
            map.insert("visibility".into(), json!(self.visibility.as_str()));
            map.insert("hostPlayerId".into(), json!(self.host_player_id));
            map.insert(
                "chatMessages".into(),
                json!(self.chat.history_for_player(viewer_id)),
            );
            let chat_tag = viewer_id
                .map(|vid| self.chat.player_tag(vid))
                .unwrap_or_default();
            map.insert("yourChatTag".into(), json!(chat_tag));

            let is_host = viewer_id == Some(self.host_player_id.as_str());
            map.insert("isHost".into(), json!(is_host));
            let join_requests: Vec<JoinRequestDto> = if is_host {
                self.pending_requests_for_host()
            } else {
                Vec::new()
            };
            map.insert("joinRequests".into(), json!(join_requests));

            // Grace countdown info for any disconnected players
            let now = Instant::now();
            let disconnected: HashMap<&str, u64> = self
                .seats
                .iter()
                .filter_map(|(pid, seat)| {
                    seat.grace_deadline
                        .map(|dl| (pid.as_str(), dl.saturating_duration_since(now).as_secs()))
                })
                .collect();
            map.insert("graceRemainingSecs".into(), json!(disconnected));
        }
        obj
    }

    fn broadcast_state(&mut self) {
        let targets: Vec<(String, mpsc::Sender<ServerMessage>)> = self
            .seats
            .iter()
            .filter_map(|(pid, seat)| seat.outbound.as_ref().map(|tx| (pid.clone(), tx.clone())))
            .collect();

        for (pid, tx) in targets {
            let snapshot = self.serialize_for_viewer(Some(&pid));
            let _ = tx.try_send(ServerMessage::RoomState(snapshot));
        }
    }

    fn broadcast_msg(&self, msg: &ServerMessage) {
        for seat in self.seats.values() {
            if let Some(tx) = &seat.outbound {
                let _ = tx.try_send(msg.clone());
            }
        }
    }

    fn prune_join_requests(&mut self) {
        let now = now_ms();
        self.join_requests.retain(|_, req| {
            let ttl = if req.status == RequestStatus::Pending {
                10 * 60 * 1000
            } else {
                2 * 60 * 1000
            };
            now.saturating_sub(req.updated_at_ms) <= ttl
        });
    }

    fn pending_requests_for_host(&self) -> Vec<JoinRequestDto> {
        let mut list: Vec<JoinRequestDto> = self
            .join_requests
            .values()
            .filter(|r| r.status == RequestStatus::Pending)
            .map(|r| JoinRequestDto {
                id: r.id.clone(),
                name: r.name.clone(),
                created_at: r.created_at_ms,
            })
            .collect();
        list.sort_by_key(|r| r.created_at);
        list
    }

    fn reject_all_pending(&mut self, reason: &str) {
        let now = now_ms();
        for req in self.join_requests.values_mut() {
            if req.status == RequestStatus::Pending {
                req.status = RequestStatus::Rejected;
                req.reason = Some(reason.to_string());
                req.updated_at_ms = now;
            }
        }
    }

    fn reassign_host_if_needed(&mut self) {
        let host_still_valid = self
            .players
            .iter()
            .any(|p| p.id == self.host_player_id && !p.is_bot && !p.surrendered);
        if host_still_valid {
            return;
        }
        let replacement = self
            .players
            .iter()
            .find(|p| !p.is_bot && !p.surrendered)
            .or_else(|| self.players.iter().find(|p| !p.is_bot))
            .map(|p| p.id.clone());

        if let Some(new_host_id) = replacement {
            self.host_player_id = new_host_id.clone();
            if let Some(p) = self.players.iter_mut().find(|p| p.id == new_host_id) {
                p.ready = true;
            }
        }
    }

    fn remove_player_seat(&mut self, player_id: &str) {
        self.players.retain(|p| p.id != player_id);
        self.seats.remove(player_id);
        self.chat.remove_player(player_id);
    }

    fn evict_after_grace(&mut self, player_id: &str) {
        let was_host = self.host_player_id == player_id;
        if self.engine.is_lobby() {
            self.remove_player_seat(player_id);
            self.engine.on_player_left_lobby(player_id);
            if was_host {
                self.reassign_host_if_needed();
            }
        } else {
            if let Some(p) = self.players.iter_mut().find(|p| p.id == player_id) {
                p.surrendered = true;
                p.connected = false;
            }
            if let Some(seat) = self.seats.get_mut(player_id) {
                seat.grace_deadline = None;
            }
            let _ = self.engine.on_player_surrender(player_id, &mut self.players);
            if was_host {
                self.reassign_host_if_needed();
            }
        }
        self.touch();
    }

    fn handle_command(&mut self, cmd: RoomCommand) -> bool {
        match cmd {
            RoomCommand::GetPublicInfo { reply } => {
                let _ = reply.send(self.build_public_info());
            }
            RoomCommand::Join {
                conn_id,
                outbound,
                guest_name,
                player_id,
                player_token,
                expected_game_id,
                via_directory,
                reply,
            } => {
                let res = self.handle_join(
                    conn_id,
                    outbound,
                    guest_name,
                    player_id,
                    player_token,
                    expected_game_id,
                    via_directory,
                );
                let _ = reply.send(res);
            }
            RoomCommand::RequestJoin {
                guest_name,
                expected_game_id,
                reply,
            } => {
                let res = self.handle_request_join(guest_name, expected_game_id);
                let _ = reply.send(res);
            }
            RoomCommand::CheckJoinRequest {
                request_id,
                request_token,
                reply,
            } => {
                let res = self.handle_check_request(&request_id, &request_token);
                let _ = reply.send(res);
            }
            RoomCommand::CancelJoinRequest {
                request_id,
                request_token,
                reply,
            } => {
                let res = self.handle_cancel_request(&request_id, &request_token);
                let _ = reply.send(res);
            }
            RoomCommand::PlayerAction {
                player_id,
                msg,
                reply,
            } => {
                let (res, keep_running) = self.handle_player_action(&player_id, msg);
                let _ = reply.send(res);
                if !keep_running {
                    return false;
                }
            }
            RoomCommand::Disconnect { player_id, conn_id } => {
                self.handle_disconnect(&player_id, conn_id);
            }
            RoomCommand::Shutdown => {
                return false;
            }
        }
        true
    }

    #[allow(clippy::too_many_arguments)]
    fn handle_join(
        &mut self,
        conn_id: u64,
        outbound: mpsc::Sender<ServerMessage>,
        guest_name: Option<String>,
        player_id: Option<String>,
        player_token: Option<String>,
        expected_game_id: Option<GameId>,
        _via_directory: bool,
    ) -> Result<(String, String, usize, Value), (&'static str, String, u16)> {
        if let Some(exp) = expected_game_id {
            if exp != self.engine.game_id() {
                return Err((
                    "WRONG_GAME",
                    format!(
                        "Kode room {} adalah milik permainan {}, bukan permainan yang sedang Anda buka.",
                        self.code,
                        self.engine.game_id().display_name()
                    ),
                    400,
                ));
            }
        }

        // Reconnect flow via saved `playerId` (+ `playerToken`)
        if let Some(pid) = player_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let idx = self
                .players
                .iter()
                .position(|p| p.id == pid)
                .ok_or(("FORBIDDEN", "Pemain tidak terdaftar di room ini.".to_string(), 403))?;

            let seat = self
                .seats
                .get_mut(pid)
                .ok_or(("UNAUTHORIZED", "Sesi pemain tidak valid.".to_string(), 401))?;

            let provided_token = player_token.as_deref().unwrap_or("");
            if !timing_safe_eq(&seat.token, provided_token) {
                return Err((
                    "UNAUTHORIZED",
                    "Token sesi pemain tidak valid atau kedaluwarsa.".to_string(),
                    401,
                ));
            }

            // Replace old connection & cancel grace period; dropping old `outbound` cleanly closes stale WS
            seat.active_conn_id = Some(conn_id);
            seat.outbound = Some(outbound);
            seat.grace_deadline = None;
            let token_copy = seat.token.clone();

            self.players[idx].connected = true;
            if let Some(raw_name) = guest_name.as_deref().filter(|s| !s.trim().is_empty()) {
                let clean = sanitize_name(Some(raw_name), &self.players[idx].name);
                self.players[idx].name = clean.clone();
                self.engine.on_player_renamed(pid, &clean);
            }

            self.touch();
            self.broadcast_state();
            self.registry.update_summary(self.build_summary());

            let snapshot = self.serialize_for_viewer(Some(pid));
            return Ok((pid.to_string(), token_copy, idx, snapshot));
        }

        if self.visibility == Visibility::Private {
            return Err((
                "PRIVATE_ROOM_REQUIRES_APPROVAL",
                "Room ini bersifat Privat. Kirim permintaan masuk dan tunggu persetujuan Host."
                    .to_string(),
                403,
            ));
        }

        if !self.engine.is_lobby() {
            return Err(("ALREADY_STARTED", "Pertandingan sedang berlangsung.".to_string(), 409));
        }

        if self.players.len() >= self.max_players {
            return Err((
                "ROOM_FULL",
                format!("Room sudah penuh (maksimal {} pemain).", self.max_players),
                409,
            ));
        }

        let connected_total = self.seats.values().filter(|s| s.outbound.is_some()).count();
        if connected_total >= self.registry.config.max_listeners_per_room {
            return Err((
                "LISTENER_LIMIT",
                "Batas koneksi live untuk room ini sudah tercapai.".to_string(),
                429,
            ));
        }

        let idx = self.players.len();
        let new_id = format!("p_{}", Uuid::new_v4().simple());
        let new_token = Uuid::new_v4().simple().to_string();
        let fallback_name = format!("Pemain {}", idx + 1);
        let clean_name = sanitize_name(guest_name.as_deref(), &fallback_name);

        let meta = RoomPlayerMeta {
            id: new_id.clone(),
            name: clean_name,
            is_bot: false,
            connected: true,
            ready: false,
            surrendered: false,
        };
        self.players.push(meta.clone());
        self.seats.insert(
            new_id.clone(),
            SeatConnection {
                token: new_token.clone(),
                active_conn_id: Some(conn_id),
                outbound: Some(outbound),
                grace_deadline: None,
                last_emote_ms: 0,
            },
        );
        self.engine.on_player_joined(&meta);
        self.chat.mark_player_joined(&new_id);

        self.touch();
        self.broadcast_state();
        self.registry.update_summary(self.build_summary());

        let snapshot = self.serialize_for_viewer(Some(&new_id));
        Ok((new_id, new_token, idx, snapshot))
    }

    fn handle_disconnect(&mut self, player_id: &str, conn_id: u64) {
        let Some(seat) = self.seats.get_mut(player_id) else {
            return;
        };
        // Critical anti-race guard: ignore stale socket disconnect if a newer socket took over
        if seat.active_conn_id != Some(conn_id) {
            return;
        }

        seat.active_conn_id = None;
        seat.outbound = None;
        seat.grace_deadline =
            Some(Instant::now() + Duration::from_secs(self.registry.config.grace_period_secs));

        if let Some(p) = self.players.iter_mut().find(|p| p.id == player_id) {
            p.connected = false;
        }

        self.touch();
        self.broadcast_state();
    }

    fn handle_request_join(
        &mut self,
        guest_name: Option<String>,
        expected_game_id: Option<GameId>,
    ) -> Result<ServerMessage, (&'static str, String, u16)> {
        if let Some(exp) = expected_game_id {
            if exp != self.engine.game_id() {
                return Err((
                    "WRONG_GAME",
                    format!("Kode room ini bukan untuk permainan {}.", exp.display_name()),
                    400,
                ));
            }
        }
        if self.players.len() >= self.max_players {
            return Err(("ROOM_FULL", "Room sudah penuh.".to_string(), 409));
        }

        self.prune_join_requests();
        let pending_count = self
            .join_requests
            .values()
            .filter(|r| r.status == RequestStatus::Pending)
            .count();
        if pending_count >= 12 {
            return Err((
                "TOO_MANY_REQUESTS",
                "Antrean permintaan masuk untuk room ini sedang penuh. Coba lagi sebentar."
                    .to_string(),
                429,
            ));
        }

        let request_id = format!("req_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let request_token = Uuid::new_v4().simple().to_string();
        let clean_name = sanitize_name(guest_name.as_deref(), "Tamu");
        let now = now_ms();

        self.join_requests.insert(
            request_id.clone(),
            JoinRequestEntry {
                id: request_id.clone(),
                token: request_token.clone(),
                name: clean_name,
                status: RequestStatus::Pending,
                reason: None,
                approved_player_id: None,
                approved_player_token: None,
                approved_player_index: None,
                created_at_ms: now,
                updated_at_ms: now,
            },
        );

        self.touch();
        self.broadcast_state();

        let host_name = self
            .players
            .iter()
            .find(|p| p.id == self.host_player_id)
            .map(|p| p.name.clone())
            .unwrap_or_else(|| "Host".to_string());

        Ok(ServerMessage::JoinRequestCreated {
            request_id,
            request_token,
            status: "pending".to_string(),
            code: self.code.clone(),
            host_name,
        })
    }

    fn handle_check_request(
        &mut self,
        request_id: &str,
        request_token: &str,
    ) -> Result<ServerMessage, (&'static str, String, u16)> {
        self.prune_join_requests();
        let req_opt = self.join_requests.get(request_id.trim()).cloned();
        let Some(req) = req_opt else {
            return Ok(ServerMessage::JoinRequestStatus {
                status: "expired".to_string(),
                code: None,
                player_id: None,
                player_token: None,
                player_index: None,
                room: None,
                message: Some("Permintaan masuk sudah kedaluwarsa.".to_string()),
            });
        };

        if !timing_safe_eq(&req.token, request_token) {
            return Err(("UNAUTHORIZED", "Token permintaan tidak valid.".to_string(), 401));
        }

        match req.status {
            RequestStatus::Approved => {
                let room_val = req
                    .approved_player_id
                    .as_deref()
                    .map(|pid| self.serialize_for_viewer(Some(pid)));
                Ok(ServerMessage::JoinRequestStatus {
                    status: "approved".to_string(),
                    code: Some(self.code.clone()),
                    player_id: req.approved_player_id,
                    player_token: req.approved_player_token,
                    player_index: req.approved_player_index,
                    room: room_val,
                    message: None,
                })
            }
            RequestStatus::Rejected => Ok(ServerMessage::JoinRequestStatus {
                status: "rejected".to_string(),
                code: None,
                player_id: None,
                player_token: None,
                player_index: None,
                room: None,
                message: Some(
                    req.reason
                        .unwrap_or_else(|| "Host menolak permintaan masuk Anda.".to_string()),
                ),
            }),
            RequestStatus::Pending => {
                if self.players.len() >= self.max_players {
                    if let Some(entry) = self.join_requests.get_mut(request_id.trim()) {
                        entry.status = RequestStatus::Rejected;
                        entry.reason = Some("Kursi room sudah penuh.".to_string());
                        entry.updated_at_ms = now_ms();
                    }
                    return Ok(ServerMessage::JoinRequestStatus {
                        status: "rejected".to_string(),
                        code: None,
                        player_id: None,
                        player_token: None,
                        player_index: None,
                        room: None,
                        message: Some("Kursi room sudah penuh.".to_string()),
                    });
                }
                Ok(ServerMessage::JoinRequestStatus {
                    status: "pending".to_string(),
                    code: Some(self.code.clone()),
                    player_id: None,
                    player_token: None,
                    player_index: None,
                    room: None,
                    message: None,
                })
            }
        }
    }

    fn handle_cancel_request(
        &mut self,
        request_id: &str,
        request_token: &str,
    ) -> Result<(), (&'static str, String, u16)> {
        if let Some(req) = self.join_requests.get(request_id.trim()) {
            if !timing_safe_eq(&req.token, request_token) {
                return Err(("UNAUTHORIZED", "Token permintaan tidak valid.".to_string(), 401));
            }
            self.join_requests.remove(request_id.trim());
            self.touch();
            self.broadcast_state();
        }
        Ok(())
    }

    fn require_player(&self, player_id: &str) -> Result<usize, (&'static str, String, u16)> {
        self.players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or(("FORBIDDEN", "Pemain tidak terdaftar di room ini.".to_string(), 403))
    }

    fn require_host(&self, player_id: &str) -> Result<usize, (&'static str, String, u16)> {
        let idx = self.require_player(player_id)?;
        if self.host_player_id != player_id {
            return Err((
                "FORBIDDEN",
                "Hanya Host room yang dapat melakukan tindakan ini.".to_string(),
                403,
            ));
        }
        Ok(idx)
    }

    fn handle_player_action(
        &mut self,
        player_id: &str,
        msg: ClientMessage,
    ) -> (Result<(), (&'static str, String, u16)>, bool) {
        match msg {
            ClientMessage::RespondJoinRequest { request_id, accept } => {
                if let Err(e) = self.require_host(player_id) {
                    return (Err(e), true);
                }
                self.prune_join_requests();
                let req_key = request_id.trim().to_string();
                let Some(existing) = self.join_requests.get(&req_key).cloned() else {
                    return (
                        Err((
                            "REQUEST_NOT_FOUND",
                            "Permintaan masuk tidak ditemukan atau sudah diproses.".to_string(),
                            404,
                        )),
                        true,
                    );
                };
                if existing.status != RequestStatus::Pending {
                    return (
                        Err((
                            "REQUEST_NOT_FOUND",
                            "Permintaan masuk sudah diproses.".to_string(),
                            404,
                        )),
                        true,
                    );
                }
                if !accept {
                    if let Some(entry) = self.join_requests.get_mut(&req_key) {
                        entry.status = RequestStatus::Rejected;
                        entry.reason = Some("Host menolak permintaan masuk Anda.".to_string());
                        entry.updated_at_ms = now_ms();
                    }
                    self.touch();
                    self.broadcast_state();
                    return (Ok(()), true);
                }
                if self.players.len() >= self.max_players {
                    return (
                        Err(("ROOM_FULL", "Kursi room sudah penuh.".to_string(), 409)),
                        true,
                    );
                }

                let guest_id = format!("p_{}", Uuid::new_v4().simple());
                let guest_token = Uuid::new_v4().simple().to_string();
                let guest_idx = self.players.len();
                let meta = RoomPlayerMeta {
                    id: guest_id.clone(),
                    name: existing.name.clone(),
                    is_bot: false,
                    connected: false,
                    ready: !self.engine.is_lobby(),
                    surrendered: false,
                };
                self.players.push(meta.clone());
                self.seats.insert(
                    guest_id.clone(),
                    SeatConnection {
                        token: guest_token.clone(),
                        active_conn_id: None,
                        outbound: None,
                        grace_deadline: Some(
                            Instant::now()
                                + Duration::from_secs(self.registry.config.grace_period_secs),
                        ),
                        last_emote_ms: 0,
                    },
                );
                self.engine.on_player_joined(&meta);
                self.chat.mark_player_joined(&guest_id);

                if let Some(entry) = self.join_requests.get_mut(&req_key) {
                    entry.status = RequestStatus::Approved;
                    entry.approved_player_id = Some(guest_id);
                    entry.approved_player_token = Some(guest_token);
                    entry.approved_player_index = Some(guest_idx);
                    entry.updated_at_ms = now_ms();
                }

                self.touch();
                self.broadcast_state();
                self.registry.update_summary(self.build_summary());
                (Ok(()), true)
            }
            ClientMessage::UpdateConfig {
                max_players,
                visibility,
                config,
            } => {
                if let Err(e) = self.require_host(player_id) {
                    return (Err(e), true);
                }
                if !self.engine.is_lobby() {
                    return (
                        Err((
                            "INVALID_STATE",
                            "Pengaturan hanya dapat diubah saat berada di ruang tunggu.".to_string(),
                            409,
                        )),
                        true,
                    );
                }
                let raw_max = max_players.unwrap_or(self.max_players);
                let next_max = clamp_max_players(self.engine.game_id(), raw_max);
                if next_max < self.players.len() {
                    return (
                        Err((
                            "ROOM_TOO_SMALL",
                            format!("Sudah ada {} pemain di room ini.", self.players.len()),
                            409,
                        )),
                        true,
                    );
                }
                if let Err(e) = self.engine.update_config(&config, next_max) {
                    return (Err((e.code, e.message, e.status)), true);
                }
                self.max_players = next_max;
                if let Some(v) = visibility {
                    self.visibility = v;
                }
                self.touch();
                self.broadcast_state();
                self.registry.update_summary(self.build_summary());
                (Ok(()), true)
            }
            ClientMessage::SetReady { ready } => {
                let idx = match self.require_player(player_id) {
                    Ok(i) => i,
                    Err(e) => return (Err(e), true),
                };
                if let Err(e) = self.engine.set_ready(player_id, ready) {
                    return (Err((e.code, e.message, e.status)), true);
                }
                if self.players[idx].id == self.host_player_id
                    && self.engine.game_id() == GameId::UnoKlasik
                {
                    self.players[idx].ready = true;
                } else {
                    let current = self.players[idx].ready;
                    self.players[idx].ready = ready.unwrap_or(!current);
                }
                self.touch();
                self.broadcast_state();
                (Ok(()), true)
            }
            ClientMessage::KickPlayer { target_player_id } => {
                if let Err(e) = self.require_host(player_id) {
                    return (Err(e), true);
                }
                if !self.engine.is_lobby() {
                    return (
                        Err((
                            "INVALID_STATE",
                            "Pemain hanya dapat dikeluarkan saat di ruang tunggu.".to_string(),
                            409,
                        )),
                        true,
                    );
                }
                let target = target_player_id.trim();
                if target.is_empty() || target == self.host_player_id {
                    return (
                        Err(("CANNOT_KICK_HOST", "Target kick tidak valid.".to_string(), 400)),
                        true,
                    );
                }
                if !self.players.iter().any(|p| p.id == target) {
                    return (
                        Err(("TARGET_NOT_FOUND", "Pemain tidak ditemukan di room.".to_string(), 404)),
                        true,
                    );
                }

                if let Some(seat) = self.seats.get(target) {
                    if let Some(tx) = &seat.outbound {
                        let _ = tx.try_send(ServerMessage::Kicked {
                            code: self.code.clone(),
                            player_id: target.to_string(),
                            message: "Anda telah dikeluarkan dari room oleh Host.".to_string(),
                        });
                    }
                }
                self.remove_player_seat(target);
                self.engine.on_player_left_lobby(target);
                self.touch();
                self.broadcast_state();
                self.registry.update_summary(self.build_summary());
                (Ok(()), true)
            }
            ClientMessage::StartGame { config } => {
                if let Err(e) = self.require_host(player_id) {
                    return (Err(e), true);
                }
                if let Err(e) = self.engine.start_game(&mut self.players, &config) {
                    return (Err((e.code, e.message, e.status)), true);
                }
                if self.players.len() >= self.max_players {
                    self.reject_all_pending("Kursi room sudah penuh.");
                }
                self.touch();
                self.broadcast_state();
                self.registry.update_summary(self.build_summary());
                (Ok(()), true)
            }
            ClientMessage::SendChat { message } => {
                let idx = match self.require_player(player_id) {
                    Ok(i) => i,
                    Err(e) => return (Err(e), true),
                };
                let name = self.players[idx].name.clone();
                match self.chat.append_message(player_id, &name, idx as isize, &message) {
                    Ok(dto) => {
                        self.touch();
                        self.broadcast_msg(&ServerMessage::ChatMessage(dto));
                        (Ok(()), true)
                    }
                    Err((code, msg, status)) => (Err((code, msg.to_string(), status)), true),
                }
            }
            ClientMessage::SendEmote { emote_id } => {
                let idx = match self.require_player(player_id) {
                    Ok(i) => i,
                    Err(e) => return (Err(e), true),
                };
                let clean = emote_id.trim().to_lowercase();
                if !ALLOWED_EMOTES.contains(&clean.as_str()) {
                    return (
                        Err(("INVALID_EMOTE", "Emote tidak dikenal.".to_string(), 400)),
                        true,
                    );
                }
                let now = now_ms();
                if let Some(seat) = self.seats.get_mut(player_id) {
                    if now.saturating_sub(seat.last_emote_ms) < 1200 {
                        return (Ok(()), true);
                    }
                    seat.last_emote_ms = now;
                }
                self.emote_seq += 1;
                let payload = EmotePayload {
                    id: format!("{now}_{}", self.emote_seq),
                    player_id: player_id.to_string(),
                    player_name: self.players[idx].name.clone(),
                    emote_id: clean,
                    at: now,
                };
                self.touch();
                self.broadcast_msg(&ServerMessage::EmoteCast(payload));
                (Ok(()), true)
            }
            ClientMessage::VoiceSignal { kind, to_peer, data } => {
                let idx = match self.require_player(player_id) {
                    Ok(i) => i,
                    Err(e) => return (Err(e), true),
                };
                let clean_kind = kind.trim().to_ascii_lowercase();
                const ALLOWED_VOICE_KINDS: &[&str] =
                    &["join", "hello", "leave", "offer", "answer", "ice"];
                if !ALLOWED_VOICE_KINDS.contains(&clean_kind.as_str()) {
                    return (
                        Err(("INVALID_VOICE", "Jenis sinyal voice tidak valid.".to_string(), 400)),
                        true,
                    );
                }
                let clean_to = to_peer
                    .as_deref()
                    .map(|s| s.trim().chars().take(32).collect::<String>())
                    .filter(|s| !s.is_empty());
                if matches!(clean_kind.as_str(), "offer" | "answer" | "ice" | "hello")
                    && clean_to.is_none()
                {
                    return (
                        Err((
                            "INVALID_VOICE",
                            "Target peer sinyal voice wajib diisi.".to_string(),
                            400,
                        )),
                        true,
                    );
                }
                if let Some(ref val) = data {
                    if let Ok(serialized) = serde_json::to_string(val) {
                        if serialized.len() > 12_000 {
                            return (
                                Err((
                                    "INVALID_VOICE",
                                    "Payload sinyal voice terlalu besar.".to_string(),
                                    413,
                                )),
                                true,
                            );
                        }
                    }
                }
                let from_peer = self.chat.player_tag(player_id);
                let payload = VoiceSignalPayload {
                    kind: clean_kind,
                    from_peer,
                    from_name: self.players[idx].name.clone(),
                    from_seat: idx as isize,
                    to_peer: clean_to.clone(),
                    data,
                    at: now_ms(),
                };
                let msg = ServerMessage::VoiceSignal(payload);
                for (pid, seat) in &self.seats {
                    if pid == player_id {
                        continue;
                    }
                    if let Some(ref target_peer) = clean_to {
                        if self.chat.player_tag(pid) != *target_peer {
                            continue;
                        }
                    }
                    if let Some(tx) = &seat.outbound {
                        let _ = tx.try_send(msg.clone());
                    }
                }
                self.touch();
                (Ok(()), true)
            }
            ClientMessage::Surrender => {
                let idx = match self.require_player(player_id) {
                    Ok(i) => i,
                    Err(e) => return (Err(e), true),
                };
                self.players[idx].surrendered = true;
                let _ = self.engine.on_player_surrender(player_id, &mut self.players);
                self.reassign_host_if_needed();
                self.touch();
                self.broadcast_state();
                self.registry.update_summary(self.build_summary());
                (Ok(()), true)
            }
            ClientMessage::ReturnToLobby => {
                if let Err(e) = self.require_host(player_id) {
                    return (Err(e), true);
                }
                if !self.engine.is_lobby() {
                    self.engine.on_host_reset_to_lobby(&mut self.players);
                    for p in &mut self.players {
                        p.ready = false;
                        p.surrendered = false;
                    }
                    self.touch();
                    self.broadcast_state();
                    self.registry.update_summary(self.build_summary());
                } else {
                    self.broadcast_state();
                }
                (Ok(()), true)
            }
            ClientMessage::LeaveRoom => {
                if self.require_player(player_id).is_err() {
                    return (Ok(()), true);
                }
                let was_host = self.host_player_id == player_id;
                let was_active = !self.engine.is_lobby();
                self.remove_player_seat(player_id);

                if !self.has_any_humans() {
                    return (Ok(()), false);
                }

                if self.engine.game_id() == GameId::MejaMemori && (was_host || was_active) {
                    for p in &mut self.players {
                        p.surrendered = false;
                        p.ready = false;
                    }
                    self.reassign_host_if_needed();
                    self.engine.on_host_reset_to_lobby(&mut self.players);
                } else {
                    let _ = self.engine.on_player_leave(player_id, &mut self.players);
                    if was_host {
                        self.reassign_host_if_needed();
                    }
                }

                self.touch();
                self.broadcast_state();
                self.registry.update_summary(self.build_summary());
                (Ok(()), true)
            }
            other => {
                if self.require_player(player_id).is_err() {
                    return (
                        Err(("FORBIDDEN", "Pemain tidak terdaftar di room ini.".to_string(), 403)),
                        true,
                    );
                }
                match self.engine.handle_action(player_id, &other, &mut self.players) {
                    Ok(step) => {
                        if step.state_changed {
                            self.touch();
                            self.broadcast_state();
                            self.registry.update_summary(self.build_summary());
                        }
                        (Ok(()), true)
                    }
                    Err(e) => (Err((e.code, e.message, e.status)), true),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;

    #[tokio::test]
    async fn reconnect_conn_id_prevents_stale_disconnect_from_marking_offline() {
        let mut cfg = AppConfig::from_env();
        cfg.grace_period_secs = 45;
        let registry = Arc::new(RoomRegistry::new(cfg));

        let (tx1, _rx1) = mpsc::channel(16);
        let launch = spawn_room_actor(
            registry.clone(),
            GameId::MejaMemori,
            Some("Host"),
            Visibility::Public,
            2,
            json!({}),
            1,
            tx1,
            "10.0.0.1",
        )
        .unwrap();

        let sender = registry.get_sender(&launch.code).unwrap();

        // Simulate new socket (conn_id = 2) reconnecting with same playerId & playerToken
        let (tx2, _rx2) = mpsc::channel(16);
        let (rep_tx, rep_rx) = oneshot::channel();
        sender
            .send(RoomCommand::Join {
                conn_id: 2,
                outbound: tx2,
                guest_name: None,
                player_id: Some(launch.player_id.clone()),
                player_token: Some(launch.player_token.clone()),
                expected_game_id: Some(GameId::MejaMemori),
                via_directory: false,
                reply: rep_tx,
            })
            .await
            .unwrap();
        let (_, _, _, snap_after_reconnect) = rep_rx.await.unwrap().unwrap();
        assert_eq!(snap_after_reconnect["players"][0]["connected"], json!(true));

        // Now stale socket (conn_id = 1) fires Disconnect: MUST NOT flip connected to false!
        sender
            .send(RoomCommand::Disconnect {
                player_id: launch.player_id.clone(),
                conn_id: 1,
            })
            .await
            .unwrap();

        // Send a chat to inspect latest state snapshot
        let (tx3, _rx3) = mpsc::channel(16);
        let (rep2_tx, rep2_rx) = oneshot::channel();
        sender
            .send(RoomCommand::Join {
                conn_id: 3,
                outbound: tx3,
                guest_name: None,
                player_id: Some(launch.player_id.clone()),
                player_token: Some(launch.player_token.clone()),
                expected_game_id: None,
                via_directory: false,
                reply: rep2_tx,
            })
            .await
            .unwrap();
        let (_, _, _, snap_final) = rep2_rx.await.unwrap().unwrap();
        assert_eq!(snap_final["players"][0]["connected"], json!(true));

        let _ = sender.send(RoomCommand::Shutdown).await;
    }

    #[tokio::test]
    async fn leaving_last_human_cleans_up_dashmap_completely() {
        let cfg = AppConfig::from_env();
        let registry = Arc::new(RoomRegistry::new(cfg));

        let (tx, _rx) = mpsc::channel(16);
        let launch = spawn_room_actor(
            registry.clone(),
            GameId::MejaMemori,
            Some("Host"),
            Visibility::Public,
            2,
            json!({}),
            10,
            tx,
            "10.0.0.2",
        )
        .unwrap();

        assert_eq!(registry.room_count(), 1);
        let sender = registry.get_sender(&launch.code).unwrap();
        let (rep_tx, rep_rx) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: launch.player_id,
                msg: ClientMessage::LeaveRoom,
                reply: rep_tx,
            })
            .await
            .unwrap();
        let _ = rep_rx.await;

        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(registry.room_count(), 0);
        assert!(registry.list_rooms(None).is_empty());
    }

    #[tokio::test]
    async fn private_room_blocks_direct_join_and_allows_midgame_host_acc() {
        let cfg = AppConfig::from_env();
        let registry = Arc::new(RoomRegistry::new(cfg));

        let (tx_host, _rx_host) = mpsc::channel(16);
        let launch = spawn_room_actor(
            registry.clone(),
            GameId::UnoKlasik,
            Some("HostPriv"),
            Visibility::Private,
            4,
            json!({ "variant": "classic" }),
            10,
            tx_host,
            "10.0.0.3",
        )
        .unwrap();

        let sender = registry.get_sender(&launch.code).unwrap();

        // Direct join MUST be blocked for Private rooms even with via_directory: false
        let (tx_dir, _rx_dir) = mpsc::channel(16);
        let (rep_dir_tx, rep_dir_rx) = oneshot::channel();
        sender
            .send(RoomCommand::Join {
                conn_id: 2,
                outbound: tx_dir,
                guest_name: Some("Sneaky".to_string()),
                player_id: None,
                player_token: None,
                expected_game_id: Some(GameId::UnoKlasik),
                via_directory: false,
                reply: rep_dir_tx,
            })
            .await
            .unwrap();
        let dir_err = rep_dir_rx.await.unwrap().unwrap_err();
        assert_eq!(dir_err.0, "PRIVATE_ROOM_REQUIRES_APPROVAL");

        // Approve P2 in lobby so game can start with 2 players
        let (rep_rq1, rx_rq1) = oneshot::channel();
        sender
            .send(RoomCommand::RequestJoin {
                guest_name: Some("P2".to_string()),
                expected_game_id: Some(GameId::UnoKlasik),
                reply: rep_rq1,
            })
            .await
            .unwrap();
        let req1 = rx_rq1.await.unwrap().unwrap();
        let (req1_id, req1_tok) = match req1 {
            ServerMessage::JoinRequestCreated {
                request_id,
                request_token,
                ..
            } => (request_id, request_token),
            other => panic!("unexpected msg: {other:?}"),
        };

        let (rep_acc1, rx_acc1) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: launch.player_id.clone(),
                msg: ClientMessage::RespondJoinRequest {
                    request_id: req1_id.clone(),
                    accept: true,
                },
                reply: rep_acc1,
            })
            .await
            .unwrap();
        rx_acc1.await.unwrap().unwrap();

        let (rep_chk1, rx_chk1) = oneshot::channel();
        sender
            .send(RoomCommand::CheckJoinRequest {
                request_id: req1_id,
                request_token: req1_tok,
                reply: rep_chk1,
            })
            .await
            .unwrap();
        let p2_id = match rx_chk1.await.unwrap().unwrap() {
            ServerMessage::JoinRequestStatus { player_id, .. } => player_id.unwrap(),
            other => panic!("unexpected msg: {other:?}"),
        };

        let (rep_rdy, rx_rdy) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: p2_id,
                msg: ClientMessage::SetReady { ready: Some(true) },
                reply: rep_rdy,
            })
            .await
            .unwrap();
        rx_rdy.await.unwrap().unwrap();

        let (rep_start, rx_start) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: launch.player_id.clone(),
                msg: ClientMessage::StartGame {
                    config: json!({}),
                },
                reply: rep_start,
            })
            .await
            .unwrap();
        rx_start.await.unwrap().unwrap();

        // Mid-game: 3rd player sends RequestJoin for open seat (2/4)
        let (rep_rq2, rx_rq2) = oneshot::channel();
        sender
            .send(RoomCommand::RequestJoin {
                guest_name: Some("LateP3".to_string()),
                expected_game_id: Some(GameId::UnoKlasik),
                reply: rep_rq2,
            })
            .await
            .unwrap();
        let req2 = rx_rq2.await.unwrap().unwrap();
        let (req2_id, req2_tok) = match req2 {
            ServerMessage::JoinRequestCreated {
                request_id,
                request_token,
                ..
            } => (request_id, request_token),
            other => panic!("unexpected msg: {other:?}"),
        };

        // Host ACCs P3 mid-game!
        let (rep_acc2, rx_acc2) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: launch.player_id.clone(),
                msg: ClientMessage::RespondJoinRequest {
                    request_id: req2_id.clone(),
                    accept: true,
                },
                reply: rep_acc2,
            })
            .await
            .unwrap();
        rx_acc2.await.unwrap().unwrap();

        let (rep_chk, rx_chk) = oneshot::channel();
        sender
            .send(RoomCommand::CheckJoinRequest {
                request_id: req2_id,
                request_token: req2_tok,
                reply: rep_chk,
            })
            .await
            .unwrap();
        let chk = rx_chk.await.unwrap().unwrap();
        match chk {
            ServerMessage::JoinRequestStatus { status, room, .. } => {
                assert_eq!(status, "approved");
                let r = room.unwrap();
                assert_eq!(r["players"].as_array().unwrap().len(), 3);
                assert_eq!(r["players"][2]["waitingNextRound"], json!(true));
            }
            other => panic!("unexpected msg: {other:?}"),
        }

        let _ = sender.send(RoomCommand::Shutdown).await;
    }

    #[tokio::test]
    async fn uno_leave_room_midgame_surrenders_and_removes_player_name() {
        let cfg = AppConfig::from_env();
        let registry = Arc::new(RoomRegistry::new(cfg));

        let (tx_host, _rx_host) = mpsc::channel(16);
        let host = spawn_room_actor(
            registry.clone(),
            GameId::UnoKlasik,
            Some("HostLeave"),
            Visibility::Public,
            3,
            json!({ "variant": "classic" }),
            10,
            tx_host,
            "10.0.0.4",
        )
        .unwrap();

        let sender = registry.get_sender(&host.code).unwrap();

        // P2 joins
        let (tx_p2, _rx_p2) = mpsc::channel(16);
        let (rep_p2, rx_p2) = oneshot::channel();
        sender
            .send(RoomCommand::Join {
                conn_id: 11,
                outbound: tx_p2,
                guest_name: Some("GuestTwo".to_string()),
                player_id: None,
                player_token: None,
                expected_game_id: Some(GameId::UnoKlasik),
                via_directory: false,
                reply: rep_p2,
            })
            .await
            .unwrap();
        let (p2_id, p2_tok, _, _) = rx_p2.await.unwrap().unwrap();

        // P2 sets ready and host starts 2-player game
        let (rep_rdy, rx_rdy) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: p2_id.clone(),
                msg: ClientMessage::SetReady { ready: Some(true) },
                reply: rep_rdy,
            })
            .await
            .unwrap();
        rx_rdy.await.unwrap().unwrap();

        let (rep_start, rx_start) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: host.player_id.clone(),
                msg: ClientMessage::StartGame { config: json!({}) },
                reply: rep_start,
            })
            .await
            .unwrap();
        rx_start.await.unwrap().unwrap();

        // P2 leaves mid-game -> should trigger GAME_OVER win for Host AND remove GuestTwo from players list
        let (rep_lv, rx_lv) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: p2_id.clone(),
                msg: ClientMessage::LeaveRoom,
                reply: rep_lv,
            })
            .await
            .unwrap();
        rx_lv.await.unwrap().unwrap();

        let (tx_host2, _rx_host2) = mpsc::channel(16);
        let (rep_snap, rx_snap) = oneshot::channel();
        sender
            .send(RoomCommand::Join {
                conn_id: 12,
                outbound: tx_host2,
                guest_name: None,
                player_id: Some(host.player_id.clone()),
                player_token: Some(host.player_token.clone()),
                expected_game_id: Some(GameId::UnoKlasik),
                via_directory: false,
                reply: rep_snap,
            })
            .await
            .unwrap();
        let (_, _, _, snap) = rx_snap.await.unwrap().unwrap();
        assert_eq!(snap["status"], json!("GAME_OVER"));
        assert_eq!(snap["winnerId"], json!(host.player_id));
        let players_arr = snap["players"].as_array().unwrap();
        assert_eq!(players_arr.len(), 1);
        assert_eq!(players_arr[0]["name"], json!("HostLeave"));
        assert!(!players_arr.iter().any(|p| p["id"] == json!(p2_id)));

        drop(p2_tok);
        let _ = sender.send(RoomCommand::Shutdown).await;
    }

    #[tokio::test]
    async fn clamps_max_players_and_enforces_per_ip_room_limit() {
        let mut cfg = AppConfig::from_env();
        cfg.max_rooms_per_ip = 2;
        let registry = Arc::new(RoomRegistry::new(cfg));

        let (tx1, _rx1) = mpsc::channel(8);
        let r1 = spawn_room_actor(
            registry.clone(),
            GameId::MejaMemori,
            Some("HostOne"),
            Visibility::Public,
            999,
            json!({}),
            1,
            tx1,
            "192.0.2.10",
        )
        .unwrap();
        assert_eq!(r1.room_snapshot["maxPlayers"], json!(4));

        let (tx2, _rx2) = mpsc::channel(8);
        let r2 = spawn_room_actor(
            registry.clone(),
            GameId::UnoKlasik,
            Some("HostTwo"),
            Visibility::Public,
            999,
            json!({}),
            2,
            tx2,
            "192.0.2.10",
        )
        .unwrap();
        assert_eq!(r2.room_snapshot["maxPlayers"], json!(6));

        let (tx3, _rx3) = mpsc::channel(8);
        let err = spawn_room_actor(
            registry.clone(),
            GameId::UnoKlasik,
            Some("HostThree"),
            Visibility::Public,
            4,
            json!({}),
            3,
            tx3,
            "192.0.2.10",
        )
        .err()
        .unwrap();
        assert_eq!(err.0, "TOO_MANY_ROOMS");

        for code in [r1.code, r2.code] {
            if let Some(s) = registry.get_sender(&code) {
                let _ = s.send(RoomCommand::Shutdown).await;
            }
        }
    }

    #[tokio::test]
    async fn host_return_to_lobby_resets_match_and_notifies_all_players() {
        let cfg = AppConfig::from_env();
        let registry = Arc::new(RoomRegistry::new(cfg));

        for (game_id, lobby_key, lobby_val) in [
            (GameId::UnoKlasik, "status", "LOBBY"),
            (GameId::MejaMemori, "status", "waiting"),
            (GameId::Catur, "status", "lobby"),
            (GameId::LudoKayu, "status", "lobby"),
            (GameId::UlarTangga, "status", "lobby"),
        ] {
            let (tx_host, mut rx_host) = mpsc::channel(32);
            let host = spawn_room_actor(
                registry.clone(),
                game_id,
                Some("HostOne"),
                Visibility::Public,
                2,
                json!({}),
                100,
                tx_host,
                "192.0.2.50",
            )
            .unwrap();
            assert_eq!(host.room_snapshot["isHost"], json!(true));
            let sender = registry.get_sender(&host.code).unwrap();

            let (tx_p2, mut rx_p2) = mpsc::channel(32);
            let (rep_p2, rx_p2_join) = oneshot::channel();
            sender
                .send(RoomCommand::Join {
                    conn_id: 101,
                    outbound: tx_p2,
                    guest_name: Some("GuestTwo".to_string()),
                    player_id: None,
                    player_token: None,
                    expected_game_id: Some(game_id),
                    via_directory: false,
                    reply: rep_p2,
                })
                .await
                .unwrap();
            let (p2_id, _p2_tok, _, _) = rx_p2_join.await.unwrap().unwrap();

            if game_id != GameId::MejaMemori {
                let (rep_rdy, rx_rdy) = oneshot::channel();
                sender
                    .send(RoomCommand::PlayerAction {
                        player_id: p2_id.clone(),
                        msg: ClientMessage::SetReady { ready: Some(true) },
                        reply: rep_rdy,
                    })
                    .await
                    .unwrap();
                rx_rdy.await.unwrap().unwrap();
            }

            let (rep_st, rx_st) = oneshot::channel();
            sender
                .send(RoomCommand::PlayerAction {
                    player_id: host.player_id.clone(),
                    msg: ClientMessage::StartGame { config: json!({}) },
                    reply: rep_st,
                })
                .await
                .unwrap();
            rx_st.await.unwrap().unwrap();

            // Guest cannot return room to lobby
            let (rep_deny, rx_deny) = oneshot::channel();
            sender
                .send(RoomCommand::PlayerAction {
                    player_id: p2_id.clone(),
                    msg: ClientMessage::ReturnToLobby,
                    reply: rep_deny,
                })
                .await
                .unwrap();
            let err = rx_deny.await.unwrap().unwrap_err();
            assert_eq!(err.2, 403);

            // Drain prior outbound messages
            while rx_host.try_recv().is_ok() {}
            while rx_p2.try_recv().is_ok() {}

            // Host returns everyone to lobby
            let (rep_ret, rx_ret) = oneshot::channel();
            sender
                .send(RoomCommand::PlayerAction {
                    player_id: host.player_id.clone(),
                    msg: ClientMessage::ReturnToLobby,
                    reply: rep_ret,
                })
                .await
                .unwrap();
            rx_ret.await.unwrap().unwrap();

            let host_msg = rx_host.recv().await.expect("host should receive RoomState");
            let guest_msg = rx_p2.recv().await.expect("guest should receive RoomState");
            for msg in [host_msg, guest_msg] {
                match msg {
                    ServerMessage::RoomState(snap) => {
                        assert_eq!(snap[lobby_key], json!(lobby_val));
                        assert_eq!(snap["players"].as_array().unwrap().len(), 2);
                    }
                    other => panic!("unexpected msg: {other:?}"),
                }
            }

            let _ = sender.send(RoomCommand::Shutdown).await;
        }
    }

    #[tokio::test]
    async fn catur_serializes_is_host_for_host_and_guest_and_starts_match() {
        let cfg = AppConfig::from_env();
        let registry = Arc::new(RoomRegistry::new(cfg));

        let (tx_host, mut rx_host) = mpsc::channel(32);
        let host = spawn_room_actor(
            registry.clone(),
            GameId::Catur,
            Some("HostChess"),
            Visibility::Public,
            2,
            json!({}),
            200,
            tx_host,
            "192.0.2.60",
        )
        .unwrap();
        assert_eq!(host.room_snapshot["isHost"], json!(true));
        let sender = registry.get_sender(&host.code).unwrap();

        // Guest joins the chess room
        let (tx_p2, mut rx_p2) = mpsc::channel(32);
        let (rep_p2, rx_p2_join) = oneshot::channel();
        sender
            .send(RoomCommand::Join {
                conn_id: 201,
                outbound: tx_p2,
                guest_name: Some("Penantan".to_string()),
                player_id: None,
                player_token: None,
                expected_game_id: Some(GameId::Catur),
                via_directory: false,
                reply: rep_p2,
            })
            .await
            .unwrap();
        let (p2_id, _p2_tok, _, snap_p2) = rx_p2_join.await.unwrap().unwrap();
        assert_eq!(snap_p2["isHost"], json!(false));

        match rx_host.recv().await.expect("host should receive RoomState on join") {
            ServerMessage::RoomState(snap) => {
                assert_eq!(snap["isHost"], json!(true));
                assert_eq!(snap["players"].as_array().unwrap().len(), 2);
            }
            other => panic!("unexpected msg: {other:?}"),
        }

        // Guest presses Ready
        let (rep_rdy, rx_rdy) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: p2_id.clone(),
                msg: ClientMessage::SetReady { ready: Some(true) },
                reply: rep_rdy,
            })
            .await
            .unwrap();
        rx_rdy.await.unwrap().unwrap();

        while rx_host.try_recv().is_ok() {}
        while rx_p2.try_recv().is_ok() {}

        // Host starts the match
        let (rep_st, rx_st) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: host.player_id.clone(),
                msg: ClientMessage::StartGame { config: json!({}) },
                reply: rep_st,
            })
            .await
            .unwrap();
        rx_st.await.unwrap().unwrap();

        match rx_host.recv().await.expect("host should receive RoomState on start") {
            ServerMessage::RoomState(snap) => {
                assert_eq!(snap["status"], json!("playing"));
                assert_eq!(snap["isHost"], json!(true));
                assert!(!snap["game"].is_null());
            }
            other => panic!("unexpected msg: {other:?}"),
        }
        match rx_p2.recv().await.expect("guest should receive RoomState on start") {
            ServerMessage::RoomState(snap) => {
                assert_eq!(snap["status"], json!("playing"));
                assert_eq!(snap["isHost"], json!(false));
                assert!(!snap["game"].is_null());
            }
            other => panic!("unexpected msg: {other:?}"),
        }

        // Duplicate StartGame while playing must fail with INVALID_PHASE (409)
        let (rep_dup, rx_dup) = oneshot::channel();
        sender
            .send(RoomCommand::PlayerAction {
                player_id: host.player_id.clone(),
                msg: ClientMessage::StartGame { config: json!({}) },
                reply: rep_dup,
            })
            .await
            .unwrap();
        let err = rx_dup.await.unwrap().unwrap_err();
        assert_eq!(err.0, "INVALID_PHASE");
        assert_eq!(err.2, 409);

        let _ = sender.send(RoomCommand::Shutdown).await;
    }
}
