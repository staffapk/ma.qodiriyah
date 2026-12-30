-- =============================================================================
-- MODUL ABSENSI DAN JURNAL MENGAJAR (Staff Pendidik Beta) — TAHAP 1 (REVISI)
-- File: supabase/absensi_jurnal.sql
--
-- Ketentuan keamanan & integritas:
-- 1. Tidak menghapus, rename, atau mengubah perilaku tabel/fungsi lama.
-- 2. Skrip utuh, aman dijalankan ulang (idempoten), termasuk jika versi lama
--    sudah terpasang, dalam satu transaksi.
-- 3. RLS aktif tanpa policy; hak public, anon, authenticated dicabut; hanya service_role.
-- 4. Tidak ada hapus permanen (trigger prevent_hard_delete_data_induk).
-- 5. Foreign key menjamin institution_id sama di semua relasi.
-- 6. Semua perubahan data dicatat ke public.audit_logs.
-- 7. Pesan error berbahasa Indonesia.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Prasyarat Unique Key pada Tabel Lama (Non-Destruktif & Migrasi dari Versi Lama)
--    - Hapus FK komposit 6 kolom pada teaching_journals terlebih dulu (jika ada),
--      lalu hapus unique constraint teaching_assignments_inst_id_composite_unique
--      (jika ada), agar guru, kelas, atau mapel di Pembagian Mengajar tetap bisa
--      diubah walau sudah ada jurnal.
--    - Pastikan unique constraint (institution_id, assignment_id) tersedia.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.teaching_journals') is not null then
    if exists (
      select 1
      from pg_constraint
      where conname = 'teaching_journals_ta_same_inst_composite_fk'
        and conrelid = 'public.teaching_journals'::regclass
    ) then
      alter table public.teaching_journals
        drop constraint teaching_journals_ta_same_inst_composite_fk;
    end if;
  end if;

  if exists (
    select 1
    from pg_constraint
    where conname = 'teaching_assignments_inst_id_composite_unique'
      and conrelid = 'public.teaching_assignments'::regclass
  ) then
    alter table public.teaching_assignments
      drop constraint teaching_assignments_inst_id_composite_unique;
  end if;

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
-- 1. Tabel: semester_periods (Periode Tanggal Semester)
--    Diatur khusus oleh SERVER. Periode antar semester dalam satu lembaga
--    tidak boleh tumpang tindih (dicek via advisory lock & validasi).
-- -----------------------------------------------------------------------------
create table if not exists public.semester_periods (
  period_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  tanggal_mulai date not null,
  tanggal_selesai date not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint semester_periods_pkey primary key (period_id),
  constraint semester_periods_inst_id_unique unique (institution_id, period_id),
  constraint semester_periods_inst_ay_unique unique (institution_id, academic_year_id),
  constraint semester_periods_date_range_check check (tanggal_selesai >= tanggal_mulai),
  constraint semester_periods_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict
);

create index if not exists idx_sp_inst_dates
  on public.semester_periods (institution_id, tanggal_mulai, tanggal_selesai)
  where is_active = true;

alter table public.semester_periods enable row level security;
revoke all on table public.semester_periods from public, anon, authenticated;
grant all on table public.semester_periods to service_role;

drop trigger if exists trg_no_delete_semester_periods on public.semester_periods;
create trigger trg_no_delete_semester_periods
  before delete on public.semester_periods
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 2. Tabel: teaching_journals (Jurnal Mengajar)
--    FK ke teaching_assignments cukup (institution_id, assignment_id).
-- -----------------------------------------------------------------------------
create table if not exists public.teaching_journals (
  journal_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  assignment_id text not null,
  academic_year_id text not null,
  class_id text not null,
  subject_id text not null,
  teacher_user_id text not null,
  tanggal date not null,
  jam_mulai smallint not null,
  jam_selesai smallint not null,
  materi text not null,
  catatan text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teaching_journals_pkey primary key (journal_id),
  constraint teaching_journals_inst_id_unique unique (institution_id, journal_id),
  constraint teaching_journals_jam_check check (
    jam_mulai >= 1 and jam_selesai >= jam_mulai and jam_selesai <= 20
  ),
  constraint teaching_journals_materi_check check (btrim(materi) <> ''),
  constraint teaching_journals_ta_same_inst_fk
    foreign key (institution_id, assignment_id)
    references public.teaching_assignments (institution_id, assignment_id)
    on delete restrict
);

-- Pastikan FK 2 kolom ada jika tabel teaching_journals sudah terpasang dari versi lama
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'teaching_journals_ta_same_inst_fk'
      and conrelid = 'public.teaching_journals'::regclass
  ) then
    alter table public.teaching_journals
      add constraint teaching_journals_ta_same_inst_fk
      foreign key (institution_id, assignment_id)
      references public.teaching_assignments (institution_id, assignment_id)
      on delete restrict;
  end if;
end $$;

create index if not exists idx_tj_inst_class_date
  on public.teaching_journals (institution_id, class_id, tanggal)
  where is_active = true;

create index if not exists idx_tj_inst_teacher_date
  on public.teaching_journals (institution_id, teacher_user_id, tanggal)
  where is_active = true;

create index if not exists idx_tj_inst_ay_date
  on public.teaching_journals (institution_id, academic_year_id, tanggal)
  where is_active = true;

alter table public.teaching_journals enable row level security;
revoke all on table public.teaching_journals from public, anon, authenticated;
grant all on table public.teaching_journals to service_role;

drop trigger if exists trg_no_delete_teaching_journals on public.teaching_journals;
create trigger trg_no_delete_teaching_journals
  before delete on public.teaching_journals
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 3. Tabel: journal_attendances (Absensi Mapel per Jurnal per Siswa)
-- -----------------------------------------------------------------------------
create table if not exists public.journal_attendances (
  attendance_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  journal_id text not null,
  student_id text not null,
  status text not null default 'Hadir',
  keterangan text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint journal_attendances_pkey primary key (attendance_id),
  constraint journal_attendances_inst_journal_student_unique
    unique (institution_id, journal_id, student_id),
  constraint journal_attendances_status_check
    check (status in ('Hadir', 'Sakit', 'Izin', 'Alpa')),
  constraint journal_attendances_journal_same_inst_fk
    foreign key (institution_id, journal_id)
    references public.teaching_journals (institution_id, journal_id)
    on delete restrict,
  constraint journal_attendances_student_same_inst_fk
    foreign key (institution_id, student_id)
    references public.students (institution_id, student_id)
    on delete restrict
);

create index if not exists idx_ja_inst_student
  on public.journal_attendances (institution_id, student_id)
  where is_active = true;

alter table public.journal_attendances enable row level security;
revoke all on table public.journal_attendances from public, anon, authenticated;
grant all on table public.journal_attendances to service_role;

