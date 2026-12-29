-- Additive migration only; run as the database owner before GAME_ENABLED=1.
create schema if not exists app_game;
revoke all on schema app_game from public;
grant usage on schema app_game to lms_backend;
create table if not exists app_game.characters (
  user_id text primary key references app_auth.users(id) on delete cascade,
  version smallint not null default 2 check(version in (1,2)),
  data jsonb not null check(jsonb_typeof(data)='object' and data ? 'id' and data->>'id'=user_id),
  updated_at timestamptz not null default now()
);
revoke all on app_game.characters from public;
grant select, insert, update on app_game.characters to lms_backend;
