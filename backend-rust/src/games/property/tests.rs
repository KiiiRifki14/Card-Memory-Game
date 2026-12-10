use super::*;
use super::deals::TradeSide;
use super::estate::{Account, BOARD, BuildKind, MortgageChoice};
use super::turn::TurnPhase;

fn seed_with(tag: u8) -> [u8; 32] {
    [tag; 32]
}

fn find_non_seat_turn_order_seed(seats: usize) -> [u8; 32] {
    let natural: Vec<usize> = (0..seats).collect();
    for tag in 0u8..=255 {
        let s = seed_with(tag);
        let m = Match::new(seats, s, false, false, 1_000).expect("valid match");
        if m.turn.turn_order != natural {
            return s;
        }
    }
    panic!("failed to find seed with turn_order != natural seat order");
}

fn cmd(m: &Match, action_id: &str, action: Action) -> Command {
    Command {
        action_id: action_id.to_string(),
        revision: m.revision,
        turn_id: m.turn.turn_id,
        decision_id: m.pending_id(),
        action,
    }
}

fn advance_until_buy_decision(m: &mut Match, now: &mut u64) -> (Seat, TileId) {
    for step in 0..40 {
        if let Some(Decision::Buy(seat, tile)) = m.decision {
            return (seat, tile);
        }
        *now += 100;
        if *now >= m.deadline {
            let _ = m.timeout(*now);
            continue;
        }
        if m.decision.is_some() || m.trades.active.is_some() {
            *now = m.deadline;
            let _ = m.timeout(*now);
            continue;
        }
        let actor = m.turn.active;
        let action = match m.turn.phase {
            TurnPhase::PreRoll => Action::Roll,
            TurnPhase::PostResolve if m.turn.extra_roll => Action::Roll,
            TurnPhase::PostResolve => Action::EndTurn,
            TurnPhase::JailDecision => Action::JailRoll,
            _ => {
                *now = m.deadline;
                let _ = m.timeout(*now);
                continue;
            }
        };
        let aid = format!("adv-{step}");
        let c = cmd(m, &aid, action);
        let _ = m.submit(actor, c, *now);
    }
    panic!("did not reach Decision::Buy within 40 steps");
}

#[test]
fn deterministic_seed_commitment_and_checkpoint_roundtrip() {
    let seed = find_non_seat_turn_order_seed(4);
    let mut m1 = Match::new(4, seed, true, true, 10_000).unwrap();
    let mut m2 = Match::new(4, seed, true, true, 10_000).unwrap();

    assert_eq!(m1.rng.commitment(), m2.rng.commitment());
    assert_eq!(m1.turn.turn_order, m2.turn.turn_order);

    let mut t = 10_000u64;
    for i in 0..12u64 {
        t = m1.deadline.max(t + 1);
        let b1 = m1.timeout(t).unwrap();
        let b2 = m2.timeout(t).unwrap();
        assert_eq!(b1, b2);
        if i == 5 {
            let saved = serde_json::to_string(&m1).unwrap();
            let restored: Match = serde_json::from_str(&saved).unwrap();
            assert_eq!(serde_json::to_vec(&m1).unwrap(), serde_json::to_vec(&restored).unwrap());
            m1 = restored;
        }
    }

    assert_eq!(serde_json::to_vec(&m1).unwrap(), serde_json::to_vec(&m2).unwrap());
    assert!(m1.estate.validate().is_ok());
    assert!(m1.turn.validate().is_ok());
}

