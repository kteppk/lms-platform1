CREATE SCHEMA IF NOT EXISTS app_level_editor;
REVOKE ALL ON SCHEMA app_level_editor FROM PUBLIC;
GRANT USAGE ON SCHEMA app_level_editor TO lms_backend;

CREATE TABLE IF NOT EXISTS app_level_editor.levels (
  name text PRIMARY KEY,
  revision integer NOT NULL CHECK (revision >= 1),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE app_level_editor.levels FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app_level_editor.levels TO lms_backend;
