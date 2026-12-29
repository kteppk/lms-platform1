-- Additive format upgrade: existing JSON, XP and items remain untouched.
alter table app_game.characters drop constraint if exists characters_version_check;
alter table app_game.characters add constraint characters_version_check check(version in (1,2));
alter table app_game.characters alter column version set default 2;
