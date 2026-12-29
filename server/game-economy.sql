begin;

alter table app_game.characters
  add column if not exists profession varchar(24) check (profession in ('alchemy', 'leatherworking')),
  add column if not exists profession_level integer not null default 1 check (profession_level between 1 and 100),
  add column if not exists bag_slots integer not null default 16 check (bag_slots in (16,20,24,28,32)),
  add column if not exists pending_gold integer not null default 0 check (pending_gold >= 0);

-- Restore explicit capacity when present and preserve the original 20-slot legacy bags.
update app_game.characters
set bag_slots = case when data->>'bagSlots' in ('16','20','24','28','32') then (data->>'bagSlots')::integer else 20 end,
    profession = case when data->>'profession' in ('alchemy','leatherworking') then data->>'profession' end,
    profession_level = case when data->>'professionLevel' ~ '^([1-9][0-9]?|100)$' then (data->>'professionLevel')::integer else 1 end
where bag_slots = 16 and profession is null and profession_level = 1;

create table if not exists app_game.market_listings (
  id serial primary key,
  seller_id text not null references app_game.characters(user_id) on delete cascade,
  seller_name text not null check (char_length(seller_name) between 2 and 24),
  item_data jsonb not null check (jsonb_typeof(item_data) = 'object'),
  price integer not null check (price > 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at),
  status varchar(8) not null default 'active' check (status in ('active','sold','expired')),
  returned_at timestamptz,
  check (returned_at is null or status = 'expired')
);
create index if not exists market_open_price on app_game.market_listings(price, id) where status = 'active';
create index if not exists market_open_expiry on app_game.market_listings(expires_at) where status = 'active';
create index if not exists market_seller on app_game.market_listings(seller_id, id desc);

-- A retry of a successful operation returns its original result, even after restart.
create table if not exists app_game.economy_operations (
  player_id text not null references app_game.characters(user_id) on delete cascade,
  operation_id uuid not null,
  signature text not null,
  result jsonb not null,
  primary key (player_id, operation_id)
);

revoke all on app_game.market_listings, app_game.economy_operations from public;
grant select, insert, update on app_game.market_listings to lms_backend;
grant select, insert on app_game.economy_operations to lms_backend;
grant usage, select on sequence app_game.market_listings_id_seq to lms_backend;

commit;
