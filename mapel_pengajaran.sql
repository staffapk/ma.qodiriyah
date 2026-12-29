-- =============================================================================
-- MODUL MATA PELAJARAN DAN PEMBAGIAN MENGAJAR (Staff Pendidik Beta)
-- File: mapel_pengajaran.sql
--
-- Ketentuan keamanan & integritas:
-- 1. Tidak menghapus atau mengosongkan tabel/data lama.
-- 2. RLS aktif tanpa policy, hak anon/authenticated dicabut, hanya service_role.
-- 3. Tidak ada hapus permanen (trigger prevent_hard_delete_data_induk).
-- 4. Foreign key menjamin institution_id sama untuk kelas, mapel, guru, dan tahun ajaran.
-- 5. Kelas harus berasal dari tahun ajaran yang sama dengan semester yang dipilih.
-- 6. Satu mapel di satu kelas pada satu semester hanya punya satu guru aktif.
-- 7. Semua perubahan data dicatat ke public.audit_logs.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Pastikan unique constraint komposit pada academic_years tersedia untuk FK
--    (institution_id, academic_year_id, nama)
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'academic_years_inst_id_nama_unique'
      and conrelid = 'public.academic_years'::regclass
  ) then
    alter table public.academic_years
      add constraint academic_years_inst_id_nama_unique
      unique (institution_id, academic_year_id, nama);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Tabel public.subjects (Mata Pelajaran)
-- -----------------------------------------------------------------------------
create table if not exists public.subjects (
  subject_id text primary key,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  kode text not null,
  nama text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subjects_inst_id_unique unique (institution_id, subject_id),
  constraint subjects_inst_kode_unique unique (institution_id, kode),
  constraint subjects_inst_nama_unique unique (institution_id, nama)
);

-- Index unik case-insensitive & trimmed (tambahan perlindungan)
create unique index if not exists subjects_inst_kode_lower_unique
  on public.subjects (institution_id, lower(btrim(kode)));
create unique index if not exists subjects_inst_nama_lower_unique
  on public.subjects (institution_id, lower(btrim(nama)));

alter table public.subjects enable row level security;
revoke all on table public.subjects from public, anon, authenticated;
grant all on table public.subjects to service_role;