drop trigger if exists trg_no_delete_journal_attendances on public.journal_attendances;
create trigger trg_no_delete_journal_attendances
  before delete on public.journal_attendances
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 4. Tabel: daily_bk_attendances (Absensi Harian BK per Siswa per Tanggal)
-- -----------------------------------------------------------------------------
create table if not exists public.daily_bk_attendances (
  bk_attendance_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  class_id text not null,
  student_id text not null,
  tanggal date not null,
  status text not null default 'Hadir',
  keterangan text,
  recorded_by_user_id text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint daily_bk_attendances_pkey primary key (bk_attendance_id),
  constraint daily_bk_attendances_inst_student_date_unique
    unique (institution_id, student_id, tanggal),
  constraint daily_bk_attendances_status_check
    check (status in ('Hadir', 'Sakit', 'Izin', 'Alpa')),
  constraint daily_bk_attendances_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint daily_bk_attendances_class_same_inst_fk
    foreign key (institution_id, class_id)
    references public.classes (institution_id, class_id)
    on delete restrict,
  constraint daily_bk_attendances_student_same_inst_fk
    foreign key (institution_id, student_id)
    references public.students (institution_id, student_id)
    on delete restrict,
  constraint daily_bk_attendances_user_same_inst_fk
    foreign key (institution_id, recorded_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

create index if not exists idx_bk_inst_class_date
  on public.daily_bk_attendances (institution_id, class_id, tanggal)
  where is_active = true;

alter table public.daily_bk_attendances enable row level security;
revoke all on table public.daily_bk_attendances from public, anon, authenticated;
grant all on table public.daily_bk_attendances to service_role;

drop trigger if exists trg_no_delete_daily_bk_attendances on public.daily_bk_attendances;
create trigger trg_no_delete_daily_bk_attendances
  before delete on public.daily_bk_attendances
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 5. Helper Validasi Tanggal & Periode Semester (Zona Asia/Jakarta)
-- -----------------------------------------------------------------------------
create or replace function public.assert_absensi_tanggal_allowed(
  p_inst_id text,
  p_academic_year_id text,
  p_tanggal date,
  p_is_server boolean
) returns void
language plpgsql
stable
as $function$
declare
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_mulai date;
  v_selesai date;
  v_ay_active boolean;
begin
  if p_tanggal is null then
    raise exception 'Tanggal wajib diisi.' using errcode = 'P0001';
  end if;

  if p_tanggal > v_today then
    raise exception 'Tanggal tidak boleh di masa depan (hari ini: %).', v_today using errcode = 'P0001';
  end if;

  select sp.tanggal_mulai, sp.tanggal_selesai, ay.is_active
    into v_mulai, v_selesai, v_ay_active
    from public.semester_periods sp
    join public.academic_years ay
      on ay.institution_id = sp.institution_id
     and ay.academic_year_id = sp.academic_year_id
   where sp.institution_id = p_inst_id
     and sp.academic_year_id = p_academic_year_id
     and sp.is_active = true;

  if not found then
    raise exception 'Periode semester belum diatur oleh SERVER untuk semester ini.' using errcode = 'P0001';
  end if;

  if p_tanggal < v_mulai or p_tanggal > v_selesai then
    raise exception 'Tanggal % berada di luar periode semester (% s.d. %).', p_tanggal, v_mulai, v_selesai using errcode = 'P0001';
  end if;

  if not p_is_server then
    if not coalesce(v_ay_active, false) then
      raise exception 'Semester ini tidak sedang aktif. Perubahan hanya dapat dilakukan oleh SERVER.' using errcode = 'P0001';
    end if;
    if v_today > v_selesai then
      raise exception 'Periode semester sudah berakhir pada %. Perubahan hanya dapat dilakukan oleh SERVER.', v_selesai using errcode = 'P0001';
    end if;
  end if;
end;
$function$;

revoke execute on function public.assert_absensi_tanggal_allowed(text, text, date, boolean) from public, anon, authenticated;
grant execute on function public.assert_absensi_tanggal_allowed(text, text, date, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- 6. Helper Hitung Status Harian (7 Aturan Berurutan)
--    Menerima status BK (bisa null) dan daftar jsonb [{subject_nama, jam_mulai, jam_selesai, status, keterangan}]
-- -----------------------------------------------------------------------------
create or replace function public.compute_daily_status(
  p_bk_status text,
  p_mapel_items jsonb
) returns jsonb
language plpgsql
immutable
as $function$
declare
  v_total int := coalesce(jsonb_array_length(coalesce(p_mapel_items, '[]'::jsonb)), 0);
  v_hadir int := 0;
  v_sakit int := 0;
  v_izin int := 0;
  v_alpa int := 0;
  v_bolos_detail jsonb := '[]'::jsonb;
  v_ket_detail text := '';
  v_item jsonb;
  v_st text;
  v_first_si text := null;
  v_status text;
  v_keterangan text := null;
begin
  if v_total > 0 then
    for v_item in select * from jsonb_array_elements(p_mapel_items)
    loop
      v_st := coalesce(v_item->>'status', '');
      if v_st = 'Hadir' then
        v_hadir := v_hadir + 1;
      elsif v_st = 'Sakit' then
        v_sakit := v_sakit + 1;
        if v_first_si is null then v_first_si := 'Sakit'; end if;
      elsif v_st = 'Izin' then
        v_izin := v_izin + 1;
        if v_first_si is null then v_first_si := 'Izin'; end if;
      elsif v_st = 'Alpa' then
        v_alpa := v_alpa + 1;
        v_bolos_detail := v_bolos_detail || jsonb_build_array(jsonb_build_object(
          'subject_nama', coalesce(v_item->>'subject_nama', ''),
          'jam_mulai', (v_item->>'jam_mulai')::int,
          'jam_selesai', (v_item->>'jam_selesai')::int
        ));
      end if;
    end loop;
  end if;

  -- Aturan 1: BK Sakit/Izin -> Sakit/Izin, bukan bolos
  if p_bk_status in ('Sakit', 'Izin') then
    return jsonb_build_object(
      'status', p_bk_status,
      'keterangan', null,
      'jumlah_mapel', v_total,
      'bolos_detail', '[]'::jsonb
    );
  end if;

  -- Aturan 2: BK Alpa tetapi ada guru menandai Hadir -> "Perlu dicek"
  if p_bk_status = 'Alpa' and v_hadir > 0 then
    return jsonb_build_object(
      'status', 'Perlu dicek',
      'keterangan', 'BK menandai Alpa tetapi ada mapel Hadir.',
      'jumlah_mapel', v_total,
      'bolos_detail', '[]'::jsonb
    );
  end if;

  -- Aturan 3: Ada mapel Hadir atau BK Hadir, dan ada mapel Alpa -> "Bolos"
  if (v_hadir > 0 or p_bk_status = 'Hadir') and v_alpa > 0 then
    return jsonb_build_object(
      'status', 'Bolos',
      'keterangan', null,
      'jumlah_mapel', v_total,
      'bolos_detail', v_bolos_detail
    );
  end if;

  -- Aturan 4: Semua mapel tercatat Hadir -> "Hadir"
  if v_total > 0 and v_hadir = v_total then
    return jsonb_build_object(
      'status', 'Hadir',
      'keterangan', null,
      'jumlah_mapel', v_total,
      'bolos_detail', '[]'::jsonb
    );
  end if;

  -- Aturan 5: Semua mapel tercatat Alpa dan BK tidak Hadir -> "Alpa"
  if v_total > 0 and v_alpa = v_total and coalesce(p_bk_status, '') <> 'Hadir' then
    return jsonb_build_object(
      'status', 'Alpa',
      'keterangan', null,
      'jumlah_mapel', v_total,
      'bolos_detail', '[]'::jsonb
    );
  end if;

  -- Aturan tambahan: Tidak ada mapel Hadir, BK kosong, dan ada campuran Alpa dengan Sakit/Izin -> "Perlu dicek"
  if v_hadir = 0 and nullif(btrim(coalesce(p_bk_status, '')), '') is null and v_alpa > 0 and (v_sakit > 0 or v_izin > 0) then
    v_ket_detail := concat_ws(', ',
      v_alpa || ' mapel Alpa',
      case when v_sakit > 0 then v_sakit || ' mapel Sakit' else null end,
      case when v_izin > 0 then v_izin || ' mapel Izin' else null end
    );
    return jsonb_build_object(
      'status', 'Perlu dicek',
      'keterangan', 'BK belum diisi dan terdapat campuran: ' || v_ket_detail || '.',
      'jumlah_mapel', v_total,
      'bolos_detail', '[]'::jsonb
    );
  end if;

  -- Aturan 6: Ada mapel Sakit/Izin tanpa Alpa
  if (v_sakit > 0 or v_izin > 0) and v_alpa = 0 then
    if v_hadir > 0 then
      v_status := 'Hadir';
      v_ket_detail := concat_ws(', ',
        case when v_sakit > 0 then v_sakit || ' mapel Sakit' else null end,
        case when v_izin > 0 then v_izin || ' mapel Izin' else null end
      );
      v_keterangan := v_ket_detail;
    else
      v_status := coalesce(v_first_si, 'Izin');
      v_keterangan := null;
    end if;
    return jsonb_build_object(
      'status', v_status,
      'keterangan', v_keterangan,
      'jumlah_mapel', v_total,
      'bolos_detail', '[]'::jsonb
    );
  end if;

  -- Aturan 7: Belum ada jurnal -> pakai status BK; jika kosong, "Belum diabsen"
  return jsonb_build_object(
    'status', coalesce(nullif(btrim(p_bk_status), ''), 'Belum diabsen'),
    'keterangan', null,
    'jumlah_mapel', v_total,
    'bolos_detail', '[]'::jsonb
  );
end;
$function$;

revoke execute on function public.compute_daily_status(text, jsonb) from public, anon, authenticated;
grant execute on function public.compute_daily_status(text, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 7. RPC: Periode Semester
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_semester_periods(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text default null
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_result jsonb;
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'GURU_MAPEL', 'BK', 'WALI_KELAS']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama desc, t.semester desc), '[]'::jsonb)
    into v_result
    from (
      select
        ay.academic_year_id,
        ay.nama,
        ay.semester,
        ay.is_active as academic_year_is_active,
        sp.period_id,
        sp.tanggal_mulai,
        sp.tanggal_selesai,
        sp.is_active,
        sp.updated_at
      from public.academic_years ay
      left join public.semester_periods sp
        on sp.institution_id = ay.institution_id
       and sp.academic_year_id = ay.academic_year_id
       and sp.is_active = true
      where ay.institution_id = p_inst_id
        and (p_academic_year_id is null or btrim(p_academic_year_id) = '' or ay.academic_year_id = btrim(p_academic_year_id))
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_semester_periods(text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_semester_periods(text, text, text) to service_role;

create or replace function public.rpc_save_semester_period(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_tanggal_mulai date,
  p_tanggal_selesai date,
  p_is_active boolean default true
) returns jsonb
language plpgsql
as $function$
declare
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_active boolean := coalesce(p_is_active, true);
  v_id text;
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_ay_id = '' or p_tanggal_mulai is null or p_tanggal_selesai is null then
    raise exception 'Semester, tanggal mulai, dan tanggal selesai wajib diisi.' using errcode = 'P0001';
  end if;

  if p_tanggal_selesai < p_tanggal_mulai then
    raise exception 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.academic_years ay
     where ay.institution_id = p_inst_id
       and ay.academic_year_id = v_ay_id
  ) then
    raise exception 'Tahun ajaran/semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  -- Advisory lock per lembaga untuk mencegah overlap saat disimpan bersamaan
  perform pg_advisory_xact_lock(hashtext('sp_period:' || p_inst_id));

  if v_active and exists (
    select 1 from public.semester_periods sp
     where sp.institution_id = p_inst_id
       and sp.academic_year_id <> v_ay_id
       and sp.is_active = true
       and daterange(sp.tanggal_mulai, sp.tanggal_selesai, '[]') && daterange(p_tanggal_mulai, p_tanggal_selesai, '[]')
  ) then
    raise exception 'Periode semester tumpang tindih dengan periode semester lain yang aktif.' using errcode = 'P0001';
  end if;

  select sp.period_id into v_id
    from public.semester_periods sp
   where sp.institution_id = p_inst_id
     and sp.academic_year_id = v_ay_id;

  if not found then
    v_id := 'SPR-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.semester_periods (
      period_id, institution_id, academic_year_id, tanggal_mulai, tanggal_selesai, is_active, created_at, updated_at
    ) values (
      v_id, p_inst_id, v_ay_id, p_tanggal_mulai, p_tanggal_selesai, v_active, v_now, v_now
    );
    v_action := 'CREATE_SEMESTER_PERIOD';
  else
    update public.semester_periods
       set tanggal_mulai = p_tanggal_mulai,
           tanggal_selesai = p_tanggal_selesai,
           is_active = v_active,
           updated_at = v_now
     where institution_id = p_inst_id
       and period_id = v_id;
    v_action := 'UPDATE_SEMESTER_PERIOD';
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object(
      'academic_year_id', v_ay_id,
      'tanggal_mulai', p_tanggal_mulai,
      'tanggal_selesai', p_tanggal_selesai,
      'is_active', v_active
    )::text,
    v_now
  );

  return jsonb_build_object('period_id', v_id, 'action', v_action);
end;
$function$;

revoke execute on function public.rpc_save_semester_period(text, text, text, text, date, date, boolean) from public, anon, authenticated;
grant execute on function public.rpc_save_semester_period(text, text, text, text, date, date, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- 8. RPC: Daftar Pembagian Mengajar Milik Guru
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_teacher_assignments(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text default null
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_result jsonb;
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['GURU_MAPEL', 'SERVER']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama_tahun_ajaran desc, t.semester desc, t.tingkat asc, t.nama_kelas asc, t.subject_nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        ta.assignment_id,
        ta.academic_year_id,
        ay.nama as nama_tahun_ajaran,
        ay.semester,
        ay.is_active as academic_year_is_active,
        ta.class_id,
        c.nama_kelas,
        c.tingkat,
        ta.subject_id,
        s.kode as subject_kode,
        s.nama as subject_nama,
        ta.teacher_user_id,
        ta.jam_per_minggu
      from public.teaching_assignments ta
      join public.academic_years ay
        on ay.institution_id = ta.institution_id
       and ay.academic_year_id = ta.academic_year_id
      join public.classes c
        on c.institution_id = ta.institution_id
       and c.class_id = ta.class_id
      join public.subjects s
        on s.institution_id = ta.institution_id
       and s.subject_id = ta.subject_id
      where ta.institution_id = p_inst_id
        and ta.teacher_user_id = p_actor_user_id
        and ta.is_active = true
        and (
          (p_academic_year_id is not null and btrim(p_academic_year_id) <> '' and ta.academic_year_id = btrim(p_academic_year_id))
          or ((p_academic_year_id is null or btrim(p_academic_year_id) = '') and ay.is_active = true)
        )
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_teacher_assignments(text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_teacher_assignments(text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 9. RPC: Daftar Siswa Suatu Kelas Beserta Status BK Hari Itu
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_class_students_with_bk(
  p_inst_id text,
  p_actor_user_id text,
  p_class_id text,
  p_academic_year_id text,
  p_tanggal date
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_is_bk boolean;
  v_cls_id text := btrim(coalesce(p_class_id, ''));
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_tahun text;
  v_has_access boolean := false;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'BK', 'GURU_MAPEL', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);
  v_is_bk := (v_roles && array['BK']);

  if v_cls_id = '' or v_ay_id = '' or p_tanggal is null then
    raise exception 'Kelas, semester, dan tanggal wajib diisi.' using errcode = 'P0001';
  end if;

  select ay.nama into v_tahun
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = v_ay_id;
  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if v_is_server or v_is_bk then
    v_has_access := true;
  else
    select exists(
      select 1
        from public.classes c
       where c.institution_id = p_inst_id
         and c.class_id = v_cls_id
         and (
           ((v_roles && array['WALI_KELAS']) and c.wali_user_id = p_actor_user_id)
           or (
             (v_roles && array['GURU_MAPEL'])
             and exists (
               select 1 from public.teaching_assignments ta
                where ta.institution_id = p_inst_id
                  and ta.academic_year_id = v_ay_id
                  and ta.class_id = v_cls_id
                  and ta.teacher_user_id = p_actor_user_id
                  and ta.is_active = true
             )
           )
         )
    ) into v_has_access;
  end if;

  if not v_has_access then
    raise exception 'Akses ditolak untuk kelas ini.' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        s.student_id,
        s.nis,
        s.nama,
        s.jenis_kelamin,
        bk.bk_attendance_id,
        bk.status as bk_status,
        bk.keterangan as bk_keterangan
      from public.students s
      join public.enrollments e
        on e.institution_id = s.institution_id
       and e.student_id = s.student_id
      left join public.daily_bk_attendances bk
        on bk.institution_id = s.institution_id
       and bk.student_id = s.student_id
       and bk.tanggal = p_tanggal
       and bk.is_active = true
      where s.institution_id = p_inst_id
        and e.class_id = v_cls_id
        and e.nama_tahun_ajaran = v_tahun
        and s.status = 'aktif'
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_class_students_with_bk(text, text, text, text, date) from public, anon, authenticated;
grant execute on function public.rpc_get_class_students_with_bk(text, text, text, text, date) to service_role;

-- -----------------------------------------------------------------------------
-- 10. RPC: Jurnal Mengajar (Baca, Simpan, Batalkan)
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_journals(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text default null,
  p_class_id text default null,
  p_assignment_id text default null,
  p_tanggal_mulai date default null,
  p_tanggal_selesai date default null,
  p_include_inactive boolean default false
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_is_bk boolean;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'BK', 'GURU_MAPEL', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);
  v_is_bk := (v_roles && array['BK']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.tanggal desc, t.jam_mulai asc), '[]'::jsonb)
    into v_result
    from (
      select
        j.journal_id,
        j.assignment_id,
        j.academic_year_id,
        ay.nama as nama_tahun_ajaran,
        ay.semester,
        j.class_id,
        c.nama_kelas,
        c.tingkat,
        j.subject_id,
        s.kode as subject_kode,
        s.nama as subject_nama,
        j.teacher_user_id,
        coalesce(sp.full_name, u.username) as teacher_name,
        j.tanggal,
        j.jam_mulai,
        j.jam_selesai,
        j.materi,
        j.catatan,
        j.is_active,
        j.created_at,
        j.updated_at,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'attendance_id', ja.attendance_id,
            'student_id', ja.student_id,
            'nis', st.nis,
            'nama', st.nama,
            'status', ja.status,
            'keterangan', ja.keterangan
          ) order by st.nama asc)
          from public.journal_attendances ja
          join public.students st
            on st.institution_id = ja.institution_id
           and st.student_id = ja.student_id
          where ja.institution_id = j.institution_id
            and ja.journal_id = j.journal_id
            and ja.is_active = true
        ), '[]'::jsonb) as attendances
      from public.teaching_journals j
      join public.academic_years ay
        on ay.institution_id = j.institution_id and ay.academic_year_id = j.academic_year_id
      join public.classes c
        on c.institution_id = j.institution_id and c.class_id = j.class_id
      join public.subjects s
        on s.institution_id = j.institution_id and s.subject_id = j.subject_id
      join public.users u
        on u.institution_id = j.institution_id and u.user_id = j.teacher_user_id
      left join public.staff_profiles sp
        on sp.institution_id = j.institution_id and sp.user_id = j.teacher_user_id
      where j.institution_id = p_inst_id
        and (coalesce(p_include_inactive, false) or j.is_active = true)
        and (p_academic_year_id is null or btrim(p_academic_year_id) = '' or j.academic_year_id = btrim(p_academic_year_id))
        and (p_class_id is null or btrim(p_class_id) = '' or j.class_id = btrim(p_class_id))
        and (p_assignment_id is null or btrim(p_assignment_id) = '' or j.assignment_id = btrim(p_assignment_id))
        and (p_tanggal_mulai is null or j.tanggal >= p_tanggal_mulai)
        and (p_tanggal_selesai is null or j.tanggal <= p_tanggal_selesai)
        and (
          v_is_server
          or v_is_bk
          or ((v_roles && array['GURU_MAPEL']) and j.teacher_user_id = p_actor_user_id)
          or ((v_roles && array['WALI_KELAS']) and c.wali_user_id = p_actor_user_id)
        )
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_journals(text, text, text, text, text, date, date, boolean) from public, anon, authenticated;
grant execute on function public.rpc_get_journals(text, text, text, text, text, date, date, boolean) to service_role;

create or replace function public.rpc_save_journal(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_journal_id text,
  p_assignment_id text,
  p_tanggal date,
  p_jam_mulai smallint,
  p_jam_selesai smallint,
  p_materi text,
  p_catatan text,
  p_attendances jsonb
) returns jsonb
language plpgsql
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_asg_id text := btrim(coalesce(p_assignment_id, ''));
  v_materi text := btrim(coalesce(p_materi, ''));
  v_catatan text := nullif(btrim(coalesce(p_catatan, '')), '');
  v_ta record;
  v_existing record;
  v_j_id text;
  v_ay_id text;
  v_tahun text;
  v_class_id text;
  v_subject_id text;
  v_teacher_id text;
  v_action text;
  v_now timestamptz := now();
  v_item jsonb;
  v_sid text;
  v_status text;
  v_ket text;
  v_att_count int := 0;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'GURU_MAPEL']);
  v_is_server := (v_roles && array['SERVER']);

  if v_materi = '' then
    raise exception 'Materi pembelajaran wajib diisi.' using errcode = 'P0001';
  end if;
  if p_jam_mulai is null or p_jam_selesai is null or p_jam_mulai < 1 or p_jam_selesai < p_jam_mulai or p_jam_selesai > 20 then
    raise exception 'Jam ke mulai dan selesai tidak valid (1–20, selesai >= mulai).' using errcode = 'P0001';
  end if;

  if p_journal_id is null or btrim(p_journal_id) = '' then
    -- CREATE: wajib pilih pembagian mengajar & wajib isi daftar absensi
    if v_asg_id = '' then
      raise exception 'Pembagian mengajar wajib dipilih.' using errcode = 'P0001';
    end if;
    if p_attendances is null or jsonb_typeof(p_attendances) <> 'array' or jsonb_array_length(p_attendances) = 0 then
      raise exception 'Daftar absensi siswa wajib diisi saat membuat jurnal baru.' using errcode = 'P0001';
    end if;

    select ta.assignment_id, ta.academic_year_id, ta.nama_tahun_ajaran,
           ta.class_id, ta.subject_id, ta.teacher_user_id, ta.is_active
      into v_ta
      from public.teaching_assignments ta
     where ta.institution_id = p_inst_id
       and ta.assignment_id = v_asg_id;

    if not found then
      raise exception 'Pembagian mengajar tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    if not v_ta.is_active then
      raise exception 'Pembagian mengajar sudah tidak aktif.' using errcode = 'P0001';
    end if;

    if not v_is_server and v_ta.teacher_user_id <> p_actor_user_id then
      raise exception 'Akses ditolak. Anda hanya dapat mengisi jurnal untuk pembagian mengajar milik Anda sendiri.' using errcode = 'P0001';
    end if;

    v_j_id := 'JRN-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    v_ay_id := v_ta.academic_year_id;
    v_tahun := v_ta.nama_tahun_ajaran;
    v_class_id := v_ta.class_id;
    v_subject_id := v_ta.subject_id;
    v_teacher_id := v_ta.teacher_user_id;
    v_action := 'CREATE_JOURNAL';
  else
    -- UPDATE: pakai salinan yang tersimpan di jurnal; assignment_id tidak boleh diganti
    v_j_id := btrim(p_journal_id);
    select j.journal_id, j.assignment_id, j.academic_year_id, j.class_id,
           j.subject_id, j.teacher_user_id, j.is_active, ay.nama as nama_tahun_ajaran
      into v_existing
      from public.teaching_journals j
      join public.academic_years ay
        on ay.institution_id = j.institution_id
       and ay.academic_year_id = j.academic_year_id
     where j.institution_id = p_inst_id
       and j.journal_id = v_j_id
       for update of j;

    if not found then
      raise exception 'Jurnal tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;

    if not v_is_server and v_existing.teacher_user_id <> p_actor_user_id then
      raise exception 'Akses ditolak. Jurnal ini bukan milik Anda.' using errcode = 'P0001';
    end if;

    if v_existing.is_active = false then
      raise exception 'Jurnal yang sudah dibatalkan tidak dapat diubah.' using errcode = 'P0001';
    end if;

    if v_asg_id <> '' and v_asg_id <> v_existing.assignment_id then
      raise exception 'Pembagian mengajar pada jurnal tidak dapat diganti.' using errcode = 'P0001';
    end if;

    v_asg_id := v_existing.assignment_id;
    v_ay_id := v_existing.academic_year_id;
    v_tahun := v_existing.nama_tahun_ajaran;
    v_class_id := v_existing.class_id;
    v_subject_id := v_existing.subject_id;
    v_teacher_id := v_existing.teacher_user_id;
    v_action := 'UPDATE_JOURNAL';
  end if;

  perform public.assert_absensi_tanggal_allowed(p_inst_id, v_ay_id, p_tanggal, v_is_server);

  -- Advisory lock berurutan berdasarkan kelas & guru pada tanggal tsb untuk cegah race condition jam bentrok
  perform pg_advisory_xact_lock(hashtext('tj_cls:' || p_inst_id || ':' || v_class_id || ':' || p_tanggal::text));
  perform pg_advisory_xact_lock(hashtext('tj_tch:' || p_inst_id || ':' || v_teacher_id || ':' || p_tanggal::text));

  -- Cek jam bentrok untuk kelas yang sama pada tanggal yang sama
  if exists (
    select 1 from public.teaching_journals j
     where j.institution_id = p_inst_id
       and j.class_id = v_class_id
       and j.tanggal = p_tanggal
       and j.is_active = true
       and j.journal_id <> v_j_id
       and int4range(j.jam_mulai, j.jam_selesai, '[]') && int4range(p_jam_mulai, p_jam_selesai, '[]')
  ) then
    raise exception 'Jam bentrok: kelas ini sudah memiliki jurnal aktif pada tanggal % jam %–%.', p_tanggal, p_jam_mulai, p_jam_selesai using errcode = 'P0001';
  end if;

  -- Cek jam bentrok untuk guru yang sama pada tanggal yang sama
  if exists (
    select 1 from public.teaching_journals j
     where j.institution_id = p_inst_id
       and j.teacher_user_id = v_teacher_id
       and j.tanggal = p_tanggal
       and j.is_active = true
       and j.journal_id <> v_j_id
       and int4range(j.jam_mulai, j.jam_selesai, '[]') && int4range(p_jam_mulai, p_jam_selesai, '[]')
  ) then
    raise exception 'Jam bentrok: guru ini sudah memiliki jurnal aktif pada tanggal % jam %–%.', p_tanggal, p_jam_mulai, p_jam_selesai using errcode = 'P0001';
  end if;

  if v_action = 'CREATE_JOURNAL' then
    insert into public.teaching_journals (
      journal_id, institution_id, assignment_id, academic_year_id, class_id, subject_id,
      teacher_user_id, tanggal, jam_mulai, jam_selesai, materi, catatan, is_active, created_at, updated_at
    ) values (
      v_j_id, p_inst_id, v_asg_id, v_ay_id, v_class_id, v_subject_id,
      v_teacher_id, p_tanggal, p_jam_mulai, p_jam_selesai, v_materi, v_catatan, true, v_now, v_now
    );
  else
    -- Jangan menimpa salinan assignment_id, academic_year_id, class_id, subject_id, teacher_user_id
    update public.teaching_journals
       set tanggal = p_tanggal,
           jam_mulai = p_jam_mulai,
           jam_selesai = p_jam_selesai,
           materi = v_materi,
           catatan = v_catatan,
           is_active = true,
           updated_at = v_now
     where institution_id = p_inst_id
       and journal_id = v_j_id;
  end if;

  -- Simpan absensi siswa dalam transaksi yang sama
  if p_attendances is not null and jsonb_typeof(p_attendances) = 'array' then
    for v_item in select * from jsonb_array_elements(p_attendances)
    loop
      v_sid := btrim(coalesce(v_item->>'student_id', ''));
      v_status := coalesce(nullif(btrim(coalesce(v_item->>'status', '')), ''), 'Hadir');
      v_ket := nullif(btrim(coalesce(v_item->>'keterangan', '')), '');

      if v_sid = '' then
        raise exception 'student_id wajib diisi pada setiap baris absensi.' using errcode = 'P0001';
      end if;
      if v_status not in ('Hadir', 'Sakit', 'Izin', 'Alpa') then
        raise exception 'Status absensi harus Hadir, Sakit, Izin, atau Alpa.' using errcode = 'P0001';
      end if;

      -- Pastikan siswa aktif di kelas tersebut pada tahun ajaran tsb
      -- (jika update data lama, izinkan jika record absensi sudah pernah ada untuk jurnal ini)
      if not exists (
        select 1
          from public.students s
          join public.enrollments e
            on e.institution_id = s.institution_id
           and e.student_id = s.student_id
         where s.institution_id = p_inst_id
           and s.student_id = v_sid
           and e.class_id = v_class_id
           and e.nama_tahun_ajaran = v_tahun
           and s.status = 'aktif'
      ) and not exists (
        select 1 from public.journal_attendances ja
         where ja.institution_id = p_inst_id
           and ja.journal_id = v_j_id
           and ja.student_id = v_sid
      ) then
        raise exception 'Siswa (%) bukan siswa aktif di kelas ini pada tahun ajaran %.', v_sid, v_tahun using errcode = 'P0001';
      end if;

      insert into public.journal_attendances (
        attendance_id, institution_id, journal_id, student_id, status, keterangan, is_active, created_at, updated_at
      ) values (
        'JAT-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
        p_inst_id, v_j_id, v_sid, v_status, v_ket, true, v_now, v_now
      )
      on conflict (institution_id, journal_id, student_id)
      do update set
        status = excluded.status,
        keterangan = excluded.keterangan,
        is_active = true,
        updated_at = v_now;

      v_att_count := v_att_count + 1;
    end loop;
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_j_id,
    json_build_object(
      'assignment_id', v_asg_id,
      'class_id', v_class_id,
      'tanggal', p_tanggal,
      'jam_mulai', p_jam_mulai,
      'jam_selesai', p_jam_selesai,
      'attendance_count', v_att_count
    )::text,
    v_now
  );

  return jsonb_build_object(
    'journal_id', v_j_id,
    'action', v_action,
    'attendance_count', v_att_count
  );
