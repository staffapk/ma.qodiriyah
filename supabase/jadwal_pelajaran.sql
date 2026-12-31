-- =============================================================================
-- MODUL JADWAL PELAJARAN (Staff Pendidik Beta) — TAHAP 1
-- File: supabase/jadwal_pelajaran.sql
--
-- Prasyarat (jalankan lebih dulu):
--   1. SQL Fase 1 (institutions, users, user_roles, staff_profiles, audit_logs)
--   2. supabase/data_induk.sql (academic_years, classes, assert_data_induk_role,
--      prevent_hard_delete_data_induk)
--   3. supabase/mapel_pengajaran.sql (subjects, teaching_assignments)
--   4. supabase/absensi_jurnal.sql (semester_periods, teaching_journals)
--
-- Ketentuan keamanan & integritas:
-- 1. Tidak mengubah index.ts, frontend, atau tabel/fungsi lama (compute_daily_status
--    tetap utuh dan tidak disentuh).
-- 2. Tidak membuat constraint yang menghalangi perubahan di teaching_assignments
--    atau teaching_journals (FK jadwal ke teaching_assignments hanya 2 kolom:
--    institution_id, assignment_id).
-- 3. Skrip utuh, satu transaksi, aman dijalankan ulang (idempoten), tanpa hapus data.
-- 4. Tidak ada hapus permanen (trigger prevent_hard_delete_data_induk; gunakan is_active = false).
-- 5. RLS aktif tanpa policy; hak public, anon, authenticated dicabut pada seluruh
--    tabel & fungsi baru (signature lengkap); hanya service_role.
-- 6. Semua perubahan data dicatat ke public.audit_logs.
-- 7. Pesan error berbahasa Indonesia (errcode P0001).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Prasyarat Defensif (Non-Destruktif)
--    Pastikan unique (institution_id, assignment_id) tersedia pada teaching_assignments.
--    Tidak menambah constraint yang menghalangi perubahan guru/kelas/mapel/status.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'teaching_assignments_inst_id_unique'
      and conrelid = 'public.teaching_assignments'::regclass
  ) then
    alter table public.teaching_assignments
      add constraint teaching_assignments_inst_id_unique
      unique (institution_id, assignment_id);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Tabel: school_days (Hari Belajar per Lembaga)
--    day_of_week mengikuti ISO 8601 (ISODOW):
--      1 = Senin, 2 = Selasa, 3 = Rabu, 4 = Kamis, 5 = Jumat, 6 = Sabtu, 7 = Minggu
-- -----------------------------------------------------------------------------
create table if not exists public.school_days (
  school_day_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  day_of_week smallint not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint school_days_pkey primary key (school_day_id),
  constraint school_days_inst_id_unique unique (institution_id, school_day_id),
  constraint school_days_inst_day_unique unique (institution_id, day_of_week),
  constraint school_days_dow_check check (day_of_week between 1 and 7)
);

alter table public.school_days enable row level security;
revoke all on table public.school_days from public, anon, authenticated;
grant all on table public.school_days to service_role;

drop trigger if exists trg_no_delete_school_days on public.school_days;
create trigger trg_no_delete_school_days
  before delete on public.school_days
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 2. Tabel: school_holidays (Hari Libur: tanggal tunggal atau rentang tanggal)
--    Untuk libur satu hari, tanggal_selesai = tanggal_mulai.
-- -----------------------------------------------------------------------------
create table if not exists public.school_holidays (
  holiday_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  tanggal_mulai date not null,
  tanggal_selesai date not null,
  keterangan text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint school_holidays_pkey primary key (holiday_id),
  constraint school_holidays_inst_id_unique unique (institution_id, holiday_id),
  constraint school_holidays_date_range_check check (tanggal_selesai >= tanggal_mulai),
  constraint school_holidays_keterangan_check check (btrim(keterangan) <> '')
);

create index if not exists idx_sh_inst_dates
  on public.school_holidays (institution_id, tanggal_mulai, tanggal_selesai)
  where is_active = true;

alter table public.school_holidays enable row level security;
revoke all on table public.school_holidays from public, anon, authenticated;
grant all on table public.school_holidays to service_role;

drop trigger if exists trg_no_delete_school_holidays on public.school_holidays;
create trigger trg_no_delete_school_holidays
  before delete on public.school_holidays
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 3. Tabel: lesson_periods (Jam Pelajaran & Istirahat, boleh beda tiap hari)
--    - Istirahat: is_break = true, jam_ke wajib NULL.
--    - Jam pelajaran: is_break = false, jam_ke wajib 1..20 (selaras teaching_journals).
--    - Waktu dalam hari yang sama tidak boleh tumpang tindih (dicek di RPC via advisory lock).
-- -----------------------------------------------------------------------------
create table if not exists public.lesson_periods (
  lesson_period_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  day_of_week smallint not null,
  is_break boolean not null default false,
  jam_ke smallint null,
  label text null,
  waktu_mulai time not null,
  waktu_selesai time not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lesson_periods_pkey primary key (lesson_period_id),
  constraint lesson_periods_inst_id_unique unique (institution_id, lesson_period_id),
  constraint lesson_periods_dow_check check (day_of_week between 1 and 7),
  constraint lesson_periods_time_range_check check (waktu_selesai > waktu_mulai),
  constraint lesson_periods_break_jam_check check (
    (is_break = true and jam_ke is null)
    or (is_break = false and jam_ke is not null and jam_ke between 1 and 20)
  )
);

create unique index if not exists lesson_periods_active_inst_day_jam_unique
  on public.lesson_periods (institution_id, day_of_week, jam_ke)
  where is_active = true and is_break = false;

create index if not exists idx_lp_inst_day_time
  on public.lesson_periods (institution_id, day_of_week, waktu_mulai)
  where is_active = true;

alter table public.lesson_periods enable row level security;
revoke all on table public.lesson_periods from public, anon, authenticated;
grant all on table public.lesson_periods to service_role;

drop trigger if exists trg_no_delete_lesson_periods on public.lesson_periods;
create trigger trg_no_delete_lesson_periods
  before delete on public.lesson_periods
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 4. Tabel: class_schedules (Jadwal Pelajaran)
--    Kelas, mapel, dan guru TIDAK diduplikasi di tabel ini — selalu diambil live
--    dari teaching_assignments sehingga bila guru diganti jadwal otomatis mengikuti,
--    dan bentrok akibat penggantian terdeteksi serta ditandai saat dibaca.
--    Perubahan jadwal di tengah semester dilakukan dengan mengakhiri yang lama
--    (berlaku_sampai) dan membuat baris baru (atau via rpc_replace_schedule).
-- -----------------------------------------------------------------------------
create table if not exists public.class_schedules (
  schedule_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  day_of_week smallint not null,
  jam_mulai smallint not null,
  jam_selesai smallint not null,
  assignment_id text not null,
  berlaku_mulai date not null,
  berlaku_sampai date null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint class_schedules_pkey primary key (schedule_id),
  constraint class_schedules_inst_id_unique unique (institution_id, schedule_id),
  constraint class_schedules_dow_check check (day_of_week between 1 and 7),
  constraint class_schedules_jam_check check (
    jam_mulai >= 1 and jam_selesai >= jam_mulai and jam_selesai <= 20
  ),
  constraint class_schedules_berlaku_check check (
    berlaku_sampai is null or berlaku_sampai >= berlaku_mulai
  ),
  constraint class_schedules_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint class_schedules_ta_same_inst_fk
    foreign key (institution_id, assignment_id)
    references public.teaching_assignments (institution_id, assignment_id)
    on delete restrict
);

create index if not exists idx_cs_inst_ay_day
  on public.class_schedules (institution_id, academic_year_id, day_of_week)
  where is_active = true;

create index if not exists idx_cs_inst_assignment
  on public.class_schedules (institution_id, assignment_id)
  where is_active = true;

alter table public.class_schedules enable row level security;
revoke all on table public.class_schedules from public, anon, authenticated;
grant all on table public.class_schedules to service_role;

drop trigger if exists trg_no_delete_class_schedules on public.class_schedules;
create trigger trg_no_delete_class_schedules
  before delete on public.class_schedules
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 5. Helper Internal: Nama Hari & Validasi Slot/Bentrok & Peringatan Jam/Minggu
-- -----------------------------------------------------------------------------
create or replace function public.jadwal_day_name(p_day_of_week smallint)
returns text
language sql
immutable
as $function$
  select case p_day_of_week
    when 1 then 'Senin'
    when 2 then 'Selasa'
    when 3 then 'Rabu'
    when 4 then 'Kamis'
    when 5 then 'Jumat'
    when 6 then 'Sabtu'
    when 7 then 'Minggu'
    else '-'
  end;
$function$;

revoke execute on function public.jadwal_day_name(smallint) from public, anon, authenticated;
grant execute on function public.jadwal_day_name(smallint) to service_role;

