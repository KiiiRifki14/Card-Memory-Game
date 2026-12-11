//! Strategies operate on the same public/private allowlists as a seated player.
use super::Action;
use super::deals::{TradeSide, TradeTerms};
use super::dto::{PrivatePlayerDto, PublicDecisionDto, PublicMatchDto};
use super::estate::{
    BOARD, BuildKind, Estate, Money, MortgageChoice, RentContext, Seat, TileId, TileKind, Title,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum BotLevel {
    Easy,
    #[default]
    Medium,
    Hard,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BotSettings {
    pub easy_reserve: Money,
    pub medium_reserve: Money,
    pub hard_reserve: Money,
    pub acceptance_margins: [Money; 3],
}
impl Default for BotSettings {
    fn default() -> Self {
        Self {
            easy_reserve: 100,
            medium_reserve: 200,
            hard_reserve: 200,
            acceptance_margins: [0, 10, 20],
        }
    }
}
impl BotSettings {
    pub fn valid(&self) -> bool {
        [self.easy_reserve, self.medium_reserve, self.hard_reserve]
            .into_iter()
            .all(|m| (0..=5000).contains(&m))
            && self
                .acceptance_margins
                .iter()
                .all(|m| (0..=5000).contains(m))
    }
    fn margin(&self, level: BotLevel) -> Money {
        self.acceptance_margins[match level {
            BotLevel::Easy => 0,
            BotLevel::Medium => 1,
            BotLevel::Hard => 2,
        }]
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BotMemory {
    turn_id: u64,
    traded: bool,
    managed: u8,
    responded: BTreeSet<u64>,
}
pub struct BotPlan {
    pub action: Action,
    pub memory: BotMemory,
}

pub fn jail_card_value(count: usize, jailed: bool, round: u64) -> Money {
    let base = (20 + if jailed { 15 } else { 0 } + if round >= 10 { 10 } else { 0 }).min(50);
    if count == 0 {
        0
    } else {
        base + (count as Money - 1) * (base / 2)
    }
}

fn visible_estate(p: &PublicMatchDto) -> Estate {
    Estate {
        cash: p.players.iter().map(|x| x.cash).collect(),
        titles: p
            .titles
            .iter()
            .map(|t| Title {
                owner: t.owner_seat,
                level: t.level,
                mortgaged: t.mortgaged,
            })
            .collect(),
        houses: p.bank_houses,
        hotels: p.bank_hotels,
        pot: p.parking_pot,
        ledger: vec![],
    }
}
fn group(id: TileId) -> Vec<TileId> {
    BOARD
        .iter()
        .enumerate()
        .filter(|(_, t)| t.kind == BOARD[id].kind)
        .map(|(i, _)| i)
        .collect()
}
fn probability(from: u8, to: TileId) -> Money {
    let distance = (to + 40 - usize::from(from)) % 40;
    if (2..=12).contains(&distance) {
        (6_i64 - (7_i64 - distance as i64).abs()).max(0)
    } else {
        0
    }
}
pub fn reserve(p: &PublicMatchDto, seat: Seat, level: BotLevel, s: &BotSettings) -> Money {
    match level {
        BotLevel::Easy => s.easy_reserve,
        BotLevel::Medium => s.medium_reserve,
        BotLevel::Hard => {
            let e = visible_estate(p);
            let risk = (0..40)
                .filter(|&t| e.titles[t].owner.is_some_and(|o| o != seat))
                .map(|t| {
                    e.rent(t, 7, RentContext::Normal).unwrap_or(0)
                        * probability(p.players[seat].position, t)
                })
                .sum::<Money>()
                / 36;
            (s.hard_reserve + risk * 2).min(s.hard_reserve + 600)
        }
    }
}
fn title_value(p: &PublicMatchDto, e: &Estate, seat: Seat, id: TileId, level: BotLevel) -> Money {
    let t = BOARD[id];
    let title = &e.titles[id];
    let mut value = if title.mortgaged {
        t.price / 2
    } else {
        t.price
    };
    if level != BotLevel::Easy {
        let same = group(id);
        let owned = same
            .iter()
            .filter(|&&i| i != id && e.titles[i].owner == Some(seat))
            .count();
        if matches!(t.kind, TileKind::Street(_)) {
            value += owned as Money * 40;
            if owned + 1 == same.len() {
                value += t.price / 2;
            }
        }
        if t.kind == TileKind::Station {
            value += owned as Money * 40 + 25;
        }
        value += e
            .rent(id, 7, RentContext::Normal)
            .unwrap_or_else(|_| t.rents.first().copied().unwrap_or(0))
            * 2;
    }
    if level == BotLevel::Hard && !title.mortgaged {
        let weights = p
            .players
            .iter()
            .filter(|x| x.seat != seat && x.status == "ACTIVE")
            .map(|x| probability(x.position, id))
            .sum::<Money>();
        let rent = e
            .rent(id, 7, RentContext::Normal)
            .unwrap_or(0)
            .max(t.rents.first().copied().unwrap_or(0));
        value += weights * rent / 9;
        if p.bank_houses <= 2 && matches!(t.kind, TileKind::Street(_)) {
            value += 20;
        }
    }
    value
}
fn fee(e: &Estate, side: &TradeSide) -> Money {
    side.titles
        .iter()
        .map(|&t| {
            e.mortgage_fee(
                t,
                side.mortgages
                    .get(&t)
                    .copied()
                    .unwrap_or(MortgageChoice::Keep),
            )
            .unwrap_or(0)
        })
        .sum()
}

/// Positive value favors this seat. Only the bilateral proposal discloses incoming card IDs.
pub fn trade_value(
    p: &PublicMatchDto,
    private: &PrivatePlayerDto,
    level: BotLevel,
) -> Option<(Money, Money)> {
    let proposal = private.pending_trade.as_ref()?;
    let e = visible_estate(p);
    let seat = private.seat;
    let (incoming, outgoing) = if proposal.to_seat == seat {
        (&proposal.terms.offer, &proposal.terms.request)
    } else {
        (&proposal.terms.request, &proposal.terms.offer)
    };
    let me = &p.players[seat];
    let held = private.held_card_ids.len();
    let after = held.checked_sub(outgoing.cards.len())?;
    let card_in = jail_card_value(after + incoming.cards.len(), me.jailed, p.round)
        - jail_card_value(after, me.jailed, p.round);
    let card_out =
        jail_card_value(held, me.jailed, p.round) - jail_card_value(after, me.jailed, p.round);
    let mut received = e.clone();
    for &t in &outgoing.titles {
        received.titles[t].owner = None;
    }
    for &t in &incoming.titles {
        received.titles[t].owner = Some(seat);
        if incoming.mortgages.get(&t) == Some(&MortgageChoice::Redeem) {
            received.titles[t].mortgaged = false;
        }
    }
    let gain = incoming
        .titles
        .iter()
        .map(|&t| title_value(p, &received, seat, t, level))
        .sum::<Money>();
    let loss = outgoing
        .titles
        .iter()
        .map(|&t| title_value(p, &e, seat, t, level))
        .sum::<Money>();
    let fees = fee(&e, incoming);
    Some((
        incoming.cash - outgoing.cash + gain - loss + card_in - card_out - fees,
        me.cash + incoming.cash - outgoing.cash - fees,
    ))
}

pub fn choose(
    p: &PublicMatchDto,
    private: &PrivatePlayerDto,
    level: BotLevel,
    settings: &BotSettings,
    memory: &BotMemory,
) -> Option<BotPlan> {
    if p.result.is_some() || p.pause.is_some() || p.phase == "FROZEN" {
        return None;
    }
    let seat = private.seat;
    if p.players.get(seat)?.status != "ACTIVE" {
        return None;
    }
    let has = |a: &str| private.legal_actions.iter().any(|s| s == a);
    let mut m = memory.clone();
    if m.turn_id != p.turn_id {
        m = BotMemory {
            turn_id: p.turn_id,
            ..BotMemory::default()
        };
    }
    let e = visible_estate(p);
    let cash = e.cash[seat];
    let safe = reserve(p, seat, level, settings);
    let plan = |action, memory| Some(BotPlan { action, memory });
    if let Some(trade) = &private.pending_trade {
        if trade.to_seat != seat {
            return None;
        }
        let (net, balance) = trade_value(p, private, level)?;
        let rescue_ok = trade.is_rescue
            && private
                .debt_detail
                .as_ref()
                .is_some_and(|d| balance >= d.amount && balance > cash);
        if net >= settings.margin(level) && (balance >= safe || rescue_ok) {
            return plan(Action::Accept, m);
        }
        // One counter per root avoids repeated proposal loops and respects the shared quota.
        if level != BotLevel::Easy
            && !trade.is_rescue
            && trade.parent_id.is_none()
            && trade.deadline_at.saturating_sub(p.server_time) > 2000
            && has("COUNTER_TRADE")
        {
            let mut terms = TradeTerms {
                offer: trade.terms.request.clone(),
                request: trade.terms.offer.clone(),
            };
            let extra = (settings.margin(level) - net).max(safe - balance).max(1);
            if terms.request.cash + extra <= e.cash[trade.from_seat] {
                terms.request.cash += extra;
                m.traded = true;
                return plan(Action::Counter(terms), m);
            }
        }
        return plan(Action::Reject, m);
    }
    match &p.decision {
        Some(PublicDecisionDto::BuyDecision {
            seat: owner,
            tile_id,
            ..
        }) if *owner == seat => {
            return plan(
                if cash - BOARD[*tile_id].price >= safe {
                    Action::Buy
                } else {
                    Action::Decline
                },
                m,
            );
        }
        Some(PublicDecisionDto::Auction {
            tile_id,
            current_seat,
            highest_bid,
            lot_kind,
            ..
        }) if *current_seat == Some(seat) => {
            let mut floor = 1;
            let worth = if lot_kind == "TITLE" {
                title_value(p, &e, seat, (*tile_id)?, level)
            } else {
                let Some(t) = private.auction_build_target else {
                    return plan(Action::Pass, m);
                };
                floor = BOARD[t].build_cost;
                floor
                    + if level == BotLevel::Hard {
                        floor / 2
                    } else {
                        0
                    }
            };
            let max_bid = worth.min(cash - safe);
            let bid = highest_bid.map_or(floor, |(_, n)| n + 10).max(floor);
            return plan(
                if bid <= max_bid {
                    Action::Bid(bid)
                } else {
                    Action::Pass
                },
                m,
            );
        }
        Some(PublicDecisionDto::BuildRequestWindow {
            window_id,
            build_kind,
            ..
        }) if has("BUILD_REQUEST_RESPONSE") => {
            if !m.responded.insert(*window_id) {
                return None;
            }
            let target = build_candidates(p, &e, seat, level)
                .into_iter()
                .find(|(t, k)| k == build_kind && cash - BOARD[*t].build_cost >= safe)
                .map(|x| x.0);
            return plan(Action::BuildResponse(target), m);
        }
        Some(PublicDecisionDto::DebtResolution { debtor_seat, .. }) if *debtor_seat == seat => {
            let mut titles = (0..40)
                .filter(|&t| e.titles[t].owner == Some(seat))
                .collect::<Vec<_>>();
            titles.sort_by_key(|&t| (title_value(p, &e, seat, t, level), t));
            // Mortgage weak, undeveloped assets before destroying a rent-producing set.
            for &t in &titles {
                let mut draft = e.clone();
                if draft.mortgage(seat, t).is_ok() {
                    return plan(Action::Mortgage(t), m);
                }
            }
            for &t in &titles {
                let mut draft = e.clone();
                if draft.sell(seat, t).is_ok() {
                    return plan(Action::Sell(t), m);
                }
            }
            for &t in &titles {
                if e.titles[t].level > 0 {
                    let mut draft = e.clone();
                    if draft.liquidate_group(seat, t).is_ok() {
                        return plan(Action::Liquidate(t), m);
                    }
                }
            }
            return plan(Action::Surrender, m);
        }
        Some(PublicDecisionDto::MortgageTransferChoice {
            seat: owner,
            tile_id,
            accumulated_fee,
            ..
        }) if *owner == seat => {
            let cost = e.mortgage_fee(*tile_id, MortgageChoice::Redeem).ok()?;
            return plan(
                Action::Inherit(if cash - cost - accumulated_fee >= safe {
                    MortgageChoice::Redeem
                } else {
                    MortgageChoice::Keep
                }),
                m,
            );
        }
        Some(_) => return None,
        None => {}
    }
    if has("JAIL_CARD") {
        return plan(Action::JailCard(private.held_card_ids.first()?.clone()), m);
    }
    if has("JAIL_ROLL") {
        // Hard may remain sheltered when the public rent risk is high.
        return plan(
            if has("JAIL_PAY")
                && cash - 50 >= safe
                && (level != BotLevel::Hard || safe <= settings.hard_reserve + 50)
            {
                Action::JailPay
            } else {
                Action::JailRoll
            },
            m,
        );
    }
    if !has("ROLL") && !has("END_TURN") {
        return None;
    }
    if m.managed < 8 {
        for (t, k) in build_candidates(p, &e, seat, level) {
            if cash - BOARD[t].build_cost >= safe {
                m.managed += 1;
                return plan(Action::Build(t, k), m);
            }
        }
        for t in 0..40 {
            if e.titles[t].owner == Some(seat)
                && e.titles[t].mortgaged
                && cash - e.mortgage_fee(t, MortgageChoice::Redeem).ok()? >= safe
            {
                m.managed += 1;
                return plan(Action::Redeem(t), m);
            }
        }
    }
    if !m.traded && has("OFFER_TRADE") {
        m.traded = true;
        // A simple cash purchase of the last missing member of a color set.
        for t in 0..40 {
            let Some(owner) = e.titles[t].owner else {
                continue;
            };
            if owner == seat
                || !matches!(BOARD[t].kind, TileKind::Street(_))
                || e.validate_title_transfer(owner, t).is_err()
            {
                continue;
            }
            if group(t)
                .iter()
                .any(|&i| i != t && e.titles[i].owner != Some(seat))
            {
                continue;
            }
            let price = title_value(p, &e, owner, t, level) + settings.margin(level) + 20;
            if cash - price < safe {
                continue;
            }
            let mut request = TradeSide {
                titles: vec![t],
                ..TradeSide::default()
            };
            if e.titles[t].mortgaged {
                request.mortgages.insert(t, MortgageChoice::Keep);
            }
            if cash - price - fee(&e, &request) < safe {
                continue;
            }
            return plan(
                Action::Offer(
                    owner,
                    TradeTerms {
                        offer: TradeSide {
                            cash: price,
                            ..TradeSide::default()
                        },
                        request,
                    },
                ),
                m,
            );
        }
    }
    plan(
        if has("ROLL") {
            Action::Roll
        } else {
            Action::EndTurn
        },
        m,
    )
}

pub fn fallback(p: &PublicMatchDto, private: &PrivatePlayerDto) -> Option<Action> {
    let has = |a: &str| private.legal_actions.iter().any(|s| s == a);
    if has("REJECT_TRADE") {
        Some(Action::Reject)
    } else if has("DECLINE_BUY") {
        Some(Action::Decline)
    } else if has("PASS_BID") {
        Some(Action::Pass)
    } else if has("BUILD_REQUEST_RESPONSE") {
        Some(Action::BuildResponse(None))
    } else if has("MORTGAGE_TRANSFER_CHOICE") {
        Some(Action::Inherit(MortgageChoice::Keep))
    } else if has("JAIL_ROLL") {
        Some(Action::JailRoll)
    } else if has("ROLL") {
        Some(Action::Roll)
    } else if has("END_TURN") {
        Some(Action::EndTurn)
    } else if matches!(p.decision,Some(PublicDecisionDto::DebtResolution{debtor_seat,..}) if debtor_seat==private.seat)
    {
        Some(Action::Surrender)
    } else {
        None
    }
}

fn build_candidates(
    p: &PublicMatchDto,
    e: &Estate,
    seat: Seat,
    level: BotLevel,
) -> Vec<(TileId, BuildKind)> {
    let mut candidates = (0..40)
        .filter_map(|t| {
            let k = if e.titles[t].level == 4 {
                BuildKind::Hotel
            } else {
                BuildKind::House
            };
            e.build_cost(seat, t, k).ok().map(|_| (t, k))
        })
        .collect::<Vec<_>>();
    candidates.sort_by_key(|&(t, _)| {
        let tile = BOARD[t];
        let l = e.titles[t].level as usize;
        let delta = tile.rents[l + 1] - tile.rents[l];
        let traffic = if level == BotLevel::Hard {
            36 + p
                .players
                .iter()
                .filter(|x| x.seat != seat)
                .map(|x| probability(x.position, t))
                .sum::<Money>()
        } else {
            36
        };
        (-(delta * traffic * 100 / tile.build_cost), t)
    });
    candidates
}