drop trigger if exists trg_no_delete_subjects on public.subjects;
create trigger trg_no_delete_subjects
  before delete on public.subjects
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 3. Tabel public.teaching_assignments (Pembagian Mengajar)
-- -----------------------------------------------------------------------------
create table if not exists public.teaching_assignments (
  assignment_id text primary key,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  nama_tahun_ajaran text not null,
  class_id text not null,
  subject_id text not null,
  teacher_user_id text not null,
  jam_per_minggu smallint null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teaching_assignments_jam_check check (jam_per_minggu is null or (jam_per_minggu >= 0 and jam_per_minggu <= 100)),
  constraint teaching_assignments_ay_same_inst_year_fk
    foreign key (institution_id, academic_year_id, nama_tahun_ajaran)
    references public.academic_years (institution_id, academic_year_id, nama)
    on delete restrict,
  constraint teaching_assignments_class_same_inst_year_fk
    foreign key (institution_id, class_id, nama_tahun_ajaran)
    references public.classes (institution_id, class_id, nama_tahun_ajaran)
    on delete restrict,
  constraint teaching_assignments_subject_same_inst_fk
    foreign key (institution_id, subject_id)
    references public.subjects (institution_id, subject_id)
    on delete restrict,
  constraint teaching_assignments_teacher_same_inst_fk
    foreign key (institution_id, teacher_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

-- Satu mapel di satu kelas pada satu semester hanya boleh punya SATU guru aktif
create unique index if not exists teaching_assignments_one_active_per_class_subject_sem
  on public.teaching_assignments (institution_id, academic_year_id, class_id, subject_id)
  where (is_active = true);

create index if not exists idx_ta_inst_ay on public.teaching_assignments (institution_id, academic_year_id);
create index if not exists idx_ta_inst_class on public.teaching_assignments (institution_id, class_id);
create index if not exists idx_ta_inst_teacher on public.teaching_assignments (institution_id, teacher_user_id);

alter table public.teaching_assignments enable row level security;
revoke all on table public.teaching_assignments from public, anon, authenticated;
grant all on table public.teaching_assignments to service_role;

drop trigger if exists trg_no_delete_teaching_assignments on public.teaching_assignments;
create trigger trg_no_delete_teaching_assignments
  before delete on public.teaching_assignments
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 4. Fungsi RPC Modul Mata Pelajaran & Pembagian Mengajar
--    Semua fungsi: REVOKE EXECUTE dari public, anon, authenticated; GRANT ke service_role
-- -----------------------------------------------------------------------------

-- 4a. Simpan (tambah/ubah) Mata Pelajaran — khusus SERVER
create or replace function public.rpc_save_subject(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_subject_id text,
  p_kode text,
  p_nama text,
  p_is_active boolean
) returns jsonb
language plpgsql
as $function$
declare
  v_id text;
  v_kode text := upper(btrim(coalesce(p_kode, '')));
  v_nama text := btrim(coalesce(p_nama, ''));
  v_active boolean := coalesce(p_is_active, true);
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_kode = '' or v_nama = '' then
    raise exception 'Kode dan nama mata pelajaran wajib diisi.' using errcode = 'P0001';
  end if;

  if p_subject_id is null or btrim(p_subject_id) = '' then
    v_id := 'SBJ-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.subjects (
      subject_id, institution_id, kode, nama, is_active, created_at, updated_at
    ) values (
      v_id, p_inst_id, v_kode, v_nama, v_active, v_now, v_now
    );
    v_action := 'CREATE_SUBJECT';
  else
    v_id := btrim(p_subject_id);
    update public.subjects
       set kode = v_kode,
           nama = v_nama,
           is_active = v_active,
           updated_at = v_now
     where institution_id = p_inst_id
       and subject_id = v_id;
    if not found then
      raise exception 'Mata pelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    v_action := 'UPDATE_SUBJECT';
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object('kode', v_kode, 'nama', v_nama, 'is_active', v_active)::text,
    v_now
  );

  return jsonb_build_object('subject_id', v_id, 'action', v_action);
end;
$function$;