-- Validasi hari aktif, seluruh nomor jam terdaftar (non-istirahat), dan tidak bentrok
-- kelas maupun guru dalam masa berlaku yang beririsan.
-- Catatan: pemanggil WAJIB sudah mengambil pg_advisory_xact_lock('sch:' || inst || ':' || ay || ':' || day).
create or replace function public.validate_schedule_slot_and_conflicts(
  p_inst_id text,
  p_ay_id text,
  p_day_of_week smallint,
  p_jam_mulai smallint,
  p_jam_selesai smallint,
  p_class_id text,
  p_teacher_user_id text,
  p_berlaku_mulai date,
  p_berlaku_sampai date,
  p_exclude_schedule_id text default null
) returns void
language plpgsql
stable
as $function$
declare
  v_found_jam int;
  v_expected_jam int;
  v_conflict record;
begin
  if p_day_of_week is null or p_day_of_week not between 1 and 7 then
    raise exception 'Hari harus bernilai 1 (Senin) sampai 7 (Minggu).' using errcode = 'P0001';
  end if;

  if p_jam_mulai is null or p_jam_selesai is null or p_jam_mulai < 1 or p_jam_selesai < p_jam_mulai or p_jam_selesai > 20 then
    raise exception 'Jam ke mulai dan selesai tidak valid (1–20, selesai >= mulai).' using errcode = 'P0001';
  end if;

  if p_berlaku_mulai is null then
    raise exception 'Tanggal berlaku mulai wajib diisi.' using errcode = 'P0001';
  end if;

  if p_berlaku_sampai is not null and p_berlaku_sampai < p_berlaku_mulai then
    raise exception 'Tanggal berlaku sampai tidak boleh lebih awal dari berlaku mulai.' using errcode = 'P0001';
  end if;

  -- Hari harus aktif
  if not exists (
    select 1 from public.school_days sd
     where sd.institution_id = p_inst_id
       and sd.day_of_week = p_day_of_week
       and sd.is_active = true
  ) then
    raise exception 'Hari % bukan hari belajar aktif.', public.jadwal_day_name(p_day_of_week) using errcode = 'P0001';
  end if;

  -- Seluruh nomor jam pada rentang [jam_mulai, jam_selesai] wajib terdaftar aktif (bukan istirahat)
  v_expected_jam := (p_jam_selesai - p_jam_mulai + 1)::int;
  select count(distinct lp.jam_ke)::int
    into v_found_jam
    from public.lesson_periods lp
   where lp.institution_id = p_inst_id
     and lp.day_of_week = p_day_of_week
     and lp.is_active = true
     and lp.is_break = false
     and lp.jam_ke between p_jam_mulai and p_jam_selesai;

  if v_found_jam <> v_expected_jam then
    raise exception 'Jam ke %–% pada hari % belum seluruhnya terdaftar sebagai jam pelajaran aktif.',
      p_jam_mulai, p_jam_selesai, public.jadwal_day_name(p_day_of_week)
      using errcode = 'P0001';
  end if;

  -- Cek bentrok KELAS
  select cs.schedule_id, cs.jam_mulai, cs.jam_selesai, s.nama as subject_nama,
         coalesce(sp.full_name, u.username) as teacher_name
    into v_conflict
    from public.class_schedules cs
    join public.teaching_assignments ta
      on ta.institution_id = cs.institution_id
     and ta.assignment_id = cs.assignment_id
    join public.subjects s
      on s.institution_id = ta.institution_id
     and s.subject_id = ta.subject_id
    join public.users u
      on u.institution_id = ta.institution_id
     and u.user_id = ta.teacher_user_id
    left join public.staff_profiles sp
      on sp.institution_id = ta.institution_id
     and sp.user_id = ta.teacher_user_id
   where cs.institution_id = p_inst_id
     and cs.academic_year_id = p_ay_id
     and cs.day_of_week = p_day_of_week
     and cs.is_active = true
     and cs.schedule_id <> coalesce(p_exclude_schedule_id, '')
     and ta.class_id = p_class_id
     and int4range(cs.jam_mulai, cs.jam_selesai, '[]') && int4range(p_jam_mulai, p_jam_selesai, '[]')
     and daterange(cs.berlaku_mulai, cs.berlaku_sampai, '[]') && daterange(p_berlaku_mulai, p_berlaku_sampai, '[]')
   limit 1;

  if found then
    raise exception 'Jadwal bentrok (kelas): sudah ada % (%) pada hari % jam %–% dalam masa berlaku yang beririsan.',
      v_conflict.subject_nama, v_conflict.teacher_name, public.jadwal_day_name(p_day_of_week),
      v_conflict.jam_mulai, v_conflict.jam_selesai
      using errcode = 'P0001';
  end if;

  -- Cek bentrok GURU
  select cs.schedule_id, cs.jam_mulai, cs.jam_selesai, c.nama_kelas, s.nama as subject_nama
    into v_conflict
    from public.class_schedules cs
    join public.teaching_assignments ta
      on ta.institution_id = cs.institution_id
     and ta.assignment_id = cs.assignment_id
    join public.classes c
      on c.institution_id = ta.institution_id
     and c.class_id = ta.class_id
    join public.subjects s
      on s.institution_id = ta.institution_id
     and s.subject_id = ta.subject_id
   where cs.institution_id = p_inst_id
     and cs.academic_year_id = p_ay_id
     and cs.day_of_week = p_day_of_week
     and cs.is_active = true
     and cs.schedule_id <> coalesce(p_exclude_schedule_id, '')
     and ta.teacher_user_id = p_teacher_user_id
     and int4range(cs.jam_mulai, cs.jam_selesai, '[]') && int4range(p_jam_mulai, p_jam_selesai, '[]')
     and daterange(cs.berlaku_mulai, cs.berlaku_sampai, '[]') && daterange(p_berlaku_mulai, p_berlaku_sampai, '[]')
   limit 1;

  if found then
    raise exception 'Jadwal bentrok (guru): guru sudah mengajar % di kelas % pada hari % jam %–% dalam masa berlaku yang beririsan.',
      v_conflict.subject_nama, v_conflict.nama_kelas, public.jadwal_day_name(p_day_of_week),
      v_conflict.jam_mulai, v_conflict.jam_selesai
      using errcode = 'P0001';
  end if;
end;
$function$;

revoke execute on function public.validate_schedule_slot_and_conflicts(text, text, smallint, smallint, smallint, text, text, date, date, text) from public, anon, authenticated;
grant execute on function public.validate_schedule_slot_and_conflicts(text, text, smallint, smallint, smallint, text, text, date, date, text) to service_role;

