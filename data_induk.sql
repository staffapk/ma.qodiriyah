-- =============================================================================
-- Staff Pendidik: Modul Data Induk (Tahap 1) - data_induk.sql
-- Jalankan file ini di Supabase > SQL Editor SETELAH schema.sql dan RPC selesai.
--
-- Catatan penting:
-- 1. Tidak menghapus, mengubah, atau mengosongkan tabel lama.
-- 2. Semua tabel baru memiliki institution_id dan foreign key komposit
--    untuk menjamin relasi antar tabel selalu berada dalam satu lembaga.
-- 3. RLS aktif tanpa policy; hak anon & authenticated dicabut; hanya service_role.
-- 4. Tidak ada operasi DELETE permanen pada data induk (gunakan is_active/status).
-- 5. Setiap perubahan melalui RPC dicatat ke public.audit_logs.
-- 6. Pesan kesalahan dan respons berbahasa Indonesia.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Prasyarat Unique Key Komposit pada Tabel Lama (Non-Destruktif)
--    Diperlukan agar FK komposit (institution_id, user_id) pada classes valid.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'users_institution_user_unique'
      and conrelid = 'public.users'::regclass
  ) then
    alter table public.users
      add constraint users_institution_user_unique unique (institution_id, user_id);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Tabel: academic_years (Tahun Ajaran)
--    Kolom: academic_year_id, institution_id, nama, semester (1/2), is_active
--    Aturan:
--    - Hanya satu tahun ajaran aktif per lembaga.
--    - Unik (institution_id, nama, semester).
-- -----------------------------------------------------------------------------
create table if not exists public.academic_years (
  academic_year_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  nama text not null,
  semester smallint not null check (semester in (1, 2)),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_years_pkey primary key (academic_year_id),
  constraint academic_years_inst_id_unique unique (institution_id, academic_year_id),
  constraint academic_years_inst_nama_semester_unique unique (institution_id, nama, semester)
);

-- Hanya boleh ada satu tahun ajaran aktif per lembaga
create unique index if not exists academic_years_one_active_per_inst
  on public.academic_years (institution_id)
  where is_active = true;

