use crate::games::property::dto::PublicMatchDto;
use crate::games::property::guard::{PropertyActionWire, PropertySyncWire};
use crate::games::property::store::PersistedEvent;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GameId {
    MejaMemori,
    UnoKlasik,
    UrutKilat,
    Catur,
    LudoKayu,
    UlarTangga,
    SambungKata,
    MejaProperti,
}

impl GameId {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::MejaMemori => "meja-memori",
            Self::UnoKlasik => "uno-klasik",
            Self::UrutKilat => "urut-kilat",
            Self::Catur => "catur",
            Self::LudoKayu => "ludo-kayu",
            Self::UlarTangga => "ular-tangga",
            Self::SambungKata => "sambung-kata",
            Self::MejaProperti => "meja-properti",
        }
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            Self::MejaMemori => "Meja Memori",
            Self::UnoKlasik => "UNO Klasik",
            Self::UrutKilat => "Urut Kilat",
            Self::Catur => "Catur Kayu",
            Self::LudoKayu => "Ludo Kayu",
            Self::UlarTangga => "Ular Tangga Klasik",
            Self::SambungKata => "Sambung Kata",
            Self::MejaProperti => "Meja Properti",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    #[default]
    Public,
    Private,
}

impl Visibility {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Public => "public",
            Self::Private => "private",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", content = "payload")]
pub enum ClientMessage {
    Ping,
    #[serde(rename_all = "camelCase")]
    ListRooms {
        game: Option<GameId>,
    },
    #[serde(rename_all = "camelCase")]
    GetRoomInfo {
        #[serde(alias = "roomCode")]
        code: String,
    },
    #[serde(rename_all = "camelCase")]
    CreateRoom {
        game: GameId,
        player_name: Option<String>,
        visibility: Option<Visibility>,
        max_players: Option<usize>,
        #[serde(default)]
        config: Value,
    },
    #[serde(rename_all = "camelCase")]
    JoinRoom {
        #[serde(alias = "roomCode")]
        code: String,
        guest_name: Option<String>,
        player_id: Option<String>,
        player_token: Option<String>,
        expected_game_id: Option<GameId>,
        #[serde(default)]
        via_directory: bool,
    },
    #[serde(rename_all = "camelCase")]
    RequestJoin {
        #[serde(alias = "roomCode")]
        code: String,
        guest_name: Option<String>,
        expected_game_id: Option<GameId>,
    },
    #[serde(rename_all = "camelCase")]
    CheckJoinRequest {
        #[serde(alias = "roomCode")]
        code: String,
        request_id: String,
        request_token: String,
    },
    #[serde(rename_all = "camelCase")]
    CancelJoinRequest {
        #[serde(alias = "roomCode")]
        code: String,
        request_id: String,
        request_token: String,
    },
    #[serde(rename_all = "camelCase")]
    RespondJoinRequest {
        request_id: String,
        accept: bool,
    },
    #[serde(rename_all = "camelCase")]
    UpdateConfig {
        max_players: Option<usize>,
        visibility: Option<Visibility>,
        #[serde(default)]
        config: Value,
    },
    #[serde(rename_all = "camelCase")]
    SetReady {
        ready: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    KickPlayer {
        target_player_id: String,
    },
    #[serde(rename_all = "camelCase")]
    StartGame {
        #[serde(default)]
        config: Value,
    },
    #[serde(rename_all = "camelCase")]
    SendChat {
        message: String,
    },
    #[serde(rename_all = "camelCase")]
    SendEmote {
        emote_id: String,
    },
    #[serde(rename_all = "camelCase")]
    VoiceSignal {
        kind: String,
        to_peer: Option<String>,
        #[serde(default)]
        data: Option<Value>,
    },
    Surrender,
    ReturnToLobby,
    LeaveRoom,

    // --- Tournament Room ---
    #[serde(rename_all = "camelCase")]
    JoinTournamentRoom {
        #[serde(alias = "roomCode")]
        code: String,
        ticket: String,
        #[serde(default)]
        take_over: bool,
    },
    #[serde(rename_all = "camelCase")]
    SpectateTournamentRoom {
        #[serde(alias = "roomCode")]
        code: String,
    },
    TournamentForfeitMatch,

    // --- Meja Memori ---
    #[serde(rename_all = "camelCase")]
    FlipCard {
        card_index: usize,
    },
    #[serde(rename_all = "camelCase")]
    UseSkill {
        skill_id: String,
        target_index: Option<usize>,
    },

    // --- UNO Klasik / No Mercy ---
    #[serde(rename_all = "camelCase")]
    UnoPlayCard {
        card_id: String,
        swap_target_id: Option<String>,
        expected_version: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    UnoChooseColor {
        color: String,
        expected_version: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    UnoDrawCard {
        expected_version: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    UnoResolveDrawn {
        decision: String,
        swap_target_id: Option<String>,
        expected_version: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    UnoRespondChallenge {
        action: String,
        card_id: Option<String>,
        expected_version: Option<u64>,
    },
    UnoCallUno,
    #[serde(rename_all = "camelCase")]
    UnoCatchUno {
        target_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    UnoNextRound {
        expected_version: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    UnoRematch {
        expected_version: Option<u64>,
    },

    // --- Urut Kilat Online ---
    #[serde(rename_all = "camelCase")]
    SeqPressTile {
        tile_index: usize,
    },

    // --- Catur Kayu ---
    #[serde(rename_all = "camelCase")]
    ChessAction {
        action: Value,
    },
    ChessRematch,

    // --- Ludo Kayu ---
    #[serde(rename_all = "camelCase")]
    LudoRollDice {
        expected_revision: Option<u64>,
        action_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    LudoMoveToken {
        token_id: String,
        expected_revision: Option<u64>,
        action_id: Option<String>,
    },
    LudoRematch,

    // --- Ular Tangga Klasik ---
    #[serde(rename_all = "camelCase")]
    SnakesRollDice {
        expected_revision: Option<u64>,
        action_id: Option<String>,
    },
    SnakesRematch,

    // --- Sambung Kata ---
    #[serde(rename_all = "camelCase")]
    SambungKataSubmitWord {
        word: String,
    },
    SambungKataRematch,
    #[serde(rename_all = "camelCase")]
    SambungKataTyping {
        word: String,
        round_number: u32,
    },

    // --- Meja Properti (Logical Wire Namespace property.*) ---
    #[serde(rename = "property.action")]
    PropertyAction(PropertyActionWire),
    #[serde(rename = "property.sync")]
    PropertySync(PropertySyncWire),
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", content = "payload")]
pub enum ServerMessage {
    Pong,
    #[serde(rename_all = "camelCase")]
    RoomList {
        game: Option<GameId>,
        rooms: Vec<RoomSummary>,
    },
    #[serde(rename_all = "camelCase")]
    RoomInfo {
        info: RoomPublicInfo,
    },
    #[serde(rename_all = "camelCase")]
    RoomJoined {
        code: String,
        game_id: GameId,
        player_id: String,
        player_token: String,
        player_index: usize,
        room: Value,
    },
    #[serde(rename_all = "camelCase")]
    JoinRequestCreated {
        request_id: String,
        request_token: String,
        status: String,
        code: String,
        host_name: String,
    },
    #[serde(rename_all = "camelCase")]
    JoinRequestStatus {
        status: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        player_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        player_token: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        player_index: Option<usize>,
        #[serde(skip_serializing_if = "Option::is_none")]
        room: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
    RoomState(Value),
    ChatMessage(ChatMessageDto),
    EmoteCast(EmotePayload),
    SambungKataTyping(Value),
    VoiceSignal(VoiceSignalPayload),
    #[serde(rename_all = "camelCase")]
    Kicked {
        code: String,
        player_id: String,
        message: String,
    },
    #[serde(rename_all = "camelCase")]
    SessionTakenOver {
        code: String,
        message: String,
    },
    #[serde(rename_all = "camelCase")]
    TournamentMatchFinalized {
        tournament_code: String,
        match_id: String,
        winner_id: Option<String>,
        reason: String,
        score: String,
    },
    #[serde(rename_all = "camelCase")]
    Error {
        code: String,
        message: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        status: Option<u16>,
        #[serde(skip_serializing_if = "Option::is_none")]
        retry_after_ms: Option<u64>,
    },

    // --- Meja Properti (Logical Wire Namespace property.*) ---
    #[serde(rename = "property.receipt", rename_all = "camelCase")]
    PropertyReceipt {
        action_id: String,
        accepted: bool,
        revision: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        error_code: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        decision_id: Option<u64>,
    },
    #[serde(rename = "property.event", rename_all = "camelCase")]
    PropertyEvent {
        match_id: String,
        revision: u64,
        event_type: String,
        public_delta: Value,
        server_time: u64,
    },
    #[serde(rename = "property.private", rename_all = "camelCase")]
    PropertyPrivate {
        match_id: String,
        revision: u64,
        private_delta: Value,
        controller_epoch: u64,
    },
    #[serde(rename = "property.snapshot", rename_all = "camelCase")]
    PropertySnapshot {
        match_id: String,
        revision: u64,
        public_state: PublicMatchDto,
        #[serde(skip_serializing_if = "Option::is_none")]
        private_state: Option<Value>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        missed_events: Vec<PersistedEvent>,
        server_time: u64,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomPublicInfo {
    pub code: String,
    pub game_id: GameId,
    pub game_name: String,
    pub status: String,
    pub player_count: usize,
    pub max_players: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomSummary {
    pub code: String,
    pub game_id: GameId,
    pub host_name: String,
    pub status: String,
    pub raw_status: String,
    pub visibility: Visibility,
    pub player_count: usize,
    pub max_players: usize,
    pub created_at: u64,
    pub updated_at: u64,
    #[serde(flatten)]
    pub extra: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessageDto {
    pub id: String,
    pub sender_tag: String,
    pub sender_seat: isize,
    pub sender_name: String,
    pub text: String,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmotePayload {
    pub id: String,
    pub player_id: String,
    pub player_name: String,
    pub sender_tag: String,
    pub sender_seat: usize,
    pub emote_id: String,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSignalPayload {
    pub kind: String,
    pub from_peer: String,
    pub from_name: String,
    pub from_seat: isize,
    pub to_peer: Option<String>,
    pub data: Option<Value>,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinRequestDto {
    pub id: String,
    pub name: String,
    pub created_at: u64,
}
