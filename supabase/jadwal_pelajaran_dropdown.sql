-- =============================================================================
-- Staff Pendidik: Helper Dropdown Modul Jadwal Pelajaran
-- File: supabase/jadwal_pelajaran_dropdown.sql
--
-- Tujuan:
-- Menyediakan 3 fungsi baca khusus dropdown untuk frontend Jadwal Pelajaran
-- tanpa mengubah hak akses list_academic_years, list_classes, atau
-- list_teaching_assignments yang sudah ada.
--
-- Prasyarat:
-- data_induk.sql, mapel_pengajaran.sql, absensi_jurnal.sql, jadwal_pelajaran.sql
-- sudah terpasang.
--
-- Keamanan:
-- - Satu transaksi, aman dijalankan ulang (create or replace function).
-- - Tidak mengubah/menghapus tabel, kolom, atau data lama.
-- - Identitas & peran divalidasi lewat public.assert_data_induk_role.
-- - REVOKE EXECUTE dari public, anon, authenticated; GRANT ke service_role.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. rpc_get_jadwal_semesters
--    Daftar tahun ajaran/semester (beserta periode tanggal aktif jika ada)
--    untuk dropdown modul Jadwal Pelajaran.
--    Peran: semua 7 peran pembaca jadwal.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_jadwal_semesters(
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
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'BK', 'GURU_PIKET', 'WALI_KELAS', 'GURU_MAPEL']
  );

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'academic_year_id', ay.academic_year_id,
        'nama', ay.nama,
        'semester', ay.semester,
        'is_active', ay.is_active,
        'tanggal_mulai', sp.tanggal_mulai,
        'tanggal_selesai', sp.tanggal_selesai
      )
      order by ay.is_active desc, ay.nama desc, ay.semester desc
    ),
    '[]'::jsonb
  )
    into v_result
    from public.academic_years ay
    left join public.semester_periods sp
      on sp.institution_id = ay.institution_id
     and sp.academic_year_id = ay.academic_year_id
     and sp.is_active = true
   where ay.institution_id = p_inst_id;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_jadwal_semesters(text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_jadwal_semesters(text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 2. rpc_get_jadwal_classes
--    Daftar kelas aktif pada nama tahun ajaran milik semester tersebut.
--    - SERVER, WAKA_KURIKULUM, KEPALA_SEKOLAH, BK, GURU_PIKET: semua kelas aktif
--    - WALI_KELAS saja: hanya kelas aktif yang diwalikannya
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_jadwal_classes(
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
  v_is_all boolean;
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_tahun text;
  v_result jsonb := '[]'::jsonb;
begin
  v_roles := public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'BK', 'GURU_PIKET', 'WALI_KELAS']
  );

  if v_ay_id = '' then
    raise exception 'Semester (academic_year_id) wajib diisi.' using errcode = 'P0001';
  end if;

  select ay.nama into v_tahun
    from public.academic_years ay
   where ay.institution_id = p_inst_id
     and ay.academic_year_id = v_ay_id;

  if not found then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  v_is_all := (v_roles && array['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'BK', 'GURU_PIKET']);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'class_id', c.class_id,
        'nama_kelas', c.nama_kelas,
        'tingkat', c.tingkat,
        'nama_tahun_ajaran', c.nama_tahun_ajaran
      )
      order by c.tingkat asc, c.nama_kelas asc
    ),
    '[]'::jsonb
  )
    into v_result
    from public.classes c
   where c.institution_id = p_inst_id
     and c.nama_tahun_ajaran = v_tahun
     and c.is_active = true
     and (v_is_all or c.wali_user_id = p_actor_user_id);

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_jadwal_classes(text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_jadwal_classes(text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 3. rpc_get_jadwal_assignments
--    Daftar pembagian mengajar aktif pada semester tertentu untuk dropdown
--    tambah/ganti jadwal pelajaran.
--    Peran: khusus SERVER dan WAKA_KURIKULUM.
-- -----------------------------------------------------------------------------
create or replace function public.rpc_get_jadwal_assignments(
  p_inst_id text,
  p_actor_user_id text,
  p_academic_year_id text
)
returns jsonb
language plpgsql
stable
as $function$
declare
  v_ay_id text := btrim(coalesce(p_academic_year_id, ''));
  v_result jsonb := '[]'::jsonb;
begin
  perform public.assert_data_induk_role(
    p_inst_id,
    p_actor_user_id,
    array['SERVER', 'WAKA_KURIKULUM']
  );

  if v_ay_id = '' then
    raise exception 'Semester (academic_year_id) wajib diisi.' using errcode = 'P0001';
  end if;

  if not exists (
    select 1
      from public.academic_years ay
     where ay.institution_id = p_inst_id
       and ay.academic_year_id = v_ay_id
  ) then
    raise exception 'Semester tidak ditemukan di lembaga ini.' using errcode = 'P0001';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'assignment_id', ta.assignment_id,
        'academic_year_id', ta.academic_year_id,
        'class_id', ta.class_id,
        'nama_kelas', c.nama_kelas,
        'tingkat', c.tingkat,
        'subject_id', ta.subject_id,
        'subject_kode', s.kode,
        'subject_nama', s.nama,
        'teacher_user_id', ta.teacher_user_id,
        'teacher_name', coalesce(sp.full_name, u.username),
        'jam_per_minggu', ta.jam_per_minggu
      )
      order by c.tingkat asc, c.nama_kelas asc, s.nama asc
    ),
    '[]'::jsonb
  )
    into v_result
    from public.teaching_assignments ta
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
     and ta.academic_year_id = v_ay_id
     and ta.is_active = true
     and c.is_active = true
     and s.is_active = true;

  return v_result;
end;
$function$;

revoke execute on function public.rpc_get_jadwal_assignments(text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_get_jadwal_assignments(text, text, text) to service_role;

commit;