-- -----------------------------------------------------------------------------
-- 2. Tabel: classes (Kelas)
--    Kolom: class_id, institution_id, nama_tahun_ajaran, nama_kelas, tingkat,
--           wali_user_id, is_active
--    Aturan:
--    - Unik (institution_id, nama_tahun_ajaran, nama_kelas).
--    - Foreign key komposit menjamin wali kelas berasal dari lembaga yang sama.
-- -----------------------------------------------------------------------------
create table if not exists public.classes (
  class_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  nama_tahun_ajaran text not null,
  nama_kelas text not null,
  tingkat text not null,
  wali_user_id text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint classes_pkey primary key (class_id),
  constraint classes_inst_id_unique unique (institution_id, class_id),
  constraint classes_inst_tahun_nama_unique unique (institution_id, nama_tahun_ajaran, nama_kelas),
  constraint classes_inst_tahun_id_unique unique (institution_id, class_id, nama_tahun_ajaran),
  constraint classes_wali_same_inst_fk
    foreign key (institution_id, wali_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

create index if not exists idx_classes_wali
  on public.classes (institution_id, wali_user_id);

-- -----------------------------------------------------------------------------
-- 3. Tabel: students (Siswa)
--    Kolom: student_id, institution_id, nis, nisn (boleh kosong), nama,
--           jenis_kelamin, status (aktif/lulus/pindah)
--    Aturan:
--    - Unik (institution_id, nis).
--    - Unik (institution_id, nisn) saat nisn tidak null/kosong.
-- -----------------------------------------------------------------------------
create table if not exists public.students (
  student_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  nis text not null,
  nisn text,
  nama text not null,
  jenis_kelamin text not null check (jenis_kelamin in ('L', 'P')),
  status text not null default 'aktif' check (status in ('aktif', 'lulus', 'pindah')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint students_pkey primary key (student_id),
  constraint students_inst_id_unique unique (institution_id, student_id),
  constraint students_inst_nis_unique unique (institution_id, nis)
);

-- Unik lembaga + nisn (mengizinkan banyak nisn NULL/kosong)
create unique index if not exists students_inst_nisn_unique
  on public.students (institution_id, nisn)
  where nisn is not null and btrim(nisn) <> '';

-- -----------------------------------------------------------------------------
-- 4. Tabel: enrollments (Riwayat Penempatan Kelas Siswa)
--    Kolom: enrollment_id, institution_id, student_id, class_id, nama_tahun_ajaran
--    Aturan:
--    - Satu siswa hanya satu kelas per tahun ajaran (unique institution_id, student_id, nama_tahun_ajaran).
--    - Riwayat lama tidak tertimpa (gunakan tahun ajaran baru untuk naik kelas).
--    - Foreign key komposit menjamin siswa, kelas, dan tahun ajaran satu lembaga.
-- -----------------------------------------------------------------------------
create table if not exists public.enrollments (
  enrollment_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  student_id text not null,
  class_id text not null,
  nama_tahun_ajaran text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint enrollments_pkey primary key (enrollment_id),
  constraint enrollments_one_class_per_year_unique
    unique (institution_id, student_id, nama_tahun_ajaran),
  constraint enrollments_student_same_inst_fk
    foreign key (institution_id, student_id)
    references public.students (institution_id, student_id)
    on delete restrict,
  constraint enrollments_class_same_inst_year_fk
    foreign key (institution_id, class_id, nama_tahun_ajaran)
    references public.classes (institution_id, class_id, nama_tahun_ajaran)
    on delete restrict
);

create index if not exists idx_enrollments_class
  on public.enrollments (institution_id, class_id);

-- -----------------------------------------------------------------------------
-- 5. Keamanan Tabel Baru: RLS Aktif Tanpa Policy + Cabut Hak anon/authenticated
-- -----------------------------------------------------------------------------
alter table public.academic_years enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.enrollments enable row level security;

revoke all on table public.academic_years from anon, authenticated;
revoke all on table public.classes from anon, authenticated;
revoke all on table public.students from anon, authenticated;
revoke all on table public.enrollments from anon, authenticated;

grant all on table public.academic_years to service_role;
grant all on table public.classes to service_role;
grant all on table public.students to service_role;
grant all on table public.enrollments to service_role;

-- -----------------------------------------------------------------------------
-- 6. Helper Validasi Sesi & Peran (Server-side only)
--    institution_id dan peran WAJIB diambil dari sesi di server.
-- -----------------------------------------------------------------------------
create or replace function public.assert_data_induk_role(
  p_inst_id text,
  p_user_id text,
  p_allowed_roles text[]
)
returns text[]
language plpgsql
stable
as $$
declare
  v_roles text[];
  v_user_active boolean;
begin
  if p_inst_id is null or btrim(p_inst_id) = '' or p_user_id is null or btrim(p_user_id) = '' then
    raise exception 'Sesi tidak valid. Silakan masuk kembali.' using errcode = 'P0001';
  end if;

  select u.is_active into v_user_active
    from public.users u
   where u.institution_id = p_inst_id
     and u.user_id = p_user_id;

  if not found or not coalesce(v_user_active, false) then
    raise exception 'Akun tidak aktif atau tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(distinct ur.role_code), '{}'::text[]) into v_roles
    from public.user_roles ur
   where ur.institution_id = p_inst_id
     and ur.user_id = p_user_id
     and ur.is_active = true;

  if not (v_roles && p_allowed_roles) then
    raise exception 'Akses ditolak. Peran Anda tidak memiliki izin untuk operasi ini.' using errcode = 'P0001';
  end if;

  return v_roles;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Trigger Pencegahan Hapus Permanen (Soft/Status Only)
-- -----------------------------------------------------------------------------
create or replace function public.prevent_hard_delete_data_induk()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Penghapusan permanen data induk tidak diizinkan. Gunakan status atau nonaktifkan data.' using errcode = 'P0001';
end;
$$;

drop trigger if exists trg_no_delete_academic_years on public.academic_years;
create trigger trg_no_delete_academic_years
  before delete on public.academic_years
  for each row execute function public.prevent_hard_delete_data_induk();

drop trigger if exists trg_no_delete_classes on public.classes;
create trigger trg_no_delete_classes
  before delete on public.classes
  for each row execute function public.prevent_hard_delete_data_induk();

drop trigger if exists trg_no_delete_students on public.students;
create trigger trg_no_delete_students
  before delete on public.students
  for each row execute function public.prevent_hard_delete_data_induk();

drop trigger if exists trg_no_delete_enrollments on public.enrollments;
create trigger trg_no_delete_enrollments
  before delete on public.enrollments
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 8. RPC Data Induk (SERVER: Tambah & Ubah; WALI_KELAS: Lihat Kelas & Siswanya)
--    Semua parameter p_inst_id, p_actor_user_id, p_actor_username disuplai oleh
--    Edge Function dari sesi server (bukan dari browser).
-- -----------------------------------------------------------------------------

-- 8.1 Tambah / Ubah Tahun Ajaran (Khusus SERVER)
create or replace function public.rpc_save_academic_year(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_nama text,
  p_semester smallint,
  p_is_active boolean
)
returns jsonb
language plpgsql
as $$
declare
  v_id text;
  v_nama text := btrim(coalesce(p_nama, ''));
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_nama = '' then
    raise exception 'Nama tahun ajaran wajib diisi.' using errcode = 'P0001';
  end if;
  if p_semester not in (1, 2) then
    raise exception 'Semester harus bernilai 1 atau 2.' using errcode = 'P0001';
  end if;

  if coalesce(p_is_active, false) then
    update public.academic_years
       set is_active = false, updated_at = v_now
     where institution_id = p_inst_id
       and is_active = true
       and (p_academic_year_id is null or academic_year_id <> p_academic_year_id);
  end if;

  if p_academic_year_id is null or btrim(p_academic_year_id) = '' then
    v_id := 'AYR-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.academic_years (
      academic_year_id, institution_id, nama, semester, is_active, created_at, updated_at
    ) values (
      v_id, p_inst_id, v_nama, p_semester, coalesce(p_is_active, false), v_now, v_now
    );
    v_action := 'CREATE_ACADEMIC_YEAR';
  else
    v_id := p_academic_year_id;
    update public.academic_years
       set nama = v_nama,
           semester = p_semester,
           is_active = coalesce(p_is_active, false),
           updated_at = v_now
     where institution_id = p_inst_id
       and academic_year_id = v_id;
    if not found then
      raise exception 'Tahun ajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    v_action := 'UPDATE_ACADEMIC_YEAR';
  end if;

  insert into public.audit_logs (audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at)
  values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object('nama', v_nama, 'semester', p_semester, 'is_active', coalesce(p_is_active, false))::text,
    v_now
  );

  return jsonb_build_object('academic_year_id', v_id, 'action', v_action);
end;
$$;

-- 8.2 Tambah / Ubah Kelas (Khusus SERVER)
create or replace function public.rpc_save_class(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_class_id text,
  p_nama_tahun_ajaran text,
  p_nama_kelas text,
  p_tingkat text,
  p_wali_user_id text,
  p_is_active boolean
)
returns jsonb
language plpgsql
as $$
declare
  v_id text;
  v_tahun text := btrim(coalesce(p_nama_tahun_ajaran, ''));
  v_nama text := btrim(coalesce(p_nama_kelas, ''));
  v_tingkat text := btrim(coalesce(p_tingkat, ''));
  v_wali text := nullif(btrim(coalesce(p_wali_user_id, '')), '');
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_tahun = '' or v_nama = '' or v_tingkat = '' then
    raise exception 'Nama tahun ajaran, nama kelas, dan tingkat wajib diisi.' using errcode = 'P0001';
  end if;

  if p_class_id is null or btrim(p_class_id) = '' then
    v_id := 'CLS-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.classes (
      class_id, institution_id, nama_tahun_ajaran, nama_kelas, tingkat, wali_user_id, is_active, created_at, updated_at
    ) values (
      v_id, p_inst_id, v_tahun, v_nama, v_tingkat, v_wali, coalesce(p_is_active, true), v_now, v_now
    );
    v_action := 'CREATE_CLASS';
  else
    v_id := p_class_id;
    update public.classes
       set nama_tahun_ajaran = v_tahun,
           nama_kelas = v_nama,
           tingkat = v_tingkat,
           wali_user_id = v_wali,
           is_active = coalesce(p_is_active, true),
           updated_at = v_now
     where institution_id = p_inst_id
       and class_id = v_id;
    if not found then
      raise exception 'Kelas tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    v_action := 'UPDATE_CLASS';
  end if;

  insert into public.audit_logs (audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at)
  values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object(
      'nama_tahun_ajaran', v_tahun,
      'nama_kelas', v_nama,
      'tingkat', v_tingkat,
      'wali_user_id', v_wali,
      'is_active', coalesce(p_is_active, true)
    )::text,
    v_now
  );

  return jsonb_build_object('class_id', v_id, 'action', v_action);
