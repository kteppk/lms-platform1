create or replace function public.clear_teacher_import_note(p_note text) returns text
language sql immutable strict set search_path='' as $$
  select case when btrim(p_note) in ('Уточнить ФИО преподавателя', 'Уточнить ФИО преподавателя.') then ''
    else case when cleaned=p_note then p_note else btrim(cleaned) end
  end
  from (select replace(replace(replace(p_note,
      'Уточнить ФИО преподавателя: подпись на фотографии читается неуверенно.', ''),
      'Фамилия преподавателя на фото требует уточнения.', ''),
      'Уточнить преподавателя: блик на фото 10, понедельник, 6 пара.', '') as cleaned) note;
$$;

create or replace function public.clear_resolved_teacher_import_note() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.status='lesson' and btrim(new.teacher_label)<>'' then
    new.note:=public.clear_teacher_import_note(new.note);
  end if;
  return new;
end;
$$;

drop trigger if exists clear_resolved_teacher_import_note on public.weekly_schedule_cells;
create trigger clear_resolved_teacher_import_note
before insert or update of teacher_label,note on public.weekly_schedule_cells
for each row execute function public.clear_resolved_teacher_import_note();

-- The cleanup should neither enqueue notices nor attribute a new edit to the previous editor.
alter table public.weekly_schedule_cells disable trigger record_schedule_edit;
set local lms.bulk_schedule to 'on';
with cleaned as (
  update public.weekly_schedule_cells
  set note=public.clear_teacher_import_note(note),revision=revision+1,updated_at=now()
  where status='lesson' and btrim(teacher_label)<>'' and note<>public.clear_teacher_import_note(note)
  returning group_id
)
select count(*) as cleaned_cells, count(distinct group_id) as affected_groups from cleaned;
set local lms.bulk_schedule to default;
alter table public.weekly_schedule_cells enable trigger record_schedule_edit;