end;
$function$;

revoke execute on function public.rpc_save_journal(text, text, text, text, text, date, smallint, smallint, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.rpc_save_journal(text, text, text, text, text, date, smallint, smallint, text, text, jsonb) to service_role;

create or replace function public.rpc_cancel_journal(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_journal_id text
) returns jsonb
language plpgsql
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_j record;
  v_now timestamptz := now();
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'GURU_MAPEL']);
  v_is_server := (v_roles && array['SERVER']);

  select j.journal_id, j.academic_year_id, j.teacher_user_id, j.tanggal, j.is_active
    into v_j
    from public.teaching_journals j
   where j.institution_id = p_inst_id
     and j.journal_id = btrim(coalesce(p_journal_id, ''));

  if not found then
    raise exception 'Jurnal tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not v_is_server and v_j.teacher_user_id <> p_actor_user_id then
    raise exception 'Akses ditolak. Anda hanya dapat membatalkan jurnal milik Anda sendiri.' using errcode = 'P0001';
  end if;

  perform public.assert_absensi_tanggal_allowed(p_inst_id, v_j.academic_year_id, v_j.tanggal, v_is_server);

  update public.teaching_journals
     set is_active = false,
         updated_at = v_now
   where institution_id = p_inst_id
     and journal_id = v_j.journal_id;

  update public.journal_attendances
     set is_active = false,
         updated_at = v_now
   where institution_id = p_inst_id
     and journal_id = v_j.journal_id;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'CANCEL_JOURNAL', v_j.journal_id,
    json_build_object('tanggal', v_j.tanggal)::text,
    v_now
  );

  return jsonb_build_object('journal_id', v_j.journal_id, 'is_active', false);
