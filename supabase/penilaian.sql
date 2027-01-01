-- =============================================================================
-- Staff Pendidik: Modul Penilaian (Tahap 1) - supabase/penilaian.sql
--
-- Prasyarat (urutan pasang):
--   1. SQL Fase 1 (institutions, users, user_roles, staff_profiles, audit_logs)
--   2. supabase/data_induk.sql (academic_years, classes, students, enrollments,
--      assert_data_induk_role, prevent_hard_delete_data_induk)
--   3. supabase/mapel_pengajaran.sql (subjects, teaching_assignments)
--   4. supabase/absensi_jurnal.sql
--   5. supabase/jadwal_pelajaran.sql & jadwal_pelajaran_dropdown.sql
--
-- Ketentuan keamanan & integritas:
--   1. Utuh dalam satu transaksi, aman dijalankan ulang (idempotent), tidak
--      menghapus atau mengubah tabel/data lama.
--   2. Tidak menambah constraint yang menghalangi perubahan di Pembagian
--      Mengajar (teaching_assignments), Enrollments, atau Jurnal Mengajar.
--   3. Nilai menempel pada (institution_id, academic_year_id, class_id, subject_id)
--      sehingga penggantian guru di tengah semester tetap melanjutkan nilai ada.
--   4. Siswa pindah kelas dalam satu semester tetap dihitung dari seluruh nilai
--      aktifnya pada (academic_year_id, subject_id) termasuk dari kelas lama;
--      di kelas lama berstatus Pindah Kelas (riwayat) dan tidak menghalangi kunci.
--   5. Normalisasi tingkat (upper/btrim/collapse spaces) agar "x", "X ", dan "X"
--      selalu cocok ke KKTP dan TP yang sama.
--   6. RLS aktif tanpa policy; hak public/anon/authenticated dicabut; hanya
--      service_role yang dapat mengakses tabel dan menjalankan fungsi rpc_.
--   7. Tanpa hapus permanen (trigger prevent_hard_delete_data_induk).
--   8. Semua perubahan dicatat ke public.audit_logs. Pesan error Bahasa Indonesia.
--   9. Tanggal disimpan bertipe DATE (YYYY-MM-DD); tampilan DD-MM-YYYY di frontend.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Helper Internal (Normalisasi Tingkat, Predikat, Nilai Efektif, Pengaturan)
-- -----------------------------------------------------------------------------
create or replace function public.penilaian_normalize_tingkat(p_tingkat text)
returns text
language sql
immutable
as $function$
  select upper(btrim(regexp_replace(coalesce(p_tingkat, ''), '\s+', ' ', 'g')));
$function$;

create or replace function public.penilaian_predikat(
  p_nilai_rapor integer,
  p_kktp smallint
)
returns text
language plpgsql
immutable
as $function$
declare
  v_kktp int := greatest(0, least(100, coalesce(p_kktp, 75)));
  v_range int;
  v_c_max int;
  v_b_max int;
begin
  if p_nilai_rapor is null then
    return null;
  end if;
  if p_nilai_rapor < v_kktp then
    return 'D';
  end if;
  if v_kktp >= 100 then
    return 'A';
  end if;
  v_range := 100 - v_kktp;
  v_c_max := v_kktp + floor(v_range / 3.0)::int;
  v_b_max := v_kktp + floor((2.0 * v_range) / 3.0)::int;
  if p_nilai_rapor <= v_c_max then
    return 'C';
  elsif p_nilai_rapor <= v_b_max then
    return 'B';
  else
    return 'A';
  end if;
end;
$function$;

create or replace function public.penilaian_effective_score(
  p_nilai_asli smallint,
  p_nilai_remedial smallint,
  p_kktp smallint,
  p_cap_mode text,
  p_jenis text
)
returns smallint
language plpgsql
immutable
as $function$
declare
  v_kktp smallint := greatest(0, least(100, coalesce(p_kktp, 75)))::smallint;
begin
  if p_nilai_asli is null then
    return null;
  end if;
  if p_jenis = 'FORMATIF' or p_nilai_remedial is null then
    return p_nilai_asli;
  end if;
  if p_nilai_remedial <= p_nilai_asli then
    return p_nilai_asli;
  end if;
  if coalesce(p_cap_mode, 'BATAS_KKTP') = 'NILAI_TERTINGGI' then
    return p_nilai_remedial;
  end if;
  -- BATAS_KKTP: remedial tidak menurunkan nilai asli dan dibatasi maksimal KKTP
  return greatest(p_nilai_asli, least(p_nilai_remedial, v_kktp));
end;
$function$;

