use super::adapter::PropertyRoomEngine;
use super::bot::{BotLevel, BotMemory, BotSettings, choose, jail_card_value};
use super::bot::{reserve, trade_value};
use super::deals::{TradeSide, TradeTerms};
use super::dto::{PrivateTradeDto, PublicDecisionDto};
use super::dto::{build_private_dto, build_public_dto};
use super::store::{InMemoryPropertyStore, PropertyStore, SeatController};
use super::*;
use crate::games::RoomPlayerMeta;
use serde_json::json;
use std::collections::BTreeMap;
use std::sync::Arc;

fn room(count: usize, seed: u64, level: BotLevel) -> PropertyRoomEngine {
    let mut e = PropertyRoomEngine::new(count, &json!({"botDifficulty":level})).unwrap();
    let players = (0..count)
        .map(|s| RoomPlayerMeta {
            id: format!("bot{s}"),
            name: format!("Bot {s}"),
            is_bot: true,
            connected: true,
            ready: true,
            surrendered: false,
        })
        .collect::<Vec<_>>();
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_be_bytes());
    e.start_match_with_tokens(&players, &BTreeMap::new(), bytes, 1000)
        .unwrap();
    e
}

#[test]
fn t72_jail_cards_use_context_and_diminishing_values() {
    assert_eq!(jail_card_value(1, false, 1), 20);
    assert_eq!(jail_card_value(2, false, 1), 30);
    assert_eq!(jail_card_value(1, true, 1), 35);
    assert_eq!(jail_card_value(2, true, 10), 67);
    assert_eq!(jail_card_value(0, true, 10), 0);
}

#[test]
fn bot_waits_then_commits_through_room_engine() {
    let mut e = room(3, 17, BotLevel::Medium);
    let due = e.next_bot_due_at().unwrap();
    assert!((1500..=3000).contains(&due));
    assert!(e.on_timer_at(due - 1).unwrap().is_none());
    assert!(e.on_timer_at(due).unwrap().is_some());
    assert_eq!(e.domain.as_ref().unwrap().revision, 1);
}

#[test]
fn fill_with_bots_and_recovery_keep_levels_and_scheduler_state() {
    let store = Arc::new(InMemoryPropertyStore::new());
    let mut e = PropertyRoomEngine::new_with_store(
        4,
        &json!({"fillWithBots":true,"botDifficulty":"Hard"}),
        "FILL01".into(),
        store.clone(),
    )
    .unwrap();
    let players = vec![RoomPlayerMeta {
        id: "host".into(),
        name: "Host".into(),
        is_bot: false,
        connected: true,
        ready: true,
        surrendered: false,
    }];
    e.start_match_with_tokens(&players, &BTreeMap::new(), [42; 32], 1000)
        .unwrap();
    assert_eq!(e.runtime.as_ref().unwrap().seats.len(), 4);
    assert_eq!(
        e.runtime
            .as_ref()
            .unwrap()
            .seats
            .iter()
            .filter(|s| s.is_bot_seat)
            .count(),
        3
    );
    let recovered = PropertyRoomEngine::recover_from_store(store, e.match_id()).unwrap();
    assert_eq!(
        recovered.runtime.as_ref().unwrap().bot_level,
        BotLevel::Hard
    );
    assert_eq!(recovered.next_bot_due_at(), e.next_bot_due_at());
}

#[test]
fn bot_views_do_not_depend_on_future_rng() {
    let a = room(3, 7, BotLevel::Hard);
    let b = room(3, 8, BotLevel::Hard);
    let d = a.domain.as_ref().unwrap();
    let rt = a.runtime.as_ref().unwrap();
    let public = build_public_dto(d, rt, 1000);
    let private = build_private_dto(d, rt, &rt.seats[d.turn.active].player_id).unwrap();
    let mut altered = public.clone();
    altered.seed_commitment = b.domain.as_ref().unwrap().rng_commitment_hex().unwrap();
    let settings = BotSettings::default();
    let memory = BotMemory::default();
    let x = choose(&public, &private, BotLevel::Hard, &settings, &memory).unwrap();
    let y = choose(&altered, &private, BotLevel::Hard, &settings, &memory).unwrap();
    assert_eq!(
        serde_json::to_value(x.action).unwrap(),
        serde_json::to_value(y.action).unwrap()
    );
}

