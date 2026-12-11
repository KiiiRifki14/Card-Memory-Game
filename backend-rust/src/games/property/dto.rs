use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::deals::{Lot, TradeScope, TradeTerms};
use super::estate::{Account, BuildKind, Money, MortgageChoice, Seat, TileId};
use super::store::{PauseState, PropertyRuntimeMeta, SeatController};
use super::turn::TurnPhase;
use super::{Decision, Match};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicPlayerDto {
    pub seat: Seat,
    pub player_id: String,
    pub name: String,
    pub status: String,
    pub controller: SeatController,
    pub controller_epoch: u64,
    pub connected: bool,
    pub cash: Money,
    pub position: u8,
    pub jailed: bool,
    pub jail_attempts: u8,
    pub held_card_count: usize,
    pub grace_deadline_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicTitleDto {
    pub tile_id: TileId,
    pub owner_seat: Option<Seat>,
    pub mortgaged: bool,
    pub level: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PublicDecisionDto {
    BuyDecision {
        seat: Seat,
        tile_id: TileId,
        deadline_at: u64,
    },
    Auction {
        auction_id: u64,
        lot_kind: String,
        tile_id: Option<TileId>,
        current_seat: Option<Seat>,
        highest_bid: Option<(Seat, Money)>,
        deadline_at: u64,
        total_deadline_at: u64,
    },
    BuildRequestWindow {
        window_id: u64,
        opener_seat: Seat,
        build_kind: BuildKind,
        stock_at_open: u8,
        deadline_at: u64,
        request_count: usize,
    },
    DebtResolution {
        debtor_seat: Seat,
        creditor: String,
        amount: Money,
        reason: String,
        deadline_at: u64,
    },
    MortgageTransferChoice {
        seat: Seat,
        tile_id: TileId,
        remaining_count: usize,
        accumulated_fee: Money,
        deadline_at: u64,
    },
    WaitingDecision {
        reason: String,
        proposal_id: u64,
        deadline_at: u64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicMatchDto {
    pub match_id: String,
    pub room_code: String,
    pub status: String,
    pub revision: u64,
    pub turn_id: u64,
    pub round: u64,
    pub active_seat: Seat,
    pub turn_order: Vec<Seat>,
    pub phase: String,
    pub dice: Option<[u8; 2]>,
    pub rent_dice: Option<[u8; 2]>,
    pub doubles: u8,
    pub extra_roll: bool,
    pub deadline_at: u64,
    pub server_time: u64,
    pub seed_commitment: String,
    pub jackpot_enabled: bool,
    pub bonus_start_enabled: bool,
    pub parking_pot: Money,
    pub bank_houses: u8,
    pub bank_hotels: u8,
    pub pause: Option<PauseState>,
    pub decision_id: Option<u64>,
    pub decision: Option<PublicDecisionDto>,
    pub players: Vec<PublicPlayerDto>,
    pub titles: Vec<PublicTitleDto>,
    pub revealed_cards: Vec<Option<String>>,
    pub result: Option<Vec<Seat>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivateTradeDto {
    pub proposal_id: u64,
    pub root_id: u64,
    pub parent_id: Option<u64>,
    pub from_seat: Seat,
    pub to_seat: Seat,
    pub is_rescue: bool,
    pub terms: TradeTerms,
    pub deadline_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivateDebtDto {
    pub debtor_seat: Seat,
    pub creditor: String,
    pub amount: Money,
    pub shortfall: Money,
    pub reason: String,
    pub deadline_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivatePlayerDto {
    pub auction_build_target: Option<TileId>,
    pub match_id: String,
    pub revision: u64,
    pub seat: Seat,
    pub player_id: String,
    pub controller: SeatController,
    pub controller_epoch: u64,
    pub held_card_ids: Vec<String>,
    pub legal_actions: Vec<String>,
    pub pending_trade: Option<PrivateTradeDto>,
    pub debt_detail: Option<PrivateDebtDto>,
}

fn phase_str(phase: TurnPhase) -> &'static str {
    match phase {
        TurnPhase::PreRoll => "PRE_ROLL",
        TurnPhase::JailDecision => "JAIL_DECISION",
        TurnPhase::Resolving => "RESOLVING",
        TurnPhase::PostResolve => "POST_RESOLVE",
        TurnPhase::EndTurn => "END_TURN",
        TurnPhase::Frozen => "FROZEN",
    }
}

fn format_account_str(acc: Account) -> String {
    match acc {
        Account::Bank => "BANK".to_string(),
        Account::Pot => "POT".to_string(),
        Account::Player(s) => format!("PLAYER:{s}"),
    }
}

/// Membangun PublicDTO berbasis allowlist ketat (§16.3):
/// - Tidak pernah serialisasi `Match` atau `GameRng` atau deck order.
/// - `heldCardIds` tidak pernah muncul di public view.
/// - Proposal trade aktif disamarkan menjadi `WAITING_DECISION` tanpa isi kartu/syarat.
pub fn build_public_dto(
    domain: &Match,
    runtime: &PropertyRuntimeMeta,
    server_time: u64,
) -> PublicMatchDto {
    let players = runtime
        .seats
        .iter()
        .map(|meta| {
            let s = meta.seat;
            let pawn = &domain.turn.pawns[s];
            PublicPlayerDto {
                seat: s,
                player_id: meta.player_id.clone(),
                name: meta.display_name.clone(),
                status: if domain.solvent[s] { "ACTIVE".to_string() } else { "BANKRUPT".to_string() },
                controller: meta.controller,
                controller_epoch: meta.controller_epoch,
                connected: meta.connected,
                cash: domain.estate.cash[s],
                position: pawn.position,
                jailed: pawn.jailed,
                jail_attempts: pawn.attempts,
                held_card_count: domain.turn.held_cards(s).len(),
                grace_deadline_at: meta.grace_deadline_at,
            }
        })
        .collect();

    let titles = domain
        .estate
        .titles
        .iter()
        .enumerate()
        .map(|(tile_id, t)| PublicTitleDto {
            tile_id,
            owner_seat: t.owner,
            mortgaged: t.mortgaged,
            level: t.level,
        })
        .collect();

    let decision = if let Some(active_trade) = &domain.trades.active {
        Some(PublicDecisionDto::WaitingDecision {
            reason: "TRADE_RESPONSE".to_string(),
            proposal_id: active_trade.id,
            deadline_at: active_trade.deadline,
        })
    } else {
        domain.decision.as_ref().map(|dec| match dec {
            Decision::Buy(seat, tile_id) => PublicDecisionDto::BuyDecision {
                seat: *seat,
                tile_id: *tile_id,
                deadline_at: domain.deadline,
            },
            Decision::Auction(auc) => PublicDecisionDto::Auction {
                auction_id: auc.id,
                lot_kind: match auc.lot {
                    Lot::Title(_) => "TITLE".to_string(),
                    Lot::Building { .. } => "BUILDING".to_string(),
                },
                tile_id: match auc.lot {
                    Lot::Title(t) => Some(t),
                    Lot::Building { .. } => None,
                },
                current_seat: auc.current(),
                highest_bid: auc.highest,
                deadline_at: auc.deadline(),
                total_deadline_at: auc.total_deadline,
            },
            Decision::Build(win) => PublicDecisionDto::BuildRequestWindow {
                window_id: win.id,
                opener_seat: win.opener,
                build_kind: win.kind,
                stock_at_open: win.stock_at_open,
                deadline_at: win.deadline,
                request_count: win.requests.len(),
            },
            Decision::BuildingSale(sale) => PublicDecisionDto::Auction {
                auction_id: sale.auction.id,
                lot_kind: "BUILDING".to_string(),
                tile_id: None,
                current_seat: sale.auction.current(),
                highest_bid: sale.auction.highest,
                deadline_at: sale.auction.deadline(),
                total_deadline_at: sale.auction.total_deadline,
            },
            Decision::Debt(ob) => PublicDecisionDto::DebtResolution {
                debtor_seat: ob.debtor,
                creditor: format_account_str(ob.creditor),
                amount: ob.amount,
                reason: ob.reason.clone(),
                deadline_at: domain.deadline,
            },
            Decision::Inherit {
                seat,
                tile,
                rest,
                fee,
            } => PublicDecisionDto::MortgageTransferChoice {
                seat: *seat,
                tile_id: *tile,
                remaining_count: rest.len(),
                accumulated_fee: *fee,
                deadline_at: domain.deadline,
            },
        })
    };

    // §16.3: Kartu bebas penjara pada riwayat publik sudah disamarkan (`None`) agar tidak membocorkan pemegang.
    let revealed_cards = domain
        .turn
        .revealed
        .iter()
        .rev()
        .take(16)
        .cloned()
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();

    PublicMatchDto {
        match_id: runtime.match_id.clone(),
        room_code: runtime.room_code.clone(),
        status: runtime.status.clone(),
        revision: domain.revision,
        turn_id: domain.turn.turn_id,
        round: domain.turn.round,
        active_seat: domain.turn.active,
        turn_order: domain.turn.turn_order.clone(),
        phase: phase_str(domain.turn.phase).to_string(),
        dice: domain.turn.dice,
        rent_dice: domain.turn.rent_dice,
        doubles: domain.turn.doubles,
        extra_roll: domain.turn.extra_roll,
        deadline_at: domain.deadline,
        server_time,
        seed_commitment: domain.rng_commitment_hex().unwrap_or_default(),
        jackpot_enabled: runtime.jackpot_enabled,
        bonus_start_enabled: runtime.bonus_start_enabled,
        parking_pot: domain.estate.pot,
        bank_houses: domain.estate.houses,
        bank_hotels: domain.estate.hotels,
        pause: runtime.pause_state.clone(),
        decision_id: domain.pending_id(),
        decision,
        players,
        titles,
        revealed_cards,
        result: domain.result.clone(),
    }
}

pub fn compute_legal_actions(domain: &Match, seat: Seat) -> Vec<&'static str> {
    if domain.result.is_some()
        || domain.turn.phase == TurnPhase::Frozen
        || !domain.solvent.get(seat).copied().unwrap_or(false)
    {
        return Vec::new();
    }
    let mut actions = Vec::new();
    if let Some(trade) = &domain.trades.active {
        if trade.to == seat {
            actions.push("ACCEPT_TRADE");
            actions.push("REJECT_TRADE");
            actions.push("COUNTER_TRADE");
        }
        if trade.from == seat {
            actions.push("CANCEL_TRADE");
        }
        return actions;
    }
    if let Some(dec) = &domain.decision {
        match dec {
            Decision::Buy(owner, _) if *owner == seat => {
                actions.push("BUY");
                actions.push("DECLINE_BUY");
            }
            Decision::Auction(a) if a.current() == Some(seat) => {
                actions.push("BID");
                actions.push("PASS_BID");
            }
            Decision::Build(w) if w.can_respond(seat) => {
                actions.push("BUILD_REQUEST_RESPONSE");
            }
            Decision::BuildingSale(s) if s.auction.current() == Some(seat) => {
                actions.push("BID");
                actions.push("PASS_BID");
            }
            Decision::Debt(d) if d.debtor == seat => {
                actions.push("SELL_BUILDING");
                actions.push("LIQUIDATE_GROUP");
                actions.push("MORTGAGE");
                actions.push("OFFER_TRADE");
                actions.push("SURRENDER");
            }
            Decision::Inherit { seat: owner, .. } if *owner == seat => {
                actions.push("MORTGAGE_TRANSFER_CHOICE");
            }
            _ => {}
        }
        return actions;
    }

    if domain.turn.active != seat {
        return actions;
    }
    match domain.turn.phase {
        TurnPhase::PreRoll => {
            actions.extend_from_slice(&[
                "ROLL",
                "REQUEST_BUILD",
                "SELL_BUILDING",
                "LIQUIDATE_GROUP",
                "MORTGAGE",
                "UNMORTGAGE",
                "OFFER_TRADE",
                "SURRENDER",
            ]);
        }
        TurnPhase::PostResolve => {
            actions.push(if domain.turn.extra_roll { "ROLL" } else { "END_TURN" });
            actions.extend_from_slice(&[
                "REQUEST_BUILD",
                "SELL_BUILDING",
                "LIQUIDATE_GROUP",
                "MORTGAGE",
                "UNMORTGAGE",
                "OFFER_TRADE",
                "SURRENDER",
            ]);
        }
        TurnPhase::JailDecision => {
            actions.extend_from_slice(&["JAIL_ROLL", "JAIL_PAY", "SURRENDER"]);
            if !domain.turn.held_cards(seat).is_empty() {
                actions.push("JAIL_CARD");
            }
        }
        _ => {}
    }
    actions
}

/// Membangun PrivateDTO khusus pemilik kursi terautentikasi. Spectator tidak pernah menerima ini.
pub fn build_private_dto(
    domain: &Match,
    runtime: &PropertyRuntimeMeta,
    player_id: &str,
) -> Option<PrivatePlayerDto> {
    let meta = runtime.seats.iter().find(|s| s.player_id == player_id)?;
    let seat = meta.seat;

    let pending_trade = domain.trades.active.as_ref().and_then(|t| {
        if t.from == seat || t.to == seat {
            Some(PrivateTradeDto {
                proposal_id: t.id,
                root_id: t.root_id,
                parent_id: t.parent_id,
                from_seat: t.from,
                to_seat: t.to,
                is_rescue: matches!(t.scope, TradeScope::Rescue { .. }),
                terms: t.terms.clone(),
                deadline_at: t.deadline,
            })
        } else {
            None
        }
    });

    let debt_detail = match &domain.decision {
        Some(Decision::Debt(d)) if d.debtor == seat => Some(PrivateDebtDto {
            debtor_seat: seat,
            creditor: format_account_str(d.creditor),
            amount: d.amount,
            shortfall: (d.amount - domain.estate.cash[seat]).max(0),
            reason: d.reason.clone(),
            deadline_at: domain.deadline,
        }),
        _ => None,
    };

    Some(PrivatePlayerDto {
        auction_build_target: match &domain.decision {
            Some(Decision::BuildingSale(s)) => match &s.auction.lot {
                Lot::Building{targets,..} => targets.get(&seat).copied(),
                _ => None,
            },
            _ => None,
        },
        match_id: runtime.match_id.clone(),
        revision: domain.revision,
        seat,
        player_id: meta.player_id.clone(),
        controller: meta.controller,
        controller_epoch: meta.controller_epoch,
        held_card_ids: domain.turn.held_cards(seat),
        legal_actions: compute_legal_actions(domain, seat).into_iter().map(str::to_string).collect(),
        pending_trade,
        debt_detail,
    })
}

pub fn build_private_map(
    domain: &Match,
    runtime: &PropertyRuntimeMeta,
) -> BTreeMap<String, serde_json::Value> {
    let mut map = BTreeMap::new();
    for meta in &runtime.seats {
        if let Some(priv_dto) = build_private_dto(domain, runtime, &meta.player_id) {
            if let Ok(val) = serde_json::to_value(priv_dto) {
                map.insert(meta.player_id.clone(), val);
            }
        }
    }
    map
}

pub fn mortgage_choice_str(c: MortgageChoice) -> &'static str {
    match c {
        MortgageChoice::Keep => "KEEP",
        MortgageChoice::Redeem => "REDEEM",
    }
}