-- -----------------------------------------------------------------------------
-- 2. Tabel: grade_settings (Bobot Nilai Rapor, Kebijakan Remedial, Kunci Semester)
--    Diatur khusus oleh SERVER per semester (academic_year_id).
-- -----------------------------------------------------------------------------
create table if not exists public.grade_settings (
  setting_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  bobot_materi smallint not null default 60,
  bobot_sts smallint not null default 0,
  bobot_asas smallint not null default 40,
  remedial_cap_mode text not null default 'BATAS_KKTP',
  semester_locked boolean not null default false,
  semester_locked_at timestamptz,
  semester_locked_by text,
  updated_by_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grade_settings_pkey primary key (setting_id),
  constraint grade_settings_inst_ay_unique unique (institution_id, academic_year_id),
  constraint grade_settings_bobot_range_check check (
    bobot_materi between 0 and 100
    and bobot_sts between 0 and 100
    and bobot_asas between 0 and 100
  ),
  constraint grade_settings_bobot_sum_check check ((bobot_materi + bobot_sts + bobot_asas) = 100),
  constraint grade_settings_cap_mode_check check (remedial_cap_mode in ('BATAS_KKTP', 'NILAI_TERTINGGI')),
  constraint grade_settings_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint grade_settings_locked_by_fk
    foreign key (institution_id, semester_locked_by)
    references public.users (institution_id, user_id)
    on delete restrict,
  constraint grade_settings_updated_by_fk
    foreign key (institution_id, updated_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

alter table public.grade_settings enable row level security;
revoke all on table public.grade_settings from public, anon, authenticated;
grant all on table public.grade_settings to service_role;

drop trigger if exists trg_no_delete_grade_settings on public.grade_settings;
create trigger trg_no_delete_grade_settings
  before delete on public.grade_settings
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 3. Tabel: grade_kktp (KKTP per Semester, Mapel, dan Tingkat)
--    Diatur oleh SERVER atau WAKA_KURIKULUM. Default jika belum diatur: 75.
-- -----------------------------------------------------------------------------
create table if not exists public.grade_kktp (
  kktp_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  subject_id text not null,
  tingkat_key text not null,
  tingkat_label text not null,
  kktp smallint not null default 75,
  updated_by_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grade_kktp_pkey primary key (kktp_id),
  constraint grade_kktp_inst_ay_sbj_tkt_unique unique (institution_id, academic_year_id, subject_id, tingkat_key),
  constraint grade_kktp_value_check check (kktp between 0 and 100),
  constraint grade_kktp_tingkat_key_check check (btrim(tingkat_key) <> ''),
  constraint grade_kktp_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint grade_kktp_sbj_same_inst_fk
    foreign key (institution_id, subject_id)
    references public.subjects (institution_id, subject_id)
    on delete restrict,
  constraint grade_kktp_updated_by_fk
    foreign key (institution_id, updated_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

create index if not exists idx_grade_kktp_lookup
  on public.grade_kktp (institution_id, academic_year_id, subject_id, tingkat_key);

alter table public.grade_kktp enable row level security;
revoke all on table public.grade_kktp from public, anon, authenticated;
grant all on table public.grade_kktp to service_role;

drop trigger if exists trg_no_delete_grade_kktp on public.grade_kktp;
create trigger trg_no_delete_grade_kktp
  before delete on public.grade_kktp
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 4. Tabel: learning_objectives (Tujuan Pembelajaran / TP)
--    Dibagi bersama oleh kelas paralel per (semester, mapel, tingkat_key).
-- -----------------------------------------------------------------------------
create table if not exists public.learning_objectives (
  objective_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  subject_id text not null,
  tingkat_key text not null,
  tingkat_label text not null,
  kode text,
  deskripsi text not null,
  urutan smallint not null default 1,
  is_active boolean not null default true,
  created_by_user_id text,
  updated_by_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint learning_objectives_pkey primary key (objective_id),
  constraint learning_objectives_inst_id_unique unique (institution_id, objective_id),
  constraint learning_objectives_tingkat_key_check check (btrim(tingkat_key) <> ''),
  constraint learning_objectives_desc_check check (btrim(deskripsi) <> '' and char_length(deskripsi) <= 500),
  constraint learning_objectives_kode_check check (kode is null or char_length(kode) <= 40),
  constraint learning_objectives_urutan_check check (urutan between 1 and 999),
  constraint learning_objectives_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint learning_objectives_sbj_same_inst_fk
    foreign key (institution_id, subject_id)
    references public.subjects (institution_id, subject_id)
    on delete restrict,
  constraint learning_objectives_created_by_fk
    foreign key (institution_id, created_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict,
  constraint learning_objectives_updated_by_fk
    foreign key (institution_id, updated_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

create unique index if not exists learning_objectives_kode_active_unique
  on public.learning_objectives (institution_id, academic_year_id, subject_id, tingkat_key, lower(btrim(kode)))
  where is_active = true and kode is not null and btrim(kode) <> '';

create index if not exists idx_lo_lookup
  on public.learning_objectives (institution_id, academic_year_id, subject_id, tingkat_key, is_active, urutan);

alter table public.learning_objectives enable row level security;
revoke all on table public.learning_objectives from public, anon, authenticated;
grant all on table public.learning_objectives to service_role;

drop trigger if exists trg_no_delete_learning_objectives on public.learning_objectives;
create trigger trg_no_delete_learning_objectives
  before delete on public.learning_objectives
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 5. Tabel: assessments (Daftar Penilaian per Kelas, Mapel, Semester)
--    Tidak menempel ke assignment_id/guru sehingga aman saat guru diganti.
--    STS dan ASAS masing-masing maksimal 1 aktif per kelas+mapel+semester.
-- -----------------------------------------------------------------------------
create table if not exists public.assessments (
  assessment_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  class_id text not null,
  subject_id text not null,
  jenis text not null,
  judul text not null,
  tanggal date not null,
  keterangan text,
  is_active boolean not null default true,
  created_by_user_id text,
  updated_by_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assessments_pkey primary key (assessment_id),
  constraint assessments_inst_id_unique unique (institution_id, assessment_id),
  constraint assessments_jenis_check check (jenis in ('FORMATIF', 'SUMATIF_MATERI', 'STS', 'ASAS')),
  constraint assessments_judul_check check (btrim(judul) <> '' and char_length(judul) <= 150),
  constraint assessments_ket_check check (keterangan is null or char_length(keterangan) <= 500),
  constraint assessments_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint assessments_cls_same_inst_fk
    foreign key (institution_id, class_id)
    references public.classes (institution_id, class_id)
    on delete restrict,
  constraint assessments_sbj_same_inst_fk
    foreign key (institution_id, subject_id)
    references public.subjects (institution_id, subject_id)
    on delete restrict,
  constraint assessments_created_by_fk
    foreign key (institution_id, created_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict,
  constraint assessments_updated_by_fk
    foreign key (institution_id, updated_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

create unique index if not exists assessments_one_active_sts_asas_unique
  on public.assessments (institution_id, academic_year_id, class_id, subject_id, jenis)
  where is_active = true and jenis in ('STS', 'ASAS');

create index if not exists idx_assessments_target
  on public.assessments (institution_id, academic_year_id, class_id, subject_id, is_active, jenis);

create index if not exists idx_assessments_ay_sbj
  on public.assessments (institution_id, academic_year_id, subject_id, is_active, jenis);

alter table public.assessments enable row level security;
revoke all on table public.assessments from public, anon, authenticated;
grant all on table public.assessments to service_role;

drop trigger if exists trg_no_delete_assessments on public.assessments;
create trigger trg_no_delete_assessments
  before delete on public.assessments
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 6. Tabel: assessment_objectives (Relasi Penilaian <-> TP)
-- -----------------------------------------------------------------------------
create table if not exists public.assessment_objectives (
  id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  assessment_id text not null,
  objective_id text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assessment_objectives_pkey primary key (id),
  constraint assessment_objectives_unique unique (institution_id, assessment_id, objective_id),
  constraint ao_assessment_same_inst_fk
    foreign key (institution_id, assessment_id)
    references public.assessments (institution_id, assessment_id)
    on delete restrict,
  constraint ao_objective_same_inst_fk
    foreign key (institution_id, objective_id)
    references public.learning_objectives (institution_id, objective_id)
    on delete restrict
);

create index if not exists idx_ao_assessment
  on public.assessment_objectives (institution_id, assessment_id)
  where is_active = true;

alter table public.assessment_objectives enable row level security;
revoke all on table public.assessment_objectives from public, anon, authenticated;
grant all on table public.assessment_objectives to service_role;

drop trigger if exists trg_no_delete_assessment_objectives on public.assessment_objectives;
create trigger trg_no_delete_assessment_objectives
  before delete on public.assessment_objectives
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 7. Tabel: student_scores (Nilai Siswa per Penilaian)
--    Nilai berupa bilangan bulat 0-100. Remedial & Dikecualikan terpisah.
-- -----------------------------------------------------------------------------
create table if not exists public.student_scores (
  score_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  assessment_id text not null,
  student_id text not null,
  nilai_asli smallint,
  nilai_remedial smallint,
  is_excluded boolean not null default false,
  excluded_reason text,
  catatan text,
  is_active boolean not null default true,
  updated_by_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_scores_pkey primary key (score_id),
  constraint student_scores_unique unique (institution_id, assessment_id, student_id),
  constraint student_scores_asli_check check (nilai_asli is null or nilai_asli between 0 and 100),
  constraint student_scores_rem_check check (nilai_remedial is null or nilai_remedial between 0 and 100),
  constraint student_scores_excluded_check check (
    (not is_excluded)
    or (
      btrim(coalesce(excluded_reason, '')) <> ''
      and nilai_asli is null
      and nilai_remedial is null
    )
  ),
  constraint student_scores_reason_len_check check (excluded_reason is null or char_length(excluded_reason) <= 300),
  constraint student_scores_catatan_len_check check (catatan is null or char_length(catatan) <= 300),
  constraint ss_assessment_same_inst_fk
    foreign key (institution_id, assessment_id)
    references public.assessments (institution_id, assessment_id)
    on delete restrict,
  constraint ss_student_same_inst_fk
    foreign key (institution_id, student_id)
    references public.students (institution_id, student_id)
    on delete restrict,
  constraint ss_updated_by_fk
    foreign key (institution_id, updated_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

create index if not exists idx_student_scores_assessment
  on public.student_scores (institution_id, assessment_id)
  where is_active = true;

create index if not exists idx_student_scores_student
  on public.student_scores (institution_id, student_id)
  where is_active = true;

alter table public.student_scores enable row level security;
revoke all on table public.student_scores from public, anon, authenticated;
grant all on table public.student_scores to service_role;

drop trigger if exists trg_no_delete_student_scores on public.student_scores;
create trigger trg_no_delete_student_scores
  before delete on public.student_scores
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 8. Tabel: grade_descriptions (Suntingan Manual Deskripsi Capaian oleh Guru)
-- -----------------------------------------------------------------------------
create table if not exists public.grade_descriptions (
  description_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  class_id text not null,
  subject_id text not null,
  student_id text not null,
  deskripsi_manual text,
  is_manual boolean not null default false,
  updated_by_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grade_descriptions_pkey primary key (description_id),
  constraint grade_descriptions_unique unique (institution_id, academic_year_id, class_id, subject_id, student_id),
  constraint grade_descriptions_len_check check (deskripsi_manual is null or char_length(deskripsi_manual) <= 1000),
  constraint gd_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint gd_cls_same_inst_fk
    foreign key (institution_id, class_id)
    references public.classes (institution_id, class_id)
    on delete restrict,
  constraint gd_sbj_same_inst_fk
    foreign key (institution_id, subject_id)
    references public.subjects (institution_id, subject_id)
    on delete restrict,
  constraint gd_std_same_inst_fk
    foreign key (institution_id, student_id)
    references public.students (institution_id, student_id)
    on delete restrict,
  constraint gd_updated_by_fk
    foreign key (institution_id, updated_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

alter table public.grade_descriptions enable row level security;
revoke all on table public.grade_descriptions from public, anon, authenticated;
grant all on table public.grade_descriptions to service_role;

drop trigger if exists trg_no_delete_grade_descriptions on public.grade_descriptions;
create trigger trg_no_delete_grade_descriptions
  before delete on public.grade_descriptions
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 9. Tabel: grade_locks (Status Kunci & Snapshot Aturan per Kelas+Mapel+Semester)
-- -----------------------------------------------------------------------------
create table if not exists public.grade_locks (
  lock_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  class_id text not null,
  subject_id text not null,
  is_locked boolean not null default false,
  bobot_materi smallint,
  bobot_sts smallint,
  bobot_asas smallint,
  kktp_dipakai smallint,
  remedial_cap_mode text,
  total_students integer not null default 0,
  locked_by_user_id text,
  locked_at timestamptz,
  unlocked_by_user_id text,
  unlocked_at timestamptz,
  unlock_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grade_locks_pkey primary key (lock_id),
  constraint grade_locks_unique unique (institution_id, academic_year_id, class_id, subject_id),
  constraint gl_reason_len_check check (unlock_reason is null or char_length(unlock_reason) <= 500),
  constraint gl_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint gl_cls_same_inst_fk
    foreign key (institution_id, class_id)
    references public.classes (institution_id, class_id)
    on delete restrict,
  constraint gl_sbj_same_inst_fk
    foreign key (institution_id, subject_id)
    references public.subjects (institution_id, subject_id)
    on delete restrict,
  constraint gl_locked_by_fk
    foreign key (institution_id, locked_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict,
  constraint gl_unlocked_by_fk
    foreign key (institution_id, unlocked_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

alter table public.grade_locks enable row level security;
revoke all on table public.grade_locks from public, anon, authenticated;
grant all on table public.grade_locks to service_role;

drop trigger if exists trg_no_delete_grade_locks on public.grade_locks;
create trigger trg_no_delete_grade_locks
  before delete on public.grade_locks
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 10. Tabel: grade_summaries (Snapshot Nilai Akhir Rapor Saat Dikunci)
--     Sumber resmi tunggal bagi modul Rapor berikutnya.
-- -----------------------------------------------------------------------------
create table if not exists public.grade_summaries (
  summary_id text not null,
  institution_id text not null references public.institutions(institution_id) on delete restrict,
  academic_year_id text not null,
  class_id text not null,
  subject_id text not null,
  student_id text not null,
  nis_snapshot text,
  nisn_snapshot text,
  nama_snapshot text not null,
  nilai_materi_avg numeric(6,2),
  nilai_sts smallint,
  nilai_asas smallint,
  nilai_rapor smallint not null check (nilai_rapor between 0 and 100),
  predikat text not null check (predikat in ('A', 'B', 'C', 'D')),
  deskripsi_capaian text not null,
  is_manual_description boolean not null default false,
  kktp_dipakai smallint not null,
  bobot_materi smallint not null,
  bobot_sts smallint not null,
  bobot_asas smallint not null,
  remedial_cap_mode text not null,
  detail_sumatif_json jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  locked_by_user_id text,
  locked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grade_summaries_pkey primary key (summary_id),
  constraint grade_summaries_unique unique (institution_id, academic_year_id, class_id, subject_id, student_id),
  constraint gs_ay_same_inst_fk
    foreign key (institution_id, academic_year_id)
    references public.academic_years (institution_id, academic_year_id)
    on delete restrict,
  constraint gs_cls_same_inst_fk
    foreign key (institution_id, class_id)
    references public.classes (institution_id, class_id)
    on delete restrict,
  constraint gs_sbj_same_inst_fk
    foreign key (institution_id, subject_id)
    references public.subjects (institution_id, subject_id)
    on delete restrict,
  constraint gs_std_same_inst_fk
    foreign key (institution_id, student_id)
    references public.students (institution_id, student_id)
    on delete restrict,
  constraint gs_locked_by_fk
    foreign key (institution_id, locked_by_user_id)
    references public.users (institution_id, user_id)
    on delete restrict
);

create index if not exists idx_grade_summaries_rapor
  on public.grade_summaries (institution_id, academic_year_id, class_id, student_id)
  where is_active = true;

alter table public.grade_summaries enable row level security;
revoke all on table public.grade_summaries from public, anon, authenticated;
grant all on table public.grade_summaries to service_role;

drop trigger if exists trg_no_delete_grade_summaries on public.grade_summaries;
create trigger trg_no_delete_grade_summaries
  before delete on public.grade_summaries
  for each row execute function public.prevent_hard_delete_data_induk();

-- -----------------------------------------------------------------------------
-- 11. Helper Internal Otorisasi, Audit, & Perhitungan Nilai Lintas Kelas
-- -----------------------------------------------------------------------------
create or replace function public.penilaian_audit(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_action text,
  p_target text,
  p_metadata jsonb
)
returns void
language plpgsql
as $function$
begin
  insert into public.audit_logs (
    audit_id, institution_id, actor_user_id, actor_username, action, target, metadata_json, created_at
  ) values (
    'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_actor_user_id, p_actor_username, p_action, p_target,
    coalesce(p_metadata, '{}'::jsonb)::text, now()
  );
end;
$function$;

create or replace function public.penilaian_get_settings_row(
  p_inst_id text,
  p_ay_id text
)
returns table (
  bobot_materi smallint,
  bobot_sts smallint,
  bobot_asas smallint,
  remedial_cap_mode text,
  semester_locked boolean,
  semester_locked_at timestamptz,
  semester_locked_by text,
  is_custom boolean
)
language plpgsql
stable
as $function$
begin
  return query
  select
    gs.bobot_materi,
    gs.bobot_sts,
    gs.bobot_asas,
    gs.remedial_cap_mode,
    gs.semester_locked,
    gs.semester_locked_at,
    gs.semester_locked_by,
    true as is_custom
  from public.grade_settings gs
  where gs.institution_id = p_inst_id
    and gs.academic_year_id = p_ay_id;

  if not found then
    return query select 60::smallint, 0::smallint, 40::smallint, 'BATAS_KKTP'::text, false, null::timestamptz, null::text, false;
  end if;
end;
$function$;

create or replace function public.penilaian_get_kktp_value(
  p_inst_id text,
  p_ay_id text,
  p_subject_id text,
  p_tingkat text
)
returns smallint
language plpgsql
stable
as $function$
declare
  v_key text := public.penilaian_normalize_tingkat(p_tingkat);
  v_kktp smallint;
begin
  select gk.kktp into v_kktp
    from public.grade_kktp gk
   where gk.institution_id = p_inst_id
     and gk.academic_year_id = p_ay_id
     and gk.subject_id = p_subject_id
     and gk.tingkat_key = v_key;
  return coalesce(v_kktp, 75::smallint);
end;
$function$;

create or replace function public.penilaian_assert_can_write(
  p_inst_id text,
  p_actor_user_id text,
  p_ay_id text,
  p_class_id text,
  p_subject_id text
)
returns text[]
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_ay_active boolean;
  v_sem_locked boolean;
  v_is_locked boolean;
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'GURU_MAPEL']);
  v_is_server := (v_roles && array['SERVER']);

  select ay.is_active into v_ay_active
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = p_ay_id;
  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.classes c
     where c.institution_id = p_inst_id and c.class_id = p_class_id
  ) then
    raise exception 'Kelas tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.subjects s
     where s.institution_id = p_inst_id and s.subject_id = p_subject_id
  ) then
    raise exception 'Mata pelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not v_is_server and not coalesce(v_ay_active, false) then
    raise exception 'Semester sudah tidak aktif. Perubahan nilai hanya dapat dilakukan oleh SERVER.' using errcode = 'P0001';
  end if;

  select s.semester_locked into v_sem_locked
    from public.penilaian_get_settings_row(p_inst_id, p_ay_id) s;
  if coalesce(v_sem_locked, false) then
    raise exception 'Penilaian semester ini telah dikunci penuh oleh SERVER. Buka kunci semester terlebih dahulu.' using errcode = 'P0001';
  end if;

  select gl.is_locked into v_is_locked
    from public.grade_locks gl
   where gl.institution_id = p_inst_id
     and gl.academic_year_id = p_ay_id
     and gl.class_id = p_class_id
     and gl.subject_id = p_subject_id;
  if coalesce(v_is_locked, false) then
    raise exception 'Nilai kelas dan mata pelajaran ini sudah dikunci. Minta Waka Kurikulum atau SERVER untuk membuka kunci.' using errcode = 'P0001';
  end if;

  if not v_is_server then
    if not exists (
      select 1 from public.teaching_assignments ta
       where ta.institution_id = p_inst_id
         and ta.academic_year_id = p_ay_id
         and ta.class_id = p_class_id
         and ta.subject_id = p_subject_id
         and ta.teacher_user_id = p_actor_user_id
         and ta.is_active = true
    ) then
      raise exception 'Akses ditolak. Anda bukan guru pengampu aktif untuk kelas dan mata pelajaran ini.' using errcode = 'P0001';
    end if;
  end if;

  return v_roles;
end;
$function$;

create or replace function public.penilaian_assert_can_read_target(
  p_inst_id text,
  p_actor_user_id text,
  p_ay_id text,
  p_class_id text,
  p_subject_id text
)
returns text[]
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_ok boolean := false;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );

  if v_roles && array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH'] then
    v_ok := true;
  else
    if (v_roles && array['WALI_KELAS']) and exists (
      select 1 from public.classes c
       where c.institution_id = p_inst_id
         and c.class_id = p_class_id
         and c.wali_user_id = p_actor_user_id
    ) then
      v_ok := true;
    end if;
    if not v_ok and (v_roles && array['GURU_MAPEL']) and exists (
      select 1 from public.teaching_assignments ta
       where ta.institution_id = p_inst_id
         and ta.academic_year_id = p_ay_id
         and ta.class_id = p_class_id
         and ta.subject_id = p_subject_id
         and ta.teacher_user_id = p_actor_user_id
         and ta.is_active = true
    ) then
      v_ok := true;
    end if;
  end if;

  if not v_ok then
    raise exception 'Akses ditolak. Anda tidak memiliki izin melihat nilai kelas dan mata pelajaran ini.' using errcode = 'P0001';
  end if;

  return v_roles;
end;
$function$;

create or replace function public.penilaian_assert_can_manage_tp(
  p_inst_id text,
  p_actor_user_id text,
  p_ay_id text,
  p_subject_id text,
  p_tingkat text
)
returns text[]
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_key text := public.penilaian_normalize_tingkat(p_tingkat);
  v_ay_active boolean;
  v_sem_locked boolean;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'GURU_MAPEL']
  );

  if v_key = '' then
    raise exception 'Tingkat wajib diisi.' using errcode = 'P0001';
  end if;

  select ay.is_active into v_ay_active
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = p_ay_id;
  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.subjects s
     where s.institution_id = p_inst_id and s.subject_id = p_subject_id
  ) then
    raise exception 'Mata pelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not (v_roles && array['SERVER']) then
    if not coalesce(v_ay_active, false) then
      raise exception 'Semester sudah tidak aktif. Perubahan TP hanya dapat dilakukan oleh SERVER.' using errcode = 'P0001';
    end if;
    select s.semester_locked into v_sem_locked
      from public.penilaian_get_settings_row(p_inst_id, p_ay_id) s;
    if coalesce(v_sem_locked, false) then
      raise exception 'Penilaian semester ini telah dikunci penuh oleh SERVER.' using errcode = 'P0001';
    end if;
  end if;

  if not (v_roles && array['SERVER', 'WAKA_KURIKULUM']) then
    if not exists (
      select 1
        from public.teaching_assignments ta
        join public.classes c
          on c.institution_id = ta.institution_id
         and c.class_id = ta.class_id
       where ta.institution_id = p_inst_id
         and ta.academic_year_id = p_ay_id
         and ta.subject_id = p_subject_id
         and ta.teacher_user_id = p_actor_user_id
         and ta.is_active = true
         and public.penilaian_normalize_tingkat(c.tingkat) = v_key
    ) then
      raise exception 'Akses ditolak. Anda tidak mengajar mata pelajaran ini pada tingkat tersebut.' using errcode = 'P0001';
    end if;
  end if;

  return v_roles;
end;
$function$;

-- Perhitungan nilai live satu kelas+mapel+semester (lintas kelas untuk siswa pindahan)
create or replace function public.penilaian_compute_live_rows(
  p_inst_id text,
  p_ay_id text,
  p_class_id text,
  p_subject_id text,
  p_include_moved boolean default true
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_tahun text;
  v_tingkat text;
  v_w_lm smallint;
  v_w_sts smallint;
  v_w_asas smallint;
  v_cap_mode text;
  v_kktp smallint;
  v_range int;
  v_b_max int;
  v_cur_lm_count int := 0;
  v_students_json jsonb := '[]'::jsonb;
  v_moved_json jsonb := '[]'::jsonb;
  v_st record;
  v_lm_avg numeric(8,4);
  v_lm_avg_disp numeric(6,2);
  v_lm_scored_count int;
  v_cur_lm_resolved int;
  v_sts_eff smallint;
  v_sts_asli smallint;
  v_sts_rem smallint;
  v_sts_dup boolean;
  v_asas_eff smallint;
  v_asas_asli smallint;
  v_asas_rem smallint;
  v_asas_dup boolean;
  v_missing text[];
  v_is_complete boolean;
  v_weighted numeric;
  v_rapor smallint;
  v_pred text;
  v_top_tp record;
  v_low_tp record;
  v_desc_auto text;
  v_desc_manual text;
  v_is_manual boolean;
  v_desc_final text;
  v_top_adj text;
  v_detail_sumatif jsonb;
begin
  select c.nama_tahun_ajaran, c.tingkat
    into v_tahun, v_tingkat
    from public.classes c
   where c.institution_id = p_inst_id
     and c.class_id = p_class_id;

  select s.bobot_materi, s.bobot_sts, s.bobot_asas, s.remedial_cap_mode
    into v_w_lm, v_w_sts, v_w_asas, v_cap_mode
    from public.penilaian_get_settings_row(p_inst_id, p_ay_id) s;

  v_kktp := public.penilaian_get_kktp_value(p_inst_id, p_ay_id, p_subject_id, v_tingkat);
  v_range := greatest(0, 100 - coalesce(v_kktp, 75));
  v_b_max := coalesce(v_kktp, 75) + floor((2.0 * v_range) / 3.0)::int;

  select count(*)
    into v_cur_lm_count
    from public.assessments a
   where a.institution_id = p_inst_id
     and a.academic_year_id = p_ay_id
     and a.class_id = p_class_id
     and a.subject_id = p_subject_id
     and a.jenis = 'SUMATIF_MATERI'
     and a.is_active = true;

  for v_st in
    select st.student_id, st.nis, st.nisn, st.nama, st.jenis_kelamin
      from public.enrollments e
      join public.students st
        on st.institution_id = e.institution_id
       and st.student_id = e.student_id
     where e.institution_id = p_inst_id
       and e.class_id = p_class_id
       and e.nama_tahun_ajaran = v_tahun
       and st.status = 'aktif'
     order by st.nama asc, st.nis asc
  loop
    v_missing := '{}'::text[];
    v_lm_avg := null;
    v_lm_avg_disp := null;
    v_lm_scored_count := 0;
    v_cur_lm_resolved := 0;
    v_sts_eff := null; v_sts_asli := null; v_sts_rem := null; v_sts_dup := false;
    v_asas_eff := null; v_asas_asli := null; v_asas_rem := null; v_asas_dup := false;
    v_weighted := null; v_rapor := null; v_pred := null;
    v_desc_auto := ''; v_desc_manual := null; v_is_manual := false; v_desc_final := '';

    -- Detail seluruh sumatif materi, STS, ASAS siswa lintas kelas pada mapel+semester
    with lm_rows as (
      select
        a.assessment_id,
        a.class_id,
        c.nama_kelas,
        a.jenis,
        a.judul,
        a.tanggal,
        (a.class_id <> p_class_id) as from_other_class,
        ss.nilai_asli,
        ss.nilai_remedial,
        ss.is_excluded,
        ss.excluded_reason,
        public.penilaian_effective_score(ss.nilai_asli, ss.nilai_remedial, v_kktp, v_cap_mode, a.jenis) as nilai_efektif
      from public.student_scores ss
      join public.assessments a
        on a.institution_id = ss.institution_id
       and a.assessment_id = ss.assessment_id
      join public.classes c
        on c.institution_id = a.institution_id
       and c.class_id = a.class_id
      where ss.institution_id = p_inst_id
        and ss.student_id = v_st.student_id
        and ss.is_active = true
        and a.academic_year_id = p_ay_id
        and a.subject_id = p_subject_id
        and a.is_active = true
        and a.jenis = 'SUMATIF_MATERI'
      order by a.tanggal asc, a.created_at asc
    )
    select
      coalesce(avg(nilai_efektif::numeric) filter (where not is_excluded and nilai_efektif is not null), null),
      count(*) filter (where not is_excluded and nilai_efektif is not null)::int,
      count(*) filter (where not from_other_class and (is_excluded or nilai_efektif is not null))::int,
      coalesce(jsonb_agg(jsonb_build_object(
        'assessment_id', assessment_id,
        'class_id', class_id,
        'nama_kelas', nama_kelas,
        'from_other_class', from_other_class,
        'jenis', jenis,
        'judul', judul,
        'tanggal', tanggal,
        'nilai_asli', nilai_asli,
        'nilai_remedial', nilai_remedial,
        'nilai_efektif', nilai_efektif,
        'is_excluded', is_excluded,
        'excluded_reason', excluded_reason
      ) order by tanggal asc, judul asc), '[]'::jsonb)
    into v_lm_avg, v_lm_scored_count, v_cur_lm_resolved, v_detail_sumatif
    from lm_rows;

    if v_lm_avg is not null then
      v_lm_avg_disp := round(v_lm_avg, 2);
    end if;

    -- STS (lintas kelas; bila >1 ambil terbaru)
    select count(*)::int > 1
      into v_sts_dup
      from public.student_scores ss
      join public.assessments a
        on a.institution_id = ss.institution_id
       and a.assessment_id = ss.assessment_id
     where ss.institution_id = p_inst_id
       and ss.student_id = v_st.student_id
       and ss.is_active = true
       and not ss.is_excluded
       and ss.nilai_asli is not null
       and a.academic_year_id = p_ay_id
       and a.subject_id = p_subject_id
       and a.is_active = true
       and a.jenis = 'STS';

    select
      ss.nilai_asli,
      ss.nilai_remedial,
      public.penilaian_effective_score(ss.nilai_asli, ss.nilai_remedial, v_kktp, v_cap_mode, 'STS')
      into v_sts_asli, v_sts_rem, v_sts_eff
      from public.student_scores ss
      join public.assessments a
        on a.institution_id = ss.institution_id
       and a.assessment_id = ss.assessment_id
     where ss.institution_id = p_inst_id
       and ss.student_id = v_st.student_id
       and ss.is_active = true
       and not ss.is_excluded
       and ss.nilai_asli is not null
       and a.academic_year_id = p_ay_id
       and a.subject_id = p_subject_id
       and a.is_active = true
       and a.jenis = 'STS'
     order by a.tanggal desc, ss.updated_at desc, (a.class_id = p_class_id) desc
     limit 1;

    -- ASAS (lintas kelas; bila >1 ambil terbaru)
    select count(*)::int > 1
      into v_asas_dup
      from public.student_scores ss
      join public.assessments a
        on a.institution_id = ss.institution_id
       and a.assessment_id = ss.assessment_id
     where ss.institution_id = p_inst_id
       and ss.student_id = v_st.student_id
       and ss.is_active = true
       and not ss.is_excluded
       and ss.nilai_asli is not null
       and a.academic_year_id = p_ay_id
       and a.subject_id = p_subject_id
       and a.is_active = true
       and a.jenis = 'ASAS';

    select
      ss.nilai_asli,
      ss.nilai_remedial,
      public.penilaian_effective_score(ss.nilai_asli, ss.nilai_remedial, v_kktp, v_cap_mode, 'ASAS')
      into v_asas_asli, v_asas_rem, v_asas_eff
      from public.student_scores ss
      join public.assessments a
        on a.institution_id = ss.institution_id
       and a.assessment_id = ss.assessment_id
     where ss.institution_id = p_inst_id
       and ss.student_id = v_st.student_id
       and ss.is_active = true
       and not ss.is_excluded
       and ss.nilai_asli is not null
       and a.academic_year_id = p_ay_id
       and a.subject_id = p_subject_id
       and a.is_active = true
       and a.jenis = 'ASAS'
     order by a.tanggal desc, ss.updated_at desc, (a.class_id = p_class_id) desc
     limit 1;

    -- Validasi kelengkapan sesuai bobot aktif
    if v_w_lm > 0 then
      if v_cur_lm_count = 0 and v_lm_scored_count = 0 then
        v_missing := array_append(v_missing, 'Belum ada penilaian sumatif materi');
      elsif v_cur_lm_resolved < v_cur_lm_count then
        v_missing := array_append(v_missing, 'Ada sumatif materi belum diisi/dikecualikan');
      end if;
      if v_lm_scored_count = 0 then
        v_missing := array_append(v_missing, 'Minimal satu nilai sumatif materi wajib tersedia');
      end if;
    end if;
    if v_w_sts > 0 and v_sts_eff is null then
      v_missing := array_append(v_missing, 'Nilai STS belum diisi');
    end if;
    if v_w_asas > 0 and v_asas_eff is null then
      v_missing := array_append(v_missing, 'Nilai ASAS belum diisi');
    end if;

    v_is_complete := (coalesce(array_length(v_missing, 1), 0) = 0);

    if v_is_complete then
      v_weighted := (
        (case when v_w_lm > 0 then coalesce(v_lm_avg, 0) * v_w_lm else 0 end)
        + (case when v_w_sts > 0 then coalesce(v_sts_eff, 0) * v_w_sts else 0 end)
        + (case when v_w_asas > 0 then coalesce(v_asas_eff, 0) * v_w_asas else 0 end)
      ) / 100.0;
      v_rapor := greatest(0, least(100, round(v_weighted)::int))::smallint;
      v_pred := public.penilaian_predikat(v_rapor::int, v_kktp);
    end if;

    -- Deskripsi otomatis dari TP yang terkait ke sumatif materi (nilai efektif lintas kelas)
    v_top_tp := null;
    v_low_tp := null;

    select
      lo.objective_id,
      lo.kode,
      lo.deskripsi,
      avg(public.penilaian_effective_score(ss.nilai_asli, ss.nilai_remedial, v_kktp, v_cap_mode, 'SUMATIF_MATERI')::numeric) as avg_score
    into v_top_tp
    from public.student_scores ss
    join public.assessments a
      on a.institution_id = ss.institution_id
     and a.assessment_id = ss.assessment_id
    join public.assessment_objectives ao
      on ao.institution_id = a.institution_id
     and ao.assessment_id = a.assessment_id
     and ao.is_active = true
    join public.learning_objectives lo
      on lo.institution_id = ao.institution_id
     and lo.objective_id = ao.objective_id
     and lo.is_active = true
    where ss.institution_id = p_inst_id
      and ss.student_id = v_st.student_id
      and ss.is_active = true
      and not ss.is_excluded
      and ss.nilai_asli is not null
      and a.academic_year_id = p_ay_id
      and a.subject_id = p_subject_id
      and a.is_active = true
      and a.jenis = 'SUMATIF_MATERI'
    group by lo.objective_id, lo.kode, lo.deskripsi, lo.urutan
    order by avg_score desc, lo.urutan asc, coalesce(lo.kode, '') asc
    limit 1;

    select
      lo.objective_id,
      lo.kode,
      lo.deskripsi,
      avg(public.penilaian_effective_score(ss.nilai_asli, ss.nilai_remedial, v_kktp, v_cap_mode, 'SUMATIF_MATERI')::numeric) as avg_score
    into v_low_tp
    from public.student_scores ss
    join public.assessments a
      on a.institution_id = ss.institution_id
     and a.assessment_id = ss.assessment_id
    join public.assessment_objectives ao
      on ao.institution_id = a.institution_id
     and ao.assessment_id = a.assessment_id
     and ao.is_active = true
    join public.learning_objectives lo
      on lo.institution_id = ao.institution_id
     and lo.objective_id = ao.objective_id
     and lo.is_active = true
    where ss.institution_id = p_inst_id
      and ss.student_id = v_st.student_id
      and ss.is_active = true
      and not ss.is_excluded
      and ss.nilai_asli is not null
      and a.academic_year_id = p_ay_id
      and a.subject_id = p_subject_id
      and a.is_active = true
      and a.jenis = 'SUMATIF_MATERI'
    group by lo.objective_id, lo.kode, lo.deskripsi, lo.urutan
    order by avg_score asc, lo.urutan desc, coalesce(lo.kode, '') desc
    limit 1;

    if v_top_tp.objective_id is not null then
      v_top_adj := case
        when v_top_tp.avg_score >= (v_b_max + 1) then 'sangat baik'
        when v_top_tp.avg_score >= v_kktp then 'baik'
        else 'mulai berkembang'
      end;

      if v_low_tp.objective_id is null or v_low_tp.objective_id = v_top_tp.objective_id then
        if v_top_tp.avg_score < v_kktp then
          v_desc_auto := 'Perlu bimbingan dan penguatan lebih lanjut dalam ' || rtrim(btrim(v_top_tp.deskripsi), '.') || '.';
        else
          v_desc_auto := 'Menunjukkan penguasaan yang ' || v_top_adj || ' dalam ' || rtrim(btrim(v_top_tp.deskripsi), '.') || '.';
        end if;
      else
        v_desc_auto := 'Menunjukkan penguasaan yang ' || v_top_adj || ' dalam ' || rtrim(btrim(v_top_tp.deskripsi), '.') || '.';
        if v_low_tp.avg_score < v_kktp then
          v_desc_auto := v_desc_auto || ' Perlu bimbingan dan penguatan lebih lanjut dalam ' || rtrim(btrim(v_low_tp.deskripsi), '.') || '.';
        elsif v_low_tp.avg_score < v_top_tp.avg_score then
          v_desc_auto := v_desc_auto || ' Perlu ditingkatkan penguasaannya dalam ' || rtrim(btrim(v_low_tp.deskripsi), '.') || '.';
        end if;
      end if;
    end if;

    select gd.is_manual, gd.deskripsi_manual
      into v_is_manual, v_desc_manual
      from public.grade_descriptions gd
     where gd.institution_id = p_inst_id
       and gd.academic_year_id = p_ay_id
       and gd.class_id = p_class_id
       and gd.subject_id = p_subject_id
       and gd.student_id = v_st.student_id;

    v_is_manual := coalesce(v_is_manual, false) and btrim(coalesce(v_desc_manual, '')) <> '';
    v_desc_final := case when v_is_manual then btrim(v_desc_manual) else v_desc_auto end;

    v_students_json := v_students_json || jsonb_build_array(jsonb_build_object(
      'student_id', v_st.student_id,
      'nis', v_st.nis,
      'nisn', v_st.nisn,
      'nama', v_st.nama,
      'jenis_kelamin', v_st.jenis_kelamin,
      'is_moved_out', false,
      'nilai_materi_avg', v_lm_avg_disp,
      'nilai_materi_count', v_lm_scored_count,
      'nilai_sts_asli', v_sts_asli,
      'nilai_sts_remedial', v_sts_rem,
      'nilai_sts', v_sts_eff,
      'has_duplicate_sts', v_sts_dup,
      'nilai_asas_asli', v_asas_asli,
      'nilai_asas_remedial', v_asas_rem,
      'nilai_asas', v_asas_eff,
      'has_duplicate_asas', v_asas_dup,
      'nilai_rapor', v_rapor,
      'predikat', v_pred,
      'is_complete', v_is_complete,
      'missing_reasons', to_jsonb(v_missing),
      'deskripsi_otomatis', v_desc_auto,
      'deskripsi_manual', case when v_is_manual then btrim(v_desc_manual) else null end,
      'is_manual_description', v_is_manual,
      'deskripsi_capaian', v_desc_final,
      'detail_sumatif', v_detail_sumatif
    ));
  end loop;

  if coalesce(p_include_moved, true) then
    select coalesce(jsonb_agg(to_jsonb(m) order by m.nama asc), '[]'::jsonb)
      into v_moved_json
      from (
        select distinct
          st.student_id,
          st.nis,
          st.nisn,
          st.nama,
          st.status as student_status,
          c_cur.nama_kelas as current_class_name
        from public.student_scores ss
        join public.assessments a
          on a.institution_id = ss.institution_id
         and a.assessment_id = ss.assessment_id
        join public.students st
          on st.institution_id = ss.institution_id
         and st.student_id = ss.student_id
        left join public.enrollments e_cur
          on e_cur.institution_id = st.institution_id
         and e_cur.student_id = st.student_id
         and e_cur.nama_tahun_ajaran = v_tahun
        left join public.classes c_cur
          on c_cur.institution_id = e_cur.institution_id
         and c_cur.class_id = e_cur.class_id
        where ss.institution_id = p_inst_id
          and ss.is_active = true
          and a.academic_year_id = p_ay_id
          and a.class_id = p_class_id
          and a.subject_id = p_subject_id
          and a.is_active = true
          and (st.status <> 'aktif' or e_cur.class_id is null or e_cur.class_id <> p_class_id)
      ) m;
  end if;

  return jsonb_build_object(
    'bobot_materi', v_w_lm,
    'bobot_sts', v_w_sts,
    'bobot_asas', v_w_asas,
    'remedial_cap_mode', v_cap_mode,
    'kktp', v_kktp,
    'cur_lm_count', v_cur_lm_count,
    'students', v_students_json,
    'moved_students', v_moved_json
  );
end;
$function$;

-- -----------------------------------------------------------------------------
-- 12. RPC: Dropdown & Target Penilaian (Tanpa Mengubah RPC Lama)
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_penilaian_semesters(
  p_inst_id text,
  p_actor_user_id text
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_result jsonb := '[]'::jsonb;
begin
  perform public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'academic_year_id', ay.academic_year_id,
        'nama', ay.nama,
        'semester', ay.semester,
        'is_active', ay.is_active,
        'bobot_materi', coalesce(gs.bobot_materi, 60),
        'bobot_sts', coalesce(gs.bobot_sts, 0),
        'bobot_asas', coalesce(gs.bobot_asas, 40),
        'remedial_cap_mode', coalesce(gs.remedial_cap_mode, 'BATAS_KKTP'),
        'semester_locked', coalesce(gs.semester_locked, false)
      )
      order by ay.is_active desc, ay.nama desc, ay.semester desc
    ),
    '[]'::jsonb
  )
    into v_result
    from public.academic_years ay
    left join public.grade_settings gs
      on gs.institution_id = ay.institution_id
     and gs.academic_year_id = ay.academic_year_id
   where ay.institution_id = p_inst_id;

  return v_result;
end;
$function$;

create or replace function public.rpc_get_penilaian_targets(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_server boolean;
  v_is_all boolean;
  v_is_wali boolean;
  v_is_guru boolean;
  v_ay_active boolean;
  v_sem_locked boolean;
  v_result jsonb := '[]'::jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );
  v_is_server := (v_roles && array['SERVER']);
  v_is_all := (v_roles && array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH']);
  v_is_wali := (v_roles && array['WALI_KELAS']);
  v_is_guru := (v_roles && array['GURU_MAPEL']);

  select ay.is_active into v_ay_active
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = p_academic_year_id;
  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select s.semester_locked into v_sem_locked
    from public.penilaian_get_settings_row(p_inst_id, p_academic_year_id) s;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.tingkat_key asc, t.nama_kelas asc, t.subject_nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        ta.academic_year_id,
        ta.class_id,
        c.nama_kelas,
        c.tingkat,
        public.penilaian_normalize_tingkat(c.tingkat) as tingkat_key,
        ta.subject_id,
        sbj.kode as subject_kode,
        sbj.nama as subject_nama,
        ta.teacher_user_id,
        coalesce(sp.full_name, u.username) as teacher_name,
        coalesce(gl.is_locked, false) as is_locked,
        gl.locked_at,
        coalesce(v_sem_locked, false) as semester_locked,
        coalesce(v_ay_active, false) as semester_active,
        public.penilaian_get_kktp_value(p_inst_id, p_academic_year_id, ta.subject_id, c.tingkat) as kktp,
        (
          not coalesce(gl.is_locked, false)
          and not coalesce(v_sem_locked, false)
          and (v_is_server or (v_is_guru and ta.teacher_user_id = p_actor_user_id and coalesce(v_ay_active, false)))
        ) as can_edit,
        (
          not coalesce(gl.is_locked, false)
          and not coalesce(v_sem_locked, false)
          and (v_is_server or (v_is_guru and ta.teacher_user_id = p_actor_user_id and coalesce(v_ay_active, false)))
        ) as can_lock,
        (
          coalesce(gl.is_locked, false)
          and (v_is_server or ((v_roles && array['WAKA_KURIKULUM']) and not coalesce(v_sem_locked, false)))
        ) as can_unlock
      from public.teaching_assignments ta
      join public.classes c
        on c.institution_id = ta.institution_id
       and c.class_id = ta.class_id
      join public.subjects sbj
        on sbj.institution_id = ta.institution_id
       and sbj.subject_id = ta.subject_id
      join public.users u
        on u.institution_id = ta.institution_id
       and u.user_id = ta.teacher_user_id
      left join public.staff_profiles sp
        on sp.institution_id = ta.institution_id
       and sp.user_id = ta.teacher_user_id
      left join public.grade_locks gl
        on gl.institution_id = ta.institution_id
       and gl.academic_year_id = ta.academic_year_id
       and gl.class_id = ta.class_id
       and gl.subject_id = ta.subject_id
      where ta.institution_id = p_inst_id
        and ta.academic_year_id = p_academic_year_id
        and ta.is_active = true
        and (
          v_is_all
          or (v_is_wali and c.wali_user_id = p_actor_user_id)
          or (v_is_guru and ta.teacher_user_id = p_actor_user_id)
        )
    ) t;

  return v_result;
end;
$function$;

-- -----------------------------------------------------------------------------
-- 13. RPC: Pengaturan Bobot, Kebijakan Remedial & Kunci Semester
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_grade_settings(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_row record;
begin
  perform public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );

  if not exists (
    select 1 from public.academic_years ay
     where ay.institution_id = p_inst_id and ay.academic_year_id = p_academic_year_id
  ) then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select * into v_row from public.penilaian_get_settings_row(p_inst_id, p_academic_year_id);

  return jsonb_build_object(
    'academic_year_id', p_academic_year_id,
    'bobot_materi', v_row.bobot_materi,
    'bobot_sts', v_row.bobot_sts,
    'bobot_asas', v_row.bobot_asas,
    'remedial_cap_mode', v_row.remedial_cap_mode,
    'semester_locked', v_row.semester_locked,
    'semester_locked_at', v_row.semester_locked_at,
    'semester_locked_by', v_row.semester_locked_by,
    'is_custom', v_row.is_custom
  );
end;
$function$;

create or replace function public.rpc_save_grade_settings(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_bobot_materi smallint,
  p_bobot_sts smallint,
  p_bobot_asas smallint,
  p_remedial_cap_mode text default 'BATAS_KKTP'
)
returns jsonb
language plpgsql
as $function$
declare
  v_mode text := upper(btrim(coalesce(p_remedial_cap_mode, 'BATAS_KKTP')));
  v_id text;
  v_now timestamptz := now();
  v_action text;
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if not exists (
    select 1 from public.academic_years ay
     where ay.institution_id = p_inst_id and ay.academic_year_id = p_academic_year_id
  ) then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if p_bobot_materi is null or p_bobot_sts is null or p_bobot_asas is null
     or p_bobot_materi < 0 or p_bobot_sts < 0 or p_bobot_asas < 0
     or p_bobot_materi > 100 or p_bobot_sts > 100 or p_bobot_asas > 100 then
    raise exception 'Bobot nilai harus bilangan bulat antara 0 sampai 100.' using errcode = 'P0001';
  end if;

  if (p_bobot_materi + p_bobot_sts + p_bobot_asas) <> 100 then
    raise exception 'Total bobot (Sumatif Materi + STS + ASAS) harus tepat 100%%.' using errcode = 'P0001';
  end if;

  if v_mode not in ('BATAS_KKTP', 'NILAI_TERTINGGI') then
    raise exception 'Kebijakan remedial harus BATAS_KKTP atau NILAI_TERTINGGI.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('grade_settings:' || p_inst_id || ':' || p_academic_year_id));

  select setting_id into v_id
    from public.grade_settings
   where institution_id = p_inst_id
     and academic_year_id = p_academic_year_id;

  if not found then
    v_id := 'GST-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.grade_settings (
      setting_id, institution_id, academic_year_id,
      bobot_materi, bobot_sts, bobot_asas, remedial_cap_mode,
      updated_by_user_id, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_academic_year_id,
      p_bobot_materi, p_bobot_sts, p_bobot_asas, v_mode,
      p_actor_user_id, v_now, v_now
    );
    v_action := 'CREATE_GRADE_SETTINGS';
  else
    update public.grade_settings
       set bobot_materi = p_bobot_materi,
           bobot_sts = p_bobot_sts,
           bobot_asas = p_bobot_asas,
           remedial_cap_mode = v_mode,
           updated_by_user_id = p_actor_user_id,
           updated_at = v_now
     where institution_id = p_inst_id
       and setting_id = v_id;
    v_action := 'UPDATE_GRADE_SETTINGS';
  end if;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, v_action, p_academic_year_id,
    jsonb_build_object(
      'bobot_materi', p_bobot_materi,
      'bobot_sts', p_bobot_sts,
      'bobot_asas', p_bobot_asas,
      'remedial_cap_mode', v_mode
    )
  );

  return jsonb_build_object(
    'setting_id', v_id,
    'academic_year_id', p_academic_year_id,
    'bobot_materi', p_bobot_materi,
    'bobot_sts', p_bobot_sts,
    'bobot_asas', p_bobot_asas,
    'remedial_cap_mode', v_mode,
    'action', v_action
  );
end;
$function$;

create or replace function public.rpc_set_grade_semester_lock(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_semester_locked boolean,
  p_reason text default null
)
returns jsonb
language plpgsql
as $function$
declare
  v_locked boolean := coalesce(p_semester_locked, false);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_id text;
  v_now timestamptz := now();
begin
  perform public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER']);

  if not exists (
    select 1 from public.academic_years ay
     where ay.institution_id = p_inst_id and ay.academic_year_id = p_academic_year_id
  ) then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if not v_locked and char_length(coalesce(v_reason, '')) < 5 then
    raise exception 'Alasan buka kunci semester wajib diisi (minimal 5 karakter).' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('grade_settings:' || p_inst_id || ':' || p_academic_year_id));

  select setting_id into v_id
    from public.grade_settings
   where institution_id = p_inst_id
     and academic_year_id = p_academic_year_id;

  if not found then
    v_id := 'GST-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.grade_settings (
      setting_id, institution_id, academic_year_id,
      semester_locked, semester_locked_at, semester_locked_by,
      updated_by_user_id, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_academic_year_id,
      v_locked, case when v_locked then v_now else null end, case when v_locked then p_actor_user_id else null end,
      p_actor_user_id, v_now, v_now
    );
  else
    update public.grade_settings
       set semester_locked = v_locked,
           semester_locked_at = case when v_locked then v_now else null end,
           semester_locked_by = case when v_locked then p_actor_user_id else null end,
           updated_by_user_id = p_actor_user_id,
           updated_at = v_now
     where institution_id = p_inst_id
       and setting_id = v_id;
  end if;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username,
    case when v_locked then 'LOCK_GRADE_SEMESTER' else 'UNLOCK_GRADE_SEMESTER' end,
    p_academic_year_id,
    jsonb_build_object('semester_locked', v_locked, 'reason', v_reason)
  );

  return jsonb_build_object(
    'academic_year_id', p_academic_year_id,
    'semester_locked', v_locked
  );
end;
$function$;

-- -----------------------------------------------------------------------------
-- 14. RPC: KKTP per Semester, Mapel, dan Tingkat
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_grade_kktp(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_subject_id text default null,
  p_tingkat text default null
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_tkt_key text := nullif(public.penilaian_normalize_tingkat(p_tingkat), '');
  v_sbj_id text := nullif(btrim(coalesce(p_subject_id, '')), '');
  v_result jsonb := '[]'::jsonb;
begin
  perform public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );

  select coalesce(jsonb_agg(to_jsonb(t) order by t.subject_nama asc, t.tingkat_key asc), '[]'::jsonb)
    into v_result
    from (
      select
        gk.kktp_id,
        gk.academic_year_id,
        gk.subject_id,
        sbj.kode as subject_kode,
        sbj.nama as subject_nama,
        gk.tingkat_key,
        gk.tingkat_label,
        gk.kktp,
        gk.updated_at
      from public.grade_kktp gk
      join public.subjects sbj
        on sbj.institution_id = gk.institution_id
       and sbj.subject_id = gk.subject_id
      where gk.institution_id = p_inst_id
        and gk.academic_year_id = p_academic_year_id
        and (v_sbj_id is null or gk.subject_id = v_sbj_id)
        and (v_tkt_key is null or gk.tingkat_key = v_tkt_key)
    ) t;

  return v_result;
end;
$function$;

create or replace function public.rpc_save_grade_kktp(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_subject_id text,
  p_tingkat text,
  p_kktp smallint
)
returns jsonb
language plpgsql
as $function$
declare
  v_roles text[];
  v_key text := public.penilaian_normalize_tingkat(p_tingkat);
  v_label text := btrim(coalesce(p_tingkat, ''));
  v_sem_locked boolean;
  v_id text;
  v_action text;
  v_now timestamptz := now();
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WAKA_KURIKULUM']);

  if v_key = '' then
    raise exception 'Tingkat wajib diisi.' using errcode = 'P0001';
  end if;
  if p_kktp is null or p_kktp < 0 or p_kktp > 100 then
    raise exception 'Nilai KKTP harus bilangan bulat antara 0 sampai 100.' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.academic_years ay
     where ay.institution_id = p_inst_id and ay.academic_year_id = p_academic_year_id
  ) then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.subjects s
     where s.institution_id = p_inst_id and s.subject_id = p_subject_id
  ) then
    raise exception 'Mata pelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select s.semester_locked into v_sem_locked
    from public.penilaian_get_settings_row(p_inst_id, p_academic_year_id) s;
  if coalesce(v_sem_locked, false) and not (v_roles && array['SERVER']) then
    raise exception 'Penilaian semester ini telah dikunci penuh oleh SERVER.' using errcode = 'P0001';
  end if;

  select kktp_id into v_id
    from public.grade_kktp
   where institution_id = p_inst_id
     and academic_year_id = p_academic_year_id
     and subject_id = p_subject_id
     and tingkat_key = v_key;

  if not found then
    v_id := 'KKT-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.grade_kktp (
      kktp_id, institution_id, academic_year_id, subject_id,
      tingkat_key, tingkat_label, kktp, updated_by_user_id, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_academic_year_id, p_subject_id,
      v_key, v_label, p_kktp, p_actor_user_id, v_now, v_now
    );
    v_action := 'CREATE_GRADE_KKTP';
  else
    update public.grade_kktp
       set tingkat_label = v_label,
           kktp = p_kktp,
           updated_by_user_id = p_actor_user_id,
           updated_at = v_now
     where institution_id = p_inst_id
       and kktp_id = v_id;
    v_action := 'UPDATE_GRADE_KKTP';
  end if;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    jsonb_build_object(
      'academic_year_id', p_academic_year_id,
      'subject_id', p_subject_id,
      'tingkat_key', v_key,
      'kktp', p_kktp
    )
  );

  return jsonb_build_object(
    'kktp_id', v_id,
    'tingkat_key', v_key,
    'tingkat_label', v_label,
    'kktp', p_kktp,
    'action', v_action
  );
