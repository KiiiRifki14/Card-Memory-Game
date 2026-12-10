-- Meja Properti P0 Migration (11 tabel + indeks unik sesuai §15 PRD v2.0)
-- Additive dan idempoten; aman dijalankan ulang di PostgreSQL / Supabase.

CREATE TABLE IF NOT EXISTS rules_versions (
    version_id TEXT PRIMARY KEY,
    config JSONB NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_versions (
    version_id TEXT PRIMARY KEY,
    tiles JSONB NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS deck_versions (
    version_id TEXT PRIMARY KEY,
    chance_cards JSONB NOT NULL,
    community_cards JSONB NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
    match_id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    rules_version TEXT NOT NULL,
    board_version TEXT NOT NULL,
    deck_version TEXT NOT NULL,
    status TEXT NOT NULL,
    phase TEXT NOT NULL,
    revision BIGINT NOT NULL,
    turn_id BIGINT NOT NULL,
    active_seat INTEGER NOT NULL,
    round_number BIGINT NOT NULL,
    deadline_at BIGINT NOT NULL,
    ingress_seq BIGINT NOT NULL DEFAULT 0,
    pause_state JSONB,
    seed_commitment TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_room_code_active
    ON matches (room_code)
    WHERE status IN ('READY', 'ACTIVE', 'PAUSED', 'FROZEN');

CREATE TABLE IF NOT EXISTS match_players (
    match_id TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    seat INTEGER NOT NULL,
    player_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    verifier_token_hash TEXT NOT NULL,
    cash BIGINT NOT NULL,
    position SMALLINT NOT NULL,
    jailed BOOLEAN NOT NULL,
    jail_attempts SMALLINT NOT NULL,
    status TEXT NOT NULL,
    controller TEXT NOT NULL,
    controller_epoch BIGINT NOT NULL DEFAULT 1,
    grace_deadline_at BIGINT,
    held_card_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    PRIMARY KEY (match_id, seat)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_match_players_match_player
    ON match_players (match_id, player_id);

CREATE TABLE IF NOT EXISTS match_titles (
    match_id TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    tile_id INTEGER NOT NULL,
    owner_seat INTEGER,
    mortgaged BOOLEAN NOT NULL,
    level SMALLINT NOT NULL,
    PRIMARY KEY (match_id, tile_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_match_titles_match_tile
    ON match_titles (match_id, tile_id);

CREATE TABLE IF NOT EXISTS match_events (
    match_id TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    revision BIGINT NOT NULL,
    event_type TEXT NOT NULL,
    public_delta JSONB NOT NULL,
    private_deltas JSONB NOT NULL DEFAULT '{}'::jsonb,
    server_time BIGINT NOT NULL,
    PRIMARY KEY (match_id, revision)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_match_events_match_revision
    ON match_events (match_id, revision);

CREATE TABLE IF NOT EXISTS money_ledger (
    match_id TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    tx_id BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    debit_account TEXT NOT NULL,
    credit_account TEXT NOT NULL,
    amount BIGINT NOT NULL,
    reason TEXT NOT NULL,
    debt_id TEXT,
    action_id TEXT,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (match_id, tx_id)
);

CREATE TABLE IF NOT EXISTS match_snapshots (
    match_id TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    revision BIGINT NOT NULL,
    server_state JSONB NOT NULL,
    runtime_meta JSONB NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (match_id, revision)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_match_snapshots_match_revision
    ON match_snapshots (match_id, revision);

CREATE TABLE IF NOT EXISTS action_receipts (
    match_id TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL,
    action_id TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    accepted BOOLEAN NOT NULL,
    revision BIGINT NOT NULL,
    error_code TEXT,
    decision_id BIGINT,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (match_id, actor_id, action_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_action_receipts_match_actor_action
    ON action_receipts (match_id, actor_id, action_id);

CREATE TABLE IF NOT EXISTS match_results (
    match_id TEXT PRIMARY KEY REFERENCES matches(match_id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    rankings JSONB NOT NULL,
    total_rounds BIGINT NOT NULL,
    finished_at BIGINT NOT NULL
);
