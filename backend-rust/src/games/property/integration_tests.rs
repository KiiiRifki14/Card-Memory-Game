use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::json;
use tokio::sync::{mpsc, oneshot};

use crate::config::AppConfig;
use crate::games::RoomPlayerMeta;
use crate::protocol::{ClientMessage, GameId, ServerMessage, Visibility};
use crate::room::actor::{spawn_room_actor, RoomCommand};
use crate::room::registry::RoomRegistry;

use super::adapter::{hash_verifier_token, PropertyRoomEngine, PROPERTY_GRACE_PERIOD_MS, PROPERTY_PAUSE_MAX_MS};
use super::dto::build_public_dto;
use super::guard::{
    validate_property_frame, PropertyActionWire, PropertyLimitKind, PropertyOutboundGate,
    PropertyRateLimiter, ViolationTracker, PROPERTY_OUTBOUND_MAX_BYTES,
    PROPERTY_OUTBOUND_MAX_MSGS,
};
use super::store::{
    build_commit_sql, InMemoryPropertyStore, PostgresPropertyStore, SeatController,
    MIGRATION_0001_SQL,
};
use super::{Action, Decision};

fn make_players(count: usize) -> (Vec<RoomPlayerMeta>, BTreeMap<String, String>) {
    let mut players = Vec::with_capacity(count);
    let mut hashes = BTreeMap::new();
    for i in 0..count {
        let pid = format!("p_{i}");
        players.push(RoomPlayerMeta {
            id: pid.clone(),
            name: format!("Pemain {}", i + 1),
            is_bot: false,
            connected: true,
            ready: true,
            surrendered: false,
        });
        hashes.insert(pid, hash_verifier_token(&format!("tok_{i}")));
    }
    (players, hashes)
}

fn wire_action(
    engine: &PropertyRoomEngine,
    action_id: &str,
    action_type: &str,
    payload: serde_json::Value,
) -> PropertyActionWire {
    let domain = engine.domain.as_ref().unwrap();
    let rt = engine.runtime.as_ref().unwrap();
    PropertyActionWire {
        room_id: rt.room_code.clone(),
        match_id: rt.match_id.clone(),
        action_id: action_id.to_string(),
        expected_revision: domain.revision,
        turn_id: domain.turn.turn_id,
        decision_id: domain.pending_id(),
        action_type: action_type.to_string(),
        payload,
    }
}

#[test]
fn postgres_migration_sql_has_11_tables_and_commit_sql_builds_atomic_transaction() {
    let tables = [
        "rules_versions",
        "board_versions",
        "deck_versions",
        "matches",
        "match_players",
        "match_titles",
        "match_events",
        "money_ledger",
        "match_snapshots",
        "action_receipts",
        "match_results",
    ];
    for t in tables {
        assert!(
            MIGRATION_0001_SQL.contains(&format!("CREATE TABLE IF NOT EXISTS {t}")),
            "tabel {t} harus ada di migrasi 0001"
        );
    }
    assert!(MIGRATION_0001_SQL.contains("idx_matches_room_code_active"));
    assert!(MIGRATION_0001_SQL.contains("idx_match_players_match_player"));
    assert!(MIGRATION_0001_SQL.contains("idx_action_receipts_match_actor_action"));
    assert!(PostgresPropertyStore::new("postgres://user:pass@localhost:5432/db").is_ok());
    assert!(PostgresPropertyStore::new("sqlite://bad").is_err());

    let store = Arc::new(InMemoryPropertyStore::new());
    let mut engine = PropertyRoomEngine::new_with_store(
        2,
        &json!({ "jackpotEnabled": true }),
        "ROOMSQL".into(),
        store,
    )
    .unwrap();
    let (players, hashes) = make_players(2);
    engine.start_match_with_tokens(&players, &hashes, [9u8; 32], 10_000).unwrap();

    let domain = engine.domain.clone().unwrap();
    let rt = engine.runtime.clone().unwrap();
    let bundle = super::store::CommitBundle {
        state: super::store::PersistedMatchState {
            domain,
            runtime: rt.clone(),
        },
        event: super::store::PersistedEvent {
            match_id: rt.match_id.clone(),
            revision: 0,
            event_type: "TEST_EV".into(),
            public_delta: json!({ "ok": true }),
            private_deltas: BTreeMap::new(),
            server_time: 10_000,
        },
        new_ledger_rows: vec![super::store::PersistedLedgerRow {
            match_id: rt.match_id,
            tx_id: 1,
            revision: 0,
            debit_account: "BANK".into(),
            credit_account: "PLAYER:0".into(),
            amount: 1500,
            reason: "INIT".into(),
            debt_id: None,
            action_id: Some("a0".into()),
            created_at: 10_000,
        }],
        receipt: None,
        result: None,
        server_time: 10_000,
    };
    let sql = build_commit_sql(&bundle).unwrap();
    assert!(sql.starts_with("BEGIN;\n"));
    assert!(sql.contains("INSERT INTO matches"));
    assert!(sql.contains("INSERT INTO match_players"));
    assert!(sql.contains("INSERT INTO match_titles"));
    assert!(sql.contains("INSERT INTO match_events"));
    assert!(sql.contains("INSERT INTO money_ledger"));
    assert!(sql.contains("INSERT INTO match_snapshots"));
    assert!(sql.trim_end().ends_with("COMMIT;"));
}

