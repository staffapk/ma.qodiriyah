(() => {
  'use strict';

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function hasRole(session, roleCode) {
    const roles = Array.isArray(session && session.roles) ? session.roles : [];
    return roles.includes(roleCode);
  }

  function getApi() {
    if (!window.SP_API || typeof window.SP_API.call !== 'function') {
      throw new Error('SP_API tidak tersedia.');
    }
    return window.SP_API;
  }

  async function callApi(action, payload = {}) {
    return await getApi().call(action, payload);
  }

  function renderStateBox(type, title, detail = '') {
    const cls = type === 'error' ? 'state-error' : (type === 'empty' ? 'state-empty' : 'state-loading');
    const spinner = type === 'loading' ? '<span class="spinner" aria-hidden="true"></span>' : '';
    return `
      <div class="state-box ${cls}">
        ${spinner}
        <div class="state-title">${esc(title)}</div>
        ${detail ? `<div class="muted">${esc(detail)}</div>` : ''}
      </div>
    `;
  }

  function renderAlert(type, message) {
    if (!message) return '';
    const cls = type === 'ok' ? 'alert-ok' : (type === 'info' ? 'alert-info' : 'alert-err');
    return `<div class="alert ${cls}" role="alert">${esc(message)}</div>`;
  }

  window.SP_KELAS_SAYA = {
    async load(container, session = {}) {
      if (!container) return;

      const isGuru = hasRole(session, 'GURU_MAPEL');
      const isServer = hasRole(session, 'SERVER');
      const isWali = hasRole(session, 'WALI_KELAS');

      if (!isGuru && !isServer && !isWali) {
        container.innerHTML = `
          <div class="card">
            <h3>Kelas Saya</h3>
            ${renderAlert('err', 'Akses ditolak. Menu Kelas Saya hanya untuk Guru Mata Pelajaran, Wali Kelas, atau SERVER.')}
          </div>
        `;
        return;
      }

      const state = {
        academicYears: [],
        activeAcademicYearId: '',
        selectedAyId: '',
        assignments: [],
        selectedKey: '', // `${academic_year_id}|${class_id}`
        students: [],
        loading: true,
        studentsLoading: false,
        error: '',
        studentsError: ''
      };

      function renderShell() {
        const activeAssignments = state.assignments.filter(a => a.is_active !== false);
        const visibleAssignments = state.selectedAyId
          ? activeAssignments.filter(a => String(a.academic_year_id) === String(state.selectedAyId))
          : activeAssignments;

        const distinctAyIds = Array.from(new Set(visibleAssignments.map(a => String(a.academic_year_id))));
        const isSingleSemester = distinctAyIds.length <= 1;

        const totalJam = isSingleSemester
          ? visibleAssignments.reduce((acc, a) => {
              const j = a.jam_per_minggu;
              return acc + (j !== null && j !== undefined && j !== '' ? Number(j) || 0 : 0);
            }, 0)
          : null;

        const uniqueClasses = new Map();
        for (const a of visibleAssignments) {
          const key = `${a.academic_year_id}|${a.class_id}`;
          if (!uniqueClasses.has(key)) {
            uniqueClasses.set(key, {
              key,
              academic_year_id: a.academic_year_id,
              class_id: a.class_id,
              nama_kelas: a.nama_kelas,
              tingkat: a.tingkat,
              nama_tahun_ajaran: a.nama_tahun_ajaran,
              semester: a.semester,
              subjects: []
            });
          }
          uniqueClasses.get(key).subjects.push(`${a.subject_nama} (${a.jam_per_minggu ?? '-'} JP)`);
        }

        const classList = Array.from(uniqueClasses.values());

        const ayFilterHtml = state.academicYears.length
          ? `
            <div class="form-grid" style="margin-bottom:14px;">
              <div>
                <label for="ksFilterAy">Filter Semester</label>
                <select id="ksFilterAy">
                  <option value="" ${!state.selectedAyId ? 'selected' : ''}>Semua Semester</option>
                  ${state.academicYears.map(y => `
                    <option value="${esc(y.academic_year_id)}" ${String(state.selectedAyId) === String(y.academic_year_id) ? 'selected' : ''}>
                      ${esc(`${y.nama} - Sem ${y.semester}${y.is_active ? ' (Aktif)' : ''}`)}
                    </option>
                  `).join('')}
                </select>
              </div>
            </div>
          `
          : '';

        let bodyHtml = '';
        if (state.loading) {
          bodyHtml = renderStateBox('loading', 'Memuat tugas mengajar Anda...', 'Mohon tunggu sebentar.');
        } else if (state.error) {
          bodyHtml = `
            ${renderStateBox('error', 'Gagal memuat Kelas Saya', state.error)}
            <div style="margin-top:10px;text-align:center;">
              <button type="button" class="btn btn-primary btn-sm" id="ksRetryBtn">Coba Lagi</button>
            </div>
          `;
        } else if (!visibleAssignments.length) {
          bodyHtml = `
            ${ayFilterHtml}
            ${renderStateBox('empty', 'Belum ada tugas mengajar', 'Tidak ada tugas mengajar aktif pada semester yang dipilih.')}
          `;
        } else {
          const rowsHtml = visibleAssignments.map(a => {
            const key = `${a.academic_year_id}|${a.class_id}`;
            const isSelected = state.selectedKey === key;
            return `
              <tr style="${isSelected ? 'background:#f0fdfa;' : ''}">
                <td><strong>${esc(a.nama_tahun_ajaran)}</strong><div class="muted">Sem ${esc(a.semester)}</div></td>
                <td><strong>${esc(a.nama_kelas)}</strong><div class="muted">${esc(a.tingkat)}</div></td>
                <td><strong>${esc(a.subject_nama)}</strong><div class="muted">${esc(a.subject_kode)}</div></td>
                <td>${esc(a.jam_per_minggu ?? '-')} JP</td>
                <td>
                  <button type="button" class="btn btn-outline btn-sm" data-ks-open="${esc(key)}">
                    ${isSelected ? 'Sedang Dibuka' : 'Lihat Siswa'}
                  </button>
                </td>
              </tr>
            `;
          }).join('');

          let studentsHtml = '';
          if (state.selectedKey) {
            const selectedCls = classList.find(c => c.key === state.selectedKey);
            const titleLabel = selectedCls
              ? `Daftar Siswa — ${selectedCls.nama_kelas} (${selectedCls.nama_tahun_ajaran} Sem ${selectedCls.semester})`
              : 'Daftar Siswa';
            if (state.studentsLoading) {
              studentsHtml = renderStateBox('loading', 'Memuat daftar siswa...', 'Mohon tunggu sebentar.');
            } else if (state.studentsError) {
              studentsHtml = renderStateBox('error', 'Gagal memuat siswa', state.studentsError);
            } else if (!state.students.length) {
              studentsHtml = renderStateBox('empty', 'Belum ada siswa aktif', 'Tidak ada siswa aktif yang terdaftar di kelas ini.');
            } else {
              studentsHtml = `
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>No</th>
                        <th>NIS</th>
                        <th>Nama</th>
                        <th>JK</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${state.students.map((s, idx) => `
                        <tr>
                          <td>${idx + 1}</td>
                          <td>${esc(s.nis)}</td>
                          <td><strong>${esc(s.nama)}</strong></td>
                          <td>${esc(s.jenis_kelamin)}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              `;
            }

            studentsHtml = `
              <div class="card" style="background:#f8fafc;margin-top:16px;margin-bottom:0;">
                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
                  <h4 style="margin:0;">${esc(titleLabel)}</h4>
                  <button type="button" class="btn btn-outline btn-sm" id="ksCloseStudentsBtn">Tutup</button>
                </div>
                ${studentsHtml}
              </div>
            `;
          }

          bodyHtml = `
            ${ayFilterHtml}
            <div class="grid-stats">
              <div class="card" style="margin-bottom:0;">
                <div class="muted">Total Kelas Diampu</div>
                <div class="stat-val">${esc(classList.length)}</div>
              </div>
              <div class="card" style="margin-bottom:0;">
                <div class="muted">Total Tugas Mapel</div>
                <div class="stat-val">${esc(visibleAssignments.length)}</div>
              </div>
              <div class="card" style="margin-bottom:0;">
                <div class="muted">Total Jam / Minggu</div>
                <div class="stat-val">${isSingleSemester ? `${esc(totalJam)} JP` : '-'}</div>
                ${!isSingleSemester ? '<div class="muted" style="font-size:12px;">Pilih satu semester untuk menjumlahkan jam.</div>' : ''}
              </div>
            </div>

            <div class="table-wrap" style="margin-top:14px;">
              <table>
                <thead>
                  <tr>
                    <th>Semester</th>
                    <th>Kelas</th>
                    <th>Mata Pelajaran</th>
                    <th>Jam</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
            ${studentsHtml}
          `;
        }

        container.innerHTML = `
          <div class="card">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
              <div>
                <h3 style="margin:0;">Kelas Saya</h3>
                <div class="muted">Daftar tugas mengajar Anda beserta siswa aktif (NIS, nama, jenis kelamin).</div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" id="ksRefreshBtn" ${state.loading ? 'disabled' : ''}>Muat Ulang</button>
            </div>
            ${bodyHtml}
          </div>
        `;

        bindEvents();
      }

      async function fetchAssignments() {
        state.loading = true;
        state.error = '';
        renderShell();
        try {
          const [ayData, taData] = await Promise.all([
            callApi('list_academic_years', {}),
            callApi('list_teaching_assignments', {})
          ]);
          state.academicYears = Array.isArray(ayData) ? ayData : [];
          const activeAy = state.academicYears.find(y => !!y.is_active) || null;
          state.activeAcademicYearId = activeAy ? String(activeAy.academic_year_id) : '';
          if (!state.selectedAyId && state.activeAcademicYearId) {
            state.selectedAyId = state.activeAcademicYearId;
          }

          state.assignments = Array.isArray(taData) ? taData : [];
          // Jika guru punya peran ganda (mis. WALI_KELAS), untuk menu Kelas Saya
          // tampilkan tugas mengajar miliknya sendiri kecuali ia SERVER tanpa tugas.
          if (!isServer && session && session.user_id) {
            state.assignments = state.assignments.filter(a => String(a.teacher_user_id) === String(session.user_id));
          }
          state.loading = false;
        } catch (err) {
          state.loading = false;
          state.error = (err && err.message) ? err.message : 'Gagal memuat data tugas mengajar.';
        }
        renderShell();
      }

      async function openClassStudents(key) {
        const [ayId, classId] = String(key || '').split('|');
        if (!classId) return;
        state.selectedKey = key;
        state.studentsLoading = true;
        state.studentsError = '';
        state.students = [];
        renderShell();
        try {
          const data = await callApi('list_my_class_students', {
            class_id: classId,
            academic_year_id: ayId || null
          });
          state.students = Array.isArray(data) ? data : [];
          state.studentsLoading = false;
        } catch (err) {
          state.studentsLoading = false;
          state.studentsError = (err && err.message) ? err.message : 'Gagal memuat daftar siswa.';
        }
        renderShell();
      }

      function bindEvents() {
        const refreshBtn = container.querySelector('#ksRefreshBtn');
        if (refreshBtn) refreshBtn.addEventListener('click', () => fetchAssignments());
        const retryBtn = container.querySelector('#ksRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => fetchAssignments());
        const filterAy = container.querySelector('#ksFilterAy');
        if (filterAy) {
          filterAy.addEventListener('change', () => {
            state.selectedAyId = filterAy.value;
            state.selectedKey = '';
            state.students = [];
            renderShell();
          });
        }
        const closeBtn = container.querySelector('#ksCloseStudentsBtn');
        if (closeBtn) closeBtn.addEventListener('click', () => {
          state.selectedKey = '';
          state.students = [];
          renderShell();
        });
        container.querySelectorAll('[data-ks-open]').forEach(btn => {
          btn.addEventListener('click', () => {
            openClassStudents(btn.getAttribute('data-ks-open'));
          });
        });
      }

      await fetchAssignments();
    }
  };
})();
