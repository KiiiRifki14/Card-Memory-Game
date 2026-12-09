use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

const FILES: [char; 8] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PieceColor {
    W,
    B,
}

impl PieceColor {
    fn opp(self) -> Self {
        match self {
            Self::W => Self::B,
            Self::B => Self::W,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::W => "w",
            Self::B => "b",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PieceType {
    P,
    R,
    N,
    B,
    Q,
    K,
}

impl PieceType {
    fn as_char(self) -> char {
        match self {
            Self::P => 'p',
            Self::R => 'r',
            Self::N => 'n',
            Self::B => 'b',
            Self::Q => 'q',
            Self::K => 'k',
        }
    }

    fn from_str_opt(s: &str) -> Option<Self> {
        match s.to_ascii_lowercase().as_str() {
            "p" => Some(Self::P),
            "r" => Some(Self::R),
            "n" => Some(Self::N),
            "b" => Some(Self::B),
            "q" => Some(Self::Q),
            "k" => Some(Self::K),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Piece {
    pub color: PieceColor,
    #[serde(rename = "type")]
    pub kind: PieceType,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SquarePos {
    pub row: usize,
    pub col: usize,
}

impl SquarePos {
    fn to_algebraic(self) -> String {
        format!("{}{}", FILES[self.col], 8 - self.row)
    }

    fn from_value(v: &Value) -> Option<Self> {
        if let Some(s) = v.as_str() {
            let bytes = s.trim().as_bytes();
            if bytes.len() != 2 {
                return None;
            }
            let col = FILES.iter().position(|&c| c == (bytes[0] as char).to_ascii_lowercase())?;
            let rank = (bytes[1] as char).to_digit(10)? as usize;
            if !(1..=8).contains(&rank) {
                return None;
            }
            return Some(Self { row: 8 - rank, col });
        }
        let r = v.get("row")?.as_u64()? as usize;
        let c = v.get("col")?.as_u64()? as usize;
        if r < 8 && c < 8 {
            Some(Self { row: r, col: c })
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastlingRights {
    pub w_k: bool,
    pub w_q: bool,
    pub b_k: bool,
    pub b_q: bool,
}

impl CastlingRights {
    fn as_fen(self) -> String {
        let mut s = String::new();
        if self.w_k {
            s.push('K');
        }
        if self.w_q {
            s.push('Q');
        }
        if self.b_k {
            s.push('k');
        }
        if self.b_q {
            s.push('q');
        }
        if s.is_empty() {
            "-".to_string()
        } else {
            s
        }
    }
}

#[derive(Debug, Clone)]
struct CandidateMove {
    from: SquarePos,
    to: SquarePos,
    piece: PieceType,
    color: PieceColor,
    captured: Option<PieceType>,
    promotion: Option<PieceType>,
    is_castle: Option<char>,
    is_en_passant: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordedMove {
    from: SquarePos,
    to: SquarePos,
    piece: PieceType,
    color: PieceColor,
    #[serde(skip_serializing_if = "Option::is_none")]
    captured: Option<PieceType>,
    #[serde(skip_serializing_if = "Option::is_none")]
    promotion: Option<PieceType>,
    #[serde(skip_serializing_if = "Option::is_none")]
    is_castle: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    is_en_passant: bool,
    san: String,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone)]
struct ChessConfig {
    fill_with_bots: bool,
    bot_difficulty: String,
    time_preset: String,
    time_enabled: bool,
    base_ms: u64,
    increment_ms: u64,
    side_selection: String,
    board_theme: String,
    show_legal_hints: bool,
    auto_queen: bool,
}

impl Default for ChessConfig {
    fn default() -> Self {
        Self {
            fill_with_bots: false,
            bot_difficulty: "MEDIUM".to_string(),
            time_preset: "off".to_string(),
            time_enabled: false,
            base_ms: 0,
            increment_ms: 0,
            side_selection: "WHITE".to_string(),
            board_theme: "walnut".to_string(),
            show_legal_hints: true,
            auto_queen: false,
        }
    }
}

fn resolve_preset(id: &str) -> (&'static str, bool, u64, u64) {
    match id {
        "1+0" => ("1+0", true, 60_000, 0),
        "2+1" => ("2+1", true, 120_000, 1_000),
        "3+0" => ("3+0", true, 180_000, 0),
        "3+2" => ("3+2", true, 180_000, 2_000),
        "5+0" => ("5+0", true, 300_000, 0),
        "5+3" => ("5+3", true, 300_000, 3_000),
        "10+0" => ("10+0", true, 600_000, 0),
        "10+5" => ("10+5", true, 600_000, 5_000),
        "15+10" => ("15+10", true, 900_000, 10_000),
        "armageddon" => ("armageddon", true, 300_000, 0),
        _ => ("off", false, 0, 0),
    }
}

#[derive(Debug, Clone)]
struct ChessClock {
    enabled: bool,
    increment_ms: u64,
    white_remaining_ms: u64,
    black_remaining_ms: u64,
    active_color: Option<PieceColor>,
    active_since_epoch_ms: Option<u64>,
    active_since_instant: Option<Instant>,
}

#[derive(Debug, Clone)]
struct MatchState {
    bot_turn_at: Instant,
    match_id: String,
    revision: u64,
    created_at_ms: u64,
    started_at_ms: u64,
    ended_at_ms: Option<u64>,
    board: [[Option<Piece>; 8]; 8],
    turn: PieceColor,
    castling: CastlingRights,
    ep_target: Option<SquarePos>,
    half_move_clock: u32,
    full_move_number: u32,
    position_counts: HashMap<String, u32>,
    move_history: Vec<RecordedMove>,
    last_move: Option<(SquarePos, SquarePos)>,
    captured_w: Vec<PieceType>,
    captured_b: Vec<PieceType>,
    is_check: bool,
    status: String,
    result_reason: Option<String>,
    winner: Option<PieceColor>,
    draw_offer_by: Option<PieceColor>,
    clocks: ChessClock,
    player_colors: HashMap<String, PieceColor>,
}

pub struct CaturEngine {
    phase: String, // "lobby" | "playing" | "finished"
    config: ChessConfig,
    match_state: Option<MatchState>,
    player_colors: HashMap<String, PieceColor>,
    player_wins: HashMap<String, u32>,
    player_draws: HashMap<String, u32>,
    series_draws: u32,
    scored_match_id: Option<String>,
    seen_actions: HashSet<String>,
    tournament_mode: bool,
    is_armageddon: bool,
    clocks_paused: bool,
}

impl CaturEngine {
    pub fn new(_max_players: usize, config: &Value) -> Result<Self, GameError> {
        let mut engine = Self {
            phase: "lobby".to_string(),
            config: ChessConfig::default(),
            match_state: None,
            player_colors: HashMap::new(),
            player_wins: HashMap::new(),
            player_draws: HashMap::new(),
            series_draws: 0,
            scored_match_id: None,
            seen_actions: HashSet::new(),
            tournament_mode: false,
            is_armageddon: false,
            clocks_paused: false,
        };
        engine.update_config(config, 2)?;
        Ok(engine)
    }

    fn record_outcome_if_needed(&mut self) {
        let is_armageddon = self.is_armageddon;
        let scored_already = {
            let Some(ms) = self.match_state.as_mut() else {
                return;
            };
            if ms.status == "PLAYING" {
                return;
            }
            if self.scored_match_id.as_deref() == Some(ms.match_id.as_str()) {
                true
            } else {
                if is_armageddon && ms.winner.is_none() {
                    // Section 7.1: In Armageddon, any draw counts as a win for Black!
                    ms.winner = Some(PieceColor::B);
                    ms.result_reason = Some("ARMAGEDDON_DRAW_BLACK_WIN".to_string());
                }
                false
            }
        };
        if scored_already {
            return;
        }
        let Some(ms) = &self.match_state else {
            return;
        };
        self.scored_match_id = Some(ms.match_id.clone());
        if let Some(win_color) = ms.winner {
            if let Some((pid, _)) = ms.player_colors.iter().find(|&(_, &c)| c == win_color) {
                *self.player_wins.entry(pid.clone()).or_insert(0) += 1;
            }
        } else {
            self.series_draws += 1;
            for pid in ms.player_colors.keys() {
                *self.player_draws.entry(pid.clone()).or_insert(0) += 1;
            }
        }
    }

    fn initial_board() -> [[Option<Piece>; 8]; 8] {
        let mut board = [[None; 8]; 8];
        let back = [
            PieceType::R,
            PieceType::N,
            PieceType::B,
            PieceType::Q,
            PieceType::K,
            PieceType::B,
            PieceType::N,
            PieceType::R,
        ];
        for (c, &kind) in back.iter().enumerate() {
            board[0][c] = Some(Piece { color: PieceColor::B, kind });
            board[1][c] = Some(Piece { color: PieceColor::B, kind: PieceType::P });
            board[6][c] = Some(Piece { color: PieceColor::W, kind: PieceType::P });
            board[7][c] = Some(Piece { color: PieceColor::W, kind });
        }
        board
    }

    fn find_king(board: &[[Option<Piece>; 8]; 8], color: PieceColor) -> Option<SquarePos> {
        for (r, row) in board.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                if let Some(p) = cell {
                    if p.color == color && p.kind == PieceType::K {
                        return Some(SquarePos { row: r, col: c });
                    }
                }
            }
        }
        None
    }

    fn is_square_attacked(board: &[[Option<Piece>; 8]; 8], target: SquarePos, by: PieceColor) -> bool {
        let r = target.row as isize;
        let c = target.col as isize;

        let pawn_r = if by == PieceColor::W { r + 1 } else { r - 1 };
        if (0..8).contains(&pawn_r) {
            for dc in [-1, 1] {
                let pc = c + dc;
                if (0..8).contains(&pc) {
                    if let Some(p) = board[pawn_r as usize][pc as usize] {
                        if p.color == by && p.kind == PieceType::P {
                            return true;
                        }
                    }
                }
            }
        }

        let knight_offsets = [(-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)];
        for (dr, dc) in knight_offsets {
            let nr = r + dr;
            let nc = c + dc;
            if (0..8).contains(&nr) && (0..8).contains(&nc) {
                if let Some(p) = board[nr as usize][nc as usize] {
                    if p.color == by && p.kind == PieceType::N {
                        return true;
                    }
                }
            }
        }

        let ortho = [(-1, 0), (1, 0), (0, -1), (0, 1)];
        for (dr, dc) in ortho {
            let mut nr = r + dr;
            let mut nc = c + dc;
            while (0..8).contains(&nr) && (0..8).contains(&nc) {
                if let Some(p) = board[nr as usize][nc as usize] {
                    if p.color == by && matches!(p.kind, PieceType::R | PieceType::Q) {
                        return true;
                    }
                    break;
                }
                nr += dr;
                nc += dc;
            }
        }

        let diag = [(-1, -1), (-1, 1), (1, -1), (1, 1)];
        for (dr, dc) in diag {
            let mut nr = r + dr;
            let mut nc = c + dc;
            while (0..8).contains(&nr) && (0..8).contains(&nc) {
                if let Some(p) = board[nr as usize][nc as usize] {
                    if p.color == by && matches!(p.kind, PieceType::B | PieceType::Q) {
                        return true;
                    }
                    break;
                }
                nr += dr;
                nc += dc;
            }
        }

        for dr in -1..=1 {
            for dc in -1..=1 {
                if dr == 0 && dc == 0 {
                    continue;
                }
                let nr = r + dr;
                let nc = c + dc;
                if (0..8).contains(&nr) && (0..8).contains(&nc) {
                    if let Some(p) = board[nr as usize][nc as usize] {
                        if p.color == by && p.kind == PieceType::K {
                            return true;
                        }
                    }
                }
            }
        }
        false
    }

    fn is_in_check(board: &[[Option<Piece>; 8]; 8], color: PieceColor) -> bool {
        Self::find_king(board, color)
            .is_some_and(|kp| Self::is_square_attacked(board, kp, color.opp()))
    }

    fn simulate_move(board: &[[Option<Piece>; 8]; 8], mv: &CandidateMove) -> [[Option<Piece>; 8]; 8] {
        let mut next = *board;
        let moving = next[mv.from.row][mv.from.col].unwrap();
        next[mv.from.row][mv.from.col] = None;
        if mv.is_en_passant {
            next[mv.from.row][mv.to.col] = None;
        }
        if mv.is_castle == Some('K') {
            let rook = next[mv.from.row][7];
            next[mv.from.row][7] = None;
            next[mv.from.row][5] = rook;
        } else if mv.is_castle == Some('Q') {
            let rook = next[mv.from.row][0];
            next[mv.from.row][0] = None;
            next[mv.from.row][3] = rook;
        }
        next[mv.to.row][mv.to.col] = Some(Piece {
            color: moving.color,
            kind: mv.promotion.unwrap_or(moving.kind),
        });
        next
    }

    fn generate_pseudo_legal(
        board: &[[Option<Piece>; 8]; 8],
        color: PieceColor,
        castling: CastlingRights,
        ep: Option<SquarePos>,
    ) -> Vec<CandidateMove> {
        let mut moves = Vec::with_capacity(48);
        let enemy = color.opp();
        let promos = [PieceType::Q, PieceType::R, PieceType::B, PieceType::N];

        for (r, row_arr) in board.iter().enumerate() {
            for (c, cell) in row_arr.iter().enumerate() {
                let Some(piece) = cell else { continue };
                if piece.color != color {
                    continue;
                }
                let from = SquarePos { row: r, col: c };
                match piece.kind {
                    PieceType::P => {
                        let dir: isize = if color == PieceColor::W { -1 } else { 1 };
                        let start_row = if color == PieceColor::W { 6 } else { 1 };
                        let promo_row = if color == PieceColor::W { 0 } else { 7 };
                        let one_r = (r as isize + dir) as usize;
                        if one_r < 8 && board[one_r][c].is_none() {
                            if one_r == promo_row {
                                for &pr in &promos {
                                    moves.push(CandidateMove {
                                        from,
                                        to: SquarePos { row: one_r, col: c },
                                        piece: PieceType::P,
                                        color,
                                        captured: None,
                                        promotion: Some(pr),
                                        is_castle: None,
                                        is_en_passant: false,
                                    });
                                }
                            } else {
                                moves.push(CandidateMove {
                                    from,
                                    to: SquarePos { row: one_r, col: c },
                                    piece: PieceType::P,
                                    color,
                                    captured: None,
                                    promotion: None,
                                    is_castle: None,
                                    is_en_passant: false,
                                });
                                if r == start_row {
                                    let two_r = (r as isize + dir * 2) as usize;
                                    if board[two_r][c].is_none() {
                                        moves.push(CandidateMove {
                                            from,
                                            to: SquarePos { row: two_r, col: c },
                                            piece: PieceType::P,
                                            color,
                                            captured: None,
                                            promotion: None,
                                            is_castle: None,
                                            is_en_passant: false,
                                        });
                                    }
                                }
                            }
                        }
                        for dc in [-1isize, 1] {
                            let nc_i = c as isize + dc;
                            if !(0..8).contains(&nc_i) || one_r >= 8 {
                                continue;
                            }
                            let nc = nc_i as usize;
                            if let Some(target) = board[one_r][nc] {
                                if target.color == enemy && target.kind != PieceType::K {
                                    if one_r == promo_row {
                                        for &pr in &promos {
                                            moves.push(CandidateMove {
                                                from,
                                                to: SquarePos { row: one_r, col: nc },
                                                piece: PieceType::P,
                                                color,
                                                captured: Some(target.kind),
                                                promotion: Some(pr),
                                                is_castle: None,
                                                is_en_passant: false,
                                            });
                                        }
                                    } else {
                                        moves.push(CandidateMove {
                                            from,
                                            to: SquarePos { row: one_r, col: nc },
                                            piece: PieceType::P,
                                            color,
                                            captured: Some(target.kind),
                                            promotion: None,
                                            is_castle: None,
                                            is_en_passant: false,
                                        });
                                    }
                                }
                            } else if let Some(ep_sq) = ep {
                                if ep_sq.row == one_r && ep_sq.col == nc {
                                    if let Some(adj) = board[r][nc] {
                                        if adj.color == enemy && adj.kind == PieceType::P {
                                            moves.push(CandidateMove {
                                                from,
                                                to: SquarePos { row: one_r, col: nc },
                                                piece: PieceType::P,
                                                color,
                                                captured: Some(PieceType::P),
                                                promotion: None,
                                                is_castle: None,
                                                is_en_passant: true,
                                            });
                                        }
                                    }
                                }
                            }
                        }
                    }
                    PieceType::N => {
                        let offs = [(-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)];
                        for (dr, dc) in offs {
                            let nr = r as isize + dr;
                            let nc = c as isize + dc;
                            if !(0..8).contains(&nr) || !(0..8).contains(&nc) {
                                continue;
                            }
                            let (ur, uc) = (nr as usize, nc as usize);
                            match board[ur][uc] {
                                None => moves.push(CandidateMove {
                                    from,
                                    to: SquarePos { row: ur, col: uc },
                                    piece: PieceType::N,
                                    color,
                                    captured: None,
                                    promotion: None,
                                    is_castle: None,
                                    is_en_passant: false,
                                }),
                                Some(t) if t.color == enemy && t.kind != PieceType::K => {
                                    moves.push(CandidateMove {
                                        from,
                                        to: SquarePos { row: ur, col: uc },
                                        piece: PieceType::N,
                                        color,
                                        captured: Some(t.kind),
                                        promotion: None,
                                        is_castle: None,
                                        is_en_passant: false,
                                    });
                                }
                                _ => {}
                            }
                        }
                    }
                    PieceType::B | PieceType::R | PieceType::Q => {
                        let dirs: &[(isize, isize)] = match piece.kind {
                            PieceType::B => &[(-1, -1), (-1, 1), (1, -1), (1, 1)],
                            PieceType::R => &[(-1, 0), (1, 0), (0, -1), (0, 1)],
                            _ => &[(-1, -1), (-1, 1), (1, -1), (1, 1), (-1, 0), (1, 0), (0, -1), (0, 1)],
                        };
                        for &(dr, dc) in dirs {
                            let mut nr = r as isize + dr;
                            let mut nc = c as isize + dc;
                            while (0..8).contains(&nr) && (0..8).contains(&nc) {
                                let (ur, uc) = (nr as usize, nc as usize);
                                match board[ur][uc] {
                                    None => moves.push(CandidateMove {
                                        from,
                                        to: SquarePos { row: ur, col: uc },
                                        piece: piece.kind,
                                        color,
                                        captured: None,
                                        promotion: None,
                                        is_castle: None,
                                        is_en_passant: false,
                                    }),
                                    Some(t) => {
                                        if t.color == enemy && t.kind != PieceType::K {
                                            moves.push(CandidateMove {
                                                from,
                                                to: SquarePos { row: ur, col: uc },
                                                piece: piece.kind,
                                                color,
                                                captured: Some(t.kind),
                                                promotion: None,
                                                is_castle: None,
                                                is_en_passant: false,
                                            });
                                        }
                                        break;
                                    }
                                }
                                nr += dr;
                                nc += dc;
                            }
                        }
                    }
                    PieceType::K => {
                        for dr in -1..=1 {
                            for dc in -1..=1 {
                                if dr == 0 && dc == 0 {
                                    continue;
                                }
                                let nr = r as isize + dr;
                                let nc = c as isize + dc;
                                if !(0..8).contains(&nr) || !(0..8).contains(&nc) {
                                    continue;
                                }
                                let (ur, uc) = (nr as usize, nc as usize);
                                match board[ur][uc] {
                                    None => moves.push(CandidateMove {
                                        from,
                                        to: SquarePos { row: ur, col: uc },
                                        piece: PieceType::K,
                                        color,
                                        captured: None,
                                        promotion: None,
                                        is_castle: None,
                                        is_en_passant: false,
                                    }),
                                    Some(t) if t.color == enemy && t.kind != PieceType::K => {
                                        moves.push(CandidateMove {
                                            from,
                                            to: SquarePos { row: ur, col: uc },
                                            piece: PieceType::K,
                                            color,
                                            captured: Some(t.kind),
                                            promotion: None,
                                            is_castle: None,
                                            is_en_passant: false,
                                        });
                                    }
                                    _ => {}
                                }
                            }
                        }
                        let home_row = if color == PieceColor::W { 7 } else { 0 };
                        if r == home_row && c == 4 {
                            let can_k = if color == PieceColor::W { castling.w_k } else { castling.b_k };
                            let can_q = if color == PieceColor::W { castling.w_q } else { castling.b_q };
                            if can_k
                                && board[home_row][7] == Some(Piece { color, kind: PieceType::R })
                                && board[home_row][5].is_none()
                                && board[home_row][6].is_none()
                            {
                                moves.push(CandidateMove {
                                    from,
                                    to: SquarePos { row: home_row, col: 6 },
                                    piece: PieceType::K,
                                    color,
                                    captured: None,
                                    promotion: None,
                                    is_castle: Some('K'),
                                    is_en_passant: false,
                                });
                            }
                            if can_q
                                && board[home_row][0] == Some(Piece { color, kind: PieceType::R })
                                && board[home_row][1].is_none()
                                && board[home_row][2].is_none()
                                && board[home_row][3].is_none()
                            {
                                moves.push(CandidateMove {
                                    from,
                                    to: SquarePos { row: home_row, col: 2 },
                                    piece: PieceType::K,
                                    color,
                                    captured: None,
                                    promotion: None,
                                    is_castle: Some('Q'),
                                    is_en_passant: false,
                                });
                            }
                        }
                    }
                }
            }
        }
        moves
    }

    fn generate_legal(
        board: &[[Option<Piece>; 8]; 8],
        color: PieceColor,
        castling: CastlingRights,
        ep: Option<SquarePos>,
    ) -> Vec<CandidateMove> {
        let enemy = color.opp();
        Self::generate_pseudo_legal(board, color, castling, ep)
            .into_iter()
            .filter(|mv| {
                if let Some(side) = mv.is_castle {
                    let row = mv.from.row;
                    if Self::is_square_attacked(board, SquarePos { row, col: 4 }, enemy) {
                        return false;
                    }
                    let (t_col, d_col) = if side == 'K' { (5, 6) } else { (3, 2) };
                    if Self::is_square_attacked(board, SquarePos { row, col: t_col }, enemy)
                        || Self::is_square_attacked(board, SquarePos { row, col: d_col }, enemy)
                    {
                        return false;
                    }
                }
                let sim = Self::simulate_move(board, mv);
                Self::find_king(&sim, color)
                    .is_some_and(|kp| !Self::is_square_attacked(&sim, kp, enemy))
            })
            .collect()
    }

    fn placement_str(board: &[[Option<Piece>; 8]; 8]) -> String {
        let mut rows = Vec::with_capacity(8);
        for row in board {
            let mut s = String::new();
            let mut empty = 0u8;
            for cell in row {
                if let Some(p) = cell {
                    if empty > 0 {
                        s.push_str(&empty.to_string());
                        empty = 0;
                    }
                    let ch = p.kind.as_char();
                    s.push(if p.color == PieceColor::W {
                        ch.to_ascii_uppercase()
                    } else {
                        ch
                    });
                } else {
                    empty += 1;
                }
            }
            if empty > 0 {
                s.push_str(&empty.to_string());
            }
            rows.push(s);
        }
        rows.join("/")
    }

    fn position_key(
        board: &[[Option<Piece>; 8]; 8],
        turn: PieceColor,
        castling: CastlingRights,
        ep: Option<SquarePos>,
        legal: &[CandidateMove],
    ) -> String {
        let ep_part = if let Some(sq) = ep {
            if legal.iter().any(|m| m.is_en_passant) {
                sq.to_algebraic()
            } else {
                "-".to_string()
            }
        } else {
            "-".to_string()
        };
        format!(
            "{} {} {} {}",
            Self::placement_str(board),
            turn.as_str(),
            castling.as_fen(),
            ep_part
        )
    }

    fn fen_of(ms: &MatchState) -> String {
        let ep_part = ms
            .ep_target
            .map(|s| s.to_algebraic())
            .unwrap_or_else(|| "-".to_string());
        format!(
            "{} {} {} {} {} {}",
            Self::placement_str(&ms.board),
            ms.turn.as_str(),
            ms.castling.as_fen(),
            ep_part,
            ms.half_move_clock,
            ms.full_move_number
        )
    }

    fn is_dead_position(board: &[[Option<Piece>; 8]; 8]) -> bool {
        let mut minors: Vec<(PieceType, usize)> = Vec::new();
        for (r, row) in board.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                let Some(p) = cell else { continue };
                if p.kind == PieceType::K {
                    continue;
                }
                if !matches!(p.kind, PieceType::B | PieceType::N) {
                    return false;
                }
                minors.push((p.kind, (r + c) % 2));
            }
        }
        if minors.is_empty() {
            return true;
        }
        if minors.len() == 1 {
            return true;
        }
        if minors.iter().all(|(k, _)| *k == PieceType::B) {
            let first = minors[0].1;
            return minors.iter().all(|(_, sq)| *sq == first);
        }
        false
    }

    fn is_timeout_dead_position(board: &[[Option<Piece>; 8]; 8], winner: PieceColor) -> bool {
        if Self::is_dead_position(board) {
            return true;
        }
        let mut w_minors = Vec::new();
        let mut l_minors = Vec::new();
        for (r, row) in board.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                let Some(p) = cell else { continue };
                if p.kind == PieceType::K {
                    continue;
                }
                let entry = (p.kind, (r + c) % 2);
                if p.color == winner {
                    if !matches!(p.kind, PieceType::B | PieceType::N) {
                        return false;
                    }
                    w_minors.push(entry);
                } else {
                    l_minors.push(entry);
                }
            }
        }
        if w_minors.is_empty() {
            return true;
        }
        if w_minors.len() == 1 {
            if l_minors.is_empty() {
                return true;
            }
            if w_minors[0].0 == PieceType::B
                && l_minors
                    .iter()
                    .all(|(k, sq)| *k == PieceType::B && *sq == w_minors[0].1)
            {
                return true;
            }
        }
        false
    }

    fn compute_san(
        mv: &CandidateMove,
        legal_before: &[CandidateMove],
        next_board: &[[Option<Piece>; 8]; 8],
        next_turn: PieceColor,
        next_legal: &[CandidateMove],
    ) -> String {
        let mut base = if mv.is_castle == Some('K') {
            "O-O".to_string()
        } else if mv.is_castle == Some('Q') {
            "O-O-O".to_string()
        } else if mv.piece == PieceType::P {
            let dest = mv.to.to_algebraic();
            let mut s = if mv.captured.is_some() || mv.is_en_passant {
                format!("{}x{dest}", FILES[mv.from.col])
            } else {
                dest
            };
            if let Some(pr) = mv.promotion {
                s.push('=');
                s.push(pr.as_char().to_ascii_uppercase());
            }
            s
        } else {
            let letter = mv.piece.as_char().to_ascii_uppercase();
            let others: Vec<&CandidateMove> = legal_before
                .iter()
                .filter(|m| {
                    m.piece == mv.piece
                        && m.to == mv.to
                        && (m.from.row != mv.from.row || m.from.col != mv.from.col)
                })
                .collect();
            let mut dis = String::new();
            if !others.is_empty() {
                let same_file = others.iter().any(|m| m.from.col == mv.from.col);
                let same_rank = others.iter().any(|m| m.from.row == mv.from.row);
                if !same_file {
                    dis.push(FILES[mv.from.col]);
                } else if !same_rank {
                    dis.push_str(&(8 - mv.from.row).to_string());
                } else {
                    dis = mv.from.to_algebraic();
                }
            }
            let cap = if mv.captured.is_some() { "x" } else { "" };
            format!("{letter}{dis}{cap}{}", mv.to.to_algebraic())
        };
        if Self::is_in_check(next_board, next_turn) {
            base.push(if next_legal.is_empty() { '#' } else { '+' });
        }
        base
    }

    fn settle_clock(ms: &mut MatchState, now_inst: Instant) -> Option<PieceColor> {
        if !ms.clocks.enabled || ms.status != "PLAYING" {
            return None;
        }
        let Some(active) = ms.clocks.active_color else {
            return None;
        };
        let elapsed_ms = ms
            .clocks
            .active_since_instant
            .map(|t| now_inst.saturating_duration_since(t).as_millis() as u64)
            .unwrap_or(0);
        ms.clocks.active_since_instant = Some(now_inst);
        ms.clocks.active_since_epoch_ms = Some(now_epoch_ms());
        match active {
            PieceColor::W => {
                ms.clocks.white_remaining_ms = ms.clocks.white_remaining_ms.saturating_sub(elapsed_ms);
                if ms.clocks.white_remaining_ms == 0 {
                    return Some(PieceColor::W);
                }
            }
            PieceColor::B => {
                ms.clocks.black_remaining_ms = ms.clocks.black_remaining_ms.saturating_sub(elapsed_ms);
                if ms.clocks.black_remaining_ms == 0 {
                    return Some(PieceColor::B);
                }
            }
        }
        None
    }

    fn apply_timeout(ms: &mut MatchState, timed_out: PieceColor) {
        let cand_winner = timed_out.opp();
        let dead = Self::is_timeout_dead_position(&ms.board, cand_winner);
        ms.status = if dead {
            "DRAW_TIMEOUT_DEAD_POSITION".to_string()
        } else {
            "TIMEOUT".to_string()
        };
        ms.result_reason = Some(if dead {
            "TIMEOUT_DEAD_POSITION".to_string()
        } else {
            "TIMEOUT".to_string()
        });
        ms.winner = if dead { None } else { Some(cand_winner) };
        ms.ended_at_ms = Some(now_epoch_ms());
        ms.draw_offer_by = None;
        ms.clocks.active_color = None;
        ms.clocks.active_since_instant = None;
        ms.clocks.active_since_epoch_ms = None;
    }

    fn bot_evaluation(board: &[[Option<Piece>; 8]; 8], turn: PieceColor) -> i32 {
        board.iter().enumerate().map(|(row, rank)| {
            rank.iter().enumerate().filter_map(|(col, square)| {
                let p = square.as_ref()?;
                let center = 14 - (2 * row as i32 - 7).abs() - (2 * col as i32 - 7).abs();
                let progress = if p.color == PieceColor::W { 6 - row as i32 } else { row as i32 - 1 };
                let score = match p.kind {
                    PieceType::P => 100 + center + 6 * progress,
                    PieceType::N => 320 + 4 * center,
                    PieceType::B => 330 + 3 * center,
                    PieceType::R => 500 + center,
                    PieceType::Q => 900 + center,
                    PieceType::K => -center,
                };
                Some(if p.color == turn { score } else { -score })
            }).sum::<i32>()
        }).sum()
    }

    fn bot_search(
        board: &[[Option<Piece>; 8]; 8], turn: PieceColor, rights: (CastlingRights, Option<SquarePos>),
        depth: u8, mut alpha: i32, beta: i32, deadline: Instant,
    ) -> Option<i32> {
        if Instant::now() >= deadline {
            return None;
        }
        let mut legal = Self::generate_legal(board, turn, rights.0, rights.1);
        if legal.is_empty() {
            return Some(if Self::is_in_check(board, turn) { -100_000 - i32::from(depth) } else { 0 });
        }
        if Self::is_dead_position(board) {
            return Some(0);
        }
        if depth == 0 {
            return Some(Self::bot_evaluation(board, turn));
        }
        legal.sort_by_key(|mv| !(mv.captured.is_some() || mv.promotion.is_some()));
        let mut best = -200_000;
        for mv in &legal {
            let child = Self::simulate_move(board, mv);
            let score = -Self::bot_search(&child, turn.opp(), Self::next_move_rights(rights.0, mv), depth - 1, -beta, -alpha, deadline)?;
            best = best.max(score);
            alpha = alpha.max(best);
            if alpha >= beta {
                break;
            }
        }
        Some(best)
    }

    fn choose_bot_move(&self, ms: &MatchState) -> Option<(String, CandidateMove)> {
        let id = "bot_catur";
        if ms.player_colors.get(id) != Some(&ms.turn) {
            return None;
        }
        let (max_depth, budget_ms) = match self.config.bot_difficulty.as_str() {
            "EASY" => (1, 30),
            "HARD" => (3, 90),
            "MASTER" => (5, 150),
            _ => (2, 60),
        };
        let deadline = Instant::now() + Duration::from_millis(budget_ms);
        let mut legal = Self::generate_legal(&ms.board, ms.turn, ms.castling, ms.ep_target);
        legal.sort_by_key(|mv| !(mv.captured.is_some() || mv.promotion.is_some()));
        let mut best = legal.first()?.clone();
        for depth in 1..=max_depth {
            let mut scored = Vec::with_capacity(legal.len());
            let mut alpha = -200_000;
            for mv in &legal {
                let child = Self::simulate_move(&ms.board, mv);
                let Some(score) = Self::bot_search(&child, ms.turn.opp(), Self::next_move_rights(ms.castling, mv), depth - 1, -200_000, -alpha, deadline) else {
                    return Some((id.to_string(), best));
                };
                if max_depth > 1 {
                    alpha = alpha.max(-score);
                }
                scored.push((-score, mv.clone()));
            }
            scored.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
            let choice = if max_depth == 1 && scored[0].0 < 100_000 {
                rand::rng().random_range(0..scored.len().min(3))
            } else {
                0
            };
            best = scored[choice].1.clone();
            legal = scored.iter().map(|(_, mv)| mv.clone()).collect();
            if scored[0].0 >= 100_000 {
                break;
            }
        }
        Some((id.to_string(), best))
    }

    fn next_move_rights(mut castling: CastlingRights, mv: &CandidateMove) -> (CastlingRights, Option<SquarePos>) {
        if mv.piece == PieceType::K {
            if mv.color == PieceColor::W {
                castling.w_k = false;
                castling.w_q = false;
            } else {
                castling.b_k = false;
                castling.b_q = false;
            }
        }
        if mv.piece == PieceType::R {
            if mv.color == PieceColor::W && mv.from.row == 7 && mv.from.col == 7 {
                castling.w_k = false;
            }
            if mv.color == PieceColor::W && mv.from.row == 7 && mv.from.col == 0 {
                castling.w_q = false;
            }
            if mv.color == PieceColor::B && mv.from.row == 0 && mv.from.col == 7 {
                castling.b_k = false;
            }
            if mv.color == PieceColor::B && mv.from.row == 0 && mv.from.col == 0 {
                castling.b_q = false;
            }
        }
        if mv.to.row == 7 && mv.to.col == 7 {
            castling.w_k = false;
        }
        if mv.to.row == 7 && mv.to.col == 0 {
            castling.w_q = false;
        }
        if mv.to.row == 0 && mv.to.col == 7 {
            castling.b_k = false;
        }
        if mv.to.row == 0 && mv.to.col == 0 {
            castling.b_q = false;
        }

        let ep_target = if mv.piece == PieceType::P && mv.from.row.abs_diff(mv.to.row) == 2 {
            Some(SquarePos {
                row: (mv.from.row + mv.to.row) / 2,
                col: mv.from.col,
            })
        } else {
            None
        };

        (castling, ep_target)
    }

    fn execute_move(
        ms: &mut MatchState,
        mv: &CandidateMove,
        legal_before: &[CandidateMove],
        now_inst: Instant,
        tournament_mode: bool,
    ) {
        let next_board = Self::simulate_move(&ms.board, mv);
        (ms.castling, ms.ep_target) = Self::next_move_rights(ms.castling, mv);

        if mv.piece == PieceType::P || mv.captured.is_some() || mv.is_en_passant {
            ms.half_move_clock = 0;
        } else {
            ms.half_move_clock += 1;
        }
        if mv.color == PieceColor::B {
            ms.full_move_number += 1;
        }

        let next_turn = ms.turn.opp();
        if let Some(cap) = mv.captured {
            match next_turn {
                PieceColor::W => ms.captured_w.push(cap),
                PieceColor::B => ms.captured_b.push(cap),
            }
        } else if mv.is_en_passant {
            match next_turn {
                PieceColor::W => ms.captured_w.push(PieceType::P),
                PieceColor::B => ms.captured_b.push(PieceType::P),
            }
        }

        ms.board = next_board;
        ms.turn = next_turn;
        ms.last_move = Some((mv.from, mv.to));
        ms.draw_offer_by = None;

        let next_legal = Self::generate_legal(&ms.board, ms.turn, ms.castling, ms.ep_target);
        let key = Self::position_key(&ms.board, ms.turn, ms.castling, ms.ep_target, &next_legal);
        let count = ms.position_counts.entry(key).or_insert(0);
        *count += 1;
        let rep_count = *count;

        ms.is_check = Self::is_in_check(&ms.board, ms.turn);
        let san = Self::compute_san(mv, legal_before, &ms.board, ms.turn, &next_legal);
        ms.move_history.push(RecordedMove {
            from: mv.from,
            to: mv.to,
            piece: mv.piece,
            color: mv.color,
            captured: mv.captured,
            promotion: mv.promotion,
            is_castle: mv.is_castle.map(|c| if c == 'K' { "K".to_string() } else { "Q".to_string() }),
            is_en_passant: mv.is_en_passant,
            san,
        });

        if ms.clocks.enabled {
            match mv.color {
                PieceColor::W => ms.clocks.white_remaining_ms += ms.clocks.increment_ms,
                PieceColor::B => ms.clocks.black_remaining_ms += ms.clocks.increment_ms,
            }
            ms.clocks.active_color = Some(ms.turn);
            ms.clocks.active_since_instant = Some(now_inst);
            ms.clocks.active_since_epoch_ms = Some(now_epoch_ms());
        }

        if next_legal.is_empty() {
            ms.status = if ms.is_check {
                "CHECKMATE".to_string()
            } else {
                "STALEMATE".to_string()
            };
            ms.result_reason = Some(ms.status.clone());
            ms.winner = if ms.is_check { Some(mv.color) } else { None };
            ms.ended_at_ms = Some(now_epoch_ms());
            ms.clocks.active_color = None;
            ms.clocks.active_since_instant = None;
        } else if Self::is_dead_position(&ms.board) {
            ms.status = "DRAW_DEAD_POSITION".to_string();
            ms.result_reason = Some("DEAD_POSITION".to_string());
            ms.winner = None;
            ms.ended_at_ms = Some(now_epoch_ms());
            ms.clocks.active_color = None;
        } else if rep_count >= 5 {
            ms.status = "DRAW_FIVEFOLD_REPETITION".to_string();
            ms.result_reason = Some("FIVEFOLD_REPETITION".to_string());
            ms.winner = None;
            ms.ended_at_ms = Some(now_epoch_ms());
            ms.clocks.active_color = None;
        } else if ms.half_move_clock >= 150 {
            ms.status = "DRAW_SEVENTY_FIVE_MOVE".to_string();
            ms.result_reason = Some("SEVENTY_FIVE_MOVE".to_string());
            ms.winner = None;
            ms.ended_at_ms = Some(now_epoch_ms());
            ms.clocks.active_color = None;
        } else if tournament_mode && rep_count >= 3 {
            ms.status = "DRAW_THREEFOLD_CLAIM".to_string();
            ms.result_reason = Some("THREEFOLD_REPETITION".to_string());
            ms.winner = None;
            ms.ended_at_ms = Some(now_epoch_ms());
            ms.clocks.active_color = None;
        } else if tournament_mode && ms.half_move_clock >= 100 {
            ms.status = "DRAW_FIFTY_MOVE_CLAIM".to_string();
            ms.result_reason = Some("FIFTY_MOVE_RULE".to_string());
            ms.winner = None;
            ms.ended_at_ms = Some(now_epoch_ms());
            ms.clocks.active_color = None;
        }
    }

    fn apply_armageddon_if_draw(is_armageddon: bool, ms: &mut MatchState) {
        if ms.status != "PLAYING" && is_armageddon && ms.winner.is_none() {
            ms.winner = Some(PieceColor::B);
            ms.result_reason = Some("ARMAGEDDON_DRAW_BLACK_WIN".to_string());
        }
    }

    fn spawn_match(&mut self, players: &[RoomPlayerMeta], swap_colors: bool) {
        if swap_colors && players.len() == 2 {
            let c0 = self.player_colors.get(&players[0].id).copied().unwrap_or(PieceColor::W);
            let c1 = self.player_colors.get(&players[1].id).copied().unwrap_or(PieceColor::B);
            self.player_colors.insert(players[0].id.clone(), c1);
            self.player_colors.insert(players[1].id.clone(), c0);
        } else if players.len() == 2 {
            let host_color = match self.config.side_selection.as_str() {
                "BLACK" => PieceColor::B,
                "RANDOM" => {
                    if rand::rng().random_bool(0.5) {
                        PieceColor::W
                    } else {
                        PieceColor::B
                    }
                }
                _ => PieceColor::W,
            };
            self.player_colors.insert(players[0].id.clone(), host_color);
            self.player_colors.insert(players[1].id.clone(), host_color.opp());
        }

        let now_ms = now_epoch_ms();
        let now_inst = Instant::now();
        let board = Self::initial_board();
        let castling = CastlingRights {
            w_k: true,
            w_q: true,
            b_k: true,
            b_q: true,
        };
        let legal = Self::generate_legal(&board, PieceColor::W, castling, None);
        let key = Self::position_key(&board, PieceColor::W, castling, None, &legal);
        let mut counts = HashMap::new();
        counts.insert(key, 1);

        self.match_state = Some(MatchState {
            bot_turn_at: now_inst + Duration::from_millis(350),
            match_id: format!("catur_{}", Uuid::new_v4().simple()),
            revision: 0,
            created_at_ms: now_ms,
            started_at_ms: now_ms,
            ended_at_ms: None,
            board,
            turn: PieceColor::W,
            castling,
            ep_target: None,
            half_move_clock: 0,
            full_move_number: 1,
            position_counts: counts,
            move_history: Vec::new(),
            last_move: None,
            captured_w: Vec::new(),
            captured_b: Vec::new(),
            is_check: false,
            status: "PLAYING".to_string(),
            result_reason: None,
            winner: None,
            draw_offer_by: None,
            clocks: ChessClock {
                enabled: self.config.time_enabled,
                increment_ms: self.config.increment_ms,
                white_remaining_ms: self.config.base_ms,
                black_remaining_ms: self.config.base_ms,
                active_color: if self.config.time_enabled {
                    Some(PieceColor::W)
                } else {
                    None
                },
                active_since_epoch_ms: if self.config.time_enabled { Some(now_ms) } else { None },
                active_since_instant: if self.config.time_enabled { Some(now_inst) } else { None },
            },
            player_colors: self.player_colors.clone(),
        });
        self.phase = "playing".to_string();
        self.scored_match_id = None;
        self.seen_actions.clear();
    }
}

impl GameEngine for CaturEngine {
    fn game_id(&self) -> GameId {
        GameId::Catur
    }

    fn status_str(&self) -> String {
        self.phase.clone()
    }

    fn summary_status(&self) -> &'static str {
        match self.phase.as_str() {
            "lobby" => "lobby",
            "finished" => "finished",
            _ => "playing",
        }
    }

    fn is_lobby(&self) -> bool {
        self.phase == "lobby"
    }

    fn summary_extra(&self) -> Value {
        json!({ "timePreset": self.config.time_preset })
    }

    fn on_player_joined(&mut self, _player: &RoomPlayerMeta) {}
    fn on_player_renamed(&mut self, _player_id: &str, _new_name: &str) {}
    fn on_player_left_lobby(&mut self, player_id: &str) {
        self.player_colors.remove(player_id);
        self.player_wins.remove(player_id);
        self.player_draws.remove(player_id);
    }

    fn on_player_surrender(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult {
        let mut changed = false;
        if let Some(ms) = self.match_state.as_mut() {
            if ms.status == "PLAYING" {
                let actor_color = ms
                    .player_colors
                    .get(player_id)
                    .copied()
                    .unwrap_or(PieceColor::W);
                ms.status = "RESIGNATION".to_string();
                ms.result_reason = Some("RESIGNATION".to_string());
                ms.winner = Some(actor_color.opp());
                ms.ended_at_ms = Some(now_epoch_ms());
                ms.revision += 1;
                ms.clocks.active_color = None;
                self.phase = "finished".to_string();
                if let Some(p) = players.iter_mut().find(|p| p.id == player_id) {
                    p.surrendered = true;
                }
                changed = true;
            }
        }
        if changed {
            self.record_outcome_if_needed();
            return EngineStepResult::changed();
        }
        EngineStepResult::unchanged()
    }

    fn on_host_reset_to_lobby(&mut self, players: &mut Vec<RoomPlayerMeta>) {
        self.phase = "lobby".to_string();
        self.match_state = None;
        players.retain(|p| !p.is_bot);
        for p in players.iter_mut() {
            p.surrendered = false;
            p.ready = false;
        }
    }

    fn update_config(&mut self, config: &Value, _max_players: usize) -> Result<(), GameError> {
        if let Some(fill) = config.get("fillWithBots").and_then(Value::as_bool) {
            self.config.fill_with_bots = fill && !self.tournament_mode;
        }
        if let Some(level) = config.get("botDifficulty").and_then(Value::as_str) {
            if matches!(level, "EASY" | "MEDIUM" | "HARD" | "MASTER") {
                self.config.bot_difficulty = level.to_string();
            }
        }
        if let Some(tp) = config.get("timePreset").and_then(|v| v.as_str()) {
            let (id, en, base, inc) = resolve_preset(tp);
            self.config.time_preset = id.to_string();
            self.config.time_enabled = en;
            self.config.base_ms = base;
            self.config.increment_ms = inc;
        }
        if let Some(side) = config.get("sideSelection").and_then(|v| v.as_str()) {
            if matches!(side, "WHITE" | "BLACK" | "RANDOM") {
                self.config.side_selection = side.to_string();
            }
        }
        if let Some(theme) = config.get("boardTheme").and_then(|v| v.as_str()) {
            if matches!(theme, "walnut" | "felt" | "slate") {
                self.config.board_theme = theme.to_string();
            }
        }
        if let Some(h) = config.get("showLegalHints").and_then(|v| v.as_bool()) {
            self.config.show_legal_hints = h;
        }
        if let Some(aq) = config.get("autoQueen").and_then(|v| v.as_bool()) {
            self.config.auto_queen = aq;
        }
        Ok(())
    }

    fn set_ready(&mut self, _player_id: &str, _ready: Option<bool>) -> Result<bool, GameError> {
        Ok(true)
    }

    fn start_game(&mut self, players: &mut Vec<RoomPlayerMeta>, config: &Value) -> Result<EngineStepResult, GameError> {
        if self.phase != "lobby" {
            return Err(GameError::new(
                "INVALID_PHASE",
                "Pertandingan sudah berjalan.",
                409,
            ));
        }
        self.update_config(config, 2)?;
        if players.len() == 1 && self.config.fill_with_bots && !self.tournament_mode {
            players.push(RoomPlayerMeta {
                id: "bot_catur".to_string(),
                name: "Bot Catur".to_string(),
                is_bot: true,
                connected: false,
                ready: true,
                surrendered: false,
            });
        }
        if players.len() != 2 {
            return Err(GameError::new(
                "CONFIG_INVALID",
                "Catur membutuhkan tepat 2 pemain.",
                400,
            ));
        }
        for p in players.iter_mut() {
            p.surrendered = false;
        }
        self.spawn_match(players, false);
        Ok(EngineStepResult::changed())
    }

    fn handle_action(
        &mut self,
        player_id: &str,
        msg: &ClientMessage,
        players: &mut Vec<RoomPlayerMeta>,
    ) -> Result<EngineStepResult, GameError> {
        match msg {
            ClientMessage::ChessRematch => {
                if self.phase != "finished" || players.len() != 2 {
                    return Err(GameError::new(
                        "INVALID_PHASE",
                        "Rematch hanya tersedia setelah pertandingan selesai.",
                        409,
                    ));
                }
                for p in players.iter_mut() {
                    p.surrendered = false;
                }
                self.spawn_match(players, true);
                return Ok(EngineStepResult::changed());
            }
            ClientMessage::ChessAction { action } => {
                let is_armageddon = self.is_armageddon;
                let tournament_mode = self.tournament_mode;
                let Some(ms) = self.match_state.as_mut() else {
                    return Err(GameError::new("INVALID_PHASE", "Pertandingan belum dimulai.", 409));
                };
                if let Some(aid) = action.get("actionId").and_then(|v| v.as_str()) {
                    if self.seen_actions.contains(aid) {
                        return Ok(EngineStepResult::unchanged());
                    }
                }
                if let Some(exp_rev) = action.get("expectedRevision").and_then(|v| v.as_u64()) {
                    if exp_rev != ms.revision {
                        return Err(GameError::new(
                            "STALE_REVISION",
                            "State permainan sudah berubah.",
                            409,
                        ));
                    }
                }
                if ms.status != "PLAYING" {
                    return Err(GameError::new("MATCH_FINISHED", "Pertandingan sudah selesai.", 409));
                }
                let actor_color = ms
                    .player_colors
                    .get(player_id)
                    .copied()
                    .ok_or_else(|| GameError::new("PLAYER_NOT_IN_ROOM", "Pemain tidak terdaftar.", 403))?;

                let action_type = action.get("type").and_then(|v| v.as_str()).unwrap_or("");
                let now_inst = Instant::now();
                if let Some(timed_out) = Self::settle_clock(ms, now_inst) {
                    Self::apply_timeout(ms, timed_out);
                    Self::apply_armageddon_if_draw(is_armageddon, ms);
                    ms.revision += 1;
                    self.phase = "finished".to_string();
                    self.record_outcome_if_needed();
                    return Ok(EngineStepResult::changed());
                }

                match action_type {
                    "RESIGN" => {
                        ms.status = "RESIGNATION".to_string();
                        ms.result_reason = Some("RESIGNATION".to_string());
                        ms.winner = Some(actor_color.opp());
                        ms.ended_at_ms = Some(now_epoch_ms());
                        ms.clocks.active_color = None;
                        self.phase = "finished".to_string();
                    }
                    "OFFER_DRAW" | "ACCEPT_DRAW" | "DECLINE_DRAW" if self.tournament_mode => {
                        return Err(GameError::new(
                            "DRAW_OFFER_DISABLED",
                            "Tawar remis tidak tersedia pada pertandingan turnamen.",
                            403,
                        ));
                    }
                    "OFFER_DRAW" => {
                        if ms.draw_offer_by == Some(actor_color) {
                            return Err(GameError::new("INVALID_ACTION", "Tawaran remis sudah aktif.", 400));
                        }
                        ms.draw_offer_by = Some(actor_color);
                    }
                    "ACCEPT_DRAW" => {
                        if ms.draw_offer_by != Some(actor_color.opp()) {
                            return Err(GameError::new("INVALID_ACTION", "Tidak ada tawaran remis.", 400));
                        }
                        ms.status = "DRAW_AGREEMENT".to_string();
                        ms.result_reason = Some("DRAW_AGREEMENT".to_string());
                        ms.winner = None;
                        ms.ended_at_ms = Some(now_epoch_ms());
                        ms.draw_offer_by = None;
                        ms.clocks.active_color = None;
                        self.phase = "finished".to_string();
                    }
                    "DECLINE_DRAW" => {
                        if ms.draw_offer_by != Some(actor_color.opp()) {
                            return Err(GameError::new("INVALID_ACTION", "Tidak ada tawaran remis.", 400));
                        }
                        ms.draw_offer_by = None;
                    }
                    "MOVE" | "CLAIM_THREEFOLD" | "CLAIM_FIFTY_MOVE" => {
                        if actor_color != ms.turn {
                            return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 403));
                        }
                        if action_type == "MOVE" || action.get("intendedMove").is_some() {
                            let move_obj = action.get("intendedMove").unwrap_or(action);
                            let from = move_obj
                                .get("from")
                                .and_then(SquarePos::from_value)
                                .ok_or_else(|| GameError::new("INVALID_ACTION", "Asal langkah tidak valid.", 400))?;
                            let to = move_obj
                                .get("to")
                                .and_then(SquarePos::from_value)
                                .ok_or_else(|| GameError::new("INVALID_ACTION", "Tujuan langkah tidak valid.", 400))?;
                            let promo = move_obj
                                .get("promotion")
                                .and_then(|v| v.as_str())
                                .and_then(PieceType::from_str_opt);

                            let legal = Self::generate_legal(&ms.board, ms.turn, ms.castling, ms.ep_target);
                            let mut matching: Vec<&CandidateMove> = legal
                                .iter()
                                .filter(|m| m.from == from && m.to == to)
                                .collect();
                            if matching.is_empty()
                                && from.row == to.row
                                && from.col == 4
                                && (to.col == 7 || to.col == 0)
                            {
                                let castle_side = if to.col == 7 { Some('K') } else { Some('Q') };
                                matching = legal
                                    .iter()
                                    .filter(|m| m.from == from && m.is_castle == castle_side)
                                    .collect();
                            }
                            if matching.is_empty() {
                                return Err(GameError::new("INVALID_ACTION", "Langkah catur ilegal.", 400));
                            }
                            let chosen = if matching.iter().any(|m| m.promotion.is_some()) {
                                let pr = promo.ok_or_else(|| {
                                    GameError::new("PROMOTION_REQUIRED", "Pilih bidak promosi.", 400)
                                })?;
                                *matching
                                    .iter()
                                    .find(|m| m.promotion == Some(pr))
                                    .ok_or_else(|| GameError::new("INVALID_ACTION", "Bidak promosi tidak sah.", 400))?
                            } else {
                                matching[0]
                            }
                            .clone();

                            Self::execute_move(ms, &chosen, &legal, now_inst, tournament_mode);
                            ms.bot_turn_at = Instant::now() + Duration::from_millis(350);
                            if ms.status != "PLAYING" {
                                Self::apply_armageddon_if_draw(is_armageddon, ms);
                                self.phase = "finished".to_string();
                            }
                        }

                        if action_type == "CLAIM_THREEFOLD" && ms.status == "PLAYING" {
                            let legal = Self::generate_legal(&ms.board, ms.turn, ms.castling, ms.ep_target);
                            let key = Self::position_key(&ms.board, ms.turn, ms.castling, ms.ep_target, &legal);
                            let cnt = ms.position_counts.get(&key).copied().unwrap_or(0);
                            if cnt < 3 {
                                return Err(GameError::new(
                                    "INVALID_ACTION",
                                    "Posisi belum berulang 3 kali.",
                                    400,
                                ));
                            }
                            ms.status = "DRAW_THREEFOLD_CLAIM".to_string();
                            ms.result_reason = Some("THREEFOLD_CLAIM".to_string());
                            ms.winner = None;
                            ms.ended_at_ms = Some(now_epoch_ms());
                            ms.clocks.active_color = None;
                            self.phase = "finished".to_string();
                        } else if action_type == "CLAIM_FIFTY_MOVE" && ms.status == "PLAYING" {
                            if ms.half_move_clock < 100 {
                                return Err(GameError::new(
                                    "INVALID_ACTION",
                                    "Belum memenuhi syarat klaim 50 langkah.",
                                    400,
                                ));
                            }
                            ms.status = "DRAW_FIFTY_MOVE_CLAIM".to_string();
                            ms.result_reason = Some("FIFTY_MOVE_CLAIM".to_string());
                            ms.winner = None;
                            ms.ended_at_ms = Some(now_epoch_ms());
                            ms.clocks.active_color = None;
                            self.phase = "finished".to_string();
                        }
                    }
                    _ => {
                        return Err(GameError::new("INVALID_ACTION", "Aksi catur tidak didukung.", 400));
                    }
                }

                ms.revision += 1;
                if self.phase == "finished" {
                    self.record_outcome_if_needed();
                }
                if let Some(aid) = action.get("actionId").and_then(|v| v.as_str()) {
                    if self.seen_actions.len() > 64 {
                        self.seen_actions.clear();
                    }
                    self.seen_actions.insert(aid.to_string());
                }
                Ok(EngineStepResult::changed())
            }
            _ => Err(GameError::new("INVALID_ACTION", "Pesan tidak valid untuk Catur.", 400)),
        }
    }

    fn on_timer(&mut self, players: &mut Vec<RoomPlayerMeta>) -> EngineStepResult {
        if self.clocks_paused {
            return EngineStepResult::unchanged();
        }
        let mut timed_out_hit = false;
        let is_armageddon = self.is_armageddon;
        if let Some(ms) = self.match_state.as_mut() {
            if ms.status == "PLAYING" && ms.clocks.enabled {
                if let Some(timed_out) = Self::settle_clock(ms, Instant::now()) {
                    Self::apply_timeout(ms, timed_out);
                    if is_armageddon && ms.winner.is_none() {
                        ms.winner = Some(PieceColor::B);
                        ms.result_reason = Some("ARMAGEDDON_DRAW_BLACK_WIN".to_string());
                    }
                    ms.revision += 1;
                    self.phase = "finished".to_string();
                    timed_out_hit = true;
                }
            }
        }
        if timed_out_hit {
            self.record_outcome_if_needed();
            return EngineStepResult::changed();
        }
        if let Some(ms) = self.match_state.as_ref() {
            if ms.status == "PLAYING" && Instant::now() >= ms.bot_turn_at {
                if let Some((id, mv)) = self.choose_bot_move(ms) {
                    let action = json!({"type": "MOVE", "from": mv.from, "to": mv.to, "promotion": mv.promotion});
                    return self.handle_action(&id, &ClientMessage::ChessAction { action }, players)
                        .unwrap_or_else(|_| EngineStepResult::unchanged());
                }
            }
        }
        EngineStepResult::unchanged()
    }

    fn next_deadline(&self) -> Option<Instant> {
        let ms = self.match_state.as_ref()?;
        if ms.status != "PLAYING" || self.clocks_paused {
            return None;
        }
        let clock = ms.clocks.active_color.zip(ms.clocks.active_since_instant).map(|(active, since)| {
            let remaining = match active {
                PieceColor::W => ms.clocks.white_remaining_ms,
                PieceColor::B => ms.clocks.black_remaining_ms,
            };
            since + Duration::from_millis(remaining.saturating_add(25))
        });
        let bot_turn = ms.player_colors.get("bot_catur") == Some(&ms.turn);
        if bot_turn {
            return Some(clock.map_or(ms.bot_turn_at, |at| at.min(ms.bot_turn_at)));
        }
        clock
    }

    fn set_clocks_paused(&mut self, paused: bool) {
        self.clocks_paused = paused;
        let Some(ms) = self.match_state.as_mut() else {
            return;
        };
        if !ms.clocks.enabled || ms.status != "PLAYING" {
            return;
        }
        if paused {
            let _ = Self::settle_clock(ms, Instant::now());
            ms.clocks.active_since_instant = None;
            ms.clocks.active_since_epoch_ms = None;
        } else {
            ms.clocks.active_since_instant = Some(Instant::now());
            ms.clocks.active_since_epoch_ms = Some(now_epoch_ms());
        }
    }

    fn set_tournament_mode(&mut self, enabled: bool) {
        self.tournament_mode = enabled;
    }

    fn start_tournament_game(
        &mut self,
        players: &mut Vec<RoomPlayerMeta>,
        config: &Value,
    ) -> Result<EngineStepResult, GameError> {
        if players.len() != 2 {
            return Err(GameError::new("CONFIG_INVALID", "Catur membutuhkan tepat 2 pemain.", 400));
        }
        self.tournament_mode = true;
        self.is_armageddon = config.get("isArmageddon").and_then(|v| v.as_bool()).unwrap_or(false)
            || config.get("timePreset").and_then(|v| v.as_str()) == Some("armageddon");
        self.update_config(config, 2)?;
        for p in players.iter_mut() {
            p.surrendered = false;
        }

        let swap_colors = config.get("swapColors").and_then(|v| v.as_bool()).unwrap_or(false);
        if let Some(white_id) = config.get("forcedWhitePlayerId").and_then(|v| v.as_str()) {
            let p0_white = players[0].id == white_id;
            self.player_colors.insert(players[0].id.clone(), if p0_white { PieceColor::W } else { PieceColor::B });
            self.player_colors.insert(players[1].id.clone(), if p0_white { PieceColor::B } else { PieceColor::W });
            self.spawn_match(players, false);
        } else {
            self.spawn_match(players, swap_colors && !self.player_colors.is_empty());
        }

        if self.is_armageddon {
            if let Some(ms) = self.match_state.as_mut() {
                ms.clocks.enabled = true;
                ms.clocks.increment_ms = 0;
                ms.clocks.white_remaining_ms = 300_000;
                ms.clocks.black_remaining_ms = 240_000;
            }
        }
        if self.clocks_paused {
            self.set_clocks_paused(true);
        }
        Ok(EngineStepResult::changed())
    }

    fn game_outcome(&self, players: &[RoomPlayerMeta]) -> Option<GameOutcome> {
        let ms = self.match_state.as_ref()?;
        if ms.status == "PLAYING" {
            return None;
        }
        let winner_id = ms.winner.and_then(|wc| {
            ms.player_colors
                .iter()
                .find(|&(_, &c)| c == wc)
                .map(|(pid, _)| pid.clone())
        });
        let reason = match ms.status.as_str() {
            "RESIGNATION" => "LAWAN_MENYERAH",
            "TIMEOUT" => "LAWAN_WAKTU_HABIS",
            _ => {
                if winner_id.is_some() {
                    "MENANG_BIASA"
                } else {
                    "DRAW"
                }
            }
        }
        .to_string();
        let mut placements = Vec::new();
        if let Some(ref wid) = winner_id {
            placements.push(wid.clone());
            for p in players {
                if &p.id != wid {
                    placements.push(p.id.clone());
                }
            }
        }
        Some(GameOutcome {
            is_draw: winner_id.is_none(),
            winner_id,
            placements,
            reason,
        })
    }

    fn serialize_for_viewer(&self, viewer_id: Option<&str>, players: &[RoomPlayerMeta]) -> Value {
        let viewer_index = viewer_id
            .and_then(|vid| players.iter().position(|p| p.id == vid))
            .map(|i| i as isize)
            .unwrap_or(-1);

        let serialized_players: Vec<Value> = players
            .iter()
            .enumerate()
            .map(|(idx, p)| {
                let color = self
                    .match_state
                    .as_ref()
                    .and_then(|m| m.player_colors.get(&p.id).copied())
                    .or_else(|| self.player_colors.get(&p.id).copied())
                    .map(|c| c.as_str());
                json!({
                    "id": p.id,
                    "name": p.name,
                    "seatIndex": idx,
                    "isBot": p.is_bot,
                    "ready": p.ready,
                    "connected": p.connected || p.is_bot,
                    "color": color,
                    "wins": self.player_wins.get(&p.id).copied().unwrap_or(0),
                    "draws": self.player_draws.get(&p.id).copied().unwrap_or(0),
                })
            })
            .collect();

        let game_val = if let Some(ms) = &self.match_state {
            let game_players: Vec<Value> = players
                .iter()
                .map(|p| {
                    let color = ms.player_colors.get(&p.id).copied().unwrap_or(PieceColor::W);
                    json!({
                        "id": p.id,
                        "name": p.name,
                        "color": color.as_str(),
                        "isBot": p.is_bot,
                        "wins": self.player_wins.get(&p.id).copied().unwrap_or(0),
                        "draws": self.player_draws.get(&p.id).copied().unwrap_or(0),
                    })
                })
                .collect();

            json!({
                "gameId": GameId::Catur.as_str(),
                "matchId": ms.match_id,
                "rulesVersion": "2.0.0",
                "engineVersion": "1.0.0",
                "revision": ms.revision,
                "createdAt": ms.created_at_ms,
                "startedAt": ms.started_at_ms,
                "endedAt": ms.ended_at_ms,
                "players": game_players,
                "board": ms.board,
                "turn": ms.turn.as_str(),
                "castlingRights": ms.castling,
                "enPassantTarget": ms.ep_target,
                "halfMoveClock": ms.half_move_clock,
                "fullMoveNumber": ms.full_move_number,
                "positionCounts": ms.position_counts,
                "moveHistory": ms.move_history,
                "lastMove": ms.last_move.map(|(f, t)| json!({ "from": f, "to": t })),
                "capturedPieces": { "w": ms.captured_w, "b": ms.captured_b },
                "isCheck": ms.is_check,
                "status": ms.status,
                "resultReason": ms.result_reason,
                "winner": ms.winner.map(|c| c.as_str()),
                "drawOfferBy": ms.draw_offer_by.map(|c| c.as_str()),
                "fen": Self::fen_of(ms),
                "clocks": {
                    "enabled": ms.clocks.enabled,
                    "incrementMs": ms.clocks.increment_ms,
                    "whiteRemainingMs": ms.clocks.white_remaining_ms,
                    "blackRemainingMs": ms.clocks.black_remaining_ms,
                    "activeColor": ms.clocks.active_color.map(|c| c.as_str()),
                    "activeSinceServerTime": ms.clocks.active_since_epoch_ms,
                },
                "rules": {
                    "timePreset": self.config.time_preset,
                    "timeControlEnabled": self.config.time_enabled,
                    "baseMs": self.config.base_ms,
                    "incrementMs": self.config.increment_ms,
                    "sideSelection": self.config.side_selection,
                    "botDifficulty": self.config.bot_difficulty,
                    "boardTheme": self.config.board_theme,
                    "showLegalHints": self.config.show_legal_hints,
                    "autoQueen": self.config.auto_queen,
                    "allowUndo": false,
                    "tournamentMode": self.tournament_mode,
                    "isArmageddon": self.is_armageddon,
                }
            })
        } else {
            Value::Null
        };

        json!({
            "gameId": GameId::Catur.as_str(),
            "gameName": GameId::Catur.display_name(),
            "status": self.phase,
            "maxPlayers": 2,
            "viewerIndex": viewer_index,
            "yourIndex": viewer_index,
            "players": serialized_players,
            "seriesDraws": self.series_draws,
            "tournamentMode": self.tournament_mode,
            "isArmageddon": self.is_armageddon,
            "config": {
                "timePreset": self.config.time_preset,
                "timeControlEnabled": self.config.time_enabled,
                "baseMs": self.config.base_ms,
                "incrementMs": self.config.increment_ms,
                "sideSelection": self.config.side_selection,
                "fillWithBots": self.config.fill_with_bots,
                "botDifficulty": self.config.bot_difficulty,
                "boardTheme": self.config.board_theme,
                "showLegalHints": self.config.show_legal_hints,
                "autoQueen": self.config.auto_queen,
                "allowUndo": false,
            },
            "game": game_val,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bot_opens_as_white_and_leaves_human_seat_on_rematch_and_lobby() {
        let mut engine = CaturEngine::new(2, &json!({
            "fillWithBots": true,
            "sideSelection": "BLACK",
            "timePreset": "off"
        })).unwrap();
        let mut players = vec![RoomPlayerMeta {
            id: "host".into(), name: "Host".into(), is_bot: false,
            connected: true, ready: true, surrendered: false,
        }];
        engine.start_game(&mut players, &json!({})).unwrap();
        assert_eq!(players.len(), 2);
        assert!(players[1].is_bot);
        assert!(engine.next_deadline().is_some());
        engine.match_state.as_mut().unwrap().bot_turn_at = Instant::now();
        assert!(engine.on_timer(&mut players).state_changed);
        let game = engine.match_state.as_ref().unwrap();
        assert_eq!(game.turn, PieceColor::B);
        assert_eq!(game.move_history.len(), 1);
        assert_eq!(game.revision, 1);
        assert!(engine.next_deadline().is_none());

        engine.handle_action("host", &ClientMessage::ChessAction { action: json!({"type": "RESIGN"}) }, &mut players).unwrap();
        engine.handle_action("host", &ClientMessage::ChessRematch, &mut players).unwrap();
        let rematch = engine.match_state.as_ref().unwrap();
        assert_eq!(rematch.player_colors.get("host"), Some(&PieceColor::W));
        assert!(rematch.move_history.is_empty());
        engine.on_host_reset_to_lobby(&mut players);
        assert_eq!(players.len(), 1);
        assert_eq!(players[0].id, "host");
        assert!(engine.next_deadline().is_none());
    }
}