#[test]
fn levels_reserve_cash_and_hard_accounts_for_public_rent_risk() {
    let e = room(2, 4, BotLevel::Easy);
    let d = e.domain.as_ref().unwrap();
    let rt = e.runtime.as_ref().unwrap();
    let mut p = build_public_dto(d, rt, 1000);
    let s = d.turn.active;
    let private = build_private_dto(d, rt, &rt.seats[s].player_id).unwrap();
    let settings = BotSettings::default();
    assert_eq!(reserve(&p, s, BotLevel::Easy, &settings), 100);
    assert_eq!(reserve(&p, s, BotLevel::Medium, &settings), 200);
    p.titles[39].owner_seat = Some(1 - s);
    p.titles[39].level = 5;
    p.players[s].position = 32;
    assert!(reserve(&p, s, BotLevel::Hard, &settings) > 200);
    p.players[s].cash = BOARD[1].price + 150;
    p.decision = Some(PublicDecisionDto::BuyDecision {
        seat: s,
        tile_id: 1,
        deadline_at: 5000,
    });
    let easy = choose(
        &p,
        &private,
        BotLevel::Easy,
        &settings,
        &BotMemory::default(),
    )
    .unwrap();
    let medium = choose(
        &p,
        &private,
        BotLevel::Medium,
        &settings,
        &BotMemory::default(),
    )
    .unwrap();
    assert!(matches!(easy.action, Action::Buy));
    assert!(matches!(medium.action, Action::Decline));
}

#[test]
fn t72_trade_jail_card_margins_reserves_and_mortgage_fees() {
    let e = room(2, 5, BotLevel::Medium);
    let d = e.domain.as_ref().unwrap();
    let rt = e.runtime.as_ref().unwrap();
    let mut p = build_public_dto(d, rt, 1000);
    let seat = 0;
    let mut private = build_private_dto(d, rt, &rt.seats[seat].player_id).unwrap();
    private.legal_actions = vec!["ACCEPT_TRADE".into(), "REJECT_TRADE".into()];
    private.pending_trade = Some(PrivateTradeDto {
        proposal_id: 1,
        root_id: 1,
        parent_id: Some(0),
        from_seat: 1,
        to_seat: 0,
        is_rescue: false,
        terms: TradeTerms {
            offer: TradeSide {
                cards: vec!["K08".into()],
                ..TradeSide::default()
            },
            request: TradeSide {
                cash: 10,
                ..TradeSide::default()
            },
        },
        deadline_at: 5000,
    });
    let settings = BotSettings::default();
    assert_eq!(
        trade_value(&p, &private, BotLevel::Medium),
        Some((10, 1490))
    );
    assert!(matches!(
        choose(
            &p,
            &private,
            BotLevel::Medium,
            &settings,
            &BotMemory::default()
        )
        .unwrap()
        .action,
        Action::Accept
    ));
    assert!(matches!(
        choose(
            &p,
            &private,
            BotLevel::Hard,
            &settings,
            &BotMemory::default()
        )
        .unwrap()
        .action,
        Action::Reject
    ));
    p.players[seat].cash = 205;
    assert!(matches!(
        choose(
            &p,
            &private,
            BotLevel::Medium,
            &settings,
            &BotMemory::default()
        )
        .unwrap()
        .action,
        Action::Reject
    ));
    p.players[seat].cash = 1500;
    p.players[seat].jailed = true;
    p.round = 10;
    assert_eq!(trade_value(&p, &private, BotLevel::Hard).unwrap().0, 35);
    // Public ownership and the recipient's mortgage choice are included in net value.
    p.titles[1].owner_seat = Some(1);
    p.titles[1].mortgaged = true;
    let terms = &mut private.pending_trade.as_mut().unwrap().terms;
    terms.offer.titles = vec![1];
    terms.offer.mortgages.insert(1, MortgageChoice::Keep);
    assert_eq!(trade_value(&p, &private, BotLevel::Easy).unwrap().0, 62); // 45 card + 30 title - 10 cash - 3 fee
}