end;
$$;

-- 8.3 Tambah / Ubah Siswa (Khusus SERVER)
create or replace function public.rpc_save_student(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_student_id text,
  p_nis text,
  p_nisn text,
  p_nama text,
  p_jenis_kelamin text,
  p_status text
)
returns jsonb
language plpgsql
as $$
declare
  v_id text;
  v_nis text := btrim(coalesce(p_nis, ''));
  v_nisn text := nullif(btrim(coalesce(p_nisn, '')), '');
  v_nama text := btrim(coalesce(p_nama, ''));
  v_jk text := upper(btrim(coalesce(p_jenis_kelamin, '')));
  v_status text := lower(btrim(coalesce(p_status, 'aktif')));
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if v_nis = '' or v_nama = '' then
    raise exception 'NIS dan nama siswa wajib diisi.' using errcode = 'P0001';
  end if;
  if v_jk not in ('L', 'P') then
    raise exception 'Jenis kelamin harus L atau P.' using errcode = 'P0001';
  end if;
  if v_status not in ('aktif', 'lulus', 'pindah') then
    raise exception 'Status siswa harus aktif, lulus, atau pindah.' using errcode = 'P0001';
  end if;

  if p_student_id is null or btrim(p_student_id) = '' then
    v_id := 'STD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.students (
      student_id, institution_id, nis, nisn, nama, jenis_kelamin, status, created_at, updated_at
    ) values (
      v_id, p_inst_id, v_nis, v_nisn, v_nama, v_jk, v_status, v_now, v_now
    );
    v_action := 'CREATE_STUDENT';
  else
    v_id := p_student_id;
    update public.students
       set nis = v_nis,
           nisn = v_nisn,
           nama = v_nama,
           jenis_kelamin = v_jk,
           status = v_status,
           updated_at = v_now
     where institution_id = p_inst_id
       and student_id = v_id;
    if not found then
      raise exception 'Data siswa tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    v_action := 'UPDATE_STUDENT';
  end if;

  insert into public.audit_logs (audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at)
  values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object(
      'nis', v_nis,
      'nisn', v_nisn,
      'nama', v_nama,
      'jenis_kelamin', v_jk,
      'status', v_status
    )::text,
    v_now
  );

  return jsonb_build_object('student_id', v_id, 'action', v_action);