end;
$function$;

-- -----------------------------------------------------------------------------
-- 15. RPC: Tujuan Pembelajaran (TP)
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_learning_objectives(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_subject_id text default null,
  p_tingkat text default null,
  p_include_inactive boolean default false
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_all boolean;
  v_sbj_id text := nullif(btrim(coalesce(p_subject_id, '')), '');
  v_tkt_key text := nullif(public.penilaian_normalize_tingkat(p_tingkat), '');
  v_result jsonb := '[]'::jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL']
  );
  v_is_all := (v_roles && array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH']);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.subject_nama asc, t.tingkat_key asc, t.urutan asc, coalesce(t.kode, '') asc), '[]'::jsonb)
    into v_result
    from (
      select
        lo.objective_id,
        lo.academic_year_id,
        lo.subject_id,
        sbj.kode as subject_kode,
        sbj.nama as subject_nama,
        lo.tingkat_key,
        lo.tingkat_label,
        lo.kode,
        lo.deskripsi,
        lo.urutan,
        lo.is_active,
        lo.updated_at
      from public.learning_objectives lo
      join public.subjects sbj
        on sbj.institution_id = lo.institution_id
       and sbj.subject_id = lo.subject_id
      where lo.institution_id = p_inst_id
        and lo.academic_year_id = p_academic_year_id
        and (v_sbj_id is null or lo.subject_id = v_sbj_id)
        and (v_tkt_key is null or lo.tingkat_key = v_tkt_key)
        and (coalesce(p_include_inactive, false) or lo.is_active = true)
        and (
          v_is_all
          or (
            (v_roles && array['GURU_MAPEL']) and exists (
              select 1
                from public.teaching_assignments ta
                join public.classes c
                  on c.institution_id = ta.institution_id
                 and c.class_id = ta.class_id
               where ta.institution_id = p_inst_id
                 and ta.academic_year_id = lo.academic_year_id
                 and ta.subject_id = lo.subject_id
                 and ta.teacher_user_id = p_actor_user_id
                 and ta.is_active = true
                 and public.penilaian_normalize_tingkat(c.tingkat) = lo.tingkat_key
            )
          )
          or (
            (v_roles && array['WALI_KELAS']) and exists (
              select 1
                from public.classes c
               where c.institution_id = p_inst_id
                 and c.wali_user_id = p_actor_user_id
                 and public.penilaian_normalize_tingkat(c.tingkat) = lo.tingkat_key
            )
          )
        )
    ) t;

  return v_result;
end;
$function$;

create or replace function public.rpc_save_learning_objective(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_objective_id text,
  p_academic_year_id text,
  p_subject_id text,
  p_tingkat text,
  p_kode text,
  p_deskripsi text,
  p_urutan smallint default 1,
  p_is_active boolean default true
)
returns jsonb
language plpgsql
as $function$
declare
  v_id text := nullif(btrim(coalesce(p_objective_id, '')), '');
  v_key text := public.penilaian_normalize_tingkat(p_tingkat);
  v_label text := btrim(coalesce(p_tingkat, ''));
  v_kode text := nullif(btrim(coalesce(p_kode, '')), '');
  v_desc text := btrim(coalesce(p_deskripsi, ''));
  v_urutan smallint := coalesce(p_urutan, 1);
  v_active boolean := coalesce(p_is_active, true);
  v_existing record;
  v_action text;
  v_now timestamptz := now();
begin
  perform public.penilaian_assert_can_manage_tp(p_inst_id, p_actor_user_id, p_academic_year_id, p_subject_id, p_tingkat);

  if v_desc = '' or char_length(v_desc) > 500 then
    raise exception 'Deskripsi TP wajib diisi (maksimal 500 karakter).' using errcode = 'P0001';
  end if;
  if v_kode is not null and char_length(v_kode) > 40 then
    raise exception 'Kode TP maksimal 40 karakter.' using errcode = 'P0001';
  end if;
  if v_urutan < 1 or v_urutan > 999 then
    raise exception 'Urutan TP harus antara 1 sampai 999.' using errcode = 'P0001';
  end if;

  if v_active and v_kode is not null and exists (
    select 1
      from public.learning_objectives lo
     where lo.institution_id = p_inst_id
       and lo.academic_year_id = p_academic_year_id
       and lo.subject_id = p_subject_id
       and lo.tingkat_key = v_key
       and lo.is_active = true
       and lo.kode is not null
       and lower(btrim(lo.kode)) = lower(v_kode)
       and (v_id is null or lo.objective_id <> v_id)
  ) then
    raise exception 'Kode TP "%" sudah digunakan pada mata pelajaran, tingkat, dan semester ini.', v_kode using errcode = 'P0001';
  end if;

  if v_id is null then
    v_id := 'TPJ-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.learning_objectives (
      objective_id, institution_id, academic_year_id, subject_id,
      tingkat_key, tingkat_label, kode, deskripsi, urutan, is_active,
      created_by_user_id, updated_by_user_id, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_academic_year_id, p_subject_id,
      v_key, v_label, v_kode, v_desc, v_urutan, v_active,
      p_actor_user_id, p_actor_user_id, v_now, v_now
    );
    v_action := 'CREATE_LEARNING_OBJECTIVE';
  else
    select * into v_existing
      from public.learning_objectives lo
     where lo.institution_id = p_inst_id
       and lo.objective_id = v_id;
    if not found then
      raise exception 'Tujuan pembelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    -- Cek hak juga pada TP lama jika subject/tingkat/semester diubah
    perform public.penilaian_assert_can_manage_tp(
      p_inst_id, p_actor_user_id, v_existing.academic_year_id, v_existing.subject_id, v_existing.tingkat_key
    );

    update public.learning_objectives
       set academic_year_id = p_academic_year_id,
           subject_id = p_subject_id,
           tingkat_key = v_key,
           tingkat_label = v_label,
           kode = v_kode,
           deskripsi = v_desc,
           urutan = v_urutan,
           is_active = v_active,
           updated_by_user_id = p_actor_user_id,
           updated_at = v_now
     where institution_id = p_inst_id
       and objective_id = v_id;
    v_action := 'UPDATE_LEARNING_OBJECTIVE';
  end if;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    jsonb_build_object(
      'academic_year_id', p_academic_year_id,
      'subject_id', p_subject_id,
      'tingkat_key', v_key,
      'kode', v_kode,
      'is_active', v_active
    )
  );

  return jsonb_build_object('objective_id', v_id, 'action', v_action);