end;
$function$;

revoke execute on function public.rpc_cancel_journal(text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_cancel_journal(text, text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 11. RPC: Absensi Harian BK (Baca, Simpan, Batalkan)
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_bk_attendances(
  p_inst_id text,
  p_actor_user_id text,
  p_class_id text default null,
  p_tanggal_mulai date default null,
  p_tanggal_selesai date default null,
  p_include_inactive boolean default false
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_is_bk boolean;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'BK', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);
  v_is_bk := (v_roles && array['BK']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.tanggal desc, t.nama_kelas asc, t.student_nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        bk.bk_attendance_id,
        bk.academic_year_id,
        bk.class_id,
        c.nama_kelas,
        bk.student_id,
        s.nis,
        s.nama as student_nama,
        bk.tanggal,
        bk.status,
        bk.keterangan,
        bk.recorded_by_user_id,
        bk.is_active,
        bk.updated_at
      from public.daily_bk_attendances bk
      join public.classes c
        on c.institution_id = bk.institution_id and c.class_id = bk.class_id
      join public.students s
        on s.institution_id = bk.institution_id and s.student_id = bk.student_id
      where bk.institution_id = p_inst_id
        and (coalesce(p_include_inactive, false) or bk.is_active = true)
        and (p_class_id is null or btrim(p_class_id) = '' or bk.class_id = btrim(p_class_id))
        and (p_tanggal_mulai is null or bk.tanggal >= p_tanggal_mulai)
        and (p_tanggal_selesai is null or bk.tanggal <= p_tanggal_selesai)
        and (
          v_is_server
          or v_is_bk
          or ((v_roles && array['WALI_KELAS']) and c.wali_user_id = p_actor_user_id)
        )
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_bk_attendances(text, text, text, date, date, boolean) from public, anon, authenticated;
grant execute on function public.rpc_get_bk_attendances(text, text, text, date, date, boolean) to service_role;

create or replace function public.rpc_save_bk_attendances(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_class_id text,
  p_tanggal date,
  p_attendances jsonb
) returns jsonb
language plpgsql
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_cls_id text := btrim(coalesce(p_class_id, ''));
  v_tahun text;
  v_item jsonb;
  v_sid text;
  v_status text;
  v_ket text;
  v_count int := 0;
  v_now timestamptz := now();
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'BK']);
  v_is_server := (v_roles && array['SERVER']);

  if v_ay_id = '' or v_cls_id = '' or p_tanggal is null then
    raise exception 'Semester, kelas, dan tanggal wajib diisi.' using errcode = 'P0001';
  end if;

  if p_attendances is null or jsonb_typeof(p_attendances) <> 'array' or jsonb_array_length(p_attendances) = 0 then
    raise exception 'Daftar absensi BK wajib diisi.' using errcode = 'P0001';
  end if;

  select ay.nama into v_tahun
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = v_ay_id;
  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.classes c
     where c.institution_id = p_inst_id
       and c.class_id = v_cls_id
       and c.nama_tahun_ajaran = v_tahun
  ) then
    raise exception 'Kelas tidak ditemukan pada tahun ajaran %.', v_tahun using errcode = 'P0001';
  end if;

  perform public.assert_absensi_tanggal_allowed(p_inst_id, v_ay_id, p_tanggal, v_is_server);

  for v_item in select * from jsonb_array_elements(p_attendances)
  loop
    v_sid := btrim(coalesce(v_item->>'student_id', ''));
    v_status := coalesce(nullif(btrim(coalesce(v_item->>'status', '')), ''), 'Hadir');
    v_ket := nullif(btrim(coalesce(v_item->>'keterangan', '')), '');

    if v_sid = '' then
      raise exception 'student_id wajib diisi pada setiap baris absensi BK.' using errcode = 'P0001';
    end if;
    if v_status not in ('Hadir', 'Sakit', 'Izin', 'Alpa') then
      raise exception 'Status absensi BK harus Hadir, Sakit, Izin, atau Alpa.' using errcode = 'P0001';
    end if;

    if not exists (
      select 1
        from public.students s
        join public.enrollments e
          on e.institution_id = s.institution_id
         and e.student_id = s.student_id
       where s.institution_id = p_inst_id
         and s.student_id = v_sid
         and e.class_id = v_cls_id
         and e.nama_tahun_ajaran = v_tahun
         and s.status = 'aktif'
    ) and not exists (
      select 1 from public.daily_bk_attendances bk
       where bk.institution_id = p_inst_id
         and bk.student_id = v_sid
         and bk.tanggal = p_tanggal
    ) then
      raise exception 'Siswa (%) bukan siswa aktif di kelas ini pada tahun ajaran %.', v_sid, v_tahun using errcode = 'P0001';
    end if;

    insert into public.daily_bk_attendances (
      bk_attendance_id, institution_id, academic_year_id, class_id, student_id,
      tanggal, status, keterangan, recorded_by_user_id, is_active, created_at, updated_at
    ) values (
      'BKA-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
      p_inst_id, v_ay_id, v_cls_id, v_sid,
      p_tanggal, v_status, v_ket, p_actor_user_id, true, v_now, v_now
    )
    on conflict (institution_id, student_id, tanggal)
    do update set
      academic_year_id = excluded.academic_year_id,
      class_id = excluded.class_id,
      status = excluded.status,
      keterangan = excluded.keterangan,
      recorded_by_user_id = excluded.recorded_by_user_id,
      is_active = true,
      updated_at = v_now;

    v_count := v_count + 1;
  end loop;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'SAVE_BK_ATTENDANCES', v_cls_id,
    json_build_object('tanggal', p_tanggal, 'count', v_count)::text,
    v_now
  );

  return jsonb_build_object('class_id', v_cls_id, 'tanggal', p_tanggal, 'saved_count', v_count);
