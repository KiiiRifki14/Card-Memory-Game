use std::collections::HashMap;
use std::time::{Duration, Instant};

use rand::seq::SliceRandom;
use rand::Rng;
use serde::Serialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

pub const UNO_COLORS: &[&str] = &["red", "yellow", "green", "blue"];
pub const UNO_MAX_STACK_PENALTY: usize = 100;
pub const UNO_POINT_TARGET: u32 = 500;
pub const UNO_NO_MERCY_POINT_TARGET: u32 = 1000;
pub const UNO_MERCY_DEFAULT: usize = 25;
pub const UNO_MERCY_MIN: usize = 15;
pub const UNO_MERCY_MAX: usize = 100;
pub const UNO_MERCY_BONUS_POINTS: u32 = 250;

const AUTO_PENALTY_DELAY_MS: u64 = 2000;
const BOT_DELAY_MS: u64 = 1100;

fn color_label(color: &str) -> &str {
    match color {
        "red" => "Merah",
        "yellow" => "Kuning",
        "green" => "Hijau",
        "blue" => "Biru",
        "wild" => "Liar",
        other => other,
    }
}

fn is_number_val(val: &str) -> bool {
    matches!(val, "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
}

fn is_action_val(val: &str) -> bool {
    matches!(
        val,
        "skip" | "reverse" | "draw2" | "draw4" | "skip_everyone" | "discard_all"
    )
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UnoCard {
    pub id: String,
    pub color: String,
    pub value: String,
}

impl UnoCard {
    pub fn new(id: impl Into<String>, color: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            color: color.into(),
            value: value.into(),
        }
    }

    pub fn draw_amount(&self) -> usize {
        match self.value.as_str() {
            "draw2" => 2,
            "draw4" | "wild4" | "wild_reverse4" => 4,
            "wild6" => 6,
            "wild8" => 8,
            "wild10" => 10,
            "wild15" => 15,
            "wild25" => 25,
            _ => 0,
        }
    }

    pub fn points(&self) -> u32 {
        if self.color == "wild" {
            50
        } else if is_action_val(&self.value) {
            20
        } else {
            self.value.parse::<u32>().unwrap_or(0)
        }
    }

    pub fn label(&self) -> String {
        let cl = color_label(&self.color);
        match self.value.as_str() {
            "skip" => format!("{cl} Skip"),
            "skip_everyone" => format!("{cl} Skip Semua"),
            "reverse" => format!("{cl} Reverse"),
            "discard_all" => format!("{cl} Buang Semua"),
            "draw2" => format!("{cl} +2"),
            "draw4" => format!("{cl} +4"),
            "wild" => "Wild Ganti Warna".to_string(),
            "wild4" => "Wild +4".to_string(),
            "wild_reverse4" => "Wild Reverse +4".to_string(),
            "wild6" => "Wild +6".to_string(),
            "wild8" => "Wild +8".to_string(),
            "wild10" => "Wild +10".to_string(),
            "wild15" => "Wild +15".to_string(),
            "wild25" => "Wild +25".to_string(),
            "wild_roulette" => "Wild Color Roulette".to_string(),
            "wild_gali" => "Wild Gali".to_string(),
            v => format!("{cl} {v}"),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnoConfig {
    pub variant: String,
    pub deck_type: String,
    pub wild_draw4_rule: String,
    pub game_mode: String,
    pub allow_stacking: bool,
    pub initial_hand_size: usize,
    pub finish_mode: String,
    pub turn_seconds: u16,
    pub mercy_limit: usize,
    #[serde(rename = "enable07Rules")]
    pub enable_07_rules: bool,
    #[serde(default)]
    pub enable_jump_in: bool,
    #[serde(default)]
    pub manual_seven_swap: bool,
    pub plus_card_scale: u16,
    pub point_target: u32,
    pub draw_mode: String,
    pub stacking_rule: String,
    pub opening_card_rule: String,
    pub uno_penalty: String,
    pub max_stack_penalty: usize,
}

pub fn normalize_plus_card_scale(raw: u16) -> u16 {
    match raw {
        80 | 50 | 25 => raw,
        _ => 100,
    }
}

fn scale_plus_count(base_count: usize, plus_card_scale: u16) -> usize {
    let scale = normalize_plus_card_scale(plus_card_scale) as usize;
    if scale >= 100 {
        return base_count;
    }
    (base_count * scale + 50) / 100
}

impl Default for UnoConfig {
    fn default() -> Self {
        Self {
            variant: "classic".to_string(),
            deck_type: "classic".to_string(),
            wild_draw4_rule: "challenge".to_string(),
            game_mode: "quick".to_string(),
            allow_stacking: false,
            initial_hand_size: 7,
            finish_mode: "first_win".to_string(),
            turn_seconds: 20,
            mercy_limit: 0,
            enable_07_rules: false,
            enable_jump_in: false,
            manual_seven_swap: false,
            plus_card_scale: 100,
            point_target: UNO_POINT_TARGET,
            draw_mode: "single".to_string(),
            stacking_rule: "hierarchy".to_string(),
            opening_card_rule: "classic".to_string(),
            uno_penalty: "strict".to_string(),
            max_stack_penalty: UNO_MAX_STACK_PENALTY,
        }
    }
}

impl UnoConfig {
    pub fn apply_patch(&mut self, src: &Value) {
        let initial_hand_size = src
            .get("initialHandSize")
            .and_then(|v| v.as_u64())
            .map(|n| (n as usize).clamp(5, 20))
            .unwrap_or(self.initial_hand_size);

        let finish_mode = match src.get("finishMode").and_then(|v| v.as_str()) {
            Some("last_loser") | Some("last_holder") => "last_loser".to_string(),
            Some("first_win") => "first_win".to_string(),
            _ => self.finish_mode.clone(),
        };

        let turn_seconds = match src.get("turnSeconds").and_then(|v| v.as_i64()) {
            Some(t) if t <= 0 => 0,
            Some(t) => (t as u16).clamp(10, 60),
            None => self.turn_seconds,
        };

        let mut variant = src
            .get("variant")
            .and_then(|v| v.as_str())
            .filter(|v| matches!(*v, "classic" | "no_mercy" | "custom"))
            .map(ToString::to_string)
            .unwrap_or_else(|| self.variant.clone());
        let has_explicit_variant = src
            .get("variant")
            .and_then(|v| v.as_str())
            .is_some_and(|v| matches!(v, "classic" | "no_mercy" | "custom"));
        let has_explicit_deck = src
            .get("deckType")
            .and_then(|v| v.as_str())
            .is_some_and(|d| matches!(d, "classic" | "extreme" | "no_mercy"));

        if !has_explicit_variant {
            let dt = src.get("deckType").and_then(|v| v.as_str());
            let mercy_gt0 = src.get("mercyLimit").and_then(|v| v.as_u64()).unwrap_or(0) > 0;
            let e07 = src.get("enable07Rules").and_then(|v| v.as_bool()).unwrap_or(false);
            let stack_true = src.get("allowStacking").and_then(|v| v.as_bool()).unwrap_or(false);
            let has_custom_rule = src.get("drawMode").and_then(|v| v.as_str()) == Some("until_playable")
                || src.get("stackingRule").and_then(|v| v.as_str()) == Some("any")
                || src.get("openingCardRule").is_some()
                || src.get("unoPenalty").and_then(|v| v.as_str()) == Some("off")
                || src.get("maxStackPenalty").is_some()
                || src.get("pointTarget").is_some();
            if dt == Some("no_mercy") || mercy_gt0 || e07 || has_custom_rule {
                variant = "custom".to_string();
            } else if stack_true || dt == Some("extreme") {
                variant = "custom".to_string();
            }
        }

        let (
            deck_type,
            allow_stacking,
            wild_draw4_rule,
            mercy_limit,
            enable_07_rules,
            draw_mode,
            stacking_rule,
            opening_card_rule,
            uno_penalty,
            max_stack_penalty,
        ) = if variant == "no_mercy" {
            let raw_m = src
                .get("mercyLimit")
                .and_then(|v| v.as_u64())
                .map(|v| v as usize);
            let ml = match raw_m {
                Some(m) if m > 0 => m.clamp(UNO_MERCY_MIN, UNO_MERCY_MAX),
                _ => UNO_MERCY_DEFAULT,
            };
            (
                "no_mercy".to_string(),
                true,
                "none".to_string(),
                ml,
                true,
                "single".to_string(),
                "hierarchy".to_string(),
                "number_only".to_string(),
                "strict".to_string(),
                0usize,
            )
        } else if variant == "custom" {
            let dt = match src.get("deckType").and_then(|v| v.as_str()) {
                Some(d) if matches!(d, "classic" | "extreme" | "no_mercy") => d.to_string(),
                _ => {
                    let legacy_stack_flip = !has_explicit_variant
                        && self.variant == "classic"
                        && src.get("allowStacking").and_then(|v| v.as_bool()) == Some(true);
                    if legacy_stack_flip {
                        "extreme".to_string()
                    } else {
                        self.deck_type.clone()
                    }
                }
            };
            let stack = match src.get("allowStacking").and_then(|v| v.as_bool()) {
                Some(b) => b,
                None => {
                    if has_explicit_deck && (dt == "extreme" || dt == "no_mercy") {
                        true
                    } else {
                        self.allow_stacking
                    }
                }
            };
            let e07 = src
                .get("enable07Rules")
                .and_then(|v| v.as_bool())
                .unwrap_or(self.enable_07_rules);
            let ml = match src.get("mercyLimit") {
                Some(v) if v.is_null() => 0,
                Some(v) => {
                    let n = v.as_u64().unwrap_or(0) as usize;
                    if n == 0 {
                        0
                    } else {
                        n.clamp(UNO_MERCY_MIN, UNO_MERCY_MAX)
                    }
                }
                None => self.mercy_limit,
            };
            let wd4 = if dt == "no_mercy" {
                "none".to_string()
            } else {
                match src.get("wildDraw4Rule").and_then(|v| v.as_str()) {
                    Some("strict") => "strict".to_string(),
                    Some("none") => "none".to_string(),
                    Some("challenge") => "challenge".to_string(),
                    _ => match self.wild_draw4_rule.as_str() {
                        "strict" => "strict".to_string(),
                        "none" if self.deck_type != "no_mercy" => "none".to_string(),
                        _ => "challenge".to_string(),
                    },
                }
            };
            let dm = match src.get("drawMode").and_then(|v| v.as_str()) {
                Some("until_playable") => "until_playable".to_string(),
                Some("single") => "single".to_string(),
                _ => self.draw_mode.clone(),
            };
            let sr = match src.get("stackingRule").and_then(|v| v.as_str()) {
                Some("any") => "any".to_string(),
                Some("hierarchy") => "hierarchy".to_string(),
                _ => self.stacking_rule.clone(),
            };
            let ocr = match src.get("openingCardRule").and_then(|v| v.as_str()) {
                Some("number_only") => "number_only".to_string(),
                Some("classic") => "classic".to_string(),
                _ => {
                    if has_explicit_deck && dt == "no_mercy" {
                        "number_only".to_string()
                    } else if has_explicit_deck && dt != "no_mercy" && self.deck_type == "no_mercy" {
                        "classic".to_string()
                    } else {
                        self.opening_card_rule.clone()
                    }
                }
            };
            let up = match src.get("unoPenalty").and_then(|v| v.as_str()) {
                Some("off") => "off".to_string(),
                Some("strict") => "strict".to_string(),
                _ => self.uno_penalty.clone(),
            };
            let msp = match src.get("maxStackPenalty").and_then(|v| v.as_u64()) {
                Some(v) if matches!(v, 0 | 25 | 50 | 100) => v as usize,
                _ => {
                    if self.mercy_limit == 0 && ml > 0 {
                        0
                    } else {
                        self.max_stack_penalty
                    }
                }
            };
            (dt, stack, wd4, ml, e07, dm, sr, ocr, up, msp)
        } else {
            let wd4 = match src.get("wildDraw4Rule").and_then(|v| v.as_str()) {
                Some("strict") => "strict".to_string(),
                Some("challenge") => "challenge".to_string(),
                _ => {
                    if self.wild_draw4_rule == "strict" {
                        "strict".to_string()
                    } else {
                        "challenge".to_string()
                    }
                }
            };
            (
                "classic".to_string(),
                false,
                wd4,
                0usize,
                false,
                "single".to_string(),
                "hierarchy".to_string(),
                "classic".to_string(),
                "strict".to_string(),
                UNO_MAX_STACK_PENALTY,
            )
        };

        let uses_1000 = variant == "no_mercy" || deck_type == "no_mercy" || mercy_limit > 0;
        let point_target = if variant == "no_mercy" {
            UNO_NO_MERCY_POINT_TARGET
        } else if variant == "classic" {
            UNO_POINT_TARGET
        } else if let Some(pt) = src.get("pointTarget").and_then(|v| v.as_u64()) {
            match pt {
                250 | 500 | 1000 => pt as u32,
                _ => self.point_target,
            }
        } else if has_explicit_variant && !has_explicit_deck && self.variant != "custom" {
            if self.variant == "no_mercy" {
                UNO_NO_MERCY_POINT_TARGET
            } else {
                UNO_POINT_TARGET
            }
        } else if has_explicit_deck || src.get("mercyLimit").is_some() {
            if uses_1000 {
                UNO_NO_MERCY_POINT_TARGET
            } else if self.point_target == 250 {
                250
            } else {
                UNO_POINT_TARGET
            }
        } else {
            match self.point_target {
                250 | 500 | 1000 => self.point_target,
                _ => {
                    if uses_1000 {
                        UNO_NO_MERCY_POINT_TARGET
                    } else {
                        UNO_POINT_TARGET
                    }
                }
            }
        };
        let requested_mode = src
            .get("gameMode")
            .and_then(|v| v.as_str())
            .unwrap_or(&self.game_mode);
        let wants_points = matches!(requested_mode, "points250" | "points500" | "points1000");
        let game_mode = if wants_points {
            if point_target >= 1000 {
                "points1000".to_string()
            } else {
                "points500".to_string()
            }
        } else {
            "quick".to_string()
        };

        let plus_card_scale = if variant == "custom" {
            match src.get("plusCardScale").and_then(|v| v.as_u64()) {
                Some(n) => normalize_plus_card_scale(n as u16),
                None => self.plus_card_scale,
            }
        } else {
            100
        };

        self.variant = variant;
        self.deck_type = deck_type;
        self.wild_draw4_rule = wild_draw4_rule;
        self.game_mode = game_mode;
        self.allow_stacking = allow_stacking;
        self.initial_hand_size = initial_hand_size;
        self.finish_mode = finish_mode;
        self.turn_seconds = turn_seconds;
        self.mercy_limit = mercy_limit;
        self.enable_07_rules = enable_07_rules;
        self.enable_jump_in = src.get("enableJumpIn").and_then(Value::as_bool).unwrap_or(self.enable_jump_in);
        self.manual_seven_swap = enable_07_rules
            && src.get("manualSevenSwap").and_then(Value::as_bool).unwrap_or(self.manual_seven_swap);
        self.plus_card_scale = plus_card_scale;
        self.point_target = point_target;
        self.draw_mode = draw_mode;
        self.stacking_rule = stacking_rule;
        self.opening_card_rule = opening_card_rule;
        self.uno_penalty = uno_penalty;
        self.max_stack_penalty = max_stack_penalty;
    }
}

#[derive(Debug, Clone)]
pub struct UnoPlayer {
    pub id: String,
    pub name: String,
    pub is_bot: bool,
    pub hand: Vec<UnoCard>,
    pub has_called_uno: bool,
    pub score: u32,
    pub wins: u32,
    pub surrendered: bool,
    pub waiting_next_round: bool,
    pub eliminated: bool,
    pub finished: bool,
    pub finish_rank: Option<usize>,
    pub ready: bool,
    pub connected: bool,
    pub consecutive_timeouts: u8,
}

impl UnoPlayer {
    pub fn is_playing(&self) -> bool {
        !self.surrendered && !self.finished && !self.eliminated && !self.waiting_next_round
    }
}

#[derive(Debug, Clone)]
pub struct PendingWd4Challenge {
    pub offender_id: String,
    pub victim_id: String,
    pub previous_active_color: Option<String>,
    pub was_illegal: bool,
}

#[derive(Debug, Clone)]
pub struct PendingWildMeta {
    pub is_opener_wild: bool,
    pub kind: Option<String>,
    pub victim_id: Option<String>,
    pub previous_active_color: Option<String>,
    pub was_illegal: bool,
    pub was_stacking_before: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorChoiceContext {
    pub kind: String,
    pub chooser_id: String,
    pub offender_id: String,
    pub victim_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PendingAutoPenalty {
    pub kind: String,
    pub offender_id: String,
    pub victim_id: String,
    pub count: usize,
    pub target_color: Option<String>,
    pub card_value: String,
}

pub fn create_uno_deck(deck_count: usize, include_mega_plus: bool) -> Vec<UnoCard> {
    create_uno_deck_scaled(deck_count, include_mega_plus, 100)
}

pub fn create_uno_deck_scaled(
    deck_count: usize,
    include_mega_plus: bool,
    plus_card_scale: u16,
) -> Vec<UnoCard> {
    let copies = deck_count.clamp(1, 3);
    let scale = normalize_plus_card_scale(plus_card_scale);
    let mut deck = Vec::new();
    for d in 1..=copies {
        let prefix = if copies == 1 {
            String::new()
        } else {
            format!("d{d}-")
        };
        for &color in UNO_COLORS {
            deck.push(UnoCard::new(format!("{prefix}{color}-0-1"), color, "0"));
            for n in 1..=9 {
                let val = n.to_string();
                deck.push(UnoCard::new(format!("{prefix}{color}-{val}-1"), color, &val));
                deck.push(UnoCard::new(format!("{prefix}{color}-{val}-2"), color, &val));
            }
            for action in ["skip", "reverse"] {
                deck.push(UnoCard::new(
                    format!("{prefix}{color}-{action}-1"),
                    color,
                    action,
                ));
                deck.push(UnoCard::new(
                    format!("{prefix}{color}-{action}-2"),
                    color,
                    action,
                ));
            }
        }
        let draw2_total = scale_plus_count(2 * UNO_COLORS.len(), scale);
        let mut draw2_counts = [0usize; 4];
        for i in 0..draw2_total {
            let c_idx = i % UNO_COLORS.len();
            let color = UNO_COLORS[c_idx];
            draw2_counts[c_idx] += 1;
            deck.push(UnoCard::new(
                format!("{prefix}{color}-draw2-{}", draw2_counts[c_idx]),
                color,
                "draw2",
            ));
        }
        for i in 1..=4 {
            deck.push(UnoCard::new(format!("{prefix}wild-{i}"), "wild", "wild"));
        }
        let wild4_count = scale_plus_count(4, scale);
        for i in 1..=wild4_count {
            deck.push(UnoCard::new(format!("{prefix}wild4-{i}"), "wild", "wild4"));
        }
    }
    if include_mega_plus {
        for (val, base) in [("wild6", 4usize), ("wild8", 3), ("wild10", 2), ("wild25", 2)] {
            let count = scale_plus_count(base, scale);
            for i in 1..=count {
                deck.push(UnoCard::new(format!("mega-{val}-{i}"), "wild", val));
            }
        }
    }
    deck
}

pub fn create_no_mercy_deck(deck_count: usize) -> Vec<UnoCard> {
    create_no_mercy_deck_scaled(deck_count, 100)
}

pub fn create_no_mercy_deck_scaled(deck_count: usize, plus_card_scale: u16) -> Vec<UnoCard> {
    let copies = deck_count.clamp(1, 3);
    let scale = normalize_plus_card_scale(plus_card_scale);
    let mut deck = Vec::new();
    for d in 1..=copies {
        let prefix = if copies == 1 {
            "nm-".to_string()
        } else {
            format!("nm{d}-")
        };
        for &color in UNO_COLORS {
            for n in 0..=9 {
                let val = n.to_string();
                for k in 1..=2 {
                    deck.push(UnoCard::new(format!("{prefix}{color}-{val}-{k}"), color, &val));
                }
            }
            for (action, count) in [
                ("skip", 3usize),
                ("reverse", 3),
                ("skip_everyone", 2),
                ("discard_all", 3),
            ] {
                for k in 1..=count {
                    deck.push(UnoCard::new(
                        format!("{prefix}{color}-{action}-{k}"),
                        color,
                        action,
                    ));
                }
            }
        }
        for (action, offset) in [("draw2", 0usize), ("draw4", 2usize)] {
            let total = scale_plus_count(3 * UNO_COLORS.len(), scale);
            let mut color_counts = [0usize; 4];
            for i in 0..total {
                let c_idx = (offset + i) % UNO_COLORS.len();
                let color = UNO_COLORS[c_idx];
                color_counts[c_idx] += 1;
                deck.push(UnoCard::new(
                    format!("{prefix}{color}-{action}-{}", color_counts[c_idx]),
                    color,
                    action,
                ));
            }
        }
        for (wild_val, base_count, is_plus) in [
            ("wild_reverse4", 4usize, true),
            ("wild6", 4, true),
            ("wild8", 3, true),
            ("wild10", 4, true),
            ("wild15", 2, true),
            ("wild25", 1, true),
            ("wild_roulette", 8, false),
        ] {
            let count = if is_plus {
                scale_plus_count(base_count, scale)
            } else {
                base_count
            };
            for k in 1..=count {
                deck.push(UnoCard::new(
                    format!("{prefix}{wild_val}-{k}"),
                    "wild",
                    wild_val,
                ));
            }
        }
    }
    deck
}

pub struct UnoEngine {
    pub status: String,
    pub max_players: usize,
    pub fill_with_bots: bool,
    pub bot_wins: HashMap<String, u32>,
    pub config: UnoConfig,
    pub players: Vec<UnoPlayer>,
    pub dealer_index: usize,
    pub round_number: u32,
    pub current_player_index: usize,
    pub direction: i8,
    pub draw_pile: Vec<UnoCard>,
    pub discard_pile: Vec<UnoCard>,
    pub aside_pile: Vec<UnoCard>,
    pub deck_count: usize,
    pub active_color: Option<String>,
    pub pending_effect_card_id: Option<String>,
    pub drawn_card_id: Option<String>,
    pub has_drawn_this_turn: bool,
    pub uno_vulnerable_ids: Vec<String>,
    pub mercy_eliminated_ids: Vec<String>,
    pub is_stacking_active: bool,
    pub pending_draw_count: usize,
    pub last_stack_amount: usize,
    pub challenge_eligible: bool,
    pub pending_challenge: Option<PendingWd4Challenge>,
    pub pending_auto_penalty: Option<PendingAutoPenalty>,
    pub pending_uno_hold: Option<String>,
    pub pending_wild_meta: Option<PendingWildMeta>,
    pub color_choice_context: Option<ColorChoiceContext>,
    pub last_reveal_draw: Value,
    pub finish_order: Vec<String>,
    pub loser_id: Option<String>,
    pub winner_id: Option<String>,
    pub round_winner_id: Option<String>,
    pub last_round_breakdown: Value,
    pub state_version: u64,
    pub event_seq: u64,
    pub last_event: Value,

    // Timers managed directly in RoomActor's tokio::select!
    pub auto_penalty_deadline: Option<Instant>,
    pub uno_hold_deadline: Option<Instant>,
    pub bot_catch_deadline: Option<Instant>,
    pub bot_turn_deadline: Option<Instant>,
    pub bot_timer_key: String,
    pub human_turn_deadline: Option<Instant>,
    pub human_turn_duration_ms: u64,
    pub turn_timer_key: String,
    pub tournament_mode: bool,
    pub clocks_paused: bool,
    pub pause_started_at: Option<Instant>,
}

impl UnoEngine {
    pub fn new(max_players: usize, config_val: &Value) -> Result<Self, GameError> {
        if !(2..=6).contains(&max_players) {
            return Err(GameError::new(
                "INVALID_MAX_PLAYERS",
                "Jumlah kursi UNO harus antara 2 hingga 6 pemain.",
                400,
            ));
        }
        let mut engine = Self {
            status: "LOBBY".to_string(),
            max_players,
            fill_with_bots: config_val
                .get("fillWithBots")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            bot_wins: HashMap::new(),
            config: UnoConfig::default(),
            players: Vec::new(),
            dealer_index: 0,
            round_number: 0,
            current_player_index: 0,
            direction: 1,
            draw_pile: Vec::new(),
            discard_pile: Vec::new(),
            aside_pile: Vec::new(),
            deck_count: 1,
            active_color: None,
            pending_effect_card_id: None,
            drawn_card_id: None,
            has_drawn_this_turn: false,
            uno_vulnerable_ids: Vec::new(),
            mercy_eliminated_ids: Vec::new(),
            is_stacking_active: false,
            pending_draw_count: 0,
            last_stack_amount: 0,
            challenge_eligible: false,
            pending_challenge: None,
            pending_auto_penalty: None,
            pending_uno_hold: None,
            pending_wild_meta: None,
            color_choice_context: None,
            last_reveal_draw: Value::Null,
            finish_order: Vec::new(),
            loser_id: None,
            winner_id: None,
            round_winner_id: None,
            last_round_breakdown: Value::Null,
            state_version: 1,
            event_seq: 0,
            last_event: Value::Null,
            auto_penalty_deadline: None,
            uno_hold_deadline: None,
            bot_catch_deadline: None,
            bot_turn_deadline: None,
            bot_timer_key: String::new(),
            human_turn_deadline: None,
            human_turn_duration_ms: 0,
            turn_timer_key: String::new(),
            tournament_mode: false,
            clocks_paused: false,
            pause_started_at: None,
        };
        engine.update_config(config_val, max_players)?;
        Ok(engine)
    }

    fn record_event(&mut self, ev_type: &str, actor_id: Option<&str>, message: impl Into<String>, extra: Value) {
        self.event_seq += 1;
        let mut obj = json!({
            "id": self.event_seq,
            "type": ev_type,
            "actorId": actor_id,
            "message": message.into(),
        });
        if let (Some(dst), Some(src)) = (obj.as_object_mut(), extra.as_object()) {
            for (k, v) in src {
                dst.insert(k.clone(), v.clone());
            }
        }
        self.last_event = obj;
    }

    fn bump_version(&mut self) {
        self.state_version += 1;
    }

    fn assert_version(&self, expected: Option<u64>) -> Result<(), GameError> {
        if let Some(exp) = expected {
            if exp != self.state_version {
                return Err(GameError::new(
                    "VERSION_CONFLICT",
                    "Status meja sudah berubah. Menyinkronkan ulang...",
                    409,
                ));
            }
        }
        Ok(())
    }

    fn clear_all_timers(&mut self) {
        self.auto_penalty_deadline = None;
        self.uno_hold_deadline = None;
        self.bot_catch_deadline = None;
        self.bot_turn_deadline = None;
        self.bot_timer_key.clear();
        self.human_turn_deadline = None;
        self.human_turn_duration_ms = 0;
        self.turn_timer_key.clear();
    }

    fn playing_count(&self) -> usize {
        self.players.iter().filter(|p| p.is_playing()).count()
    }

    pub fn next_player_index(&self, from_index: usize, direction: i8, mut steps: usize) -> usize {
        let total = self.players.len();
        if total == 0 || self.playing_count() == 0 {
            return 0;
        }
        let mut idx = from_index % total;
        if steps == 0 {
            if self.players[idx].is_playing() {
                return idx;
            }
            steps = 1;
        }
        let mut guard = total * (steps + 2);
        while steps > 0 && guard > 0 {
            if direction >= 0 {
                idx = (idx + 1) % total;
            } else {
                idx = (idx + total - 1) % total;
            }
            if self.players[idx].is_playing() {
                steps -= 1;
            }
            guard -= 1;
        }
        idx
    }

    fn playing_indices_in_order(&self, from_index: usize, direction: i8) -> Vec<usize> {
        let total = self.players.len();
        if total == 0 {
            return Vec::new();
        }
        let mut out = Vec::new();
        let mut idx = from_index % total;
        for _ in 0..total {
            if self.players[idx].is_playing() {
                out.push(idx);
            }
            if direction >= 0 {
                idx = (idx + 1) % total;
            } else {
                idx = (idx + total - 1) % total;
            }
        }
        out
    }

    fn effective_stack_cap(&self) -> usize {
        self.config.max_stack_penalty
    }

    fn apply_stack_cap_value(&self, current_pending: usize, addition: usize) -> usize {
        let sum = current_pending + addition;
        let cap = self.effective_stack_cap();
        if cap > 0 {
            sum.min(cap)
        } else {
            sum
        }
    }

    pub fn is_card_playable(&self, card: &UnoCard, hand: &[UnoCard]) -> bool {
        let Some(top) = self.discard_pile.last() else {
            return false;
        };
        if self.is_stacking_active {
            if !self.config.allow_stacking {
                return false;
            }
            let cap = self.effective_stack_cap();
            if cap > 0 && self.pending_draw_count >= cap {
                return false;
            }
            let min_amt = if self.last_stack_amount > 0 {
                self.last_stack_amount
            } else {
                top.draw_amount()
            };
            let card_amt = card.draw_amount();
            if self.config.stacking_rule == "any" {
                return card_amt > 0 && min_amt > 0;
            }
            return card_amt > 0 && min_amt > 0 && card_amt >= min_amt;
        }
        if card.color == "wild" {
            if card.value == "wild4" && self.config.wild_draw4_rule == "strict" {
                if let Some(active) = &self.active_color {
                    return !hand.iter().any(|c| &c.color == active);
                }
            }
            return true;
        }
        self.active_color.as_deref() == Some(card.color.as_str())
            || (top.color != "wild" && card.value == top.value)
    }

    fn add_uno_vulnerable(&mut self, pid: &str) {
        if self.config.uno_penalty == "off" {
            return;
        }
        if !self.uno_vulnerable_ids.iter().any(|id| id == pid) {
            self.uno_vulnerable_ids.push(pid.to_string());
        }
    }

    fn remove_uno_vulnerable(&mut self, pid: &str) {
        self.uno_vulnerable_ids.retain(|id| id != pid);
    }

    fn close_catch_window_except(&mut self, actor_id: &str) {
        self.uno_vulnerable_ids.retain(|id| id == actor_id);
    }

    fn eliminate_by_mercy(&mut self, player_idx: usize) {
        if self.players[player_idx].eliminated {
            return;
        }
        let pid = self.players[player_idx].id.clone();
        self.players[player_idx].eliminated = true;
        self.players[player_idx].has_called_uno = false;
        self.remove_uno_vulnerable(&pid);
        if self.pending_uno_hold.as_deref() == Some(pid.as_str()) {
            self.pending_uno_hold = None;
        }
        let cards = std::mem::take(&mut self.players[player_idx].hand);
        self.aside_pile.extend(cards);
        if !self.mercy_eliminated_ids.contains(&pid) {
            self.mercy_eliminated_ids.push(pid);
        }
    }

    fn draw_cards_with_mercy(&mut self, player_idx: usize, count: usize) -> (Vec<UnoCard>, bool) {
        let mut drawn = Vec::new();
        let mut eliminated = false;
        let mercy_limit = self.config.mercy_limit;

        for _ in 0..count {
            if self.draw_pile.is_empty() {
                let can_recycle_discard = self.discard_pile.len() > 1;
                if !can_recycle_discard && self.aside_pile.is_empty() {
                    break;
                }
                let top = self.discard_pile.pop();
                let mut pool = std::mem::take(&mut self.discard_pile);
                pool.extend(self.aside_pile.drain(..));
                if let Some(t) = top {
                    self.discard_pile.push(t);
                }
                pool.shuffle(&mut rand::rng());
                self.draw_pile = pool;
                if self.draw_pile.is_empty() {
                    break;
                }
            }
            let Some(card) = self.draw_pile.pop() else {
                break;
            };
            self.players[player_idx].hand.push(card.clone());
            drawn.push(card);

            if mercy_limit > 0 && self.players[player_idx].hand.len() >= mercy_limit {
                self.eliminate_by_mercy(player_idx);
                eliminated = true;
                break;
            }
        }

        if !drawn.is_empty() && !eliminated {
            self.players[player_idx].has_called_uno = false;
            let pid = self.players[player_idx].id.clone();
            self.remove_uno_vulnerable(&pid);
        }

        (drawn, eliminated)
    }

    fn draw_until_target_color(
        &mut self,
        victim_idx: usize,
        target_color: &str,
    ) -> (Vec<UnoCard>, bool) {
        let mut revealed = Vec::new();
        let mut eliminated = false;
        for _ in 0..500 {
            let (cards, elim) = self.draw_cards_with_mercy(victim_idx, 1);
            if cards.is_empty() {
                break;
            }
            let c = cards[0].clone();
            let hit = c.color == target_color;
            revealed.push(c);
            if elim {
                eliminated = true;
                break;
            }
            if hit {
                break;
            }
        }
        (revealed, eliminated)
    }

    fn resolve_post_elimination(&mut self, elim_idx: usize, reason_msg: Option<String>) {
        self.is_stacking_active = false;
        self.pending_draw_count = 0;
        self.last_stack_amount = 0;
        self.challenge_eligible = false;
        self.pending_challenge = None;
        self.pending_auto_penalty = None;
        self.pending_effect_card_id = None;
        self.pending_wild_meta = None;
        self.color_choice_context = None;
        self.drawn_card_id = None;
        self.has_drawn_this_turn = false;

        if self.playing_count() <= 1 {
            let last_playing_idx = self.players.iter().position(|p| p.is_playing());
            if self.config.finish_mode == "last_loser" && !self.finish_order.is_empty() {
                if let Some(lp_idx) = last_playing_idx {
                    self.loser_id = Some(self.players[lp_idx].id.clone());
                    self.players[lp_idx].finish_rank = Some(self.finish_order.len() + 1);
                } else {
                    self.loser_id = Some(self.players[elim_idx].id.clone());
                    self.players[elim_idx].finish_rank = Some(self.finish_order.len() + 1);
                }
                if let Some(w_idx) = self.players.iter().position(|p| p.id == self.finish_order[0]) {
                    self.finish_round_win(w_idx, None, 0);
                    return;
                }
            }
            if let Some(surv_idx) = last_playing_idx {
                self.finish_round_win(surv_idx, None, 0);
                return;
            }
        }

        self.status = "PLAYING".to_string();
        self.current_player_index = self.next_player_index(elim_idx, self.direction, 1);
        let v_id = self.players[elim_idx].id.clone();
        let v_name = self.players[elim_idx].name.clone();
        let msg = reason_msg.unwrap_or_else(|| {
            format!(
                "{v_name} mencapai batas {} kartu dan tersingkir (No Mercy)!",
                self.config.mercy_limit
            )
        });
        self.record_event(
            "mercy_eliminated",
            Some(&v_id),
            msg,
            json!({
                "victimId": v_id,
                "mercyLimit": self.config.mercy_limit,
                "eliminated": true,
            }),
        );
        self.bump_version();
    }

    fn finish_round_win(
        &mut self,
        winner_idx: usize,
        last_card: Option<&UnoCard>,
        extra_penalty_before_score: usize,
    ) {
        let is_points_mode =
            self.config.game_mode == "points500" || self.config.game_mode == "points1000";
        let target_points = self.config.point_target;
        let mut penalty_applied = Value::Null;

        if is_points_mode {
            if let Some(lc) = last_card {
                let plus_amt = lc.draw_amount();
                if plus_amt > 0 && self.playing_count() >= 1 {
                    let draw_count = if extra_penalty_before_score > 0 {
                        extra_penalty_before_score
                    } else {
                        plus_amt
                    };
                    let mut dir = self.direction;
                    if lc.value == "wild_reverse4" && self.playing_count() >= 2 {
                        dir *= -1;
                    }
                    let victim_idx = self.next_player_index(winner_idx, dir, 1);
                    if victim_idx != winner_idx && self.players[victim_idx].is_playing() {
                        let v_id = self.players[victim_idx].id.clone();
                        let v_name = self.players[victim_idx].name.clone();
                        let (drawn, elim) = self.draw_cards_with_mercy(victim_idx, draw_count);
                        penalty_applied = json!({
                            "victimId": v_id,
                            "victimName": v_name,
                            "drawnCount": drawn.len(),
                            "eliminated": elim,
                        });
                    }
                }
            }
        }

        let hand_points_sum: u32 = self
            .players
            .iter()
            .enumerate()
            .filter(|(i, p)| *i != winner_idx && p.is_playing())
            .map(|(_, p)| p.hand.iter().map(|c| c.points()).sum::<u32>())
            .sum();

        let mercy_elim_count = self.mercy_eliminated_ids.len() as u32;
        let mercy_bonus = if is_points_mode {
            mercy_elim_count * UNO_MERCY_BONUS_POINTS
        } else {
            0
        };
        let round_points = hand_points_sum + mercy_bonus;

        if is_points_mode {
            self.players[winner_idx].score += round_points;
        } else {
            self.players[winner_idx].score += 1;
        }
        if self.config.game_mode == "quick" || self.players[winner_idx].score >= target_points {
            self.players[winner_idx].wins += 1;
        }

        let w_id = self.players[winner_idx].id.clone();
        let w_name = self.players[winner_idx].name.clone();
        let w_score = self.players[winner_idx].score;
        let loser_name = self
            .loser_id
            .as_deref()
            .and_then(|lid| self.players.iter().find(|p| p.id == lid))
            .map(|p| p.name.clone());

        let per_player: Vec<Value> = self
            .players
            .iter()
            .map(|p| {
                let hp: u32 = if p.id == w_id || !p.is_playing() {
                    0
                } else {
                    p.hand.iter().map(|c| c.points()).sum()
                };
                json!({
                    "id": p.id,
                    "name": p.name,
                    "isBot": p.is_bot,
                    "surrendered": p.surrendered,
                    "waitingNextRound": p.waiting_next_round,
                    "eliminated": p.eliminated,
                    "finished": p.finished,
                    "finishRank": p.finish_rank,
                    "isLoser": self.loser_id.as_deref() == Some(p.id.as_str()),
                    "cardsLeft": p.hand.len(),
                    "handPoints": hp,
                    "totalScore": p.score,
                    "wins": p.wins,
                })
            })
            .collect();

        self.last_round_breakdown = json!({
            "roundNumber": self.round_number,
            "winnerId": w_id,
            "winnerName": w_name,
            "loserId": self.loser_id,
            "loserName": loser_name,
            "finishOrder": self.finish_order,
            "handPointsSum": hand_points_sum,
            "mercyBonus": mercy_bonus,
            "mercyEliminatedCount": mercy_elim_count,
            "pointTarget": target_points,
            "roundPoints": round_points,
            "totalScore": w_score,
            "penaltyApplied": penalty_applied,
            "perPlayer": per_player,
        });

        self.pending_effect_card_id = None;
        self.pending_wild_meta = None;
        self.color_choice_context = None;
        self.pending_challenge = None;
        self.pending_auto_penalty = None;
        self.pending_uno_hold = None;
        self.drawn_card_id = None;
        self.has_drawn_this_turn = false;
        self.uno_vulnerable_ids.clear();
        self.is_stacking_active = false;
        self.pending_draw_count = 0;
        self.last_stack_amount = 0;
        self.challenge_eligible = false;
        self.round_winner_id = Some(w_id.clone());

        let is_last_loser = self.config.finish_mode == "last_loser";
        if self.config.game_mode == "quick" || w_score >= target_points {
            self.status = "GAME_OVER".to_string();
            self.winner_id = Some(w_id.clone());
            let msg = if is_points_mode {
                format!("{w_name} menang pertandingan UNO dengan {w_score} poin!")
            } else if let Some(ref lname) = loser_name.filter(|_| is_last_loser) {
                format!("Ronde selesai! {w_name} Juara 1, {lname} kalah terakhir.")
            } else {
                format!("{w_name} menghabiskan kartu dan memenangkan UNO!")
            };
            self.record_event("game_over", Some(&w_id), msg, json!({}));
        } else {
            self.status = "ROUND_OVER".to_string();
            self.winner_id = None;
            let msg = if let Some(ref lname) = loser_name.filter(|_| is_last_loser) {
                format!(
                    "Ronde {} selesai! {w_name} Juara 1 (+{round_points} poin), {lname} terakhir.",
                    self.round_number,
                )
            } else {
                format!(
                    "{w_name} memenangkan Ronde {} (+{round_points} poin, total {w_score}/{target_points}).",
                    self.round_number
                )
            };
            self.record_event("round_over", Some(&w_id), msg, json!({}));
        }
        self.bump_version();
    }

    pub fn start_round(&mut self, rotate_dealer: bool) -> Result<(), GameError> {
        let active_count = self.players.iter().filter(|p| !p.surrendered).count();
        if active_count < 2 {
            return Err(GameError::new(
                "MIN_PLAYERS",
                "Minimal 2 pemain aktif untuk memulai UNO.",
                400,
            ));
        }

        for p in &mut self.players {
            p.hand.clear();
            p.has_called_uno = false;
            p.waiting_next_round = false;
            p.eliminated = false;
            p.finished = false;
            p.finish_rank = None;
        }

        self.round_number += 1;
        if !self.players.is_empty() {
            if rotate_dealer {
                self.dealer_index = self.next_player_index(self.dealer_index, 1, 1);
            } else {
                self.dealer_index %= self.players.len();
                if self.players[self.dealer_index].surrendered {
                    self.dealer_index = self.next_player_index(self.dealer_index, -1, 1);
                }
            }
        }
        self.direction = 1;
        self.aside_pile.clear();
        self.mercy_eliminated_ids.clear();
        self.pending_effect_card_id = None;
        self.drawn_card_id = None;
        self.has_drawn_this_turn = false;
        self.uno_vulnerable_ids.clear();
        self.is_stacking_active = false;
        self.pending_draw_count = 0;
        self.last_stack_amount = 0;
        self.challenge_eligible = false;
        self.pending_challenge = None;
        self.pending_auto_penalty = None;
        self.pending_uno_hold = None;
        self.pending_wild_meta = None;
        self.color_choice_context = None;
        self.last_reveal_draw = Value::Null;
        self.finish_order.clear();
        self.loser_id = None;
        self.winner_id = None;
        self.round_winner_id = None;

        let hand_size = self.config.initial_hand_size;
        let plus_scale = self.config.plus_card_scale;
        let mut deck = match self.config.deck_type.as_str() {
            "no_mercy" => {
                self.deck_count = if active_count * hand_size > 110 { 2 } else { 1 };
                create_no_mercy_deck_scaled(self.deck_count, plus_scale)
            }
            "extreme" => {
                self.deck_count = 2;
                create_uno_deck_scaled(2, true, plus_scale)
            }
            _ => {
                self.deck_count = if active_count * hand_size > 56 { 2 } else { 1 };
                create_uno_deck_scaled(self.deck_count, false, plus_scale)
            }
        };
        deck.shuffle(&mut rand::rng());

        let n_players = self.players.len();
        for _ in 0..hand_size {
            let mut idx = self.dealer_index;
            for _ in 0..n_players {
                idx = (idx + 1) % n_players;
                if !self.players[idx].surrendered {
                    if let Some(card) = deck.pop() {
                        self.players[idx].hand.push(card);
                    }
                }
            }
        }

        let first_active = self.next_player_index(self.dealer_index, 1, 1);

        if self.config.opening_card_rule == "number_only"
            || (self.config.deck_type == "no_mercy" && self.config.opening_card_rule != "classic")
        {
            let mut initial_discard = Vec::new();
            let mut opener = deck.pop();
            while let Some(c) = opener.take() {
                if is_number_val(&c.value) && c.color != "wild" {
                    opener = Some(c);
                    break;
                }
                initial_discard.push(c);
                opener = deck.pop();
            }
            let opener_label = opener.as_ref().map(|c| c.label()).unwrap_or_default();
            let opener_color = opener
                .as_ref()
                .filter(|c| UNO_COLORS.contains(&c.color.as_str()))
                .map(|c| c.color.clone())
                .unwrap_or_else(|| "red".to_string());
            if let Some(c) = opener {
                initial_discard.push(c);
            }
            self.draw_pile = deck;
            self.discard_pile = initial_discard;
            self.status = "PLAYING".to_string();
            self.active_color = Some(opener_color);
            self.current_player_index = first_active;
            let fa_id = self.players[first_active].id.clone();
            let fa_name = self.players[first_active].name.clone();
            let mode_suffix = if self.config.deck_type == "no_mercy" {
                " No Mercy"
            } else {
                ""
            };
            self.record_event(
                "round_start",
                Some(&fa_id),
                format!("Ronde {}{mode_suffix} dimulai! Kartu awal {opener_label}, giliran {fa_name}.", self.round_number),
                json!({}),
            );
            self.bump_version();
            return Ok(());
        }

        // Classic / Extreme opener: wild4 / mega+ / roulette cannot open
        let mut opener = deck.pop();
        for _ in 0..25 {
            let bad = opener.as_ref().is_some_and(|c| {
                c.draw_amount() >= 4 || c.value == "wild_roulette" || c.value == "wild_gali"
            });
            if !bad {
                break;
            }
            if let Some(c) = opener.take() {
                deck.insert(0, c);
            }
            deck.shuffle(&mut rand::rng());
            opener = deck.pop();
        }

        self.draw_pile = deck;
        self.discard_pile = opener.clone().into_iter().collect();

        match opener {
            None => {
                self.status = "PLAYING".to_string();
                self.active_color = Some("red".to_string());
                self.current_player_index = first_active;
            }
            Some(ref op) if op.value == "wild" => {
                self.status = "CHOOSING_COLOR".to_string();
                self.active_color = None;
                self.pending_effect_card_id = Some(op.id.clone());
                self.pending_wild_meta = Some(PendingWildMeta {
                    is_opener_wild: true,
                    kind: Some("opener_wild".to_string()),
                    victim_id: None,
                    previous_active_color: None,
                    was_illegal: false,
                    was_stacking_before: false,
                });
                let fa_id = self.players[first_active].id.clone();
                let fa_name = self.players[first_active].name.clone();
                self.color_choice_context = Some(ColorChoiceContext {
                    kind: "opener_wild".to_string(),
                    chooser_id: fa_id.clone(),
                    offender_id: fa_id.clone(),
                    victim_id: None,
                });
                self.current_player_index = first_active;
                self.record_event(
                    "opener_wild",
                    Some(&fa_id),
                    format!("Kartu pembuka Wild! {fa_name} memilih warna awal."),
                    json!({}),
                );
            }
            Some(ref op) if op.value == "skip" => {
                self.status = "PLAYING".to_string();
                self.active_color = Some(op.color.clone());
                let skipped_id = self.players[first_active].id.clone();
                let skipped_name = self.players[first_active].name.clone();
                let next_idx = self.next_player_index(first_active, 1, 1);
                let next_name = self.players[next_idx].name.clone();
                self.current_player_index = next_idx;
                self.record_event(
                    "opener_skip",
                    Some(&skipped_id),
                    format!("Kartu pembuka {}: {skipped_name} dilewati, giliran {next_name}.", op.label()),
                    json!({ "skippedPlayerId": skipped_id }),
                );
            }
            Some(ref op) if op.value == "reverse" => {
                self.status = "PLAYING".to_string();
                self.active_color = Some(op.color.clone());
                self.direction = -1;
                self.current_player_index = self.dealer_index;
                let st_id = self.players[self.dealer_index].id.clone();
                let st_name = self.players[self.dealer_index].name.clone();
                self.record_event(
                    "opener_reverse",
                    Some(&st_id),
                    format!("Kartu pembuka {}: arah dibalik, {st_name} (Dealer) jalan pertama!", op.label()),
                    json!({}),
                );
            }
            Some(ref op) if op.value == "draw2" => {
                self.active_color = Some(op.color.clone());
                let v_id = self.players[first_active].id.clone();
                let v_name = self.players[first_active].name.clone();
                let op_label = op.label();
                if self.config.allow_stacking {
                    self.status = "PLAYING".to_string();
                    self.is_stacking_active = true;
                    self.pending_draw_count = 2;
                    self.last_stack_amount = 2;
                    self.challenge_eligible = false;
                    self.current_player_index = first_active;
                    self.record_event(
                        "opener_draw2_stack",
                        Some(&v_id),
                        format!("Kartu pembuka {op_label}: {v_name} dapat menumpuk +2/+4 atau mengambil 2 kartu."),
                        json!({}),
                    );
                } else {
                    let (_, elim) = self.draw_cards_with_mercy(first_active, 2);
                    if elim {
                        self.resolve_post_elimination(first_active, None);
                        return Ok(());
                    }
                    let next_idx = self.next_player_index(first_active, 1, 1);
                    self.status = "PLAYING".to_string();
                    self.current_player_index = next_idx;
                    self.record_event(
                        "opener_draw2",
                        Some(&v_id),
                        format!("Kartu pembuka {op_label}: {v_name} ambil 2 kartu dan dilewati!"),
                        json!({ "victimId": v_id, "drawnCount": 2 }),
                    );
                }
            }
            Some(op) => {
                self.status = "PLAYING".to_string();
                self.active_color = Some(op.color.clone());
                self.current_player_index = first_active;
                let fa_id = self.players[first_active].id.clone();
                let fa_name = self.players[first_active].name.clone();
                self.record_event(
                    "round_start",
                    Some(&fa_id),
                    format!(
                        "Ronde {} dimulai! Kartu awal {}, giliran {fa_name}.",
                        self.round_number,
                        op.label()
                    ),
                    json!({}),
                );
            }
        }

        self.bump_version();
        Ok(())
    }

    fn can_jump_in(&self, card: &UnoCard) -> bool {
        self.config.enable_jump_in
            && self.status == "PLAYING"
            && !self.is_stacking_active
            && self.pending_auto_penalty.is_none()
            && self.pending_uno_hold.is_none()
            && card.color != "wild"
            && self.discard_pile.last().is_some_and(|top| top.color == card.color && top.value == card.value)
    }

    pub fn play_card(
        &mut self,
        player_id: &str,
        card_id: &str,
        defer_auto_penalty: bool,
    ) -> Result<(), GameError> {
        self.play_card_with_target(player_id, card_id, defer_auto_penalty, None)
    }

    fn play_card_with_target(
        &mut self,
        player_id: &str,
        card_id: &str,
        defer_auto_penalty: bool,
        swap_target_id: Option<&str>,
    ) -> Result<(), GameError> {
        if self.status != "PLAYING" {
            return Err(GameError::new(
                "INVALID_STATE",
                "Sedang menunggu aksi khusus sebelum dapat memainkan kartu.",
                409,
            ));
        }
        if self.pending_auto_penalty.is_some() {
            return Err(GameError::new(
                "PENALTY_PENDING",
                "Penalti kartu sebelumnya sedang diproses. Tunggu sebentar.",
                409,
            ));
        }
        if self.pending_uno_hold.is_some() {
            return Err(GameError::new(
                "UNO_HOLD_PENDING",
                "Jendela tangkap UNO sedang berlangsung. Tunggu sebentar.",
                409,
            ));
        }

        let p_idx = self
            .players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan di meja.", 403))?;
        let card_pos = self.players[p_idx].hand.iter().position(|c| c.id == card_id);
        let is_jump_in = p_idx != self.current_player_index;
        if is_jump_in && !card_pos.is_some_and(|pos| self.can_jump_in(&self.players[p_idx].hand[pos])) {
            return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 409));
        }
        if !self.players[p_idx].is_playing() {
            if self.players[p_idx].waiting_next_round {
                return Err(GameError::new("PLAYER_WAITING", "Anda bergabung di tengah ronde dan menunggu ronde berikutnya.", 403));
            }
            if self.players[p_idx].surrendered {
                return Err(GameError::new("PLAYER_SURRENDERED", "Anda sudah menyerah.", 403));
            }
            if self.players[p_idx].eliminated {
                return Err(GameError::new("PLAYER_ELIMINATED", "Anda sudah tersingkir.", 403));
            }
            return Err(GameError::new("PLAYER_FINISHED", "Anda sudah selesai.", 403));
        }

        let card_pos = card_pos.ok_or_else(|| {
            GameError::new("CARD_NOT_IN_HAND", "Kartu tidak ditemukan di tangan Anda.", 400)
        })?;
        let card = self.players[p_idx].hand[card_pos].clone();

        if !self.is_card_playable(&card, &self.players[p_idx].hand) {
            return Err(GameError::new(
                "CARD_NOT_PLAYABLE",
                "Kartu ini tidak cocok dengan warna, simbol, atau status meja saat ini.",
                400,
            ));
        }

        let mut swap_target_index = None;
        if self.config.enable_07_rules && self.config.manual_seven_swap && card.value == "7"
            && self.players[p_idx].hand.len() > 1
        {
            if let Some(target_id) = swap_target_id {
                swap_target_index = Some(self.players.iter().enumerate()
                    .position(|(idx, p)| idx != p_idx && p.id == target_id && p.is_playing())
                    .ok_or_else(|| GameError::new(
                        "INVALID_SWAP_TARGET", "Pilih lawan yang masih bermain untuk bertukar kartu.", 400,
                    ))?);
            }
        }

        if is_jump_in {
            self.bot_turn_deadline = None;
            self.human_turn_deadline = None;
        }
        self.current_player_index = p_idx;
        self.players[p_idx].consecutive_timeouts = 0;
        self.has_drawn_this_turn = false;
        self.last_reveal_draw = Value::Null;
        self.close_catch_window_except(player_id);

        let wild4_meta = if card.value == "wild4" {
            let prev_col = self.active_color.clone();
            let was_illegal = self.config.wild_draw4_rule == "challenge"
                && prev_col.as_ref().is_some_and(|col| {
                    self.players[p_idx]
                        .hand
                        .iter()
                        .any(|c| c.id != card.id && &c.color == col)
                });
            Some(PendingWildMeta {
                is_opener_wild: false,
                kind: None,
                victim_id: None,
                previous_active_color: prev_col,
                was_illegal,
                was_stacking_before: self.is_stacking_active,
            })
        } else {
            None
        };

        self.players[p_idx].hand.remove(card_pos);

        let mut discarded_extra = 0usize;
        if card.value == "discard_all" && card.color != "wild" {
            let mut extra = Vec::new();
            let mut kept = Vec::new();
            for c in self.players[p_idx].hand.drain(..) {
                if c.color == card.color {
                    extra.push(c);
                } else {
                    kept.push(c);
                }
            }
            discarded_extra = extra.len();
            self.players[p_idx].hand = kept;
            self.discard_pile.extend(extra);
        }
        self.discard_pile.push(card.clone());

        // Check win / podium finish BEFORE color choice / 0-7 / challenge
        if self.players[p_idx].hand.is_empty() {
            let is_last_loser = self.config.finish_mode == "last_loser";
            let other_playing = self
                .players
                .iter()
                .enumerate()
                .filter(|(i, p)| *i != p_idx && p.is_playing())
                .count();

            if is_last_loser {
                self.players[p_idx].finished = true;
                self.players[p_idx].has_called_uno = false;
                let rank = self.finish_order.len() + 1;
                self.players[p_idx].finish_rank = Some(rank);
                self.finish_order.push(player_id.to_string());
                self.remove_uno_vulnerable(player_id);

                if other_playing >= 2 {
                    let plus_amt = card.draw_amount();
                    if card.value == "wild_roulette" || card.value == "wild_gali" {
                        let victim_idx = self.next_player_index(p_idx, self.direction, 1);
                        let target_col = self
                            .active_color
                            .clone()
                            .unwrap_or_else(|| "red".to_string());
                        let (revealed, elim) = self.draw_until_target_color(victim_idx, &target_col);
                        let v_id = self.players[victim_idx].id.clone();
                        let v_name = self.players[victim_idx].name.clone();
                        let p_name = self.players[p_idx].name.clone();
                        self.last_reveal_draw = json!({
                            "kind": "wild_roulette",
                            "actorId": player_id,
                            "victimId": v_id,
                            "targetColor": target_col,
                            "cards": revealed,
                            "eliminated": elim,
                        });
                        if elim {
                            self.resolve_post_elimination(
                                victim_idx,
                                Some(format!(
                                    "{p_name} Juara {rank}! {v_name} menggali Roulette warna {} hingga batas Mercy dan tersingkir!",
                                    color_label(&target_col)
                                )),
                            );
                            return Ok(());
                        }
                        self.current_player_index = self.next_player_index(p_idx, self.direction, 2);
                        self.status = "PLAYING".to_string();
                        self.record_event(
                            "player_finished",
                            Some(player_id),
                            format!(
                                "{p_name} Juara {rank}! {v_name} menggali {} kartu Roulette ({}).",
                                revealed.len(),
                                color_label(&target_col)
                            ),
                            json!({
                                "finishedPlayerId": player_id,
                                "finishRank": rank,
                                "remainingCount": other_playing,
                                "cardValue": card.value,
                                "victimId": v_id,
                                "drawnCount": revealed.len(),
                                "revealedCards": revealed,
                            }),
                        );
                        self.bump_version();
                        return Ok(());
                    }

                    if card.color == "wild" {
                        if self.active_color.is_none() {
                            self.active_color = Some("red".to_string());
                        }
                        if card.value == "wild_reverse4" {
                            self.direction *= -1;
                        }
                        if plus_amt > 0 {
                            let v_idx = self.next_player_index(p_idx, self.direction, 1);
                            if self.config.allow_stacking {
                                self.is_stacking_active = true;
                                self.pending_draw_count =
                                    self.apply_stack_cap_value(self.pending_draw_count, plus_amt);
                                self.last_stack_amount = plus_amt;
                                self.challenge_eligible = false;
                                self.current_player_index = v_idx;
                            } else {
                                let (_, elim) = self.draw_cards_with_mercy(v_idx, plus_amt);
                                if elim {
                                    self.resolve_post_elimination(v_idx, None);
                                    return Ok(());
                                }
                                self.current_player_index =
                                    self.next_player_index(p_idx, self.direction, 2);
                            }
                        } else {
                            self.current_player_index =
                                self.next_player_index(p_idx, self.direction, 1);
                        }
                    } else {
                        self.active_color = Some(card.color.clone());
                        if card.value == "skip" {
                            self.current_player_index =
                                self.next_player_index(p_idx, self.direction, 2);
                        } else if card.value == "skip_everyone" {
                            self.current_player_index =
                                self.next_player_index(p_idx, self.direction, 1);
                        } else if card.value == "reverse" {
                            self.direction *= -1;
                            self.current_player_index =
                                self.next_player_index(p_idx, self.direction, 1);
                        } else if plus_amt > 0 {
                            let v_idx = self.next_player_index(p_idx, self.direction, 1);
                            if self.config.allow_stacking {
                                self.is_stacking_active = true;
                                self.pending_draw_count =
                                    self.apply_stack_cap_value(self.pending_draw_count, plus_amt);
                                self.last_stack_amount = plus_amt;
                                self.challenge_eligible = false;
                                self.current_player_index = v_idx;
                            } else {
                                let (_, elim) = self.draw_cards_with_mercy(v_idx, plus_amt);
                                if elim {
                                    self.resolve_post_elimination(v_idx, None);
                                    return Ok(());
                                }
                                self.current_player_index =
                                    self.next_player_index(p_idx, self.direction, 2);
                            }
                        } else {
                            self.current_player_index =
                                self.next_player_index(p_idx, self.direction, 1);
                        }
                    }
                    self.status = "PLAYING".to_string();
                    let p_name = self.players[p_idx].name.clone();
                    self.record_event(
                        "player_finished",
                        Some(player_id),
                        format!("{p_name} habis kartu dan meraih Juara {rank}! Permainan lanjut ({other_playing} pemain tersisa)."),
                        json!({
                            "finishedPlayerId": player_id,
                            "finishRank": rank,
                            "remainingCount": other_playing,
                            "cardValue": card.value,
                            "color": self.active_color,
                        }),
                    );
                    self.bump_version();
                    return Ok(());
                }

                // Only 1 playing left -> final loser
                if let Some(last_idx) = self.players.iter().position(|p| p.is_playing()) {
                    self.loser_id = Some(self.players[last_idx].id.clone());
                    self.players[last_idx].finish_rank = Some(self.finish_order.len() + 1);
                }
                let first_w = self
                    .players
                    .iter()
                    .position(|p| p.id == self.finish_order[0])
                    .unwrap_or(p_idx);
                let plus_amt = card.draw_amount();
                let extra = if self.is_stacking_active && plus_amt > 0 {
                    self.apply_stack_cap_value(self.pending_draw_count, plus_amt)
                } else {
                    0
                };
                self.finish_round_win(first_w, Some(&card), extra);
                return Ok(());
            }

            let plus_amt = card.draw_amount();
            let extra = if self.is_stacking_active && plus_amt > 0 {
                self.apply_stack_cap_value(self.pending_draw_count, plus_amt)
            } else {
                0
            };
            self.finish_round_win(p_idx, Some(&card), extra);
            return Ok(());
        }

        if self.players[p_idx].hand.len() == 1 && !self.players[p_idx].has_called_uno {
            self.add_uno_vulnerable(player_id);
        }

        let p_name = self.players[p_idx].name.clone();

        if card.color == "wild" {
            let victim_idx = self.next_player_index(p_idx, self.direction, 1);
            let victim_id = self.players[victim_idx].id.clone();
            let victim_name = self.players[victim_idx].name.clone();

            if card.value == "wild_roulette" || card.value == "wild_gali" {
                self.status = "CHOOSING_COLOR".to_string();
                self.pending_effect_card_id = Some(card.id);
                self.current_player_index = p_idx;
                self.pending_wild_meta = Some(PendingWildMeta {
                    is_opener_wild: false,
                    kind: Some("wild_roulette".to_string()),
                    victim_id: Some(victim_id.clone()),
                    previous_active_color: None,
                    was_illegal: false,
                    was_stacking_before: false,
                });
                self.color_choice_context = Some(ColorChoiceContext {
                    kind: "wild_roulette".to_string(),
                    chooser_id: player_id.to_string(),
                    offender_id: player_id.to_string(),
                    victim_id: Some(victim_id.clone()),
                });
                self.record_event(
                    "choosing_color",
                    Some(player_id),
                    format!("{p_name} melempar Wild Color Roulette dan memilih warna target untuk {victim_name}!"),
                    json!({ "cardValue": "wild_roulette", "victimId": victim_id }),
                );
                self.bump_version();
                return Ok(());
            }

            self.status = "CHOOSING_COLOR".to_string();
            self.pending_effect_card_id = Some(card.id.clone());
            self.pending_wild_meta = wild4_meta.or(Some(PendingWildMeta {
                is_opener_wild: false,
                kind: None,
                victim_id: None,
                previous_active_color: self.active_color.clone(),
                was_illegal: false,
                was_stacking_before: self.is_stacking_active,
            }));
            self.color_choice_context = Some(ColorChoiceContext {
                kind: card.value.clone(),
                chooser_id: player_id.to_string(),
                offender_id: player_id.to_string(),
                victim_id: Some(victim_id),
            });
            self.record_event(
                "choosing_color",
                Some(player_id),
                format!("{p_name} memainkan {} dan sedang memilih warna.", card.label()),
                json!({}),
            );
            self.bump_version();
            return Ok(());
        }

        self.active_color = Some(card.color.clone());
        let is_vuln = self.uno_vulnerable_ids.iter().any(|id| id == player_id);

        match card.value.as_str() {
            "skip" => {
                let pc = self.playing_count();
                let sk_idx = self.next_player_index(p_idx, self.direction, 1);
                let sk_id = self.players[sk_idx].id.clone();
                let sk_name = self.players[sk_idx].name.clone();
                self.current_player_index = self.next_player_index(p_idx, self.direction, 2);
                if pc == 2 && defer_auto_penalty && is_vuln {
                    self.pending_uno_hold = Some(player_id.to_string());
                }
                self.record_event(
                    "skip",
                    Some(player_id),
                    format!("{p_name} memainkan {}: {sk_name} dilewati!", card.label()),
                    json!({ "cardValue": "skip", "skippedPlayerId": sk_id }),
                );
            }
            "skip_everyone" => {
                self.current_player_index = p_idx;
                if defer_auto_penalty && is_vuln {
                    self.pending_uno_hold = Some(player_id.to_string());
                }
                self.record_event(
                    "skip_everyone",
                    Some(player_id),
                    format!("{p_name} memainkan {}: Semua lawan dilewati, {p_name} jalan lagi!", card.label()),
                    json!({ "cardValue": "skip_everyone", "color": card.color }),
                );
            }
            "reverse" => {
                if self.playing_count() == 2 {
                    let sk_idx = self.next_player_index(p_idx, self.direction, 1);
                    let sk_id = self.players[sk_idx].id.clone();
                    let sk_name = self.players[sk_idx].name.clone();
                    self.current_player_index = self.next_player_index(p_idx, self.direction, 2);
                    if defer_auto_penalty && is_vuln {
                        self.pending_uno_hold = Some(player_id.to_string());
                    }
                    self.record_event(
                        "reverse",
                        Some(player_id),
                        format!("{p_name} memainkan Reverse (2 pemain aktif = Skip): {sk_name} dilewati!"),
                        json!({ "cardValue": "reverse", "actedAsSkip": true, "skippedPlayerId": sk_id }),
                    );
                } else {
                    self.direction *= -1;
                    self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                    let dir_label = if self.direction == 1 {
                        "Searah Jarum Jam"
                    } else {
                        "Berlawanan Arah"
                    };
                    self.record_event(
                        "reverse",
                        Some(player_id),
                        format!("{p_name} membalik arah putaran ({dir_label})!"),
                        json!({ "cardValue": "reverse", "direction": self.direction }),
                    );
                }
            }
            "draw2" | "draw4" => {
                let amt = card.draw_amount();
                let v_idx = self.next_player_index(p_idx, self.direction, 1);
                let v_id = self.players[v_idx].id.clone();
                let v_name = self.players[v_idx].name.clone();

                if self.config.allow_stacking {
                    self.is_stacking_active = true;
                    self.pending_draw_count = self.apply_stack_cap_value(self.pending_draw_count, amt);
                    self.last_stack_amount = amt;
                    self.challenge_eligible = false;
                    self.current_player_index = v_idx;
                    let ev_name = if card.value == "draw4" {
                        "stack_draw4"
                    } else {
                        "stack_draw2"
                    };
                    self.record_event(
                        ev_name,
                        Some(player_id),
                        format!(
                            "{p_name} menaikkan tumpukan +{amt}! Total penalti: +{} ke {v_name}.",
                            self.pending_draw_count
                        ),
                        json!({
                            "cardValue": card.value,
                            "pendingDrawCount": self.pending_draw_count,
                            "addedCount": amt,
                        }),
                    );
                } else if defer_auto_penalty && is_vuln {
                    self.pending_auto_penalty = Some(PendingAutoPenalty {
                        kind: card.value.clone(),
                        offender_id: player_id.to_string(),
                        victim_id: v_id.clone(),
                        count: amt,
                        target_color: None,
                        card_value: card.value.clone(),
                    });
                    let ev_name = if card.value == "draw4" {
                        "draw4_pending"
                    } else {
                        "draw2_pending"
                    };
                    self.record_event(
                        ev_name,
                        Some(player_id),
                        format!("{p_name} melempar {} ke {v_name} (lupa teriak UNO!).", card.label()),
                        json!({ "cardValue": card.value, "victimId": v_id, "pendingPenalty": true }),
                    );
                } else {
                    let (drawn, elim) = self.draw_cards_with_mercy(v_idx, amt);
                    if elim {
                        self.resolve_post_elimination(v_idx, None);
                        return Ok(());
                    }
                    self.current_player_index = self.next_player_index(p_idx, self.direction, 2);
                    let ev_name = if card.value == "draw4" {
                        "draw4"
                    } else {
                        "draw2"
                    };
                    self.record_event(
                        ev_name,
                        Some(player_id),
                        format!(
                            "{p_name} melempar {}: {v_name} ambil {} kartu dan dilewati!",
                            card.label(),
                            drawn.len()
                        ),
                        json!({ "cardValue": card.value, "victimId": v_id, "drawnCount": drawn.len() }),
                    );
                }
            }
            "discard_all" => {
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                let msg = if discarded_extra > 0 {
                    format!(
                        "{p_name} memainkan {} dan membuang {} kartu {} sekaligus!",
                        card.label(),
                        discarded_extra + 1,
                        color_label(&card.color)
                    )
                } else {
                    format!("{p_name} memainkan {}.", card.label())
                };
                self.record_event(
                    "discard_all",
                    Some(player_id),
                    msg,
                    json!({ "cardValue": "discard_all", "color": card.color, "discardedExtra": discarded_extra }),
                );
            }
            "0" if self.config.enable_07_rules => {
                let cycle = self.playing_indices_in_order(p_idx, self.direction);
                let cycle_ids: Vec<String> =
                    cycle.iter().map(|&i| self.players[i].id.clone()).collect();
                if cycle.len() >= 2 {
                    let snapshot: Vec<Vec<UnoCard>> =
                        cycle.iter().map(|&i| self.players[i].hand.clone()).collect();
                    for k in 0..cycle.len() {
                        let recv = cycle[(k + 1) % cycle.len()];
                        self.players[recv].hand = snapshot[k].clone();
                    }
                }
                self.uno_vulnerable_ids.clear();
                let mut new_vulns = Vec::new();
                for &idx in &cycle {
                    self.players[idx].has_called_uno = false;
                    if self.players[idx].hand.len() == 1 {
                        new_vulns.push(self.players[idx].id.clone());
                    }
                }
                for vid in new_vulns {
                    self.add_uno_vulnerable(&vid);
                }
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                let dir_str = if self.direction == 1 {
                    "searah"
                } else {
                    "berlawanan arah"
                };
                self.record_event(
                    "zero_pass",
                    Some(player_id),
                    format!("{p_name} memainkan 0 Pass! Seluruh tangan pemain berputar {dir_str}."),
                    json!({ "cardValue": "0", "color": card.color, "direction": self.direction, "cycleIds": cycle_ids }),
                );
            }
            "7" if self.config.enable_07_rules => {
                let target_idx = swap_target_index.unwrap_or_else(|| self.next_player_index(p_idx, self.direction, 1));
                let target_id = self.players[target_idx].id.clone();
                let target_name = self.players[target_idx].name.clone();
                let actor_before = self.players[p_idx].hand.len();
                let target_before = self.players[target_idx].hand.len();
                if target_idx != p_idx {
                    let my_hand = std::mem::take(&mut self.players[p_idx].hand);
                    let their_hand = std::mem::take(&mut self.players[target_idx].hand);
                    self.players[p_idx].hand = their_hand;
                    self.players[target_idx].hand = my_hand;
                    self.players[p_idx].has_called_uno = false;
                    self.players[target_idx].has_called_uno = false;
                    self.remove_uno_vulnerable(player_id);
                    self.remove_uno_vulnerable(&target_id);
                    if self.players[p_idx].hand.len() == 1 {
                        self.add_uno_vulnerable(player_id);
                    }
                    if self.players[target_idx].hand.len() == 1 {
                        self.add_uno_vulnerable(&target_id);
                    }
                }
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                self.record_event(
                    "seven_swap",
                    Some(player_id),
                    format!("{p_name} memainkan 7 Swap dan bertukar tangan dengan {target_name}!"),
                    json!({
                        "cardValue": "7",
                        "color": card.color,
                        "targetId": target_id,
                        "targetName": target_name,
                        "actorCountBefore": actor_before,
                        "targetCountBefore": target_before,
                    }),
                );
            }
            _ => {
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                self.record_event(
                    "play",
                    Some(player_id),
                    format!("{p_name} memainkan {}.", card.label()),
                    json!({ "cardValue": card.value, "color": card.color }),
                );
            }
        }

        self.bump_version();
        Ok(())
    }

    pub fn choose_wild_color(
        &mut self,
        player_id: &str,
        color: &str,
        defer_auto_penalty: bool,
    ) -> Result<(), GameError> {
        if self.status != "CHOOSING_COLOR" {
            return Err(GameError::new(
                "INVALID_STATE",
                "Saat ini tidak sedang memilih warna Wild.",
                409,
            ));
        }
        if !UNO_COLORS.contains(&color) {
            return Err(GameError::new(
                "INVALID_COLOR",
                "Warna tidak valid. Pilih merah, kuning, hijau, atau biru.",
                400,
            ));
        }
        let p_idx = self
            .players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan.", 403))?;
        if p_idx != self.current_player_index {
            return Err(GameError::new(
                "NOT_YOUR_TURN",
                "Bukan Anda yang sedang memilih warna.",
                409,
            ));
        }

        self.players[p_idx].consecutive_timeouts = 0;
        let p_name = self.players[p_idx].name.clone();
        let effect_card = self.discard_pile.last().cloned();
        let meta = self.pending_wild_meta.take();

        self.active_color = Some(color.to_string());
        self.pending_effect_card_id = None;
        self.color_choice_context = None;

        if meta.as_ref().is_some_and(|m| m.is_opener_wild) {
            self.status = "PLAYING".to_string();
            self.record_event(
                "color_chosen",
                Some(player_id),
                format!("{p_name} memilih warna awal {} dan langsung bermain.", color_label(color)),
                json!({ "color": color }),
            );
            self.bump_version();
            return Ok(());
        }

        if let Some(m) = meta
            .as_ref()
            .filter(|m| m.kind.as_deref().is_some_and(|k| k == "wild_roulette" || k == "wild_gali"))
        {
            let v_idx = m
                .victim_id
                .as_deref()
                .and_then(|vid| self.players.iter().position(|p| p.id == vid))
                .filter(|&i| self.players[i].is_playing())
                .unwrap_or_else(|| self.next_player_index(p_idx, self.direction, 1));
            let v_id = self.players[v_idx].id.clone();
            let v_name = self.players[v_idx].name.clone();
            let is_vuln = self.uno_vulnerable_ids.iter().any(|id| id == player_id);

            if defer_auto_penalty && is_vuln {
                self.status = "PLAYING".to_string();
                self.pending_auto_penalty = Some(PendingAutoPenalty {
                    kind: "wild_roulette".to_string(),
                    offender_id: player_id.to_string(),
                    victim_id: v_id.clone(),
                    count: 0,
                    target_color: Some(color.to_string()),
                    card_value: "wild_roulette".to_string(),
                });
                self.record_event(
                    "wild_roulette_pending",
                    Some(player_id),
                    format!(
                        "{p_name} memilih warna {} untuk Color Roulette ke {v_name} (lupa teriak UNO!).",
                        color_label(color)
                    ),
                    json!({ "color": color, "victimId": v_id, "pendingPenalty": true }),
                );
                self.bump_version();
                return Ok(());
            }

            let (revealed, elim) = self.draw_until_target_color(v_idx, color);
            self.last_reveal_draw = json!({
                "kind": "wild_roulette",
                "offenderId": player_id,
                "victimId": v_id,
                "targetColor": color,
                "cards": revealed,
                "eliminated": elim,
            });
            if elim {
                self.resolve_post_elimination(
                    v_idx,
                    Some(format!(
                        "{v_name} menggali Roulette warna {} sebanyak {} kartu hingga batas Mercy dan tersingkir!",
                        color_label(color),
                        revealed.len()
                    )),
                );
                return Ok(());
            }
            self.status = "PLAYING".to_string();
            self.current_player_index = self.next_player_index(v_idx, self.direction, 1);
            self.record_event(
                "wild_roulette_resolved",
                Some(player_id),
                format!(
                    "{p_name} memicu Color Roulette ({}): {v_name} menggali {} kartu hingga warna {} dan dilewati!",
                    color_label(color),
                    revealed.len(),
                    color_label(color)
                ),
                json!({
                    "color": color,
                    "victimId": v_id,
                    "drawnCount": revealed.len(),
                    "revealedCards": revealed,
                }),
            );
            self.bump_version();
            return Ok(());
        }

        let is_vuln = self.uno_vulnerable_ids.iter().any(|id| id == player_id);

        if effect_card.as_ref().is_some_and(|c| c.value == "wild_reverse4") {
            let pc = self.playing_count();
            let v_idx = if pc == 2 {
                p_idx
            } else {
                self.direction *= -1;
                self.next_player_index(p_idx, self.direction, 1)
            };
            let v_id = self.players[v_idx].id.clone();
            let v_name = self.players[v_idx].name.clone();

            if self.config.allow_stacking {
                self.is_stacking_active = true;
                self.pending_draw_count = self.apply_stack_cap_value(self.pending_draw_count, 4);
                self.last_stack_amount = 4;
                self.challenge_eligible = false;
                self.status = "PLAYING".to_string();
                self.current_player_index = v_idx;
                if pc == 2 && defer_auto_penalty && is_vuln {
                    self.pending_uno_hold = Some(player_id.to_string());
                }
                let msg = if pc == 2 {
                    format!(
                        "{p_name} memainkan Wild Reverse +4 ({}) di duel 2 pemain! Penalti +{} berbalik ke {v_name}!",
                        color_label(color),
                        self.pending_draw_count
                    )
                } else {
                    format!(
                        "{p_name} membalik arah dengan Wild Reverse +4 ({})! Total tumpukan: +{} ke {v_name}!",
                        color_label(color),
                        self.pending_draw_count
                    )
                };
                self.record_event(
                    "stack_wild_reverse4",
                    Some(player_id),
                    msg,
                    json!({
                        "color": color,
                        "victimId": v_id,
                        "direction": self.direction,
                        "addedCount": 4,
                        "pendingDrawCount": self.pending_draw_count,
                    }),
                );
            } else {
                let (drawn, elim) = self.draw_cards_with_mercy(v_idx, 4);
                if elim {
                    self.resolve_post_elimination(v_idx, None);
                    return Ok(());
                }
                self.status = "PLAYING".to_string();
                self.current_player_index = self.next_player_index(v_idx, self.direction, 1);
                self.record_event(
                    "wild4",
                    Some(player_id),
                    format!(
                        "{p_name} membalik arah dengan Wild Reverse +4 ({}): {v_name} ambil {} kartu!",
                        color_label(color),
                        drawn.len()
                    ),
                    json!({ "color": color, "victimId": v_id, "direction": self.direction, "drawnCount": drawn.len() }),
                );
            }
            self.bump_version();
            return Ok(());
        }

        if effect_card.as_ref().is_some_and(|c| c.value == "wild4") {
            let v_idx = self.next_player_index(p_idx, self.direction, 1);
            let v_id = self.players[v_idx].id.clone();
            let v_name = self.players[v_idx].name.clone();
            let was_stacking_before = meta.as_ref().is_some_and(|m| m.was_stacking_before);
            let was_illegal = meta.as_ref().is_some_and(|m| m.was_illegal);
            let prev_col = meta.and_then(|m| m.previous_active_color);

            if self.config.allow_stacking {
                let first_attack = !was_stacking_before;
                self.is_stacking_active = true;
                self.pending_draw_count = self.apply_stack_cap_value(self.pending_draw_count, 4);
                self.last_stack_amount = 4;

                if first_attack && self.config.wild_draw4_rule == "challenge" {
                    self.challenge_eligible = true;
                    self.status = "CHALLENGE_WD4".to_string();
                    self.current_player_index = v_idx;
                    self.pending_challenge = Some(PendingWd4Challenge {
                        offender_id: player_id.to_string(),
                        victim_id: v_id.clone(),
                        previous_active_color: prev_col,
                        was_illegal,
                    });
                    self.record_event(
                        "wild4_challenge_open",
                        Some(player_id),
                        format!(
                            "{p_name} melempar Wild +4 ({}): {v_name} dapat Terima, Tantang, atau Tumpuk!",
                            color_label(color)
                        ),
                        json!({
                            "color": color,
                            "victimId": v_id,
                            "pendingDrawCount": self.pending_draw_count,
                            "addedCount": 4,
                        }),
                    );
                } else {
                    self.challenge_eligible = false;
                    self.status = "PLAYING".to_string();
                    self.current_player_index = v_idx;
                    self.record_event(
                        "stack_wild4",
                        Some(player_id),
                        format!(
                            "{p_name} menumpuk Wild +4 ({})! Total penalti: +{} ke {v_name}.",
                            color_label(color),
                            self.pending_draw_count
                        ),
                        json!({
                            "color": color,
                            "victimId": v_id,
                            "pendingDrawCount": self.pending_draw_count,
                            "addedCount": 4,
                        }),
                    );
                }
            } else if self.config.wild_draw4_rule == "challenge" {
                self.status = "CHALLENGE_WD4".to_string();
                self.challenge_eligible = false;
                self.current_player_index = v_idx;
                self.pending_challenge = Some(PendingWd4Challenge {
                    offender_id: player_id.to_string(),
                    victim_id: v_id.clone(),
                    previous_active_color: prev_col,
                    was_illegal,
                });
                self.record_event(
                    "wild4_challenge_open",
                    Some(player_id),
                    format!(
                        "{p_name} memainkan Wild +4 dan memilih warna {}. Menunggu keputusan {v_name}.",
                        color_label(color)
                    ),
                    json!({ "color": color, "victimId": v_id }),
                );
            } else if defer_auto_penalty && is_vuln {
                self.status = "PLAYING".to_string();
                self.pending_auto_penalty = Some(PendingAutoPenalty {
                    kind: "wild4".to_string(),
                    offender_id: player_id.to_string(),
                    victim_id: v_id.clone(),
                    count: 4,
                    target_color: None,
                    card_value: "wild4".to_string(),
                });
                self.record_event(
                    "wild4_pending",
                    Some(player_id),
                    format!("{p_name} memainkan Wild +4 ({}) tanpa teriak UNO!", color_label(color)),
                    json!({ "color": color, "victimId": v_id, "pendingPenalty": true }),
                );
            } else {
                let (drawn, elim) = self.draw_cards_with_mercy(v_idx, 4);
                if elim {
                    self.resolve_post_elimination(v_idx, None);
                    return Ok(());
                }
                self.status = "PLAYING".to_string();
                self.current_player_index = self.next_player_index(p_idx, self.direction, 2);
                self.record_event(
                    "wild4",
                    Some(player_id),
                    format!(
                        "{p_name} memainkan Wild +4 ({}): {v_name} ambil {} kartu dan dilewati!",
                        color_label(color),
                        drawn.len()
                    ),
                    json!({ "color": color, "victimId": v_id, "drawnCount": drawn.len() }),
                );
            }
        } else if let Some(ec) = effect_card.as_ref().filter(|c| c.draw_amount() >= 6) {
            let amt = ec.draw_amount();
            let v_idx = self.next_player_index(p_idx, self.direction, 1);
            let v_id = self.players[v_idx].id.clone();
            let v_name = self.players[v_idx].name.clone();

            if self.config.allow_stacking {
                self.is_stacking_active = true;
                self.pending_draw_count = self.apply_stack_cap_value(self.pending_draw_count, amt);
                self.last_stack_amount = amt;
                self.challenge_eligible = false;
                self.status = "PLAYING".to_string();
                self.current_player_index = v_idx;
                self.record_event(
                    "stack_wild_plus",
                    Some(player_id),
                    format!(
                        "{p_name} melempar Wild +{amt} ({})! Total tumpukan: +{} ke {v_name}!",
                        color_label(color),
                        self.pending_draw_count
                    ),
                    json!({
                        "color": color,
                        "victimId": v_id,
                        "cardValue": ec.value,
                        "addedCount": amt,
                        "pendingDrawCount": self.pending_draw_count,
                    }),
                );
            } else {
                let (drawn, elim) = self.draw_cards_with_mercy(v_idx, amt);
                if elim {
                    self.resolve_post_elimination(v_idx, None);
                    return Ok(());
                }
                self.status = "PLAYING".to_string();
                self.current_player_index = self.next_player_index(p_idx, self.direction, 2);
                self.record_event(
                    "wild_plus",
                    Some(player_id),
                    format!(
                        "{p_name} memainkan Wild +{amt} ({}): {v_name} ambil {} kartu dan dilewati!",
                        color_label(color),
                        drawn.len()
                    ),
                    json!({
                        "color": color,
                        "victimId": v_id,
                        "cardValue": ec.value,
                        "drawnCount": drawn.len(),
                    }),
                );
            }
        } else {
            self.status = "PLAYING".to_string();
            self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
            self.record_event(
                "wild",
                Some(player_id),
                format!("{p_name} mengganti warna meja menjadi {}.", color_label(color)),
                json!({ "color": color }),
            );
        }

        self.bump_version();
        Ok(())
    }

    pub fn execute_pending_auto_penalty(&mut self) {
        let Some(pending) = self.pending_auto_penalty.take() else {
            return;
        };
        self.has_drawn_this_turn = false;
        let victim_idx = self.players.iter().position(|p| p.id == pending.victim_id);
        let offender_idx = self.players.iter().position(|p| p.id == pending.offender_id);

        if let Some(v_idx) = victim_idx.filter(|&i| self.players[i].is_playing()) {
            let v_name = self.players[v_idx].name.clone();
            let off_name = offender_idx.map(|i| self.players[i].name.clone());
            if pending.kind == "wild_roulette" || pending.kind == "wild_gali" {
                let color = pending
                    .target_color
                    .clone()
                    .or_else(|| self.active_color.clone())
                    .unwrap_or_else(|| "red".to_string());
                let (revealed, elim) = self.draw_until_target_color(v_idx, &color);
                self.last_reveal_draw = json!({
                    "kind": "wild_roulette",
                    "offenderId": pending.offender_id,
                    "victimId": pending.victim_id,
                    "targetColor": color,
                    "cards": revealed,
                    "eliminated": elim,
                });
                if elim {
                    self.resolve_post_elimination(
                        v_idx,
                        Some(format!(
                            "{v_name} menggali Roulette warna {} hingga batas Mercy dan tersingkir!",
                            color_label(&color)
                        )),
                    );
                    return;
                }
                self.current_player_index = self.next_player_index(v_idx, self.direction, 1);
                self.record_event(
                    "wild_roulette_resolved",
                    Some(&pending.offender_id),
                    format!(
                        "{v_name} menggali {} kartu Roulette ({}) dan dilewati!",
                        revealed.len(),
                        color_label(&color)
                    ),
                    json!({
                        "color": color,
                        "victimId": pending.victim_id,
                        "drawnCount": revealed.len(),
                        "revealedCards": revealed,
                    }),
                );
                self.bump_version();
                return;
            }

            let (drawn, elim) = self.draw_cards_with_mercy(v_idx, pending.count);
            if elim {
                self.resolve_post_elimination(v_idx, None);
                return;
            }
            self.current_player_index = self.next_player_index(v_idx, self.direction, 1);
            let ev_type = match pending.card_value.as_str() {
                "wild4" => "wild4",
                "draw4" => "draw4",
                _ => "draw2",
            };
            let suffix = off_name
                .map(|n| format!(" dari {n}"))
                .unwrap_or_default();
            self.record_event(
                ev_type,
                Some(&pending.offender_id),
                format!(
                    "{v_name} mengambil +{} kartu penalti{suffix} dan dilewati.",
                    drawn.len()
                ),
                json!({
                    "cardValue": pending.card_value,
                    "victimId": pending.victim_id,
                    "drawnCount": drawn.len(),
                }),
            );
        } else if let Some(o_idx) = offender_idx {
            self.current_player_index = self.next_player_index(o_idx, self.direction, 1);
        }

        self.bump_version();
    }

    pub fn draw_one_card(&mut self, player_id: &str) -> Result<(), GameError> {
        if self.status != "PLAYING" {
            return Err(GameError::new(
                "INVALID_STATE",
                "Tidak dapat mengambil kartu saat fase ini.",
                409,
            ));
        }
        if self.pending_auto_penalty.is_some() {
            return Err(GameError::new(
                "PENALTY_PENDING",
                "Penalti kartu sebelumnya sedang diproses. Tunggu sebentar.",
                409,
            ));
        }
        if self.pending_uno_hold.is_some() {
            return Err(GameError::new(
                "UNO_HOLD_PENDING",
                "Jendela tangkap UNO sedang berlangsung. Tunggu sebentar.",
                409,
            ));
        }

        let p_idx = self
            .players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan.", 403))?;
        if p_idx != self.current_player_index {
            return Err(GameError::new(
                "NOT_YOUR_TURN",
                "Bukan giliran Anda untuk mengambil kartu.",
                409,
            ));
        }
        if !self.players[p_idx].is_playing() {
            return Err(GameError::new("FORBIDDEN", "Pemain tidak aktif.", 403));
        }

        self.players[p_idx].consecutive_timeouts = 0;
        self.last_reveal_draw = Value::Null;
        let p_name = self.players[p_idx].name.clone();

        if self.is_stacking_active {
            let penalty = self.pending_draw_count;
            let (drawn, elim) = self.draw_cards_with_mercy(p_idx, penalty);
            self.is_stacking_active = false;
            self.pending_draw_count = 0;
            self.last_stack_amount = 0;
            self.challenge_eligible = false;
            if elim {
                self.resolve_post_elimination(
                    p_idx,
                    Some(format!(
                        "{p_name} terkena tumpukan hingga batas {} kartu dan tersingkir (No Mercy)!",
                        self.config.mercy_limit
                    )),
                );
                return Ok(());
            }
            self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
            self.record_event(
                "stack_penalty",
                Some(player_id),
                format!("{p_name} tidak menumpuk dan mengambil {} kartu penalti!", drawn.len()),
                json!({ "count": drawn.len() }),
            );
            self.bump_version();
            return Ok(());
        }

        self.close_catch_window_except(player_id);

        if self.has_drawn_this_turn {
            return Err(GameError::new(
                "ALREADY_DRAWN",
                "Anda sudah mengambil 1 kartu pada giliran ini. Mainkan kartu yang tersedia.",
                409,
            ));
        }

        if self.config.draw_mode == "until_playable" {
            let mut dug_cards: Vec<UnoCard> = Vec::new();
            let mut found_playable: Option<UnoCard> = None;
            for _ in 0..50 {
                let (step_cards, elim) = self.draw_cards_with_mercy(p_idx, 1);
                if step_cards.is_empty() {
                    break;
                }
                let card = step_cards[0].clone();
                dug_cards.push(card.clone());
                if elim {
                    self.resolve_post_elimination(p_idx, None);
                    return Ok(());
                }
                if self.is_card_playable(&card, &self.players[p_idx].hand) {
                    found_playable = Some(card);
                    break;
                }
            }
            if dug_cards.is_empty() {
                self.has_drawn_this_turn = false;
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                self.record_event(
                    "deck_exhausted_pass",
                    Some(player_id),
                    format!("Tumpukan dek habis: giliran {p_name} lewat."),
                    json!({}),
                );
                self.bump_version();
                return Ok(());
            }
            let dug_len = dug_cards.len();
            if let Some(playable_card) = found_playable {
                self.has_drawn_this_turn = true;
                self.status = "WAITING_DRAWN_ACTION".to_string();
                self.drawn_card_id = Some(playable_card.id.clone());
                let msg = if dug_len == 1 {
                    format!("{p_name} mengambil 1 kartu yang bisa langsung dimainkan.")
                } else {
                    format!("{p_name} menggali {dug_len} kartu hingga mendapat kartu yang bisa dimainkan!")
                };
                self.record_event(
                    "draw_playable",
                    Some(player_id),
                    msg,
                    json!({ "drawnCardId": playable_card.id, "drawnCount": dug_len }),
                );
            } else {
                let has_other_playable = self.players[p_idx]
                    .hand
                    .iter()
                    .any(|c| self.is_card_playable(c, &self.players[p_idx].hand));
                if has_other_playable {
                    self.has_drawn_this_turn = true;
                    self.record_event(
                        "draw_keep_turn",
                        Some(player_id),
                        format!("{p_name} menggali {dug_len} kartu dan masih dapat memainkan kartu di tangan."),
                        json!({ "drawnCount": dug_len }),
                    );
                } else {
                    self.has_drawn_this_turn = false;
                    self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                    self.record_event(
                        "draw_pass",
                        Some(player_id),
                        format!("{p_name} menggali {dug_len} kartu tanpa kartu cocok dan mengakhiri giliran."),
                        json!({ "drawnCount": dug_len }),
                    );
                }
            }
            self.bump_version();
            return Ok(());
        }

        let (drawn, elim) = self.draw_cards_with_mercy(p_idx, 1);
        if elim {
            self.resolve_post_elimination(p_idx, None);
            return Ok(());
        }
        if drawn.is_empty() {
            self.has_drawn_this_turn = false;
            self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
            self.record_event(
                "deck_exhausted_pass",
                Some(player_id),
                format!("Tumpukan dek habis: giliran {p_name} lewat."),
                json!({}),
            );
            self.bump_version();
            return Ok(());
        }

        let drawn_card = drawn[0].clone();
        if self.is_card_playable(&drawn_card, &self.players[p_idx].hand) {
            self.has_drawn_this_turn = true;
            self.status = "WAITING_DRAWN_ACTION".to_string();
            self.drawn_card_id = Some(drawn_card.id.clone());
            self.record_event(
                "draw_playable",
                Some(player_id),
                format!("{p_name} mengambil 1 kartu yang bisa langsung dimainkan."),
                json!({ "drawnCardId": drawn_card.id }),
            );
        } else {
            let has_other_playable = self.players[p_idx]
                .hand
                .iter()
                .any(|c| self.is_card_playable(c, &self.players[p_idx].hand));
            if has_other_playable {
                self.has_drawn_this_turn = true;
                self.record_event(
                    "draw_keep_turn",
                    Some(player_id),
                    format!("{p_name} mengambil 1 kartu dan masih dapat memainkan kartu di tangan."),
                    json!({ "drawnCardId": drawn_card.id }),
                );
            } else {
                self.has_drawn_this_turn = false;
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                self.record_event(
                    "draw_pass",
                    Some(player_id),
                    format!("{p_name} mengambil 1 kartu dan mengakhiri giliran."),
                    json!({}),
                );
            }
        }

        self.bump_version();
        Ok(())
    }

    pub fn play_drawn_card(&mut self, player_id: &str, defer_auto_penalty: bool) -> Result<(), GameError> {
        self.play_drawn_card_with_target(player_id, defer_auto_penalty, None)
    }

    fn play_drawn_card_with_target(
        &mut self,
        player_id: &str,
        defer_auto_penalty: bool,
        swap_target_id: Option<&str>,
    ) -> Result<(), GameError> {
        if self.status != "WAITING_DRAWN_ACTION" || self.drawn_card_id.is_none() {
            return Err(GameError::new(
                "INVALID_STATE",
                "Tidak ada kartu hasil pengambilan yang menunggu dimainkan.",
                409,
            ));
        }
        let p_idx = self
            .players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan.", 403))?;
        if p_idx != self.current_player_index {
            return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 409));
        }
        let Some(cid) = self.drawn_card_id.take() else {
            return Err(GameError::new(
                "INVALID_STATE",
                "Tidak ada kartu yang baru diambil pada giliran ini.",
                409,
            ));
        };
        let had_drawn = self.has_drawn_this_turn;
        self.has_drawn_this_turn = false;
        self.status = "PLAYING".to_string();
        let result = self.play_card_with_target(player_id, &cid, defer_auto_penalty, swap_target_id);
        if result.is_err() {
            self.drawn_card_id = Some(cid);
            self.has_drawn_this_turn = had_drawn;
            self.status = "WAITING_DRAWN_ACTION".to_string();
        }
        result
    }

    pub fn keep_drawn_card(&mut self, player_id: &str) -> Result<(), GameError> {
        let can_pass = self.status == "WAITING_DRAWN_ACTION"
            || (self.status == "PLAYING" && self.has_drawn_this_turn && !self.is_stacking_active);
        if !can_pass {
            return Err(GameError::new(
                "INVALID_STATE",
                "Tidak sedang menunggu keputusan kartu yang diambil.",
                409,
            ));
        }
        let p_idx = self
            .players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan.", 403))?;
        if p_idx != self.current_player_index {
            return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 409));
        }
        self.players[p_idx].consecutive_timeouts = 0;
        let p_name = self.players[p_idx].name.clone();
        self.close_catch_window_except(player_id);

        self.drawn_card_id = None;
        self.has_drawn_this_turn = false;
        self.status = "PLAYING".to_string();
        self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
        self.record_event(
            "keep_drawn",
            Some(player_id),
            format!("{p_name} menyimpan kartu dan melewati giliran."),
            json!({}),
        );
        self.bump_version();
        Ok(())
    }

    pub fn respond_to_wild4(
        &mut self,
        player_id: &str,
        action: &str,
        card_id: Option<&str>,
    ) -> Result<(), GameError> {
        if self.status != "CHALLENGE_WD4" || self.pending_challenge.is_none() {
            return Err(GameError::new(
                "INVALID_STATE",
                "Saat ini tidak ada tantangan Wild +4 yang aktif.",
                409,
            ));
        }
        let victim_idx = self
            .players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan.", 403))?;
        let Some(challenge) = self.pending_challenge.clone() else {
            return Err(GameError::new(
                "INVALID_STATE",
                "Saat ini tidak ada tantangan Wild +4 yang aktif.",
                409,
            ));
        };
        if challenge.victim_id != player_id {
            return Err(GameError::new(
                "NOT_CHALLENGE_VICTIM",
                "Hanya pemain target serangan +4 yang dapat merespons.",
                403,
            ));
        }

        let offender_idx = self
            .players
            .iter()
            .position(|p| p.id == challenge.offender_id);
        self.players[victim_idx].consecutive_timeouts = 0;
        self.close_catch_window_except(player_id);
        self.has_drawn_this_turn = false;
        let v_name = self.players[victim_idx].name.clone();

        match action {
            "accept" => {
                let count = if self.is_stacking_active {
                    self.pending_draw_count
                } else {
                    4
                };
                let (drawn, elim) = self.draw_cards_with_mercy(victim_idx, count);
                self.pending_challenge = None;
                self.is_stacking_active = false;
                self.pending_draw_count = 0;
                self.last_stack_amount = 0;
                self.challenge_eligible = false;
                if elim {
                    self.resolve_post_elimination(victim_idx, None);
                    return Ok(());
                }
                self.status = "PLAYING".to_string();
                self.current_player_index = self.next_player_index(victim_idx, self.direction, 1);
                self.record_event(
                    "challenge_accept",
                    Some(player_id),
                    format!("{v_name} menerima penalti +{} kartu dan gilirannya dilewati.", drawn.len()),
                    json!({ "drawnCount": drawn.len() }),
                );
                self.bump_version();
                Ok(())
            }
            "challenge" => {
                let can_challenge = self.config.wild_draw4_rule == "challenge"
                    && (!self.config.allow_stacking || self.challenge_eligible);
                if !can_challenge {
                    return Err(GameError::new(
                        "CHALLENGE_DISABLED",
                        "Tantangan +4 tidak tersedia pada situasi ini.",
                        400,
                    ));
                }
                let was_illegal = challenge.was_illegal;
                self.pending_challenge = None;
                self.is_stacking_active = false;
                self.pending_draw_count = 0;
                self.last_stack_amount = 0;
                self.challenge_eligible = false;
                self.status = "PLAYING".to_string();

                if was_illegal {
                    let (off_drawn, off_elim) = if let Some(o_idx) = offender_idx {
                        self.draw_cards_with_mercy(o_idx, 4)
                    } else {
                        (Vec::new(), false)
                    };
                    if off_elim {
                        if let Some(o_idx) = offender_idx {
                            self.current_player_index = victim_idx;
                            if self.playing_count() <= 1 {
                                self.resolve_post_elimination(o_idx, None);
                                return Ok(());
                            }
                        }
                    }
                    self.current_player_index = victim_idx;
                    let off_name = offender_idx
                        .map(|i| self.players[i].name.as_str())
                        .unwrap_or("Pelaku");
                    self.record_event(
                        "challenge_success",
                        Some(player_id),
                        format!(
                            "Tantangan berhasil! {off_name} terbukti bluff dan mengambil {} kartu. {v_name} tetap jalan!",
                            off_drawn.len()
                        ),
                        json!({
                            "wasIllegal": true,
                            "offenderId": challenge.offender_id,
                            "victimId": player_id,
                            "drawnCount": off_drawn.len(),
                        }),
                    );
                } else {
                    let (drawn, elim) = self.draw_cards_with_mercy(victim_idx, 6);
                    if elim {
                        self.resolve_post_elimination(victim_idx, None);
                        return Ok(());
                    }
                    self.current_player_index = self.next_player_index(victim_idx, self.direction, 1);
                    self.record_event(
                        "challenge_fail",
                        Some(player_id),
                        format!(
                            "Tantangan gagal! Wild +4 sah, {v_name} mengambil {} kartu dan kehilangan giliran.",
                            drawn.len()
                        ),
                        json!({
                            "wasIllegal": false,
                            "offenderId": challenge.offender_id,
                            "victimId": player_id,
                            "drawnCount": drawn.len(),
                        }),
                    );
                }
                self.bump_version();
                Ok(())
            }
            "stack" => {
                if !self.config.allow_stacking {
                    return Err(GameError::new(
                        "STACKING_DISABLED",
                        "Aturan Tumpuk (+2 s/d +25) sedang tidak aktif.",
                        400,
                    ));
                }
                let stack_cap = self.effective_stack_cap();
                if stack_cap > 0 && self.pending_draw_count >= stack_cap {
                    return Err(GameError::new(
                        "STACK_CAP_REACHED",
                        format!("Tumpukan penalti sudah mencapai batas maksimal +{stack_cap}."),
                        400,
                    ));
                }
                let min_req = if self.last_stack_amount > 0 {
                    self.last_stack_amount
                } else {
                    4
                };
                let is_any_stack = self.config.stacking_rule == "any";
                let matches_stack = |c: &UnoCard| -> bool {
                    let amt = c.draw_amount();
                    if is_any_stack {
                        amt > 0
                    } else {
                        amt >= min_req
                    }
                };
                let stack_pos = match card_id {
                    Some(cid) => self.players[victim_idx]
                        .hand
                        .iter()
                        .position(|c| c.id == cid && matches_stack(c)),
                    None => self.players[victim_idx]
                        .hand
                        .iter()
                        .position(matches_stack),
                }
                .ok_or_else(|| {
                    GameError::new(
                        "NO_STACK_CARD",
                        "Anda tidak memiliki kartu penalti yang cukup besar untuk menumpuk.",
                        400,
                    )
                })?;

                let stacked_card = self.players[victim_idx].hand.remove(stack_pos);
                let amt = stacked_card.draw_amount();
                self.discard_pile.push(stacked_card.clone());
                self.pending_challenge = None;
                self.challenge_eligible = false;

                if self.players[victim_idx].hand.is_empty() {
                    let total_pen = self.apply_stack_cap_value(self.pending_draw_count, amt);
                    self.finish_round_win(victim_idx, Some(&stacked_card), total_pen);
                    return Ok(());
                }

                if self.players[victim_idx].hand.len() == 1 && !self.players[victim_idx].has_called_uno {
                    self.add_uno_vulnerable(player_id);
                }

                if stacked_card.color != "wild" {
                    let next_idx = self.next_player_index(victim_idx, self.direction, 1);
                    let next_name = self.players[next_idx].name.clone();
                    self.active_color = Some(stacked_card.color.clone());
                    self.is_stacking_active = true;
                    self.pending_draw_count = self.apply_stack_cap_value(self.pending_draw_count, amt);
                    self.last_stack_amount = amt;
                    self.status = "PLAYING".to_string();
                    self.current_player_index = next_idx;
                    self.record_event(
                        "stack_draw4",
                        Some(player_id),
                        format!(
                            "{v_name} membalas tumpukan dengan {}! Total +{} ke {next_name}!",
                            stacked_card.label(),
                            self.pending_draw_count
                        ),
                        json!({
                            "stacked": true,
                            "addedCount": amt,
                            "pendingDrawCount": self.pending_draw_count,
                        }),
                    );
                    self.bump_version();
                    return Ok(());
                }

                self.status = "CHOOSING_COLOR".to_string();
                self.pending_effect_card_id = Some(stacked_card.id.clone());
                self.current_player_index = victim_idx;
                self.pending_wild_meta = Some(PendingWildMeta {
                    is_opener_wild: false,
                    kind: None,
                    victim_id: None,
                    previous_active_color: self.active_color.clone(),
                    was_illegal: false,
                    was_stacking_before: true,
                });
                self.color_choice_context = Some(ColorChoiceContext {
                    kind: stacked_card.value.clone(),
                    chooser_id: player_id.to_string(),
                    offender_id: player_id.to_string(),
                    victim_id: None,
                });
                self.record_event(
                    "choosing_color",
                    Some(player_id),
                    format!("{v_name} membalas tumpukan dengan {} dan memilih warna baru!", stacked_card.label()),
                    json!({ "stacked": true, "addedCount": amt }),
                );
                self.bump_version();
                Ok(())
            }
            _ => Err(GameError::new(
                "INVALID_ACTION",
                "Keputusan Challenge +4 tidak valid.",
                400,
            )),
        }
    }

    pub fn call_uno(&mut self, player_id: &str) -> Result<bool, GameError> {
        let p_idx = self
            .players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan.", 403))?;
        if !self.players[p_idx].is_playing() {
            return Ok(false);
        }

        let has_playable_pre = if self.status == "WAITING_DRAWN_ACTION" {
            self.drawn_card_id.is_some()
        } else {
            self.players[p_idx]
                .hand
                .iter()
                .any(|c| self.is_card_playable(c, &self.players[p_idx].hand))
        };

        let is_pre = (self.status == "PLAYING" || self.status == "WAITING_DRAWN_ACTION")
            && self.pending_auto_penalty.is_none()
            && self.current_player_index == p_idx
            && self.players[p_idx].hand.len() == 2
            && has_playable_pre;

        let is_post = self.players[p_idx].hand.len() == 1
            && !self.players[p_idx].has_called_uno
            && self.uno_vulnerable_ids.iter().any(|id| id == player_id);

        if !is_pre && !is_post {
            return Ok(false);
        }

        self.players[p_idx].has_called_uno = true;
        self.remove_uno_vulnerable(player_id);
        if self.pending_uno_hold.as_deref() == Some(player_id) {
            self.pending_uno_hold = None;
        }
        let p_name = self.players[p_idx].name.clone();
        self.record_event(
            "uno_call",
            Some(player_id),
            format!("{p_name} berteriak \"UNO!\""),
            json!({ "targetId": player_id }),
        );
        self.bump_version();
        Ok(true)
    }

    pub fn catch_uno(&mut self, catcher_id: &str, target_id: Option<&str>) -> Result<(), GameError> {
        let c_idx = self
            .players
            .iter()
            .position(|p| p.id == catcher_id)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Pemain tidak ditemukan.", 403))?;
        if !self.players[c_idx].is_playing() {
            return Err(GameError::new(
                "PLAYER_SURRENDERED",
                "Pemain yang sudah keluar atau selesai tidak bisa menangkap UNO.",
                403,
            ));
        }
        if self.uno_vulnerable_ids.is_empty() {
            return Err(GameError::new(
                "NO_VULNERABLE_UNO",
                "Tidak ada pemain yang lupa memanggil UNO saat ini.",
                409,
            ));
        }

        let resolved_target = target_id
            .map(str::to_string)
            .or_else(|| {
                self.uno_vulnerable_ids
                    .iter()
                    .find(|id| id.as_str() != catcher_id)
                    .cloned()
            })
            .unwrap_or_else(|| self.uno_vulnerable_ids[0].clone());

        if !self.uno_vulnerable_ids.iter().any(|id| id == &resolved_target) {
            return Err(GameError::new(
                "NOT_VULNERABLE",
                "Pemain tersebut sudah aman atau jendela tangkap telah ditutup.",
                409,
            ));
        }
        if catcher_id == resolved_target {
            return Err(GameError::new(
                "SELF_CATCH",
                "Anda tidak bisa menangkap diri sendiri. Tekan tombol UNO!",
                400,
            ));
        }

        let t_idx = self
            .players
            .iter()
            .position(|p| p.id == resolved_target)
            .ok_or_else(|| GameError::new("UNKNOWN_PLAYER", "Target tidak ditemukan.", 403))?;

        self.remove_uno_vulnerable(&resolved_target);
        if self.pending_uno_hold.as_deref() == Some(resolved_target.as_str()) {
            self.pending_uno_hold = None;
        }

        let c_name = self.players[c_idx].name.clone();
        let t_name = self.players[t_idx].name.clone();
        let (drawn, elim) = self.draw_cards_with_mercy(t_idx, 2);
        if elim && self.playing_count() <= 1 {
            self.resolve_post_elimination(
                t_idx,
                Some(format!(
                    "{c_name} menangkap {t_name} lupa UNO! {t_name} melewati batas Mercy dan tersingkir!"
                )),
            );
            return Ok(());
        }

        let msg = if elim {
            format!("{c_name} menangkap {t_name} lupa UNO! {t_name} mencapai batas Mercy dan tersingkir!")
        } else {
            format!(
                "{c_name} menangkap {t_name} lupa UNO! {t_name} mengambil +{} kartu penalti!",
                drawn.len()
            )
        };
        self.record_event(
            "uno_catch",
            Some(catcher_id),
            msg,
            json!({
                "catcherId": catcher_id,
                "targetId": resolved_target,
                "drawnCount": drawn.len(),
                "eliminated": elim,
            }),
        );
        self.bump_version();
        Ok(())
    }

    pub fn surrender_player(&mut self, player_id: &str) {
        let Some(p_idx) = self.players.iter().position(|p| p.id == player_id) else {
            return;
        };
        if !self.players[p_idx].is_playing() {
            return;
        }

        self.players[p_idx].surrendered = true;
        self.players[p_idx].has_called_uno = false;
        self.remove_uno_vulnerable(player_id);
        if self.pending_uno_hold.as_deref() == Some(player_id) {
            self.pending_uno_hold = None;
        }
        let cards = std::mem::take(&mut self.players[p_idx].hand);
        self.aside_pile.extend(cards);

        if self
            .pending_auto_penalty
            .as_ref()
            .is_some_and(|p| p.offender_id == player_id || p.victim_id == player_id)
        {
            self.pending_auto_penalty = None;
        }

        let p_name = self.players[p_idx].name.clone();

        if self.playing_count() <= 1 {
            let last_idx = self.players.iter().position(|p| p.is_playing());
            if !self.finish_order.is_empty() {
                if let Some(li) = last_idx {
                    self.loser_id = Some(self.players[li].id.clone());
                    self.players[li].finish_rank = Some(self.finish_order.len() + 1);
                }
                if let Some(wi) = self.players.iter().position(|p| p.id == self.finish_order[0]) {
                    self.finish_round_win(wi, None, 0);
                    return;
                }
            }
            if let Some(si) = last_idx {
                self.players[si].wins += 1;
                if self.config.game_mode == "quick" {
                    self.players[si].score = self.players[si].wins;
                }
            }
            self.status = "GAME_OVER".to_string();
            self.winner_id = last_idx.map(|i| self.players[i].id.clone());
            self.round_winner_id = self.winner_id.clone();
            self.pending_effect_card_id = None;
            self.pending_wild_meta = None;
            self.color_choice_context = None;
            self.pending_challenge = None;
            self.drawn_card_id = None;
            self.is_stacking_active = false;
            self.pending_draw_count = 0;
            self.last_stack_amount = 0;
            self.challenge_eligible = false;
            let msg = last_idx
                .map(|i| {
                    format!(
                        "{p_name} keluar dari ronde. {} memenangkan pertandingan!",
                        self.players[i].name
                    )
                })
                .unwrap_or_else(|| "Seluruh pemain meninggalkan meja.".to_string());
            self.record_event("game_over_surrender", Some(player_id), msg, json!({}));
            self.bump_version();
            return;
        }

        if self.status == "CHALLENGE_WD4" {
            if let Some(ch) = self.pending_challenge.take() {
                let v_idx = self.players.iter().position(|p| p.id == ch.victim_id);
                self.is_stacking_active = false;
                self.pending_draw_count = 0;
                self.last_stack_amount = 0;
                self.challenge_eligible = false;
                self.status = "PLAYING".to_string();

                if ch.victim_id == player_id {
                    self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                    let next_name = self.players[self.current_player_index].name.clone();
                    self.record_event(
                        "player_surrender",
                        Some(player_id),
                        format!("{p_name} menyerah saat tantangan +4. Giliran lanjut ke {next_name}."),
                        json!({}),
                    );
                } else if ch.offender_id == player_id {
                    self.current_player_index = v_idx
                        .filter(|&i| self.players[i].is_playing())
                        .unwrap_or_else(|| self.next_player_index(p_idx, self.direction, 1));
                    let cur_name = self.players[self.current_player_index].name.clone();
                    self.record_event(
                        "player_surrender",
                        Some(player_id),
                        format!("{p_name} (pelaku +4) keluar dari ronde. Tantangan dibatalkan dan {cur_name} bermain normal."),
                        json!({}),
                    );
                } else {
                    self.record_event(
                        "player_surrender",
                        Some(player_id),
                        format!("{p_name} keluar dari ronde ini."),
                        json!({}),
                    );
                }
                self.bump_version();
                return;
            }
        }

        if matches!(
            self.status.as_str(),
            "PLAYING" | "CHOOSING_COLOR" | "WAITING_DRAWN_ACTION"
        ) {
            if self.current_player_index == p_idx {
                if self.status == "CHOOSING_COLOR" {
                    if self.active_color.is_none() {
                        self.active_color = Some("red".to_string());
                    }
                    self.pending_effect_card_id = None;
                    self.pending_wild_meta = None;
                    self.color_choice_context = None;
                }
                if self.status == "WAITING_DRAWN_ACTION" {
                    self.drawn_card_id = None;
                }
                self.status = "PLAYING".to_string();
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
            }
            self.record_event(
                "player_surrender",
                Some(player_id),
                format!("{p_name} keluar dari ronde dan kartunya disisihkan."),
                json!({}),
            );
        } else {
            self.record_event(
                "player_surrender",
                Some(player_id),
                format!("{p_name} meninggalkan permainan."),
                json!({}),
            );
        }
        self.bump_version();
    }

    pub fn timeout_player_turn(&mut self, player_id: &str, defer_auto_penalty: bool) {
        if !matches!(
            self.status.as_str(),
            "PLAYING" | "CHOOSING_COLOR" | "WAITING_DRAWN_ACTION" | "CHALLENGE_WD4"
        ) || self.pending_auto_penalty.is_some()
            || self.pending_uno_hold.is_some()
        {
            return;
        }
        let Some(p_idx) = self.players.iter().position(|p| p.id == player_id) else {
            return;
        };
        if p_idx != self.current_player_index || !self.players[p_idx].is_playing() {
            return;
        }
        let p_name = self.players[p_idx].name.clone();

        match self.status.as_str() {
            "PLAYING" => {
                if self.is_stacking_active {
                    let pen = self.pending_draw_count.max(2);
                    let (drawn, elim) = self.draw_cards_with_mercy(p_idx, pen);
                    self.is_stacking_active = false;
                    self.pending_draw_count = 0;
                    self.last_stack_amount = 0;
                    self.challenge_eligible = false;
                    if elim {
                        self.resolve_post_elimination(p_idx, None);
                        return;
                    }
                    self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                    self.record_event(
                        "turn_timeout",
                        Some(player_id),
                        format!("Waktu {p_name} habis! Penalti +{} kartu dan giliran di-skip.", drawn.len()),
                        json!({ "skippedPlayerId": player_id, "victimId": player_id, "drawnCount": drawn.len() }),
                    );
                    self.bump_version();
                } else {
                    self.close_catch_window_except(player_id);
                    self.drawn_card_id = None;
                    self.has_drawn_this_turn = false;
                    self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                    self.record_event(
                        "turn_timeout",
                        Some(player_id),
                        format!("Waktu {p_name} habis! Tidak mengeluarkan kartu dan giliran di-skip."),
                        json!({ "skippedPlayerId": player_id }),
                    );
                    self.bump_version();
                }
            }
            "WAITING_DRAWN_ACTION" => {
                self.drawn_card_id = None;
                self.has_drawn_this_turn = false;
                self.status = "PLAYING".to_string();
                self.current_player_index = self.next_player_index(p_idx, self.direction, 1);
                self.record_event(
                    "turn_timeout",
                    Some(player_id),
                    format!("Waktu {p_name} habis! Kartu disimpan dan giliran di-skip."),
                    json!({ "skippedPlayerId": player_id }),
                );
                self.bump_version();
            }
            "CHOOSING_COLOR" => {
                let best = Self::pick_dominant_color(&self.players[p_idx].hand);
                let _ = self.choose_wild_color(player_id, best, defer_auto_penalty);
                if self.status == "PLAYING" {
                    if let Some(ev) = self.last_event.as_object_mut() {
                        ev.insert("type".into(), json!("turn_timeout"));
                        ev.insert("skippedPlayerId".into(), json!(player_id));
                        ev.insert(
                            "message".into(),
                            json!(format!("Waktu {p_name} habis! Warna dipilih otomatis ({}).", color_label(best))),
                        );
                    }
                }
            }
            "CHALLENGE_WD4" => {
                let pen = if self.is_stacking_active {
                    self.pending_draw_count.max(4)
                } else {
                    4
                };
                let _ = self.respond_to_wild4(player_id, "accept", None);
                if self.status == "PLAYING" {
                    if let Some(ev) = self.last_event.as_object_mut() {
                        ev.insert("type".into(), json!("turn_timeout"));
                        ev.insert("skippedPlayerId".into(), json!(player_id));
                        ev.insert("victimId".into(), json!(player_id));
                        ev.insert("drawnCount".into(), json!(pen));
                        ev.insert(
                            "message".into(),
                            json!(format!("Waktu {p_name} habis! Penalti +{pen} diterima dan giliran di-skip.")),
                        );
                    }
                }
            }
            _ => {}
        }
    }

    pub fn pick_dominant_color(hand: &[UnoCard]) -> &'static str {
        let mut best = "red";
        let mut best_count = 0usize;
        for &c in UNO_COLORS {
            let cnt = hand.iter().filter(|card| card.color == c).count();
            if cnt > best_count {
                best_count = cnt;
                best = c;
            }
        }
        best
    }

    pub fn run_bot_turn(&mut self, bot_idx: usize) {
        if bot_idx >= self.players.len()
            || !self.players[bot_idx].is_bot
            || !self.players[bot_idx].is_playing()
        {
            return;
        }
        let bot_id = self.players[bot_idx].id.clone();

        match self.status.as_str() {
            "CHOOSING_COLOR" => {
                let best = Self::pick_dominant_color(&self.players[bot_idx].hand);
                let _ = self.choose_wild_color(&bot_id, best, true);
            }
            "WAITING_DRAWN_ACTION" => {
                let keep = self
                    .drawn_card_id
                    .as_deref()
                    .and_then(|cid| self.players[bot_idx].hand.iter().find(|c| c.id == cid))
                    .is_some_and(|c| c.color == "wild" && self.players[bot_idx].hand.len() > 4);
                if keep {
                    let _ = self.keep_drawn_card(&bot_id);
                } else {
                    let _ = self.play_drawn_card(&bot_id, true);
                }
            }
            "CHALLENGE_WD4" => {
                let min_req = if self.last_stack_amount > 0 {
                    self.last_stack_amount
                } else {
                    4
                };
                let stack_cap = self.effective_stack_cap();
                let is_any_stack = self.config.stacking_rule == "any";
                if self.config.allow_stacking
                    && (stack_cap == 0 || self.pending_draw_count < stack_cap)
                {
                    let mut stackable: Vec<(usize, String)> = self.players[bot_idx]
                        .hand
                        .iter()
                        .filter(|c| {
                            let amt = c.draw_amount();
                            if is_any_stack { amt > 0 } else { amt >= min_req }
                        })
                        .map(|c| (c.draw_amount(), c.id.clone()))
                        .collect();
                    stackable.sort_by_key(|(amt, _)| *amt);
                    if let Some((_, cid)) = stackable.first() {
                        let _ = self.respond_to_wild4(&bot_id, "stack", Some(cid));
                        return;
                    }
                }
                let can_ch = self.config.wild_draw4_rule == "challenge"
                    && (!self.config.allow_stacking || self.challenge_eligible);
                if can_ch && rand::rng().random_bool(0.4) {
                    let _ = self.respond_to_wild4(&bot_id, "challenge", None);
                } else {
                    let _ = self.respond_to_wild4(&bot_id, "accept", None);
                }
            }
            "PLAYING" => {
                let playable: Vec<UnoCard> = self.players[bot_idx]
                    .hand
                    .iter()
                    .filter(|c| self.is_card_playable(c, &self.players[bot_idx].hand))
                    .cloned()
                    .collect();
                if playable.is_empty() {
                    let _ = self.draw_one_card(&bot_id);
                    return;
                }
                let chosen = if self.is_stacking_active {
                    let mut sorted = playable;
                    sorted.sort_by_key(|c| c.draw_amount());
                    sorted[0].clone()
                } else {
                    let pc = self.playing_count();
                    let next_idx = self.next_player_index(bot_idx, self.direction, 1);
                    let next_danger = self.players[next_idx].hand.len() <= 2;
                    let safe: Vec<UnoCard> = if pc == 2 && playable.len() > 1 {
                        playable
                            .iter()
                            .filter(|c| c.value != "wild_reverse4")
                            .cloned()
                            .collect()
                    } else {
                        playable
                    };
                    let colored: Vec<UnoCard> =
                        safe.iter().filter(|c| c.color != "wild").cloned().collect();
                    if next_danger {
                        ["draw4", "draw2", "skip_everyone", "skip", "reverse"]
                            .iter()
                            .find_map(|&v| colored.iter().find(|c| c.value == v).cloned())
                            .or_else(|| {
                                let mut atk: Vec<UnoCard> = safe
                                    .iter()
                                    .filter(|c| {
                                        c.value == "wild_gali"
                                            || c.value == "wild_roulette"
                                            || c.draw_amount() >= 4
                                    })
                                    .cloned()
                                    .collect();
                                atk.sort_by(|a, b| b.draw_amount().cmp(&a.draw_amount()));
                                atk.into_iter().next()
                            })
                            .or_else(|| colored.first().cloned())
                            .unwrap_or_else(|| safe[0].clone())
                    } else if !colored.is_empty() {
                        colored[0].clone()
                    } else {
                        safe.iter()
                            .find(|c| c.value == "wild")
                            .or_else(|| {
                                safe.iter()
                                    .find(|c| c.value == "wild_roulette" || c.value == "wild_gali")
                            })
                            .cloned()
                            .unwrap_or_else(|| safe[0].clone())
                    }
                };
                if self.players[bot_idx].hand.len() == 2 && rand::rng().random_bool(0.88) {
                    let _ = self.call_uno(&bot_id);
                }
                let _ = self.play_card(&bot_id, &chosen.id, true);
            }
            _ => {}
        }
    }

    fn sync_timers(&mut self) {
        let is_active = matches!(
            self.status.as_str(),
            "PLAYING" | "CHOOSING_COLOR" | "WAITING_DRAWN_ACTION" | "CHALLENGE_WD4"
        );
        if !is_active {
            self.clear_all_timers();
            return;
        }
        let now = Instant::now();

        if self.pending_auto_penalty.is_some() {
            self.human_turn_deadline = None;
            self.human_turn_duration_ms = 0;
            self.turn_timer_key.clear();
            self.bot_turn_deadline = None;
            self.bot_timer_key.clear();
            if self.auto_penalty_deadline.is_none() {
                self.auto_penalty_deadline = Some(now + Duration::from_millis(AUTO_PENALTY_DELAY_MS));
            }
            return;
        }
        self.auto_penalty_deadline = None;

        if self.pending_uno_hold.is_some() {
            self.human_turn_deadline = None;
            self.human_turn_duration_ms = 0;
            self.turn_timer_key.clear();
            self.bot_turn_deadline = None;
            self.bot_timer_key.clear();
            if self.uno_hold_deadline.is_none() {
                self.uno_hold_deadline = Some(now + Duration::from_millis(AUTO_PENALTY_DELAY_MS));
            }
        } else {
            self.uno_hold_deadline = None;
        }

        // Bot catch window
        let has_bot_catcher = !self.uno_vulnerable_ids.is_empty()
            && self.players.iter().any(|p| {
                p.is_bot
                    && p.is_playing()
                    && self.uno_vulnerable_ids.iter().any(|vid| vid != &p.id)
            });
        if has_bot_catcher {
            if self.bot_catch_deadline.is_none() {
                let catch_ms = (AUTO_PENALTY_DELAY_MS as f64 * 1.25).round() as u64;
                self.bot_catch_deadline = Some(now + Duration::from_millis(catch_ms));
            }
        } else {
            self.bot_catch_deadline = None;
        }

        if self.pending_uno_hold.is_some() {
            return;
        }

        let Some(actor) = self.players.get(self.current_player_index) else {
            return;
        };
        if !actor.is_playing() {
            return;
        }

        let turn_key = format!(
            "{}:{}:{}:{}",
            self.round_number, self.status, self.current_player_index, actor.id
        );

        if actor.is_bot {
            self.human_turn_deadline = None;
            self.human_turn_duration_ms = 0;
            self.turn_timer_key.clear();
            if self.bot_timer_key == turn_key && self.bot_turn_deadline.is_some() {
                return;
            }
            self.bot_timer_key = turn_key;
            let wait_uno = self
                .uno_vulnerable_ids
                .first()
                .is_some_and(|vid| vid != &actor.id);
            let delay_ms = if wait_uno {
                BOT_DELAY_MS.max(AUTO_PENALTY_DELAY_MS)
            } else {
                BOT_DELAY_MS
            };
            self.bot_turn_deadline = Some(now + Duration::from_millis(delay_ms));
            return;
        }

        self.bot_turn_deadline = None;
        self.bot_timer_key.clear();
        if self.config.turn_seconds == 0 {
            self.human_turn_deadline = None;
            self.human_turn_duration_ms = 0;
            self.turn_timer_key.clear();
            return;
        }
        if self.turn_timer_key == turn_key && self.human_turn_deadline.is_some() {
            return;
        }
        self.turn_timer_key = turn_key;
        let ms = (self.config.turn_seconds as u64) * 1000;
        self.human_turn_duration_ms = ms;
        self.human_turn_deadline = Some(now + Duration::from_millis(ms));
    }

    fn sync_meta_flags(&self, meta: &mut [RoomPlayerMeta]) {
        for p in &self.players {
            if let Some(m) = meta.iter_mut().find(|m| m.id == p.id) {
                m.surrendered = p.surrendered;
                m.ready = p.ready;
            }
        }
    }
}

