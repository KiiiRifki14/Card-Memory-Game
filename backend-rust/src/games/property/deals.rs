use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use super::estate::{Account, BuildKind, Estate, Money, MortgageChoice, Seat, TileId};
use super::turn::TurnState;

pub type DealResult<T> = Result<T, &'static str>;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Lot {
    Title(TileId),
    Building { kind: BuildKind, targets: BTreeMap<Seat, TileId> },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Auction {
    pub id: u64,
    pub lot: Lot,
    pub highest: Option<(Seat, Money)>,
    pub total_deadline: u64,
    bid_deadline: u64,
    order: Vec<Seat>,
    cursor: Option<usize>,
    passed: BTreeSet<Seat>,
    settled: bool,
}

impl Auction {
    pub fn property(id: u64, tile: TileId, after: Seat, order: &[Seat], eligible: &[Seat], now: u64) -> Self {
        Self::new(id, Lot::Title(tile), after, order, eligible, now)
    }

    fn new(id: u64, lot: Lot, after: Seat, order: &[Seat], eligible: &[Seat], now: u64) -> Self {
        let offset = order.iter().position(|s| *s == after).map_or(0, |i| i + 1);
        let order: Vec<_> = order.iter().cycle().skip(offset).take(order.len())
            .filter(|s| eligible.contains(s)).copied().collect();
        Self { id, lot, highest: None, total_deadline: now.saturating_add(90_000),
            bid_deadline: now.saturating_add(10_000), cursor: (!order.is_empty()).then_some(0),
            order, passed: BTreeSet::new(), settled: false }
    }

    pub fn current(&self) -> Option<Seat> { self.cursor.map(|i| self.order[i]) }
    pub fn deadline(&self) -> u64 { self.bid_deadline.min(self.total_deadline) }

    fn check(&self, seat: Seat, now: u64) -> DealResult<()> {
        if self.current() != Some(seat) { return Err("NOT_YOUR_TURN"); }
        if now >= self.deadline() { return Err("DEADLINE_EXPIRED"); }
        Ok(())
    }

    fn next(&mut self, now: u64) {
        if let Some(i) = self.cursor {
            self.cursor = (1..=self.order.len()).map(|step| (i + step) % self.order.len())
                .find(|&idx| {
                    let seat = self.order[idx];
                    !self.passed.contains(&seat) && self.highest.map(|v| v.0) != Some(seat)
                });
            self.bid_deadline = now.saturating_add(10_000);
        }
    }

    pub fn bid(&mut self, seat: Seat, amount: Money, now: u64, estate: &Estate) -> DealResult<()> {
        self.check(seat, now)?;
        let floor = match &self.lot {
            Lot::Title(_) => 1,
            Lot::Building { kind, targets } => estate.build_cost(seat, targets[&seat], *kind)?,
        };
        if amount < floor || self.highest.is_some_and(|(_, price)| amount <= price) { return Err("BID_TOO_LOW"); }
        if amount > *estate.cash.get(seat).ok_or("INVALID_TARGET")? { return Err("INSUFFICIENT_FUNDS"); }
        self.highest = Some((seat, amount));
        self.next(now);
        Ok(())
    }

    pub fn pass(&mut self, seat: Seat, now: u64) -> DealResult<()> {
        self.check(seat, now)?;
        self.passed.insert(seat);
        self.next(now);
        Ok(())
    }

    pub fn timeout(&mut self, now: u64) -> DealResult<()> {
        let seat = self.current().ok_or("INVALID_PHASE")?;
        if now < self.deadline() { return Err("INVALID_PHASE"); }
        if now >= self.total_deadline { self.cursor = None; }
        else {
            self.passed.insert(seat);
            self.next(now);
        }
        Ok(())
    }