#[test]
fn turn_order_differs_from_seat_across_turns_auctions_and_scarce_builds() {
    let seed = find_non_seat_turn_order_seed(4);
    let mut m = Match::new(4, seed, false, false, 1_000).unwrap();
    let order = m.turn.turn_order.clone();
    assert_ne!(order, vec![0, 1, 2, 3], "fixture wajib punya turnOrder != seat 0..3");
    assert_eq!(m.turn.active, order[0]);

    // Kursi di luar turn_order[0] wajib ditolak sebagai NOT_YOUR_TURN
    let wrong_seat = order[1];
    let err = m.submit(wrong_seat, cmd(&m, "wrong-seat", Action::Roll), 1_100).err().unwrap();
    assert_eq!(err, "NOT_YOUR_TURN");

    // Uji lelang properti mengikuti urutan turn_order setelah penolak (bukan urutan seat)
    let mut now = 1_200;
    let (decliner, tile) = advance_until_buy_decision(&mut m, &mut now);
    now += 50;
    m.submit(decliner, cmd(&m, "decline-for-auction", Action::Decline), now).unwrap();

    let decl_pos = order.iter().position(|&s| s == decliner).unwrap();
    let expected_first_bidder = order[(decl_pos + 1) % order.len()];
    let expected_second_bidder = order[(decl_pos + 2) % order.len()];

    match &m.decision {
        Some(Decision::Auction(a)) => {
            assert_eq!(a.current(), Some(expected_first_bidder), "lelang harus mulai dari pemain berikutnya di turnOrder");
        }
        _ => panic!("expected Decision::Auction after Decline"),
    }

    // Jika seat berikutnya secara numerik != expected_first_bidder, pastikan seat itu ditolak
    let alt_seat = (expected_first_bidder + 1) % 4;
    if alt_seat != expected_first_bidder {
        let out_of_order = m.submit(alt_seat, cmd(&m, "bid-ooo", Action::Bid(20)), now + 10);
        assert_eq!(out_of_order.err(), Some("NOT_YOUR_TURN"));
    }

    m.submit(expected_first_bidder, cmd(&m, "bid-1", Action::Bid(20)), now + 20).unwrap();
    match &m.decision {
        Some(Decision::Auction(a)) => {
            assert_eq!(a.current(), Some(expected_second_bidder), "rotasi bid harus mengikuti turnOrder");
        }
        _ => panic!("expected Decision::Auction to continue"),
    }

    // Uji BuildWindow stok rumah langka memproses prioritas sesuai turnOrder
    let mut build_m = Match::new(4, seed, false, false, 50_000).unwrap();
    let s0 = build_m.turn.turn_order[0];
    let s1 = build_m.turn.turn_order[1];
    let s2 = build_m.turn.turn_order[2];
    let opener = build_m.turn.turn_order[3];
    for &t_id in &[1usize, 3usize] {
        build_m.estate.titles[t_id].owner = Some(opener);
    }
    for &t_id in &[6usize, 8usize, 9usize] {
        build_m.estate.titles[t_id].owner = Some(s0);
    }
    for &t_id in &[11usize, 13usize, 14usize] {
        build_m.estate.titles[t_id].owner = Some(s2);
    }
    // Distribusikan 30 rumah di papan milik s1 agar total rumah fisik tetap tepat 32 dan tersisa 2 di bank
    for &t_id in &[16usize, 18usize, 19usize, 21usize, 23usize, 24usize] {
        build_m.estate.titles[t_id].owner = Some(s1);
        build_m.estate.titles[t_id].level = 4; // 6 * 4 = 24
    }
    for &t_id in &[26usize, 27usize, 29usize] {
        build_m.estate.titles[t_id].owner = Some(s1);
        build_m.estate.titles[t_id].level = 2; // 3 * 2 = 6 (total = 30)
    }
    build_m.estate.houses = 2; // <= 2 memicu BuildWindow stok langka
    build_m.turn.active = opener;
    build_m.turn.phase = TurnPhase::PreRoll;

    build_m.submit(opener, cmd(&build_m, "open-scarce-build", Action::Build(1, BuildKind::House)), 50_100).unwrap();
    assert!(matches!(build_m.decision, Some(Decision::Build(_))));

    // s2 & s0 merespons; s1 merespons None (Pass) untuk menutup jendela
    build_m.submit(s2, cmd(&build_m, "req-s2", Action::BuildResponse(Some(11))), 50_200).unwrap();
    build_m.submit(s0, cmd(&build_m, "req-s0", Action::BuildResponse(Some(6))), 50_250).unwrap();
    let wrong_pass = build_m.submit(s2, cmd(&build_m, "pass-other", Action::BuildResponse(None)), 50_260);
    assert!(wrong_pass.is_err());

    // s1 pass -> semua 4 peserta telah merespons -> BuildingSale terbuka
    build_m.submit(s1, cmd(&build_m, "req-s1-pass", Action::BuildResponse(None)), 50_300).unwrap();

    match &build_m.decision {
        Some(Decision::BuildingSale(sale)) => {
            // Opener berada di posisi terakhir turn_order (index 3), maka penawar pertama setelah opener di turn_order adalah turn_order[0] = s0
            assert_eq!(sale.auction.current(), Some(s0), "lelang bangunan langka wajib berputar sesuai turnOrder");
        }
        _ => panic!("expected Decision::BuildingSale after scarce BuildWindow closes"),
    }
    assert!(tile < BOARD.len());
}