#[test]
fn t72_redeemed_trade_title_is_valued_as_unmortgaged_after_paying_fees() {
    let e = room(2, 5, BotLevel::Easy);
    let d = e.domain.as_ref().unwrap();
    let rt = e.runtime.as_ref().unwrap();
    let mut p = build_public_dto(d, rt, 1000);
    p.titles[1].owner_seat = Some(1);
    p.titles[1].mortgaged = true;
    let mut private = build_private_dto(d, rt, &rt.seats[0].player_id).unwrap();
    private.legal_actions = vec!["ACCEPT_TRADE".into(), "REJECT_TRADE".into()];
    private.pending_trade = Some(PrivateTradeDto {
        proposal_id: 1,
        root_id: 1,
        parent_id: None,
        from_seat: 1,
        to_seat: 0,
        is_rescue: false,
        terms: TradeTerms {
            offer: TradeSide {
                titles: vec![1],
                mortgages: [(1, MortgageChoice::Redeem)].into_iter().collect(),
                ..TradeSide::default()
            },
            request: TradeSide::default(),
        },
        deadline_at: 5000,
    });
    assert_eq!(trade_value(&p, &private, BotLevel::Easy), Some((27, 1467)));
    assert!(matches!(
        choose(
            &p,
            &private,
            BotLevel::Easy,
            &BotSettings::default(),
            &BotMemory::default()
        )
        .unwrap()
        .action,
        Action::Accept
    ));
}

#[test]
fn rejected_bot_configuration_is_atomic() {
    use crate::games::GameEngine;
    let mut e = PropertyRoomEngine::new(2, &json!({"botDifficulty":"Medium"})).unwrap();
    let before = e.summary_extra();
    assert!(
        e.update_config(
            &json!({"botDifficulty":"Hard","botSettings":{"hardReserve":-1}}),
            2
        )
        .is_err()
    );
    assert_eq!(e.summary_extra(), before);
}

#[test]
fn bot_commit_failure_and_reclaim_cannot_publish_or_run_old_epoch() {
    let store = Arc::new(InMemoryPropertyStore::new());
    let mut e =
        PropertyRoomEngine::new_with_store(2, &json!({}), "BOT001".into(), store.clone()).unwrap();
    let base = room(2, 2, BotLevel::Medium);
    let players = base
        .runtime
        .unwrap()
        .seats
        .into_iter()
        .map(|s| RoomPlayerMeta {
            id: s.player_id,
            name: s.display_name,
            is_bot: true,
            connected: true,
            ready: true,
            surrendered: false,
        })
        .collect::<Vec<_>>();
    e.start_match_with_tokens(&players, &BTreeMap::new(), [2; 32], 1000)
        .unwrap();
    let before = serde_json::to_value(e.domain.as_ref().unwrap()).unwrap();
    let due = e.next_bot_due_at().unwrap();
    store.inject_next_commit_failure();
    assert_eq!(e.on_timer_at(due).err().unwrap().0, "STORE_COMMIT_FAILED");
    assert_eq!(
        before,
        serde_json::to_value(e.domain.as_ref().unwrap()).unwrap()
    );
    assert!(e.on_timer_at(due).unwrap().is_some());
    let recovered = PropertyRoomEngine::recover_from_store(store.clone(), e.match_id()).unwrap();
    assert_eq!(
        serde_json::to_value(&recovered.runtime.as_ref().unwrap().bot_memories).unwrap(),
        serde_json::to_value(&e.runtime.as_ref().unwrap().bot_memories).unwrap()
    );
    assert!(!recovered.runtime.as_ref().unwrap().bot_memories.is_empty());
    let seat = e.domain.as_ref().unwrap().turn.active;
    let epoch = e.runtime.as_ref().unwrap().seats[seat].controller_epoch;
    e.runtime.as_mut().unwrap().seats[seat].is_bot_seat = false;
    let pid = e.runtime.as_ref().unwrap().seats[seat].player_id.clone();
    let before_reclaim = e.domain.as_ref().unwrap().revision;
    e.on_human_reclaim_at(&pid, due).unwrap();
    assert_eq!(
        e.runtime.as_ref().unwrap().seats[seat].controller,
        SeatController::Human
    );
    assert!(
        e.domain.as_ref().unwrap().revision > before_reclaim,
        "handover needs a distinct durable revision"
    );
    assert!(
        store
            .load_events_since(e.match_id(), before_reclaim)
            .unwrap()
            .iter()
            .any(|ev| ev.event_type == "HUMAN_RECLAIM")
    );
    assert_eq!(
        e.submit_bot_action_for_epoch_at(seat, epoch, "late", Action::Roll, due)
            .err()
            .unwrap()
            .0,
        "STALE_EPOCH"
    );
}