-- Hitung puncak total jam per minggu pada masa berlaku yang beririsan
-- (agar jadwal yang sudah diakhiri & diganti tidak dihitung ganda).
create or replace function public.compute_schedule_weekly_jam_warning(
  p_inst_id text,
  p_assignment_id text,
  p_berlaku_mulai date,
  p_berlaku_sampai date
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_limit smallint;
  v_peak_jam int := 0;
  v_warnings jsonb := '[]'::jsonb;
begin
  select ta.jam_per_minggu
    into v_limit
    from public.teaching_assignments ta
   where ta.institution_id = p_inst_id
     and ta.assignment_id = p_assignment_id;

  with relevant as (
    select
      cs.berlaku_mulai,
      cs.berlaku_sampai,
      (cs.jam_selesai - cs.jam_mulai + 1)::int as jp
    from public.class_schedules cs
    where cs.institution_id = p_inst_id
      and cs.assignment_id = p_assignment_id
      and cs.is_active = true
      and daterange(cs.berlaku_mulai, cs.berlaku_sampai, '[]')
          && daterange(p_berlaku_mulai, p_berlaku_sampai, '[]')
  ),
  points as (
    select distinct greatest(r.berlaku_mulai, p_berlaku_mulai) as d
    from relevant r
  )
  select coalesce(max(sub.total_jp), 0)::int
    into v_peak_jam
    from (
      select p.d, sum(r.jp)::int as total_jp
      from points p
      join relevant r
        on p.d >= r.berlaku_mulai
       and (r.berlaku_sampai is null or p.d <= r.berlaku_sampai)
      group by p.d
    ) sub;

  if v_limit is not null and v_peak_jam > v_limit then
    v_warnings := jsonb_build_array(
      format(
        'Peringatan: total jam terjadwal (%s jam/minggu) melebihi alokasi pembagian mengajar (%s jam/minggu).',
        v_peak_jam, v_limit
      )
    );
  end if;

  return jsonb_build_object(
    'total_jam_minggu', v_peak_jam,
    'jam_per_minggu', v_limit,
    'warnings', v_warnings
  );
end;
$function$;

revoke execute on function public.compute_schedule_weekly_jam_warning(text, text, date, date) from public, anon, authenticated;
grant execute on function public.compute_schedule_weekly_jam_warning(text, text, date, date) to service_role;

-- -----------------------------------------------------------------------------
-- 6. RPC: Hari Belajar (school_days)
--    Baca: semua peran terkait jadwal. Simpan: khusus SERVER.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_school_days(
  p_inst_id text,
  p_actor_user_id text
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_result jsonb;
begin
  perform public.assert_data_induk_role(
    p_inst_id, p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'BK', 'GURU_PIKET', 'WALI_KELAS', 'GURU_MAPEL']
  );

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'day_of_week', d.dow,
        'day_name', public.jadwal_day_name(d.dow),
        'school_day_id', sd.school_day_id,
        'is_active', coalesce(sd.is_active, false),
        'updated_at', sd.updated_at
      )
      order by d.dow asc
    ),
    '[]'::jsonb
  )
    into v_result
    from generate_series(1, 7) as g(n)
    cross join lateral (select g.n::smallint as dow) d
    left join public.school_days sd
      on sd.institution_id = p_inst_id
     and sd.day_of_week = d.dow;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_school_days(text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_school_days(text, text) to service_role;

create or replace function public.rpc_save_school_days(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_days jsonb
) returns jsonb
language plpgsql
as $function$
declare
  v_item jsonb;
  v_dow_raw text;
  v_dow smallint;
  v_active boolean;
  v_seen smallint[] := '{}'::smallint[];
  v_saved int := 0;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) = 0 then
    raise exception 'Daftar hari belajar wajib diisi.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('sd_inst:' || p_inst_id));

  for v_item in select * from jsonb_array_elements(p_days)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Format item hari belajar tidak valid.' using errcode = 'P0001';
    end if;

    v_dow_raw := btrim(coalesce(v_item->>'day_of_week', ''));
    if v_dow_raw !~ '^[1-7]$' then
      raise exception 'day_of_week harus bilangan bulat 1 (Senin) sampai 7 (Minggu).' using errcode = 'P0001';
    end if;
    v_dow := v_dow_raw::smallint;

    if v_dow = any(v_seen) then
      raise exception 'Hari % tidak boleh duplikat dalam satu kiriman.', public.jadwal_day_name(v_dow) using errcode = 'P0001';
    end if;
    v_seen := array_append(v_seen, v_dow);

    if jsonb_typeof(v_item->'is_active') <> 'boolean' then
      raise exception 'is_active untuk hari % harus bernilai boolean (true/false).', public.jadwal_day_name(v_dow) using errcode = 'P0001';
    end if;
    v_active := (v_item->>'is_active')::boolean;

    insert into public.school_days (
      school_day_id, institution_id, day_of_week, is_active, created_at, updated_at
    ) values (
      'SDY-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
      p_inst_id, v_dow, v_active, v_now, v_now
    )
    on conflict (institution_id, day_of_week)
    do update set
      is_active = excluded.is_active,
      updated_at = v_now;

    v_saved := v_saved + 1;
  end loop;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'SAVE_SCHOOL_DAYS', p_inst_id,
    json_build_object('count', v_saved, 'days', p_days)::text,
    v_now
  );

  return jsonb_build_object('saved_count', v_saved, 'days', public.rpc_get_school_days(p_inst_id, p_actor_user_id));
end;
$function$;

revoke execute on function public.rpc_save_school_days(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.rpc_save_school_days(text, text, text, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 7. RPC: Hari Libur (school_holidays)
--    Baca: semua peran terkait jadwal. Simpan/Batalkan: khusus SERVER.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_school_holidays(
  p_inst_id text,
  p_actor_user_id text,
  p_tanggal_mulai date default null,
  p_tanggal_selesai date default null,
  p_include_inactive boolean default false
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_result jsonb;
begin
  perform public.assert_data_induk_role(
    p_inst_id, p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'BK', 'GURU_PIKET', 'WALI_KELAS', 'GURU_MAPEL']
  );

  if p_tanggal_mulai is not null and p_tanggal_selesai is not null and p_tanggal_selesai < p_tanggal_mulai then
    raise exception 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.tanggal_mulai asc, t.tanggal_selesai asc), '[]'::jsonb)
    into v_result
    from (
      select
        h.holiday_id,
        h.tanggal_mulai,
        h.tanggal_selesai,
        h.keterangan,
        h.is_active,
        h.created_at,
        h.updated_at
      from public.school_holidays h
      where h.institution_id = p_inst_id
        and (coalesce(p_include_inactive, false) or h.is_active = true)
        and (p_tanggal_selesai is null or h.tanggal_mulai <= p_tanggal_selesai)
        and (p_tanggal_mulai is null or h.tanggal_selesai >= p_tanggal_mulai)
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_school_holidays(text, text, date, date, boolean) from public, anon, authenticated;
grant execute on function public.rpc_get_school_holidays(text, text, date, date, boolean) to service_role;

create or replace function public.rpc_save_school_holiday(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_holiday_id text,
  p_tanggal_mulai date,
  p_tanggal_selesai date,
  p_keterangan text,
  p_is_active boolean default true
) returns jsonb
language plpgsql
as $function$
declare
  v_id text;
  v_selesai date := coalesce(p_tanggal_selesai, p_tanggal_mulai);
  v_ket text := btrim(coalesce(p_keterangan, ''));
  v_active boolean := coalesce(p_is_active, true);
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if p_tanggal_mulai is null then
    raise exception 'Tanggal mulai libur wajib diisi.' using errcode = 'P0001';
  end if;
  if v_selesai < p_tanggal_mulai then
    raise exception 'Tanggal selesai libur tidak boleh lebih awal dari tanggal mulai.' using errcode = 'P0001';
  end if;
  if v_ket = '' then
    raise exception 'Keterangan hari libur wajib diisi.' using errcode = 'P0001';
  end if;

  if p_holiday_id is null or btrim(p_holiday_id) = '' then
    v_id := 'HLD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.school_holidays (
      holiday_id, institution_id, tanggal_mulai, tanggal_selesai, keterangan, is_active, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_tanggal_mulai, v_selesai, v_ket, v_active, v_now, v_now
    );
    v_action := 'CREATE_SCHOOL_HOLIDAY';
  else
    v_id := btrim(p_holiday_id);
    update public.school_holidays
       set tanggal_mulai = p_tanggal_mulai,
           tanggal_selesai = v_selesai,
           keterangan = v_ket,
           is_active = v_active,
           updated_at = v_now
     where institution_id = p_inst_id
       and holiday_id = v_id;
    if not found then
      raise exception 'Data hari libur tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    v_action := 'UPDATE_SCHOOL_HOLIDAY';
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object(
      'tanggal_mulai', p_tanggal_mulai,
      'tanggal_selesai', v_selesai,
      'keterangan', v_ket,
      'is_active', v_active
    )::text,
    v_now
  );

  return jsonb_build_object('holiday_id', v_id, 'action', v_action);
end;
$function$;

revoke execute on function public.rpc_save_school_holiday(text, text, text, text, date, date, text, boolean) from public, anon, authenticated;
grant execute on function public.rpc_save_school_holiday(text, text, text, text, date, date, text, boolean) to service_role;

create or replace function public.rpc_cancel_school_holiday(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_holiday_id text
) returns jsonb
language plpgsql
as $function$
declare
  v_id text := btrim(coalesce(p_holiday_id, ''));
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_id = '' then
    raise exception 'ID hari libur wajib diisi.' using errcode = 'P0001';
  end if;

  update public.school_holidays
     set is_active = false,
         updated_at = v_now
   where institution_id = p_inst_id
     and holiday_id = v_id;

  if not found then
    raise exception 'Data hari libur tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'CANCEL_SCHOOL_HOLIDAY', v_id,
    json_build_object('is_active', false)::text,
    v_now
  );

  return jsonb_build_object('holiday_id', v_id, 'is_active', false);
end;
$function$;