#[test]
fn submit_idempotency_conflict_and_stale_guards() {
    let mut m = Match::new(3, seed_with(7), false, false, 5_000).unwrap();
    let actor = m.turn.active;
    let first_cmd = cmd(&m, "roll-1", Action::Roll);
    let r1 = m.submit(actor, first_cmd.clone(), 5_100).unwrap();
    assert_eq!(r1.revision, 1);

    // Replay command persis sama mengembalikan receipt sama tanpa naikkan revision
    let r_dup = m.submit(actor, first_cmd, 5_200).unwrap();
    assert_eq!(r_dup.revision, r1.revision);
    assert_eq!(r_dup.decision_id, r1.decision_id);
    assert_eq!(m.revision, 1);

    // ActionId sama dengan payload berbeda ditolak sebagai ACTION_ID_CONFLICT
    let conflict = m.submit(actor, cmd(&m, "roll-1", Action::EndTurn), 5_250);
    assert_eq!(conflict.err(), Some("ACTION_ID_CONFLICT"));

    // STALE_TURN
    let mut bad_turn = cmd(&m, "bad-turn", Action::EndTurn);
    bad_turn.turn_id += 99;
    assert_eq!(m.submit(actor, bad_turn, 5_300).err(), Some("STALE_TURN"));

    // STALE_STATE
    let mut bad_rev = cmd(&m, "bad-rev", Action::EndTurn);
    bad_rev.revision += 5;
    assert_eq!(m.submit(actor, bad_rev, 5_300).err(), Some("STALE_STATE"));

    // STALE_DECISION untuk action response tanpa decision_id valid
    let stale_dec = Command {
        action_id: "stale-dec".into(),
        revision: m.revision,
        turn_id: m.turn.turn_id,
        decision_id: Some(999_999),
        action: Action::Pass,
    };
    assert_eq!(m.submit(actor, stale_dec, 5_300).err(), Some("STALE_DECISION"));

    // INVALID_TIME (mundur sebelum last_time)
    assert_eq!(m.submit(actor, cmd(&m, "back-time", Action::EndTurn), 4_000).err(), Some("INVALID_TIME"));

    // DEADLINE_EXPIRED
    let dl = m.deadline;
    assert_eq!(m.submit(actor, cmd(&m, "late", Action::EndTurn), dl).err(), Some("DEADLINE_EXPIRED"));
}