end;
$$;

-- 8.4 Tambah / Ubah Penempatan Kelas Siswa (Khusus SERVER)
--     Riwayat tahun ajaran lama tetap tersimpan dan tidak tertimpa.
create or replace function public.rpc_save_enrollment(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_student_id text,
  p_class_id text,
  p_nama_tahun_ajaran text
)
returns jsonb
language plpgsql
as $$
declare
  v_id text;
  v_tahun text := btrim(coalesce(p_nama_tahun_ajaran, ''));
  v_action text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if coalesce(p_student_id, '') = '' or coalesce(p_class_id, '') = '' or v_tahun = '' then
    raise exception 'Siswa, kelas, dan nama tahun ajaran wajib diisi.' using errcode = 'P0001';
  end if;

  select enrollment_id into v_id
    from public.enrollments
   where institution_id = p_inst_id
     and student_id = p_student_id
     and nama_tahun_ajaran = v_tahun;

  if not found then
    v_id := 'ENR-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.enrollments (
      enrollment_id, institution_id, student_id, class_id, nama_tahun_ajaran, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_student_id, p_class_id, v_tahun, v_now, v_now
    );
    v_action := 'CREATE_ENROLLMENT';
  else
    update public.enrollments
       set class_id = p_class_id,
           updated_at = v_now
     where institution_id = p_inst_id
       and enrollment_id = v_id;
    v_action := 'UPDATE_ENROLLMENT';
  end if;

  insert into public.audit_logs (audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at)
  values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    json_build_object(
      'student_id', p_student_id,
      'class_id', p_class_id,
      'nama_tahun_ajaran', v_tahun
    )::text,
    v_now
  );

  return jsonb_build_object('enrollment_id', v_id, 'action', v_action);
end;
$$;

-- 8.5 Lihat Daftar Kelas (SERVER: semua kelas di lembaga; WALI_KELAS: hanya kelasnya)
create or replace function public.rpc_get_classes(
  p_inst_id text,
  p_actor_user_id text,
  p_nama_tahun_ajaran text default null
)
returns jsonb
language plpgsql
stable
as $$
declare
  v_roles text[];
  v_is_server boolean;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama_tahun_ajaran desc, t.tingkat asc, t.nama_kelas asc), '[]'::jsonb)
    into v_result
    from (
      select
        c.class_id,
        c.institution_id,
        c.nama_tahun_ajaran,
        c.nama_kelas,
        c.tingkat,
        c.wali_user_id,
        c.is_active,
        c.created_at,
        c.updated_at
      from public.classes c
      where c.institution_id = p_inst_id
        and (p_nama_tahun_ajaran is null or btrim(p_nama_tahun_ajaran) = '' or c.nama_tahun_ajaran = btrim(p_nama_tahun_ajaran))
        and (v_is_server or c.wali_user_id = p_actor_user_id)
    ) t;

  return v_result;
