CREATE TABLE IF NOT EXISTS app_level_editor.models (
  id text PRIMARY KEY CHECK (id ~ '^fbx-[0-9a-f]{40}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 28 AND 4194304),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE app_level_editor.models FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE app_level_editor.models TO lms_backend;
