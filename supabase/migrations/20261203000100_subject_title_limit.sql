alter table public.subjects
  drop constraint subjects_title_check,
  add constraint subjects_title_check check (char_length(btrim(title)) between 1 and 200);