end;
$function$;

create or replace function public.rpc_cancel_learning_objective(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_objective_id text
)
returns jsonb
language plpgsql
as $function$
declare
  v_lo record;
begin
  select * into v_lo
    from public.learning_objectives
   where institution_id = p_inst_id
     and objective_id = btrim(coalesce(p_objective_id, ''));
  if not found then
    raise exception 'Tujuan pembelajaran tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  perform public.penilaian_assert_can_manage_tp(
    p_inst_id, p_actor_user_id, v_lo.academic_year_id, v_lo.subject_id, v_lo.tingkat_key
  );

  update public.learning_objectives
     set is_active = false,
         updated_by_user_id = p_actor_user_id,
         updated_at = now()
   where institution_id = p_inst_id
     and objective_id = v_lo.objective_id;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, 'CANCEL_LEARNING_OBJECTIVE', v_lo.objective_id,
    jsonb_build_object('kode', v_lo.kode, 'subject_id', v_lo.subject_id, 'tingkat_key', v_lo.tingkat_key)
  );

  return jsonb_build_object('objective_id', v_lo.objective_id, 'is_active', false);
end;
$function$;

-- -----------------------------------------------------------------------------
-- 16. RPC: Penilaian (Formatif, Sumatif Materi, STS, ASAS)
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_assessments(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_class_id text,
  p_subject_id text,
  p_jenis text default null,
  p_include_inactive boolean default false
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_jenis text := nullif(upper(btrim(coalesce(p_jenis, ''))), '');
  v_result jsonb := '[]'::jsonb;
begin
  perform public.penilaian_assert_can_read_target(p_inst_id, p_actor_user_id, p_academic_year_id, p_class_id, p_subject_id);

  select coalesce(jsonb_agg(to_jsonb(t) order by t.tanggal desc, t.created_at desc), '[]'::jsonb)
    into v_result
    from (
      select
        a.assessment_id,
        a.academic_year_id,
        a.class_id,
        a.subject_id,
        a.jenis,
        a.judul,
        a.tanggal,
        a.keterangan,
        a.is_active,
        a.updated_at,
        coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'objective_id', lo.objective_id,
              'kode', lo.kode,
              'deskripsi', lo.deskripsi
            ) order by lo.urutan asc, coalesce(lo.kode, '') asc
          )
          from public.assessment_objectives ao
          join public.learning_objectives lo
            on lo.institution_id = ao.institution_id
           and lo.objective_id = ao.objective_id
          where ao.institution_id = a.institution_id
            and ao.assessment_id = a.assessment_id
            and ao.is_active = true
        ), '[]'::jsonb) as objectives,
        (
          select count(*)::int
          from public.student_scores ss
          where ss.institution_id = a.institution_id
            and ss.assessment_id = a.assessment_id
            and ss.is_active = true
            and (ss.nilai_asli is not null or ss.is_excluded = true)
        ) as scored_count
      from public.assessments a
      where a.institution_id = p_inst_id
        and a.academic_year_id = p_academic_year_id
        and a.class_id = p_class_id
        and a.subject_id = p_subject_id
        and (v_jenis is null or a.jenis = v_jenis)
        and (coalesce(p_include_inactive, false) or a.is_active = true)
    ) t;

  return v_result;