end;
$function$;

revoke execute on function public.rpc_save_bk_attendances(text, text, text, text, text, date, jsonb) from public, anon, authenticated;
grant execute on function public.rpc_save_bk_attendances(text, text, text, text, text, date, jsonb) to service_role;

create or replace function public.rpc_cancel_bk_attendance(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_bk_attendance_id text
) returns jsonb
language plpgsql
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_bk record;
  v_now timestamptz := now();
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'BK']);
  v_is_server := (v_roles && array['SERVER']);

  select bk.bk_attendance_id, bk.academic_year_id, bk.tanggal
    into v_bk
    from public.daily_bk_attendances bk
   where bk.institution_id = p_inst_id
     and bk.bk_attendance_id = btrim(coalesce(p_bk_attendance_id, ''));

  if not found then
    raise exception 'Data absensi BK tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  perform public.assert_absensi_tanggal_allowed(p_inst_id, v_bk.academic_year_id, v_bk.tanggal, v_is_server);

  update public.daily_bk_attendances
     set is_active = false,
         updated_at = v_now
   where institution_id = p_inst_id
     and bk_attendance_id = v_bk.bk_attendance_id;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, 'CANCEL_BK_ATTENDANCE', v_bk.bk_attendance_id,
    json_build_object('tanggal', v_bk.tanggal)::text,
    v_now
  );

  return jsonb_build_object('bk_attendance_id', v_bk.bk_attendance_id, 'is_active', false);