#[test]
fn buy_decline_auction_and_ledger_balance() {
    let mut m = Match::new(3, seed_with(11), false, false, 1_000).unwrap();
    let mut now = 1_100;
    let (buyer, tile) = advance_until_buy_decision(&mut m, &mut now);

    // Uji cabang Buy pada clone
    let mut buy_branch = m.clone();
    let cash_before = buy_branch.estate.cash[buyer];
    buy_branch.submit(buyer, cmd(&buy_branch, "buy-it", Action::Buy), now + 10).unwrap();
    assert_eq!(buy_branch.estate.titles[tile].owner, Some(buyer));
    assert_eq!(buy_branch.estate.cash[buyer], cash_before - BOARD[tile].price);
    assert!(buy_branch.estate.validate().is_ok());

    // Uji cabang Decline -> Lelang -> Menang lelang -> Ledger seimbang
    m.submit(buyer, cmd(&m, "decline-it", Action::Decline), now + 10).unwrap();
    let order = m.turn.turn_order.clone();
    let pos = order.iter().position(|&s| s == buyer).unwrap();
    let bidder_a = order[(pos + 1) % order.len()];
    let bidder_b = order[(pos + 2) % order.len()];

    let bid_cash_before = m.estate.cash[bidder_a];
    m.submit(bidder_a, cmd(&m, "bid-a", Action::Bid(75)), now + 20).unwrap();
    m.submit(bidder_b, cmd(&m, "pass-b", Action::Pass), now + 30).unwrap();
    m.submit(buyer, cmd(&m, "pass-orig", Action::Pass), now + 40).unwrap();

    assert_eq!(m.estate.titles[tile].owner, Some(bidder_a));
    assert_eq!(m.estate.cash[bidder_a], bid_cash_before - 75);
    assert!(m.decision.is_none());
    assert!(m.estate.validate().is_ok());
}

#[test]
fn debt_rescue_trade_and_timeout_bankruptcy_inheritance() {
    // Bagian 1: Rescue Trade melunasi hutang Decision::Debt
    let mut m = Match::new(3, seed_with(21), false, false, 10_000).unwrap();
    let debtor = m.turn.turn_order[0];
    let creditor = m.turn.turn_order[1];
    m.estate.titles[1].owner = Some(debtor);
    let excess = m.estate.cash[debtor] - 100;
    m.estate.transfer(Account::Player(debtor), Account::Bank, excess, "TEST_DRAIN").unwrap();
    let debt = Obligation {
        debtor,
        creditor: Account::Player(creditor),
        amount: 250,
        reason: "TEST_RENT".into(),
    };
    let dec_id = m.id();
    m.open(Decision::Debt(debt), dec_id, 70_000);

    let mut rescue = m.clone();
    let offer_terms = TradeTerms {
        offer: TradeSide { cash: 0, titles: vec![1], ..Default::default() },
        request: TradeSide { cash: 200, ..Default::default() },
    };
    rescue.submit(debtor, cmd(&rescue, "rescue-offer", Action::Offer(creditor, offer_terms)), 10_100).unwrap();
    rescue.submit(creditor, cmd(&rescue, "rescue-accept", Action::Accept), 10_200).unwrap();

    // Setelah trade (+200 kas = 300), hutang 250 otomatis dibayar -> kas tersisa 50
    assert_eq!(rescue.estate.titles[1].owner, Some(creditor));
    assert_eq!(rescue.estate.cash[debtor], 50);
    assert!(rescue.decision.is_none());
    assert!(rescue.estate.validate().is_ok());

    // Bagian 2: Debitur tidak mampu bayar saat deadline -> pailit & ahli waris memilih Keep/Redeem properti berhipotek
    m.estate.titles[1].mortgaged = true;
    m.estate.transfer(Account::Player(debtor), Account::Bank, 90, "TEST_DRAIN_2").unwrap(); // sisa kas 10; aset hipotek tak bisa mencukupi 250
    assert!(m.timeout(70_000).unwrap());
    assert!(!m.solvent[debtor]);
    assert_eq!(m.estate.titles[1].owner, Some(creditor));
    assert!(matches!(m.decision, Some(Decision::Inherit { seat, tile: 1, .. }) if seat == creditor));

    m.submit(creditor, cmd(&m, "inherit-keep", Action::Inherit(MortgageChoice::Keep)), 70_100).unwrap();
    assert!(m.estate.titles[1].mortgaged);
    assert!(m.estate.validate().is_ok());
}

