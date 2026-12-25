use tauri_plugin_sql::{Migration, MigrationKind};

pub fn get_migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "init_kno_os_unified_schema",
        kind: MigrationKind::Up,
        sql: r#"
            PRAGMA foreign_keys = ON;

            -- External source files live under app-data/files/<sha256>; only metadata is stored here.
            CREATE TABLE IF NOT EXISTS sources (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL CHECK(type IN ('epub','pdf','txt','md','video','ai_chat','web','book')),
                title TEXT NOT NULL,
                author TEXT DEFAULT '',
                file_path TEXT DEFAULT '',
                file_hash TEXT DEFAULT '',
                url TEXT DEFAULT '',
                last_locator TEXT DEFAULT '',
                progress REAL DEFAULT 0,
                meta_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            );

            -- One table for every capture item: notes, excerpts, tasks, nodes, reviews, doubts, dialogues, video timestamps.
            CREATE TABLE IF NOT EXISTS items (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL CHECK(type IN ('note','excerpt','dialogue_card','task','question','review','video_ts','node')),
                title TEXT DEFAULT '',
                body TEXT DEFAULT '',
                meta_json TEXT NOT NULL DEFAULT '{}',
                source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
                locator TEXT DEFAULT '',
                tags_json TEXT NOT NULL DEFAULT '[]',
                pinned INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            );

            CREATE TABLE IF NOT EXISTS links (
                id TEXT PRIMARY KEY,
                from_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                to_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                relation TEXT NOT NULL CHECK(relation IN ('evidence','requires','related','derived_from')),
                created_at TEXT NOT NULL,
                UNIQUE(from_id, to_id, relation)
            );

            CREATE TABLE IF NOT EXISTS annotations (
                id TEXT PRIMARY KEY,
                source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
                page_or_cfi TEXT NOT NULL,
                kind TEXT NOT NULL CHECK(kind IN ('stroke','highlight')),
                payload_json TEXT NOT NULL,
                excerpt_item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY,
                event_type TEXT NOT NULL,
                ref_id TEXT NOT NULL,
                xp_delta INTEGER NOT NULL DEFAULT 0,
                detail TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                UNIQUE(event_type, ref_id)
            );

            CREATE TABLE IF NOT EXISTS focus_logs (
                id TEXT PRIMARY KEY,
                task_item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
                node_item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
                date TEXT NOT NULL,
                start_time TEXT NOT NULL DEFAULT '',
                duration_min INTEGER NOT NULL,
                mode TEXT NOT NULL DEFAULT 'focus',
                tag TEXT DEFAULT '',
                task_title TEXT NOT NULL DEFAULT '',
                note TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            -- Raw V2 archive complements the normalized rows so no legacy field is ever dropped.
            CREATE TABLE IF NOT EXISTS archive_imports (
                id TEXT PRIMARY KEY,
                source_format TEXT NOT NULL,
                imported_at TEXT NOT NULL,
                raw_json TEXT NOT NULL
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
                item_id UNINDEXED,
                title,
                body,
                tokenize='unicode61'
            );

            CREATE TRIGGER IF NOT EXISTS items_fts_ai AFTER INSERT ON items BEGIN
                INSERT INTO items_fts(item_id, title, body) VALUES (new.id, new.title, new.body);
            END;

            CREATE TRIGGER IF NOT EXISTS items_fts_ad AFTER DELETE ON items BEGIN
                DELETE FROM items_fts WHERE item_id = old.id;
            END;

            CREATE TRIGGER IF NOT EXISTS items_fts_au AFTER UPDATE OF title, body ON items BEGIN
                DELETE FROM items_fts WHERE item_id = old.id;
                INSERT INTO items_fts(item_id, title, body) VALUES (new.id, new.title, new.body);
            END;

            CREATE INDEX IF NOT EXISTS idx_items_type_alive ON items(type, deleted_at);
            CREATE INDEX IF NOT EXISTS idx_links_to_rel ON links(to_id, relation);
            CREATE INDEX IF NOT EXISTS idx_links_from_rel ON links(from_id, relation);
            CREATE INDEX IF NOT EXISTS idx_ann_source_loc ON annotations(source_id, page_or_cfi);
            CREATE INDEX IF NOT EXISTS idx_focus_date ON focus_logs(date);
        "#,
    },
        Migration {
            version: 2,
            description: "drop_links_fk_for_multi_map_files",
            kind: MigrationKind::Up,
            // Knowledge nodes move into maps/<id>.db in 0.10.0, while shared evidence links stay in kno_os.db.
            // Rebuilding `links` without FOREIGN KEYs prevents ON DELETE CASCADE from wiping evidence links
            // when legacy node rows are cleaned up, and allows new evidence links pointing at nodes in maps/*.db.
            sql: r#"
                CREATE TABLE IF NOT EXISTS links_v2 (
                    id TEXT PRIMARY KEY,
                    from_id TEXT NOT NULL,
                    to_id TEXT NOT NULL,
                    relation TEXT NOT NULL CHECK(relation IN ('evidence','requires','related','derived_from')),
                    created_at TEXT NOT NULL,
                    UNIQUE(from_id, to_id, relation)
                );

                INSERT OR IGNORE INTO links_v2 (id, from_id, to_id, relation, created_at)
                SELECT id, from_id, to_id, relation, created_at FROM links;

                DROP TABLE links;
                ALTER TABLE links_v2 RENAME TO links;

                CREATE INDEX IF NOT EXISTS idx_links_to_rel ON links(to_id, relation);
                CREATE INDEX IF NOT EXISTS idx_links_from_rel ON links(from_id, relation);
            "#,
        },
    ]
}