revoke execute on function public.rpc_cancel_school_holiday(text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_cancel_school_holiday(text, text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 8. RPC: Jam Pelajaran & Istirahat (lesson_periods)
--    Baca: semua peran terkait jadwal. Simpan/Batalkan: khusus SERVER.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_lesson_periods(
  p_inst_id text,
  p_actor_user_id text,
  p_day_of_week smallint default null,
  p_include_inactive boolean default false
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_result jsonb;
begin
  perform public.assert_data_induk_role(
    p_inst_id, p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'BK', 'GURU_PIKET', 'WALI_KELAS', 'GURU_MAPEL']
  );

  if p_day_of_week is not null and p_day_of_week not between 1 and 7 then
    raise exception 'Hari harus bernilai 1 (Senin) sampai 7 (Minggu).' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.day_of_week asc, t.waktu_mulai asc), '[]'::jsonb)
    into v_result
    from (
      select
        lp.lesson_period_id,
        lp.day_of_week,
        public.jadwal_day_name(lp.day_of_week) as day_name,
        lp.is_break,
        lp.jam_ke,
        lp.label,
        lp.waktu_mulai,
        lp.waktu_selesai,
        lp.is_active,
        lp.created_at,
        lp.updated_at
      from public.lesson_periods lp
      where lp.institution_id = p_inst_id
        and (p_day_of_week is null or lp.day_of_week = p_day_of_week)
        and (coalesce(p_include_inactive, false) or lp.is_active = true)
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_lesson_periods(text, text, smallint, boolean) from public, anon, authenticated;
grant execute on function public.rpc_get_lesson_periods(text, text, smallint, boolean) to service_role;

create or replace function public.rpc_save_lesson_period(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_lesson_period_id text,
  p_day_of_week smallint,
  p_is_break boolean,
  p_jam_ke smallint,
  p_label text,
  p_waktu_mulai time,
  p_waktu_selesai time,
  p_is_active boolean default true
) returns jsonb
language plpgsql
as $function$
declare
  v_id text;
  v_is_break boolean := coalesce(p_is_break, false);
  v_jam smallint := case when coalesce(p_is_break, false) then null else p_jam_ke end;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
  v_active boolean := coalesce(p_is_active, true);
  v_old_day smallint;
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if p_day_of_week is null or p_day_of_week not between 1 and 7 then
    raise exception 'Hari harus bernilai 1 (Senin) sampai 7 (Minggu).' using errcode = 'P0001';
  end if;
  if p_waktu_mulai is null or p_waktu_selesai is null or p_waktu_selesai <= p_waktu_mulai then
    raise exception 'Waktu selesai harus lebih besar dari waktu mulai.' using errcode = 'P0001';
  end if;

  if v_is_break then
    v_jam := null;
    if v_label is null then
      v_label := 'Istirahat';
    end if;
  else
    if v_jam is null or v_jam not between 1 and 20 then
      raise exception 'Nomor jam pelajaran wajib diisi (1–20).' using errcode = 'P0001';
    end if;
  end if;

  if p_lesson_period_id is null or btrim(p_lesson_period_id) = '' then
    v_id := 'LPR-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    perform pg_advisory_xact_lock(hashtext('lp_day:' || p_inst_id || ':' || p_day_of_week::text));
    v_action := 'CREATE_LESSON_PERIOD';
  else
    v_id := btrim(p_lesson_period_id);
    select lp.day_of_week
      into v_old_day
      from public.lesson_periods lp
     where lp.institution_id = p_inst_id
       and lp.lesson_period_id = v_id
       for update;

    if not found then
      raise exception 'Jam pelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;

    -- Lock berurutan untuk mencegah deadlock jika berpindah hari
    perform pg_advisory_xact_lock(hashtext('lp_day:' || p_inst_id || ':' || least(v_old_day, p_day_of_week)::text));
    if v_old_day <> p_day_of_week then
      perform pg_advisory_xact_lock(hashtext('lp_day:' || p_inst_id || ':' || greatest(v_old_day, p_day_of_week)::text));
    end if;
    v_action := 'UPDATE_LESSON_PERIOD';
  end if;

  if v_active then
    -- Cegah waktu tumpang tindih (setengah terbuka [mulai, selesai), sehingga 07:45 bersebelahan diperbolehkan)
    if exists (
      select 1 from public.lesson_periods lp
       where lp.institution_id = p_inst_id
         and lp.day_of_week = p_day_of_week
         and lp.is_active = true
         and lp.lesson_period_id <> v_id
         and lp.waktu_mulai < p_waktu_selesai
         and lp.waktu_selesai > p_waktu_mulai
    ) then
      raise exception 'Waktu %–% pada hari % tumpang tindih dengan jam pelajaran/istirahat lain.',
        to_char(p_waktu_mulai, 'HH24:MI'), to_char(p_waktu_selesai, 'HH24:MI'),
        public.jadwal_day_name(p_day_of_week)
        using errcode = 'P0001';
    end if;

    if not v_is_break then
      -- Nomor jam aktif unik per hari
      if exists (
        select 1 from public.lesson_periods lp
         where lp.institution_id = p_inst_id
           and lp.day_of_week = p_day_of_week
           and lp.is_active = true
           and lp.is_break = false
           and lp.jam_ke = v_jam
           and lp.lesson_period_id <> v_id
      ) then
        raise exception 'Jam ke-% pada hari % sudah terdaftar aktif.',
          v_jam, public.jadwal_day_name(p_day_of_week)
          using errcode = 'P0001';
      end if;

      -- Urutan nomor jam harus konsisten dengan urutan waktu
      if exists (
        select 1 from public.lesson_periods lp
         where lp.institution_id = p_inst_id
           and lp.day_of_week = p_day_of_week
           and lp.is_active = true
           and lp.is_break = false
           and lp.lesson_period_id <> v_id
           and (
             (lp.jam_ke < v_jam and lp.waktu_selesai > p_waktu_mulai)
             or (lp.jam_ke > v_jam and lp.waktu_mulai < p_waktu_selesai)
           )
      ) then
        raise exception 'Urutan waktu jam ke-% pada hari % harus selaras dengan nomor jam lainnya.',
          v_jam, public.jadwal_day_name(p_day_of_week)
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  if v_action = 'CREATE_LESSON_PERIOD' then
    insert into public.lesson_periods (
      lesson_period_id, institution_id, day_of_week, is_break, jam_ke, label,
      waktu_mulai, waktu_selesai, is_active, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_day_of_week, v_is_break, v_jam, v_label,
      p_waktu_mulai, p_waktu_selesai, v_active, v_now, v_now
    );
  else
    update public.lesson_periods
       set day_of_week = p_day_of_week,
           is_break = v_is_break,
           jam_ke = v_jam,
           label = v_label,
           waktu_mulai = p_waktu_mulai,
           waktu_selesai = p_waktu_selesai,
           is_active = v_active,
           updated_at = v_now
     where institution_id = p_inst_id
       and lesson_period_id = v_id;
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object(
      'day_of_week', p_day_of_week,
      'is_break', v_is_break,
      'jam_ke', v_jam,
      'label', v_label,
      'waktu_mulai', to_char(p_waktu_mulai, 'HH24:MI'),
      'waktu_selesai', to_char(p_waktu_selesai, 'HH24:MI'),
      'is_active', v_active
    )::text,
    v_now
  );

  return jsonb_build_object('lesson_period_id', v_id, 'action', v_action);
end;
$function$;

revoke execute on function public.rpc_save_lesson_period(text, text, text, text, smallint, boolean, smallint, text, time, time, boolean) from public, anon, authenticated;
grant execute on function public.rpc_save_lesson_period(text, text, text, text, smallint, boolean, smallint, text, time, time, boolean) to service_role;

create or replace function public.rpc_cancel_lesson_period(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_lesson_period_id text
) returns jsonb
language plpgsql
as $function$
declare
  v_id text := btrim(coalesce(p_lesson_period_id, ''));
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_id = '' then
    raise exception 'ID jam pelajaran wajib diisi.' using errcode = 'P0001';
  end if;

  update public.lesson_periods
     set is_active = false,
         updated_at = v_now
   where institution_id = p_inst_id
     and lesson_period_id = v_id;

  if not found then
    raise exception 'Jam pelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'CANCEL_LESSON_PERIOD', v_id,
    json_build_object('is_active', false)::text,
    v_now
  );

  return jsonb_build_object('lesson_period_id', v_id, 'is_active', false);
end;
$function$;