end;
$function$;

create or replace function public.rpc_save_assessment(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_assessment_id text,
  p_academic_year_id text,
  p_class_id text,
  p_subject_id text,
  p_jenis text,
  p_judul text,
  p_tanggal date,
  p_keterangan text default null,
  p_objective_ids text[] default null
)
returns jsonb
language plpgsql
as $function$
declare
  v_id text := nullif(btrim(coalesce(p_assessment_id, '')), '');
  v_jenis text := upper(btrim(coalesce(p_jenis, '')));
  v_judul text := btrim(coalesce(p_judul, ''));
  v_ket text := nullif(btrim(coalesce(p_keterangan, '')), '');
  v_tingkat text;
  v_tkt_key text;
  v_obj_ids text[] := coalesce(p_objective_ids, '{}'::text[]);
  v_clean_objs text[] := '{}'::text[];
  v_oid text;
  v_existing record;
  v_action text;
  v_now timestamptz := now();
begin
  perform public.penilaian_assert_can_write(p_inst_id, p_actor_user_id, p_academic_year_id, p_class_id, p_subject_id);

  if v_jenis not in ('FORMATIF', 'SUMATIF_MATERI', 'STS', 'ASAS') then
    raise exception 'Jenis penilaian harus FORMATIF, SUMATIF_MATERI, STS, atau ASAS.' using errcode = 'P0001';
  end if;
  if v_judul = '' or char_length(v_judul) > 150 then
    raise exception 'Judul penilaian wajib diisi (maksimal 150 karakter).' using errcode = 'P0001';
  end if;
  if p_tanggal is null then
    raise exception 'Tanggal penilaian wajib diisi.' using errcode = 'P0001';
  end if;
  if v_ket is not null and char_length(v_ket) > 500 then
    raise exception 'Keterangan maksimal 500 karakter.' using errcode = 'P0001';
  end if;

  select c.tingkat into v_tingkat
    from public.classes c
   where c.institution_id = p_inst_id and c.class_id = p_class_id;
  v_tkt_key := public.penilaian_normalize_tingkat(v_tingkat);

  -- Bersihkan & validasi daftar TP
  select coalesce(array_agg(distinct btrim(x)), '{}'::text[])
    into v_clean_objs
    from unnest(v_obj_ids) x
   where btrim(coalesce(x, '')) <> '';

  if v_jenis = 'SUMATIF_MATERI' and coalesce(array_length(v_clean_objs, 1), 0) = 0 then
    raise exception 'Setiap penilaian Sumatif Materi wajib dikaitkan dengan minimal satu Tujuan Pembelajaran (TP).' using errcode = 'P0001';
  end if;

  foreach v_oid in array v_clean_objs loop
    if not exists (
      select 1 from public.learning_objectives lo
       where lo.institution_id = p_inst_id
         and lo.objective_id = v_oid
         and lo.academic_year_id = p_academic_year_id
         and lo.subject_id = p_subject_id
         and lo.tingkat_key = v_tkt_key
         and lo.is_active = true
    ) then
      raise exception 'Ada Tujuan Pembelajaran (TP) yang tidak valid, nonaktif, atau tidak sesuai mapel/tingkat kelas.' using errcode = 'P0001';
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtext('grade_target:' || p_inst_id || ':' || p_academic_year_id || ':' || p_class_id || ':' || p_subject_id));

  if v_id is null then
    if v_jenis in ('STS', 'ASAS') and exists (
      select 1 from public.assessments a
       where a.institution_id = p_inst_id
         and a.academic_year_id = p_academic_year_id
         and a.class_id = p_class_id
         and a.subject_id = p_subject_id
         and a.jenis = v_jenis
         and a.is_active = true
    ) then
      raise exception 'Penilaian % aktif sudah ada untuk kelas dan mata pelajaran ini (maksimal 1).', v_jenis using errcode = 'P0001';
    end if;

    v_id := 'ASM-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    insert into public.assessments (
      assessment_id, institution_id, academic_year_id, class_id, subject_id,
      jenis, judul, tanggal, keterangan, is_active,
      created_by_user_id, updated_by_user_id, created_at, updated_at
    ) values (
      v_id, p_inst_id, p_academic_year_id, p_class_id, p_subject_id,
      v_jenis, v_judul, p_tanggal, v_ket, true,
      p_actor_user_id, p_actor_user_id, v_now, v_now
    );
    v_action := 'CREATE_ASSESSMENT';
  else
    select * into v_existing
      from public.assessments a
     where a.institution_id = p_inst_id
       and a.assessment_id = v_id;
    if not found then
      raise exception 'Penilaian tidak ditemukan di lembaga ini.' using errcode = 'P0001';
    end if;
    if not v_existing.is_active then
      raise exception 'Penilaian yang sudah dibatalkan tidak dapat diubah.' using errcode = 'P0001';
    end if;
    if v_existing.academic_year_id <> p_academic_year_id or v_existing.class_id <> p_class_id or v_existing.subject_id <> p_subject_id then
      raise exception 'Kelas, mapel, dan semester penilaian tidak boleh dipindahkan. Batalkan lalu buat penilaian baru.' using errcode = 'P0001';
    end if;
    if v_jenis in ('STS', 'ASAS') and exists (
      select 1 from public.assessments a
       where a.institution_id = p_inst_id
         and a.academic_year_id = p_academic_year_id
         and a.class_id = p_class_id
         and a.subject_id = p_subject_id
         and a.jenis = v_jenis
         and a.is_active = true
         and a.assessment_id <> v_id
    ) then
      raise exception 'Penilaian % aktif lain sudah ada untuk kelas dan mata pelajaran ini (maksimal 1).', v_jenis using errcode = 'P0001';
    end if;

    update public.assessments
       set jenis = v_jenis,
           judul = v_judul,
           tanggal = p_tanggal,
           keterangan = v_ket,
           updated_by_user_id = p_actor_user_id,
           updated_at = v_now
     where institution_id = p_inst_id
       and assessment_id = v_id;
    v_action := 'UPDATE_ASSESSMENT';
  end if;

  -- Sinkronisasi relasi TP tanpa hard delete
  update public.assessment_objectives
     set is_active = false, updated_at = v_now
   where institution_id = p_inst_id
     and assessment_id = v_id
     and not (objective_id = any(v_clean_objs));

  foreach v_oid in array v_clean_objs loop
    insert into public.assessment_objectives (
      id, institution_id, assessment_id, objective_id, is_active, created_at, updated_at
    ) values (
      'AOB-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
      p_inst_id, v_id, v_oid, true, v_now, v_now
    )
    on conflict (institution_id, assessment_id, objective_id)
    do update set is_active = true, updated_at = v_now;
  end loop;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, v_action, v_id,
    jsonb_build_object(
      'academic_year_id', p_academic_year_id,
      'class_id', p_class_id,
      'subject_id', p_subject_id,
      'jenis', v_jenis,
      'judul', v_judul,
      'tanggal', p_tanggal,
      'objective_ids', to_jsonb(v_clean_objs)
    )
  );

  return jsonb_build_object('assessment_id', v_id, 'action', v_action);