revoke execute on function public.rpc_save_subject(text, text, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.rpc_save_subject(text, text, text, text, text, text, boolean) to service_role;

-- 4b. Daftar Mata Pelajaran — SERVER, GURU_MAPEL, WALI_KELAS
create or replace function public.rpc_get_subjects(
  p_inst_id text,
  p_actor_user_id text,
  p_only_active boolean default false
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_result jsonb;
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'GURU_MAPEL', 'WALI_KELAS']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        s.subject_id,
        s.institution_id,
        s.kode,
        s.nama,
        s.is_active,
        s.created_at,
        s.updated_at
      from public.subjects s
      where s.institution_id = p_inst_id
        and (not coalesce(p_only_active, false) or s.is_active = true)
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_subjects(text, text, boolean) from public, anon, authenticated;
grant execute on function public.rpc_get_subjects(text, text, boolean) to service_role;

-- 4c. Simpan (tambah/ubah) Pembagian Mengajar — khusus SERVER
create or replace function public.rpc_save_teaching_assignment(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_assignment_id text,
  p_academic_year_id text,
  p_class_id text,
  p_subject_id text,
  p_teacher_user_id text,
  p_jam_per_minggu smallint default null,
  p_is_active boolean default true
) returns jsonb
language plpgsql
as $function$
declare
  v_id text;
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_cls_id text := btrim(coalesce(p_class_id, ''));
  v_sbj_id text := btrim(coalesce(p_subject_id, ''));
  v_teacher_id text := btrim(coalesce(p_teacher_user_id, ''));
  v_active boolean := coalesce(p_is_active, true);
  v_tahun text;
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_ay_id = '' or v_cls_id = '' or v_sbj_id = '' or v_teacher_id = '' then
    raise exception 'Semester, kelas, mata pelajaran, dan guru wajib diisi.' using errcode = 'P0001';
  end if;

  if p_jam_per_minggu is not null and (p_jam_per_minggu < 0 or p_jam_per_minggu > 100) then
    raise exception 'Jam per minggu harus antara 0 sampai 100.' using errcode = 'P0001';
  end if;

  -- Ambil nama_tahun_ajaran dari academic_years milik lembaga ini
  select ay.nama into v_tahun
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = v_ay_id;
  if not found then
    raise exception 'Tahun ajaran/semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  -- Pastikan guru ada di lembaga ini
  if not exists (
    select 1 from public.users u
     where u.institution_id = p_inst_id
       and u.user_id = v_teacher_id
  ) then
    raise exception 'Guru tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if p_assignment_id is null or btrim(p_assignment_id) = '' then
    v_id := 'TAS-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.teaching_assignments (
      assignment_id, institution_id, academic_year_id, nama_tahun_ajaran,
      class_id, subject_id, teacher_user_id, jam_per_minggu, is_active, created_at, updated_at
    ) values (
      v_id, p_inst_id, v_ay_id, v_tahun,
      v_cls_id, v_sbj_id, v_teacher_id, p_jam_per_minggu, v_active, v_now, v_now
    );
    v_action := 'CREATE_TEACHING_ASSIGNMENT';
  else
    v_id := btrim(p_assignment_id);
    update public.teaching_assignments
       set academic_year_id = v_ay_id,
           nama_tahun_ajaran = v_tahun,
           class_id = v_cls_id,
           subject_id = v_sbj_id,
           teacher_user_id = v_teacher_id,
           jam_per_minggu = p_jam_per_minggu,
           is_active = v_active,
           updated_at = v_now
     where institution_id = p_inst_id
       and assignment_id = v_id;
    if not found then
      raise exception 'Data pembagian mengajar tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    v_action := 'UPDATE_TEACHING_ASSIGNMENT';
  end if;

  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object(
      'academic_year_id', v_ay_id,
      'nama_tahun_ajaran', v_tahun,
      'class_id', v_cls_id,
      'subject_id', v_sbj_id,
      'teacher_user_id', v_teacher_id,
      'jam_per_minggu', p_jam_per_minggu,
      'is_active', v_active
    )::text,
    v_now
  );

  return jsonb_build_object('assignment_id', v_id, 'action', v_action);
end;
$function$;

revoke execute on function public.rpc_save_teaching_assignment(text, text, text, text, text, text, text, text, smallint, boolean) from public, anon, authenticated;
grant execute on function public.rpc_save_teaching_assignment(text, text, text, text, text, text, text, text, smallint, boolean) to service_role;