end;
$function$;

revoke execute on function public.rpc_cancel_bk_attendance(text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_cancel_bk_attendance(text, text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 12. RPC: Rekap Absensi per Kelas dan Rentang Tanggal
--     - Daftar siswa dari enrollments hanya yang berstatus aktif.
--     - Siswa nonaktif tetap muncul jika punya catatan dalam rentang tanggal.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_attendance_recap(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_class_id text,
  p_tanggal_mulai date,
  p_tanggal_selesai date
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_is_bk boolean;
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_cls_id text := btrim(coalesce(p_class_id, ''));
  v_tahun text;
  v_has_access boolean := false;
  v_students jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'BK', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);
  v_is_bk := (v_roles && array['BK']);

  if v_ay_id = '' or v_cls_id = '' or p_tanggal_mulai is null or p_tanggal_selesai is null then
    raise exception 'Semester, kelas, tanggal mulai, dan tanggal selesai wajib diisi.' using errcode = 'P0001';
  end if;
  if p_tanggal_selesai < p_tanggal_mulai then
    raise exception 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' using errcode = 'P0001';
  end if;

  select ay.nama into v_tahun
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = v_ay_id;
  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if v_is_server or v_is_bk then
    v_has_access := true;
  else
    select exists(
      select 1 from public.classes c
       where c.institution_id = p_inst_id
         and c.class_id = v_cls_id
         and c.wali_user_id = p_actor_user_id
    ) into v_has_access;
  end if;

  if not v_has_access then
    raise exception 'Akses ditolak. Anda tidak memiliki izin melihat rekap kelas ini.' using errcode = 'P0001';
  end if;

  with class_students as (
    select distinct s.student_id, s.nis, s.nama, s.jenis_kelamin
    from public.students s
    join public.enrollments e
      on e.institution_id = s.institution_id and e.student_id = s.student_id
    where s.institution_id = p_inst_id
      and e.class_id = v_cls_id
      and e.nama_tahun_ajaran = v_tahun
      and s.status = 'aktif'
    union
    select distinct s.student_id, s.nis, s.nama, s.jenis_kelamin
    from public.journal_attendances ja
    join public.teaching_journals j
      on j.institution_id = ja.institution_id and j.journal_id = ja.journal_id
    join public.students s
      on s.institution_id = ja.institution_id and s.student_id = ja.student_id
    where j.institution_id = p_inst_id
      and j.class_id = v_cls_id
      and j.is_active = true
      and ja.is_active = true
      and j.tanggal between p_tanggal_mulai and p_tanggal_selesai
    union
    select distinct s.student_id, s.nis, s.nama, s.jenis_kelamin
    from public.daily_bk_attendances bk
    join public.students s
      on s.institution_id = bk.institution_id and s.student_id = bk.student_id
    where bk.institution_id = p_inst_id
      and bk.class_id = v_cls_id
      and bk.is_active = true
      and bk.tanggal between p_tanggal_mulai and p_tanggal_selesai
  ),
  active_dates as (
    select distinct j.tanggal
    from public.teaching_journals j
    where j.institution_id = p_inst_id
      and j.class_id = v_cls_id
      and j.is_active = true
      and j.tanggal between p_tanggal_mulai and p_tanggal_selesai
    union
    select distinct bk.tanggal
    from public.daily_bk_attendances bk
    where bk.institution_id = p_inst_id
      and bk.class_id = v_cls_id
      and bk.is_active = true
      and bk.tanggal between p_tanggal_mulai and p_tanggal_selesai
  ),
  per_day as (
    select
      cs.student_id,
      d.tanggal,
      bk.status as bk_status,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'subject_id', j.subject_id,
          'subject_nama', sub.nama,
          'jam_mulai', j.jam_mulai,
          'jam_selesai', j.jam_selesai,
          'status', ja.status,
          'keterangan', ja.keterangan
        ) order by j.jam_mulai asc)
        from public.teaching_journals j
        join public.journal_attendances ja
          on ja.institution_id = j.institution_id
         and ja.journal_id = j.journal_id
         and ja.student_id = cs.student_id
         and ja.is_active = true
        join public.subjects sub
          on sub.institution_id = j.institution_id
         and sub.subject_id = j.subject_id
        where j.institution_id = p_inst_id
          and j.class_id = v_cls_id
          and j.tanggal = d.tanggal
          and j.is_active = true
      ), '[]'::jsonb) as mapel_items
    from class_students cs
    cross join active_dates d
    left join public.daily_bk_attendances bk
      on bk.institution_id = p_inst_id
     and bk.student_id = cs.student_id
     and bk.tanggal = d.tanggal
     and bk.is_active = true
  ),
  computed_day as (
    select
      student_id,
      tanggal,
      mapel_items,
      public.compute_daily_status(bk_status, mapel_items) as ds
    from per_day
  ),
  per_subject as (
    select
      ja.student_id,
      j.subject_id,
      sub.nama as subject_nama,
      count(*) filter (where ja.status = 'Hadir') as hadir,
      count(*) filter (where ja.status = 'Sakit') as sakit,
      count(*) filter (where ja.status = 'Izin') as izin,
      count(*) filter (where ja.status = 'Alpa') as alpa
    from public.teaching_journals j
    join public.journal_attendances ja
      on ja.institution_id = j.institution_id and ja.journal_id = j.journal_id and ja.is_active = true
    join public.subjects sub
      on sub.institution_id = j.institution_id and sub.subject_id = j.subject_id
    where j.institution_id = p_inst_id
      and j.class_id = v_cls_id
      and j.is_active = true
      and j.tanggal between p_tanggal_mulai and p_tanggal_selesai
    group by ja.student_id, j.subject_id, sub.nama
  )
  select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.nama asc), '[]'::jsonb)
    into v_students
    from (
      select
        cs.student_id,
        cs.nis,
        cs.nama,
        cs.jenis_kelamin,
        count(cd.tanggal) filter (where cd.ds->>'status' = 'Hadir') as hadir,
        count(cd.tanggal) filter (where cd.ds->>'status' = 'Sakit') as sakit,
        count(cd.tanggal) filter (where cd.ds->>'status' = 'Izin') as izin,
        count(cd.tanggal) filter (where cd.ds->>'status' = 'Alpa') as alpa,
        count(cd.tanggal) filter (where cd.ds->>'status' = 'Bolos') as bolos,
        count(cd.tanggal) filter (where cd.ds->>'status' = 'Perlu dicek') as perlu_dicek,
        count(cd.tanggal) filter (where cd.ds->>'status' = 'Belum diabsen') as belum_diabsen,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'tanggal', cd2.tanggal,
            'status', cd2.ds->>'status',
            'keterangan', cd2.ds->>'keterangan',
            'jumlah_mapel', (cd2.ds->>'jumlah_mapel')::int,
            'bolos_detail', cd2.ds->'bolos_detail'
          ) order by cd2.tanggal asc)
          from computed_day cd2
          where cd2.student_id = cs.student_id
        ), '[]'::jsonb) as harian,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'subject_id', ps.subject_id,
            'subject_nama', ps.subject_nama,
            'hadir', ps.hadir,
            'sakit', ps.sakit,
            'izin', ps.izin,
            'alpa', ps.alpa
          ) order by ps.subject_nama asc)
          from per_subject ps
          where ps.student_id = cs.student_id
        ), '[]'::jsonb) as per_mapel
      from class_students cs
      left join computed_day cd on cd.student_id = cs.student_id
      group by cs.student_id, cs.nis, cs.nama, cs.jenis_kelamin
    ) row_data;

  return jsonb_build_object(
    'academic_year_id', v_ay_id,
    'class_id', v_cls_id,
    'tanggal_mulai', p_tanggal_mulai,
    'tanggal_selesai', p_tanggal_selesai,
    'students', v_students
  );