#[test]
fn surrender_bank_auction_and_match_completion() {
    let mut m = Match::new(2, seed_with(31), false, false, 2_000).unwrap();
    let leaver = m.turn.active;
    let survivor = m.turn.turn_order.iter().copied().find(|&s| s != leaver).unwrap();

    // Beri 1 properti ke leaver agar Forfeit memicu lelang bank / penyelesaian bersih
    m.estate.titles[3].owner = Some(leaver);
    m.submit(leaver, cmd(&m, "surrender", Action::Surrender), 2_100).unwrap();

    assert!(!m.solvent[leaver]);
    // Jika masih ada keputusan lelang bank, survivor dapat Pass lalu match langsung selesai
    if matches!(m.decision, Some(Decision::Auction(_))) {
        m.submit(survivor, cmd(&m, "pass-bank-lot", Action::Pass), 2_200).unwrap();
    }

    assert_eq!(m.result, Some(vec![survivor, leaver]));
    let after_end = m.submit(survivor, cmd(&m, "after-end", Action::Roll), 2_300);
    assert_eq!(after_end.err(), Some("MATCH_CLOSED"));
    assert!(m.estate.validate().is_ok());
}

#[test]
fn timeout_is_idempotent_and_multi_turn_simulation_preserves_invariants() {
    let mut m = Match::new(4, seed_with(42), true, true, 1_000).unwrap();
    let first_dl = m.deadline;
    assert!(m.timeout(first_dl).unwrap(), "timeout pertama saat deadline harus memicu perubahan");
    assert!(!m.timeout(first_dl).unwrap(), "replay timeout dengan timestamp sama tidak boleh mengulang commit");

    for _ in 0..80 {
        if m.result.is_some() {
            break;
        }
        let tick_now = m.deadline;
        let stepped = m.timeout(tick_now).unwrap();
        assert!(stepped);
        assert!(m.estate.validate().is_ok(), "invariant ledger/aset harus selalu valid setiap tick");
        assert!(m.turn.validate().is_ok(), "invariant turn harus selalu valid setiap tick");
    }
}

