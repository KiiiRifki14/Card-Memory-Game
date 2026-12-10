use serde::{Deserialize, Serialize};

pub type Seat = usize;
pub type TileId = usize;
pub type Money = i64;
type RuleResult<T> = Result<T, &'static str>;
const MAX_MONEY: Money = (1_i64 << 53) - 1;

#[derive(Debug, Copy, Clone, Eq, PartialEq, Serialize)]
pub enum Group {
    Cokelat,
    BiruMuda,
    MerahMuda,
    Oranye,
    Merah,
    Kuning,
    Hijau,
    BiruTua,
}
#[derive(Debug, Copy, Clone, Eq, PartialEq, Serialize)]
pub enum TileKind {
    Start,
    Street(Group),
    Station,
    Utility,
    Tax(Money),
    Chance,
    Community,
    Jail,
    GoJail,
    Parking,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize)]
pub struct Tile {
    pub name: &'static str,
    pub kind: TileKind,
    pub price: Money,
    pub build_cost: Money,
    pub rents: &'static [Money],
}

const fn special(name: &'static str, kind: TileKind) -> Tile {
    Tile {
        name,
        kind,
        price: 0,
        build_cost: 0,
        rents: &[],
    }
}
const fn street(
    name: &'static str,
    group: Group,
    price: Money,
    build_cost: Money,
    rents: &'static [Money; 6],
) -> Tile {
    Tile {
        name,
        kind: TileKind::Street(group),
        price,
        build_cost,
        rents,
    }
}
const fn station(name: &'static str) -> Tile {
    Tile {
        name,
        kind: TileKind::Station,
        price: 200,
        build_cost: 0,
        rents: &[25, 50, 100, 200],
    }
}
const fn utility(name: &'static str) -> Tile {
    Tile {
        name,
        kind: TileKind::Utility,
        price: 150,
        build_cost: 0,
        rents: &[4, 10],
    }
}
use Group::*;
pub const BOARD: [Tile; 40] = [
    special("START", TileKind::Start),
    street("Gang Kenanga", Cokelat, 60, 50, &[2, 10, 30, 90, 160, 250]),
    special("Dana Warga", TileKind::Community),
    street("Gang Melati", Cokelat, 60, 50, &[4, 20, 60, 180, 320, 450]),
    special("Pajak Penghasilan", TileKind::Tax(200)),
    station("Stasiun Barat"),
    street(
        "Jalan Cemara",
        BiruMuda,
        100,
        50,
        &[6, 30, 90, 270, 400, 550],
    ),
    special("Kesempatan", TileKind::Chance),
    street(
        "Jalan Pinus",
        BiruMuda,
        100,
        50,
        &[6, 30, 90, 270, 400, 550],
    ),
    street(
        "Jalan Akasia",
        BiruMuda,
        120,
        50,
        &[8, 40, 100, 300, 450, 600],
    ),
    special("Penjara / Berkunjung", TileKind::Jail),
    street(
        "Taman Nusa",
        MerahMuda,
        140,
        100,
        &[10, 50, 150, 450, 625, 750],
    ),
    utility("Perusahaan Listrik"),
    street(
        "Taman Ria",
        MerahMuda,
        140,
        100,
        &[10, 50, 150, 450, 625, 750],
    ),
    street(
        "Taman Puspa",
        MerahMuda,
        160,
        100,
        &[12, 60, 180, 500, 700, 900],
    ),
    station("Stasiun Utara"),
    street(
        "Pasar Sore",
        Oranye,
        180,
        100,
        &[14, 70, 200, 550, 750, 950],
    ),
    special("Dana Warga", TileKind::Community),
    street(
        "Pasar Pagi",
        Oranye,
        180,
        100,
        &[14, 70, 200, 550, 750, 950],
    ),
    street(
        "Pasar Raya",
        Oranye,
        200,
        100,
        &[16, 80, 220, 600, 800, 1000],
    ),
    special("Parkir Bebas", TileKind::Parking),
    street(
        "Bukit Surya",
        Merah,
        220,
        150,
        &[18, 90, 250, 700, 875, 1050],
    ),
    special("Kesempatan", TileKind::Chance),
    street(
        "Bukit Angin",
        Merah,
        220,
        150,
        &[18, 90, 250, 700, 875, 1050],
    ),
    street(
        "Bukit Bintang",
        Merah,
        240,
        150,
        &[20, 100, 300, 750, 925, 1100],
    ),
    station("Stasiun Timur"),
    street(
        "Teluk Mutiara",
        Kuning,
        260,
        150,
        &[22, 110, 330, 800, 975, 1150],
    ),
    street(
        "Teluk Karang",
        Kuning,
        260,
        150,
        &[22, 110, 330, 800, 975, 1150],
    ),
    utility("Perusahaan Air"),
    street(
        "Teluk Emas",
        Kuning,
        280,
        150,
        &[24, 120, 360, 850, 1025, 1200],
    ),
    special("Masuk Penjara", TileKind::GoJail),
    street(
        "Kawasan Rimba",
        Hijau,
        300,
        200,
        &[26, 130, 390, 900, 1100, 1275],
    ),
    street(
        "Kawasan Danau",
        Hijau,
        300,
        200,
        &[26, 130, 390, 900, 1100, 1275],
    ),
    special("Dana Warga", TileKind::Community),
    street(
        "Kawasan Puncak",
        Hijau,
        320,
        200,
        &[28, 150, 450, 1000, 1200, 1400],
    ),
    station("Stasiun Selatan"),
    special("Kesempatan", TileKind::Chance),
    street(
        "Boulevard Safir",
        BiruTua,
        350,
        200,
        &[35, 175, 500, 1100, 1300, 1500],
    ),
    special("Pajak Kemewahan", TileKind::Tax(100)),
    street(
        "Boulevard Mahkota",
        BiruTua,
        400,
        200,
        &[50, 200, 600, 1400, 1700, 2000],
    ),
];