end;
$function$;

create or replace function public.rpc_cancel_assessment(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_assessment_id text
)
returns jsonb
language plpgsql
as $function$
declare
  v_a record;
begin
  select * into v_a
    from public.assessments
   where institution_id = p_inst_id
     and assessment_id = btrim(coalesce(p_assessment_id, ''));
  if not found then
    raise exception 'Penilaian tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  perform public.penilaian_assert_can_write(p_inst_id, p_actor_user_id, v_a.academic_year_id, v_a.class_id, v_a.subject_id);

  update public.assessments
     set is_active = false,
         updated_by_user_id = p_actor_user_id,
         updated_at = now()
   where institution_id = p_inst_id
     and assessment_id = v_a.assessment_id;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, 'CANCEL_ASSESSMENT', v_a.assessment_id,
    jsonb_build_object('jenis', v_a.jenis, 'judul', v_a.judul, 'class_id', v_a.class_id, 'subject_id', v_a.subject_id)
  );

  return jsonb_build_object('assessment_id', v_a.assessment_id, 'is_active', false);
end;
$function$;

-- -----------------------------------------------------------------------------
-- 17. RPC: Daftar & Simpan Nilai Siswa per Penilaian
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_assessment_scores(
  p_inst_id text,
  p_actor_user_id text,
  p_assessment_id text
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_a record;
  v_tahun text;
  v_tingkat text;
  v_cap_mode text;
  v_kktp smallint;
  v_is_locked boolean := false;
  v_students jsonb := '[]'::jsonb;
  v_moved jsonb := '[]'::jsonb;
  v_objs jsonb := '[]'::jsonb;
begin
  select * into v_a
    from public.assessments
   where institution_id = p_inst_id
     and assessment_id = btrim(coalesce(p_assessment_id, ''));
  if not found then
    raise exception 'Penilaian tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  perform public.penilaian_assert_can_read_target(p_inst_id, p_actor_user_id, v_a.academic_year_id, v_a.class_id, v_a.subject_id);

  select c.nama_tahun_ajaran, c.tingkat
    into v_tahun, v_tingkat
    from public.classes c
   where c.institution_id = p_inst_id and c.class_id = v_a.class_id;

  select s.remedial_cap_mode into v_cap_mode
    from public.penilaian_get_settings_row(p_inst_id, v_a.academic_year_id) s;
  v_kktp := public.penilaian_get_kktp_value(p_inst_id, v_a.academic_year_id, v_a.subject_id, v_tingkat);

  select coalesce(gl.is_locked, false) into v_is_locked
    from public.grade_locks gl
   where gl.institution_id = p_inst_id
     and gl.academic_year_id = v_a.academic_year_id
     and gl.class_id = v_a.class_id
     and gl.subject_id = v_a.subject_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'objective_id', lo.objective_id,
    'kode', lo.kode,
    'deskripsi', lo.deskripsi
  ) order by lo.urutan asc, coalesce(lo.kode, '') asc), '[]'::jsonb)
    into v_objs
    from public.assessment_objectives ao
    join public.learning_objectives lo
      on lo.institution_id = ao.institution_id
     and lo.objective_id = ao.objective_id
   where ao.institution_id = p_inst_id
     and ao.assessment_id = v_a.assessment_id
     and ao.is_active = true;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama asc, t.nis asc), '[]'::jsonb)
    into v_students
    from (
      select
        st.student_id,
        st.nis,
        st.nisn,
        st.nama,
        st.jenis_kelamin,
        ss.nilai_asli,
        ss.nilai_remedial,
        public.penilaian_effective_score(ss.nilai_asli, ss.nilai_remedial, v_kktp, v_cap_mode, v_a.jenis) as nilai_efektif,
        coalesce(ss.is_excluded, false) as is_excluded,
        ss.excluded_reason,
        ss.catatan,
        false as is_moved_out
      from public.enrollments e
      join public.students st
        on st.institution_id = e.institution_id
       and st.student_id = e.student_id
      left join public.student_scores ss
        on ss.institution_id = p_inst_id
       and ss.assessment_id = v_a.assessment_id
       and ss.student_id = st.student_id
       and ss.is_active = true
      where e.institution_id = p_inst_id
        and e.class_id = v_a.class_id
        and e.nama_tahun_ajaran = v_tahun
        and st.status = 'aktif'
    ) t;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.nama asc), '[]'::jsonb)
    into v_moved
    from (
      select
        st.student_id,
        st.nis,
        st.nisn,
        st.nama,
        st.status as student_status,
        c_cur.nama_kelas as current_class_name,
        ss.nilai_asli,
        ss.nilai_remedial,
        public.penilaian_effective_score(ss.nilai_asli, ss.nilai_remedial, v_kktp, v_cap_mode, v_a.jenis) as nilai_efektif,
        coalesce(ss.is_excluded, false) as is_excluded,
        ss.excluded_reason,
        true as is_moved_out
      from public.student_scores ss
      join public.students st
        on st.institution_id = ss.institution_id
       and st.student_id = ss.student_id
      left join public.enrollments e_cur
        on e_cur.institution_id = st.institution_id
       and e_cur.student_id = st.student_id
       and e_cur.nama_tahun_ajaran = v_tahun
      left join public.classes c_cur
        on c_cur.institution_id = e_cur.institution_id
       and c_cur.class_id = e_cur.class_id
      where ss.institution_id = p_inst_id
        and ss.assessment_id = v_a.assessment_id
        and ss.is_active = true
        and (st.status <> 'aktif' or e_cur.class_id is null or e_cur.class_id <> v_a.class_id)
    ) m;

  return jsonb_build_object(
    'assessment', jsonb_build_object(
      'assessment_id', v_a.assessment_id,
      'academic_year_id', v_a.academic_year_id,
      'class_id', v_a.class_id,
      'subject_id', v_a.subject_id,
      'jenis', v_a.jenis,
      'judul', v_a.judul,
      'tanggal', v_a.tanggal,
      'keterangan', v_a.keterangan,
      'is_active', v_a.is_active,
      'objectives', v_objs
    ),
    'kktp', v_kktp,
    'remedial_cap_mode', v_cap_mode,
    'is_locked', coalesce(v_is_locked, false),
    'students', v_students,
    'moved_students', v_moved
  );
end;
$function$;

create or replace function public.rpc_save_assessment_scores(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_assessment_id text,
  p_scores jsonb
)
returns jsonb
language plpgsql
as $function$
declare
  v_a record;
  v_tahun text;
  v_item jsonb;
  v_sid text;
  v_asli smallint;
  v_rem smallint;
  v_excl boolean;
  v_reason text;
  v_catatan text;
  v_saved int := 0;
  v_now timestamptz := now();