#[test]
fn t35_creditor_bankrupt_on_inherited_mortgage_fee_releases_to_bank_without_loop() {
    let mut m = Match::new(3, seed_with(51), false, false, 10_000).unwrap();
    let debtor = m.turn.turn_order[0];
    let creditor = m.turn.turn_order[1];
    let survivor = m.turn.turn_order[2];

    // Kurangi kas debtor -> 0 dan kas creditor -> 5 secara sah lewat ledger Bank
    let d_cash = m.estate.cash[debtor];
    m.estate.transfer(Account::Player(debtor), Account::Bank, d_cash, "DRAIN_DEBTOR").unwrap();
    let c_drain = m.estate.cash[creditor] - 5;
    m.estate.transfer(Account::Player(creditor), Account::Bank, c_drain, "DRAIN_CREDITOR").unwrap();

    // Debitur memiliki 2 properti mahal berhipotek (fee Keep 18 + 20 = 38 > kas kreditur 5)
    for &t_id in &[37usize, 39usize] {
        m.estate.titles[t_id].owner = Some(debtor);
        m.estate.titles[t_id].mortgaged = true;
    }

    let debt = Obligation {
        debtor,
        creditor: Account::Player(creditor),
        amount: 250,
        reason: "TEST_CHAIN_DEBT".into(),
    };
    let dec_id = m.id();
    m.open(Decision::Debt(debt), dec_id, 50_000);

    // Timeout debtor -> debtor bangkrut ke kreditur -> kreditur mewarisi 2 hipotek
    assert!(m.timeout(50_000).unwrap());
    assert!(!m.solvent[debtor]);
    assert!(matches!(m.decision, Some(Decision::Inherit { seat, .. }) if seat == creditor));

    // Kreditur memilih Keep untuk kedua aset -> memicu tagihan fee 38 ke Bank
    m.submit(creditor, cmd(&m, "keep-1", Action::Inherit(MortgageChoice::Keep)), 50_100).unwrap();
    assert!(matches!(m.decision, Some(Decision::Inherit { seat, .. }) if seat == creditor));
    m.submit(creditor, cmd(&m, "keep-2", Action::Inherit(MortgageChoice::Keep)), 50_200).unwrap();

    assert!(matches!(m.decision, Some(Decision::Debt(ref d)) if d.debtor == creditor && d.amount == 38));

    // Kreditur tidak mampu bayar fee hipotek -> timeout -> kreditur bangkrut ke Bank tanpa loop
    let dl = m.deadline;
    assert!(m.timeout(dl).unwrap());
    assert!(!m.solvent[creditor]);

    // Selesaikan lelang bank yang terbuka agar match tutup bersih
    while matches!(m.decision, Some(Decision::Auction(_))) {
        let dl_a = m.deadline;
        let actor = m.turn.active;
        if let Some(Decision::Auction(ref a)) = m.decision {
            let cur = a.current().unwrap();
            if m.submit(cur, cmd(&m, &format!("pass-{}", m.revision), Action::Pass), dl_a - 10).is_err() {
                m.timeout(dl_a).unwrap();
            }
        } else {
            let _ = actor;
            break;
        }
    }

    assert_eq!(m.result, Some(vec![survivor, creditor, debtor]));
    assert!(m.estate.validate().is_ok());
}

#[test]
fn t36_zero_cash_without_debt_remains_solvent() {
    let mut m = Match::new(2, seed_with(52), false, false, 1_000).unwrap();
    let actor = m.turn.active;

    let mut now = 1_100;
    let (buyer, tile) = advance_until_buy_decision(&mut m, &mut now);
    let price = BOARD[tile].price;
    let excess = m.estate.cash[buyer] - price;
    m.estate.transfer(Account::Player(buyer), Account::Bank, excess, "EXACT_PRICE_TEST").unwrap();

    m.submit(buyer, cmd(&m, "buy-exact-zero", Action::Buy), now + 10).unwrap();
    assert_eq!(m.estate.cash[buyer], 0);
    assert!(m.solvent[buyer], "saldo 0 tanpa utang harus tetap solvent");
    assert!(m.result.is_none());
    assert!(m.decision.is_none());
    assert!(m.estate.validate().is_ok());
    let _ = actor;
}

