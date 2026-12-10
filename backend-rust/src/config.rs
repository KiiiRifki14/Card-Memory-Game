use std::env;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub port: u16,
    pub max_rooms: usize,
    pub max_rooms_per_ip: usize,
    pub max_listeners_per_room: usize,
    pub max_ws_connections: usize,
    pub max_ws_per_ip: usize,
    pub max_ws_message_bytes: usize,
    pub ws_idle_timeout_secs: u64,
    pub grace_period_secs: u64,
    pub room_idle_ttl_secs: u64,
    pub trust_cf_header: bool,
    pub allowed_origin: Option<String>,
    pub public_dir: PathBuf,
    pub feedback_admin_key: Option<String>,
    pub feedback_store_path: PathBuf,
    pub tournament_admin_key: Option<String>,
    pub tournament_store_path: PathBuf,
    pub email_provider: Option<String>,
    pub resend_api_key: Option<String>,
    pub brevo_api_key: Option<String>,
    pub email_from: String,
    pub public_base_url: String,
    pub payout_encryption_key: Option<String>,
    pub enable_meja_properti: bool,
    pub database_url: Option<String>,
    pub property_allow_memory_store: bool,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(10000);

        let max_rooms = env::var("MAX_ROOMS")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(1000);

        let max_rooms_per_ip = env::var("MAX_ROOMS_PER_IP")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(5);

        let max_listeners_per_room = env::var("MAX_LISTENERS_PER_ROOM")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(12);

        let max_ws_connections = env::var("MAX_WS_CONNECTIONS")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(1000);

        let max_ws_per_ip = env::var("MAX_WS_PER_IP")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(12);

        let max_ws_message_bytes = env::var("MAX_WS_MESSAGE_BYTES")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v >= 1024)
            .unwrap_or(16 * 1024);

        let ws_idle_timeout_secs = env::var("WS_IDLE_TIMEOUT_SEC")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&v| (15..=300).contains(&v))
            .unwrap_or(75);

        let grace_period_secs = env::var("GRACE_PERIOD_SEC")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&v| (10..=120).contains(&v))
            .unwrap_or(45);

        let room_idle_ttl_secs = env::var("ROOM_IDLE_TTL_SEC")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&v| v >= 60)
            .unwrap_or(2 * 60 * 60);

        let trust_cf_header = env::var("TRUST_CF_HEADER")
            .ok()
            .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"));

        let allowed_origin = env::var("ALLOWED_ORIGIN")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let public_dir = env::var("PUBLIC_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                let direct = PathBuf::from("public");
                if direct.is_dir() {
                    direct
                } else {
                    PathBuf::from("../public")
                }
            });

        let feedback_admin_key = env::var("FEEDBACK_ADMIN_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let tournament_admin_key = env::var("TOURNAMENT_ADMIN_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .or_else(|| feedback_admin_key.clone());

        let feedback_store_path = env::var("FEEDBACK_STORE_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("./data/feedback.jsonl"));

        let tournament_store_path = env::var("TOURNAMENT_STORE_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("./data/tournaments.json"));

        let email_provider = env::var("EMAIL_PROVIDER")
            .ok()
            .map(|v| v.trim().to_ascii_lowercase())
            .filter(|v| !v.is_empty());

        let resend_api_key = env::var("RESEND_API_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let brevo_api_key = env::var("BREVO_API_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let email_from = env::var("EMAIL_FROM")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "Meja Main <noreply@mejamain.web.id>".to_string());

        let public_base_url = env::var("PUBLIC_BASE_URL")
            .ok()
            .map(|v| v.trim().trim_end_matches('/').to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "https://mejamain.web.id".to_string());

        let payout_encryption_key = env::var("PAYOUT_ENCRYPTION_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let enable_meja_properti = env::var("ENABLE_MEJA_PROPERTI")
            .ok()
            .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"));

        let database_url = env::var("DATABASE_URL")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let property_allow_memory_store = env::var("PROPERTY_ALLOW_MEMORY_STORE")
            .ok()
            .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"));

        Self {
            port,
            max_rooms,
            max_rooms_per_ip,
            max_listeners_per_room,
            max_ws_connections,
            max_ws_per_ip,
            max_ws_message_bytes,
            ws_idle_timeout_secs,
            grace_period_secs,
            room_idle_ttl_secs,
            trust_cf_header,
            allowed_origin,
            public_dir,
            feedback_admin_key,
            feedback_store_path,
            tournament_admin_key,
            tournament_store_path,
            email_provider,
            resend_api_key,
            brevo_api_key,
            email_from,
            public_base_url,
            payout_encryption_key,
            enable_meja_properti,
            database_url,
            property_allow_memory_store,
        }
    }
}