revoke execute on function public.rpc_cancel_lesson_period(text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_cancel_lesson_period(text, text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 9. RPC: Baca Jadwal Pelajaran (dengan penanda bentrok akibat ganti guru)
--    Hak lihat (multi-peran digabung):
--      - SERVER, BK, GURU_PIKET, WAKA_KURIKULUM, KEPALA_SEKOLAH: semua kelas
--      - WALI_KELAS: kelas yang diwalikannya
--      - GURU_MAPEL: jadwalnya sendiri (live dari teaching_assignments)
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_schedules(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_class_id text default null,
  p_teacher_user_id text default null,
  p_day_of_week smallint default null,
  p_effective_on date default null,
  p_include_inactive boolean default false
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_all boolean;
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_cls_id text := nullif(btrim(coalesce(p_class_id, '')), '');
  v_tch_id text := nullif(btrim(coalesce(p_teacher_user_id, '')), '');
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id, p_actor_user_id,
    array['SERVER', 'BK', 'GURU_PIKET', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );
  v_is_all := (v_roles && array['SERVER', 'BK', 'GURU_PIKET', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH']);

  if v_ay_id = '' then
    raise exception 'Semester wajib diisi.' using errcode = 'P0001';
  end if;
  if p_day_of_week is not null and p_day_of_week not between 1 and 7 then
    raise exception 'Hari harus bernilai 1 (Senin) sampai 7 (Minggu).' using errcode = 'P0001';
  end if;

  with base as (
    select
      cs.schedule_id,
      cs.academic_year_id,
      ay.nama as nama_tahun_ajaran,
      ay.semester,
      cs.day_of_week,
      public.jadwal_day_name(cs.day_of_week) as day_name,
      cs.jam_mulai,
      cs.jam_selesai,
      lp_start.waktu_mulai,
      lp_end.waktu_selesai,
      cs.assignment_id,
      ta.class_id,
      c.nama_kelas,
      c.tingkat,
      c.wali_user_id,
      ta.subject_id,
      s.kode as subject_kode,
      s.nama as subject_nama,
      ta.teacher_user_id,
      coalesce(sp.full_name, u.username) as teacher_name,
      ta.jam_per_minggu,
      ta.is_active as assignment_is_active,
      cs.berlaku_mulai,
      cs.berlaku_sampai,
      cs.is_active,
      cs.created_at,
      cs.updated_at
    from public.class_schedules cs
    join public.academic_years ay
      on ay.institution_id = cs.institution_id
     and ay.academic_year_id = cs.academic_year_id
    join public.teaching_assignments ta
      on ta.institution_id = cs.institution_id
     and ta.assignment_id = cs.assignment_id
    join public.classes c
      on c.institution_id = ta.institution_id
     and c.class_id = ta.class_id
    join public.subjects s
      on s.institution_id = ta.institution_id
     and s.subject_id = ta.subject_id
    join public.users u
      on u.institution_id = ta.institution_id
     and u.user_id = ta.teacher_user_id
    left join public.staff_profiles sp
      on sp.institution_id = ta.institution_id
     and sp.user_id = ta.teacher_user_id
    left join public.lesson_periods lp_start
      on lp_start.institution_id = cs.institution_id
     and lp_start.day_of_week = cs.day_of_week
     and lp_start.is_active = true
     and lp_start.is_break = false
     and lp_start.jam_ke = cs.jam_mulai
    left join public.lesson_periods lp_end
      on lp_end.institution_id = cs.institution_id
     and lp_end.day_of_week = cs.day_of_week
     and lp_end.is_active = true
     and lp_end.is_break = false
     and lp_end.jam_ke = cs.jam_selesai
    where cs.institution_id = p_inst_id
      and cs.academic_year_id = v_ay_id
  ),
  conflicts as (
    select
      b.schedule_id,
      array_remove(array[
        case when bool_or(o.schedule_id is not null and o.class_id = b.class_id) then 'KELAS' else null end,
        case when bool_or(o.schedule_id is not null and o.teacher_user_id = b.teacher_user_id) then 'GURU' else null end
      ], null) as conflict_types,
      coalesce(jsonb_agg(
        jsonb_build_object(
          'schedule_id', o.schedule_id,
          'reason', case
            when o.class_id = b.class_id and o.teacher_user_id = b.teacher_user_id then 'KELAS_DAN_GURU'
            when o.class_id = b.class_id then 'KELAS'
            else 'GURU'
          end,
          'jam_mulai', o.jam_mulai,
          'jam_selesai', o.jam_selesai,
          'nama_kelas', case when v_is_all or o.teacher_user_id = p_actor_user_id or o.wali_user_id = p_actor_user_id then o.nama_kelas else null end,
          'subject_nama', case when v_is_all or o.teacher_user_id = p_actor_user_id or o.wali_user_id = p_actor_user_id then o.subject_nama else null end,
          'teacher_name', case when v_is_all or o.teacher_user_id = p_actor_user_id or o.wali_user_id = p_actor_user_id then o.teacher_name else null end
        ) order by o.jam_mulai asc
      ) filter (where o.schedule_id is not null), '[]'::jsonb) as conflict_details
    from base b
    left join base o
      on b.is_active = true
     and o.is_active = true
     and o.schedule_id <> b.schedule_id
     and o.day_of_week = b.day_of_week
     and (o.class_id = b.class_id or o.teacher_user_id = b.teacher_user_id)
     and int4range(o.jam_mulai, o.jam_selesai, '[]') && int4range(b.jam_mulai, b.jam_selesai, '[]')
     and daterange(o.berlaku_mulai, o.berlaku_sampai, '[]') && daterange(b.berlaku_mulai, b.berlaku_sampai, '[]')
    group by b.schedule_id, b.class_id, b.teacher_user_id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'schedule_id', b.schedule_id,
        'academic_year_id', b.academic_year_id,
        'nama_tahun_ajaran', b.nama_tahun_ajaran,
        'semester', b.semester,
        'day_of_week', b.day_of_week,
        'day_name', b.day_name,
        'jam_mulai', b.jam_mulai,
        'jam_selesai', b.jam_selesai,
        'waktu_mulai', b.waktu_mulai,
        'waktu_selesai', b.waktu_selesai,
        'assignment_id', b.assignment_id,
        'assignment_is_active', b.assignment_is_active,
        'class_id', b.class_id,
        'nama_kelas', b.nama_kelas,
        'tingkat', b.tingkat,
        'subject_id', b.subject_id,
        'subject_kode', b.subject_kode,
        'subject_nama', b.subject_nama,
        'teacher_user_id', b.teacher_user_id,
        'teacher_name', b.teacher_name,
        'jam_per_minggu', b.jam_per_minggu,
        'berlaku_mulai', b.berlaku_mulai,
        'berlaku_sampai', b.berlaku_sampai,
        'is_active', b.is_active,
        'has_conflict', (array_length(cf.conflict_types, 1) is not null),
        'conflict_types', to_jsonb(cf.conflict_types),
        'conflict_details', cf.conflict_details,
        'created_at', b.created_at,
        'updated_at', b.updated_at
      )
      order by b.day_of_week asc, b.jam_mulai asc, b.tingkat asc, b.nama_kelas asc, b.berlaku_mulai desc
    ),
    '[]'::jsonb
  )
    into v_result
    from base b
    join conflicts cf on cf.schedule_id = b.schedule_id
   where (coalesce(p_include_inactive, false) or b.is_active = true)
     and (v_cls_id is null or b.class_id = v_cls_id)
     and (v_tch_id is null or b.teacher_user_id = v_tch_id)
     and (p_day_of_week is null or b.day_of_week = p_day_of_week)
     and (p_effective_on is null or (b.berlaku_mulai <= p_effective_on and (b.berlaku_sampai is null or b.berlaku_sampai >= p_effective_on)))
     and (
       v_is_all
       or ((v_roles && array['GURU_MAPEL']) and b.teacher_user_id = p_actor_user_id)
       or ((v_roles && array['WALI_KELAS']) and b.wali_user_id = p_actor_user_id)
     );

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_schedules(text, text, text, text, text, smallint, date, boolean) from public, anon, authenticated;
grant execute on function public.rpc_get_schedules(text, text, text, text, text, smallint, date, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- 10. RPC: Simpan Jadwal Baru, Akhiri Jadwal, Batalkan Jadwal, Ganti Jadwal Tengah Semester
--     Hak tulis: SERVER dan WAKA_KURIKULUM.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_save_schedule(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_day_of_week smallint,
  p_jam_mulai smallint,
  p_jam_selesai smallint,
  p_assignment_id text,
  p_berlaku_mulai date,
  p_berlaku_sampai date default null
) returns jsonb
language plpgsql
as $function$
declare
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_asg_id text := btrim(coalesce(p_assignment_id, ''));
  v_ta record;
  v_id text;
  v_jam_info jsonb;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WAKA_KURIKULUM']);

  if v_ay_id = '' or v_asg_id = '' then
    raise exception 'Semester dan pembagian mengajar wajib dipilih.' using errcode = 'P0001';
  end if;
  if p_day_of_week is null or p_day_of_week not between 1 and 7 then
    raise exception 'Hari harus bernilai 1 (Senin) sampai 7 (Minggu).' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.academic_years ay
     where ay.institution_id = p_inst_id
       and ay.academic_year_id = v_ay_id
  ) then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select ta.assignment_id, ta.academic_year_id, ta.class_id, ta.subject_id,
         ta.teacher_user_id, ta.is_active
    into v_ta
    from public.teaching_assignments ta
   where ta.institution_id = p_inst_id
     and ta.assignment_id = v_asg_id;

  if not found then
    raise exception 'Pembagian mengajar tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;
  if not v_ta.is_active then
    raise exception 'Jadwal hanya boleh dibuat dari pembagian mengajar yang aktif.' using errcode = 'P0001';
  end if;
  if v_ta.academic_year_id <> v_ay_id then
    raise exception 'Pembagian mengajar tidak berasal dari semester yang dipilih.' using errcode = 'P0001';
  end if;

  -- Advisory lock per (lembaga, semester, hari) agar tidak deadlock & bebas race condition bentrok
  perform pg_advisory_xact_lock(hashtext('sch:' || p_inst_id || ':' || v_ay_id || ':' || p_day_of_week::text));

  perform public.validate_schedule_slot_and_conflicts(
    p_inst_id, v_ay_id, p_day_of_week, p_jam_mulai, p_jam_selesai,
    v_ta.class_id, v_ta.teacher_user_id, p_berlaku_mulai, p_berlaku_sampai, null
  );

  v_id := 'SCH-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
  insert into public.class_schedules (
    schedule_id, institution_id, academic_year_id, day_of_week,
    jam_mulai, jam_selesai, assignment_id, berlaku_mulai, berlaku_sampai,
    is_active, created_at, updated_at
  ) values (
    v_id, p_inst_id, v_ay_id, p_day_of_week,
    p_jam_mulai, p_jam_selesai, v_asg_id, p_berlaku_mulai, p_berlaku_sampai,
    true, v_now, v_now
  );

  v_jam_info := public.compute_schedule_weekly_jam_warning(p_inst_id, v_asg_id, p_berlaku_mulai, p_berlaku_sampai);

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'CREATE_SCHEDULE', v_id,
    json_build_object(
      'academic_year_id', v_ay_id,
      'assignment_id', v_asg_id,
      'day_of_week', p_day_of_week,
      'jam_mulai', p_jam_mulai,
      'jam_selesai', p_jam_selesai,
      'berlaku_mulai', p_berlaku_mulai,
      'berlaku_sampai', p_berlaku_sampai,
      'total_jam_minggu', v_jam_info->'total_jam_minggu'
    )::text,
    v_now
  );

  return jsonb_build_object(
    'schedule_id', v_id,
    'action', 'CREATE_SCHEDULE',
    'total_jam_minggu', v_jam_info->'total_jam_minggu',
    'jam_per_minggu', v_jam_info->'jam_per_minggu',
    'warnings', v_jam_info->'warnings'
  );
end;
$function$;

revoke execute on function public.rpc_save_schedule(text, text, text, text, smallint, smallint, smallint, text, date, date) from public, anon, authenticated;
grant execute on function public.rpc_save_schedule(text, text, text, text, smallint, smallint, smallint, text, date, date) to service_role;

create or replace function public.rpc_end_schedule(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_schedule_id text,
  p_berlaku_sampai date
) returns jsonb
language plpgsql
as $function$
declare
  v_id text := btrim(coalesce(p_schedule_id, ''));
  v_old record;
  v_is_extending boolean := false;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WAKA_KURIKULUM']);

  if v_id = '' or p_berlaku_sampai is null then
    raise exception 'ID jadwal dan tanggal berakhir wajib diisi.' using errcode = 'P0001';
  end if;

  select cs.schedule_id, cs.academic_year_id, cs.day_of_week, cs.jam_mulai, cs.jam_selesai,
         cs.berlaku_mulai, cs.berlaku_sampai, cs.is_active,
         ta.class_id, ta.teacher_user_id
    into v_old
    from public.class_schedules cs
    join public.teaching_assignments ta
      on ta.institution_id = cs.institution_id
     and ta.assignment_id = cs.assignment_id
   where cs.institution_id = p_inst_id
     and cs.schedule_id = v_id
     for update of cs;

  if not found then
    raise exception 'Jadwal tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;
  if not v_old.is_active then
    raise exception 'Jadwal yang sudah dibatalkan tidak dapat diubah.' using errcode = 'P0001';
  end if;
  if p_berlaku_sampai < v_old.berlaku_mulai then
    raise exception 'Tanggal berakhir (%) tidak boleh lebih awal dari berlaku mulai (%).',
      p_berlaku_sampai, v_old.berlaku_mulai
      using errcode = 'P0001';
  end if;

  -- Jika memperpanjang masa berlaku, cek ulang bentrok di bawah advisory lock
  v_is_extending := (v_old.berlaku_sampai is not null and p_berlaku_sampai > v_old.berlaku_sampai);
  if v_is_extending then
    perform pg_advisory_xact_lock(hashtext('sch:' || p_inst_id || ':' || v_old.academic_year_id || ':' || v_old.day_of_week::text));
    perform public.validate_schedule_slot_and_conflicts(
      p_inst_id, v_old.academic_year_id, v_old.day_of_week, v_old.jam_mulai, v_old.jam_selesai,
      v_old.class_id, v_old.teacher_user_id, v_old.berlaku_mulai, p_berlaku_sampai, v_old.schedule_id
    );
  end if;

  update public.class_schedules
     set berlaku_sampai = p_berlaku_sampai,
         updated_at = v_now
   where institution_id = p_inst_id
     and schedule_id = v_old.schedule_id;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'END_SCHEDULE', v_old.schedule_id,
    json_build_object(
      'old_berlaku_sampai', v_old.berlaku_sampai,
      'new_berlaku_sampai', p_berlaku_sampai
    )::text,
    v_now
  );

  return jsonb_build_object('schedule_id', v_old.schedule_id, 'berlaku_sampai', p_berlaku_sampai);
end;
$function$;

revoke execute on function public.rpc_end_schedule(text, text, text, text, date) from public, anon, authenticated;
grant execute on function public.rpc_end_schedule(text, text, text, text, date) to service_role;

create or replace function public.rpc_cancel_schedule(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_schedule_id text
) returns jsonb
language plpgsql
as $function$
declare
  v_id text := btrim(coalesce(p_schedule_id, ''));
  v_old record;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WAKA_KURIKULUM']);

  if v_id = '' then
    raise exception 'ID jadwal wajib diisi.' using errcode = 'P0001';
  end if;

  select cs.schedule_id, cs.assignment_id, cs.day_of_week, cs.jam_mulai, cs.jam_selesai, cs.is_active
    into v_old
    from public.class_schedules cs
   where cs.institution_id = p_inst_id
     and cs.schedule_id = v_id
     for update of cs;

  if not found then
    raise exception 'Jadwal tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;
  if not v_old.is_active then
    raise exception 'Jadwal sudah dibatalkan sebelumnya.' using errcode = 'P0001';
  end if;

  update public.class_schedules
     set is_active = false,
         updated_at = v_now
   where institution_id = p_inst_id
     and schedule_id = v_old.schedule_id;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'CANCEL_SCHEDULE', v_old.schedule_id,
    json_build_object(
      'assignment_id', v_old.assignment_id,
      'day_of_week', v_old.day_of_week,
      'jam_mulai', v_old.jam_mulai,
      'jam_selesai', v_old.jam_selesai,
      'is_active', false
    )::text,
    v_now
  );

  return jsonb_build_object('schedule_id', v_old.schedule_id, 'is_active', false);
