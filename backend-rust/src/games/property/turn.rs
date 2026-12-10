use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use super::estate::{BOARD, Estate, RentContext, TileKind};
use super::rng::GameRng;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TurnPhase {
    PreRoll,
    JailDecision,
    Resolving,
    PostResolve,
    EndTurn,
    Frozen,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Pawn {
    pub position: u8,
    pub jailed: bool,
    pub attempts: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PaymentKind {
    Salary,
    Tax,
    Fine,
    Rent,
    Card,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TurnRequest {
    Buy {
        seat: usize,
        tile: usize,
    },
    Pay {
        from: Option<usize>,
        to: Option<usize>,
        amount: i64,
        kind: PaymentKind,
    },
    Jackpot {
        seat: usize,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
enum Rent {
    Ordinary,
    Train,
    Utility,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum Deck {
    Chance,
    Community,
}

impl Deck {
    fn index(self) -> usize {
        match self {
            Self::Chance => 0,
            Self::Community => 1,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Card {
    deck: Deck,
    number: u8,
}

impl Card {
    fn id(self) -> String {
        let prefix = if self.deck == Deck::Chance { 'K' } else { 'D' };
        format!("{prefix}{:02}", self.number)
    }
    fn release(self) -> bool {
        matches!(
            (self.deck, self.number),
            (Deck::Chance, 9) | (Deck::Community, 5)
        )
    }
}

// A return frame owns its drawn card until every child and decision has completed.
#[derive(Debug, Clone, Serialize, Deserialize)]
enum Frame {
    Move(i16, Rent),
    Land(Rent),
    Draw(Deck),
    Pay(TurnRequest),
    Return(Card),
    Free,
    PreRoll,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TurnState {
    pub turn_order: Vec<usize>,
    pub active: usize,
    pub round: u64,
    pub turn_id: u64,
    pub phase: TurnPhase,
    pub pawns: Vec<Pawn>,
    pub dice: Option<[u8; 2]>,
    pub rent_dice: Option<[u8; 2]>,
    pub doubles: u8,
    pub extra_roll: bool,
    pub bonus_start: bool,
    pub jackpot: bool,
    pub revealed: Vec<Option<String>>,
    decks: [VecDeque<Card>; 2],
    held: Vec<Vec<Card>>,
    stack: Vec<Frame>,
    pending: Option<TurnRequest>,
    effects: u8,
}

impl TurnState {
    pub fn new(
        order: Vec<usize>,
        rng: &mut GameRng,
        bonus_start: bool,
        jackpot: bool,
    ) -> Result<Self, String> {
        let count = order.len();
        let mut seats = order.clone();
        seats.sort_unstable();
        if !(2..=6).contains(&count) || seats != (0..count).collect::<Vec<_>>() {
            return Err("invalid turn order".into());
        }
        let decks = [Deck::Chance, Deck::Community].map(|deck| {
            let mut cards: Vec<_> = (1..=16).map(|number| Card { deck, number }).collect();
            rng.shuffle(&mut cards);
            cards.into()
        });
        Ok(Self {
            active: order[0],
            turn_order: order,
            round: 1,
            turn_id: 1,
            phase: TurnPhase::PreRoll,
            pawns: vec![Pawn::default(); count],
            dice: None,
            rent_dice: None,
            doubles: 0,
            extra_roll: false,
            bonus_start,
            jackpot,
            revealed: vec![],
            decks,
            held: vec![vec![]; count],
            stack: vec![],
            pending: None,
            effects: 0,
        })
    }

    fn require(&self, phase: TurnPhase) -> Result<(), String> {
        if self.phase == phase {
            Ok(())
        } else {
            Err("wrong turn phase".into())
        }
    }

    fn begin_resolution(&mut self) {
        self.effects = 0;
        self.revealed.clear();
        self.rent_dice = None;
        self.phase = TurnPhase::Resolving;
    }

    pub fn roll(&mut self, rng: &mut GameRng) -> Result<(), String> {
        self.require(TurnPhase::PreRoll)?;
        self.apply_roll(rng.dice(), false);
        Ok(())
    }

    pub fn jail_try(&mut self, rng: &mut GameRng) -> Result<(), String> {
        self.require(TurnPhase::JailDecision)?;
        self.apply_roll(rng.dice(), true);
        Ok(())
    }

    fn apply_roll(&mut self, dice: [u8; 2], jail: bool) {
        self.begin_resolution();
        self.dice = Some(dice);
        let double = dice[0] == dice[1];
        let movement = Frame::Move(i16::from(dice[0] + dice[1]), Rent::Ordinary);
        self.extra_roll = double && !jail;
        if jail {
            let pawn = &mut self.pawns[self.active];
            if !double && pawn.attempts < 2 {
                pawn.attempts += 1;
                self.phase = TurnPhase::EndTurn;
                return;
            }
            self.stack.push(movement);
            self.stack.push(Frame::Free);
            if !double {
                self.charge(50, PaymentKind::Fine);
            }
        } else {
            self.doubles = if double { self.doubles + 1 } else { 0 };
            if self.doubles == 3 {
                self.imprison();
            } else {
                self.stack.push(movement);
            }
        }
    }

    fn imprison(&mut self) {
        self.pawns[self.active] = Pawn {
            position: 10,
            jailed: true,
            attempts: 0,
        };
        self.extra_roll = false;
        self.doubles = 0;
        self.phase = TurnPhase::EndTurn;
    }

    fn free(&mut self) {
        self.pawns[self.active].jailed = false;
        self.pawns[self.active].attempts = 0;
    }

    pub fn jail_pay(&mut self) -> Result<(), String> {
        self.require(TurnPhase::JailDecision)?;
        self.begin_resolution();
        self.stack.extend([Frame::PreRoll, Frame::Free]);
        self.charge(50, PaymentKind::Fine);
        Ok(())
    }

    pub fn jail_card(&mut self, id: &str) -> Result<(), String> {
        self.require(TurnPhase::JailDecision)?;
        self.transfer_card(id, self.active, None)?;
        self.free();
        self.phase = TurnPhase::PreRoll;
        Ok(())
    }

    pub fn held_cards(&self, seat: usize) -> Vec<String> {
        self.held
            .get(seat)
            .into_iter()
            .flatten()
            .map(|card| card.id())
            .collect()
    }

    pub fn transfer_card(
        &mut self,
        id: &str,
        from: usize,
        to: Option<usize>,
    ) -> Result<(), String> {
        if to.is_some_and(|s| s >= self.held.len() || s == from) {
            return Err("invalid card recipient".into());
        }
        let cards = self.held.get_mut(from).ok_or("invalid card holder")?;
        let index = cards
            .iter()
            .position(|card| card.id() == id)
            .ok_or("card not held")?;
        let card = cards.remove(index);
        if let Some(seat) = to {
            self.held[seat].push(card);
        } else {
            self.decks[card.deck.index()].push_back(card);
        }
        Ok(())
    }

    pub fn end_turn(&mut self, solvent: &[bool]) -> Result<(), String> {
        if solvent.len() != self.turn_order.len() || !solvent.contains(&true) {
            return Err("invalid solvent seats".into());
        }
        if !self.stack.is_empty() || self.pending.is_some() {
            return Err("unresolved effects".into());
        }
        if !matches!(self.phase, TurnPhase::EndTurn | TurnPhase::PostResolve)
            && (solvent[self.active]
                || !matches!(self.phase, TurnPhase::PreRoll | TurnPhase::JailDecision))
        {
            return Err("cannot end turn".into());
        }
        if self.extra_roll && solvent[self.active] {
            self.phase = TurnPhase::PreRoll;
            self.extra_roll = false;
            return Ok(());
        }
        let index = self
            .turn_order
            .iter()
            .position(|&s| s == self.active)
            .ok_or("unknown active seat")?;
        let next = (index + 1..=index + self.turn_order.len())
            .find(|i| solvent[self.turn_order[i % solvent.len()]])
            .ok_or("no solvent seats")?;
        if next >= self.turn_order.len() {
            self.round += 1;
        }
        self.active = self.turn_order[next % solvent.len()];
        self.turn_id += 1;
        self.extra_roll = false;
        self.doubles = 0;
        self.dice = None;
        self.rent_dice = None;
        self.revealed.clear();
        self.phase = if self.pawns[self.active].jailed {
            TurnPhase::JailDecision
        } else {
            TurnPhase::PreRoll
        };
        Ok(())
    }

    pub fn resume(&mut self) -> Result<(), String> {
        self.pending.take().ok_or("no outstanding turn request")?;
        Ok(())
    }

    fn payment(&mut self, from: Option<usize>, to: Option<usize>, amount: i64, kind: PaymentKind) {
        if amount > 0 {
            self.stack.push(Frame::Pay(TurnRequest::Pay {
                from,
                to,
                amount,
                kind,
            }));
        }
    }

    fn charge(&mut self, amount: i64, kind: PaymentKind) {
        self.payment(Some(self.active), None, amount, kind);
    }

    fn advance(&mut self, target: u8, rent: Rent) {
        let delta = (target + 40 - self.pawns[self.active].position) % 40;
        self.stack.push(Frame::Move(
            if delta == 0 { 40 } else { i16::from(delta) },
            rent,
        ));
    }

    fn nearest(&mut self, targets: &[u8], rent: Rent) {
        let pos = self.pawns[self.active].position;
        self.advance(
            targets
                .iter()
                .copied()
                .find(|&t| t > pos)
                .unwrap_or(targets[0]),
            rent,
        );
    }

    fn draw(&mut self, deck: Deck, estate: &Estate, solvent: &[bool]) -> Result<(), String> {
        let card = self.decks[deck.index()]
            .pop_front()
            .ok_or("empty card deck")?;
        self.revealed.push((!card.release()).then(|| card.id()));
        if card.release() {
            self.held[self.active].push(card);
            return Ok(());
        }
        self.stack.push(Frame::Return(card));
        use Deck::{Chance as K, Community as D};
        match (deck, card.number) {
            (K, 1) | (D, 1) => self.advance(0, Rent::Ordinary),
            (K, 2) => self.advance(39, Rent::Ordinary),
            (K, 3) => self.advance(24, Rent::Ordinary),
            (K, 4) => self.advance(11, Rent::Ordinary),
            (K, 5 | 6) => self.nearest(&[5, 15, 25, 35], Rent::Train),
            (K, 7) => self.nearest(&[12, 28], Rent::Utility),
            (K, 8) | (D, 4) => self.payment(None, Some(self.active), 50, PaymentKind::Card),
            (K, 10) => self.stack.push(Frame::Move(-3, Rent::Ordinary)),
            (K, 11) | (D, 6) => self.imprison(),
            (K, 12) | (D, 14) => {
                let (houses, hotels) = estate.buildings(self.active);
                let (house_rate, hotel_rate) = if deck == K { (25, 100) } else { (40, 115) };
                self.charge(
                    i64::from(houses) * house_rate + i64::from(hotels) * hotel_rate,
                    PaymentKind::Card,
                );
            }
            (K, 13) => self.charge(15, PaymentKind::Fine),
            (K, 14) => self.advance(5, Rent::Ordinary),
            (K, 15) | (D, 9) => {
                let start = self
                    .turn_order
                    .iter()
                    .position(|&s| s == self.active)
                    .ok_or("unknown active seat")?;
                for offset in (1..self.turn_order.len()).rev() {
                    let seat = self.turn_order[(start + offset) % self.turn_order.len()];
                    if solvent[seat] {
                        let (from, to, amount) = if deck == K {
                            (self.active, seat, 50)
                        } else {
                            (seat, self.active, 10)
                        };
                        self.payment(Some(from), Some(to), amount, PaymentKind::Card);
                    }
                }
            }
            (K, 16) => self.payment(None, Some(self.active), 150, PaymentKind::Card),
            (D, 2) => self.payment(None, Some(self.active), 200, PaymentKind::Card),
            (D, 3 | 12) => self.charge(50, PaymentKind::Card),
            (D, 7 | 10 | 16) => self.payment(None, Some(self.active), 100, PaymentKind::Card),
            (D, 8) => self.payment(None, Some(self.active), 20, PaymentKind::Card),
            (D, 11) => self.charge(100, PaymentKind::Card),
            (D, 13) => self.payment(None, Some(self.active), 25, PaymentKind::Card),
            (D, 15) => self.payment(None, Some(self.active), 10, PaymentKind::Card),
            _ => return Err("unrecognized card".into()),
        }
        Ok(())
    }

    fn land(&mut self, rent: Rent, estate: &Estate, rng: &mut GameRng) -> Result<(), String> {
        let tile = usize::from(self.pawns[self.active].position);
        match BOARD[tile].kind {
            TileKind::GoJail => self.imprison(),
            TileKind::Start | TileKind::Jail => {}
            TileKind::Parking => {
                if self.jackpot && estate.pot > 0 {
                    self.pending = Some(TurnRequest::Jackpot { seat: self.active });
                }
            }
            TileKind::Tax(amount) => self.charge(amount, PaymentKind::Tax),
            TileKind::Chance => self.stack.push(Frame::Draw(Deck::Chance)),
            TileKind::Community => self.stack.push(Frame::Draw(Deck::Community)),
            TileKind::Street(_) | TileKind::Station | TileKind::Utility => {
                let title = &estate.titles[tile];
                match title.owner {
                    None => {
                        self.pending = Some(TurnRequest::Buy {
                            seat: self.active,
                            tile,
                        })
                    }
                    Some(owner) if owner != self.active && !title.mortgaged => {
                        let (dice, context) = match rent {
                            Rent::Utility => {
                                let dice = rng.dice();
                                self.rent_dice = Some(dice);
                                (dice, RentContext::NearestUtility)
                            }
                            _ => (
                                self.dice.ok_or("missing roll")?,
                                if matches!(rent, Rent::Train) {
                                    RentContext::DoubleStation
                                } else {
                                    RentContext::Normal
                                },
                            ),
                        };
                        self.payment(
                            Some(self.active),
                            Some(owner),
                            estate.rent(tile, dice[0] + dice[1], context)?,
                            PaymentKind::Rent,
                        );
                    }
                    Some(_) => {}
                }
            }
        }
        Ok(())
    }

    pub fn drive(
        &mut self,
        estate: &Estate,
        solvent: &[bool],
        rng: &mut GameRng,
    ) -> Result<Option<TurnRequest>, String> {
        if solvent.len() != self.turn_order.len() {
            return Err("invalid solvent seats".into());
        }
        if self.phase == TurnPhase::Frozen || self.pending.is_some() {
            return Ok(self.pending.clone());
        }
        while let Some(frame) = self.stack.last() {
            let cleanup = matches!(frame, Frame::Return(_));
            if !cleanup && !solvent[self.active] {
                self.stack.pop();
                continue;
            }
            if !matches!(frame, Frame::Free | Frame::PreRoll | Frame::Return(_)) {
                if self.effects == 32 {
                    self.phase = TurnPhase::Frozen;
                    return Ok(None);
                }
                self.effects += 1;
            }
            match self.stack.pop().expect("frame exists") {
                Frame::Return(card) => self.decks[card.deck.index()].push_back(card),
                Frame::Free => self.free(),
                Frame::PreRoll => self.phase = TurnPhase::PreRoll,
                Frame::Move(delta, rent) => {
                    let total = i16::from(self.pawns[self.active].position) + delta;
                    let position = total.rem_euclid(40) as u8;
                    self.pawns[self.active].position = position;
                    self.stack.push(Frame::Land(rent));
                    if total >= 40 {
                        let salary = 200 * i64::from(total / 40)
                            + if self.bonus_start && position == 0 {
                                200
                            } else {
                                0
                            };
                        self.payment(None, Some(self.active), salary, PaymentKind::Salary);
                    }
                }
                Frame::Land(rent) => self.land(rent, estate, rng)?,
                Frame::Draw(deck) => self.draw(deck, estate, solvent)?,
                Frame::Pay(request) => {
                    if let TurnRequest::Pay { from, to, .. } = &request {
                        if from.iter().chain(to).any(|&seat| !solvent[seat]) {
                            continue;
                        }
                    }
                    self.pending = Some(request);
                }
            }
            if self.pending.is_some() {
                return Ok(self.pending.clone());
            }
        }
        if self.phase == TurnPhase::Resolving {
            self.phase = if solvent[self.active] {
                TurnPhase::PostResolve
            } else {
                TurnPhase::EndTurn
            };
        }
        Ok(None)
    }

    pub fn validate(&self) -> Result<(), String> {
        let n = self.turn_order.len();
        let mut seats = self.turn_order.clone();
        seats.sort_unstable();
        if !(2..=6).contains(&n)
            || seats != (0..n).collect::<Vec<_>>()
            || self.active >= n
            || self.pawns.len() != n
            || self.held.len() != n
            || self.pawns.iter().any(|p| {
                p.position >= 40
                    || p.attempts > 2
                    || (p.jailed && p.position != 10)
                    || (!p.jailed && p.attempts != 0)
            })
        {
            return Err("invalid pawn or turn order".into());
        }
        let mut counts = [[0u8; 16]; 2];
        let mut record = |c: Card| {
            if !(1..=16).contains(&c.number) {
                return Err("invalid card number".to_string());
            }
            let count = &mut counts[c.deck.index()][usize::from(c.number - 1)];
            if *count != 0 {
                return Err("duplicate card".to_string());
            }
            *count = 1;
            Ok(())
        };
        for (deck, cards) in self.decks.iter().enumerate() {
            for &card in cards {
                if card.deck.index() != deck {
                    return Err("card in wrong deck".into());
                }
                record(card)?;
            }
        }
        for &card in self.held.iter().flatten() {
            if !card.release() {
                return Err("invalid held card".into());
            }
            record(card)?;
        }
        for frame in &self.stack {
            if let Frame::Return(card) = frame {
                record(*card)?;
            }
        }
        if counts.iter().flatten().any(|&count| count != 1) {
            return Err("missing card".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: &[bool] = &[true; 4];

    struct Game {
        turn: TurnState,
        estate: Estate,
        rng: GameRng,
    }

    impl Game {
        fn new() -> Self {
            let mut rng = GameRng::new([17; 32]);
            let turn = TurnState::new(vec![2, 0, 3, 1], &mut rng, false, false).unwrap();
            Self {
                turn,
                estate: Estate::new(4).unwrap(),
                rng,
            }
        }
        fn first(&mut self, deck: Deck, number: u8) {
            let cards = &mut self.turn.decks[deck.index()];
            let index = cards.iter().position(|c| c.number == number).unwrap();
            cards.rotate_left(index);
        }
        fn draw_at(&mut self, deck: Deck, number: u8, pos: u8) {
            self.first(deck, number);
            self.turn.begin_resolution();
            self.turn.pawns[2].position = pos;
            self.turn.dice = Some([2, 5]);
            self.turn.stack.push(Frame::Draw(deck));
        }
        fn drive(&mut self, live: &[bool]) -> Option<TurnRequest> {
            let req = self.turn.drive(&self.estate, live, &mut self.rng).unwrap();
            self.turn.validate().unwrap();
            req
        }
        fn drain(&mut self) -> Vec<TurnRequest> {
            let mut requests = Vec::new();
            while let Some(req) = self.drive(ALL) {
                requests.push(req);
                self.turn.resume().unwrap();
            }
            requests
        }
    }

    fn pay(from: Option<usize>, to: Option<usize>, amount: i64, kind: PaymentKind) -> TurnRequest {
        TurnRequest::Pay {
            from,
            to,
            amount,
            kind,
        }
    }

    #[test]
    fn chance_destinations_from_all_origins_charge_one_salary_on_crossing() {
        for (card, targets) in [
            (1, [0, 0, 0]),
            (2, [39, 39, 39]),
            (3, [24, 24, 24]),
            (4, [11, 11, 11]),
            (5, [15, 25, 5]),
            (6, [15, 25, 5]),
            (7, [12, 28, 12]),
            (14, [5, 5, 5]),
        ] {
            for (origin, target) in [7, 22, 36].into_iter().zip(targets) {
                let mut g = Game::new();
                g.draw_at(Deck::Chance, card, origin);
                let mut expected = vec![];
                if target < origin {
                    expected.push(pay(None, Some(2), 200, PaymentKind::Salary));
                }
                if target != 0 {
                    expected.push(TurnRequest::Buy {
                        seat: 2,
                        tile: usize::from(target),
                    });
                }
                assert_eq!(g.drain(), expected, "K{card} from {origin}");
                assert_eq!(g.turn.pawns[2].position, target);
            }
        }
        for origin in [2, 17, 33] {
            let mut g = Game::new();
            g.turn.bonus_start = true;
            g.draw_at(Deck::Community, 1, origin);
            assert_eq!(g.drain(), [pay(None, Some(2), 400, PaymentKind::Salary)]);
        }
    }

    #[test]
    fn normal_move_salary_visiting_and_parking() {
        let mut g = Game::new();
        g.turn.pawns[2].position = 38;
        g.first(Deck::Community, 2);
        g.turn.apply_roll([1, 3], false);
        assert_eq!(
            g.drain(),
            [
                pay(None, Some(2), 200, PaymentKind::Salary),
                pay(None, Some(2), 200, PaymentKind::Card)
            ]
        );
        assert_eq!(g.turn.pawns[2].position, 2);
        for (origin, dice, expected_bonus, amount) in
            [(34, [1, 5], false, 200), (34, [2, 4], true, 400)]
        {
            g.turn.bonus_start = expected_bonus;
            g.turn.pawns[2].position = origin;
            g.turn.apply_roll(dice, false);
            assert_eq!(g.drain(), [pay(None, Some(2), amount, PaymentKind::Salary)]);
        }
        g.turn.pawns[2].position = 6;
        g.turn.apply_roll([1, 3], false);
        assert!(g.drain().is_empty());
        assert!(!g.turn.pawns[2].jailed);
        g.estate.pot = 215;
        for jackpot in [false, true] {
            g.turn.jackpot = jackpot;
            g.turn.pawns[2].position = 16;
            g.turn.apply_roll([1, 3], false);
            let expected = if jackpot {
                vec![TurnRequest::Jackpot { seat: 2 }]
            } else {
                vec![]
            };
            assert_eq!(g.drain(), expected);
        }
    }

    #[test]
    fn third_double_and_jail_card_cancel_extra_roll() {
        let mut g = Game::new();
        for pos in [8, 18] {
            g.turn.pawns[2].position = pos;
            g.turn.apply_roll([1, 1], false);
            assert!(g.drain().is_empty());
            g.turn.end_turn(ALL).unwrap();
            assert_eq!((g.turn.active, g.turn.phase), (2, TurnPhase::PreRoll));
        }
        g.turn.pawns[2].position = 39;
        g.turn.apply_roll([1, 1], false);
        assert!(g.drain().is_empty());
        assert_eq!(
            (g.turn.pawns[2].position, g.turn.extra_roll, g.turn.doubles),
            (10, false, 0)
        );
        assert_eq!(g.turn.phase, TurnPhase::EndTurn);
        for (deck, num, origin) in [(Deck::Chance, 11, 5), (Deck::Community, 6, 0)] {
            let mut g = Game::new();
            g.first(deck, num);
            g.turn.pawns[2].position = origin;
            g.turn.apply_roll([1, 1], false);
            assert!(g.drain().is_empty());
            assert_eq!(g.turn.phase, TurnPhase::EndTurn);
            assert!(!g.turn.extra_roll);
            assert!(g.turn.pawns[2].jailed);
            assert_eq!(g.turn.decks[deck.index()].back().unwrap().number, num);
        }
    }

    #[test]
    fn jail_attempts_preserve_roll_until_fine_settles() {
        let mut g = Game::new();
        g.turn.imprison();
        for attempt in 1..=2 {
            g.turn.apply_roll([1, 2], true);
            assert!(g.drain().is_empty());
            assert_eq!(
                (g.turn.pawns[2].attempts, g.turn.pawns[2].position),
                (attempt, 10)
            );
        }
        g.turn.apply_roll([2, 3], true);
        let req = pay(Some(2), None, 50, PaymentKind::Fine);
        assert_eq!(g.drive(ALL), Some(req.clone()));
        assert_eq!(g.drive(ALL), Some(req));
        assert_eq!(g.turn.pawns[2].position, 10);
        let mut bankrupt = g.turn.clone();
        bankrupt.resume().unwrap();
        assert_eq!(
            bankrupt
                .drive(&g.estate, &[true, true, false, true], &mut g.rng)
                .unwrap(),
            None
        );
        assert_eq!(bankrupt.pawns[2].position, 10);
        g.turn.resume().unwrap();
        assert_eq!(g.drain(), [TurnRequest::Buy { seat: 2, tile: 15 }]);
        assert!(!g.turn.pawns[2].jailed);
        assert_eq!(g.turn.pawns[2].attempts, 0);
        assert!(!g.turn.extra_roll);
        g.turn.imprison();
        g.turn.apply_roll([3, 3], true);
        assert_eq!(g.drain(), [TurnRequest::Buy { seat: 2, tile: 16 }]);
        assert!(!g.turn.extra_roll);
        g.turn.imprison();
        g.turn.phase = TurnPhase::JailDecision;
        g.turn.jail_pay().unwrap();
        assert_eq!(g.drain(), [pay(Some(2), None, 50, PaymentKind::Fine)]);
        assert_eq!(g.turn.phase, TurnPhase::PreRoll);
        assert!(!g.turn.pawns[2].jailed);
    }

    #[test]
    fn back_three_resolves_tax_title_or_nested_card_and_restores_once() {
        for (origin, req) in [
            (7, pay(Some(2), None, 200, PaymentKind::Tax)),
            (22, TurnRequest::Buy { seat: 2, tile: 19 }),
            (36, pay(None, Some(2), 100, PaymentKind::Card)),
        ] {
            let mut g = Game::new();
            g.first(Deck::Community, 7);
            g.draw_at(Deck::Chance, 10, origin);
            g.turn.extra_roll = true;
            g.turn.doubles = 1;
            assert_eq!(g.drive(ALL), Some(req.clone()));
            let serialized = serde_json::to_string(&g.turn).unwrap();
            g.turn = serde_json::from_str(&serialized).unwrap();
            assert_eq!(g.drive(ALL), Some(req));
            assert!(g.turn.end_turn(ALL).is_err());
            assert_eq!(g.turn.decks[0].len(), 15);
            assert_eq!(g.turn.decks[1].len(), if origin == 36 { 15 } else { 16 });
            g.turn.resume().unwrap();
            assert!(g.turn.resume().is_err());
            assert!(g.drain().is_empty());
            assert_eq!(g.turn.decks[0].back().unwrap().number, 10);
            if origin == 36 {
                assert_eq!(g.turn.decks[1].back().unwrap().number, 7);
            }
            assert!(g.turn.extra_roll);
            assert_eq!(g.turn.doubles, 1);
        }
    }

    #[test]
    fn nearest_utility_rng_and_station_multiplier() {
        for (owner, mortgaged) in [
            (None, false),
            (Some(2), false),
            (Some(0), true),
            (Some(0), false),
        ] {
            let mut g = Game::new();
            g.estate.titles[12].owner = owner;
            g.estate.titles[12].mortgaged = mortgaged;
            g.draw_at(Deck::Chance, 7, 7);
            let mut expected_rng = g.rng.clone();
            let expected = match (owner, mortgaged) {
                (None, _) => vec![TurnRequest::Buy { seat: 2, tile: 12 }],
                (Some(0), false) => {
                    let [a, b] = expected_rng.dice();
                    vec![pay(
                        Some(2),
                        Some(0),
                        10 * i64::from(a + b),
                        PaymentKind::Rent,
                    )]
                }
                _ => vec![],
            };
            assert_eq!(g.drain(), expected);
            assert_eq!(g.rng.dice(), expected_rng.dice());
            assert_eq!(g.turn.dice, Some([2, 5]));
        }
        let mut g = Game::new();
        for tile in [5, 15, 25] {
            g.estate.titles[tile].owner = Some(1);
        }
        g.estate.titles[25].mortgaged = true;
        g.draw_at(Deck::Chance, 5, 7);
        assert_eq!(g.drain(), [pay(Some(2), Some(1), 200, PaymentKind::Rent)]);
    }

    #[test]
    fn held_cards_follow_owners_and_return_to_original_decks() {
        let mut g = Game::new();
        for (deck, num, id) in [(Deck::Chance, 9, "K09"), (Deck::Community, 5, "D05")] {
            g.draw_at(deck, num, 7);
            assert!(g.drain().is_empty());
            assert_eq!(g.turn.revealed, vec![None]);
            assert_eq!(g.turn.held_cards(2), [id]);
            g.turn.transfer_card(id, 2, Some(1)).unwrap();
            assert!(g.turn.transfer_card(id, 2, None).is_err());
            g.turn.active = 1;
            g.turn.imprison();
            g.turn.phase = TurnPhase::JailDecision;
            g.turn.jail_card(id).unwrap();
            assert_eq!(g.turn.decks[deck.index()].back().unwrap().id(), id);
            assert!(g.turn.held_cards(1).is_empty());
            assert_eq!(g.turn.phase, TurnPhase::PreRoll);
            g.turn.validate().unwrap();
            g.turn.active = 2;
        }
    }

    #[test]
    fn repairs_use_draw_snapshot_and_other_cards_use_fixed_amounts() {
        for (deck, num, amount) in [(Deck::Chance, 12, 150), (Deck::Community, 14, 195)] {
            let mut g = Game::new();
            for (tile, level) in [(1, 2), (39, 5)] {
                g.estate.titles[tile].level = level;
                g.estate.titles[tile].owner = Some(2);
            }
            g.draw_at(deck, num, 7);
            let expected = pay(Some(2), None, amount, PaymentKind::Card);
            assert_eq!(g.drive(ALL), Some(expected.clone()));
            g.estate.titles[1].level = 0;
            assert_eq!(g.drive(ALL), Some(expected));
        }
        use Deck::{Chance as K, Community as D};
        for (deck, num, amount) in [
            (K, 8, 50),
            (K, 13, -15),
            (K, 16, 150),
            (D, 2, 200),
            (D, 3, -50),
            (D, 4, 50),
            (D, 7, 100),
            (D, 8, 20),
            (D, 10, 100),
            (D, 11, -100),
            (D, 12, -50),
            (D, 13, 25),
            (D, 15, 10),
            (D, 16, 100),
        ] {
            let mut g = Game::new();
            g.draw_at(deck, num, 7);
            let kind = if deck == K && num == 13 {
                PaymentKind::Fine
            } else {
                PaymentKind::Card
            };
            let (from, to) = if amount < 0 {
                (Some(2), None)
            } else {
                (None, Some(2))
            };
            assert_eq!(g.drain(), [pay(from, to, i64::abs(amount), kind)]);
        }
    }

    #[test]
    fn multi_party_payments_rotate_frozen_opponents_by_turn_order() {
        for (deck, id) in [(Deck::Chance, 15), (Deck::Community, 9)] {
            let mut g = Game::new();
            g.turn.active = 3;
            g.draw_at(deck, id, 7);
            let expected: Vec<_> = [1, 2, 0]
                .map(|seat| {
                    if deck == Deck::Chance {
                        pay(Some(3), Some(seat), 50, PaymentKind::Card)
                    } else {
                        pay(Some(seat), Some(3), 10, PaymentKind::Card)
                    }
                })
                .into();
            assert_eq!(g.drain(), expected);
            g.draw_at(deck, id, 7);
            assert_eq!(g.drive(ALL), Some(expected[0].clone()));
            g.turn.resume().unwrap();
            assert_eq!(
                g.drive(&[true, true, false, true]),
                Some(expected[2].clone())
            );
            g.turn.resume().unwrap();
            assert_eq!(g.drive(&[true, true, false, true]), None);
            g.draw_at(deck, id, 7);
            g.drive(ALL).unwrap();
            g.turn.resume().unwrap();
            assert_eq!(g.drive(&[true, true, true, false]), None);
            assert_eq!(g.turn.decks[deck.index()].back().unwrap().number, id);
        }
    }

    #[test]
    fn thirty_third_semantic_frame_is_preserved_for_recovery() {
        let mut g = Game::new();
        g.draw_at(Deck::Chance, 10, 36);
        g.turn.effects = 30;
        assert_eq!(g.drive(ALL), None);
        assert_eq!(g.turn.pawns[2].position, 33);
        assert_eq!(g.turn.phase, TurnPhase::Frozen);
        assert!(matches!(g.turn.stack.last(), Some(Frame::Land(_))));
        assert_eq!(g.turn.decks[0].len(), 15);
        let checkpoint = serde_json::to_value(&g.turn).unwrap();
        assert_eq!(g.drive(ALL), None);
        assert_eq!(serde_json::to_value(&g.turn).unwrap(), checkpoint);
    }

    #[test]
    fn rotation_skips_bankrupt_and_counts_completed_rounds() {
        let mut g = Game::new();
        let solvent = [false, true, true, true];
        for (seat, round) in [(3, 1), (1, 1), (2, 2)] {
            g.turn.phase = TurnPhase::PostResolve;
            g.turn.end_turn(&solvent).unwrap();
            assert_eq!((g.turn.active, g.turn.round), (seat, round));
        }
    }
}