    pub fn settle(&mut self, estate: &mut Estate) -> DealResult<Option<Seat>> {
        if self.cursor.is_some() || self.settled { return Err("INVALID_PHASE"); }
        let winner = if let Some((seat, price)) = self.highest {
            match &self.lot {
                Lot::Title(tile) => estate.buy(seat, *tile, price)?,
                Lot::Building {kind, targets} => {
                    if estate.build(seat, targets[&seat], *kind, price).is_err() {
                        self.settled = true;
                        return Ok(None);
                    }
                }
            }
            Some(seat)
        } else { None };
        self.settled = true;
        Ok(winner)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BuildWindow {
    pub id: u64,
    pub opener: Seat,
    pub kind: BuildKind,
    pub stock_at_open: u8,
    pub opened_at: u64,
    pub deadline: u64,
    pub requests: Vec<(u64, Seat, TileId)>,
    order: Vec<Seat>,
    eligible: Vec<Seat>,
    responded: BTreeSet<Seat>,
    last_seq: u64,
}

impl BuildWindow {
    pub fn can_respond(&self, seat: Seat) -> bool {
        self.eligible.contains(&seat) && !self.responded.contains(&seat)
    }
    pub fn open(id:u64, opener:Seat, tile:TileId, kind:BuildKind, order:&[Seat], eligible:&[Seat],
        seq:u64, now:u64, estate:&Estate) -> DealResult<Self> {
        if !eligible.contains(&opener) || !order.contains(&opener) { return Err("INVALID_TARGET"); }
        estate.build_cost(opener, tile, kind)?;
        let stock_at_open = estate.stock(kind);
        if !(1..=2).contains(&stock_at_open) { return Err("INVALID_PHASE"); }
        Ok(Self { id, opener, kind, stock_at_open, opened_at: now, deadline: now.saturating_add(10_000),
            requests: vec![(seq,opener,tile)], order: order.to_vec(), eligible: eligible.to_vec(),
            responded: [opener].into_iter().collect(), last_seq: seq })
    }

    pub fn respond(&mut self, seat:Seat, tile:Option<TileId>, seq:u64, now:u64, estate:&Estate) -> DealResult<()> {
        if now >= self.deadline { return Err("DEADLINE_EXPIRED"); }
        if !self.eligible.contains(&seat) || self.responded.contains(&seat) || seq <= self.last_seq {
            return Err("ACTION_NOT_ALLOWED");
        }
        if let Some(tile) = tile {
            estate.build_cost(seat, tile, self.kind)?;
            self.requests.push((seq,seat,tile));
        }
        self.last_seq = seq;
        self.responded.insert(seat);
        Ok(())
    }

    pub fn ready(&self, now:u64) -> bool {
        now >= self.deadline || self.eligible.iter().all(|s| self.responded.contains(s))
    }

    pub fn close(self, auction_id:u64, now:u64, estate:&mut Estate) -> DealResult<Option<BuildingSale>> {
        if !self.ready(now) { return Err("INVALID_PHASE"); }
        let valid:Vec<_> = self.requests.iter().copied()
            .filter(|&(_,s,t)| estate.build_cost(s,t,self.kind).is_ok()).collect();
        let units = self.stock_at_open.min(estate.stock(self.kind));
        if valid.len() <= usize::from(units) {
            let mut pending = estate.clone();
            for (_,s,t) in valid {
                let cost = pending.build_cost(s,t,self.kind)?;
                pending.build(s,t,self.kind,cost)?;
            }
            *estate = pending;
            return Ok(None);
        }
        if units == 0 { return Ok(None); }
        let targets:BTreeMap<_,_> = valid.into_iter().map(|(_,s,t)|(s,t)).collect();
        let auction = Auction::new(auction_id, Lot::Building{kind:self.kind,targets:targets.clone()},
            self.opener,&self.order,&targets.keys().copied().collect::<Vec<_>>(),now);
        Ok(Some(BuildingSale{auction, remaining:units, targets, kind:self.kind,
            opener:self.opener, order:self.order}))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BuildingSale {
    pub auction: Auction,
    remaining: u8,
    targets: BTreeMap<Seat,TileId>,
    kind: BuildKind,
    opener: Seat,
    order: Vec<Seat>,
}

impl BuildingSale {
    pub fn advance(mut self, next_id:u64, now:u64, estate:&mut Estate) -> DealResult<Option<Self>> {
        let winner = self.auction.settle(estate)?;
        if let Some(seat) = winner { self.targets.remove(&seat); }
        self.remaining -= 1;
        if self.auction.highest.is_none() || self.remaining == 0 { return Ok(None); }
        self.targets.retain(|&s,t| estate.build_cost(s,*t,self.kind).is_ok());
        if self.targets.is_empty() { return Ok(None); }
        self.auction = Auction::new(next_id, Lot::Building{kind:self.kind,targets:self.targets.clone()},
            self.opener,&self.order,&self.targets.keys().copied().collect::<Vec<_>>(),now);
        Ok(Some(self))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TradeScope {
    Normal { turn_id:u64, active:Seat },
    Rescue { debt_id:u64, debtor:Seat, deadline:u64 },
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct TradeSide {
    pub cash: Money,
    pub titles: Vec<TileId>,
    pub cards: Vec<String>,
    pub mortgages: BTreeMap<TileId,MortgageChoice>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct TradeTerms { pub offer:TradeSide, pub request:TradeSide }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Proposal {
    pub id:u64,
    pub root_id:u64,
    pub parent_id:Option<u64>,
    pub scope:TradeScope,
    pub from:Seat,
    pub to:Seat,
    pub terms:TradeTerms,
    pub deadline:u64,
}

impl Proposal {
    fn validate_side(side:&TradeSide, seat:Seat, estate:&Estate, turn:&TurnState) -> DealResult<Money> {
        let cash = *estate.cash.get(seat).ok_or("INVALID_TARGET")?;
        if side.cash < 0 { return Err("INVALID_TARGET"); }
        if cash < side.cash { return Err("INSUFFICIENT_FUNDS"); }
        let mut fee:Money = 0;
        let mut seen = BTreeSet::new();
        for &tile in &side.titles {
            if !seen.insert(tile) { return Err("INVALID_TARGET"); }
            estate.validate_title_transfer(seat,tile)?;
            let choice = side.mortgages.get(&tile);
            if estate.titles[tile].mortgaged != choice.is_some() { return Err("INVALID_TARGET"); }
            if let Some(&choice) = choice {
                fee = fee.checked_add(estate.mortgage_fee(tile,choice)?).ok_or("INVALID_TARGET")?;
            }
        }
        if side.mortgages.keys().any(|t| !seen.contains(t)) { return Err("INVALID_TARGET"); }
        let held = turn.held_cards(seat);
        let mut seen_cards = BTreeSet::new();
        if side.cards.iter().any(|id| !seen_cards.insert(id) || !held.contains(id)) {
            return Err("INVALID_TARGET");
        }
        Ok(fee)
    }

    fn balances(&self, eligible:&[Seat], estate:&Estate, turn:&TurnState) -> DealResult<(Money,Money)> {
        if self.from == self.to || !eligible.contains(&self.from) || !eligible.contains(&self.to) {
            return Err("INVALID_TARGET");
        }
        let a = &self.terms.offer;
        let b = &self.terms.request;
        if [a,b].iter().all(|s| s.cash==0 && s.titles.is_empty() && s.cards.is_empty()) { return Err("INVALID_TARGET"); }
        let fee_b = Self::validate_side(a,self.from,estate,turn)?;
        let fee_a = Self::validate_side(b,self.to,estate,turn)?;
        for (seat,out,incoming,fee) in [(self.from,a.cash,b.cash,fee_a),(self.to,b.cash,a.cash,fee_b)] {
            let balance = (estate.cash[seat]-out).checked_add(incoming)
                .and_then(|v| v.checked_sub(fee)).ok_or("INVALID_TARGET")?;
            if balance < 0 { return Err("INSUFFICIENT_FUNDS"); }
            if matches!(self.scope, TradeScope::Rescue{debtor,..} if debtor == seat) && balance <= estate.cash[seat] {
                return Err("ACTION_NOT_ALLOWED");
            }
        }
        Ok((fee_a,fee_b))
    }

    fn commit(&self, eligible:&[Seat], estate:&mut Estate, turn:&mut TurnState) -> DealResult<()> {
        let (fee_a,fee_b) = self.balances(eligible,estate,turn)?;
        let mut assets = estate.clone();
        let mut cards = turn.clone();
        let net = self.terms.offer.cash - self.terms.request.cash;
        let (payer,payee) = if net >= 0 {(self.from,self.to)} else {(self.to,self.from)};
        if net != 0 {
            assets.transfer(Account::Player(payer),Account::Player(payee),net.abs(),"TRADE")?;
        }
        for (from,to,side,fee) in [(self.from,self.to,&self.terms.offer,fee_a),(self.to,self.from,&self.terms.request,fee_b)] {
            if fee > 0 { assets.transfer(Account::Player(from),Account::Bank,fee,"MORTGAGE_TRANSFER")?; }
            for &t in &side.titles {
                let choice = side.mortgages.get(&t).copied().unwrap_or(MortgageChoice::Keep);
                assets.transfer_title(from,to,t,choice)?;
            }
            for id in &side.cards {
                cards.transfer_card(id,from,Some(to)).map_err(|_| "INVALID_TARGET")?;
            }
        }
        *estate = assets;
        *turn = cards;
        Ok(())
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct TradeBook {
    pub active:Option<Proposal>,
    normal:Option<(u64,u8)>,
    rescue:Option<(u64,u8)>,
    last_id:Option<u64>,
}

impl TradeBook {
    fn publish(&mut self, p:Proposal, eligible:&[Seat], estate:&Estate, turn:&TurnState) -> DealResult<()> {
        if self.last_id.is_some_and(|id| p.id <= id) { return Err("INVALID_TARGET"); }
        let (quota,key,max) = match p.scope {
            TradeScope::Normal{turn_id,..} => (&mut self.normal,turn_id,3),
            TradeScope::Rescue{debt_id,..} => (&mut self.rescue,debt_id,2),
        };
        let used = quota.filter(|(k,_)| *k == key).map_or(0,|(_,n)| n);
        if used >= max { return Err("ACTION_NOT_ALLOWED"); }
        p.balances(eligible,estate,turn)?;
        *quota = Some((key,used+1));
        self.last_id = Some(p.id);
        self.active = Some(p);
        Ok(())
    }

    pub fn offer(&mut self,id:u64,scope:TradeScope,from:Seat,to:Seat,terms:TradeTerms,now:u64,
        eligible:&[Seat],estate:&Estate,turn:&TurnState) -> DealResult<()> {
        if self.active.is_some() { return Err("INVALID_PHASE"); }
        let (opener,deadline) = match scope {
            TradeScope::Normal{active,..} => (active,now.saturating_add(30_000)),
            TradeScope::Rescue{debtor,deadline,..} => (debtor,deadline.min(now.saturating_add(30_000))),
        };
        if from != opener { return Err("NOT_YOUR_TURN"); }
        if now >= deadline { return Err("TRADE_EXPIRED"); }
        self.publish(Proposal{id,root_id:id,parent_id:None,scope,from,to,terms,deadline},eligible,estate,turn)
    }

    fn proposal(&self,id:u64,now:u64) -> DealResult<&Proposal> {
        let p = self.active.as_ref().filter(|p| p.id == id).ok_or("INVALID_TARGET")?;
        if now >= p.deadline { return Err("TRADE_EXPIRED"); }
        Ok(p)
    }

    pub fn counter(&mut self, old:u64,id:u64,actor:Seat,terms:TradeTerms,now:u64,eligible:&[Seat],
        estate:&Estate,turn:&TurnState) -> DealResult<()> {
        let p = self.proposal(old,now)?;
        if actor != p.to { return Err("NOT_YOUR_TURN"); }
        self.publish(Proposal{id,root_id:p.root_id,parent_id:Some(old),scope:p.scope,from:p.to,to:p.from,
            terms,deadline:p.deadline},eligible,estate,turn)
    }

    pub fn accept(&mut self,id:u64,actor:Seat,now:u64,eligible:&[Seat],estate:&mut Estate,
        turn:&mut TurnState) -> DealResult<()> {
        let p = self.proposal(id,now)?;
        if actor != p.to { return Err("NOT_YOUR_TURN"); }
        p.commit(eligible,estate,turn)?;
        self.active = None;
        Ok(())
    }

    pub fn reject(&mut self,id:u64,actor:Seat,now:u64) -> DealResult<()> {
        if self.proposal(id,now)?.to != actor { return Err("NOT_YOUR_TURN"); }
        self.active = None;
        Ok(())
    }

    pub fn cancel(&mut self,id:u64,actor:Seat,now:u64) -> DealResult<()> {
        if self.proposal(id,now)?.from != actor { return Err("NOT_YOUR_TURN"); }
        self.active = None;
        Ok(())
    }

    pub fn timeout(&mut self,now:u64) -> DealResult<()> {
        if !self.active.as_ref().is_some_and(|p| now >= p.deadline) { return Err("INVALID_PHASE"); }
        self.active = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::rng::GameRng;

    const ORDER: [Seat; 3] = [2, 0, 1];

    fn players() -> (Estate, TurnState) {
        (Estate::new(3).unwrap(), TurnState::new(ORDER.to_vec(),&mut GameRng::new([7;32]),false,false).unwrap())
    }

    #[test]
    fn auction_rotates_in_match_order_and_charges_the_final_bid_once() {
        let mut estate = Estate::new(3).unwrap();
        let order = [1,0,2];
        let mut a = Auction::property(10,1,1,&order,&order,0);
        assert_eq!(a.current(),Some(0));
        a.bid(0,1,5,&estate).unwrap();
        assert!(a.bid(2,1,6,&estate).is_err());
        a.pass(2,7).unwrap();
        a.bid(1,80,8,&estate).unwrap();
        a.pass(0,9).unwrap();
        assert_eq!(a.settle(&mut estate),Ok(Some(1)));
        assert_eq!(estate.cash[1],1420);
        assert_eq!(estate.titles[1].owner,Some(1));
        assert!(a.settle(&mut estate).is_err());
    }

    #[test]
    fn sole_bidder_can_pass_and_total_deadline_preserves_high_bid() {
        let mut e = Estate::new(3).unwrap();
        let mut solo = Auction::property(1,1,0,&ORDER,&[2],100);
        assert_eq!(solo.current(),Some(2));
        assert!(solo.bid(2,1,10100,&e).is_err());
        solo.timeout(10100).unwrap();
        assert_eq!(solo.settle(&mut e),Ok(None));
        assert!(e.titles[1].owner.is_none());
        let mut a = Auction::property(2,3,1,&ORDER,&ORDER,0);
        for i in 1..=9 {
            a.bid(a.current().unwrap(),i,i as u64*9000,&e).unwrap();
        }
        assert_eq!(a.deadline(),90000);
        let top=a.highest.unwrap();
        a.timeout(90000).unwrap();
        assert_eq!(a.settle(&mut e),Ok(Some(top.0)));
        assert_eq!(e.cash[top.0],1491);
    }

    fn low_stock() -> Estate {
        let mut e = Estate::new(3).unwrap();
        for (seat,group) in [(0,&[1,3][..]),(1,&[6,8,9][..]),(2,&[11,13,14][..])] {
            for &tile in group { e.buy(seat,tile,1).unwrap(); }
        }
        // Thirty houses on other streets leave two in the bank.
        for tile in [16,18,19,21,23,24,26,27] {
            e.titles[tile].owner=Some(1);
            e.titles[tile].level=if tile >= 26 {3} else {4};
        }
        e.titles[29].owner=Some(1);
        e.titles[29].level=2;
        e.titles[26].level=2;
        e.titles[27].level=2;
        e.houses=2;
        e
    }

    #[test]
    fn scarce_stock_is_auctioned_by_unit_in_turn_order_with_one_win_each() {
        let mut e = low_stock();
        let order=[0,2,1];
        let mut w=BuildWindow::open(1,0,1,BuildKind::House,&order,&order,3,0,&e).unwrap();
        w.respond(1,Some(6),4,1,&e).unwrap();
        assert!(w.respond(1,None,5,1,&e).is_err());
        w.respond(2,Some(11),5,1,&e).unwrap();
        let mut sale=w.close(2,2,&mut e).unwrap().unwrap();
        assert_eq!(sale.auction.current(),Some(2));
        assert!(sale.auction.bid(2,50,3,&e).is_err());
        sale.auction.bid(2,110,3,&e).unwrap();
        sale.auction.pass(1,4).unwrap();
        sale.auction.pass(0,4).unwrap();
        let mut second=sale.advance(3,5,&mut e).unwrap().unwrap();
        assert_eq!(e.titles[11].level,1);
        assert_eq!(second.auction.current(),Some(1));
        second.auction.bid(1,50,6,&e).unwrap();
        second.auction.pass(0,7).unwrap();
        assert!(second.advance(4,8,&mut e).unwrap().is_none());
        assert_eq!(e.houses,0);
        assert_eq!(e.titles[6].level,1);
        assert_eq!(e.cash[2],1387);
    }

    #[test]
    fn late_stock_request_is_rejected_and_normal_price_applies_at_deadline() {
        let mut e=low_stock();
        let mut w=BuildWindow::open(1,2,11,BuildKind::House,&ORDER,&ORDER,1,20,&e).unwrap();
        w.respond(1,Some(6),2,21,&e).unwrap();
        assert!(w.respond(0,Some(1),3,10020,&e).is_err());
        let frozen=serde_json::to_vec(&w).unwrap();
        let recovered:BuildWindow=serde_json::from_slice(&frozen).unwrap();
        assert!(recovered.close(2,10020,&mut e).unwrap().is_none());
        assert_eq!(e.cash,[1498,1447,1397]);
    }

    fn payment(offer:Money,request:Money) -> TradeTerms {
        TradeTerms { offer:TradeSide{cash:offer,..Default::default()},request:TradeSide{cash:request,..Default::default()} }
    }

    #[test]
    fn counters_share_quota_and_deadline_and_reject_old_ids() {
        let (mut e,mut t)=players();
        let scope=TradeScope::Normal{turn_id:1,active:2};
        let mut book=TradeBook::default();
        book.offer(10,scope,2,1,payment(5,0),10,&ORDER,&e,&t).unwrap();
        book.counter(10,11,1,payment(0,3),20,&ORDER,&e,&t).unwrap();
        assert!(book.counter(10,12,1,payment(0,4),21,&ORDER,&e,&t).is_err());
        book.counter(11,12,2,payment(4,0),29_000,&ORDER,&e,&t).unwrap();
        assert!(book.counter(12,13,1,payment(0,4),29_001,&ORDER,&e,&t).is_err());
        let p=book.active.as_ref().unwrap();
        assert_eq!((p.root_id,p.parent_id,p.deadline),(10,Some(11),30010));
        book.accept(12,1,30009,&ORDER,&mut e,&mut t).unwrap();
        assert!(book.accept(12,1,30009,&ORDER,&mut e,&mut t).is_err());
        assert_eq!(e.cash,[1500,1504,1496]);
        assert!(book.offer(13,scope,2,1,payment(5,0),31_000,&ORDER,&e,&t).is_err());
    }

    #[test]
    fn rescue_deadline_and_debtor_net_gain_survive_counter() {
        let (e,t)=players();
        let mut b=TradeBook::default();
        let scope=TradeScope::Rescue{debt_id:2,debtor:0,deadline:2200};
        assert!(b.offer(1,scope,0,2,payment(9,0),100,&ORDER,&e,&t).is_err());
        b.offer(1,scope,0,2,payment(0,9),100,&ORDER,&e,&t).unwrap();
        assert!(b.counter(1,2,2,payment(0,8),200,&ORDER,&e,&t).is_err());
        b.counter(1,2,2,payment(8,0),200,&ORDER,&e,&t).unwrap();
        assert!(b.counter(2,3,0,payment(0,9),300,&ORDER,&e,&t).is_err());
        assert!(b.reject(2,0,2200).is_err());
        b.timeout(2200).unwrap();
        assert!(b.active.is_none());
    }

    #[test]
    fn accept_revalidates_mortgage_fees_and_ownership_without_partial_payment() {
        let (mut e,mut t)=players();
        let mut b=TradeBook::default();
        e.buy(0,1,60).unwrap();
        e.mortgage(0,1).unwrap();
        let mut terms=payment(0,100);
        terms.offer.titles.push(1);
        terms.offer.mortgages.insert(1,MortgageChoice::Redeem);
        b.offer(1,TradeScope::Normal{turn_id:2,active:0},0,1,terms,0,&ORDER,&e,&t).unwrap();
        e.cash[1]=132;
        let before=serde_json::to_vec(&e).unwrap();
        assert!(b.accept(1,1,20,&ORDER,&mut e,&mut t).is_err());
        assert_eq!(serde_json::to_vec(&e).unwrap(),before);
        e.cash[1]=133;
        b.accept(1,1,21,&ORDER,&mut e,&mut t).unwrap();
        assert_eq!(e.cash,[1570,0,1500]);
        assert_eq!(e.titles[1].owner,Some(1));
        assert!(!e.titles[1].mortgaged);
    }
}