end;
$$;

-- 8.6 Lihat Daftar Siswa (SERVER: semua siswa; WALI_KELAS: hanya siswa di kelasnya)
create or replace function public.rpc_get_students(
  p_inst_id text,
  p_actor_user_id text,
  p_class_id text default null
)
returns jsonb
language plpgsql
stable
as $$
declare
  v_roles text[];
  v_is_server boolean;
  v_result jsonb;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WALI_KELAS']);
  v_is_server := (v_roles && array['SERVER']);

  if v_is_server then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.nama asc), '[]'::jsonb)
      into v_result
      from (
        select distinct
          s.student_id,
          s.institution_id,
          s.nis,
          s.nisn,
          s.nama,
          s.jenis_kelamin,
          s.status,
          s.created_at,
          s.updated_at
        from public.students s
        left join public.enrollments e
          on e.institution_id = s.institution_id
         and e.student_id = s.student_id
        where s.institution_id = p_inst_id
          and (p_class_id is null or btrim(p_class_id) = '' or e.class_id = btrim(p_class_id))
      ) t;
  else
    select coalesce(jsonb_agg(to_jsonb(t) order by t.nama asc), '[]'::jsonb)
      into v_result
      from (
        select distinct
          s.student_id,
          s.institution_id,
          s.nis,
          s.nisn,
          s.nama,
          s.jenis_kelamin,
          s.status,
          e.class_id,
          c.nama_kelas,
          c.nama_tahun_ajaran,
          s.created_at,
          s.updated_at
        from public.students s
        join public.enrollments e
          on e.institution_id = s.institution_id
         and e.student_id = s.student_id
        join public.classes c
          on c.institution_id = e.institution_id
         and c.class_id = e.class_id
        where s.institution_id = p_inst_id
          and c.wali_user_id = p_actor_user_id
          and (p_class_id is null or btrim(p_class_id) = '' or c.class_id = btrim(p_class_id))
      ) t;
  end if;

  return v_result;
end;
$$;

-- Hak eksekusi RPC hanya untuk service_role (Edge Function)
revoke all on function public.assert_data_induk_role(text, text, text[]) from public, anon, authenticated;
revoke all on function public.rpc_save_academic_year(text, text, text, text, text, smallint, boolean) from public, anon, authenticated;
revoke all on function public.rpc_save_class(text, text, text, text, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.rpc_save_student(text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_save_enrollment(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_classes(text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_students(text, text, text) from public, anon, authenticated;

grant execute on function public.assert_data_induk_role(text, text, text[]) to service_role;
grant execute on function public.rpc_save_academic_year(text, text, text, text, text, smallint, boolean) to service_role;
grant execute on function public.rpc_save_class(text, text, text, text, text, text, text, text, boolean) to service_role;
grant execute on function public.rpc_save_student(text, text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.rpc_save_enrollment(text, text, text, text, text, text) to service_role;
grant execute on function public.rpc_get_classes(text, text, text) to service_role;
grant execute on function public.rpc_get_students(text, text, text) to service_role;

-- 8.7 Penempatan banyak siswa: berhasil semua atau batal semua
create or replace function public.rpc_bulk_enroll_students(
  p_inst_id text, p_actor_user_id text, p_actor_username text,
  p_class_id text, p_nama_tahun_ajaran text, p_student_ids text[]
)
returns jsonb
language plpgsql
as $$
declare
  v_sid text;
  v_results jsonb := '[]'::jsonb;
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);
  foreach v_sid in array p_student_ids loop
    v_results := v_results || jsonb_build_array(
      jsonb_build_object('student_id', v_sid) || public.rpc_save_enrollment(
        p_inst_id, p_actor_user_id, p_actor_username, v_sid, p_class_id, p_nama_tahun_ajaran));
  end loop;
  return v_results;
end;
$$;

revoke all on function public.rpc_bulk_enroll_students(text, text, text, text, text, text[]) from public, anon, authenticated;
grant execute on function public.rpc_bulk_enroll_students(text, text, text, text, text, text[]) to service_role;

commit;
