use std::collections::BTreeMap;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::RwLock;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::estate::{Account, Seat};
use super::Match;

pub const MIGRATION_0001_SQL: &str = include_str!("../../../migrations/0001_meja_properti.sql");

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoreError {
    pub code: &'static str,
    pub message: String,
}

impl StoreError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum SeatController {
    Human,
    Bot,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PauseState {
    pub paused_at: u64,
    pub pause_deadline_at: u64,
    pub remaining_ms: u64,
    pub episode_used: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeatRuntimeMeta {
    pub seat: Seat,
    pub player_id: String,
    pub display_name: String,
    pub verifier_token_hash: String,
    pub is_bot_seat: bool,
    pub connected: bool,
    pub controller: SeatController,
    pub controller_epoch: u64,
    pub grace_deadline_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PropertyRuntimeMeta {
    #[serde(default)]
    pub fill_with_bots: bool,
    #[serde(default)]
    pub bot_level: super::bot::BotLevel,
    #[serde(default)]
    pub bot_settings: super::bot::BotSettings,
    #[serde(default)]
    pub bot_memories: BTreeMap<Seat, super::bot::BotMemory>,
    pub match_id: String,
    pub room_code: String,
    pub rules_version: String,
    pub board_version: String,
    pub deck_version: String,
    pub status: String,
    pub jackpot_enabled: bool,
    pub bonus_start_enabled: bool,
    pub bot_takeover_enabled: bool,
    pub ingress_seq: u64,
    pub pause_state: Option<PauseState>,
    pub seats: Vec<SeatRuntimeMeta>,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedEvent {
    pub match_id: String,
    pub revision: u64,
    pub event_type: String,
    pub public_delta: Value,
    pub private_deltas: BTreeMap<String, Value>,
    pub server_time: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedReceipt {
    pub match_id: String,
    pub actor_id: String,
    pub action_id: String,
    pub payload_hash: String,
    pub accepted: bool,
    pub revision: u64,
    pub error_code: Option<String>,
    pub decision_id: Option<u64>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedLedgerRow {
    pub match_id: String,
    pub tx_id: u64,
    pub revision: u64,
    pub debit_account: String,
    pub credit_account: String,
    pub amount: i64,
    pub reason: String,
    pub debt_id: Option<String>,
    pub action_id: Option<String>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedMatchResult {
    pub match_id: String,
    pub reason: String,
    pub rankings: Vec<Seat>,
    pub total_rounds: u64,
    pub finished_at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct PersistedMatchState {
    pub domain: Match,
    pub runtime: PropertyRuntimeMeta,
}

#[derive(Clone)]
pub struct CommitBundle {
    pub state: PersistedMatchState,
    pub event: PersistedEvent,
    pub new_ledger_rows: Vec<PersistedLedgerRow>,
    pub receipt: Option<PersistedReceipt>,
    pub result: Option<PersistedMatchResult>,
    pub server_time: u64,
}

pub fn format_account(acc: Account) -> String {
    match acc {
        Account::Bank => "BANK".to_string(),
        Account::Pot => "POT".to_string(),
        Account::Player(seat) => format!("PLAYER:{seat}"),
    }
}

pub trait PropertyStore: Send + Sync {
    fn is_durable(&self) -> bool;
    fn migrate(&self) -> Result<(), StoreError>;
    fn commit_transition(&self, bundle: CommitBundle) -> Result<(), StoreError>;
    fn load_latest_match(&self, match_id: &str) -> Result<Option<PersistedMatchState>, StoreError>;
    fn load_events_since(
        &self,
        match_id: &str,
        after_revision: u64,
    ) -> Result<Vec<PersistedEvent>, StoreError>;
    fn get_receipt(
        &self,
        match_id: &str,
        actor_id: &str,
        action_id: &str,
    ) -> Result<Option<PersistedReceipt>, StoreError>;
}

#[derive(Default)]
struct MemoryDb {
    matches: BTreeMap<String, PersistedMatchState>,
    events: BTreeMap<String, Vec<PersistedEvent>>,
    ledger: BTreeMap<String, Vec<PersistedLedgerRow>>,
    receipts: BTreeMap<(String, String, String), PersistedReceipt>,
    results: BTreeMap<String, PersistedMatchResult>,
}

/// In-memory PropertyStore untuk unit/integration test lokal (tidak dianggap durable untuk produksi).
pub struct InMemoryPropertyStore {
    inner: RwLock<MemoryDb>,
    fail_next_commit: AtomicBool,
}

impl Default for InMemoryPropertyStore {
    fn default() -> Self {
        Self::new()
    }
}

impl InMemoryPropertyStore {
    pub fn new() -> Self {
        Self {
            inner: RwLock::new(MemoryDb::default()),
            fail_next_commit: AtomicBool::new(false),
        }
    }

    pub fn inject_next_commit_failure(&self) {
        self.fail_next_commit.store(true, Ordering::SeqCst);
    }

    pub fn ledger_len(&self, match_id: &str) -> usize {
        self.inner
            .read()
            .ok()
            .and_then(|g| g.ledger.get(match_id).map(|v| v.len()))
            .unwrap_or(0)
    }

    pub fn has_result(&self, match_id: &str) -> bool {
        self.inner
            .read()
            .ok()
            .is_some_and(|g| g.results.contains_key(match_id))
    }
}

impl PropertyStore for InMemoryPropertyStore {
    fn is_durable(&self) -> bool {
        false
    }

    fn migrate(&self) -> Result<(), StoreError> {
        Ok(())
    }

    fn commit_transition(&self, bundle: CommitBundle) -> Result<(), StoreError> {
        if self.fail_next_commit.swap(false, Ordering::SeqCst) {
            return Err(StoreError::new(
                "STORE_COMMIT_FAILED",
                "Simulasi kegagalan commit atomik sebelum publish.",
            ));
        }
        let mut db = self
            .inner
            .write()
            .map_err(|_| StoreError::new("STORE_POISONED", "Lock store in-memory terganggu."))?;
        let match_id = bundle.state.runtime.match_id.clone();

        db.matches.insert(match_id.clone(), bundle.state);
        let evs = db.events.entry(match_id.clone()).or_default();
        if !evs.iter().any(|e| e.revision == bundle.event.revision) {
            evs.push(bundle.event);
        }
        let led = db.ledger.entry(match_id.clone()).or_default();
        for row in bundle.new_ledger_rows {
            if !led.iter().any(|r| r.tx_id == row.tx_id) {
                led.push(row);
            }
        }
        if let Some(receipt) = bundle.receipt {
            let key = (
                receipt.match_id.clone(),
                receipt.actor_id.clone(),
                receipt.action_id.clone(),
            );
            db.receipts.entry(key).or_insert(receipt);
        }
        if let Some(res) = bundle.result {
            db.results.insert(match_id, res);
        }
        Ok(())
    }

    fn load_latest_match(&self, match_id: &str) -> Result<Option<PersistedMatchState>, StoreError> {
        let db = self
            .inner
            .read()
            .map_err(|_| StoreError::new("STORE_POISONED", "Lock store terganggu."))?;
        Ok(db.matches.get(match_id).cloned())
    }

    fn load_events_since(
        &self,
        match_id: &str,
        after_revision: u64,
    ) -> Result<Vec<PersistedEvent>, StoreError> {
        let db = self
            .inner
            .read()
            .map_err(|_| StoreError::new("STORE_POISONED", "Lock store terganggu."))?;
        Ok(db
            .events
            .get(match_id)
            .map(|list| {
                list.iter()
                    .filter(|ev| ev.revision > after_revision)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default())
    }

    fn get_receipt(
        &self,
        match_id: &str,
        actor_id: &str,
        action_id: &str,
    ) -> Result<Option<PersistedReceipt>, StoreError> {
        let db = self
            .inner
            .read()
            .map_err(|_| StoreError::new("STORE_POISONED", "Lock store terganggu."))?;
        Ok(db
            .receipts
            .get(&(
                match_id.to_string(),
                actor_id.to_string(),
                action_id.to_string(),
            ))
            .cloned())
    }
}

/// PostgreSQL / Supabase PropertyStore menggunakan `psql` dengan transaksi SQL atomik (`BEGIN; ... COMMIT;`).
/// Antarmuka trait `PropertyStore` terisolasi agar mudah ditukar ke `sqlx::PgPool` di environment dengan akses `crates.io`.
pub struct PostgresPropertyStore {
    database_url: String,
}

impl PostgresPropertyStore {
    pub fn new(database_url: impl Into<String>) -> Result<Self, StoreError> {
        let url = database_url.into().trim().to_string();
        if !url.starts_with("postgres://") && !url.starts_with("postgresql://") {
            return Err(StoreError::new(
                "INVALID_DATABASE_URL",
                "DATABASE_URL harus menggunakan skema postgres:// atau postgresql://.",
            ));
        }
        Ok(Self { database_url: url })
    }

    fn exec_psql(&self, sql: &str) -> Result<String, StoreError> {
        let mut child = Command::new("psql")
            .arg(&self.database_url)
            .arg("-v")
            .arg("ON_ERROR_STOP=1")
            .arg("-X")
            .arg("-q")
            .arg("-A")
            .arg("-t")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                StoreError::new(
                    "POSTGRES_UNAVAILABLE",
                    format!("Gagal menjalankan client PostgreSQL (psql): {e}"),
                )
            })?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(sql.as_bytes()).map_err(|e| {
                StoreError::new("POSTGRES_IO_ERROR", format!("Gagal menulis SQL ke psql: {e}"))
            })?;
        }
        let out = child.wait_with_output().map_err(|e| {
            StoreError::new("POSTGRES_WAIT_ERROR", format!("Gagal menunggu proses psql: {e}"))
        })?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(StoreError::new(
                "POSTGRES_QUERY_FAILED",
                if err.is_empty() {
                    "Eksekusi PostgreSQL gagal.".to_string()
                } else {
                    err
                },
            ));
        }
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    }
}

fn sql_str(raw: &str) -> String {
    format!("'{}'", raw.replace('\0', "").replace('\'', "''"))
}

fn sql_opt_str(raw: Option<&str>) -> String {
    match raw {
        Some(v) => sql_str(v),
        None => "NULL".to_string(),
    }
}

fn sql_json(val: &Value) -> Result<String, StoreError> {
    let serialized = serde_json::to_string(val).map_err(|e| {
        StoreError::new("SERIALIZE_ERROR", format!("Gagal serialisasi JSON ke PostgreSQL: {e}"))
    })?;
    Ok(format!("{}::jsonb", sql_str(&serialized)))
}

pub fn build_commit_sql(bundle: &CommitBundle) -> Result<String, StoreError> {
    let domain = &bundle.state.domain;
    let rt = &bundle.state.runtime;
    let mid = sql_str(&rt.match_id);
    let pause_sql = match &rt.pause_state {
        Some(p) => sql_json(&serde_json::to_value(p).map_err(|e| {
            StoreError::new("SERIALIZE_ERROR", e.to_string())
        })?)?,
        None => "NULL".to_string(),
    };
    let domain_json = sql_json(&serde_json::to_value(domain).map_err(|e| {
        StoreError::new("SERIALIZE_ERROR", e.to_string())
    })?)?;
    let runtime_json = sql_json(&serde_json::to_value(rt).map_err(|e| {
        StoreError::new("SERIALIZE_ERROR", e.to_string())
    })?)?;
    let commitment_hex: String = domain
        .rng_commitment_hex()
        .unwrap_or_default();

    let mut sql = String::with_capacity(4096);
    sql.push_str("BEGIN;\n");
    sql.push_str(&format!(
        "INSERT INTO matches (match_id, room_code, rules_version, board_version, deck_version, status, phase, revision, turn_id, active_seat, round_number, deadline_at, ingress_seq, pause_state, seed_commitment, created_at, updated_at) \
         VALUES ({mid}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {pause_sql}, {}, {}, {}) \
         ON CONFLICT (match_id) DO UPDATE SET \
         status = EXCLUDED.status, phase = EXCLUDED.phase, revision = EXCLUDED.revision, turn_id = EXCLUDED.turn_id, \
         active_seat = EXCLUDED.active_seat, round_number = EXCLUDED.round_number, deadline_at = EXCLUDED.deadline_at, \
         ingress_seq = EXCLUDED.ingress_seq, pause_state = EXCLUDED.pause_state, updated_at = EXCLUDED.updated_at;\n",
        sql_str(&rt.room_code),
        sql_str(&rt.rules_version),
        sql_str(&rt.board_version),
        sql_str(&rt.deck_version),
        sql_str(&rt.status),
        sql_str(&format!("{:?}", domain.turn.phase)),
        domain.revision,
        domain.turn.turn_id,
        domain.turn.active,
        domain.turn.round,
        domain.deadline,
        rt.ingress_seq,
        sql_str(&commitment_hex),
        rt.created_at,
        bundle.server_time
    ));

    for seat_meta in &rt.seats {
        let s = seat_meta.seat;
        let pawn = &domain.turn.pawns[s];
        let p_status = if domain.solvent[s] { "ACTIVE" } else { "BANKRUPT" };
        let ctrl = match seat_meta.controller {
            SeatController::Human => "HUMAN",
            SeatController::Bot => "BOT",
        };
        let held = sql_json(&Value::Array(
            domain.turn.held_cards(s).into_iter().map(Value::String).collect(),
        ))?;
        let grace = seat_meta
            .grace_deadline_at
            .map(|g| g.to_string())
            .unwrap_or_else(|| "NULL".to_string());
        sql.push_str(&format!(
            "INSERT INTO match_players (match_id, seat, player_id, display_name, verifier_token_hash, cash, position, jailed, jail_attempts, status, controller, controller_epoch, grace_deadline_at, held_card_ids) \
             VALUES ({mid}, {s}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {grace}, {held}) \
             ON CONFLICT (match_id, seat) DO UPDATE SET \
             display_name = EXCLUDED.display_name, cash = EXCLUDED.cash, position = EXCLUDED.position, \
             jailed = EXCLUDED.jailed, jail_attempts = EXCLUDED.jail_attempts, status = EXCLUDED.status, \
             controller = EXCLUDED.controller, controller_epoch = EXCLUDED.controller_epoch, \
             grace_deadline_at = EXCLUDED.grace_deadline_at, held_card_ids = EXCLUDED.held_card_ids;\n",
            sql_str(&seat_meta.player_id),
            sql_str(&seat_meta.display_name),
            sql_str(&seat_meta.verifier_token_hash),
            domain.estate.cash[s],
            pawn.position,
            pawn.jailed,
            pawn.attempts,
            sql_str(p_status),
            sql_str(ctrl),
            seat_meta.controller_epoch
        ));
    }

    for (tile_id, title) in domain.estate.titles.iter().enumerate() {
        let owner_sql = title
            .owner
            .map(|o| o.to_string())
            .unwrap_or_else(|| "NULL".to_string());
        sql.push_str(&format!(
            "INSERT INTO match_titles (match_id, tile_id, owner_seat, mortgaged, level) \
             VALUES ({mid}, {tile_id}, {owner_sql}, {}, {}) \
             ON CONFLICT (match_id, tile_id) DO UPDATE SET \
             owner_seat = EXCLUDED.owner_seat, mortgaged = EXCLUDED.mortgaged, level = EXCLUDED.level;\n",
            title.mortgaged, title.level
        ));
    }

    let pub_delta = sql_json(&bundle.event.public_delta)?;
    let priv_deltas = sql_json(&serde_json::to_value(&bundle.event.private_deltas).map_err(|e| {
        StoreError::new("SERIALIZE_ERROR", e.to_string())
    })?)?;
    sql.push_str(&format!(
        "INSERT INTO match_events (match_id, revision, event_type, public_delta, private_deltas, server_time) \
         VALUES ({mid}, {}, {}, {pub_delta}, {priv_deltas}, {}) ON CONFLICT (match_id, revision) DO NOTHING;\n",
        bundle.event.revision,
        sql_str(&bundle.event.event_type),
        bundle.event.server_time
    ));

    for row in &bundle.new_ledger_rows {
        sql.push_str(&format!(
            "INSERT INTO money_ledger (match_id, tx_id, revision, debit_account, credit_account, amount, reason, debt_id, action_id, created_at) \
             VALUES ({mid}, {}, {}, {}, {}, {}, {}, {}, {}, {}) ON CONFLICT (match_id, tx_id) DO NOTHING;\n",
            row.tx_id,
            row.revision,
            sql_str(&row.debit_account),
            sql_str(&row.credit_account),
            row.amount,
            sql_str(&row.reason),
            sql_opt_str(row.debt_id.as_deref()),
            sql_opt_str(row.action_id.as_deref()),
            row.created_at
        ));
    }

    sql.push_str(&format!(
        "INSERT INTO match_snapshots (match_id, revision, server_state, runtime_meta, created_at) \
         VALUES ({mid}, {}, {domain_json}, {runtime_json}, {}) ON CONFLICT (match_id, revision) DO NOTHING;\n",
        domain.revision, bundle.server_time
    ));

    if let Some(rec) = &bundle.receipt {
        let dec_sql = rec
            .decision_id
            .map(|d| d.to_string())
            .unwrap_or_else(|| "NULL".to_string());
        sql.push_str(&format!(
            "INSERT INTO action_receipts (match_id, actor_id, action_id, payload_hash, accepted, revision, error_code, decision_id, created_at) \
             VALUES ({mid}, {}, {}, {}, {}, {}, {}, {dec_sql}, {}) ON CONFLICT (match_id, actor_id, action_id) DO NOTHING;\n",
            sql_str(&rec.actor_id),
            sql_str(&rec.action_id),
            sql_str(&rec.payload_hash),
            rec.accepted,
            rec.revision,
            sql_opt_str(rec.error_code.as_deref()),
            rec.created_at
        ));
    }

    if let Some(res) = &bundle.result {
        let ranks_json = sql_json(&serde_json::to_value(&res.rankings).map_err(|e| {
            StoreError::new("SERIALIZE_ERROR", e.to_string())
        })?)?;
        sql.push_str(&format!(
            "INSERT INTO match_results (match_id, reason, rankings, total_rounds, finished_at) \
             VALUES ({mid}, {}, {ranks_json}, {}, {}) ON CONFLICT (match_id) DO NOTHING;\n",
            sql_str(&res.reason),
            res.total_rounds,
            res.finished_at
        ));
    }

    sql.push_str("COMMIT;\n");
    Ok(sql)
}

impl PropertyStore for PostgresPropertyStore {
    fn is_durable(&self) -> bool {
        true
    }

    fn migrate(&self) -> Result<(), StoreError> {
        self.exec_psql(MIGRATION_0001_SQL).map(|_| ())
    }

    fn commit_transition(&self, bundle: CommitBundle) -> Result<(), StoreError> {
        let sql = build_commit_sql(&bundle)?;
        self.exec_psql(&sql).map(|_| ())
    }

    fn load_latest_match(&self, match_id: &str) -> Result<Option<PersistedMatchState>, StoreError> {
        let sql = format!(
            "SELECT json_build_object('domain', server_state, 'runtime', runtime_meta)::text \
             FROM match_snapshots WHERE match_id = {} ORDER BY revision DESC LIMIT 1;",
            sql_str(match_id)
        );
        let out = self.exec_psql(&sql)?;
        let line = out.trim();
        if line.is_empty() {
            return Ok(None);
        }
        let parsed: PersistedMatchState = serde_json::from_str(line).map_err(|e| {
            StoreError::new("DESERIALIZE_ERROR", format!("Snapshot rusak: {e}"))
        })?;
        Ok(Some(parsed))
    }

    fn load_events_since(
        &self,
        match_id: &str,
        after_revision: u64,
    ) -> Result<Vec<PersistedEvent>, StoreError> {
        let sql = format!(
            "SELECT COALESCE(json_agg(json_build_object(\
                'matchId', match_id, 'revision', revision, 'eventType', event_type, \
                'publicDelta', public_delta, 'privateDeltas', private_deltas, 'serverTime', server_time\
             ) ORDER BY revision ASC), '[]'::json)::text \
             FROM match_events WHERE match_id = {} AND revision > {};",
            sql_str(match_id),
            after_revision
        );
        let out = self.exec_psql(&sql)?;
        let line = out.trim();
        if line.is_empty() {
            return Ok(Vec::new());
        }
        serde_json::from_str(line)
            .map_err(|e| StoreError::new("DESERIALIZE_ERROR", format!("Event log rusak: {e}")))
    }

    fn get_receipt(
        &self,
        match_id: &str,
        actor_id: &str,
        action_id: &str,
    ) -> Result<Option<PersistedReceipt>, StoreError> {
        let sql = format!(
            "SELECT json_build_object(\
                'matchId', match_id, 'actorId', actor_id, 'actionId', action_id, \
                'payloadHash', payload_hash, 'accepted', accepted, 'revision', revision, \
                'errorCode', error_code, 'decisionId', decision_id, 'createdAt', created_at\
             )::text FROM action_receipts WHERE match_id = {} AND actor_id = {} AND action_id = {};",
            sql_str(match_id),
            sql_str(actor_id),
            sql_str(action_id)
        );
        let out = self.exec_psql(&sql)?;
        let line = out.trim();
        if line.is_empty() {
            return Ok(None);
        }
        let parsed: PersistedReceipt = serde_json::from_str(line).map_err(|e| {
            StoreError::new("DESERIALIZE_ERROR", format!("Receipt rusak: {e}"))
        })?;
        Ok(Some(parsed))
    }
}