end;
$function$;

revoke execute on function public.rpc_cancel_schedule(text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_cancel_schedule(text, text, text, text) to service_role;

-- Ganti jadwal di tengah semester secara atomik: akhiri jadwal lama pada (p_tanggal_efektif - 1)
-- lalu buat jadwal baru mulai p_tanggal_efektif tanpa merusak riwayat.
create or replace function public.rpc_replace_schedule(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_old_schedule_id text,
  p_tanggal_efektif date,
  p_day_of_week smallint,
  p_jam_mulai smallint,
  p_jam_selesai smallint,
  p_assignment_id text,
  p_berlaku_sampai date default null
) returns jsonb
language plpgsql
as $function$
declare
  v_old_id text := btrim(coalesce(p_old_schedule_id, ''));
  v_asg_id text := btrim(coalesce(p_assignment_id, ''));
  v_old record;
  v_ta record;
  v_old_end date;
  v_new_id text;
  v_jam_info jsonb;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WAKA_KURIKULUM']);

  if v_old_id = '' or p_tanggal_efektif is null or v_asg_id = '' then
    raise exception 'Jadwal lama, tanggal efektif perubahan, dan pembagian mengajar wajib diisi.' using errcode = 'P0001';
  end if;
  if p_day_of_week is null or p_day_of_week not between 1 and 7 then
    raise exception 'Hari harus bernilai 1 (Senin) sampai 7 (Minggu).' using errcode = 'P0001';
  end if;

  select cs.schedule_id, cs.academic_year_id, cs.day_of_week, cs.berlaku_mulai, cs.berlaku_sampai, cs.is_active
    into v_old
    from public.class_schedules cs
   where cs.institution_id = p_inst_id
     and cs.schedule_id = v_old_id
     for update of cs;

  if not found then
    raise exception 'Jadwal lama tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;
  if not v_old.is_active then
    raise exception 'Jadwal yang sudah dibatalkan tidak dapat diganti.' using errcode = 'P0001';
  end if;
  if p_tanggal_efektif <= v_old.berlaku_mulai then
    raise exception 'Tanggal efektif (%) harus setelah tanggal berlaku mulai jadwal lama (%). Jika jadwal lama belum berlaku, batalkan lalu buat baru.',
      p_tanggal_efektif, v_old.berlaku_mulai
      using errcode = 'P0001';
  end if;
  if v_old.berlaku_sampai is not null and v_old.berlaku_sampai < p_tanggal_efektif then
    raise exception 'Jadwal lama sudah berakhir pada % (sebelum tanggal efektif %).',
      v_old.berlaku_sampai, p_tanggal_efektif
      using errcode = 'P0001';
  end if;

  select ta.assignment_id, ta.academic_year_id, ta.class_id, ta.teacher_user_id, ta.is_active
    into v_ta
    from public.teaching_assignments ta
   where ta.institution_id = p_inst_id
     and ta.assignment_id = v_asg_id;

  if not found then
    raise exception 'Pembagian mengajar tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;
  if not v_ta.is_active then
    raise exception 'Jadwal baru hanya boleh dibuat dari pembagian mengajar yang aktif.' using errcode = 'P0001';
  end if;
  if v_ta.academic_year_id <> v_old.academic_year_id then
    raise exception 'Pembagian mengajar baru harus berasal dari semester yang sama dengan jadwal lama.' using errcode = 'P0001';
  end if;

  -- Lock hari lama & hari baru secara terurut untuk mencegah deadlock
  perform pg_advisory_xact_lock(hashtext('sch:' || p_inst_id || ':' || v_old.academic_year_id || ':' || least(v_old.day_of_week, p_day_of_week)::text));
  if v_old.day_of_week <> p_day_of_week then
    perform pg_advisory_xact_lock(hashtext('sch:' || p_inst_id || ':' || v_old.academic_year_id || ':' || greatest(v_old.day_of_week, p_day_of_week)::text));
  end if;

  perform public.validate_schedule_slot_and_conflicts(
    p_inst_id, v_old.academic_year_id, p_day_of_week, p_jam_mulai, p_jam_selesai,
    v_ta.class_id, v_ta.teacher_user_id, p_tanggal_efektif, p_berlaku_sampai, v_old.schedule_id
  );

  v_old_end := p_tanggal_efektif - 1;
  update public.class_schedules
     set berlaku_sampai = v_old_end,
         updated_at = v_now
   where institution_id = p_inst_id
     and schedule_id = v_old.schedule_id;

  v_new_id := 'SCH-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
  insert into public.class_schedules (
    schedule_id, institution_id, academic_year_id, day_of_week,
    jam_mulai, jam_selesai, assignment_id, berlaku_mulai, berlaku_sampai,
    is_active, created_at, updated_at
  ) values (
    v_new_id, p_inst_id, v_old.academic_year_id, p_day_of_week,
    p_jam_mulai, p_jam_selesai, v_asg_id, p_tanggal_efektif, p_berlaku_sampai,
    true, v_now, v_now
  );

  v_jam_info := public.compute_schedule_weekly_jam_warning(p_inst_id, v_asg_id, p_tanggal_efektif, p_berlaku_sampai);

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'REPLACE_SCHEDULE', v_new_id,
    json_build_object(
      'old_schedule_id', v_old.schedule_id,
      'old_berlaku_sampai', v_old_end,
      'new_schedule_id', v_new_id,
      'tanggal_efektif', p_tanggal_efektif,
      'assignment_id', v_asg_id,
      'day_of_week', p_day_of_week,
      'jam_mulai', p_jam_mulai,
      'jam_selesai', p_jam_selesai,
      'berlaku_sampai', p_berlaku_sampai
    )::text,
    v_now
  );

  return jsonb_build_object(
    'old_schedule_id', v_old.schedule_id,
    'old_berlaku_sampai', v_old_end,
    'new_schedule_id', v_new_id,
    'total_jam_minggu', v_jam_info->'total_jam_minggu',
    'jam_per_minggu', v_jam_info->'jam_per_minggu',
    'warnings', v_jam_info->'warnings'
  );