begin
  select * into v_a
    from public.assessments
   where institution_id = p_inst_id
     and assessment_id = btrim(coalesce(p_assessment_id, ''));
  if not found then
    raise exception 'Penilaian tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;
  if not v_a.is_active then
    raise exception 'Penilaian sudah dibatalkan dan tidak dapat diisi nilainya.' using errcode = 'P0001';
  end if;

  perform public.penilaian_assert_can_write(p_inst_id, p_actor_user_id, v_a.academic_year_id, v_a.class_id, v_a.subject_id);

  if p_scores is null or jsonb_typeof(p_scores) <> 'array' then
    raise exception 'Daftar nilai siswa harus berupa array JSON.' using errcode = 'P0001';
  end if;

  select c.nama_tahun_ajaran into v_tahun
    from public.classes c
   where c.institution_id = p_inst_id and c.class_id = v_a.class_id;

  perform pg_advisory_xact_lock(hashtext('grade_target:' || p_inst_id || ':' || v_a.academic_year_id || ':' || v_a.class_id || ':' || v_a.subject_id));

  for v_item in select * from jsonb_array_elements(p_scores) loop
    v_sid := btrim(coalesce(v_item->>'student_id', ''));
    if v_sid = '' then
      raise exception 'student_id wajib diisi pada setiap baris nilai.' using errcode = 'P0001';
    end if;

    if not exists (
      select 1
        from public.enrollments e
        join public.students st
          on st.institution_id = e.institution_id
         and st.student_id = e.student_id
       where e.institution_id = p_inst_id
         and e.class_id = v_a.class_id
         and e.nama_tahun_ajaran = v_tahun
         and e.student_id = v_sid
         and st.status = 'aktif'
    ) then
      raise exception 'Ada siswa yang tidak terdaftar aktif di kelas ini pada tahun ajaran berjalan.' using errcode = 'P0001';
    end if;

    v_excl := coalesce((v_item->>'is_excluded')::boolean, false);
    v_reason := nullif(btrim(coalesce(v_item->>'excluded_reason', '')), '');
    v_catatan := nullif(btrim(coalesce(v_item->>'catatan', '')), '');

    if v_catatan is not null and char_length(v_catatan) > 300 then
      raise exception 'Catatan nilai maksimal 300 karakter.' using errcode = 'P0001';
    end if;
    if v_reason is not null and char_length(v_reason) > 300 then
      raise exception 'Alasan pengecualian maksimal 300 karakter.' using errcode = 'P0001';
    end if;

    v_asli := null;
    if v_item ? 'nilai_asli' and jsonb_typeof(v_item->'nilai_asli') <> 'null' and btrim(coalesce(v_item->>'nilai_asli', '')) <> '' then
      if not ((v_item->>'nilai_asli') ~ '^\d{1,3}$') then
        raise exception 'Nilai asli harus bilangan bulat 0 sampai 100.' using errcode = 'P0001';
      end if;
      v_asli := (v_item->>'nilai_asli')::smallint;
      if v_asli < 0 or v_asli > 100 then
        raise exception 'Nilai asli harus bilangan bulat 0 sampai 100.' using errcode = 'P0001';
      end if;
    end if;

    v_rem := null;
    if v_item ? 'nilai_remedial' and jsonb_typeof(v_item->'nilai_remedial') <> 'null' and btrim(coalesce(v_item->>'nilai_remedial', '')) <> '' then
      if not ((v_item->>'nilai_remedial') ~ '^\d{1,3}$') then
        raise exception 'Nilai remedial harus bilangan bulat 0 sampai 100.' using errcode = 'P0001';
      end if;
      v_rem := (v_item->>'nilai_remedial')::smallint;
      if v_rem < 0 or v_rem > 100 then
        raise exception 'Nilai remedial harus bilangan bulat 0 sampai 100.' using errcode = 'P0001';
      end if;
    end if;

    if v_a.jenis = 'FORMATIF' and (v_excl or v_rem is not null) then
      raise exception 'Remedial dan status Dikecualikan tidak berlaku untuk penilaian Formatif.' using errcode = 'P0001';
    end if;
    if v_a.jenis <> 'SUMATIF_MATERI' and v_excl then
      raise exception 'Status Dikecualikan hanya berlaku untuk Sumatif Materi (siswa pindahan).' using errcode = 'P0001';
    end if;
    if v_excl then
      if v_reason is null then
        raise exception 'Alasan wajib diisi untuk siswa berstatus Dikecualikan.' using errcode = 'P0001';
      end if;
      v_asli := null;
      v_rem := null;
    else
      v_reason := null;
      if v_rem is not null and v_asli is null then
        raise exception 'Nilai asli wajib diisi sebelum memasukkan nilai remedial.' using errcode = 'P0001';
      end if;
    end if;

    insert into public.student_scores (
      score_id, institution_id, assessment_id, student_id,
      nilai_asli, nilai_remedial, is_excluded, excluded_reason, catatan,
      is_active, updated_by_user_id, created_at, updated_at
    ) values (
      'SCR-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
      p_inst_id, v_a.assessment_id, v_sid,
      v_asli, v_rem, v_excl, v_reason, v_catatan,
      true, p_actor_user_id, v_now, v_now
    )
    on conflict (institution_id, assessment_id, student_id)
    do update set
      nilai_asli = excluded.nilai_asli,
      nilai_remedial = excluded.nilai_remedial,
      is_excluded = excluded.is_excluded,
      excluded_reason = excluded.excluded_reason,
      catatan = excluded.catatan,
      is_active = true,
      updated_by_user_id = p_actor_user_id,
      updated_at = v_now;

    v_saved := v_saved + 1;
  end loop;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, 'SAVE_ASSESSMENT_SCORES', v_a.assessment_id,
    jsonb_build_object('saved_count', v_saved, 'jenis', v_a.jenis, 'class_id', v_a.class_id, 'subject_id', v_a.subject_id)
  );

  return jsonb_build_object('assessment_id', v_a.assessment_id, 'saved_count', v_saved);
end;
$function$;

-- -----------------------------------------------------------------------------
-- 18. RPC: Ringkasan Nilai Rapor, Sunting Deskripsi, Kunci & Buka Kunci
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_class_grades(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_class_id text,
  p_subject_id text
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_lock record;
  v_live jsonb;
  v_cls record;
  v_sbj record;
  v_snap_students jsonb := '[]'::jsonb;
  v_headers jsonb := '[]'::jsonb;
  v_sem_locked boolean := false;
begin
  perform public.penilaian_assert_can_read_target(p_inst_id, p_actor_user_id, p_academic_year_id, p_class_id, p_subject_id);

  select c.nama_kelas, c.tingkat, c.nama_tahun_ajaran into v_cls
    from public.classes c
   where c.institution_id = p_inst_id and c.class_id = p_class_id;

  select s.kode, s.nama into v_sbj
    from public.subjects s
   where s.institution_id = p_inst_id and s.subject_id = p_subject_id;

  select s.semester_locked into v_sem_locked
    from public.penilaian_get_settings_row(p_inst_id, p_academic_year_id) s;

  select * into v_lock
    from public.grade_locks gl
   where gl.institution_id = p_inst_id
     and gl.academic_year_id = p_academic_year_id
     and gl.class_id = p_class_id
     and gl.subject_id = p_subject_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'assessment_id', a.assessment_id,
    'jenis', a.jenis,
    'judul', a.judul,
    'tanggal', a.tanggal
  ) order by a.jenis asc, a.tanggal asc, a.judul asc), '[]'::jsonb)
    into v_headers
    from public.assessments a
   where a.institution_id = p_inst_id
     and a.academic_year_id = p_academic_year_id
     and a.class_id = p_class_id
     and a.subject_id = p_subject_id
     and a.is_active = true
     and a.jenis in ('SUMATIF_MATERI', 'STS', 'ASAS');

  if v_lock.lock_id is not null and v_lock.is_locked then
    select coalesce(jsonb_agg(jsonb_build_object(
      'student_id', gs.student_id,
      'nis', gs.nis_snapshot,
      'nisn', gs.nisn_snapshot,
      'nama', gs.nama_snapshot,
      'is_moved_out', false,
      'nilai_materi_avg', gs.nilai_materi_avg,
      'nilai_sts', gs.nilai_sts,
      'nilai_asas', gs.nilai_asas,
      'nilai_rapor', gs.nilai_rapor,
      'predikat', gs.predikat,
      'is_complete', true,
      'missing_reasons', '[]'::jsonb,
      'is_manual_description', gs.is_manual_description,
      'deskripsi_capaian', gs.deskripsi_capaian,
      'detail_sumatif', gs.detail_sumatif_json
    ) order by gs.nama_snapshot asc, coalesce(gs.nis_snapshot, '') asc), '[]'::jsonb)
      into v_snap_students
      from public.grade_summaries gs
     where gs.institution_id = p_inst_id
       and gs.academic_year_id = p_academic_year_id
       and gs.class_id = p_class_id
       and gs.subject_id = p_subject_id
       and gs.is_active = true;

    return jsonb_build_object(
      'status', 'TERKUNCI',
      'is_locked', true,
      'semester_locked', coalesce(v_sem_locked, false),
      'academic_year_id', p_academic_year_id,
      'class_id', p_class_id,
      'nama_kelas', v_cls.nama_kelas,
      'tingkat', v_cls.tingkat,
      'subject_id', p_subject_id,
      'subject_kode', v_sbj.kode,
      'subject_nama', v_sbj.nama,
      'bobot_materi', v_lock.bobot_materi,
      'bobot_sts', v_lock.bobot_sts,
      'bobot_asas', v_lock.bobot_asas,
      'kktp', v_lock.kktp_dipakai,
      'remedial_cap_mode', v_lock.remedial_cap_mode,
      'locked_at', v_lock.locked_at,
      'locked_by_user_id', v_lock.locked_by_user_id,
      'assessments', v_headers,
      'students', v_snap_students,
      'moved_students', '[]'::jsonb
    );
  end if;

  v_live := public.penilaian_compute_live_rows(p_inst_id, p_academic_year_id, p_class_id, p_subject_id, true);

  return v_live || jsonb_build_object(
    'status', 'DRAF',
    'is_locked', false,
    'semester_locked', coalesce(v_sem_locked, false),
    'academic_year_id', p_academic_year_id,
    'class_id', p_class_id,
    'nama_kelas', v_cls.nama_kelas,
    'tingkat', v_cls.tingkat,
    'subject_id', p_subject_id,
    'subject_kode', v_sbj.kode,
    'subject_nama', v_sbj.nama,
    'locked_at', null,
    'locked_by_user_id', null,
    'assessments', v_headers
  );
end;
$function$;

create or replace function public.rpc_save_grade_description(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_class_id text,
  p_subject_id text,
  p_student_id text,
  p_deskripsi_manual text,
  p_use_manual boolean default true
)
returns jsonb
language plpgsql
as $function$
declare
  v_use boolean := coalesce(p_use_manual, true);
  v_text text := nullif(btrim(coalesce(p_deskripsi_manual, '')), '');
  v_id text;
  v_now timestamptz := now();
begin
  perform public.penilaian_assert_can_write(p_inst_id, p_actor_user_id, p_academic_year_id, p_class_id, p_subject_id);

  if not exists (
    select 1 from public.students s
     where s.institution_id = p_inst_id and s.student_id = p_student_id
  ) then
    raise exception 'Siswa tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  if v_use then
    if v_text is null then
      raise exception 'Teks deskripsi manual wajib diisi.' using errcode = 'P0001';
    end if;
    if char_length(v_text) > 1000 then
      raise exception 'Deskripsi capaian maksimal 1000 karakter.' using errcode = 'P0001';
    end if;
  else
    v_text := null;
  end if;

  insert into public.grade_descriptions (
    description_id, institution_id, academic_year_id, class_id, subject_id, student_id,
    deskripsi_manual, is_manual, updated_by_user_id, created_at, updated_at
  ) values (
    'GDS-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_academic_year_id, p_class_id, p_subject_id, p_student_id,
    v_text, v_use, p_actor_user_id, v_now, v_now
  )
  on conflict (institution_id, academic_year_id, class_id, subject_id, student_id)
  do update set
    deskripsi_manual = excluded.deskripsi_manual,
    is_manual = excluded.is_manual,
    updated_by_user_id = p_actor_user_id,
    updated_at = v_now
  returning description_id into v_id;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, 'SAVE_GRADE_DESCRIPTION', v_id,
    jsonb_build_object(
      'academic_year_id', p_academic_year_id,
      'class_id', p_class_id,
      'subject_id', p_subject_id,
      'student_id', p_student_id,
      'is_manual', v_use
    )
  );

  return jsonb_build_object('description_id', v_id, 'is_manual', v_use);
end;
$function$;

create or replace function public.rpc_lock_grades(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_class_id text,
  p_subject_id text
)
returns jsonb
language plpgsql
as $function$
declare
  v_live jsonb;
  v_students jsonb;
  v_total int;
  v_item jsonb;
  v_incomplete_count int := 0;
  v_incomplete_samples text[] := '{}'::text[];
  v_kept_ids text[] := '{}'::text[];
  v_lock_id text;
  v_now timestamptz := now();
begin
  perform public.penilaian_assert_can_write(p_inst_id, p_actor_user_id, p_academic_year_id, p_class_id, p_subject_id);

  perform pg_advisory_xact_lock(hashtext('grade_target:' || p_inst_id || ':' || p_academic_year_id || ':' || p_class_id || ':' || p_subject_id));

  v_live := public.penilaian_compute_live_rows(p_inst_id, p_academic_year_id, p_class_id, p_subject_id, false);
  v_students := coalesce(v_live->'students', '[]'::jsonb);
  v_total := jsonb_array_length(v_students);

  if v_total = 0 then
    raise exception 'Tidak ada siswa aktif di kelas ini untuk dikunci nilainya.' using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(v_students) loop
    if not coalesce((v_item->>'is_complete')::boolean, false) then
      v_incomplete_count := v_incomplete_count + 1;
      if coalesce(array_length(v_incomplete_samples, 1), 0) < 5 then
        v_incomplete_samples := array_append(v_incomplete_samples, coalesce(v_item->>'nama', '-'));
      end if;
    end if;
  end loop;

  if v_incomplete_count > 0 then
    raise exception 'Nilai belum dapat dikunci. Masih ada % siswa dengan nilai belum lengkap (contoh: %).',
      v_incomplete_count, array_to_string(v_incomplete_samples, ', ')
      using errcode = 'P0001';
  end if;

  insert into public.grade_locks (
    lock_id, institution_id, academic_year_id, class_id, subject_id,
    is_locked, bobot_materi, bobot_sts, bobot_asas, kktp_dipakai, remedial_cap_mode,
    total_students, locked_by_user_id, locked_at, created_at, updated_at
  ) values (
    'GLK-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    p_inst_id, p_academic_year_id, p_class_id, p_subject_id,
    true,
    (v_live->>'bobot_materi')::smallint,
    (v_live->>'bobot_sts')::smallint,
    (v_live->>'bobot_asas')::smallint,
    (v_live->>'kktp')::smallint,
    v_live->>'remedial_cap_mode',
    v_total, p_actor_user_id, v_now, v_now, v_now
  )
  on conflict (institution_id, academic_year_id, class_id, subject_id)
  do update set
    is_locked = true,
    bobot_materi = excluded.bobot_materi,
    bobot_sts = excluded.bobot_sts,
    bobot_asas = excluded.bobot_asas,
    kktp_dipakai = excluded.kktp_dipakai,
    remedial_cap_mode = excluded.remedial_cap_mode,
    total_students = excluded.total_students,
    locked_by_user_id = p_actor_user_id,
    locked_at = v_now,
    updated_at = v_now
  returning lock_id into v_lock_id;

  for v_item in select * from jsonb_array_elements(v_students) loop
    v_kept_ids := array_append(v_kept_ids, v_item->>'student_id');
    insert into public.grade_summaries (
      summary_id, institution_id, academic_year_id, class_id, subject_id, student_id,
      nis_snapshot, nisn_snapshot, nama_snapshot,
      nilai_materi_avg, nilai_sts, nilai_asas, nilai_rapor, predikat,
      deskripsi_capaian, is_manual_description,
      kktp_dipakai, bobot_materi, bobot_sts, bobot_asas, remedial_cap_mode,
      detail_sumatif_json, is_active, locked_by_user_id, locked_at, created_at, updated_at
    ) values (
      'GSM-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
      p_inst_id, p_academic_year_id, p_class_id, p_subject_id, v_item->>'student_id',
      v_item->>'nis', v_item->>'nisn', v_item->>'nama',
      nullif(v_item->>'nilai_materi_avg', '')::numeric(6,2),
      nullif(v_item->>'nilai_sts', '')::smallint,
      nullif(v_item->>'nilai_asas', '')::smallint,
      (v_item->>'nilai_rapor')::smallint,
      v_item->>'predikat',
      coalesce(v_item->>'deskripsi_capaian', ''),
      coalesce((v_item->>'is_manual_description')::boolean, false),
      (v_live->>'kktp')::smallint,
      (v_live->>'bobot_materi')::smallint,
      (v_live->>'bobot_sts')::smallint,
      (v_live->>'bobot_asas')::smallint,
      v_live->>'remedial_cap_mode',
      coalesce(v_item->'detail_sumatif', '[]'::jsonb),
      true, p_actor_user_id, v_now, v_now, v_now
    )
    on conflict (institution_id, academic_year_id, class_id, subject_id, student_id)
    do update set
      nis_snapshot = excluded.nis_snapshot,
      nisn_snapshot = excluded.nisn_snapshot,
      nama_snapshot = excluded.nama_snapshot,
      nilai_materi_avg = excluded.nilai_materi_avg,
      nilai_sts = excluded.nilai_sts,
      nilai_asas = excluded.nilai_asas,
      nilai_rapor = excluded.nilai_rapor,
      predikat = excluded.predikat,
      deskripsi_capaian = excluded.deskripsi_capaian,
      is_manual_description = excluded.is_manual_description,
      kktp_dipakai = excluded.kktp_dipakai,
      bobot_materi = excluded.bobot_materi,
      bobot_sts = excluded.bobot_sts,
      bobot_asas = excluded.bobot_asas,
      remedial_cap_mode = excluded.remedial_cap_mode,
      detail_sumatif_json = excluded.detail_sumatif_json,
      is_active = true,
      locked_by_user_id = p_actor_user_id,
      locked_at = v_now,
      updated_at = v_now;
  end loop;

  -- Nonaktifkan snapshot siswa lama yang sudah pindah kelas/keluar (tanpa hapus permanen)
  update public.grade_summaries
     set is_active = false, updated_at = v_now
   where institution_id = p_inst_id
     and academic_year_id = p_academic_year_id
     and class_id = p_class_id
     and subject_id = p_subject_id
     and not (student_id = any(v_kept_ids));

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, 'LOCK_GRADES', v_lock_id,
    jsonb_build_object(
      'academic_year_id', p_academic_year_id,
      'class_id', p_class_id,
      'subject_id', p_subject_id,
      'total_students', v_total,
      'kktp', (v_live->>'kktp')::smallint,
      'bobot_materi', (v_live->>'bobot_materi')::smallint,
      'bobot_sts', (v_live->>'bobot_sts')::smallint,
      'bobot_asas', (v_live->>'bobot_asas')::smallint
    )
  );

  return jsonb_build_object(
    'lock_id', v_lock_id,
    'is_locked', true,
    'total_students', v_total,
    'locked_at', v_now
  );