end;
$function$;

revoke execute on function public.rpc_get_attendance_recap(text, text, text, text, date, date) from public, anon, authenticated;
grant execute on function public.rpc_get_attendance_recap(text, text, text, text, date, date) to service_role;

-- -----------------------------------------------------------------------------
-- 13. RPC: Daftar Kelas Aktif untuk Modul Absensi (SERVER, BK, WALI_KELAS)
--     - SERVER & BK: semua kelas aktif pada tahun ajaran milik semester tersebut.
--     - WALI_KELAS: hanya kelas aktif yang diwalikannya (jika juga SERVER/BK, semua).
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_absensi_classes(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_all boolean;
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_tahun text;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'BK', 'WALI_KELAS']);
  v_is_all := (v_roles && array['SERVER', 'BK']);

  if v_ay_id = '' then
    raise exception 'Semester wajib diisi.' using errcode = 'P0001';
  end if;

  select ay.nama into v_tahun
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = v_ay_id;

  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'class_id', t.class_id,
        'nama_kelas', t.nama_kelas,
        'tingkat', t.tingkat
      )
      order by t.tingkat asc, t.nama_kelas asc
    ),
    '[]'::jsonb
  )
    into v_result
    from (
      select
        c.class_id,
        c.nama_kelas,
        c.tingkat
      from public.classes c
      where c.institution_id = p_inst_id
        and c.nama_tahun_ajaran = v_tahun
        and c.is_active = true
        and (v_is_all or c.wali_user_id = p_actor_user_id)
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_absensi_classes(text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_absensi_classes(text, text, text) to service_role;

commit;
