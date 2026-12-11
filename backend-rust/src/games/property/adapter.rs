use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::chat::now_ms;
use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

use super::deals::{TradeSide, TradeTerms};
use super::bot::{self, BotLevel, BotMemory, BotSettings};
use super::dto::{build_private_dto, build_private_map, build_public_dto, PublicMatchDto};
use super::estate::{BuildKind, MortgageChoice, Seat, TileId};
use super::guard::PropertyActionWire;
use super::store::{
    format_account, CommitBundle, InMemoryPropertyStore, PauseState, PersistedEvent,
    PersistedLedgerRow, PersistedMatchResult, PersistedMatchState, PersistedReceipt,
    PropertyRuntimeMeta, PropertyStore, SeatController, SeatRuntimeMeta,
};
use super::turn::TurnPhase;
use super::{Action, Command, Match};

pub const PROPERTY_GRACE_PERIOD_MS: u64 = 60_000;
pub const PROPERTY_PAUSE_MAX_MS: u64 = 600_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PropertyConfig {
    pub fill_with_bots: bool,
    pub bot_level: BotLevel,
    pub bot_settings: BotSettings,
    pub jackpot_enabled: bool,
    pub bonus_start_enabled: bool,
    pub bot_takeover_enabled: bool,
}

impl Default for PropertyConfig {
    fn default() -> Self {
        Self {
            fill_with_bots: false,
            bot_level: BotLevel::default(),
            bot_settings: BotSettings::default(),
            jackpot_enabled: false,
            bonus_start_enabled: false,
            bot_takeover_enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PropertyReceiptPayload {
    pub action_id: String,
    pub accepted: bool,
    pub revision: u64,
    pub error_code: Option<String>,
    pub message: Option<String>,
    pub decision_id: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct PropertyDispatchOutcome {
    pub receipt: Option<PropertyReceiptPayload>,
    pub event: Option<PersistedEvent>,
    pub public_state: PublicMatchDto,
    pub private_states: BTreeMap<String, Value>,
}

pub fn hash_verifier_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"meja-properti/token/v1:");
    hasher.update(token.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn parse_wire_action(wire: &PropertyActionWire) -> Result<Action, (&'static str, String, u16)> {
    let kind = wire.action_type.trim().to_ascii_uppercase();
    let p = &wire.payload;

    match kind.as_str() {
        "TIMEOUT" | "MOVE" | "DRAW_CARD" | "RESOLVE_EFFECT" | "CREATE_DEBT" | "SETTLE_DEBT"
        | "BANKRUPTCY" | "FINISH_MATCH" | "BOT_ACTION" => Err((
            "ACTION_NOT_ALLOWED",
            "Aksi internal server tidak boleh dikirim oleh client.".to_string(),
            403,
        )),
        "ROLL" => Ok(Action::Roll),
        "END_TURN" => Ok(Action::EndTurn),
        "BUY" => Ok(Action::Buy),
        "DECLINE_BUY" => Ok(Action::Decline),
        "JAIL_PAY" => Ok(Action::JailPay),
        "JAIL_ROLL" => Ok(Action::JailRoll),
        "JAIL_CARD" => {
            let cid = p
                .get("cardId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 16)
                .ok_or(("INVALID_TARGET", "cardId wajib diisi.".to_string(), 400))?;
            Ok(Action::JailCard(cid.to_string()))
        }
        "BID" => {
            let amount = p
                .get("amount")
                .and_then(|v| v.as_i64())
                .filter(|&a| a > 0)
                .ok_or(("INVALID_TARGET", "Nominal bid harus integer positif.".to_string(), 400))?;
            Ok(Action::Bid(amount))
        }
        "PASS_BID" => Ok(Action::Pass),
        "REQUEST_BUILD" => {
            let tile_id = parse_tile_id(p)?;
            let bk = match p
                .get("kind")
                .and_then(|v| v.as_str())
                .unwrap_or("HOUSE")
                .to_ascii_uppercase()
                .as_str()
            {
                "HOUSE" => BuildKind::House,
                "HOTEL" => BuildKind::Hotel,
                _ => return Err(("INVALID_TARGET", "Jenis bangunan harus HOUSE atau HOTEL.".to_string(), 400)),
            };
            Ok(Action::Build(tile_id, bk))
        }
        "BUILD_REQUEST_RESPONSE" => {
            let dec = p
                .get("decision")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_uppercase();
            match dec.as_str() {
                "PASS" => Ok(Action::BuildResponse(None)),
                "REQUEST" => Ok(Action::BuildResponse(Some(parse_tile_id(p)?))),
                _ => Err(("INVALID_TARGET", "decision harus REQUEST atau PASS.".to_string(), 400)),
            }
        }
        "SELL_BUILDING" => Ok(Action::Sell(parse_tile_id(p)?)),
        "LIQUIDATE_GROUP" => Ok(Action::Liquidate(parse_tile_id(p)?)),
        "MORTGAGE" => Ok(Action::Mortgage(parse_tile_id(p)?)),
        "UNMORTGAGE" => Ok(Action::Redeem(parse_tile_id(p)?)),
        "OFFER_TRADE" => {
            let target = p
                .get("targetSeat")
                .and_then(|v| v.as_u64())
                .ok_or(("INVALID_TARGET", "targetSeat wajib diisi.".to_string(), 400))?
                as usize;
            let terms = parse_trade_terms(p)?;
            Ok(Action::Offer(target, terms))
        }
        "COUNTER_TRADE" => Ok(Action::Counter(parse_trade_terms(p)?)),
        "ACCEPT_TRADE" => Ok(Action::Accept),
        "REJECT_TRADE" => Ok(Action::Reject),
        "CANCEL_TRADE" => Ok(Action::Cancel),
        "MORTGAGE_TRANSFER_CHOICE" => {
            let ch = match p
                .get("choice")
                .and_then(|v| v.as_str())
                .unwrap_or("KEEP")
                .to_ascii_uppercase()
                .as_str()
            {
                "KEEP" => MortgageChoice::Keep,
                "REDEEM" => MortgageChoice::Redeem,
                _ => return Err(("INVALID_TARGET", "choice harus KEEP atau REDEEM.".to_string(), 400)),
            };
            Ok(Action::Inherit(ch))
        }
        "SURRENDER" => Ok(Action::Surrender),
        _ => Err((
            "INVALID_ACTION",
            format!("Jenis aksi '{kind}' tidak dikenal."),
            400,
        )),
    }
}

fn parse_tile_id(p: &Value) -> Result<TileId, (&'static str, String, u16)> {
    let tid = p
        .get("tileId")
        .and_then(|v| v.as_u64())
        .filter(|&v| v < 40)
        .ok_or(("INVALID_TARGET", "tileId harus berada di 0..39.".to_string(), 400))?;
    Ok(tid as usize)
}

fn parse_trade_side(val: Option<&Value>) -> Result<TradeSide, (&'static str, String, u16)> {
    let Some(obj) = val else {
        return Ok(TradeSide::default());
    };
    let cash = obj.get("cash").and_then(|v| v.as_i64()).unwrap_or(0);
    if cash < 0 {
        return Err(("INVALID_TARGET", "Kas trade tidak boleh negatif.".to_string(), 400));
    }
    let titles = obj
        .get("titleIds")
        .or_else(|| obj.get("titles"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_u64().filter(|&t| t < 40).map(|t| t as usize))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let cards = obj
        .get("heldCardIds")
        .or_else(|| obj.get("cards"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let mut mortgages = BTreeMap::new();
    if let Some(m_obj) = obj.get("mortgages").and_then(|v| v.as_object()) {
        for (k, v) in m_obj {
            let tid: usize = k
                .parse()
                .map_err(|_| ("INVALID_TARGET", "Key hipotek harus tileId.".to_string(), 400))?;
            if tid >= 40 {
                return Err(("INVALID_TARGET", "tileId hipotek di luar jangkauan.".to_string(), 400));
            }
            let choice = match v.as_str().unwrap_or("KEEP").to_ascii_uppercase().as_str() {
                "KEEP" => MortgageChoice::Keep,
                "REDEEM" => MortgageChoice::Redeem,
                _ => return Err(("INVALID_TARGET", "Pilihan hipotek harus KEEP/REDEEM.".to_string(), 400)),
            };
            mortgages.insert(tid, choice);
        }
    }
    Ok(TradeSide {
        cash,
        titles,
        cards,
        mortgages,
    })
}

fn parse_trade_terms(p: &Value) -> Result<TradeTerms, (&'static str, String, u16)> {
    let offer = parse_trade_side(p.get("offer"))?;
    let request = parse_trade_side(p.get("request"))?;
    Ok(TradeTerms { offer, request })
}

pub struct PropertyRoomEngine {
    max_players: usize,
    room_code: String,
    match_id: String,
    config: PropertyConfig,
    lobby_players: Vec<(String, String, bool, bool)>, // (id, name, is_bot, ready)
    store: Arc<dyn PropertyStore>,
    pub domain: Option<Match>,
    pub runtime: Option<PropertyRuntimeMeta>,
}

impl PropertyRoomEngine {
    pub fn new(max_players: usize, config: &Value) -> Result<Self, GameError> {
        Self::new_with_store(
            max_players,
            config,
            "LOCAL0".to_string(),
            Arc::new(InMemoryPropertyStore::new()),
        )
    }

    pub fn new_with_store(
        max_players: usize,
        config: &Value,
        room_code: String,
        store: Arc<dyn PropertyStore>,
    ) -> Result<Self, GameError> {
        let mut engine = Self {
            max_players: max_players.clamp(2, 6),
            room_code,
            match_id: format!("pm_{}", uuid::Uuid::new_v4().simple()),
            config: PropertyConfig::default(),
            lobby_players: Vec::new(),
            store,
            domain: None,
            runtime: None,
        };
        if !config.is_null() {
            engine.update_config(config, engine.max_players)?;
        }
        Ok(engine)
    }

    pub fn recover_from_store(
        store: Arc<dyn PropertyStore>,
        match_id: &str,
    ) -> Result<Self, GameError> {
        let persisted = store
            .load_latest_match(match_id)
            .map_err(|e| GameError::new(e.code, e.message, 500))?
            .ok_or_else(|| GameError::new("MATCH_NOT_FOUND", "Snapshot match tidak ditemukan.", 404))?;

        let lobby_players = persisted
            .runtime
            .seats
            .iter()
            .map(|s| (s.player_id.clone(), s.display_name.clone(), s.is_bot_seat, true))
            .collect();

        Ok(Self {
            max_players: persisted.runtime.seats.len(),
            room_code: persisted.runtime.room_code.clone(),
            match_id: persisted.runtime.match_id.clone(),
            config: PropertyConfig {
                fill_with_bots: persisted.runtime.fill_with_bots,
                bot_level: persisted.runtime.bot_level,
                bot_settings: persisted.runtime.bot_settings.clone(),
                jackpot_enabled: persisted.runtime.jackpot_enabled,
                bonus_start_enabled: persisted.runtime.bonus_start_enabled,
                bot_takeover_enabled: persisted.runtime.bot_takeover_enabled,
            },
            lobby_players,
            store,
            domain: Some(persisted.domain),
            runtime: Some(persisted.runtime),
        })
    }

    pub fn match_id(&self) -> &str {
        &self.match_id
    }

    pub fn set_seat_verifier_hash(&mut self, player_id: &str, token: &str) {
        if let Some(rt) = &mut self.runtime {
            if let Some(s) = rt.seats.iter_mut().find(|s| s.player_id == player_id) {
                s.verifier_token_hash = hash_verifier_token(token);
            }
        }
    }

    pub fn verify_seat_token(&self, player_id: &str, token: &str) -> bool {
        let Some(rt) = &self.runtime else {
            return true;
        };
        let Some(s) = rt.seats.iter().find(|s| s.player_id == player_id) else {
            return false;
        };
        s.verifier_token_hash.is_empty()
            || crate::room::registry::timing_safe_eq(&s.verifier_token_hash, &hash_verifier_token(token))
    }

    pub fn start_match_with_tokens(
        &mut self,
        players: &[RoomPlayerMeta],
        token_hashes: &BTreeMap<String, String>,
        seed: [u8; 32],
        now: u64,
    ) -> Result<PropertyDispatchOutcome, GameError> {
        let mut participants = players.to_vec();
        if self.config.fill_with_bots {
            while participants.len() < self.max_players {
                let n = participants.len();
                participants.push(RoomPlayerMeta {
                    id: format!("bot_property_{n}"), name: format!("Bot Properti {n}"),
                    is_bot: true, connected: true, ready: true, surrendered: false,
                });
            }
        }
        let players = &participants;
        let seats_count = players.len();
        if !(2..=self.max_players).contains(&seats_count) {
            return Err(GameError::new(
                "INVALID_SEATS",
                "Meja Properti membutuhkan 2 sampai 6 pemain.",
                400,
            ));
        }

        let domain = Match::new(
            seats_count,
            seed,
            self.config.jackpot_enabled,
            self.config.bonus_start_enabled,
            now,
        )
        .map_err(|e| GameError::new(e, "Gagal menginisialisasi match Meja Properti.", 400))?;

        let seat_metas: Vec<SeatRuntimeMeta> = players
            .iter()
            .enumerate()
            .map(|(seat, p)| SeatRuntimeMeta {
                seat,
                player_id: p.id.clone(),
                display_name: p.name.clone(),
                verifier_token_hash: token_hashes.get(&p.id).cloned().unwrap_or_default(),
                is_bot_seat: p.is_bot,
                connected: p.connected,
                controller: if p.is_bot {
                    SeatController::Bot
                } else {
                    SeatController::Human
                },
                controller_epoch: 1,
                grace_deadline_at: None,
            })
            .collect();

        let runtime = PropertyRuntimeMeta {
            fill_with_bots: self.config.fill_with_bots,
            bot_level: self.config.bot_level,
            bot_settings: self.config.bot_settings.clone(),
            bot_memories: BTreeMap::new(),
            match_id: self.match_id.clone(),
            room_code: self.room_code.clone(),
            rules_version: "p0-classic-v1".to_string(),
            board_version: "board-id-v1".to_string(),
            deck_version: "deck-id-v1".to_string(),
            status: "ACTIVE".to_string(),
            jackpot_enabled: self.config.jackpot_enabled,
            bonus_start_enabled: self.config.bonus_start_enabled,
            bot_takeover_enabled: self.config.bot_takeover_enabled,
            ingress_seq: 0,
            pause_state: None,
            seats: seat_metas,
            created_at: now,
            updated_at: now,
        };

        let public_state = build_public_dto(&domain, &runtime, now);
        let private_states = build_private_map(&domain, &runtime);
        let event = PersistedEvent {
            match_id: runtime.match_id.clone(),
            revision: domain.revision,
            event_type: "MATCH_STARTED".to_string(),
            public_delta: json!({
                "turnOrder": domain.turn.turn_order,
                "activeSeat": domain.turn.active,
                "deadlineAt": domain.deadline,
            }),
            private_deltas: private_states.clone(),
            server_time: now,
        };

        let bundle = CommitBundle {
            state: PersistedMatchState {
                domain: domain.clone(),
                runtime: runtime.clone(),
            },
            event: event.clone(),
            new_ledger_rows: Self::extract_ledger_rows(&runtime.match_id, 0, &domain, None, now),
            receipt: None,
            result: None,
            server_time: now,
        };

        self.store
            .commit_transition(bundle)
            .map_err(|e| GameError::new(e.code, e.message, 500))?;

        self.domain = Some(domain);
        self.runtime = Some(runtime);

        Ok(PropertyDispatchOutcome {
            receipt: None,
            event: Some(event),
            public_state,
            private_states,
        })
    }

    pub fn handle_property_action_at(
        &mut self,
        actor_id: &str,
        wire: &PropertyActionWire,
        now: u64,
    ) -> Result<PropertyDispatchOutcome, (&'static str, String, u16)> {
        let (domain_cur, runtime_cur) = self.require_active()?;
        let payload_hash = sha256_hex(
            serde_json::to_vec(wire)
                .unwrap_or_default()
                .as_slice(),
        );

        // §16.1 / T75: Cek idempotency actionId SEBELUM stale check, hanya untuk actor sama!
        if let Ok(Some(prior)) =
            self.store
                .get_receipt(&runtime_cur.match_id, actor_id, &wire.action_id)
        {
            if prior.payload_hash != payload_hash {
                return Err((
                    "ACTION_ID_CONFLICT",
                    "actionId sudah pernah digunakan dengan payload berbeda.".to_string(),
                    409,
                ));
            }
            let public_state = build_public_dto(domain_cur, runtime_cur, now);
            let private_states = build_private_map(domain_cur, runtime_cur);
            return Ok(PropertyDispatchOutcome {
                receipt: Some(PropertyReceiptPayload {
                    action_id: prior.action_id,
                    accepted: prior.accepted,
                    revision: prior.revision,
                    error_code: prior.error_code,
                    message: None,
                    decision_id: prior.decision_id,
                }),
                event: None,
                public_state,
                private_states,
            });
        }

        if wire.room_id != runtime_cur.room_code || wire.match_id != runtime_cur.match_id {
            return Err((
                "ROOM_OR_MATCH_MISMATCH",
                "roomId atau matchId tidak cocok dengan room aktif.",
                400,
            )
            .into_err());
        }

        if runtime_cur.pause_state.is_some() || runtime_cur.status == "PAUSED" {
            return Err((
                "MATCH_PAUSED",
                "Pertandingan sedang dijeda sementara seluruh pemain offline.".to_string(),
                409,
            ));
        }

        let seat_idx = runtime_cur
            .seats
            .iter()
            .position(|s| s.player_id == actor_id)
            .ok_or(("FORBIDDEN", "Pemain tidak terdaftar di kursi Meja Properti.".to_string(), 403))?;
        if runtime_cur.seats[seat_idx].controller != SeatController::Human {
            return Err((
                "CONTROLLER_NOT_HUMAN",
                "Kursi sedang dikendalikan bot; silakan reconnect untuk mengambil alih.".to_string(),
                409,
            ));
        }

        let action = parse_wire_action(wire)?;
        let cmd = Command {
            action_id: wire.action_id.clone(),
            revision: wire.expected_revision,
            turn_id: wire.turn_id,
            decision_id: wire.decision_id,
            action,
        };

        let prev_ledger_len = domain_cur.estate.ledger.len();
        let mut next_domain = domain_cur.clone();
        let receipt = next_domain.submit(seat_idx, cmd, now).map_err(|code| {
            let status = match code {
                "NOT_YOUR_TURN" => 403,
                "STALE_STATE" | "STALE_TURN" | "STALE_DECISION" | "DEADLINE_EXPIRED" => 409,
                "ACTION_ID_CONFLICT" => 409,
                _ => 400,
            };
            (code, format!("Aksi properti ditolak: {code}"), status)
        })?;

        let mut next_runtime = runtime_cur.clone();
        next_runtime.ingress_seq = next_runtime.ingress_seq.saturating_add(1);
        next_runtime.updated_at = now;
        if next_domain.result.is_some() {
            next_runtime.status = "FINISHED".to_string();
        } else if next_domain.turn.phase == TurnPhase::Frozen {
            next_runtime.status = "FROZEN".to_string();
        }

        let public_state = build_public_dto(&next_domain, &next_runtime, now);
        let private_states = build_private_map(&next_domain, &next_runtime);
        let event = PersistedEvent {
            match_id: next_runtime.match_id.clone(),
            revision: next_domain.revision,
            event_type: wire.action_type.to_ascii_uppercase(),
            public_delta: json!({
                "actorSeat": seat_idx,
                "activeSeat": next_domain.turn.active,
                "phase": public_state.phase,
                "deadlineAt": next_domain.deadline,
                "decision": public_state.decision,
                "result": next_domain.result,
            }),
            private_deltas: private_states.clone(),
            server_time: now,
        };

        let persisted_receipt = PersistedReceipt {
            match_id: next_runtime.match_id.clone(),
            actor_id: actor_id.to_string(),
            action_id: wire.action_id.clone(),
            payload_hash,
            accepted: true,
            revision: receipt.revision,
            error_code: None,
            decision_id: receipt.decision_id,
            created_at: now,
        };

        let result_row = next_domain.result.as_ref().map(|ranks| PersistedMatchResult {
            match_id: next_runtime.match_id.clone(),
            reason: "CLASSIC_SURVIVOR".to_string(),
            rankings: ranks.clone(),
            total_rounds: next_domain.turn.round,
            finished_at: now,
        });

        let bundle = CommitBundle {
            state: PersistedMatchState {
                domain: next_domain.clone(),
                runtime: next_runtime.clone(),
            },
            event: event.clone(),
            new_ledger_rows: Self::extract_ledger_rows(
                &next_runtime.match_id,
                prev_ledger_len,
                &next_domain,
                Some(wire.action_id.clone()),
                now,
            ),
            receipt: Some(persisted_receipt),
            result: result_row,
            server_time: now,
        };

        self.store
            .commit_transition(bundle)
            .map_err(|e| (e.code, e.message, 500))?;

        // Publish in-memory state HANYA sesudah commit sukses
        self.domain = Some(next_domain);
        self.runtime = Some(next_runtime);

        Ok(PropertyDispatchOutcome {
            receipt: Some(PropertyReceiptPayload {
                action_id: wire.action_id.clone(),
                accepted: true,
                revision: receipt.revision,
                error_code: None,
                message: None,
                decision_id: receipt.decision_id,
            }),
            event: Some(event),
            public_state,
            private_states,
        })
    }

    pub fn on_timer_at(
        &mut self,
        now: u64,
    ) -> Result<Option<PropertyDispatchOutcome>, (&'static str, String, u16)> {
        let Some(domain_cur) = self.domain.as_ref() else {
            return Ok(None);
        };
        let Some(runtime_cur) = self.runtime.as_ref() else {
            return Ok(None);
        };
        if domain_cur.result.is_some() || domain_cur.turn.phase == TurnPhase::Frozen {
            return Ok(None);
        }

        let mut next_domain = domain_cur.clone();
        let mut next_runtime = runtime_cur.clone();
        let mut changed = false;
        let mut event_type = "TICK";
        let prev_ledger_len = domain_cur.estate.ledger.len();

        // 1. Cek habis masa grace 60 detik (tanpa auto-surrender!)
        for seat in &mut next_runtime.seats {
            if !seat.connected {
                if let Some(dl) = seat.grace_deadline_at {
                    if now >= dl {
                        seat.grace_deadline_at = None;
                        if next_runtime.bot_takeover_enabled {
                            seat.controller_epoch = seat.controller_epoch.saturating_add(1);
                            seat.controller = SeatController::Bot;
                        }
                        changed = true;
                        event_type = "GRACE_EXPIRED_HANDOVER";
                    }
                }
            }
        }

        // 2. Cek apakah sedang dalam pause stabil (maks 10 menit saat semua manusia offline)
        if let Some(pause) = &next_runtime.pause_state {
            if now >= pause.pause_deadline_at {
                let rem = pause.remaining_ms.max(1000);
                next_runtime.pause_state = None;
                next_runtime.status = "ACTIVE".to_string();
                next_domain.deadline = now.saturating_add(rem);
                changed = true;
                event_type = "PAUSE_MAX_RESUMED";
            } else if changed {
                next_runtime.updated_at = now;
                return self.commit_internal_change(
                    next_domain,
                    next_runtime,
                    prev_ledger_len,
                    event_type,
                    now,
                )
                .map(Some);
            } else {
                return Ok(None);
            }
        }

        // 3. Jika aktif dan melewati deadline, jalankan timeout engine atomik
        if now >= next_domain.deadline && next_domain.timeout(now).map_err(|e| (e, e.to_string(), 500))? {
            changed = true;
            event_type = "TIMEOUT_STEP";
        }

        if !changed {
            return self.run_due_bot_at(now);
        }

        if next_domain.result.is_some() {
            next_runtime.status = "FINISHED".to_string();
        } else if next_domain.turn.phase == TurnPhase::Frozen {
            next_runtime.status = "FROZEN".to_string();
        }
        next_runtime.updated_at = now;

        self.commit_internal_change(next_domain, next_runtime, prev_ledger_len, event_type, now)
            .map(Some)
    }

    pub fn on_player_disconnected_at(
        &mut self,
        player_id: &str,
        now: u64,
    ) -> Result<Option<PropertyDispatchOutcome>, (&'static str, String, u16)> {
        let Some(domain_cur) = self.domain.as_ref() else {
            return Ok(None);
        };
        let Some(runtime_cur) = self.runtime.as_ref() else {
            return Ok(None);
        };

        let mut next_runtime = runtime_cur.clone();
        let Some(seat) = next_runtime
            .seats
            .iter_mut()
            .find(|s| s.player_id == player_id)
        else {
            return Ok(None);
        };

        seat.connected = false;
        if domain_cur.result.is_none() {
            seat.grace_deadline_at = Some(now.saturating_add(PROPERTY_GRACE_PERIOD_MS));
        }

        let any_human_online = next_runtime
            .seats
            .iter()
            .any(|s| !s.is_bot_seat && s.connected);

        if !any_human_online
            && domain_cur.result.is_none()
            && next_runtime.pause_state.is_none()
        {
            let rem = domain_cur.deadline.saturating_sub(now);
            next_runtime.pause_state = Some(PauseState {
                paused_at: now,
                pause_deadline_at: now.saturating_add(PROPERTY_PAUSE_MAX_MS),
                remaining_ms: rem,
                episode_used: true,
            });
            next_runtime.status = "PAUSED".to_string();
        }
        next_runtime.updated_at = now;

        self.commit_internal_change(
            domain_cur.clone(),
            next_runtime,
            domain_cur.estate.ledger.len(),
            "PLAYER_DISCONNECTED",
            now,
        )
        .map(Some)
    }

    pub fn on_human_reclaim_at(
        &mut self,
        player_id: &str,
        now: u64,
    ) -> Result<Option<PropertyDispatchOutcome>, (&'static str, String, u16)> {
        let Some(domain_cur) = self.domain.as_ref() else {
            return Ok(None);
        };
        let Some(runtime_cur) = self.runtime.as_ref() else {
            return Ok(None);
        };

        let mut next_domain = domain_cur.clone();
        let mut next_runtime = runtime_cur.clone();
        let prev_ledger_len = domain_cur.estate.ledger.len();

        {
            let Some(seat) = next_runtime
                .seats
                .iter_mut()
                .find(|s| s.player_id == player_id)
            else {
                return Ok(None);
            };
            seat.connected = true;
            seat.grace_deadline_at = None;
            if !seat.is_bot_seat {
                seat.controller_epoch = seat.controller_epoch.saturating_add(1);
                seat.controller = SeatController::Human;
            }
        }

        if let Some(pause) = next_runtime.pause_state.take() {
            next_runtime.status = if next_domain.result.is_some() {
                "FINISHED".to_string()
            } else {
                "ACTIVE".to_string()
            };
            next_domain.deadline = now.saturating_add(pause.remaining_ms.max(1000));
        }
        next_runtime.updated_at = now;

        self.commit_internal_change(
            next_domain,
            next_runtime,
            prev_ledger_len,
            "HUMAN_RECLAIM",
            now,
        )
        .map(Some)
    }

    /// Scheduled work is rejected after a human reclaims this seat.
    pub fn submit_bot_action_for_epoch_at(
        &mut self,
        seat: Seat,
        expected_epoch: u64,
        action_id: &str,
        action: Action,
        now: u64,
    ) -> Result<PropertyDispatchOutcome, (&'static str, String, u16)> {
        self.commit_bot_action_at(seat, expected_epoch, action_id, action, None, now)
    }

    fn commit_bot_action_at(
        &mut self, seat: Seat, expected_epoch: u64, action_id: &str,
        action: Action, memory: Option<BotMemory>, now: u64,
    ) -> Result<PropertyDispatchOutcome, (&'static str, String, u16)> {
        let (domain_cur, runtime_cur) = self.require_active()?;
        if runtime_cur.pause_state.is_some() {
            return Err(("MATCH_PAUSED", "Pertandingan sedang dijeda.".to_string(), 409));
        }
        let meta = runtime_cur
            .seats
            .get(seat)
            .ok_or(("INVALID_SEAT", "Seat tidak ditemukan.".to_string(), 400))?;
        if meta.controller != SeatController::Bot || meta.controller_epoch != expected_epoch {
            return Err((
                "STALE_EPOCH",
                "Epoch pengontrol kursi sudah berubah; aksi bot dibatalkan.".to_string(),
                409,
            ));
        }

        let prev_ledger_len = domain_cur.estate.ledger.len();
        let mut next_domain = domain_cur.clone();
        let cmd = Command {
            action_id: action_id.to_string(),
            revision: next_domain.revision,
            turn_id: next_domain.turn.turn_id,
            decision_id: next_domain.pending_id(),
            action,
        };
        next_domain
            .submit(seat, cmd, now)
            .map_err(|code| (code, format!("Aksi bot ditolak: {code}"), 409))?;

        let mut next_runtime = runtime_cur.clone();
        if let Some(memory) = memory {
            next_runtime.bot_memories.insert(seat, memory);
        }
        next_runtime.ingress_seq = next_runtime.ingress_seq.saturating_add(1);
        next_runtime.updated_at = now;
        if next_domain.result.is_some() {
            next_runtime.status = "FINISHED".to_string();
        }

        self.commit_internal_change(
            next_domain,
            next_runtime,
            prev_ledger_len,
            "BOT_TAKEOVER_ACTION",
            now,
        )
    }

    fn next_bot_plan(&self) -> Option<(Seat, u64, u64, bot::BotPlan)> {
        let d = self.domain.as_ref()?;
        let rt = self.runtime.as_ref()?;
        if rt.pause_state.is_some() || d.result.is_some() || d.turn.phase == TurnPhase::Frozen { return None; }
        let public = build_public_dto(d, rt, rt.updated_at);
        // Gameplay priority is turnOrder, including simultaneous building responses.
        for &seat in &d.turn.turn_order {
            let meta = &rt.seats[seat];
            if meta.controller != SeatController::Bot { continue; }
            let private = build_private_dto(d, rt, &meta.player_id)?;
            let memory = rt.bot_memories.get(&seat).cloned().unwrap_or_default();
            if let Some(plan) = bot::choose(&public, &private, rt.bot_level, &rt.bot_settings, &memory) {
                let delay = 500 + (d.revision.wrapping_mul(137) + seat as u64 * 251) % 1501;
                let due = rt.updated_at.saturating_add(delay).min(d.deadline.saturating_sub(1));
                return Some((seat, meta.controller_epoch, due, plan));
            }
        }
        None
    }

    pub fn next_bot_due_at(&self) -> Option<u64> {
        self.next_bot_plan().map(|(_,_,due,_)|due)
    }

    fn run_due_bot_at(&mut self, now: u64) -> Result<Option<PropertyDispatchOutcome>, (&'static str, String, u16)> {
        let Some((seat, epoch, due, plan)) = self.next_bot_plan() else { return Ok(None); };
        if now < due { return Ok(None); }
        let revision = self.domain.as_ref().unwrap().revision;
        let id = format!("bot-{seat}-{epoch}-{revision}");
        let memory = plan.memory.clone();
        match self.commit_bot_action_at(seat, epoch, &id, plan.action, Some(plan.memory), now) {
            Ok(outcome) => Ok(Some(outcome)),
            Err(err) if err.2 == 409 && err.0 != "STALE_EPOCH" => {
                let (d, rt) = self.require_active()?;
                let public = build_public_dto(d, rt, now);
                let private = build_private_dto(d, rt, &rt.seats[seat].player_id).unwrap();
                let Some(action) = bot::fallback(&public, &private) else { return Err(err); };
                self.commit_bot_action_at(seat, epoch, &format!("{id}-fallback"), action, Some(memory), now).map(Some)
            }
            Err(err) => Err(err),
        }
    }

    pub fn build_sync_snapshot(
        &self,
        viewer_id: Option<&str>,
        last_revision: u64,
        now: u64,
    ) -> Result<(PublicMatchDto, Option<Value>, Vec<PersistedEvent>), (&'static str, String, u16)>
    {
        let (domain, runtime) = self.require_active()?;
        let public_dto = build_public_dto(domain, runtime, now);
        let private_dto = viewer_id
            .and_then(|vid| build_private_dto(domain, runtime, vid))
            .and_then(|p| serde_json::to_value(p).ok());
        let events = self
            .store
            .load_events_since(&runtime.match_id, last_revision)
            .unwrap_or_default();
        Ok((public_dto, private_dto, events))
    }

    fn require_active(&self) -> Result<(&Match, &PropertyRuntimeMeta), (&'static str, String, u16)> {
        match (&self.domain, &self.runtime) {
            (Some(d), Some(r)) => Ok((d, r)),
            _ => Err((
                "MATCH_NOT_STARTED",
                "Pertandingan Meja Properti belum dimulai.".to_string(),
                409,
            )),
        }
    }

    fn commit_internal_change(
        &mut self,
        mut next_domain: Match,
        next_runtime: PropertyRuntimeMeta,
        prev_ledger_len: usize,
        event_type: &str,
        now: u64,
    ) -> Result<PropertyDispatchOutcome, (&'static str, String, u16)> {
        // Runtime-only handovers also need a unique event/snapshot key in the store.
        if let Some(current) = &self.domain {
            if next_domain.revision == current.revision {
                next_domain.revision = next_domain.revision.saturating_add(1);
            }
        }
        let public_state = build_public_dto(&next_domain, &next_runtime, now);
        let private_states = build_private_map(&next_domain, &next_runtime);
        let event = PersistedEvent {
            match_id: next_runtime.match_id.clone(),
            revision: next_domain.revision,
            event_type: event_type.to_string(),
            public_delta: json!({
                "status": next_runtime.status,
                "activeSeat": next_domain.turn.active,
                "phase": public_state.phase,
                "deadlineAt": next_domain.deadline,
                "pause": next_runtime.pause_state,
                "decision": public_state.decision,
                "result": next_domain.result,
            }),
            private_deltas: private_states.clone(),
            server_time: now,
        };
        let result_row = next_domain.result.as_ref().map(|ranks| PersistedMatchResult {
            match_id: next_runtime.match_id.clone(),
            reason: "CLASSIC_SURVIVOR".to_string(),
            rankings: ranks.clone(),
            total_rounds: next_domain.turn.round,
            finished_at: now,
        });

        let bundle = CommitBundle {
            state: PersistedMatchState {
                domain: next_domain.clone(),
                runtime: next_runtime.clone(),
            },
            event: event.clone(),
            new_ledger_rows: Self::extract_ledger_rows(
                &next_runtime.match_id,
                prev_ledger_len,
                &next_domain,
                None,
                now,
            ),
            receipt: None,
            result: result_row,
            server_time: now,
        };

        self.store
            .commit_transition(bundle)
            .map_err(|e| (e.code, e.message, 500))?;

        self.domain = Some(next_domain);
        self.runtime = Some(next_runtime);

        Ok(PropertyDispatchOutcome {
            receipt: None,
            event: Some(event),
            public_state,
            private_states,
        })
    }

    fn extract_ledger_rows(
        match_id: &str,
        from_idx: usize,
        domain: &Match,
        action_id: Option<String>,
        now: u64,
    ) -> Vec<PersistedLedgerRow> {
        domain
            .estate
            .ledger
            .iter()
            .skip(from_idx)
            .map(|entry| PersistedLedgerRow {
                match_id: match_id.to_string(),
                tx_id: entry.tx_id,
                revision: domain.revision,
                debit_account: format_account(entry.from),
                credit_account: format_account(entry.to),
                amount: entry.amount,
                reason: entry.reason.clone(),
                debt_id: None,
                action_id: action_id.clone(),
                created_at: now,
            })
            .collect()
    }
}

trait TupleErrExt<T> {
    fn into_err(self) -> T;
}

impl TupleErrExt<(&'static str, String, u16)> for (&'static str, &str, u16) {
    fn into_err(self) -> (&'static str, String, u16) {
        (self.0, self.1.to_string(), self.2)
    }
}

impl GameEngine for PropertyRoomEngine {
    fn game_id(&self) -> GameId {
        GameId::MejaProperti
    }

    fn status_str(&self) -> String {
        if let Some(rt) = &self.runtime {
            match rt.status.as_str() {
                "ACTIVE" | "PAUSED" | "FROZEN" => "playing".to_string(),
                "FINISHED" | "CANCELLED" => "finished".to_string(),
                _ => "lobby".to_string(),
            }
        } else {
            "lobby".to_string()
        }
    }

    fn summary_status(&self) -> &'static str {
        if let Some(rt) = &self.runtime {
            match rt.status.as_str() {
                "ACTIVE" | "PAUSED" | "FROZEN" => "playing",
                "FINISHED" | "CANCELLED" => "finished",
                _ => "lobby",
            }
        } else {
            "lobby"
        }
    }

    fn is_lobby(&self) -> bool {
        self.runtime.is_none()
    }

    fn summary_extra(&self) -> Value {
        json!({
            "matchId": self.match_id,
            "jackpotEnabled": self.config.jackpot_enabled,
            "bonusStartEnabled": self.config.bonus_start_enabled,
            "botTakeoverEnabled": self.config.bot_takeover_enabled,
            "fillWithBots": self.config.fill_with_bots,
            "botDifficulty": self.config.bot_level,
            "botSettings": self.config.bot_settings,
            "durableStore": self.store.is_durable(),
        })
    }

    fn on_player_joined(&mut self, player: &RoomPlayerMeta) {
        if let Some(existing) = self.lobby_players.iter_mut().find(|p| p.0 == player.id) {
            existing.1 = player.name.clone();
            existing.2 = player.is_bot;
            existing.3 = player.ready;
        } else {
            self.lobby_players
                .push((player.id.clone(), player.name.clone(), player.is_bot, player.ready));
        }
    }

    fn on_player_renamed(&mut self, player_id: &str, new_name: &str) {
        if let Some(p) = self.lobby_players.iter_mut().find(|p| p.0 == player_id) {
            p.1 = new_name.to_string();
        }
        if let Some(rt) = &mut self.runtime {
            if let Some(s) = rt.seats.iter_mut().find(|s| s.player_id == player_id) {
                s.display_name = new_name.to_string();
            }
        }
    }

    fn on_player_left_lobby(&mut self, player_id: &str) {
        self.lobby_players.retain(|p| p.0 != player_id);
    }

    fn on_player_surrender(
        &mut self,
        player_id: &str,
        _players: &mut [RoomPlayerMeta],
    ) -> EngineStepResult {
        let now = now_ms();
        let Some(seat) = self
            .runtime
            .as_ref()
            .and_then(|rt| rt.seats.iter().position(|s| s.player_id == player_id))
        else {
            return EngineStepResult::unchanged();
        };
        let Some(domain_cur) = &self.domain else {
            return EngineStepResult::unchanged();
        };
        let mut next_domain = domain_cur.clone();
        let mut next_runtime = self.runtime.clone().unwrap();
        let prev_ledger_len = domain_cur.estate.ledger.len();
        let cmd = Command {
            action_id: format!("surrender-{now}-{}", next_domain.revision),
            revision: next_domain.revision,
            turn_id: next_domain.turn.turn_id,
            decision_id: next_domain.pending_id(),
            action: Action::Surrender,
        };
        if next_domain.submit(seat, cmd, now).is_err() {
            return EngineStepResult::unchanged();
        }
        if next_domain.result.is_some() {
            next_runtime.status = "FINISHED".to_string();
        }
        if self
            .commit_internal_change(
                next_domain,
                next_runtime,
                prev_ledger_len,
                "PLAYER_SURRENDER",
                now,
            )
            .is_ok()
        {
            EngineStepResult::changed()
        } else {
            EngineStepResult::unchanged()
        }
    }

    fn on_host_reset_to_lobby(&mut self, players: &mut Vec<RoomPlayerMeta>) {
        self.domain = None;
        self.runtime = None;
        self.match_id = format!("pm_{}", uuid::Uuid::new_v4().simple());
        self.lobby_players = players
            .iter()
            .map(|p| (p.id.clone(), p.name.clone(), p.is_bot, p.ready))
            .collect();
    }

    fn update_config(&mut self, config: &Value, max_players: usize) -> Result<(), GameError> {
        if !self.is_lobby() {
            return Err(GameError::new("MATCH_ACTIVE", "Aturan Meja Properti tidak dapat diubah saat pertandingan aktif.", 409));
        }
        let mut draft = self.config.clone();
        if let Some(level) = config.get("botDifficulty").and_then(Value::as_str) {
            draft.bot_level = serde_json::from_value(json!(level.to_ascii_uppercase()))
                .map_err(|_| GameError::new("INVALID_CONFIG", "Level bot harus Easy, Medium, atau Hard.", 400))?;
        }
        if let Some(settings) = config.get("botSettings") {
            let parsed: BotSettings = serde_json::from_value(settings.clone())
                .map_err(|_| GameError::new("INVALID_CONFIG", "Pengaturan bot tidak valid.", 400))?;
            if !parsed.valid() { return Err(GameError::new("INVALID_CONFIG", "Batas strategi bot tidak valid.", 400)); }
            draft.bot_settings = parsed;
        }
        if let Some(v) = config.get("fillWithBots").and_then(Value::as_bool) { draft.fill_with_bots = v; }
        if let Some(v) = config.get("jackpotEnabled").and_then(|v| v.as_bool()) {
            draft.jackpot_enabled = v;
        }
        if let Some(v) = config.get("bonusStartEnabled").and_then(|v| v.as_bool()) {
            draft.bonus_start_enabled = v;
        }
        if let Some(v) = config.get("botTakeoverEnabled").and_then(|v| v.as_bool()) {
            draft.bot_takeover_enabled = v;
        }
        self.config = draft;
        self.max_players = max_players.clamp(2, 6);
        Ok(())
    }

    fn set_ready(&mut self, player_id: &str, ready: Option<bool>) -> Result<bool, GameError> {
        let p = self
            .lobby_players
            .iter_mut()
            .find(|p| p.0 == player_id)
            .ok_or_else(|| GameError::new("FORBIDDEN", "Pemain tidak ada di lobby.", 403))?;
        p.3 = ready.unwrap_or(!p.3);
        Ok(p.3)
    }

    fn start_game(
        &mut self,
        players: &mut Vec<RoomPlayerMeta>,
        config: &Value,
    ) -> Result<EngineStepResult, GameError> {
        if !config.is_null() {
            self.update_config(config, self.max_players)?;
        }
        let seed: [u8; 32] = rand::random();
        let now = now_ms();
        self.start_match_with_tokens(players, &BTreeMap::new(), seed, now)?;
        Ok(EngineStepResult::changed())
    }

    fn handle_action(
        &mut self,
        player_id: &str,
        msg: &ClientMessage,
        _players: &mut Vec<RoomPlayerMeta>,
    ) -> Result<EngineStepResult, GameError> {
        let now = now_ms();
        match msg {
            ClientMessage::PropertyAction(wire) => {
                self.handle_property_action_at(player_id, wire, now)
                    .map_err(|(c, m, s)| GameError::new(c, m, s))?;
                Ok(EngineStepResult::changed())
            }
            _ => Err(GameError::new(
                "INVALID_ACTION",
                "Gunakan pesan property.action untuk permainan Meja Properti.",
                400,
            )),
        }
    }

    fn on_timer(&mut self, _players: &mut Vec<RoomPlayerMeta>) -> EngineStepResult {
        let now = now_ms();
        match self.on_timer_at(now) {
            Ok(Some(_)) => EngineStepResult::changed(),
            _ => EngineStepResult::unchanged(),
        }
    }

    fn next_deadline(&self) -> Option<Instant> {
        let (domain, rt) = match (&self.domain, &self.runtime) {
            (Some(d), Some(r)) => (d, r),
            _ => return None,
        };
        if domain.result.is_some() || domain.turn.phase == TurnPhase::Frozen {
            return None;
        }
        let now = now_ms();
        let mut target_ms = if let Some(pause) = &rt.pause_state {
            pause.pause_deadline_at
        } else {
            domain.deadline
        };
        for seat in &rt.seats {
            if !seat.connected {
                if let Some(dl) = seat.grace_deadline_at {
                    target_ms = target_ms.min(dl);
                }
            }
        }
        if let Some(due) = self.next_bot_due_at() { target_ms = target_ms.min(due); }
        let delta = target_ms.saturating_sub(now);
        Some(Instant::now() + Duration::from_millis(delta))
    }

    fn serialize_for_viewer(&self, viewer_id: Option<&str>, players: &[RoomPlayerMeta]) -> Value {
        let now = now_ms();
        if let (Some(domain), Some(runtime)) = (&self.domain, &self.runtime) {
            let public_state = build_public_dto(domain, runtime, now);
            let private_state = viewer_id.and_then(|vid| build_private_dto(domain, runtime, vid));
            return json!({
                "status": self.status_str(),
                "matchId": runtime.match_id,
                "roomCode": runtime.room_code,
                "maxPlayers": self.max_players,
                "config": {
                    "jackpotEnabled": runtime.jackpot_enabled,
                    "bonusStartEnabled": runtime.bonus_start_enabled,
                    "botTakeoverEnabled": runtime.bot_takeover_enabled,
                    "fillWithBots": runtime.fill_with_bots,
                    "botDifficulty": runtime.bot_level,
                    "botSettings": runtime.bot_settings,
                },
                "publicState": public_state,
                "privateState": private_state,
            });
        }
        json!({
            "status": "lobby",
            "matchId": self.match_id,
            "roomCode": self.room_code,
            "maxPlayers": self.max_players,
            "config": {
                "jackpotEnabled": self.config.jackpot_enabled,
                "bonusStartEnabled": self.config.bonus_start_enabled,
                "botTakeoverEnabled": self.config.bot_takeover_enabled,
                "fillWithBots": self.config.fill_with_bots,
                "botDifficulty": self.config.bot_level,
                "botSettings": self.config.bot_settings,
            },
            "players": players.iter().enumerate().map(|(seat, p)| json!({
                "seat": seat,
                "id": p.id,
                "name": p.name,
                "isBot": p.is_bot,
                "connected": p.connected,
                "ready": p.ready,
            })).collect::<Vec<_>>(),
        })
    }

    fn game_outcome(&self, _players: &[RoomPlayerMeta]) -> Option<GameOutcome> {
        let domain = self.domain.as_ref()?;
        let ranks = domain.result.as_ref()?;
        let rt = self.runtime.as_ref()?;
        let placements = ranks
            .iter()
            .filter_map(|&s| rt.seats.get(s).map(|m| m.player_id.clone()))
            .collect::<Vec<_>>();
        Some(GameOutcome {
            winner_id: placements.first().cloned(),
            placements,
            is_draw: false,
            reason: "CLASSIC_SURVIVOR".to_string(),
        })
    }

    fn as_property_engine(&self) -> Option<&PropertyRoomEngine> {
        Some(self)
    }

    fn as_property_engine_mut(&mut self) -> Option<&mut PropertyRoomEngine> {
        Some(self)
    }
}