#[test]
fn t50_concurrent_build_responses_with_same_revision_and_decision_id_succeed() {
    let seed = find_non_seat_turn_order_seed(4);
    let mut m = Match::new(4, seed, false, false, 20_000).unwrap();
    let s0 = m.turn.turn_order[0];
    let s1 = m.turn.turn_order[1];
    let s2 = m.turn.turn_order[2];
    let s3 = m.turn.turn_order[3];

    for &t_id in &[1usize, 3usize] { m.estate.titles[t_id].owner = Some(s0); }
    for &t_id in &[6usize, 8usize, 9usize] { m.estate.titles[t_id].owner = Some(s1); }
    for &t_id in &[11usize, 13usize, 14usize] { m.estate.titles[t_id].owner = Some(s2); }
    for &t_id in &[16usize, 18usize, 19usize, 21usize, 23usize, 24usize] {
        m.estate.titles[t_id].owner = Some(s3);
        m.estate.titles[t_id].level = 4;
    }
    for &t_id in &[26usize, 27usize, 29usize] {
        m.estate.titles[t_id].owner = Some(s3);
        m.estate.titles[t_id].level = 2;
    }
    m.estate.houses = 2;
    m.turn.active = s0;
    m.turn.phase = TurnPhase::PreRoll;

    m.submit(s0, cmd(&m, "open-win", Action::Build(1, BuildKind::House)), 20_100).unwrap();
    let shared_revision = m.revision;
    let shared_decision = m.pending_id().expect("decision_id window harus ada");

    // s1 dan s2 mengirim respons dengan expected revision yang SAMA dan decisionId yang SAMA
    let cmd_s1 = Command {
        action_id: "resp-s1".into(),
        revision: shared_revision,
        turn_id: m.turn.turn_id,
        decision_id: Some(shared_decision),
        action: Action::BuildResponse(Some(6)),
    };
    let cmd_s2 = Command {
        action_id: "resp-s2".into(),
        revision: shared_revision,
        turn_id: m.turn.turn_id,
        decision_id: Some(shared_decision),
        action: Action::BuildResponse(Some(11)),
    };

    m.submit(s1, cmd_s1, 20_150).unwrap();
    assert_eq!(m.pending_id(), Some(shared_decision));
    m.submit(s2, cmd_s2, 20_200).unwrap();
    assert!(m.revision >= shared_revision + 2);
}

#[test]
fn t62_t70_scarce_build_all_pass_and_checkpoint_restart_preserves_window() {
    let seed = find_non_seat_turn_order_seed(4);
    let mut m = Match::new(4, seed, false, false, 30_000).unwrap();
    let s0 = m.turn.turn_order[0];
    let s1 = m.turn.turn_order[1];
    let s2 = m.turn.turn_order[2];
    let s3 = m.turn.turn_order[3];

    for &t_id in &[1usize, 3usize] { m.estate.titles[t_id].owner = Some(s0); }
    for &t_id in &[6usize, 8usize, 9usize] { m.estate.titles[t_id].owner = Some(s1); }
    for &t_id in &[11usize, 13usize, 14usize, 16usize, 18usize, 19usize] {
        m.estate.titles[t_id].owner = Some(s3);
        m.estate.titles[t_id].level = 4;
    }
    for &t_id in &[21usize, 23usize, 24usize] {
        m.estate.titles[t_id].owner = Some(s3);
        m.estate.titles[t_id].level = 2;
    }
    m.estate.houses = 2;
    m.turn.active = s0;
    m.turn.phase = TurnPhase::PreRoll;

    let parent_dl_before = m.deadline;
    m.submit(s0, cmd(&m, "open-b", Action::Build(1, BuildKind::House)), 31_000).unwrap();
    m.submit(s1, cmd(&m, "req-b", Action::BuildResponse(Some(6))), 31_100).unwrap();

    // T70: Checkpoint & restart memulihkan BuildWindow beserta deadline & requests
    let saved = serde_json::to_string(&m).unwrap();
    let mut restored: Match = serde_json::from_str(&saved).unwrap();
    match (&m.decision, &restored.decision) {
        (Some(Decision::Build(w1)), Some(Decision::Build(w2))) => {
            assert_eq!(w1.id, w2.id);
            assert_eq!(w1.deadline, w2.deadline);
            assert_eq!(w1.requests, w2.requests);
        }
        _ => panic!("expected Decision::Build across restart"),
    }

    // Kurangi stok menjadi 1 secara konsisten (tambah 1 rumah di petak 21 -> level 3) agar 2 pemohon untuk 1 unit memicu lelang
    restored.estate.titles[21].level = 3;
    restored.estate.houses = 1;
    restored.submit(s2, cmd(&restored, "pass-s2", Action::BuildResponse(None)), 31_200).unwrap();
    restored.submit(s3, cmd(&restored, "pass-s3", Action::BuildResponse(None)), 31_300).unwrap();
    assert!(matches!(restored.decision, Some(Decision::BuildingSale(_))));

    // T62: Semua peserta Pass di lelang bangunan -> 0 debit, stok utuh, continuation & deadline pulih
    let cash_s0 = restored.estate.cash[s0];
    let cash_s1 = restored.estate.cash[s1];
    restored.submit(s1, cmd(&restored, "auc-pass-s1", Action::Pass), 31_400).unwrap();
    restored.submit(s0, cmd(&restored, "auc-pass-s0", Action::Pass), 31_500).unwrap();

    assert!(restored.decision.is_none());
    assert_eq!(restored.estate.houses, 1);
    assert_eq!(restored.estate.cash[s0], cash_s0);
    assert_eq!(restored.estate.cash[s1], cash_s1);
    assert!(restored.deadline > parent_dl_before);
    assert!(restored.estate.validate().is_ok());
}