fn members(kind: TileKind) -> impl Iterator<Item = TileId> {
    BOARD
        .iter()
        .enumerate()
        .filter_map(move |(id, tile)| (tile.kind == kind).then_some(id))
}

pub fn validate_board() -> RuleResult<()> {
    use TileKind::*;
    for (id, kind) in [(0, Start), (10, Jail), (20, Parking), (30, GoJail)] {
        if BOARD[id].kind != kind {
            return Err("invalid board corner");
        }
    }
    for (kind, count) in [
        (Station, 4),
        (Utility, 2),
        (Chance, 3),
        (Community, 3),
        (Tax(100), 1),
        (Tax(200), 1),
        (Street(Cokelat), 2),
        (Street(BiruMuda), 3),
        (Street(MerahMuda), 3),
        (Street(Oranye), 3),
        (Street(Merah), 3),
        (Street(Kuning), 3),
        (Street(Hijau), 3),
        (Street(BiruTua), 2),
    ] {
        if members(kind).count() != count {
            return Err("invalid board distribution");
        }
    }
    for tile in BOARD {
        let n = match tile.kind {
            Street(_) => 6,
            Station => 4,
            Utility => 2,
            _ => 0,
        };
        if tile.rents.len() != n
            || tile.rents.iter().any(|&n| n <= 0)
            || (tile.price > 0) != (n > 0)
            || (tile.build_cost > 0) != matches!(tile.kind, Street(_))
        {
            return Err("invalid board economics");
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum BuildKind {
    House,
    Hotel,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MortgageChoice {
    Keep,
    Redeem,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RentContext {
    Normal,
    DoubleStation,
    NearestUtility,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Account {
    Bank,
    Pot,
    Player(Seat),
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Title {
    pub owner: Option<Seat>,
    pub level: u8,
    pub mortgaged: bool,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LedgerEntry {
    pub tx_id: u64,
    pub from: Account,
    pub to: Account,
    pub amount: Money,
    pub reason: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Estate {
    pub cash: Vec<Money>,
    pub titles: Vec<Title>,
    pub houses: u8,
    pub hotels: u8,
    pub pot: Money,
    pub ledger: Vec<LedgerEntry>,
}

impl Estate {
    pub fn new(seats: usize) -> RuleResult<Self> {
        if !(2..=6).contains(&seats) {
            return Err("invalid seat count");
        }
        validate_board()?;
        let mut estate = Self {
            cash: vec![0; seats],
            titles: vec![Title::default(); BOARD.len()],
            houses: 32,
            hotels: 12,
            pot: 0,
            ledger: vec![],
        };
        for seat in 0..seats {
            estate.transfer(
                Account::Bank,
                Account::Player(seat),
                1500,
                "initial capital",
            )?;
        }
        Ok(estate)
    }

    fn balance(&self, account: Account) -> RuleResult<Money> {
        match account {
            Account::Bank => Ok(0),
            Account::Pot => Ok(self.pot),
            Account::Player(s) => self.cash.get(s).copied().ok_or("invalid seat"),
        }
    }
    fn set_balance(&mut self, account: Account, value: Money) {
        match account {
            Account::Bank => (),
            Account::Pot => self.pot = value,
            Account::Player(s) => self.cash[s] = value,
        }
    }
    pub fn transfer(
        &mut self,
        from: Account,
        to: Account,
        amount: Money,
        reason: &str,
    ) -> RuleResult<()> {
        if !(0..=MAX_MONEY).contains(&amount) || from == to {
            return Err("invalid transfer");
        }
        let debit = self
            .balance(from)?
            .checked_sub(amount)
            .ok_or("money overflow")?;
        let credit = self
            .balance(to)?
            .checked_add(amount)
            .filter(|&x| x <= MAX_MONEY)
            .ok_or("money overflow")?;
        if from != Account::Bank && debit < 0 {
            return Err("insufficient funds");
        }
        if amount == 0 {
            return Ok(());
        }
        let tx_id = self
            .ledger
            .last()
            .map_or(Some(1), |last| last.tx_id.checked_add(1))
            .ok_or("transaction id overflow")?;
        self.set_balance(from, debit);
        self.set_balance(to, credit);
        self.ledger.push(LedgerEntry {
            tx_id,
            from,
            to,
            amount,
            reason: reason.to_owned(),
        });
        Ok(())
    }

    pub fn buy(&mut self, seat: Seat, id: TileId, price: Money) -> RuleResult<()> {
        if price <= 0
            || BOARD.get(id).is_none_or(|x| x.price == 0)
            || self.titles[id].owner.is_some()
        {
            return Err("title unavailable");
        }
        self.transfer(
            Account::Player(seat),
            Account::Bank,
            price,
            "title purchase",
        )?;
        self.titles[id].owner = Some(seat);
        Ok(())
    }

    fn owned(&self, seat: Seat, id: TileId) -> RuleResult<&Title> {
        self.titles
            .get(id)
            .filter(|x| x.owner == Some(seat) && seat < self.cash.len())
            .ok_or("not title owner")
    }

    pub fn rent(&self, id: TileId, dice: u8, context: RentContext) -> RuleResult<Money> {
        let tile = BOARD.get(id).ok_or("invalid tile")?;
        let title = &self.titles[id];
        let Some(owner) = title.owner else {
            return Ok(0);
        };
        if title.mortgaged {
            return Ok(0);
        }
        let owned = members(tile.kind)
            .filter(|&i| self.titles[i].owner == Some(owner))
            .count();
        match tile.kind {
            TileKind::Street(_) => {
                let base = *tile
                    .rents
                    .get(usize::from(title.level))
                    .ok_or("invalid building level")?;
                Ok(if title.level == 0 && owned == members(tile.kind).count() {
                    base * 2
                } else {
                    base
                })
            }
            TileKind::Station => Ok(tile.rents[owned - 1]
                * if context == RentContext::DoubleStation {
                    2
                } else {
                    1
                }),
            TileKind::Utility => {
                if !(2..=12).contains(&dice) {
                    return Err("invalid utility roll");
                }
                Ok(Money::from(dice)
                    * if context == RentContext::NearestUtility {
                        10
                    } else {
                        tile.rents[owned - 1]
                    })
            }
            _ => Ok(0),
        }
    }

    pub fn validate_title_transfer(&self, seat: Seat, id: TileId) -> RuleResult<()> {
        self.owned(seat, id)?;
        let kind = BOARD[id].kind;
        if matches!(kind, TileKind::Street(_)) && members(kind).any(|i| self.titles[i].level != 0) {
            return Err("group has buildings");
        }
        Ok(())
    }

    pub fn mortgage_fee(&self, id: TileId, choice: MortgageChoice) -> RuleResult<Money> {
        let tile = BOARD
            .get(id)
            .filter(|t| t.price > 0)
            .ok_or("invalid title")?;
        if !self.titles[id].mortgaged {
            return Ok(0);
        }
        let principal = tile.price / 2;
        Ok((principal + 9) / 10
            + if choice == MortgageChoice::Redeem {
                principal
            } else {
                0
            })
    }

    pub fn mortgage(&mut self, seat: Seat, id: TileId) -> RuleResult<()> {
        self.validate_title_transfer(seat, id)?;
        if self.titles[id].mortgaged {
            return Err("already mortgaged");
        }
        self.transfer(
            Account::Bank,
            Account::Player(seat),
            BOARD[id].price / 2,
            "mortgage",
        )?;
        self.titles[id].mortgaged = true;
        Ok(())
    }
    pub fn redeem(&mut self, seat: Seat, id: TileId) -> RuleResult<()> {
        if !self.owned(seat, id)?.mortgaged {
            return Err("title not mortgaged");
        }
        let price = self.mortgage_fee(id, MortgageChoice::Redeem)?;
        self.transfer(
            Account::Player(seat),
            Account::Bank,
            price,
            "mortgage redemption",
        )?;
        self.titles[id].mortgaged = false;
        Ok(())
    }

    // The trade transaction settles both cash legs and all fees together.
    pub fn transfer_title(
        &mut self,
        owner: Seat,
        receiver: Seat,
        id: TileId,
        choice: MortgageChoice,
    ) -> RuleResult<()> {
        self.validate_title_transfer(owner, id)?;
        if receiver >= self.cash.len() || receiver == owner {
            return Err("invalid title recipient");
        }
        self.titles[id].owner = Some(receiver);
        if choice == MortgageChoice::Redeem {
            self.titles[id].mortgaged = false
        }
        Ok(())
    }

    pub fn stock(&self, kind: BuildKind) -> u8 {
        match kind {
            BuildKind::House => self.houses,
            BuildKind::Hotel => self.hotels,
        }
    }

    pub fn build_cost(&self, seat: Seat, id: TileId, kind: BuildKind) -> RuleResult<Money> {
        let level = self.owned(seat, id)?.level;
        let tile = BOARD[id];
        if !matches!(tile.kind, TileKind::Street(_)) || self.stock(kind) == 0 {
            return Err("building unavailable");
        }
        let expected = match level {
            0..=3 => BuildKind::House,
            4 => BuildKind::Hotel,
            _ => return Err("maximum level"),
        };
        if kind != expected {
            return Err("incorrect building kind");
        }
        if members(tile.kind).any(|i| {
            let neighbor = &self.titles[i];
            neighbor.owner != Some(seat) || neighbor.mortgaged || neighbor.level < level
        }) {
            return Err("ineligible building group");
        }
        if self.cash[seat] < tile.build_cost {
            return Err("insufficient funds");
        }
        Ok(tile.build_cost)
    }

    pub fn build(
        &mut self,
        seat: Seat,
        id: TileId,
        kind: BuildKind,
        price: Money,
    ) -> RuleResult<()> {
        if price < self.build_cost(seat, id, kind)? {
            return Err("price below building cost");
        }
        self.transfer(
            Account::Player(seat),
            Account::Bank,
            price,
            "building purchase",
        )?;
        match kind {
            BuildKind::House => self.houses -= 1,
            BuildKind::Hotel => {
                self.hotels -= 1;
                self.houses += 4;
            }
        }
        self.titles[id].level += 1;
        Ok(())
    }

    pub fn sell(&mut self, seat: Seat, id: TileId) -> RuleResult<()> {
        let level = self.owned(seat, id)?.level;
        let tile = BOARD[id];
        if level == 0 || members(tile.kind).any(|i| self.titles[i].level > level) {
            return Err("must sell highest level");
        }
        if level == 5 && self.houses < 4 {
            return Err("too few houses for downgrade");
        }
        self.transfer(
            Account::Bank,
            Account::Player(seat),
            tile.build_cost / 2,
            "building sale",
        )?;
        if level == 5 {
            self.hotels += 1;
            self.houses -= 4;
        } else {
            self.houses += 1;
        }
        self.titles[id].level -= 1;
        Ok(())
    }

    pub fn liquidate_group(&mut self, seat: Seat, id: TileId) -> RuleResult<()> {
        self.owned(seat, id)?;
        let tile = BOARD[id];
        if !matches!(tile.kind, TileKind::Street(_)) {
            return Err("not a street");
        }
        let units: Money = members(tile.kind)
            .map(|i| Money::from(self.titles[i].level))
            .sum();
        if units == 0 {
            return Err("no group buildings");
        }
        self.transfer(
            Account::Bank,
            Account::Player(seat),
            units * (tile.build_cost / 2),
            "group liquidation",
        )?;
        for i in members(tile.kind) {
            let level = self.titles[i].level;
            if level == 5 {
                self.hotels += 1;
            } else {
                self.houses += level;
            }
            self.titles[i].level = 0;
        }
        Ok(())
    }

    pub fn buildings(&self, seat: Seat) -> (u8, u8) {
        let mut houses = 0;
        let mut hotels = 0;
        for title in self.titles.iter().filter(|x| x.owner == Some(seat)) {
            if title.level == 5 {
                hotels += 1
            } else {
                houses += title.level
            }
        }
        (houses, hotels)
    }

    pub fn liquidate_to(&mut self, seat: Seat, target: Money) -> RuleResult<()> {
        if !(0..=MAX_MONEY).contains(&target) || seat >= self.cash.len() {
            return Err("invalid liquidation");
        }
        // Commit the ordered series together, including its ledger entries.
        let mut draft = self.clone();
        while draft.cash[seat] < target {
            let next = (0..BOARD.len()).find(|&i| {
                let t = draft.titles[i];
                t.owner == Some(seat)
                    && t.level > 0
                    && members(BOARD[i].kind).all(|j| draft.titles[j].level <= t.level)
            });
            let Some(id) = next else { break };
            if draft.titles[id].level == 5 && draft.houses < 4 {
                draft.liquidate_group(seat, id)?
            } else {
                draft.sell(seat, id)?
            }
        }
        for id in 0..BOARD.len() {
            if draft.cash[seat] >= target {
                break;
            }
            if draft.titles[id].owner == Some(seat) && !draft.titles[id].mortgaged {
                draft.mortgage(seat, id)?
            }
        }
        *self = draft;
        Ok(())
    }

    pub fn bankrupt_titles(
        &mut self,
        debtor: Seat,
        creditor: Option<Seat>,
    ) -> RuleResult<Vec<TileId>> {
        if debtor >= self.cash.len()
            || creditor.is_some_and(|s| s == debtor || s >= self.cash.len())
        {
            return Err("invalid bankruptcy parties");
        }
        let ids: Vec<_> = (0..BOARD.len())
            .filter(|&i| self.titles[i].owner == Some(debtor))
            .collect();
        let mut draft = self.clone();
        for &id in &ids {
            if draft.titles[id].level > 0 {
                draft.liquidate_group(debtor, id)?
            }
        }
        for &id in &ids {
            draft.titles[id].owner = creditor;
            if creditor.is_none() {
                draft.titles[id].mortgaged = false
            }
        }
        *self = draft;
        Ok(ids)
    }

    pub fn net_worth(&self, seat: Seat) -> RuleResult<Money> {
        let mut total = self.balance(Account::Player(seat))?;
        for (id, title) in self
            .titles
            .iter()
            .enumerate()
            .filter(|(_, x)| x.owner == Some(seat))
        {
            let tile = BOARD[id];
            let value = tile.price - self.mortgage_fee(id, MortgageChoice::Redeem)?
                + Money::from(title.level) * (tile.build_cost / 2);
            total = total.checked_add(value).ok_or("net worth overflow")?;
        }
        Ok(total)
    }

    pub fn validate(&self) -> RuleResult<()> {
        if !(2..=6).contains(&self.cash.len()) || self.titles.len() != BOARD.len() {
            return Err("invalid dimensions");
        }
        let (mut houses, mut hotels) = (u16::from(self.houses), u16::from(self.hotels));
        for (i, title) in self.titles.iter().enumerate() {
            let tile = BOARD[i];
            if title
                .owner
                .is_some_and(|s| s >= self.cash.len() || tile.price == 0)
                || (title.owner.is_none() && *title != Title::default())
                || title.level > 5
            {
                return Err("invalid title");
            }
            if title.level == 0 {
                continue;
            }
            if !matches!(tile.kind, TileKind::Street(_))
                || members(tile.kind).any(|j| {
                    let other = self.titles[j];
                    other.owner != title.owner
                        || other.mortgaged
                        || title.level.abs_diff(other.level) > 1
                })
            {
                return Err("invalid building group");
            }
            if title.level == 5 {
                hotels += 1
            } else {
                houses += u16::from(title.level)
            }
        }
        if (houses, hotels) != (32, 12) {
            return Err("invalid building inventory");
        }

        let mut balances = vec![0_i64; self.cash.len() + 1];
        let index = |a: Account| match a {
            Account::Bank => Ok(None),
            Account::Pot => Ok(Some(self.cash.len())),
            Account::Player(s) if s < self.cash.len() => Ok(Some(s)),
            _ => Err("invalid ledger account"),
        };
        for (n, entry) in self.ledger.iter().enumerate() {
            if entry.tx_id != n as u64 + 1
                || entry.from == entry.to
                || !(1..=MAX_MONEY).contains(&entry.amount)
            {
                return Err("invalid ledger entry");
            }
            if let Some(i) = index(entry.from)? {
                balances[i] = balances[i]
                    .checked_sub(entry.amount)
                    .filter(|&b| b >= 0)
                    .ok_or("ledger overdraw")?;
            }
            if let Some(i) = index(entry.to)? {
                balances[i] = balances[i]
                    .checked_add(entry.amount)
                    .filter(|&b| b <= MAX_MONEY)
                    .ok_or("ledger overflow")?;
            }
        }
        if balances[..self.cash.len()] != self.cash || balances[self.cash.len()] != self.pot {
            return Err("ledger balances disagree");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn funded(seats: usize) -> Estate {
        let mut e = Estate::new(seats).unwrap();
        for s in 0..seats {
            e.transfer(Account::Bank, Account::Player(s), 10_000, "test capital")
                .unwrap();
        }
        e
    }
    fn acquire(e: &mut Estate, s: Seat, ids: &[usize]) {
        for &id in ids {
            e.buy(s, id, BOARD[id].price).unwrap();
        }
    }
    fn develop(e: &mut Estate, s: Seat, ids: &[usize], levels: usize) {
        for _ in 0..levels {
            for &id in ids {
                let kind = if e.titles[id].level == 4 {
                    BuildKind::Hotel
                } else {
                    BuildKind::House
                };
                e.build(s, id, kind, BOARD[id].build_cost).unwrap();
                e.validate().unwrap();
            }
        }
    }
    #[test]
    fn board_and_capital() {
        validate_board().unwrap();
        for n in 2..=6 {
            let mut e = Estate::new(n).unwrap();
            assert_eq!(e.cash, vec![1500; n]);
            e.buy(0, 1, 60).unwrap();
            assert_eq!(e.cash[0], 1440);
            let before = e.clone();
            assert!(e.buy(1, 1, 60).is_err());
            assert!(
                e.transfer(Account::Player(0), Account::Pot, 1441, "tax")
                    .is_err()
            );
            assert!(
                e.transfer(Account::Bank, Account::Player(0), MAX_MONEY, "overflow")
                    .is_err()
            );
            assert_eq!(e, before);
            e.validate().unwrap();
        }
    }

    #[test]
    fn rent_uses_all_owned_titles_but_skips_pledged_destination() {
        let mut e = funded(2);
        acquire(&mut e, 0, &[1, 3, 5, 15, 25, 12]);
        assert_eq!(e.rent(12, 7, RentContext::Normal), Ok(28));
        assert_eq!(e.rent(12, 7, RentContext::NearestUtility), Ok(70));
        acquire(&mut e, 0, &[28]);
        for i in [3, 15, 28] {
            e.mortgage(0, i).unwrap();
        }
        assert_eq!(e.rent(1, 7, RentContext::Normal), Ok(4));
        assert_eq!(e.rent(5, 7, RentContext::Normal), Ok(100));
        assert_eq!(e.rent(5, 7, RentContext::DoubleStation), Ok(200));
        assert_eq!(e.rent(12, 7, RentContext::Normal), Ok(70));
        for i in [3, 15, 28] {
            assert_eq!(e.rent(i, 7, RentContext::Normal), Ok(0));
        }
        assert!(e.build(0, 1, BuildKind::House, 50).is_err());
        e.redeem(0, 3).unwrap();
        e.build(0, 1, BuildKind::House, 60).unwrap();
        assert_eq!(e.rent(1, 7, RentContext::Normal), Ok(10));
        assert!(e.build(0, 1, BuildKind::House, 50).is_err());
        assert!(e.mortgage(0, 3).is_err());
        assert!(e.transfer_title(0, 1, 3, MortgageChoice::Keep).is_err());
        e.validate().unwrap();
    }

    #[test]
    fn hotel_shortage_group_liquidation_preserves_physical_inventory() {
        let mut e = funded(2);
        acquire(&mut e, 0, &[1, 3]);
        acquire(&mut e, 1, &[6, 8, 9, 11, 13, 14, 16, 18, 19]);
        develop(&mut e, 0, &[1, 3], 4);
        assert_eq!(e.houses, 24);
        e.build(0, 1, BuildKind::Hotel, 50).unwrap();
        assert_eq!((e.houses, e.hotels), (28, 11));
        develop(&mut e, 1, &[6, 8, 9], 4);
        develop(&mut e, 1, &[11, 13, 14], 4);
        e.build(1, 16, BuildKind::House, 100).unwrap();
        assert_eq!(e.houses, 3);
        let before = e.clone();
        assert!(e.sell(0, 1).is_err());
        assert_eq!(before, e);
        e.liquidate_group(0, 3).unwrap();
        assert_eq!(e.cash[0] - before.cash[0], 9 * 25);
        assert_eq!((e.houses, e.hotels), (7, 12));
        assert_eq!(e.buildings(0), (0, 0));
        e.validate().unwrap();
    }

    #[test]
    fn bankruptcy_inherits_or_releases_titles_and_refunds_buildings() {
        let mut e = funded(3);
        acquire(&mut e, 0, &[1, 3, 6, 37]);
        develop(&mut e, 0, &[1, 3], 1);
        e.mortgage(0, 6).unwrap();
        e.mortgage(0, 37).unwrap();
        assert_eq!(e.mortgage_fee(37, MortgageChoice::Keep), Ok(18));
        let cash = e.cash[0];
        assert_eq!(e.bankrupt_titles(0, Some(1)).unwrap(), vec![1, 3, 6, 37]);
        assert_eq!(e.cash[0], cash + 50);
        assert_eq!(e.mortgage_fee(6, MortgageChoice::Keep), Ok(5));
        assert_eq!(e.mortgage_fee(6, MortgageChoice::Redeem), Ok(55));
        assert_eq!(e.net_worth(1), Ok(e.cash[1] + 120 + 45 + 157));
        e.redeem(1, 6).unwrap();
        assert_eq!(e.bankrupt_titles(1, None).unwrap(), vec![1, 3, 6, 37]);
        assert!(e.titles.iter().all(|t| *t == Title::default()));
        e.validate().unwrap();
    }

    #[test]
    fn timeout_liquidation_sells_before_mortgaging_in_board_order() {
        let mut e = funded(2);
        acquire(&mut e, 0, &[1, 3, 5]);
        develop(&mut e, 0, &[1, 3], 2);
        let cash = e.cash[0];
        e.liquidate_to(0, cash + 55).unwrap();
        assert_eq!(e.cash[0], cash + 75);
        assert_eq!((e.titles[1].level, e.titles[3].level), (0, 1));
        assert!(!e.titles[1].mortgaged);
        e.liquidate_to(0, cash + 150).unwrap();
        assert_eq!(e.cash[0], cash + 160);
        assert!(e.titles[1].mortgaged && e.titles[3].mortgaged && !e.titles[5].mortgaged);
        e.validate().unwrap();
    }

    #[test]
    fn pot_reconciles_and_corruption_is_detected() {
        let mut e = Estate::new(2).unwrap();
        e.transfer(Account::Player(0), Account::Pot, 200, "tax")
            .unwrap();
        e.transfer(Account::Player(1), Account::Pot, 15, "fine")
            .unwrap();
        e.transfer(Account::Pot, Account::Player(0), e.pot, "jackpot")
            .unwrap();
        assert_eq!((e.pot, e.cash.clone()), (0, vec![1515, 1485]));
        e.validate().unwrap();
        e.cash[1] += 1;
        assert!(e.validate().is_err());
        e.cash[1] -= 1;
        e.ledger[1].tx_id = 1;
        assert!(e.validate().is_err());
    }
}