end;
$function$;

create or replace function public.rpc_unlock_grades(
  p_inst_id text,
  p_actor_user_id text,
  p_actor_username text,
  p_academic_year_id text,
  p_class_id text,
  p_subject_id text,
  p_reason text
)
returns jsonb
language plpgsql
as $function$
declare
  v_roles text[];
  v_reason text := btrim(coalesce(p_reason, ''));
  v_sem_locked boolean := false;
  v_lock_id text;
  v_now timestamptz := now();
begin
  v_roles := public.assert_data_induk_role(p_inst_id, p_actor_user_id, array['SERVER', 'WAKA_KURIKULUM']);

  if char_length(v_reason) < 5 then
    raise exception 'Alasan buka kunci wajib diisi (minimal 5 karakter).' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Alasan buka kunci maksimal 500 karakter.' using errcode = 'P0001';
  end if;

  select s.semester_locked into v_sem_locked
    from public.penilaian_get_settings_row(p_inst_id, p_academic_year_id) s;
  if coalesce(v_sem_locked, false) and not (v_roles && array['SERVER']) then
    raise exception 'Penilaian semester ini telah dikunci penuh oleh SERVER.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('grade_target:' || p_inst_id || ':' || p_academic_year_id || ':' || p_class_id || ':' || p_subject_id));

  update public.grade_locks
     set is_locked = false,
         unlocked_by_user_id = p_actor_user_id,
         unlocked_at = v_now,
         unlock_reason = v_reason,
         updated_at = v_now
   where institution_id = p_inst_id
     and academic_year_id = p_academic_year_id
     and class_id = p_class_id
     and subject_id = p_subject_id
     and is_locked = true
  returning lock_id into v_lock_id;

  if not found then
    raise exception 'Nilai kelas dan mata pelajaran ini tidak dalam keadaan terkunci.' using errcode = 'P0001';
  end if;

  perform public.penilaian_audit(
    p_inst_id, p_actor_user_id, p_actor_username, 'UNLOCK_GRADES', v_lock_id,
    jsonb_build_object(
      'academic_year_id', p_academic_year_id,
      'class_id', p_class_id,
      'subject_id', p_subject_id,
      'reason', v_reason
    )
  );

  return jsonb_build_object('lock_id', v_lock_id, 'is_locked', false, 'unlocked_at', v_now);
end;
$function$;

create or replace function public.rpc_get_class_lock_overview(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_class_id text default null
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_all boolean;
  v_cls_id text := nullif(btrim(coalesce(p_class_id, '')), '');
  v_result jsonb := '[]'::jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS']
  );
  v_is_all := (v_roles && array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH']);

  if not v_is_all and v_cls_id is not null then
    if not exists (
      select 1 from public.classes c
       where c.institution_id = p_inst_id
         and c.class_id = v_cls_id
         and c.wali_user_id = p_actor_user_id
    ) then
      raise exception 'Akses ditolak. Anda hanya dapat memantau kelas yang Anda walikan.' using errcode = 'P0001';
    end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.tingkat_key asc, t.nama_kelas asc, t.subject_nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        ta.class_id,
        c.nama_kelas,
        c.tingkat,
        public.penilaian_normalize_tingkat(c.tingkat) as tingkat_key,
        ta.subject_id,
        sbj.kode as subject_kode,
        sbj.nama as subject_nama,
        coalesce(sp.full_name, u.username) as teacher_name,
        coalesce(gl.is_locked, false) as is_locked,
        gl.locked_at,
        gl.total_students,
        public.penilaian_get_kktp_value(p_inst_id, p_academic_year_id, ta.subject_id, c.tingkat) as kktp
      from public.teaching_assignments ta
      join public.classes c
        on c.institution_id = ta.institution_id
       and c.class_id = ta.class_id
      join public.subjects sbj
        on sbj.institution_id = ta.institution_id
       and sbj.subject_id = ta.subject_id
      join public.users u
        on u.institution_id = ta.institution_id
       and u.user_id = ta.teacher_user_id
      left join public.staff_profiles sp
        on sp.institution_id = ta.institution_id
       and sp.user_id = ta.teacher_user_id
      left join public.grade_locks gl
        on gl.institution_id = ta.institution_id
       and gl.academic_year_id = ta.academic_year_id
       and gl.class_id = ta.class_id
       and gl.subject_id = ta.subject_id
      where ta.institution_id = p_inst_id
        and ta.academic_year_id = p_academic_year_id
        and ta.is_active = true
        and (v_cls_id is null or ta.class_id = v_cls_id)
        and (v_is_all or c.wali_user_id = p_actor_user_id)
    ) t;

  return v_result;
end;
$function$;

-- Endpoint baca resmi untuk modul Rapor berikutnya: HANYA mengembalikan nilai TERKUNCI
create or replace function public.rpc_get_locked_grades_for_rapor(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text,
  p_class_id text,
  p_student_id text default null
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_roles text[];
  v_is_all boolean;
  v_std_id text := nullif(btrim(coalesce(p_student_id, '')), '');
  v_result jsonb := '[]'::jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS']
  );
  v_is_all := (v_roles && array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH']);

  if not v_is_all and not exists (
    select 1 from public.classes c
     where c.institution_id = p_inst_id
       and c.class_id = p_class_id
       and c.wali_user_id = p_actor_user_id
  ) then
    raise exception 'Akses ditolak. Anda hanya dapat melihat nilai rapor terkunci untuk kelas yang Anda walikan.' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.nama_snapshot asc, t.subject_nama asc), '[]'::jsonb)
    into v_result
    from (
      select
        gs.student_id,
        gs.nis_snapshot,
        gs.nisn_snapshot,
        gs.nama_snapshot,
        gs.subject_id,
        sbj.kode as subject_kode,
        sbj.nama as subject_nama,
        gs.nilai_materi_avg,
        gs.nilai_sts,
        gs.nilai_asas,
        gs.nilai_rapor,
        gs.predikat,
        gs.deskripsi_capaian,
        gs.kktp_dipakai,
        gs.bobot_materi,
        gs.bobot_sts,
        gs.bobot_asas,
        gs.locked_at
      from public.grade_summaries gs
      join public.grade_locks gl
        on gl.institution_id = gs.institution_id
       and gl.academic_year_id = gs.academic_year_id
       and gl.class_id = gs.class_id
       and gl.subject_id = gs.subject_id
       and gl.is_locked = true
      join public.subjects sbj
        on sbj.institution_id = gs.institution_id
       and sbj.subject_id = gs.subject_id
      where gs.institution_id = p_inst_id
        and gs.academic_year_id = p_academic_year_id
        and gs.class_id = p_class_id
        and gs.is_active = true
        and (v_std_id is null or gs.student_id = v_std_id)
    ) t;

  return v_result;
end;
$function$;

-- -----------------------------------------------------------------------------
-- 19. Cabut Hak Eksekusi dari public/anon/authenticated, Berikan ke service_role
-- -----------------------------------------------------------------------------
revoke all on function public.penilaian_normalize_tingkat(text) from public, anon, authenticated;
revoke all on function public.penilaian_predikat(integer, smallint) from public, anon, authenticated;
revoke all on function public.penilaian_effective_score(smallint, smallint, smallint, text, text) from public, anon, authenticated;
revoke all on function public.penilaian_audit(text, text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.penilaian_get_settings_row(text, text) from public, anon, authenticated;
revoke all on function public.penilaian_get_kktp_value(text, text, text, text) from public, anon, authenticated;
revoke all on function public.penilaian_assert_can_write(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.penilaian_assert_can_read_target(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.penilaian_assert_can_manage_tp(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.penilaian_compute_live_rows(text, text, text, text, boolean) from public, anon, authenticated;

revoke all on function public.rpc_get_penilaian_semesters(text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_penilaian_targets(text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_grade_settings(text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_save_grade_settings(text, text, text, text, smallint, smallint, smallint, text) from public, anon, authenticated;
revoke all on function public.rpc_set_grade_semester_lock(text, text, text, text, boolean, text) from public, anon, authenticated;
revoke all on function public.rpc_get_grade_kktp(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_save_grade_kktp(text, text, text, text, text, text, smallint) from public, anon, authenticated;
revoke all on function public.rpc_get_learning_objectives(text, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.rpc_save_learning_objective(text, text, text, text, text, text, text, text, text, smallint, boolean) from public, anon, authenticated;
revoke all on function public.rpc_cancel_learning_objective(text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_assessments(text, text, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.rpc_save_assessment(text, text, text, text, text, text, text, text, text, date, text, text[]) from public, anon, authenticated;
revoke all on function public.rpc_cancel_assessment(text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_assessment_scores(text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_save_assessment_scores(text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.rpc_get_class_grades(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_save_grade_description(text, text, text, text, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.rpc_lock_grades(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_unlock_grades(text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_class_lock_overview(text, text, text, text) from public, anon, authenticated;
revoke all on function public.rpc_get_locked_grades_for_rapor(text, text, text, text, text) from public, anon, authenticated;

grant execute on function public.penilaian_normalize_tingkat(text) to service_role;
grant execute on function public.penilaian_predikat(integer, smallint) to service_role;
grant execute on function public.penilaian_effective_score(smallint, smallint, smallint, text, text) to service_role;
grant execute on function public.penilaian_audit(text, text, text, text, text, jsonb) to service_role;
grant execute on function public.penilaian_get_settings_row(text, text) to service_role;
grant execute on function public.penilaian_get_kktp_value(text, text, text, text) to service_role;
grant execute on function public.penilaian_assert_can_write(text, text, text, text, text) to service_role;
grant execute on function public.penilaian_assert_can_read_target(text, text, text, text, text) to service_role;
grant execute on function public.penilaian_assert_can_manage_tp(text, text, text, text, text) to service_role;
grant execute on function public.penilaian_compute_live_rows(text, text, text, text, boolean) to service_role;

grant execute on function public.rpc_get_penilaian_semesters(text, text) to service_role;
grant execute on function public.rpc_get_penilaian_targets(text, text, text) to service_role;
grant execute on function public.rpc_get_grade_settings(text, text, text) to service_role;
grant execute on function public.rpc_save_grade_settings(text, text, text, text, smallint, smallint, smallint, text) to service_role;
grant execute on function public.rpc_set_grade_semester_lock(text, text, text, text, boolean, text) to service_role;
grant execute on function public.rpc_get_grade_kktp(text, text, text, text, text) to service_role;
grant execute on function public.rpc_save_grade_kktp(text, text, text, text, text, text, smallint) to service_role;
grant execute on function public.rpc_get_learning_objectives(text, text, text, text, text, boolean) to service_role;
grant execute on function public.rpc_save_learning_objective(text, text, text, text, text, text, text, text, text, smallint, boolean) to service_role;
grant execute on function public.rpc_cancel_learning_objective(text, text, text, text) to service_role;
grant execute on function public.rpc_get_assessments(text, text, text, text, text, text, boolean) to service_role;
grant execute on function public.rpc_save_assessment(text, text, text, text, text, text, text, text, text, date, text, text[]) to service_role;
grant execute on function public.rpc_cancel_assessment(text, text, text, text) to service_role;
grant execute on function public.rpc_get_assessment_scores(text, text, text) to service_role;
grant execute on function public.rpc_save_assessment_scores(text, text, text, text, jsonb) to service_role;
grant execute on function public.rpc_get_class_grades(text, text, text, text, text) to service_role;
grant execute on function public.rpc_save_grade_description(text, text, text, text, text, text, text, text, boolean) to service_role;
grant execute on function public.rpc_lock_grades(text, text, text, text, text, text) to service_role;
grant execute on function public.rpc_unlock_grades(text, text, text, text, text, text, text) to service_role;
grant execute on function public.rpc_get_class_lock_overview(text, text, text, text) to service_role;
grant execute on function public.rpc_get_locked_grades_for_rapor(text, text, text, text, text) to service_role;

commit;