#[test]
fn t63_scarce_hotel_auction_returns_four_houses_and_decrements_hotel_atomically() {
    let seed = find_non_seat_turn_order_seed(4);
    let mut m = Match::new(4, seed, false, false, 40_000).unwrap();
    let s0 = m.turn.turn_order[0];
    let s1 = m.turn.turn_order[1];
    let s2 = m.turn.turn_order[2];
    let s3 = m.turn.turn_order[3];

    // Setup tepat: Cokelat [1,3] milik s0 (8 rumah), BiruTua [37,39] milik s1 (8 rumah),
    // Oranye+Merah+Kuning + Hijau[31,32] level 5 milik s2 (11 hotel) + Hijau[34] level 4 milik s2 (4 rumah)
    // Total papan: 20 rumah + 11 hotel -> bank tersisa 12 rumah & 1 hotel (<= 2 memicu stok langka)
    for &t_id in &[1usize, 3usize] {
        m.estate.titles[t_id].owner = Some(s0);
        m.estate.titles[t_id].level = 4;
    }
    for &t_id in &[37usize, 39usize] {
        m.estate.titles[t_id].owner = Some(s1);
        m.estate.titles[t_id].level = 4;
    }
    for &t_id in &[16usize, 18usize, 19usize, 21usize, 23usize, 24usize, 26usize, 27usize, 29usize, 31usize, 32usize] {
        m.estate.titles[t_id].owner = Some(s2);
        m.estate.titles[t_id].level = 5;
    }
    m.estate.titles[34].owner = Some(s2);
    m.estate.titles[34].level = 4;
    m.estate.houses = 12;
    m.estate.hotels = 1;
    m.estate.validate().expect("fixture awal hotel langka harus valid");

    m.turn.active = s0;
    m.turn.phase = TurnPhase::PreRoll;

    m.submit(s0, cmd(&m, "open-hotel", Action::Build(1, BuildKind::Hotel)), 40_100).unwrap();
    m.submit(s1, cmd(&m, "req-hotel-s1", Action::BuildResponse(Some(37))), 40_200).unwrap();
    m.submit(s2, cmd(&m, "pass-hotel-s2", Action::BuildResponse(None)), 40_300).unwrap();
    m.submit(s3, cmd(&m, "pass-hotel-s3", Action::BuildResponse(None)), 40_400).unwrap();

    assert!(matches!(m.decision, Some(Decision::BuildingSale(_))));
    let s1_cash_before = m.estate.cash[s1];
    m.submit(s1, cmd(&m, "bid-hotel-s1", Action::Bid(250)), 40_500).unwrap();
    m.submit(s0, cmd(&m, "pass-hotel-s0", Action::Pass), 40_600).unwrap();

    assert!(m.decision.is_none());
    assert_eq!(m.estate.titles[37].level, 5);
    assert_eq!(m.estate.hotels, 0, "hotel bank berkurang 1");
    assert_eq!(m.estate.houses, 16, "4 rumah dari petak 37 kembali ke bank secara atomik");
    assert_eq!(m.estate.cash[s1], s1_cash_before - 250);
    assert!(m.estate.validate().is_ok());
}