impl GameEngine for UnoEngine {
    fn game_id(&self) -> GameId {
        GameId::UnoKlasik
    }

    fn status_str(&self) -> String {
        self.status.clone()
    }

    fn summary_status(&self) -> &'static str {
        match self.status.as_str() {
            "LOBBY" => "lobby",
            "GAME_OVER" | "FINAL_GAME_OVER" => "finished",
            _ => "playing",
        }
    }

    fn is_lobby(&self) -> bool {
        self.status == "LOBBY"
    }

    fn summary_extra(&self) -> Value {
        json!({
            "fillWithBots": self.fill_with_bots,
            "variant": self.config.variant,
            "deckType": self.config.deck_type,
            "gameMode": self.config.game_mode,
            "pointTarget": self.config.point_target,
            "finishMode": self.config.finish_mode,
            "mercyLimit": self.config.mercy_limit,
            "allowStacking": self.config.allow_stacking,
        })
    }

    fn on_player_joined(&mut self, player: &RoomPlayerMeta) {
        let mid_game = self.status != "LOBBY";
        if !self.players.iter().any(|p| p.id == player.id) {
            self.players.push(UnoPlayer {
                id: player.id.clone(),
                name: player.name.clone(),
                is_bot: player.is_bot,
                hand: Vec::new(),
                has_called_uno: false,
                score: 0,
                wins: 0,
                surrendered: player.surrendered,
                waiting_next_round: mid_game,
                eliminated: false,
                finished: false,
                finish_rank: None,
                ready: player.ready || mid_game,
                connected: player.connected,
                consecutive_timeouts: 0,
            });
            self.bump_version();
        }
    }

    fn on_player_renamed(&mut self, player_id: &str, new_name: &str) {
        if let Some(p) = self.players.iter_mut().find(|p| p.id == player_id) {
            p.name = new_name.to_string();
        }
    }

    fn on_player_left_lobby(&mut self, player_id: &str) {
        self.players.retain(|p| p.id != player_id);
        self.bump_version();
    }

    fn on_player_surrender(&mut self, player_id: &str, players_meta: &mut [RoomPlayerMeta]) -> EngineStepResult {
        if matches!(
            self.status.as_str(),
            "PLAYING" | "CHOOSING_COLOR" | "WAITING_DRAWN_ACTION" | "CHALLENGE_WD4"
        ) {
            self.surrender_player(player_id);
            self.sync_meta_flags(players_meta);
            self.sync_timers();
            EngineStepResult::changed()
        } else {
            EngineStepResult::unchanged()
        }
    }

    fn on_player_leave(&mut self, player_id: &str, players_meta: &mut [RoomPlayerMeta]) -> EngineStepResult {
        if matches!(
            self.status.as_str(),
            "PLAYING" | "CHOOSING_COLOR" | "WAITING_DRAWN_ACTION" | "CHALLENGE_WD4"
        ) {
            self.surrender_player(player_id);
        }

        let cur_id = self
            .players
            .get(self.current_player_index)
            .map(|p| p.id.clone());
        let dealer_id = self.players.get(self.dealer_index).map(|p| p.id.clone());

        self.players.retain(|p| p.id != player_id);
        self.uno_vulnerable_ids.retain(|id| id != player_id);
        self.finish_order.retain(|id| id != player_id);

        if self.players.is_empty() {
            self.current_player_index = 0;
            self.dealer_index = 0;
        } else {
            self.current_player_index = cur_id
                .as_deref()
                .and_then(|id| self.players.iter().position(|p| p.id == id))
                .unwrap_or(0);
            self.dealer_index = dealer_id
                .as_deref()
                .and_then(|id| self.players.iter().position(|p| p.id == id))
                .unwrap_or(0);
        }

        self.sync_meta_flags(players_meta);
        self.sync_timers();
        self.bump_version();
        EngineStepResult::changed()
    }

    fn on_host_reset_to_lobby(&mut self, players_meta: &mut Vec<RoomPlayerMeta>) {
        self.clear_all_timers();
        for p in &self.players {
            if p.is_bot {
                self.bot_wins.insert(p.name.clone(), p.wins);
            }
        }
        self.players.retain(|p| !p.is_bot);
        players_meta.retain(|m| !m.is_bot);
        self.status = "LOBBY".to_string();
        self.round_number = 0;
        self.dealer_index = self.players.len().saturating_sub(1);
        self.current_player_index = 0;
        self.direction = 1;
        self.draw_pile.clear();
        self.discard_pile.clear();
        self.aside_pile.clear();
        self.active_color = None;
        self.pending_effect_card_id = None;
        self.drawn_card_id = None;
        self.has_drawn_this_turn = false;
        self.uno_vulnerable_ids.clear();
        self.mercy_eliminated_ids.clear();
        self.is_stacking_active = false;
        self.pending_draw_count = 0;
        self.last_stack_amount = 0;
        self.challenge_eligible = false;
        self.pending_challenge = None;
        self.pending_auto_penalty = None;
        self.pending_uno_hold = None;
        self.pending_wild_meta = None;
        self.color_choice_context = None;
        self.last_reveal_draw = Value::Null;
        self.finish_order.clear();
        self.loser_id = None;
        self.winner_id = None;
        self.round_winner_id = None;
        self.last_round_breakdown = Value::Null;
        for p in &mut self.players {
            p.hand.clear();
            p.has_called_uno = false;
            p.score = 0;
            p.surrendered = false;
            p.waiting_next_round = false;
            p.eliminated = false;
            p.finished = false;
            p.finish_rank = None;
            p.consecutive_timeouts = 0;
        }
        self.sync_meta_flags(players_meta);
        self.record_event("lobby_reset", None, "Kembali ke ruang tunggu untuk ronde baru.", json!({}));
        self.bump_version();
    }

    fn update_config(&mut self, config_val: &Value, max_players: usize) -> Result<(), GameError> {
        if !(2..=6).contains(&max_players) {
            return Err(GameError::new(
                "INVALID_MAX_PLAYERS",
                "Jumlah kursi UNO harus antara 2 hingga 6 pemain.",
                400,
            ));
        }
        let fm = config_val.get("finishMode").and_then(|v| v.as_str());
        if max_players < 3 && matches!(fm, Some("last_loser") | Some("last_holder")) {
            return Err(GameError::new(
                "INVALID_FINISH_MODE",
                "Mode Sisa 1 Kalah hanya dapat digunakan untuk minimal 3 pemain.",
                400,
            ));
        }
        self.max_players = max_players;
        if let Some(fill) = config_val.get("fillWithBots").and_then(|v| v.as_bool()) {
            self.fill_with_bots = fill;
        }
        let mut patched = config_val.clone();
        if max_players < 3 {
            if let Some(obj) = patched.as_object_mut() {
                obj.insert("finishMode".into(), json!("first_win"));
            }
        }
        self.config.apply_patch(&patched);
        self.bump_version();
        Ok(())
    }

    fn set_ready(&mut self, player_id: &str, ready: Option<bool>) -> Result<bool, GameError> {
        if self.status != "LOBBY" {
            return Err(GameError::new(
                "INVALID_STATE",
                "Status siap hanya dapat diubah saat berada di ruang tunggu.",
                409,
            ));
        }
        if let Some(p) = self.players.iter_mut().find(|p| p.id == player_id) {
            p.ready = ready.unwrap_or(!p.ready);
        }
        self.bump_version();
        Ok(true)
    }

    fn start_game(&mut self, players_meta: &mut Vec<RoomPlayerMeta>, _config: &Value) -> Result<EngineStepResult, GameError> {
        if self.status != "LOBBY" {
            return Err(GameError::new(
                "INVALID_STATE",
                "Pertandingan sedang atau sudah berjalan.",
                409,
            ));
        }

        // Sync human meta & strip stale bots
        self.players.retain(|p| !p.is_bot);
        players_meta.retain(|m| !m.is_bot);
        for m in players_meta.iter() {
            if let Some(p) = self.players.iter_mut().find(|p| p.id == m.id) {
                p.ready = m.ready;
                p.connected = m.connected;
            }
        }

        if self.fill_with_bots {
            let mut bot_num = 1;
            while self.players.len() < self.max_players {
                let bot_name = format!("Bot UNO {bot_num}");
                let bot_id = format!("bot_{}", &Uuid::new_v4().simple().to_string()[..12]);
                let wins = self.bot_wins.get(&bot_name).copied().unwrap_or(0);
                self.players.push(UnoPlayer {
                    id: bot_id.clone(),
                    name: bot_name.clone(),
                    is_bot: true,
                    hand: Vec::new(),
                    has_called_uno: false,
                    score: 0,
                    wins,
                    surrendered: false,
                    waiting_next_round: false,
                    eliminated: false,
                    finished: false,
                    finish_rank: None,
                    ready: true,
                    connected: true,
                    consecutive_timeouts: 0,
                });
                players_meta.push(RoomPlayerMeta {
                    id: bot_id,
                    name: bot_name,
                    is_bot: true,
                    connected: true,
                    ready: true,
                    surrendered: false,
                });
                bot_num += 1;
            }
        }

        if self.players.len() < 2 {
            return Err(GameError::new(
                "MIN_PLAYERS",
                "Minimal 2 pemain untuk mulai. Tunggu teman bergabung atau aktifkan opsi Isi Kursi Kosong dengan Bot.",
                400,
            ));
        }
        if self.config.finish_mode == "last_loser" && self.players.len() < 3 {
            return Err(GameError::new(
                "MIN_PLAYERS_LAST_LOSER",
                "Mode Sisa 1 Kalah membutuhkan minimal 3 pemain di meja. Tunggu teman lain, aktifkan Bot, atau pilih 1 Pemenang.",
                400,
            ));
        }
        if let Some(unready) = self.players.iter().enumerate().find(|(i, p)| *i > 0 && !p.is_bot && !p.ready) {
            return Err(GameError::new(
                "PLAYERS_NOT_READY",
                format!("Menunggu {} menekan tombol Siap sebelum memulai.", unready.1.name),
                409,
            ));
        }

        self.dealer_index = self.players.len() - 1;
        self.round_number = 0;
        for p in &mut self.players {
            p.score = 0;
            p.surrendered = false;
            p.consecutive_timeouts = 0;
        }
        self.sync_meta_flags(players_meta);
        self.start_round(false)?;
        self.sync_timers();
        Ok(EngineStepResult::changed())
    }

    fn handle_action(
        &mut self,
        player_id: &str,
        msg: &ClientMessage,
        players_meta: &mut Vec<RoomPlayerMeta>,
    ) -> Result<EngineStepResult, GameError> {
        let mut changed = true;
        match msg {
            ClientMessage::UnoPlayCard { card_id, swap_target_id, expected_version } => {
                self.assert_version(*expected_version)?;
                self.play_card_with_target(player_id, card_id, true, swap_target_id.as_deref())?;
            }
            ClientMessage::UnoChooseColor { color, expected_version } => {
                self.assert_version(*expected_version)?;
                self.choose_wild_color(player_id, color, true)?;
            }
            ClientMessage::UnoDrawCard { expected_version } => {
                self.assert_version(*expected_version)?;
                self.draw_one_card(player_id)?;
            }
            ClientMessage::UnoResolveDrawn { decision, swap_target_id, expected_version } => {
                self.assert_version(*expected_version)?;
                match decision.as_str() {
                    "play" => self.play_drawn_card_with_target(player_id, true, swap_target_id.as_deref())?,
                    "keep" => self.keep_drawn_card(player_id)?,
                    _ => {
                        return Err(GameError::new(
                            "INVALID_DECISION",
                            "Keputusan kartu harus play atau keep.",
                            400,
                        ))
                    }
                }
            }
            ClientMessage::UnoRespondChallenge {
                action,
                card_id,
                expected_version,
            } => {
                self.assert_version(*expected_version)?;
                self.respond_to_wild4(player_id, action, card_id.as_deref())?;
            }
            ClientMessage::UnoCallUno => {
                changed = self.call_uno(player_id)?;
            }
            ClientMessage::UnoCatchUno { target_id } => {
                self.catch_uno(player_id, target_id.as_deref())?;
            }
            ClientMessage::UnoNextRound { expected_version } => {
                if players_meta.first().is_some_and(|h| h.id != player_id) {
                    return Err(GameError::new(
                        "FORBIDDEN",
                        "Hanya Host yang dapat memulai ronde berikutnya.",
                        403,
                    ));
                }
                self.assert_version(*expected_version)?;
                if self.status != "ROUND_OVER" {
                    return Err(GameError::new(
                        "INVALID_STATE",
                        "Ronde berikutnya hanya bisa dimulai saat status ROUND_OVER.",
                        409,
                    ));
                }
                self.start_round(true)?;
            }
            ClientMessage::UnoRematch { expected_version } => {
                if players_meta.first().is_some_and(|h| h.id != player_id) {
                    return Err(GameError::new(
                        "FORBIDDEN",
                        "Hanya Host yang dapat kembali ke lobi.",
                        403,
                    ));
                }
                self.assert_version(*expected_version)?;
                if self.status != "GAME_OVER" {
                    return Err(GameError::new(
                        "INVALID_STATE",
                        "Kembali ke lobi hanya tersedia setelah pertandingan selesai.",
                        409,
                    ));
                }
                self.on_host_reset_to_lobby(players_meta);
            }
            _ => {
                return Err(GameError::new(
                    "INVALID_ACTION",
                    "Aksi tidak valid untuk UNO Klasik.",
                    400,
                ))
            }
        }
        if changed {
            self.sync_meta_flags(players_meta);
            self.sync_timers();
            Ok(EngineStepResult::changed())
        } else {
            Ok(EngineStepResult::unchanged())
        }
    }

    fn on_timer(&mut self, players_meta: &mut Vec<RoomPlayerMeta>) -> EngineStepResult {
        if self.clocks_paused {
            return EngineStepResult::unchanged();
        }
        let now = Instant::now();
        let mut changed = false;

        if self.auto_penalty_deadline.is_some_and(|dl| now >= dl) {
            self.auto_penalty_deadline = None;
            self.execute_pending_auto_penalty();
            changed = true;
        }

        if self.uno_hold_deadline.is_some_and(|dl| now >= dl) {
            self.uno_hold_deadline = None;
            if self.pending_uno_hold.take().is_some() {
                self.bump_version();
                changed = true;
            }
        }

        if self.bot_catch_deadline.is_some_and(|dl| now >= dl) {
            self.bot_catch_deadline = None;
            if let Some(bot_id) = self
                .players
                .iter()
                .find(|p| p.is_bot && p.is_playing() && self.uno_vulnerable_ids.iter().any(|v| v != &p.id))
                .map(|p| p.id.clone())
            {
                if let Some(target) = self.uno_vulnerable_ids.iter().find(|v| *v != &bot_id).cloned() {
                    if self.catch_uno(&bot_id, Some(&target)).is_ok() {
                        changed = true;
                    }
                }
            }
        }

        if self.bot_turn_deadline.is_some_and(|dl| now >= dl) {
            self.bot_turn_deadline = None;
            self.bot_timer_key.clear();
            let idx = self.current_player_index;
            self.run_bot_turn(idx);
            changed = true;
        }

        if self.human_turn_deadline.is_some_and(|dl| now >= dl) {
            self.human_turn_deadline = None;
            self.turn_timer_key.clear();
            let idx = self.current_player_index;
            if let Some(actor) = self.players.get_mut(idx) {
                if actor.is_playing() && !actor.is_bot {
                    let actor_id = actor.id.clone();
                    let actor_name = actor.name.clone();
                    actor.consecutive_timeouts += 1;
                    let cnt = actor.consecutive_timeouts;
                    if cnt >= 2 {
                        self.surrender_player(&actor_id);
                        if let Some(ev) = self.last_event.as_object_mut() {
                            ev.insert("type".into(), json!("timeout_surrender"));
                            ev.insert(
                                "message".into(),
                                json!(format!("{actor_name} terputus atau tidak merespons (2x timeout) dan dianggap keluar dari ronde.")),
                            );
                        }
                    } else {
                        self.timeout_player_turn(&actor_id, true);
                        if let Some(p) = self.players.get_mut(idx) {
                            p.consecutive_timeouts = cnt;
                        }
                        if let Some(ev) = self.last_event.as_object_mut() {
                            ev.insert("type".into(), json!("turn_timeout"));
                            ev.insert("skippedPlayerId".into(), json!(actor_id));
                            ev.insert(
                                "message".into(),
                                json!(format!("Waktu {actor_name} habis! Tidak mengeluarkan kartu dan giliran di-skip ({cnt}/2).")),
                            );
                        }
                    }
                    changed = true;
                }
            }
        }

        if changed {
            self.sync_meta_flags(players_meta);
            self.sync_timers();
            EngineStepResult::changed()
        } else {
            EngineStepResult::unchanged()
        }
    }

    fn next_deadline(&self) -> Option<Instant> {
        if self.clocks_paused {
            return None;
        }
        [
            self.auto_penalty_deadline,
            self.uno_hold_deadline,
            self.bot_catch_deadline,
            self.bot_turn_deadline,
            self.human_turn_deadline,
        ]
        .into_iter()
        .flatten()
        .min()
    }

    fn set_tournament_mode(&mut self, enabled: bool) {
        self.tournament_mode = enabled;
    }

    fn set_clocks_paused(&mut self, paused: bool) {
        if self.clocks_paused == paused {
            return;
        }
        let now = Instant::now();
        if paused {
            self.clocks_paused = true;
            self.pause_started_at = Some(now);
        } else {
            self.clocks_paused = false;
            if let Some(started) = self.pause_started_at.take() {
                let delta = now.saturating_duration_since(started);
                for opt_dl in [
                    &mut self.auto_penalty_deadline,
                    &mut self.uno_hold_deadline,
                    &mut self.bot_catch_deadline,
                    &mut self.bot_turn_deadline,
                    &mut self.human_turn_deadline,
                ] {
                    if let Some(dl) = opt_dl.as_mut() {
                        *dl += delta;
                    }
                }
            }
        }
    }

    fn start_tournament_game(
        &mut self,
        players_meta: &mut Vec<RoomPlayerMeta>,
        config: &Value,
    ) -> Result<EngineStepResult, GameError> {
        self.tournament_mode = true;
        self.fill_with_bots = false;
        self.update_config(config, players_meta.len().clamp(2, 6))?;
        self.status = "LOBBY".to_string();
        for p in &mut self.players {
            p.ready = true;
            p.surrendered = false;
        }
        for m in players_meta.iter_mut() {
            m.ready = true;
            m.surrendered = false;
        }
        let res = self.start_game(players_meta, config)?;
        if self.clocks_paused {
            self.pause_started_at = Some(Instant::now());
        }
        Ok(res)
    }

    fn game_outcome(&self, _players: &[RoomPlayerMeta]) -> Option<GameOutcome> {
        if !matches!(self.status.as_str(), "GAME_OVER" | "FINAL_GAME_OVER" | "ROUND_OVER") {
            return None;
        }
        let winner_id = self
            .winner_id
            .clone()
            .or_else(|| self.round_winner_id.clone());
        let mut placements: Vec<String> = Vec::new();
        if let Some(ref w) = winner_id {
            placements.push(w.clone());
        }
        for pid in &self.finish_order {
            if !placements.contains(pid) {
                placements.push(pid.clone());
            }
        }
        for p in &self.players {
            if !placements.contains(&p.id) {
                placements.push(p.id.clone());
            }
        }
        let all_opp_surrendered = winner_id.as_ref().is_some_and(|w| {
            self.players
                .iter()
                .filter(|p| &p.id != w)
                .all(|p| p.surrendered)
        });
        Some(GameOutcome {
            is_draw: winner_id.is_none(),
            winner_id,
            placements,
            reason: if all_opp_surrendered {
                "LAWAN_MENYERAH".to_string()
            } else {
                "MENANG_BIASA".to_string()
            },
        })
    }

    fn serialize_for_viewer(&self, viewer_id: Option<&str>, players_meta: &[RoomPlayerMeta]) -> Value {
        let now = Instant::now();
        let viewer_index = viewer_id
            .and_then(|vid| self.players.iter().position(|p| p.id == vid))
            .map(|i| i as isize)
            .unwrap_or(-1);

        let is_viewer_turn = viewer_id
            .and_then(|vid| self.players.get(self.current_player_index).filter(|p| p.id == vid && p.is_playing()))
            .is_some();

        let playable_card_ids: Vec<String> = if let Some(p) = viewer_id
            .and_then(|vid| self.players.iter().find(|p| p.id == vid && p.is_playing()))
        {
            if self.status == "PLAYING"
                && self.pending_auto_penalty.is_none()
                && self.pending_uno_hold.is_none()
            {
                p.hand.iter()
                    .filter(|c| if is_viewer_turn { self.is_card_playable(c, &p.hand) } else { self.can_jump_in(c) })
                    .map(|c| c.id.clone())
                    .collect()
            } else if is_viewer_turn && self.status == "WAITING_DRAWN_ACTION" {
                self.drawn_card_id.clone().into_iter().collect()
            } else {
                Vec::new()
            }
        } else {
            Vec::new()
        };

        let top_card = self.discard_pile.last();
        let recent_discards: Vec<&UnoCard> = self
            .discard_pile
            .iter()
            .rev()
            .take(3)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();

        // Anti-cheat: never expose `wasIllegal` while CHALLENGE_WD4 is unresolved
        let pending_challenge = self.pending_challenge.as_ref().map(|c| {
            json!({
                "offenderId": c.offender_id,
                "victimId": c.victim_id,
                "previousActiveColor": c.previous_active_color,
            })
        });

        let active_turn = matches!(
            self.status.as_str(),
            "PLAYING" | "CHOOSING_COLOR" | "WAITING_DRAWN_ACTION" | "CHALLENGE_WD4"
        ) && self.pending_auto_penalty.is_none()
            && self.human_turn_deadline.is_some();

        let turn_remaining_ms = if active_turn {
            self.human_turn_deadline
                .map(|dl| dl.saturating_duration_since(now).as_millis() as u64)
                .unwrap_or(0)
        } else {
            0
        };

        let serialized_players: Vec<Value> = self
            .players
            .iter()
            .map(|p| {
                let connected = players_meta
                    .iter()
                    .find(|m| m.id == p.id)
                    .map(|m| m.connected)
                    .unwrap_or(p.connected);
                let mut obj = json!({
                    "id": p.id,
                    "name": p.name,
                    "isBot": p.is_bot,
                    "cardCount": p.hand.len(),
                    "hasCalledUno": p.has_called_uno,
                    "score": p.score,
                    "wins": p.wins,
                    "surrendered": p.surrendered,
                    "waitingNextRound": p.waiting_next_round,
                    "eliminated": p.eliminated,
                    "finished": p.finished,
                    "finishRank": p.finish_rank,
                    "ready": p.ready,
                    "connected": connected,
                });
                // Anti-cheat: only send `hand` to the viewing player
                if viewer_id == Some(p.id.as_str()) {
                    if let Some(map) = obj.as_object_mut() {
                        map.insert("hand".into(), json!(p.hand));
                    }
                }
                obj
            })
            .collect();

        let mut out = json!({
            "gameId": GameId::UnoKlasik.as_str(),
            "gameName": GameId::UnoKlasik.display_name(),
            "status": self.status,
            "maxPlayers": self.max_players,
            "fillWithBots": self.fill_with_bots,
            "viewerPlayerId": viewer_id,
            "viewerIndex": viewer_index,
            "turnDurationMs": if active_turn { self.human_turn_duration_ms } else { 0 },
            "turnRemainingMs": turn_remaining_ms,
            "roundNumber": self.round_number,
            "dealerIndex": self.dealer_index,
            "currentPlayerIndex": self.current_player_index,
            "currentPlayerId": self.players.get(self.current_player_index).map(|p| p.id.as_str()),
            "direction": self.direction,
            "activeColor": self.active_color,
            "pendingEffectCardId": self.pending_effect_card_id,
            "colorChoiceContext": self.color_choice_context,
            "drawnCardId": if is_viewer_turn { self.drawn_card_id.as_deref() } else { None },
            "hasDrawnThisTurn": is_viewer_turn && self.has_drawn_this_turn,
            "unoVulnerablePlayerId": self.uno_vulnerable_ids.first(),
            "unoVulnerablePlayerIds": self.uno_vulnerable_ids,
            "mercyLimit": self.config.mercy_limit,
            "pointTarget": self.config.point_target,
            "mercyEliminatedCount": self.mercy_eliminated_ids.len(),
        });
        let extra = json!({
            "isStackingActive": self.is_stacking_active,
            "pendingDrawCount": self.pending_draw_count,
            "lastStackAmount": self.last_stack_amount,
            "challengeEligible": self.challenge_eligible,
            "pendingPenaltyActive": self.pending_auto_penalty.is_some(),
            "pendingUnoHold": self.pending_uno_hold.is_some(),
            "lastRevealDraw": self.last_reveal_draw,
            "pendingChallenge": pending_challenge,
            "drawPileCount": self.draw_pile.len(),
            "deckCount": self.deck_count,
            "maxStackPenalty": self.effective_stack_cap(),
            "discardPileCount": self.discard_pile.len(),
            "topCard": top_card,
            "recentDiscards": recent_discards,
            "playableCardIds": playable_card_ids,
            "finishOrder": self.finish_order,
            "loserId": self.loser_id,
            "winnerId": self.winner_id,
            "roundWinnerId": self.round_winner_id,
            "lastRoundBreakdown": self.last_round_breakdown,
            "stateVersion": self.state_version,
            "lastEvent": self.last_event,
            "config": self.config,
            "players": serialized_players,
        });
        if let (Some(dst), Some(src)) = (out.as_object_mut(), extra.as_object()) {
            for (k, v) in src {
                dst.insert(k.clone(), v.clone());
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn make_engine(players_spec: Vec<(&str, Vec<UnoCard>)>, cfg: Value) -> (UnoEngine, Vec<RoomPlayerMeta>) {
        let mut engine = UnoEngine::new(players_spec.len().max(2), &cfg).unwrap();
        let mut metas = Vec::new();
        for (i, (pid, hand)) in players_spec.into_iter().enumerate() {
            let meta = RoomPlayerMeta {
                id: pid.to_string(),
                name: format!("P{}", i + 1),
                is_bot: false,
                connected: true,
                ready: true,
                surrendered: false,
            };
            engine.players.push(UnoPlayer {
                id: pid.to_string(),
                name: meta.name.clone(),
                is_bot: false,
                hand,
                has_called_uno: false,
                score: 0,
                wins: 0,
                surrendered: false,
                waiting_next_round: false,
                eliminated: false,
                finished: false,
                finish_rank: None,
                ready: true,
                connected: true,
                consecutive_timeouts: 0,
            });
            metas.push(meta);
        }
        engine.status = "PLAYING".to_string();
        engine.round_number = 1;
        engine.active_color = Some("red".to_string());
        engine.discard_pile = vec![UnoCard::new("top-r5", "red", "5")];
        engine.draw_pile = create_uno_deck(1, false).into_iter().take(40).collect();
        (engine, metas)
    }

    #[test]
    fn jump_in_and_manual_swap_advance_from_the_playing_seat() {
        let (mut engine, meta) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("a", "red", "1")]),
                ("p2", vec![UnoCard::new("exact", "red", "7"), UnoCard::new("wrong", "blue", "7")]),
                ("p3", vec![UnoCard::new("c", "yellow", "3")]),
            ],
            json!({"variant": "custom", "enable07Rules": true, "enableJumpIn": true, "manualSevenSwap": true}),
        );
        engine.discard_pile = vec![UnoCard::new("top", "red", "7")];
        assert_eq!(engine.serialize_for_viewer(Some("p2"), &meta)["playableCardIds"], json!(["exact"]));
        assert!(engine.play_card("p2", "wrong", true).is_err());
        assert!(engine.play_card_with_target("p2", "exact", true, Some("p2")).is_err());
        assert_eq!(engine.current_player_index, 0);
        engine.play_card_with_target("p2", "exact", true, Some("p1")).unwrap();
        assert_eq!(engine.players[1].hand[0].id, "a");
        assert_eq!(engine.current_player_index, 2);
    }

    #[test]
    fn generates_exact_108_classic_and_174_no_mercy_decks() {
        let classic = create_uno_deck(1, false);
        assert_eq!(classic.len(), 108);
        let c_ids: HashSet<&str> = classic.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(c_ids.len(), 108);

        let nm = create_no_mercy_deck(1);
        assert_eq!(nm.len(), 174);
        let nm_ids: HashSet<&str> = nm.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(nm_ids.len(), 174);
    }

    #[test]
    fn enforces_drawn_action_reverse_2p_and_redacts_opponent_hands() {
        let (mut eng, metas) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("r-rev", "red", "reverse"), UnoCard::new("r1", "red", "1")]),
                ("p2", vec![UnoCard::new("b2", "blue", "2")]),
            ],
            json!({}),
        );

        let view = eng.serialize_for_viewer(Some("p1"), &metas);
        assert!(view["players"][0].get("hand").is_some());
        assert!(view["players"][1].get("hand").is_none());
        assert!(view.get("drawPile").is_none());

        // 2P Reverse acts as Skip -> P1 keeps turn!
        eng.play_card("p1", "r-rev", false).unwrap();
        assert_eq!(eng.current_player_index, 0);

        // Draw 1 playable card -> WAITING_DRAWN_ACTION -> playDrawn
        eng.draw_pile.push(UnoCard::new("r7", "red", "7"));
        eng.draw_one_card("p1").unwrap();
        assert_eq!(eng.status, "WAITING_DRAWN_ACTION");
        assert_eq!(eng.drawn_card_id.as_deref(), Some("r7"));
        assert!(eng.play_card("p1", "r1", false).is_err());

        eng.play_drawn_card("p1", false).unwrap();
        assert_eq!(eng.status, "PLAYING");
        assert_eq!(eng.current_player_index, 1);
    }

    #[test]
    fn enforces_wd4_challenge_bluff_legal_and_stacking_chain() {
        // Classic bluff caught -> offender +4, victim keeps turn
        let (mut eng, metas) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("w4", "wild", "wild4"), UnoCard::new("r3", "red", "3"), UnoCard::new("b2", "blue", "2")]),
                ("p2", vec![UnoCard::new("y1", "yellow", "1"), UnoCard::new("g1", "green", "1")]),
            ],
            json!({ "wildDraw4Rule": "challenge", "allowStacking": false }),
        );
        eng.play_card("p1", "w4", false).unwrap();
        eng.choose_wild_color("p1", "green", false).unwrap();
        assert_eq!(eng.status, "CHALLENGE_WD4");
        let redacted = eng.serialize_for_viewer(Some("p2"), &metas);
        assert!(redacted["pendingChallenge"].get("wasIllegal").is_none());

        eng.respond_to_wild4("p2", "challenge", None).unwrap();
        assert_eq!(eng.players[0].hand.len(), 6);
        assert_eq!(eng.current_player_index, 1);

        // Stacking +2 -> +4 -> reject +2 on +4, allow +4 on +4
        let (mut st, _) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("r-d2", "red", "draw2"), UnoCard::new("g1", "green", "1")]),
                ("p2", vec![UnoCard::new("w4-a", "wild", "wild4"), UnoCard::new("y5", "yellow", "5")]),
                ("p3", vec![UnoCard::new("g-d2", "green", "draw2"), UnoCard::new("w4-b", "wild", "wild4")]),
            ],
            json!({ "allowStacking": true, "wildDraw4Rule": "challenge" }),
        );
        st.play_card("p1", "r-d2", false).unwrap();
        st.play_card("p2", "w4-a", false).unwrap();
        st.choose_wild_color("p2", "green", false).unwrap();
        assert_eq!(st.pending_draw_count, 6);
        assert!(!st.challenge_eligible);
        assert!(st.play_card("p3", "g-d2", false).is_err());
        st.play_card("p3", "w4-b", false).unwrap();
        st.choose_wild_color("p3", "yellow", false).unwrap();
        assert_eq!(st.pending_draw_count, 10);
    }

    #[test]
    fn handles_uno_pre_call_catch_and_deferred_auto_penalty() {
        let (mut eng, mut metas) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("r-d2", "red", "draw2"), UnoCard::new("r3", "red", "3")]),
                ("p2", vec![UnoCard::new("b5", "blue", "5"), UnoCard::new("g7", "green", "7")]),
            ],
            json!({ "allowStacking": false }),
        );
        eng.play_card("p1", "r-d2", true).unwrap();
        assert!(eng.pending_auto_penalty.is_some());

        // Catch window succeeds before auto penalty executes
        eng.catch_uno("p2", Some("p1")).unwrap();
        assert_eq!(eng.players[0].hand.len(), 3);

        // Timer fires auto penalty for P2 (+2)
        eng.sync_timers();
        eng.auto_penalty_deadline = Some(Instant::now() - Duration::from_millis(1));
        eng.on_timer(&mut metas);
        assert_eq!(eng.players[1].hand.len(), 4);
    }

    #[test]
    fn enforces_no_mercy_07_discard_all_roulette_and_mercy_elimination() {
        // 0 Pass + 7 Swap + Discard All + Mercy 25 + +250 Bonus -> 1000 pts
        let (mut eng, _) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("p1-z", "red", "0"), UnoCard::new("p1-r1", "red", "1")]),
                ("p2", vec![UnoCard::new("p2-b2", "blue", "2"), UnoCard::new("p2-b3", "blue", "3")]),
                ("p3", vec![UnoCard::new("p3-g4", "green", "4")]),
            ],
            json!({ "variant": "no_mercy" }),
        );
        eng.play_card("p1", "p1-z", false).unwrap();
        assert_eq!(eng.players[0].hand[0].id, "p3-g4");
        assert_eq!(eng.players[1].hand[0].id, "p1-r1");
        assert!(eng.uno_vulnerable_ids.contains(&"p1".to_string()));
        assert!(eng.uno_vulnerable_ids.contains(&"p2".to_string()));

        // Mercy +25 eliminates victim
        let (mut nm, _) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("w25", "wild", "wild25"), UnoCard::new("r2", "red", "2")]),
                ("p2", vec![UnoCard::new("a1", "blue", "1"), UnoCard::new("a2", "blue", "2"), UnoCard::new("a3", "blue", "3")]),
                ("p3", vec![UnoCard::new("r9", "red", "9")]),
            ],
            json!({ "variant": "no_mercy" }),
        );
        nm.play_card("p1", "w25", false).unwrap();
        nm.choose_wild_color("p1", "red", false).unwrap();
        nm.draw_one_card("p2").unwrap();
        assert!(nm.players[1].eliminated);
        assert!(nm.mercy_eliminated_ids.contains(&"p2".to_string()));
        assert!(nm.aside_pile.len() >= 25);

        // ExpectedVersion conflict 409 check
        let mut metas = vec![
            RoomPlayerMeta { id: "p1".into(), name: "P1".into(), is_bot: false, connected: true, ready: true, surrendered: false },
            RoomPlayerMeta { id: "p2".into(), name: "P2".into(), is_bot: false, connected: true, ready: true, surrendered: false },
            RoomPlayerMeta { id: "p3".into(), name: "P3".into(), is_bot: false, connected: true, ready: true, surrendered: false },
        ];
        let stale = nm.state_version - 1;
        let err = nm
            .handle_action(
                "p3",
                &ClientMessage::UnoDrawCard {
                    expected_version: Some(stale),
                },
                &mut metas,
            )
            .err()
            .unwrap();
        assert_eq!(err.status, 409);
    }

    #[test]
    fn last_loser_mode_continues_until_one_holder_and_two_timeouts_surrender() {
        let (mut eng, _metas) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("p1-r5", "red", "5")]),
                ("p2", vec![UnoCard::new("p2-b5", "blue", "5")]),
                ("p3", vec![UnoCard::new("p3-w10", "wild", "wild10"), UnoCard::new("p3-g3", "green", "3")]),
            ],
            json!({ "variant": "custom", "gameMode": "points500", "finishMode": "last_loser" }),
        );
        eng.play_card("p1", "p1-r5", false).unwrap();
        assert_eq!(eng.status, "PLAYING");
        assert!(eng.players[0].finished);

        eng.play_card("p2", "p2-b5", false).unwrap();
        assert_eq!(eng.status, "ROUND_OVER");
        assert_eq!(eng.loser_id.as_deref(), Some("p3"));
        assert_eq!(eng.players[0].score, 53);

        // 2x human timeout -> auto surrender
        let (mut t_eng, mut t_metas) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("a1", "red", "1")]),
                ("p2", vec![UnoCard::new("b2", "blue", "2")]),
                ("p3", vec![UnoCard::new("c3", "green", "3")]),
            ],
            json!({ "turnSeconds": 10 }),
        );
        t_eng.current_player_index = 1;
        t_eng.sync_timers();
        t_eng.human_turn_deadline = Some(Instant::now() - Duration::from_millis(1));
        t_eng.on_timer(&mut t_metas);
        assert_eq!(t_eng.players[1].consecutive_timeouts, 1);

        t_eng.current_player_index = 1;
        t_eng.sync_timers();
        t_eng.human_turn_deadline = Some(Instant::now() - Duration::from_millis(1));
        t_eng.on_timer(&mut t_metas);
        assert!(t_eng.players[1].surrendered);
        assert!(t_metas[1].surrendered);
    }

    #[test]
    fn scales_no_mercy_plus_cards_cleanly() {
        let count_plus = |scale: u16| -> (usize, usize) {
            let d = create_no_mercy_deck_scaled(1, scale);
            let plus = d.iter().filter(|c| c.draw_amount() > 0).count();
            (d.len(), plus)
        };
        assert_eq!(count_plus(100), (174, 42));
        assert_eq!(count_plus(80), (166, 34));
        assert_eq!(count_plus(50), (154, 22));
        assert_eq!(count_plus(25), (143, 11));
    }

    #[test]
    fn preserves_no_mercy_deck_and_stacking_across_custom_partial_patches() {
        let mut cfg = UnoConfig::default();
        cfg.apply_patch(&json!({ "variant": "custom", "deckType": "no_mercy" }));
        assert_eq!(cfg.variant, "custom");
        assert_eq!(cfg.deck_type, "no_mercy");
        assert!(cfg.allow_stacking);
        assert_eq!(cfg.opening_card_rule, "number_only");

        // Partial patches must never flip deck_type back to "extreme"
        cfg.apply_patch(&json!({ "mercyLimit": 50 }));
        assert_eq!(cfg.deck_type, "no_mercy");
        assert_eq!(cfg.mercy_limit, 50);

        cfg.apply_patch(&json!({ "initialHandSize": 15 }));
        cfg.apply_patch(&json!({ "plusCardScale": 80 }));
        cfg.apply_patch(&json!({ "turnSeconds": 60 }));
        cfg.apply_patch(&json!({ "enable07Rules": true }));
        assert_eq!(cfg.deck_type, "no_mercy");
        assert_eq!(cfg.initial_hand_size, 15);
        assert_eq!(cfg.plus_card_scale, 80);
        assert_eq!(cfg.turn_seconds, 60);
        assert!(cfg.enable_07_rules);

        // Disabling stacking on extreme deck must stay false across later patches
        cfg.apply_patch(&json!({ "variant": "custom", "deckType": "extreme" }));
        assert_eq!(cfg.deck_type, "extreme");
        assert!(cfg.allow_stacking);
        cfg.apply_patch(&json!({ "allowStacking": false }));
        assert!(!cfg.allow_stacking);
        cfg.apply_patch(&json!({ "turnSeconds": 30 }));
        assert_eq!(cfg.deck_type, "extreme");
        assert!(!cfg.allow_stacking);
    }

    #[test]
    fn enforces_custom_draw_until_playable_any_stack_uno_penalty_and_cap() {
        let (mut eng, _) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("p1-g1", "green", "1"), UnoCard::new("p1-y2", "yellow", "2")]),
                ("p2", vec![UnoCard::new("p2-b4", "blue", "4"), UnoCard::new("p2-g9", "green", "9")]),
            ],
            json!({
                "variant": "custom",
                "deckType": "classic",
                "drawMode": "until_playable",
                "unoPenalty": "off",
                "allowStacking": true,
                "stackingRule": "any",
                "maxStackPenalty": 25
            }),
        );
        eng.draw_pile = vec![
            UnoCard::new("d-hit", "red", "7"),
            UnoCard::new("d-miss2", "green", "9"),
            UnoCard::new("d-miss1", "blue", "4"),
        ];
        eng.draw_one_card("p1").unwrap();
        assert_eq!(eng.status, "WAITING_DRAWN_ACTION");
        assert_eq!(eng.players[0].hand.len(), 5);
        assert_eq!(eng.drawn_card_id.as_deref(), Some("d-hit"));

        // unoPenalty = off leaves vulnerable list empty when playing down to 1 card
        eng.play_drawn_card("p1", false).unwrap();
        eng.players[1].hand = vec![UnoCard::new("p2-g7", "green", "7"), UnoCard::new("p2-y8", "yellow", "8")];
        eng.active_color = Some("green".to_string());
        eng.play_card("p2", "p2-g7", false).unwrap();
        assert!(eng.uno_vulnerable_ids.is_empty());

        // stackingRule = any allows +2 on +10, capped at 25
        let (mut st, _) = make_engine(
            vec![
                ("p1", vec![UnoCard::new("w10", "wild", "wild10"), UnoCard::new("r1", "red", "1")]),
                ("p2", vec![UnoCard::new("r-d2", "red", "draw2"), UnoCard::new("b3", "blue", "3")]),
                ("p3", vec![UnoCard::new("w25", "wild", "wild25"), UnoCard::new("g2", "green", "2")]),
            ],
            json!({ "variant": "custom", "allowStacking": true, "stackingRule": "any", "maxStackPenalty": 25 }),
        );
        st.play_card("p1", "w10", false).unwrap();
        st.choose_wild_color("p1", "red", false).unwrap();
        st.play_card("p2", "r-d2", false).unwrap();
        assert_eq!(st.pending_draw_count, 12);
        st.play_card("p3", "w25", false).unwrap();
        st.choose_wild_color("p3", "green", false).unwrap();
        assert_eq!(st.pending_draw_count, 25);
        assert!(!st.is_card_playable(&UnoCard::new("x-d2", "green", "draw2"), &[]));
    }
}