end;
$function$;

revoke execute on function public.rpc_replace_schedule(text, text, text, text, date, smallint, smallint, smallint, text, date) from public, anon, authenticated;
grant execute on function public.rpc_replace_schedule(text, text, text, text, date, smallint, smallint, smallint, text, date) to service_role;

-- -----------------------------------------------------------------------------
-- 11. RPC: Jadwal Guru pada Satu Tanggal
--     Menampilkan status hari (hari belajar aktif, libur, di dalam periode semester)
--     serta daftar jadwal yang berlaku beserta status sudah/belum diisi jurnal.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_teacher_schedule_on_date(
  p_inst_id text,
  p_actor_user_id text,
  p_tanggal date,
  p_teacher_user_id text default null
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_all boolean;
  v_teacher_id text := nullif(btrim(coalesce(p_teacher_user_id, '')), '');
  v_dow smallint;
  v_is_school_day boolean := false;
  v_holiday_ket text := null;
  v_is_holiday boolean := false;
  v_ay_id text := null;
  v_in_period boolean := false;
  v_schedules jsonb := '[]'::jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id, p_actor_user_id,
    array['SERVER', 'BK', 'GURU_PIKET', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );
  v_is_all := (v_roles && array['SERVER', 'BK', 'GURU_PIKET', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH']);

  if p_tanggal is null then
    raise exception 'Tanggal wajib diisi.' using errcode = 'P0001';
  end if;

  if not v_is_all and v_teacher_id is not null and v_teacher_id <> p_actor_user_id then
    raise exception 'Akses ditolak. Anda hanya dapat melihat jadwal Anda sendiri atau kelas yang Anda walikan.' using errcode = 'P0001';
  end if;

  v_dow := extract(isodow from p_tanggal)::smallint;

  select exists (
    select 1 from public.school_days sd
     where sd.institution_id = p_inst_id
       and sd.day_of_week = v_dow
       and sd.is_active = true
  ) into v_is_school_day;

  select h.keterangan
    into v_holiday_ket
    from public.school_holidays h
   where h.institution_id = p_inst_id
     and h.is_active = true
     and p_tanggal between h.tanggal_mulai and h.tanggal_selesai
   order by h.tanggal_mulai asc
   limit 1;
  v_is_holiday := (v_holiday_ket is not null);

  select sp.academic_year_id
    into v_ay_id
    from public.semester_periods sp
   where sp.institution_id = p_inst_id
     and sp.is_active = true
     and p_tanggal between sp.tanggal_mulai and sp.tanggal_selesai
   limit 1;
  v_in_period := (v_ay_id is not null);

  if v_is_school_day and not v_is_holiday and v_in_period then
    select coalesce(
      jsonb_agg(to_jsonb(t) order by t.jam_mulai asc, t.nama_kelas asc),
      '[]'::jsonb
    )
      into v_schedules
      from (
        select
          cs.schedule_id,
          cs.academic_year_id,
          cs.day_of_week,
          public.jadwal_day_name(cs.day_of_week) as day_name,
          cs.jam_mulai,
          cs.jam_selesai,
          lp_start.waktu_mulai,
          lp_end.waktu_selesai,
          cs.assignment_id,
          ta.class_id,
          c.nama_kelas,
          c.tingkat,
          ta.subject_id,
          s.kode as subject_kode,
          s.nama as subject_nama,
          ta.teacher_user_id,
          coalesce(sp.full_name, u.username) as teacher_name,
          ta.is_active as assignment_is_active,
          exists (
            select 1 from public.teaching_journals j
             where j.institution_id = cs.institution_id
               and j.assignment_id = cs.assignment_id
               and j.tanggal = p_tanggal
               and j.is_active = true
               and int4range(j.jam_mulai, j.jam_selesai, '[]') && int4range(cs.jam_mulai, cs.jam_selesai, '[]')
          ) as has_journal,
          exists (
            select 1
              from public.class_schedules o
              join public.teaching_assignments ota
                on ota.institution_id = o.institution_id
               and ota.assignment_id = o.assignment_id
             where o.institution_id = cs.institution_id
               and o.academic_year_id = cs.academic_year_id
               and o.is_active = true
               and o.schedule_id <> cs.schedule_id
               and o.day_of_week = cs.day_of_week
               and (ota.class_id = ta.class_id or ota.teacher_user_id = ta.teacher_user_id)
               and int4range(o.jam_mulai, o.jam_selesai, '[]') && int4range(cs.jam_mulai, cs.jam_selesai, '[]')
               and o.berlaku_mulai <= p_tanggal
               and (o.berlaku_sampai is null or o.berlaku_sampai >= p_tanggal)
          ) as has_conflict
        from public.class_schedules cs
        join public.teaching_assignments ta
          on ta.institution_id = cs.institution_id
         and ta.assignment_id = cs.assignment_id
        join public.classes c
          on c.institution_id = ta.institution_id
         and c.class_id = ta.class_id
        join public.subjects s
          on s.institution_id = ta.institution_id
         and s.subject_id = ta.subject_id
        join public.users u
          on u.institution_id = ta.institution_id
         and u.user_id = ta.teacher_user_id
        left join public.staff_profiles sp
          on sp.institution_id = ta.institution_id
         and sp.user_id = ta.teacher_user_id
        left join public.lesson_periods lp_start
          on lp_start.institution_id = cs.institution_id
         and lp_start.day_of_week = cs.day_of_week
         and lp_start.is_active = true
         and lp_start.is_break = false
         and lp_start.jam_ke = cs.jam_mulai
        left join public.lesson_periods lp_end
          on lp_end.institution_id = cs.institution_id
         and lp_end.day_of_week = cs.day_of_week
         and lp_end.is_active = true
         and lp_end.is_break = false
         and lp_end.jam_ke = cs.jam_selesai
        where cs.institution_id = p_inst_id
          and cs.academic_year_id = v_ay_id
          and cs.day_of_week = v_dow
          and cs.is_active = true
          and cs.berlaku_mulai <= p_tanggal
          and (cs.berlaku_sampai is null or cs.berlaku_sampai >= p_tanggal)
          and (v_teacher_id is null or ta.teacher_user_id = v_teacher_id)
          and (
            v_is_all
            or ((v_roles && array['GURU_MAPEL']) and ta.teacher_user_id = p_actor_user_id)
            or ((v_roles && array['WALI_KELAS']) and c.wali_user_id = p_actor_user_id)
          )
      ) t;
  end if;

  return jsonb_build_object(
    'tanggal', p_tanggal,
    'day_of_week', v_dow,
    'day_name', public.jadwal_day_name(v_dow),
    'is_school_day', v_is_school_day,
    'is_holiday', v_is_holiday,
    'holiday_keterangan', v_holiday_ket,
    'in_semester_period', v_in_period,
    'academic_year_id', v_ay_id,
    'schedules', v_schedules
  );
end;
$function$;

revoke execute on function public.rpc_get_teacher_schedule_on_date(text, text, date, text) from public, anon, authenticated;
grant execute on function public.rpc_get_teacher_schedule_on_date(text, text, date, text) to service_role;

-- -----------------------------------------------------------------------------
-- 12. RPC: Daftar Jurnal Belum Diisi (dihitung live, tidak disimpan)
--     Aturan:
--       - Jadwal berlaku pada tanggal tsb, hari belajar aktif, bukan hari libur,
--         berada di dalam semester_periods aktif, dan belum ada jurnal aktif dengan
--         assignment_id sama serta rentang jam beririsan.
--       - Untuk hari ini (zona Asia/Jakarta): hanya setelah waktu_selesai lewat.
--       - Tanggal masa depan tidak dihitung.
--     Hak lihat:
--       - SERVER, WAKA_KURIKULUM, BK, KEPALA_SEKOLAH: semua kelas
--       - WALI_KELAS: kelas yang diwalikannya saja
--     Catatan: compute_daily_status tidak diubah; jurnal kosong tidak menghalangi
--              status Hadir dari absensi BK.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_unfilled_journals(
  p_inst_id text,
  p_actor_user_id text,
  p_tanggal_mulai date,
  p_tanggal_selesai date,
  p_class_id text default null,
  p_academic_year_id text default null
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_all boolean;
  v_cls_id text := nullif(btrim(coalesce(p_class_id, '')), '');
  v_ay_id text := nullif(btrim(coalesce(p_academic_year_id, '')), '');
  v_now_jkt timestamp := (now() at time zone 'Asia/Jakarta');
  v_today date := v_now_jkt::date;
  v_now_time time := v_now_jkt::time;
  v_eff_end date;
  v_result jsonb := '[]'::jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id, p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'BK', 'KEPALA_SEKOLAH', 'WALI_KELAS']
  );
  v_is_all := (v_roles && array['SERVER', 'WAKA_KURIKULUM', 'BK', 'KEPALA_SEKOLAH']);

  if p_tanggal_mulai is null or p_tanggal_selesai is null then
    raise exception 'Rentang tanggal mulai dan selesai wajib diisi.' using errcode = 'P0001';
  end if;
  if p_tanggal_selesai < p_tanggal_mulai then
    raise exception 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' using errcode = 'P0001';
  end if;
  if (p_tanggal_selesai - p_tanggal_mulai) > 366 then
    raise exception 'Rentang tanggal maksimal 366 hari per permintaan.' using errcode = 'P0001';
  end if;

  if not v_is_all and v_cls_id is not null then
    if not exists (
      select 1 from public.classes c
       where c.institution_id = p_inst_id
         and c.class_id = v_cls_id
         and c.wali_user_id = p_actor_user_id
    ) then
      raise exception 'Akses ditolak. Anda hanya dapat melihat jurnal belum diisi untuk kelas yang Anda walikan.' using errcode = 'P0001';
    end if;
  end if;

  v_eff_end := least(p_tanggal_selesai, v_today);
  if v_eff_end < p_tanggal_mulai then
    return '[]'::jsonb;
  end if;

  select coalesce(
    jsonb_agg(
      to_jsonb(t)
      order by t.tanggal desc, t.waktu_mulai asc nulls last, t.tingkat asc, t.nama_kelas asc, t.jam_mulai asc
    ),
    '[]'::jsonb
  )
    into v_result
    from (
      select
        d.tanggal,
        d.dow as day_of_week,
        public.jadwal_day_name(d.dow) as day_name,
        cs.schedule_id,
        cs.academic_year_id,
        cs.assignment_id,
        ta.is_active as assignment_is_active,
        ta.class_id,
        c.nama_kelas,
        c.tingkat,
        ta.subject_id,
        s.kode as subject_kode,
        s.nama as subject_nama,
        ta.teacher_user_id,
        coalesce(spf.full_name, u.username) as teacher_name,
        cs.jam_mulai,
        cs.jam_selesai,
        lp_start.waktu_mulai,
        lp_end.waktu_selesai
      from (
        select (p_tanggal_mulai + g.i)::date as tanggal,
               extract(isodow from (p_tanggal_mulai + g.i)::date)::smallint as dow
        from generate_series(0, (v_eff_end - p_tanggal_mulai)) as g(i)
      ) d
      join public.school_days sd
        on sd.institution_id = p_inst_id
       and sd.day_of_week = d.dow
       and sd.is_active = true
      join public.semester_periods sp
        on sp.institution_id = p_inst_id
       and sp.is_active = true
       and d.tanggal between sp.tanggal_mulai and sp.tanggal_selesai
      join public.class_schedules cs
        on cs.institution_id = p_inst_id
       and cs.academic_year_id = sp.academic_year_id
       and cs.day_of_week = d.dow
       and cs.is_active = true
       and cs.berlaku_mulai <= d.tanggal
       and (cs.berlaku_sampai is null or cs.berlaku_sampai >= d.tanggal)
      join public.teaching_assignments ta
        on ta.institution_id = cs.institution_id
       and ta.assignment_id = cs.assignment_id
      join public.classes c
        on c.institution_id = ta.institution_id
       and c.class_id = ta.class_id
      join public.subjects s
        on s.institution_id = ta.institution_id
       and s.subject_id = ta.subject_id
      join public.users u
        on u.institution_id = ta.institution_id
       and u.user_id = ta.teacher_user_id
      left join public.staff_profiles spf
        on spf.institution_id = ta.institution_id
       and spf.user_id = ta.teacher_user_id
      left join public.lesson_periods lp_start
        on lp_start.institution_id = cs.institution_id
       and lp_start.day_of_week = cs.day_of_week
       and lp_start.is_active = true
       and lp_start.is_break = false
       and lp_start.jam_ke = cs.jam_mulai
      left join public.lesson_periods lp_end
        on lp_end.institution_id = cs.institution_id
       and lp_end.day_of_week = cs.day_of_week
       and lp_end.is_active = true
       and lp_end.is_break = false
       and lp_end.jam_ke = cs.jam_selesai
      where not exists (
              select 1 from public.school_holidays h
               where h.institution_id = p_inst_id
                 and h.is_active = true
                 and d.tanggal between h.tanggal_mulai and h.tanggal_selesai
            )
        and (
              d.tanggal < v_today
              or (d.tanggal = v_today and lp_end.waktu_selesai is not null and lp_end.waktu_selesai < v_now_time)
            )
        and not exists (
              select 1 from public.teaching_journals j
               where j.institution_id = cs.institution_id
                 and j.assignment_id = cs.assignment_id
                 and j.tanggal = d.tanggal
                 and j.is_active = true
                 and int4range(j.jam_mulai, j.jam_selesai, '[]') && int4range(cs.jam_mulai, cs.jam_selesai, '[]')
            )
        and (v_ay_id is null or cs.academic_year_id = v_ay_id)
        and (v_cls_id is null or ta.class_id = v_cls_id)
        and (v_is_all or ((v_roles && array['WALI_KELAS']) and c.wali_user_id = p_actor_user_id))
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_unfilled_journals(text, text, date, date, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_unfilled_journals(text, text, date, date, text, text) to service_role;

commit;