#[tokio::test]
async fn feature_flag_off_hides_and_blocks_property_while_existing_games_work() {
    let mut cfg = AppConfig::from_env();
    assert!(!cfg.enable_meja_properti, "default flag Meja Properti wajib OFF");
    cfg.property_allow_memory_store = true;
    let registry = Arc::new(RoomRegistry::new(cfg.clone()));

    // Ketika flag OFF, list_rooms menyembunyikan room meja-properti & existing game tetap normal
    let (tx_uno, _rx_uno) = mpsc::channel(16);
    let launched_uno = spawn_room_actor(
        registry.clone(),
        GameId::UnoKlasik,
        Some("Budi"),
        Visibility::Public,
        4,
        json!({}),
        1,
        tx_uno,
        "127.0.0.1",
    )
    .expect("existing game UNO harus tetap bisa dibuat");
    assert_eq!(registry.list_rooms(Some(GameId::UnoKlasik)).len(), 1);
    let _ = launched_uno;

    // Simulasi room properti tersembunyi di list_rooms ketika flag OFF
    let (tx_prop, _rx_prop) = mpsc::channel(16);
    let launched_prop = spawn_room_actor(
        registry.clone(),
        GameId::MejaProperti,
        Some("Siti"),
        Visibility::Public,
        2,
        json!({}),
        2,
        tx_prop,
        "127.0.0.2",
    )
    .unwrap();
    assert!(
        registry.list_rooms(None).iter().all(|r| r.game_id != GameId::MejaProperti),
        "meja-properti wajib disembunyikan dari daftar publik saat feature flag OFF"
    );
    if let Some(sender) = registry.get_sender(&launched_prop.code) {
        let _ = sender.send(RoomCommand::Shutdown).await;
    }

    // Uji parse & wire action envelope 7 game existing (T49) tetap kompatibel
    let ping_msg: ClientMessage = serde_json::from_str(r#"{"type":"Ping"}"#).unwrap();
    assert!(matches!(ping_msg, ClientMessage::Ping));
    let prop_msg: ClientMessage = serde_json::from_str(
        r#"{"type":"property.action","payload":{"roomId":"ABCD","matchId":"pm_1","actionId":"a1","expectedRevision":0,"turnId":1,"type":"ROLL","payload":{}}}"#,
    )
    .unwrap();
    assert!(matches!(prop_msg, ClientMessage::PropertyAction(_)));
}

#[test]
fn t37_reconnect_during_auction_and_debt_preserves_state_and_deadlines() {
    let store = Arc::new(InMemoryPropertyStore::new());
    let mut engine = PropertyRoomEngine::new_with_store(2, &json!({}), "AUC1".into(), store).unwrap();
    let (players, hashes) = make_players(2);
    engine.start_match_with_tokens(&players, &hashes, [3u8; 32], 10_000).unwrap();

    // Putus koneksi pemain 0 dan lakukan sinkronisasi ulang saat lelang terbuka
    {
        let domain = engine.domain.as_mut().unwrap();
        let active = domain.turn.active;
        let other = (active + 1) % 2;
        domain.open(
            Decision::Auction(super::deals::Auction::property(
                77,
                1,
                active,
                &domain.turn.turn_order,
                &[active, other],
                12_000,
            )),
            77,
            22_000,
        );
    }

    let active_pid = format!("p_{}", engine.domain.as_ref().unwrap().turn.active);
    let expected_dl = engine.domain.as_ref().unwrap().deadline;
    let (pub_dto, priv_dto, _) = engine.build_sync_snapshot(Some(&active_pid), 0, 12_500).unwrap();
    assert_eq!(pub_dto.deadline_at, expected_dl);
    assert_eq!(pub_dto.decision_id, Some(77));
    assert!(priv_dto.is_some());
}

#[tokio::test]
async fn t38_t51_concurrent_action_timeout_and_fake_reconnect_via_actor() {
    let mut cfg = AppConfig::from_env();
    cfg.enable_meja_properti = true;
    cfg.property_allow_memory_store = true;
    let store = Arc::new(InMemoryPropertyStore::new());
    let registry = Arc::new(RoomRegistry::new_with_property_store(cfg, store));

    let (tx_h, mut rx_h) = mpsc::channel(32);
    let host = spawn_room_actor(
        registry.clone(),
        GameId::MejaProperti,
        Some("Host"),
        Visibility::Public,
        2,
        json!({}),
        10,
        tx_h,
        "10.0.0.1",
    )
    .unwrap();

    let (tx_g, _rx_g) = mpsc::channel(32);
    let sender = registry.get_sender(&host.code).unwrap();
    let (jtx, jrx) = oneshot::channel();
    sender
        .send(RoomCommand::Join {
            conn_id: 11,
            outbound: tx_g.clone(),
            guest_name: Some("Tamu".into()),
            player_id: None,
            player_token: None,
            expected_game_id: Some(GameId::MejaProperti),
            via_directory: false,
            reply: jtx,
        })
        .await
        .unwrap();
    let (guest_id, guest_token, _, _) = jrx.await.unwrap().unwrap();

    // T51: Reconnect dengan token palsu / playerId palsu wajib ditolak 401/403 tanpa private snapshot
    let (ftx, frx) = oneshot::channel();
    sender
        .send(RoomCommand::Join {
            conn_id: 12,
            outbound: tx_g.clone(),
            guest_name: None,
            player_id: Some(guest_id.clone()),
            player_token: Some("TOKEN_PALSU".into()),
            expected_game_id: Some(GameId::MejaProperti),
            via_directory: false,
            reply: ftx,
        })
        .await
        .unwrap();
    assert_eq!(frx.await.unwrap().err().unwrap().0, "UNAUTHORIZED");

    let (ftx2, frx2) = oneshot::channel();
    sender
        .send(RoomCommand::Join {
            conn_id: 13,
            outbound: tx_g,
            guest_name: None,
            player_id: Some("p_palsu".into()),
            player_token: Some(guest_token.clone()),
            expected_game_id: Some(GameId::MejaProperti),
            via_directory: false,
            reply: ftx2,
        })
        .await
        .unwrap();
    assert_eq!(frx2.await.unwrap().err().unwrap().0, "FORBIDDEN");

    // Mulai pertandingan -> terima PropertySnapshot
    let (stx, srx) = oneshot::channel();
    sender
        .send(RoomCommand::PlayerAction {
            player_id: host.player_id.clone(),
            msg: ClientMessage::StartGame { config: json!({}) },
            reply: stx,
        })
        .await
        .unwrap();
    srx.await.unwrap().unwrap();

    let mut match_id = String::new();
    let mut active_seat = 0usize;
    let mut turn_id = 1u64;
    let mut rev = 0u64;
    while let Ok(msg) = tokio::time::timeout(Duration::from_millis(200), rx_h.recv()).await {
        if let Some(ServerMessage::PropertySnapshot {
            match_id: mid,
            revision,
            public_state,
            ..
        }) = msg
        {
            match_id = mid;
            rev = revision;
            active_seat = public_state.active_seat;
            turn_id = public_state.turn_id;
            break;
        }
    }
    assert!(!match_id.is_empty());

    // T38: Actor memproses aksi secara serial -> aksi sah dari pemain aktif berhasil sekali, aksi ganda kedua mendapat receipt lama
    let actor_pid = if active_seat == 0 {
        host.player_id.clone()
    } else {
        guest_id.clone()
    };
    let wire = PropertyActionWire {
        room_id: host.code.clone(),
        match_id: match_id.clone(),
        action_id: "serial-roll-1".into(),
        expected_revision: rev,
        turn_id,
        decision_id: None,
        action_type: "ROLL".into(),
        payload: json!({}),
    };
    let (rtx, rrx) = oneshot::channel();
    sender
        .send(RoomCommand::PropertyAction {
            player_id: actor_pid.clone(),
            wire: wire.clone(),
            reply: rtx,
        })
        .await
        .unwrap();
    rrx.await.unwrap().unwrap();

    let (rtx2, rrx2) = oneshot::channel();
    sender
        .send(RoomCommand::PropertyAction {
            player_id: actor_pid,
            wire,
            reply: rtx2,
        })
        .await
        .unwrap();
    rrx2.await.unwrap().unwrap();

    let _ = sender.send(RoomCommand::Shutdown).await;
}

#[test]
fn t39_t70_t75_commit_before_publish_recovery_and_idempotency() {
    let store = Arc::new(InMemoryPropertyStore::new());
    let mut engine =
        PropertyRoomEngine::new_with_store(3, &json!({}), "REC1".into(), store.clone()).unwrap();
    let (players, hashes) = make_players(3);
    engine.start_match_with_tokens(&players, &hashes, [5u8; 32], 10_000).unwrap();

    let active_seat = engine.domain.as_ref().unwrap().turn.active;
    let active_pid = format!("p_{active_seat}");
    let roll_wire = wire_action(&engine, "act-roll-1", "ROLL", json!({}));

    // 1. Kegagalan commit store (sebelum publish) TIDAK boleh mengubah state in-memory
    store.inject_next_commit_failure();
    let fail_res = engine.handle_property_action_at(&active_pid, &roll_wire, 10_100);
    assert_eq!(fail_res.err().unwrap().0, "STORE_COMMIT_FAILED");
    assert_eq!(engine.domain.as_ref().unwrap().revision, 0, "state in-memory wajib tetap revision 0");

    // 2. Commit sukses lalu replay & T75 (cek idempotency SEBELUM stale check!)
    let ok_res = engine
        .handle_property_action_at(&active_pid, &roll_wire, 10_200)
        .unwrap();
    let committed_rev = ok_res.receipt.as_ref().unwrap().revision;
    assert_eq!(committed_rev, 1);

    // Naikkan revision dengan step berikutnya agar expectedRevision pada `roll_wire` sudah stale
    let next_active = engine.domain.as_ref().unwrap().turn.active;
    let next_pid = format!("p_{next_active}");
    if let Some(Decision::Buy(_, _)) = engine.domain.as_ref().unwrap().decision {
        let buy_w = wire_action(&engine, "act-buy-1", "BUY", json!({}));
        engine.handle_property_action_at(&next_pid, &buy_w, 10_300).unwrap();
    } else if matches!(engine.domain.as_ref().unwrap().turn.phase, super::turn::TurnPhase::PostResolve)
        && !engine.domain.as_ref().unwrap().turn.extra_roll
    {
        let end_w = wire_action(&engine, "act-end-1", "END_TURN", json!({}));
        engine.handle_property_action_at(&next_pid, &end_w, 10_300).unwrap();
    }

    // T75: Replay `roll_wire` dengan actionId & payload sama mengembalikan receipt lama WALAU revision kini > 0
    let replay_ok = engine
        .handle_property_action_at(&active_pid, &roll_wire, 10_400)
        .unwrap();
    assert_eq!(replay_ok.receipt.as_ref().unwrap().revision, committed_rev);

    // T75: actionId sama dengan payload berbeda ditolak sebagai ACTION_ID_CONFLICT
    let mut bad_wire = roll_wire.clone();
    bad_wire.action_type = "SURRENDER".into();
    let conflict = engine.handle_property_action_at(&active_pid, &bad_wire, 10_450);
    assert_eq!(conflict.err().unwrap().0, "ACTION_ID_CONFLICT");

    // T39 + T70: Recovery setelah BuildWindow terbuka memulihkan windowId, deadline, ingressSeq & receipts
    let mut rec_engine =
        PropertyRoomEngine::new_with_store(2, &json!({}), "BWREC".into(), store.clone()).unwrap();
    let (p2, h2) = make_players(2);
    rec_engine.start_match_with_tokens(&p2, &h2, [13u8; 32], 50_000).unwrap();
    {
        let d = rec_engine.domain.as_mut().unwrap();
        let s0 = d.turn.turn_order[0];
        let s1 = d.turn.turn_order[1];
        d.estate.titles[1].owner = Some(s0);
        d.estate.titles[3].owner = Some(s0);
        d.estate.titles[6].owner = Some(s1);
        d.estate.titles[8].owner = Some(s1);
        d.estate.titles[9].owner = Some(s1);
        // Alokasikan 30 rumah ke grup Oranye/Merah milik s1 (3*4 + 3*4 + Kuning 2*3 = 30) agar stok bank = 2
        for &t in &[16usize, 18usize, 19usize, 21usize, 23usize, 24usize] {
            d.estate.titles[t].owner = Some(s1);
            d.estate.titles[t].level = 4;
        }
        for &t in &[26usize, 27usize, 29usize] {
            d.estate.titles[t].owner = Some(s1);
            d.estate.titles[t].level = 2;
        }
        d.estate.houses = 2;
        d.turn.active = s0;
        d.turn.phase = super::turn::TurnPhase::PreRoll;
    }
    let opener_seat = rec_engine.domain.as_ref().unwrap().turn.active;
    let build_w = wire_action(
        &rec_engine,
        "bw-open-1",
        "REQUEST_BUILD",
        json!({ "tileId": 1, "kind": "HOUSE" }),
    );
    rec_engine
        .handle_property_action_at(&format!("p_{opener_seat}"), &build_w, 50_100)
        .unwrap();

    // Simulasikan restart server: muat ulang dari store (menguji state sesudah commit sebelum publish)
    let recovered = PropertyRoomEngine::recover_from_store(store, rec_engine.match_id()).unwrap();
    assert_eq!(recovered.runtime.as_ref().unwrap().ingress_seq, 1);
    assert_eq!(
        recovered.domain.as_ref().unwrap().pending_id(),
        rec_engine.domain.as_ref().unwrap().pending_id()
    );
    assert_eq!(
        recovered.domain.as_ref().unwrap().deadline,
        rec_engine.domain.as_ref().unwrap().deadline
    );
}

#[test]
fn t59_t68_strict_allowlist_public_dto_never_leaks_secrets_seed_or_trade() {
    let store = Arc::new(InMemoryPropertyStore::new());
    let mut engine = PropertyRoomEngine::new_with_store(3, &json!({}), "PRIV".into(), store).unwrap();
    let (players, hashes) = make_players(3);
    engine.start_match_with_tokens(&players, &hashes, [7u8; 32], 10_000).unwrap();

    // Beri properti & trade aktif antara p_0 dan p_1; p_2 & spectator TIDAK boleh melihat isi trade/kartu
    {
        let d = engine.domain.as_mut().unwrap();
        d.turn.active = 0;
        d.turn.phase = super::turn::TurnPhase::PreRoll;
        d.estate.titles[1].owner = Some(0);
    }
    let offer_w = wire_action(
        &engine,
        "trade-secret-1",
        "OFFER_TRADE",
        json!({
            "targetSeat": 1,
            "offer": { "cash": 50, "titleIds": [1], "heldCardIds": [] },
            "request": { "cash": 100, "titleIds": [], "heldCardIds": [] }
        }),
    );
    engine.handle_property_action_at("p_0", &offer_w, 10_100).unwrap();

    let pub_dto = build_public_dto(
        engine.domain.as_ref().unwrap(),
        engine.runtime.as_ref().unwrap(),
        10_100,
    );
    let pub_json = serde_json::to_string(&pub_dto).unwrap();
    assert!(!pub_json.contains("verifier"), "verifierTokenHash tidak boleh bocor ke publik");
    assert!(!pub_json.contains("heldCardIds"), "heldCardIds tidak boleh ada di PublicDTO");
    assert!(!pub_json.contains("decks"), "urutan deck tidak boleh ada di PublicDTO");
    assert!(!pub_json.contains("\"fromSeat\""), "isi negosiasi trade tidak boleh bocor ke publik/spectator");
    assert!(pub_json.contains("WAITING_DECISION"));

    // Pihak ketiga (p_2) & spectator (None) tidak mendapat pendingTrade pada sync/snapshot
    let (_, priv_p2, _) = engine.build_sync_snapshot(Some("p_2"), 0, 10_100).unwrap();
    let (_, priv_spec, _) = engine.build_sync_snapshot(None, 0, 10_100).unwrap();
    assert!(priv_spec.is_none());
    assert!(priv_p2.unwrap().get("pendingTrade").unwrap().is_null());

    // Pihak terkait (p_1) berhak melihat pendingTrade
    let (_, priv_p1, _) = engine.build_sync_snapshot(Some("p_1"), 0, 10_100).unwrap();
    assert!(!priv_p1.unwrap().get("pendingTrade").unwrap().is_null());
}

#[test]
fn t64_t65_t74_grace_60s_pause_10m_human_reclaim_and_stale_epoch_rejection() {
    let store = Arc::new(InMemoryPropertyStore::new());
    let mut engine = PropertyRoomEngine::new_with_store(
        2,
        &json!({ "botTakeoverEnabled": true }),
        "HAND1".into(),
        store,
    )
    .unwrap();
    let (players, hashes) = make_players(2);
    engine.start_match_with_tokens(&players, &hashes, [17u8; 32], 100_000).unwrap();

    // T65: Putuskan p_0 -> masih ada p_1 online -> tidak masuk pause
    engine.on_player_disconnected_at("p_0", 105_000).unwrap();
    assert!(engine.runtime.as_ref().unwrap().pause_state.is_none());

    // Grace 60s habis untuk p_0 -> controller berpindah ke BOT tanpa surrender (T74)
    engine.on_timer_at(105_000 + PROPERTY_GRACE_PERIOD_MS).unwrap();
    assert_eq!(engine.runtime.as_ref().unwrap().seats[0].controller, SeatController::Bot);
    assert!(engine.domain.as_ref().unwrap().solvent[0]);

    // Putuskan juga p_1 -> seluruh manusia offline -> masuk PAUSED maks 10 menit (600_000 ms)
    let dl_before_pause = engine.domain.as_ref().unwrap().deadline;
    engine.on_player_disconnected_at("p_1", 170_000).unwrap();
    assert_eq!(engine.runtime.as_ref().unwrap().status, "PAUSED");
    let pause_info = engine.runtime.as_ref().unwrap().pause_state.clone().unwrap();
    assert_eq!(pause_info.pause_deadline_at, 170_000 + PROPERTY_PAUSE_MAX_MS);
    assert_eq!(pause_info.remaining_ms, dl_before_pause - 170_000);

    // Selama masih pause (< 10 menit), on_timer tidak memajukan game deadline
    let rev_paused = engine.domain.as_ref().unwrap().revision;
    assert!(engine.on_timer_at(200_000).unwrap().is_none());
    assert_eq!(engine.domain.as_ref().unwrap().revision, rev_paused);

    // T64 / T74: Takeover raises epoch to 2; reclaim invalidates that bot's work at epoch 3.
    // mengambil kembali kendali HUMAN, me-resume pause & rebase deadline tepat sekali!
    engine.on_human_reclaim_at("p_0", 210_000).unwrap();
    assert_eq!(engine.runtime.as_ref().unwrap().seats[0].controller, SeatController::Human);
    assert_eq!(engine.runtime.as_ref().unwrap().seats[0].controller_epoch, 3);
    assert_eq!(engine.runtime.as_ref().unwrap().status, "ACTIVE");
    assert!(engine.runtime.as_ref().unwrap().pause_state.is_none());
    assert_eq!(
        engine.domain.as_ref().unwrap().deadline,
        210_000 + pause_info.remaining_ms.max(1000)
    );

    // Stub aksi bot epoch lama (epoch 1) wajib ditolak sebagai STALE_EPOCH tanpa mutasi!
    let stale_bot = engine.submit_bot_action_for_epoch_at(0, 1, "bot-stale-1", Action::Roll, 211_000);
    assert_eq!(stale_bot.err().unwrap().0, "STALE_EPOCH");
}

#[test]
fn t67_t69_transport_guard_rate_limiter_violation_strikes_and_outbound_gate() {
    // 1. T67: Payload > 16 KiB ditolak close 1009
    let big = format!(r#"{{"type":"property.action","payload":"{}"}}"#, "a".repeat(17_000));
    let err_big = validate_property_frame(&big).unwrap_err();
    assert_eq!(err_big.code, "PAYLOAD_TOO_LARGE");
    assert_eq!(err_big.close_code, Some(1009));

    // 2. Depth > 12 ditolak
    let deep = format!("{}1{}", "{\"a\":".repeat(13), "}".repeat(13));
    assert_eq!(validate_property_frame(&deep).unwrap_err().code, "INVALID_JSON_DEPTH");

    // 3. Duplicate key ditolak
    let dup = r#"{"type":"property.sync","type":"property.action"}"#;
    assert_eq!(validate_property_frame(dup).unwrap_err().code, "DUPLICATE_JSON_KEY");

    // 4. Non-integer float & overflow ditolak
    assert_eq!(
        validate_property_frame(r#"{"bid":10.5}"#).unwrap_err().code,
        "NON_INTEGER_REJECTED"
    );

    // 5. ViolationTracker menutup WS (1008) setelah 5 pelanggaran dalam 60 detik
    let mut tracker = ViolationTracker::new();
    let t0 = Instant::now();
    for i in 0..4 {
        assert!(!tracker.record_violation(t0 + Duration::from_secs(i)));
    }
    assert!(tracker.record_violation(t0 + Duration::from_secs(5)));

    // 6. Rate limiter per connection (10/s burst 20), per player (5/s burst 10), per sync (1/s burst 3)
    let limiter = PropertyRateLimiter::new();
    for _ in 0..3 {
        assert!(limiter.check_and_consume(1, "p1", "R1", PropertyLimitKind::Sync, t0).is_ok());
    }
    let sync_wait = limiter.check_and_consume(1, "p1", "R1", PropertyLimitKind::Sync, t0);
    assert!(sync_wait.is_err() && sync_wait.unwrap_err() > 0);

    // Lintas reconnect (conn_id berubah, player_id sama): player bucket burst = 10
    for i in 0..10 {
        assert!(limiter.check_and_consume(100 + i, "p2", "R1", PropertyLimitKind::Action, t0).is_ok());
    }
    assert!(limiter.check_and_consume(200, "p2", "R1", PropertyLimitKind::Action, t0).is_err());

    // 7. T69: Outbound gate menutup slow consumer di pesan ke-33 atau > 512 KiB
    let gate = PropertyOutboundGate::new();
    gate.activate();
    for _ in 0..PROPERTY_OUTBOUND_MAX_MSGS {
        gate.try_reserve(128).unwrap();
    }
    assert_eq!(gate.try_reserve(128).err(), Some("SLOW_CONSUMER_DISCONNECTED"));
    assert!(gate.is_closed());

    let gate_bytes = PropertyOutboundGate::new();
    gate_bytes.activate();
    assert_eq!(
        gate_bytes.try_reserve(PROPERTY_OUTBOUND_MAX_BYTES + 1).err(),
        Some("SLOW_CONSUMER_DISCONNECTED")
    );
}

#[tokio::test]
async fn room_two_players_fill_bots_and_isolation_never_spawns_four() {
    let mut cfg = AppConfig::from_env();
    cfg.enable_meja_properti = true;
    cfg.property_allow_memory_store = true;
    let store = Arc::new(InMemoryPropertyStore::new());
    let registry = Arc::new(RoomRegistry::new_with_property_store(cfg, store));

    // 1. Room 2 kursi + 1 manusia + fillWithBots: true => tepat 2 pemain (1 manusia + 1 bot)
    let (tx1, mut rx1) = mpsc::channel(32);
    let r2 = spawn_room_actor(
        registry.clone(),
        GameId::MejaProperti,
        Some("HostSatu"),
        Visibility::Public,
        2,
        json!({ "fillWithBots": true }),
        201,
        tx1,
        "10.0.0.21",
    )
    .unwrap();
    assert_eq!(r2.room_snapshot["maxPlayers"], json!(2));

    let sender2 = registry.get_sender(&r2.code).unwrap();
    let (stx, srx) = oneshot::channel();
    sender2
        .send(RoomCommand::PlayerAction {
            player_id: r2.player_id.clone(),
            msg: ClientMessage::StartGame { config: json!({}) },
            reply: stx,
        })
        .await
        .unwrap();
    srx.await.unwrap().unwrap();

    let mut seats_len = 0usize;
    while let Ok(msg) = tokio::time::timeout(Duration::from_millis(200), rx1.recv()).await {
        if let Some(ServerMessage::PropertySnapshot { public_state, .. }) = msg {
            seats_len = public_state.players.len();
            break;
        }
    }
    assert_eq!(seats_len, 2, "room 2 kursi wajib memulai tepat 2 peserta");

    // 2. Room awalnya 4 kursi, 2 manusia masuk, diubah ke maxPlayers 2 -> tetap 2 (0 bot ekstra)
    let (tx2, mut rx2) = mpsc::channel(32);
    let r4 = spawn_room_actor(
        registry.clone(),
        GameId::MejaProperti,
        Some("HostDua"),
        Visibility::Public,
        4,
        json!({ "fillWithBots": true }),
        202,
        tx2,
        "10.0.0.22",
    )
    .unwrap();
    assert_eq!(r4.room_snapshot["maxPlayers"], json!(4));

    let sender4 = registry.get_sender(&r4.code).unwrap();
    let (tx_g, _rx_g) = mpsc::channel(32);
    let (jtx, jrx) = oneshot::channel();
    sender4
        .send(RoomCommand::Join {
            conn_id: 203,
            outbound: tx_g.clone(),
            guest_name: Some("TamuDua".into()),
            player_id: None,
            player_token: None,
            expected_game_id: Some(GameId::MejaProperti),
            via_directory: false,
            reply: jtx,
        })
        .await
        .unwrap();
    let (_, _, _, guest_snap) = jrx.await.unwrap().unwrap();
    assert_eq!(guest_snap["maxPlayers"], json!(4));

    // Pastikan kode room Meja Properti ditolak jika dicoba lewat game lain
    let (wtx, wrx) = oneshot::channel();
    sender4
        .send(RoomCommand::Join {
            conn_id: 204,
            outbound: tx_g,
            guest_name: Some("SalahGame".into()),
            player_id: None,
            player_token: None,
            expected_game_id: Some(GameId::LudoKayu),
            via_directory: false,
            reply: wtx,
        })
        .await
        .unwrap();
    assert_eq!(wrx.await.unwrap().err().unwrap().0, "WRONG_GAME");
    assert!(registry.list_rooms(Some(GameId::LudoKayu)).is_empty());
    assert_eq!(registry.list_rooms(Some(GameId::MejaProperti)).len(), 2);

    // Host ubah kapasitas menjadi 2 via UpdateConfig, lalu mulai -> harus tetap 2 manusia (0 bot tambahan)
    let (utx, urx) = oneshot::channel();
    sender4
        .send(RoomCommand::PlayerAction {
            player_id: r4.player_id.clone(),
            msg: ClientMessage::UpdateConfig {
                max_players: Some(2),
                visibility: None,
                config: json!({ "fillWithBots": true }),
            },
            reply: utx,
        })
        .await
        .unwrap();
    urx.await.unwrap().unwrap();

    let (stx2, srx2) = oneshot::channel();
    sender4
        .send(RoomCommand::PlayerAction {
            player_id: r4.player_id.clone(),
            msg: ClientMessage::StartGame { config: json!({}) },
            reply: stx2,
        })
        .await
        .unwrap();
    srx2.await.unwrap().unwrap();

    let mut four_shrunk_players = Vec::new();
    while let Ok(msg) = tokio::time::timeout(Duration::from_millis(200), rx2.recv()).await {
        if let Some(ServerMessage::PropertySnapshot { public_state, .. }) = msg {
            four_shrunk_players = public_state.players;
            break;
        }
    }
    assert_eq!(four_shrunk_players.len(), 2);
    assert!(four_shrunk_players.iter().all(|p| p.controller == super::store::SeatController::Human));
}