#[test]
fn t43_bot_vs_bot_1000_seeds() {
    let count = std::env::var("PROPERTY_SEEDS")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(1000u64);
    let mut finished = 0;
    let mut steps = 0;
    for seed in 0..count {
        if seed % 100 == 0 {
            eprintln!("T43 progress {seed}/{count}");
        }
        let level = [BotLevel::Easy, BotLevel::Medium, BotLevel::Hard][seed as usize % 3];
        let mut e = room(2 + (seed as usize % 5), seed, level);
        let mut turn = e.domain.as_ref().unwrap().turn.turn_id;
        let mut stalled = 0;
        for _ in 0..500 {
            let d = e.domain.as_ref().unwrap();
            if d.result.is_some() {
                finished += 1;
                break;
            }
            assert_ne!(d.turn.phase, turn::TurnPhase::Frozen, "seed {seed}");
            let due = e.next_bot_due_at().unwrap_or(d.deadline).min(d.deadline);
            let revision = d.revision;
            let outcome = e
                .on_timer_at(due)
                .unwrap_or_else(|err| panic!("seed {seed} revision {revision}: {err:?}"));
            assert!(outcome.is_some(), "seed {seed}: no progress at {due}");
            let d = e.domain.as_ref().unwrap();
            d.estate.validate().unwrap();
            d.turn.validate().unwrap();
            assert!(d.revision > revision, "seed {seed}: revision stalled");
            if d.turn.turn_id == turn {
                stalled += 1;
            } else {
                turn = d.turn.turn_id;
                stalled = 0;
            }
            assert!(stalled < 150, "seed {seed}: turn deadlock");
            steps += 1;
        }
    }
    eprintln!(
        "T43: seeds={count} transitions={steps} finished={finished}; horizon=500 transitions/seed"
    );
}

#[tokio::test]
async fn actor_timer_publishes_bot_actions_with_fill_bots() {
    use super::guard::PropertyActionWire;
    use crate::config::AppConfig;
    use crate::protocol::{ClientMessage, GameId, ServerMessage, Visibility};
    use crate::room::{
        actor::{RoomCommand, spawn_room_actor},
        registry::RoomRegistry,
    };
    use tokio::sync::{mpsc, oneshot};
    let mut cfg = AppConfig::from_env();
    cfg.database_url = None;
    cfg.enable_meja_properti = true;
    cfg.property_allow_memory_store = true;
    let registry = Arc::new(RoomRegistry::new(cfg));
    let (tx, mut rx) = mpsc::channel(64);
    let launch = spawn_room_actor(
        registry.clone(),
        GameId::MejaProperti,
        Some("Host"),
        Visibility::Public,
        4,
        json!({"fillWithBots":true}),
        100,
        tx,
        "127.0.0.1",
    )
    .unwrap();
    let sender = registry.get_sender(&launch.code).unwrap();
    let (tx, reply) = oneshot::channel();
    sender
        .send(RoomCommand::PlayerAction {
            player_id: launch.player_id.clone(),
            msg: ClientMessage::StartGame { config: json!({}) },
            reply: tx,
        })
        .await
        .unwrap();
    reply.await.unwrap().unwrap();
    let snapshot = loop {
        if let Some(ServerMessage::PropertySnapshot { public_state, .. }) = rx.recv().await {
            break public_state;
        }
    };
    assert_eq!(snapshot.players.len(), 4);
    if snapshot.active_seat == 0 {
        let (tx, reply) = oneshot::channel();
        sender
            .send(RoomCommand::PropertyAction {
                player_id: launch.player_id.clone(),
                wire: PropertyActionWire {
                    room_id: launch.code.clone(),
                    match_id: snapshot.match_id.clone(),
                    action_id: "host-surrender".into(),
                    expected_revision: snapshot.revision,
                    turn_id: snapshot.turn_id,
                    decision_id: None,
                    action_type: "SURRENDER".into(),
                    payload: json!({}),
                },
                reply: tx,
            })
            .await
            .unwrap();
        reply.await.unwrap().unwrap();
    }
    let observed = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while let Some(message) = rx.recv().await {
            if let ServerMessage::PropertyEvent {
                event_type,
                revision,
                ..
            } = message
            {
                if event_type == "BOT_TAKEOVER_ACTION" {
                    return revision;
                }
            }
        }
        panic!("actor closed before bot action");
    })
    .await
    .expect("bot timer did not publish");
    assert!(observed > 0);
    sender.send(RoomCommand::Shutdown).await.unwrap();
}