-- 4d. Daftar Pembagian Mengajar — SERVER (semua), GURU_MAPEL (miliknya), WALI_KELAS (kelasnya)
create or replace function public.rpc_get_teaching_assignments(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text default null,
  p_class_id text default null,
  p_teacher_user_id text default null
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'GURU_MAPEL', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama_tahun_ajaran desc, t.semester desc, t.tingkat asc, t.nama_kelas asc, t.subject_nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        ta.assignment_id,
        ta.institution_id,
        ta.academic_year_id,
        ay.nama as nama_tahun_ajaran,
        ay.semester,
        ta.class_id,
        c.nama_kelas,
        c.tingkat,
        c.wali_user_id,
        ta.subject_id,
        s.kode as subject_kode,
        s.nama as subject_nama,
        ta.teacher_user_id,
        coalesce(sp.full_name, u.username) as teacher_name,
        u.username as teacher_username,
        ta.jam_per_minggu,
        ta.is_active,
        ta.created_at,
        ta.updated_at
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
      join public.users u
        on u.institution_id = ta.institution_id
       and u.user_id = ta.teacher_user_id
      left join public.staff_profiles sp
        on sp.institution_id = ta.institution_id
       and sp.user_id = ta.teacher_user_id
      where ta.institution_id = p_inst_id
        and (p_academic_year_id is null or btrim(p_academic_year_id) = '' or ta.academic_year_id = btrim(p_academic_year_id))
        and (p_class_id is null or btrim(p_class_id) = '' or ta.class_id = btrim(p_class_id))
        and (p_teacher_user_id is null or btrim(p_teacher_user_id) = '' or ta.teacher_user_id = btrim(p_teacher_user_id))
        and (
          v_is_server
          or ( (v_roles && array['GURU_MAPEL']) and ta.teacher_user_id = p_actor_user_id )
          or ( (v_roles && array['WALI_KELAS']) and c.wali_user_id = p_actor_user_id )
        )
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_teaching_assignments(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_teaching_assignments(text, text, text, text, text) to service_role;

-- 4e. Daftar Siswa di kelas yang diajar guru (khusus GURU_MAPEL / SERVER)
--     Mengembalikan hanya NIS, nama, jenis_kelamin (dan info kelas).
create or replace function public.rpc_get_my_class_students(
  p_inst_id text,
  p_actor_user_id text,
  p_class_id text,
  p_academic_year_id text default null
) returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_cls_id text := btrim(coalesce(p_class_id, ''));
  v_has_access boolean := false;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'GURU_MAPEL', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);

  if v_cls_id = '' then
    raise exception 'ID kelas wajib diisi.' using errcode = 'P0001';
  end if;

  if v_is_server then
    v_has_access := true;
  else
    select exists(
      select 1
        from public.classes c
       where c.institution_id = p_inst_id
         and c.class_id = v_cls_id
         and (
           ( (v_roles && array['WALI_KELAS']) and c.wali_user_id = p_actor_user_id )
           or exists (
             select 1 from public.teaching_assignments ta
              where ta.institution_id = p_inst_id
                and ta.class_id = v_cls_id
                and ta.teacher_user_id = p_actor_user_id
                and ta.is_active = true
                and (p_academic_year_id is null or btrim(p_academic_year_id) = '' or ta.academic_year_id = btrim(p_academic_year_id))
           )
         )
    ) into v_has_access;
  end if;

  if not v_has_access then
    raise exception 'Akses ditolak. Anda tidak mengajar atau menjadi wali di kelas ini.' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        s.nis,
        s.nama,
        s.jenis_kelamin
      from public.students s
      join public.enrollments e
        on e.institution_id = s.institution_id
       and e.student_id = s.student_id
      where s.institution_id = p_inst_id
        and e.class_id = v_cls_id
        and s.status = 'aktif'
    ) t;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_my_class_students(text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_my_class_students(text, text, text, text) to service_role;

-- 4f. Salin Pembagian Mengajar dari semester lain (pratinjau atau eksekusi, tanpa menimpa)
create or replace function public.rpc_copy_teaching_assignments(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_from_academic_year_id text,
  p_to_academic_year_id text,
  p_preview boolean default true
) returns jsonb
language plpgsql
as $function$
declare
  v_from_id text := btrim(coalesce(p_from_academic_year_id, ''));
  v_to_id text := btrim(coalesce(p_to_academic_year_id, ''));
  v_from_tahun text;
  v_to_tahun text;
  v_row record;
  v_items jsonb := '[]'::jsonb;
  v_copied int := 0;
  v_skipped int := 0;
  v_exists boolean;
  v_target_class_id text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_from_id = '' or v_to_id = '' then
    raise exception 'Semester asal dan semester tujuan wajib diisi.' using errcode = 'P0001';
  end if;
  if v_from_id = v_to_id then
    raise exception 'Semester asal dan semester tujuan tidak boleh sama.' using errcode = 'P0001';
  end if;

  select nama into v_from_tahun from public.academic_years
   where institution_id = p_inst_id and academic_year_id = v_from_id;
  if not found then
    raise exception 'Semester asal tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select nama into v_to_tahun from public.academic_years
   where institution_id = p_inst_id and academic_year_id = v_to_id;
  if not found then
    raise exception 'Semester tujuan tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  for v_row in
    select
      ta.class_id,
      c.nama_kelas,
      ta.subject_id,
      s.nama as subject_nama,
      ta.teacher_user_id,
      coalesce(sp.full_name, u.username) as teacher_name,
      ta.jam_per_minggu
    from public.teaching_assignments ta
    join public.classes c on c.institution_id = ta.institution_id and c.class_id = ta.class_id
    join public.subjects s on s.institution_id = ta.institution_id and s.subject_id = ta.subject_id
    join public.users u on u.institution_id = ta.institution_id and u.user_id = ta.teacher_user_id
    left join public.staff_profiles sp on sp.institution_id = ta.institution_id and sp.user_id = ta.teacher_user_id
    where ta.institution_id = p_inst_id
      and ta.academic_year_id = v_from_id
      and ta.is_active = true
      and c.is_active = true
      and s.is_active = true
    order by c.nama_kelas asc, s.nama asc
  loop
    -- Cari kelas dengan nama sama di tahun ajaran tujuan
    select c2.class_id into v_target_class_id
      from public.classes c2
     where c2.institution_id = p_inst_id
       and c2.nama_tahun_ajaran = v_to_tahun
       and c2.nama_kelas = v_row.nama_kelas
       and c2.is_active = true
     limit 1;

    if v_target_class_id is null then
      v_skipped := v_skipped + 1;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'nama_kelas', v_row.nama_kelas,
        'subject_nama', v_row.subject_nama,
        'teacher_name', v_row.teacher_name,
        'jam_per_minggu', v_row.jam_per_minggu,
        'status', 'skip_kelas_tidak_ada'
      ));
      continue;
    end if;

    select exists(
      select 1 from public.teaching_assignments ta2
       where ta2.institution_id = p_inst_id
         and ta2.academic_year_id = v_to_id
         and ta2.class_id = v_target_class_id
         and ta2.subject_id = v_row.subject_id
         and ta2.is_active = true
    ) into v_exists;

    if v_exists then
      v_skipped := v_skipped + 1;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'nama_kelas', v_row.nama_kelas,
        'subject_nama', v_row.subject_nama,
        'teacher_name', v_row.teacher_name,
        'jam_per_minggu', v_row.jam_per_minggu,
        'status', 'skip_sudah_ada'
      ));
      continue;
    end if;

    v_copied := v_copied + 1;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'nama_kelas', v_row.nama_kelas,
      'subject_nama', v_row.subject_nama,
      'teacher_name', v_row.teacher_name,
      'jam_per_minggu', v_row.jam_per_minggu,
      'status', case when coalesce(p_preview, true) then 'akan_disalin' else 'disalin' end
    ));

    if not coalesce(p_preview, true) then
      insert into public.teaching_assignments (
        assignment_id, institution_id, academic_year_id, nama_tahun_ajaran,
        class_id, subject_id, teacher_user_id, jam_per_minggu, is_active, created_at, updated_at
      ) values (
        'TAS-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
        p_inst_id, v_to_id, v_to_tahun,
        v_target_class_id, v_row.subject_id, v_row.teacher_user_id, v_row.jam_per_minggu, true, v_now, v_now
      );
    end if;
  end loop;

  if not coalesce(p_preview, true) then
    insert into public.audit_logs (
      audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
    ) values (
      'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
      p_inst_id, p_actor_user_id, p_actor_username, 'COPY_TEACHING_ASSIGNMENTS', v_to_id,
      json_build_object(
        'from_academic_year_id', v_from_id,
        'to_academic_year_id', v_to_id,
        'copied', v_copied,
        'skipped', v_skipped
      )::text,
      v_now
    );
  end if;

  return jsonb_build_object(
    'preview', coalesce(p_preview, true),
    'from_academic_year_id', v_from_id,
    'to_academic_year_id', v_to_id,
    'total_copied', v_copied,
    'total_skipped', v_skipped,
    'items', v_items
  );
end;
$function$;

revoke execute on function public.rpc_copy_teaching_assignments(text, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.rpc_copy_teaching_assignments(text, text, text, text, text, boolean) to service_role;
