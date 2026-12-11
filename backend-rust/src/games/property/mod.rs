//! Meja Properti domain. State and checkpoints are server-only and contain the private RNG.
#![allow(dead_code)]
pub mod adapter;
pub mod bot;
pub mod deals;
pub mod dto;
pub mod estate;
pub mod guard;
pub mod rng;
pub mod store;
pub mod turn;

use deals::*;
use estate::*;
use rng::GameRng;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use turn::{PaymentKind, TurnPhase, TurnRequest, TurnState};

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Serialize, Deserialize)]
pub enum Action {
    Roll, EndTurn, JailPay, JailCard(String), JailRoll, Buy, Decline,
    Bid(Money), Pass, Build(TileId, BuildKind), BuildResponse(Option<TileId>),
    Sell(TileId), Liquidate(TileId), Mortgage(TileId), Redeem(TileId),
    Offer(Seat, TradeTerms), Counter(TradeTerms), Accept, Reject, Cancel,
    Inherit(MortgageChoice), Surrender,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Command {
    pub action_id: String,
    pub revision: u64,
    pub turn_id: u64,
    pub decision_id: Option<u64>,
    pub action: Action,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Receipt {
    pub revision: u64,
    pub decision_id: Option<u64>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Obligation {
    debtor: Seat,
    creditor: Account,
    amount: Money,
    reason: String,
}

#[derive(Clone, Serialize, Deserialize)]
enum Work {
    Resume,
    Pay(Obligation),
    BankAuction(TileId, Seat),
    Inherit { seat: Seat, tiles: Vec<TileId>, fee: Money },
    Forfeit(Seat),
}

#[derive(Clone, Serialize, Deserialize)]
enum Decision {
    Buy(Seat, TileId),
    Auction(Auction),
    Build(BuildWindow),
    BuildingSale(BuildingSale),
    Debt(Obligation),
    Inherit { seat: Seat, tile: TileId, rest: Vec<TileId>, fee: Money },
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Match {
    pub estate: Estate,
    pub turn: TurnState,
    rng: GameRng,
    pub solvent: Vec<bool>,
    pub revision: u64,
    pub deadline: u64,
    last_time: u64,
    serial: u64,
    pub decision_id: Option<u64>,
    decision: Option<Decision>,
    work: Vec<Work>,
    trades: TradeBook,
    saved_trade_time: Option<u64>,
    saved_build_time: Option<u64>,
    eliminated: Vec<Seat>,
    write_offs: Vec<(Seat,Account,Money,String)>,
    pub result: Option<Vec<Seat>>,
    receipts: BTreeMap<Seat, BTreeMap<String,(Vec<u8>,Receipt)>>,
}

impl Match {
    pub fn new(seats: usize, seed: [u8;32], jackpot: bool, bonus_start: bool, now:u64)->Result<Self> {
        if !(2..=6).contains(&seats) {return Err("INVALID_SEATS");}
        let mut rng=GameRng::new(seed);
        let order=rng.turn_order(seats);
        let turn=TurnState::new(order,&mut rng,bonus_start,jackpot).map_err(|_|"INVALID_ORDER")?;
        Ok(Self { estate:Estate::new(seats)?,turn,rng,solvent:vec![true;seats],revision:0,
            deadline: now.checked_add(30_000).ok_or("TIME_OVERFLOW")?,last_time:now,serial:0,
            decision_id:None,decision:None,work:vec![],trades:TradeBook::default(),
            saved_trade_time:None,saved_build_time:None,eliminated:vec![],write_offs:vec![],result:None,receipts:BTreeMap::new() })
    }
    fn id(&mut self)->u64 { self.serial+=1;self.serial }
    pub fn rng_commitment_hex(&self) -> Option<String> {
        let bytes = self.rng.commitment();
        let mut s = String::with_capacity(bytes.len() * 2);
        for b in bytes {
            s.push_str(&format!("{b:02x}"));
        }
        Some(s)
    }
    fn eligible(&self)->Vec<Seat> {
        self.turn.turn_order.iter().copied().filter(|&s|self.solvent[s]).collect()
    }
    fn open(&mut self,d:Decision,id:u64,deadline:u64) {
        self.decision=Some(d);self.decision_id=Some(id);self.deadline=deadline;
    }
    fn clear(&mut self) {self.decision=None;self.decision_id=None;}
    pub fn pending_id(&self)->Option<u64> {
        self.trades.active.as_ref().map(|p|p.id).or(self.decision_id)
    }
    pub fn submit(&mut self,seat:Seat,cmd:Command,now:u64)->Result<Receipt> {
        if seat>=self.solvent.len() || cmd.action_id.is_empty() || cmd.action_id.len()>64 {return Err("INVALID_ACTION");}
        let fingerprint=serde_json::to_vec(&cmd).map_err(|_|"INVALID_ACTION")?;
        if let Some((prior,r))=self.receipts.get(&seat).and_then(|r|r.get(&cmd.action_id)) {
            return if *prior==fingerprint {Ok(r.clone())} else {Err("ACTION_ID_CONFLICT")};
        }
        if now<self.last_time || now>u64::MAX-100_000 {return Err("INVALID_TIME");}
        if self.result.is_some() || matches!(self.turn.phase,TurnPhase::Frozen) {return Err("MATCH_CLOSED");}
        if !self.solvent[seat] {return Err("ELIMINATED");}
        if now>=self.deadline {return Err("DEADLINE_EXPIRED");}
        if cmd.turn_id!=self.turn.turn_id {return Err("STALE_TURN");}
        let response=matches!(cmd.action,Action::Bid(_)|Action::Pass|Action::BuildResponse(_)|Action::Counter(_)|Action::Accept|Action::Reject|Action::Cancel);
        if response && (cmd.decision_id.is_none() || cmd.decision_id!=self.pending_id()) {return Err("STALE_DECISION");}
        if cmd.revision>self.revision || (cmd.revision!=self.revision && !response) {return Err("STALE_STATE");}
        let mut next=self.clone();
        next.act(seat,cmd.action,now)?;
        next.estate.validate()?;
        next.last_time=now;
        next.revision+=1;
        let receipt=Receipt{revision:next.revision,decision_id:next.pending_id()};
        next.receipts.entry(seat).or_default().insert(cmd.action_id,(fingerprint,receipt.clone()));
        *self=next;
        Ok(receipt)
    }

    fn act(&mut self,seat:Seat,action:Action,now:u64)->Result<()> {
        let eligible=self.eligible();
        if let Some(p)=self.trades.active.as_ref() {
            let id=p.id;
            match action {
                Action::Accept=>self.trades.accept(id,seat,now,&eligible,&mut self.estate,&mut self.turn)?,
                Action::Reject=>self.trades.reject(id,seat,now)?,
                Action::Cancel=>self.trades.cancel(id,seat,now)?,
                Action::Counter(terms)=>{
                    let new_id=self.id();
                    self.trades.counter(id,new_id,seat,terms,now,&eligible,&self.estate,&self.turn)?;
                    return Ok(())
                }
                _=>return Err("TRADE_PENDING"),
            }
            return self.after_trade(now);
        }
        if let Action::Offer(to,terms)=action {
            let scope=match &self.decision {
                Some(Decision::Debt(d)) if d.debtor==seat=>TradeScope::Rescue{
                    debt_id:self.decision_id.unwrap(),debtor:seat,deadline:self.deadline},
                None if self.can_manage(seat)=>TradeScope::Normal{turn_id:self.turn.turn_id,active:seat},
                _=>return Err("INVALID_PHASE"),
            };
            let id=self.id();
            self.trades.offer(id,scope,seat,to,terms,now,&eligible,&self.estate,&self.turn)?;
            self.saved_trade_time=Some(if self.decision.is_some(){self.deadline}else{self.deadline-now});
            self.deadline=self.trades.active.as_ref().unwrap().deadline;
            return Ok(());
        }
        if let Some(decision)=self.decision.take() {
            match decision {
                Decision::Buy(owner,tile) if seat==owner=>match action {
                    Action::Buy=>{self.estate.buy(seat,tile,BOARD[tile].price)?;self.clear();self.drive(now)},
                    Action::Decline=>{self.clear();self.work.push(Work::BankAuction(tile,seat));self.drive(now)},
                    _=>Err("INVALID_PHASE"),
                },
                Decision::Auction(mut a)=>{
                    match action {Action::Bid(v)=>a.bid(seat,v,now,&self.estate)?,Action::Pass=>a.pass(seat,now)?,_=>return Err("INVALID_PHASE")}
                    self.auction_progress(a,now)
                }
                Decision::Build(mut window)=>{
                    let Action::BuildResponse(tile)=action else{return Err("INVALID_PHASE")};
                    let seq=self.id();
                    window.respond(seat,tile,seq,now,&self.estate)?;
                    self.build_progress(window,now)
                }
                Decision::BuildingSale(mut sale)=>{
                    match action {Action::Bid(v)=>sale.auction.bid(seat,v,now,&self.estate)?,Action::Pass=>sale.auction.pass(seat,now)?,_=>return Err("INVALID_PHASE")}
                    self.sale_progress(sale,now)
                }
                Decision::Debt(d) if d.debtor==seat=>{
                    match action {
                        Action::Sell(t)=>{self.estate.sell(seat,t)?;}
                        Action::Liquidate(t)=>{self.estate.liquidate_group(seat,t)?;}
                        Action::Mortgage(t)=>{self.estate.mortgage(seat,t)?;}
                        Action::Surrender=>return self.liquidate_debt(d,true,now),
                        _=>return Err("INVALID_PHASE"),
                    }
                    self.check_debt(d,now)
                }
                Decision::Inherit{seat:owner,tile,rest,fee} if seat==owner=>{
                    let Action::Inherit(choice)=action else{return Err("INVALID_PHASE")};
                    self.inherit_choice(owner,tile,rest,fee,choice,now)
                }
                _=>Err("NOT_YOUR_TURN")
            }
        } else {
            if seat!=self.turn.active {return Err("NOT_YOUR_TURN");}
            match action {
                Action::Roll=>{
                    if matches!(self.turn.phase,TurnPhase::PostResolve) && self.turn.extra_roll {
                        self.turn.end_turn(&self.solvent).map_err(|_|"INVALID_PHASE")?;
                    }
                    self.turn.roll(&mut self.rng).map_err(|_|"INVALID_PHASE")?;
                }
                Action::EndTurn=>{
                    if self.turn.extra_roll {return Err("EXTRA_ROLL_REQUIRED");}
                    self.turn.end_turn(&self.solvent).map_err(|_|"INVALID_PHASE")?;
                }
                Action::JailPay=>self.turn.jail_pay().map_err(|_|"INVALID_PHASE")?,
                Action::JailRoll=>self.turn.jail_try(&mut self.rng).map_err(|_|"INVALID_PHASE")?,
                Action::JailCard(ref id)=>self.turn.jail_card(id).map_err(|_|"INVALID_PHASE")?,
                Action::Surrender=>self.work.push(Work::Forfeit(seat)),
                other if self.can_manage(seat)=>return self.manage(seat,other,now),
                _=>return Err("INVALID_PHASE"),
            }
            self.drive(now)
        }
    }
    fn can_manage(&self,s:Seat)->bool {s==self.turn.active && matches!(self.turn.phase,TurnPhase::PreRoll|TurnPhase::PostResolve)}
    fn after_trade(&mut self,now:u64)->Result<()> {
        let saved=self.saved_trade_time.take().ok_or("INVALID_CONTINUATION")?;
        if let Some(Decision::Debt(d))=self.decision.take(){
            self.deadline=saved;
            self.check_debt(d,now)
        }else{self.deadline=now+saved;Ok(())}
    }
    fn check_debt(&mut self,d:Obligation,now:u64)->Result<()> {
        if self.estate.cash[d.debtor]<d.amount {self.decision=Some(Decision::Debt(d));return Ok(());}
        self.estate.transfer(Account::Player(d.debtor),d.creditor,d.amount,&d.reason)?;
        self.clear();self.drive(now)
    }
    fn auction_progress(&mut self,mut a:Auction,now:u64)->Result<()> {
        if a.current().is_some() {let id=a.id;let end=a.deadline();self.open(Decision::Auction(a),id,end);Ok(())}
        else {a.settle(&mut self.estate)?;self.clear();self.drive(now)}
    }
    fn build_progress(&mut self,w:BuildWindow,now:u64)->Result<()> {
        if !w.ready(now){let id=w.id;let end=w.deadline;self.open(Decision::Build(w),id,end);return Ok(())}
        let id=self.id();
        if let Some(s)=w.close(id,now,&mut self.estate)?{self.sale_progress(s,now)}
        else{self.finish_build(now)}
    }
    fn sale_progress(&mut self,s:BuildingSale,now:u64)->Result<()> {
        if s.auction.current().is_some(){let id=s.auction.id;let end=s.auction.deadline();self.open(Decision::BuildingSale(s),id,end);return Ok(())}
        let id=self.id();
        if let Some(next)=s.advance(id,now,&mut self.estate)?{self.sale_progress(next,now)}else{self.finish_build(now)}
    }
    fn finish_build(&mut self,now:u64)->Result<()> {
        self.clear();self.deadline=now+self.saved_build_time.take().ok_or("INVALID_CONTINUATION")?;Ok(())
    }
    fn manage(&mut self,s:Seat,a:Action,now:u64)->Result<()> {
        match a {
            Action::Mortgage(t)=>self.estate.mortgage(s,t),
            Action::Redeem(t)=>self.estate.redeem(s,t),
            Action::Liquidate(t)=>self.estate.liquidate_group(s,t),
            Action::Sell(t)=>self.estate.sell(s,t),
            Action::Build(t,k)=>{
                let price=self.estate.build_cost(s,t,k)?;
                if self.estate.stock(k)>2 {return self.estate.build(s,t,k,price)}
                let id=self.id();
                let w=BuildWindow::open(id,s,t,k,&self.turn.turn_order,&self.eligible(),id,now,&self.estate)?;
                self.saved_build_time=Some(self.deadline-now);
                self.build_progress(w,now)
            }
            _=>Err("INVALID_PHASE"),
        }
    }

    fn inherit_choice(&mut self,s:Seat,t:TileId,rest:Vec<TileId>,fee:Money,choice:MortgageChoice,now:u64)->Result<()> {
        let sum=fee.checked_add(self.estate.mortgage_fee(t,choice)?).ok_or("OVERFLOW")?;
        if choice==MortgageChoice::Redeem {self.estate.titles[t].mortgaged=false;}
        self.clear();
        self.work.push(Work::Inherit{seat:s,tiles:rest,fee:sum});
        self.drive(now)
    }

    fn liquidate_debt(&mut self,d:Obligation,surrender:bool,now:u64)->Result<()> {
        self.estate.liquidate_to(d.debtor,d.amount)?;
        if self.estate.cash[d.debtor]>=d.amount {
            self.estate.transfer(Account::Player(d.debtor),d.creditor,d.amount,&d.reason)?;
            if surrender {self.work.push(Work::Forfeit(d.debtor));}
        }else{
            self.write_offs.push((d.debtor,d.creditor,d.amount-self.estate.cash[d.debtor],d.reason));
            self.bankrupt(d.debtor,d.creditor)?;
        }
        self.clear();self.drive(now)
    }

    fn bankrupt(&mut self,seat:Seat,target:Account)->Result<()> {
        let recipient=match target {Account::Player(s)=>Some(s),_=>None};
        let tiles=self.estate.bankrupt_titles(seat,recipient)?;
        let cash=self.estate.cash[seat];
        if cash>0{self.estate.transfer(Account::Player(seat),target,cash,"BANKRUPTCY")?;}
        for card in self.turn.held_cards(seat){
            self.turn.transfer_card(&card,seat,recipient).map_err(|_|"INVALID_CARD_TRANSFER")?;
        }
        self.solvent[seat]=false;
        self.eliminated.push(seat);
        if let Some(s)=recipient{
            let mortgages=tiles.into_iter().filter(|&i|self.estate.titles[i].mortgaged).rev().collect();
            self.work.push(Work::Inherit{seat:s,tiles:mortgages,fee:0});
        }else{
            for t in tiles.into_iter().rev(){self.work.push(Work::BankAuction(t,seat));}
        }
        Ok(())
    }

    fn drive(&mut self,now:u64)->Result<()> {
        loop {
            match self.work.pop() {
                Some(Work::Resume)=>{self.turn.resume().map_err(|_|"INVALID_CONTINUATION")?;continue;}
                Some(Work::Pay(d))=>{
                    if self.estate.cash[d.debtor]<d.amount {
                        let id=self.id();self.open(Decision::Debt(d),id,now+60_000);return Ok(());
                    }
                    self.estate.transfer(Account::Player(d.debtor),d.creditor,d.amount,&d.reason)?;
                    continue;
                }
                Some(Work::BankAuction(tile,after))=>{
                    let seats=self.eligible();
                    if seats.is_empty(){continue}
                    let id=self.id();
                    let a=Auction::property(id,tile,after,&self.turn.turn_order,&seats,now);
                    return self.auction_progress(a,now)
                }
                Some(Work::Inherit{seat,mut tiles,fee})=>{
                    if let Some(tile)=tiles.pop(){
                        let id=self.id();self.open(Decision::Inherit{seat,tile,rest:tiles,fee},id,now+20_000);return Ok(());
                    }
                    if fee>0{self.work.push(Work::Pay(Obligation{debtor:seat,creditor:Account::Bank,amount:fee,reason:"INHERITANCE".into()}));}
                    continue;
                }
                Some(Work::Forfeit(s))=>{self.bankrupt(s,Account::Bank)?;continue;}
                None=>{}
            }
            let request=self.turn.drive(&self.estate,&self.solvent,&mut self.rng).map_err(|_|"INVALID_RESOLUTION")?;
            if let Some(request)=request {
                self.work.push(Work::Resume);
                match request {
                    TurnRequest::Buy{seat,tile}=>{
                        if self.estate.cash[seat]<BOARD[tile].price {self.work.push(Work::BankAuction(tile,seat));continue;}
                        let id=self.id();self.open(Decision::Buy(seat,tile),id,now+20_000);return Ok(());
                    }
                    TurnRequest::Pay{from,to,amount,kind}=>{
                        let target=to.map(Account::Player).unwrap_or_else(||{
                            if self.turn.jackpot && matches!(kind,PaymentKind::Tax|PaymentKind::Fine){Account::Pot}else{Account::Bank}
                        });
                        if let Some(s)=from {self.work.push(Work::Pay(Obligation{debtor:s,creditor:target,amount,reason:format!("{kind:?}")}));}
                        else{self.estate.transfer(Account::Bank,target,amount,&format!("{kind:?}"))?;}
                    }
                    TurnRequest::Jackpot{seat}=>{
                        if self.estate.pot>0{self.estate.transfer(Account::Pot,Account::Player(seat),self.estate.pot,"JACKPOT")?;}
                    }
                }
                continue;
            }
            if self.turn.phase==TurnPhase::Frozen{return Ok(());}
            let mut live=self.eligible();
            if live.len()<=1 {
                live.extend(self.eliminated.iter().rev());
                self.result=Some(live);
                return Ok(());
            }
            if self.turn.phase==TurnPhase::EndTurn || !self.solvent[self.turn.active]{
                self.turn.end_turn(&self.solvent).map_err(|_|"INVALID_CONTINUATION")?;
            }
            self.deadline=now+if self.turn.phase==TurnPhase::JailDecision{20_000}else{30_000};
            return Ok(());
        }
    }

    /// Advance one expired decision. Replaying the same timestamp cannot repeat its commit.
    pub fn timeout(&mut self,now:u64)->Result<bool>{
        if now<self.deadline || self.result.is_some() || self.turn.phase==TurnPhase::Frozen {return Ok(false);}
        if now>u64::MAX-100_000{return Err("INVALID_TIME")}
        let mut next=self.clone();
        next.expire(now)?;
        next.estate.validate()?;
        next.revision+=1;
        next.last_time=now;
        *self=next;
        Ok(true)
    }
    fn expire(&mut self,now:u64)->Result<()> {
        if self.trades.active.is_some(){
            self.trades.timeout(now)?;
            self.after_trade(now)?;
            if now<self.deadline{return Ok(());}
        }
        match self.decision.take() {
            Some(Decision::Debt(d))=>self.liquidate_debt(d,false,now),
            Some(Decision::Buy(s,t))=>{self.clear();self.work.push(Work::BankAuction(t,s));self.drive(now)}
            Some(Decision::Auction(mut a))=>{a.timeout(now)?;self.auction_progress(a,now)}
            Some(Decision::Build(w))=>self.build_progress(w,now),
            Some(Decision::BuildingSale(mut s))=>{s.auction.timeout(now)?;self.sale_progress(s,now)}
            Some(Decision::Inherit{seat,tile,rest,fee})=>self.inherit_choice(seat,tile,rest,fee,MortgageChoice::Keep,now),
            None=>{
                let action=match self.turn.phase {
                    TurnPhase::PreRoll=>Action::Roll,
                    TurnPhase::PostResolve if self.turn.extra_roll=>Action::Roll,
                    TurnPhase::PostResolve=>Action::EndTurn,
                    TurnPhase::JailDecision=>Action::JailRoll,
                    _=>return Err("INVALID_TIMEOUT"),
                };
                self.act(self.turn.active,action,now)
            }
        }
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod integration_tests;
#[cfg(test)]
mod bot_tests;