#[tokio::test]
#[ignore = "Measured by scripts/property-load.ps1 in a separate process"]
async fn t76_property_room_load_and_eviction() {
    use crate::config::AppConfig;
    use crate::protocol::{GameId, Visibility};
    use crate::room::{
        actor::{RoomCommand, spawn_room_actor},
        registry::RoomRegistry,
    };
    use std::time::Duration;
    use tokio::sync::{mpsc, oneshot};
    let count = std::env::var("PROPERTY_LOAD_ROOMS")
        .unwrap_or("20".into())
        .parse::<usize>()
        .unwrap();
    assert!([1, 5, 10, 20].contains(&count));
    let mut cfg = AppConfig::from_env();
    cfg.database_url = None;
    cfg.max_rooms_per_ip = 50;
    let registry = Arc::new(RoomRegistry::new(cfg));
    let games = [
        GameId::MejaMemori,
        GameId::UnoKlasik,
        GameId::UrutKilat,
        GameId::Catur,
        GameId::LudoKayu,
        GameId::UlarTangga,
        GameId::SambungKata,
    ];
    let mut legacy = Vec::new();
    let mut drains = Vec::new();
    for (i, game) in games.into_iter().enumerate() {
        let (tx, mut rx) = mpsc::channel(32);
        drains.push(tokio::spawn(
            async move { while rx.recv().await.is_some() {} },
        ));
        let launch = spawn_room_actor(
            registry.clone(),
            game,
            Some("Load"),
            Visibility::Public,
            2,
            json!({}),
            i as u64,
            tx,
            "127.0.0.1",
        )
        .unwrap();
        legacy.push(launch.code);
    }
    let mut rooms = Vec::new();
    let mut stores = Vec::new();
    for i in 0..count {
        let source = room(
            6,
            i as u64,
            [BotLevel::Easy, BotLevel::Medium, BotLevel::Hard][i % 3],
        );
        let players = source
            .runtime
            .as_ref()
            .unwrap()
            .seats
            .iter()
            .map(|s| RoomPlayerMeta {
                id: s.player_id.clone(),
                name: s.display_name.clone(),
                is_bot: true,
                connected: true,
                ready: true,
                surrendered: false,
            })
            .collect::<Vec<_>>();
        let store = Arc::new(InMemoryPropertyStore::new());
        stores.push(Arc::downgrade(&store));
        let mut engine = PropertyRoomEngine::new_with_store(
            6,
            &json!({"botDifficulty":(["EASY","MEDIUM","HARD"][i%3])}),
            format!("LOAD{i:02}"),
            store,
        )
        .unwrap();
        engine
            .start_match_with_tokens(&players, &BTreeMap::new(), [i as u8; 32], 1000)
            .unwrap();
        rooms.push(engine);
    }
    let started = std::time::Instant::now();
    let mut transitions = 0;
    for tick in 0..500 {
        for engine in &mut rooms {
            let d = engine.domain.as_ref().unwrap();
            if d.result.is_some() {
                continue;
            }
            let due = engine
                .next_bot_due_at()
                .unwrap_or(d.deadline)
                .min(d.deadline);
            assert!(engine.on_timer_at(due).unwrap().is_some());
            transitions += 1;
            engine.domain.as_ref().unwrap().estate.validate().unwrap();
            assert!(
                serde_json::to_vec(&build_public_dto(
                    engine.domain.as_ref().unwrap(),
                    engine.runtime.as_ref().unwrap(),
                    due
                ))
                .unwrap()
                .len()
                    < 100 * 1024
            );
        }
        if tick % 50 == 0 {
            for code in &legacy {
                let sender = registry.get_sender(code).unwrap();
                let (tx, rx) = oneshot::channel();
                sender
                    .send(RoomCommand::GetPublicInfo { reply: tx })
                    .await
                    .unwrap();
                tokio::time::timeout(Duration::from_secs(2), rx)
                    .await
                    .expect("existing room starved")
                    .unwrap();
            }
            eprintln!(
                "T76 rooms={count} tick={tick} existingRooms={}",
                registry.room_count()
            );
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    for code in legacy {
        registry
            .get_sender(&code)
            .unwrap()
            .send(RoomCommand::Shutdown)
            .await
            .unwrap();
    }
    for _ in 0..100 {
        if registry.room_count() == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(registry.room_count(), 0, "registry eviction failed");
    drop(rooms);
    assert!(
        stores.iter().all(|w| w.upgrade().is_none()),
        "room store retained after eviction"
    );
    for drain in drains {
        drain.await.unwrap();
    }
    eprintln!(
        "T76 rooms={count} transitions={transitions} elapsedMs={} eviction=OK",
        started.elapsed().as_millis()
    );
    // Leave a sampling interval after teardown so the external RSS collector observes it.
    tokio::time::sleep(Duration::from_millis(300)).await;
}
