alter table public.subjects add column revision integer not null default 0 check (revision>=0);
alter table public.materials add column revision integer not null default 0 check (revision>=0);

create function public.advance_learning_revision() returns trigger
language plpgsql set search_path='' as $$
begin
  new.revision:=old.revision+1;
  return new;
end;
$$;
revoke all on function public.advance_learning_revision() from public,anon,authenticated;
create trigger subject_revision before update on public.subjects
  for each row execute function public.advance_learning_revision();
create trigger material_revision before update on public.materials
  for each row execute function public.advance_learning_revision();
