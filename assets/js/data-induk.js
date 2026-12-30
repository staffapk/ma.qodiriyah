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

  window.SP_DATA_INDUK = {
    async load(container, session = {}) {
      if (!container) return;

      const isServer = hasRole(session, 'SERVER');
      const isWali = hasRole(session, 'WALI_KELAS');
      const canAccess = isServer || isWali;

      if (!canAccess) {
        container.innerHTML = `
          <div class="card">
            <h3>Data Induk</h3>
            ${renderAlert('err', 'Akses ditolak. Modul Data Induk hanya untuk peran SERVER dan WALI_KELAS.')}
          </div>
        `;
        return;
      }

      // Guard defensif: cegah submit GET bawaan HTML untuk semua form modul Data Induk
      if (container.dataset.diSubmitBound !== '1') {
        container.dataset.diSubmitBound = '1';
        container.addEventListener('submit', (ev) => {
          const form = ev.target;
          if (!form || !form.id) return;
          const diForms = new Set([
            'diYearForm',
            'diClassForm',
            'diStudentForm',
            'diBulkEnrollForm',
            'diSubjectForm',
            'diTaForm'
          ]);
          if (diForms.has(form.id)) {
            ev.preventDefault();
          }
        }, true);
      }

      const state = {
        activeTab: 'tahun',
        academicYears: [],
        classes: [],
        students: [],
        enrollments: [],
        staffList: [],
        filterTahunKelas: '',
        filterKelasSiswa: '',
        searchSiswa: '',
        filterStatusSiswa: '',
        editingYearId: '',
        editingClassId: '',
        editingStudentId: '',
        enrollYear: '',
        enrollClassId: '',
        enrollSearch: '',
        selectedStudentIds: new Set(),
        subjects: [],
        teachingAssignments: [],
        editingSubjectId: '',
        editingAssignmentId: '',
        filterTaAyId: '',
        filterTaClassId: '',
        filterTaTeacherId: '',
        copyFromAyId: '',
        copyToAyId: '',
        copyPreview: null,
        copyLoading: false,
        notice: null,
        loading: true,
        error: ''
      };

      function setNotice(type, text) {
        state.notice = text ? { type, text } : null;
      }

      function showError(text, form) {
        const area = container.querySelector('#diNoticeArea');
        if (area) {
          area.innerHTML = renderAlert('err', text);
          area.scrollIntoView({ block: 'center' });
        }
        if (form) {
          form.querySelectorAll('button[type="submit"]').forEach(b => { b.disabled = false; });
        }
      }

      function renderShell() {
        const scroll = container.querySelector('#diEnrollPicker')?.scrollTop || 0;
        const activeYear = state.academicYears.find(y => !!y.is_active) || state.academicYears[0] || null;
        const activeYearLabel = activeYear ? `${activeYear.nama} (Sem ${activeYear.semester})` : 'Belum ada';
        const activeStudentCount = state.students.filter(s => String(s.status || '').toLowerCase() === 'aktif').length;

        container.innerHTML = `
          <div class="grid-stats">
            <div class="card">
              <div class="muted">Tahun Ajaran Aktif</div>
              <div class="stat-val" style="font-size:18px;">${esc(activeYearLabel)}</div>
            </div>
            <div class="card">
              <div class="muted">Total Kelas</div>
              <div class="stat-val">${esc(state.classes.length)}</div>
            </div>
            <div class="card">
              <div class="muted">Total Siswa</div>
              <div class="stat-val">${esc(state.students.length)}</div>
            </div>
            <div class="card">
              <div class="muted">Siswa Aktif</div>
              <div class="stat-val">${esc(activeStudentCount)}</div>
            </div>
          </div>

          <div class="card">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
              <div>
                <h3 style="margin:0;">Modul Data Induk</h3>
                <div class="muted">
                  ${isServer
                    ? 'Mode SERVER: kelola tahun ajaran, kelas, siswa, dan penempatan kelas.'
                    : 'Mode WALI_KELAS: tampilan baca kelas dan siswa yang diampu.'}
                </div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" id="diRefreshBtn" ${state.loading ? 'disabled' : ''}>
                Muat Ulang
              </button>
            </div>

            <div class="tabs" role="tablist" aria-label="Navigasi Data Induk">
              <button type="button" class="tab-btn ${state.activeTab === 'tahun' ? 'active' : ''}" data-di-tab="tahun">Tahun Ajaran</button>
              <button type="button" class="tab-btn ${state.activeTab === 'kelas' ? 'active' : ''}" data-di-tab="kelas">Kelas</button>
              <button type="button" class="tab-btn ${state.activeTab === 'siswa' ? 'active' : ''}" data-di-tab="siswa">Siswa</button>
              ${isServer ? `<button type="button" class="tab-btn ${state.activeTab === 'penempatan' ? 'active' : ''}" data-di-tab="penempatan">Penempatan Kelas</button>` : ''}
              ${isServer ? `<button type="button" class="tab-btn ${state.activeTab === 'mapel' ? 'active' : ''}" data-di-tab="mapel">Mata Pelajaran</button>` : ''}
              <button type="button" class="tab-btn ${state.activeTab === 'mengajar' ? 'active' : ''}" data-di-tab="mengajar">Pembagian Mengajar</button>
            </div>

            <div id="diNoticeArea">
              ${state.notice ? renderAlert(state.notice.type, state.notice.text) : ''}
            </div>

            <div id="diBodyArea">
              ${renderBody()}
            </div>
          </div>
        `;

        bindEvents();
        const picker = container.querySelector('#diEnrollPicker');
        if (picker) picker.scrollTop = scroll;
      }

      function renderBody() {
        if (state.loading) {
          return renderStateBox('loading', 'Memuat data induk...', 'Mohon tunggu sebentar.');
        }
        if (state.error) {
          return `
            ${renderStateBox('error', 'Gagal memuat data induk', state.error)}
            <div style="margin-top:10px;text-align:center;">
              <button type="button" class="btn btn-primary btn-sm" id="diRetryBtn">Coba Lagi</button>
            </div>
          `;
        }
        if (state.activeTab === 'tahun') return renderAcademicYearsTab();
        if (state.activeTab === 'kelas') return renderClassesTab();
        if (state.activeTab === 'siswa') return renderStudentsTab();
        if (state.activeTab === 'penempatan' && isServer) return renderEnrollmentTab();
        if (state.activeTab === 'mapel' && isServer) return renderSubjectsTab();
        if (state.activeTab === 'mengajar') return renderTeachingAssignmentsTab();
        return renderAcademicYearsTab();
      }

      function renderAcademicYearsTab() {
        const editing = state.academicYears.find(y => y.academic_year_id === state.editingYearId) || null;
        const rowsHtml = state.academicYears.length
          ? state.academicYears.map(y => `
              <tr>
                <td><strong>${esc(y.nama)}</strong></td>
                <td>Semester ${esc(y.semester)}</td>
                <td>
                  ${y.is_active
                    ? '<span class="badge">Aktif</span>'
                    : '<span class="badge badge-off">Nonaktif</span>'}
                </td>
                ${isServer ? `
                  <td>
                    <button type="button" class="btn btn-outline btn-sm" data-edit-year="${esc(y.academic_year_id)}">Ubah</button>
                  </td>
                ` : ''}
              </tr>
            `).join('')
          : `<tr><td colspan="${isServer ? 4 : 3}">${renderStateBox('empty', 'Belum ada data tahun ajaran', 'Tambahkan tahun ajaran baru pada formulir di atas.')}</td></tr>`;

        const formHtml = isServer ? `
          <form id="diYearForm" class="card" style="background:#f8fafc;margin-bottom:16px;">
            <h4 style="margin:0 0 12px;">${editing ? 'Ubah Tahun Ajaran' : 'Tambah Tahun Ajaran'}</h4>
            <input type="hidden" name="academic_year_id" value="${esc(editing ? editing.academic_year_id : '')}" />
            <div class="form-grid">
              <div>
                <label for="diYearNama">Nama Tahun Ajaran</label>
                <input id="diYearNama" name="nama" type="text" required placeholder="Contoh: 2026/2027" value="${esc(editing ? editing.nama : '')}" />
              </div>
              <div>
                <label for="diYearSemester">Semester</label>
                <select id="diYearSemester" name="semester" required>
                  <option value="1" ${editing && Number(editing.semester) === 1 ? 'selected' : ''}>1 (Ganjil)</option>
                  <option value="2" ${editing && Number(editing.semester) === 2 ? 'selected' : ''}>2 (Genap)</option>
                </select>
              </div>
              <div>
                <label for="diYearActive">Status</label>
                <select id="diYearActive" name="is_active">
                  <option value="true" ${editing && editing.is_active ? 'selected' : ''}>Aktif (hanya 1 per lembaga)</option>
                  <option value="false" ${!editing || !editing.is_active ? 'selected' : ''}>Nonaktif</option>
                </select>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button type="submit" class="btn btn-primary" id="diYearSubmitBtn">${editing ? 'Simpan Perubahan' : 'Simpan Tahun Ajaran'}</button>
              ${editing ? '<button type="button" class="btn btn-outline" id="diYearCancelBtn">Batal</button>' : ''}
            </div>
          </form>
        ` : '';

        return `
          ${formHtml}
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tahun Ajaran</th>
                  <th>Semester</th>
                  <th>Status</th>
                  ${isServer ? '<th>Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      }

      function renderClassesTab() {
        const editing = state.classes.find(c => c.class_id === state.editingClassId) || null;
        const yearOptions = Array.from(new Set(state.academicYears.map(y => String(y.nama || '').trim()).filter(Boolean)));
        const waliMap = new Map();
        for (const s of state.staffList) {
          waliMap.set(String(s.user_id), s.full_name || s.username || s.user_id);
        }

        const filteredClasses = state.classes.filter(c => {
          if (!state.filterTahunKelas) return true;
          return String(c.nama_tahun_ajaran || '') === state.filterTahunKelas;
        });

        const rowsHtml = filteredClasses.length
          ? filteredClasses.map(c => {
              const waliName = c.wali_user_id ? (waliMap.get(String(c.wali_user_id)) || c.wali_user_id) : '-';
              return `
                <tr>
                  <td><strong>${esc(c.nama_kelas)}</strong></td>
                  <td>${esc(c.tingkat)}</td>
                  <td>${esc(c.nama_tahun_ajaran)}</td>
                  <td>${esc(waliName)}</td>
                  <td>
                    ${c.is_active
                      ? '<span class="badge">Aktif</span>'
                      : '<span class="badge badge-off">Nonaktif</span>'}
                  </td>
                  ${isServer ? `
                    <td>
                      <button type="button" class="btn btn-outline btn-sm" data-edit-class="${esc(c.class_id)}">Ubah</button>
                    </td>
                  ` : ''}
                </tr>
              `;
            }).join('')
          : `<tr><td colspan="${isServer ? 6 : 5}">${renderStateBox('empty', 'Belum ada data kelas', 'Tidak ada kelas yang sesuai dengan filter.')}</td></tr>`;

        const waliSelectOptions = state.staffList.map(s => {
          const selected = editing && String(editing.wali_user_id || '') === String(s.user_id) ? 'selected' : '';
          const label = `${s.full_name || s.username} (${s.username})`;
          return `<option value="${esc(s.user_id)}" ${selected}>${esc(label)}</option>`;
        }).join('');

        const formHtml = isServer ? `
          <form id="diClassForm" class="card" style="background:#f8fafc;margin-bottom:16px;">
            <h4 style="margin:0 0 12px;">${editing ? 'Ubah Kelas' : 'Tambah Kelas'}</h4>
            <input type="hidden" name="class_id" value="${esc(editing ? editing.class_id : '')}" />
            <div class="form-grid">
              <div>
                <label for="diClassTahun">Tahun Ajaran</label>
                <input id="diClassTahun" name="nama_tahun_ajaran" type="text" list="diYearList" required placeholder="Contoh: 2026/2027" value="${esc(editing ? editing.nama_tahun_ajaran : (state.academicYears.find(y => y.is_active)?.nama || ''))}" />
                <datalist id="diYearList">
                  ${yearOptions.map(yn => `<option value="${esc(yn)}"></option>`).join('')}
                </datalist>
              </div>
              <div>
                <label for="diClassNama">Nama Kelas</label>
                <input id="diClassNama" name="nama_kelas" type="text" required placeholder="Contoh: XII IPA 1" value="${esc(editing ? editing.nama_kelas : '')}" />
              </div>
              <div>
                <label for="diClassTingkat">Tingkat</label>
                <input id="diClassTingkat" name="tingkat" type="text" required placeholder="Contoh: X / XI / XII" value="${esc(editing ? editing.tingkat : '')}" />
              </div>
              <div>
                <label for="diClassWali">Wali Kelas</label>
                <select id="diClassWali" name="wali_user_id">
                  <option value="">-- Belum ditentukan --</option>
                  ${waliSelectOptions}
                </select>
              </div>
              <div>
                <label for="diClassActive">Status</label>
                <select id="diClassActive" name="is_active">
                  <option value="true" ${!editing || editing.is_active ? 'selected' : ''}>Aktif</option>
                  <option value="false" ${editing && !editing.is_active ? 'selected' : ''}>Nonaktif</option>
                </select>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button type="submit" class="btn btn-primary" id="diClassSubmitBtn">${editing ? 'Simpan Perubahan' : 'Simpan Kelas'}</button>
              ${editing ? '<button type="button" class="btn btn-outline" id="diClassCancelBtn">Batal</button>' : ''}
            </div>
          </form>
        ` : '';

        return `
          ${formHtml}
          <div class="form-grid" style="margin-bottom:12px;">
            <div>
              <label for="diFilterTahunKelas">Filter Tahun Ajaran</label>
              <select id="diFilterTahunKelas">
                <option value="">Semua Tahun Ajaran</option>
                ${yearOptions.map(yn => `<option value="${esc(yn)}" ${state.filterTahunKelas === yn ? 'selected' : ''}>${esc(yn)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Kelas</th>
                  <th>Tingkat</th>
                  <th>Tahun Ajaran</th>
                  <th>Wali Kelas</th>
                  <th>Status</th>
                  ${isServer ? '<th>Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      }

      function renderStudentsTab() {
        const editing = state.students.find(s => s.student_id === state.editingStudentId) || null;
        const q = String(state.searchSiswa || '').trim().toLowerCase();

        const filteredStudents = state.students.filter(s => {
          if (state.filterStatusSiswa && String(s.status || '').toLowerCase() !== state.filterStatusSiswa) {
            return false;
          }
          const k = state.filterKelasSiswa;
          if (k && String(s.class_id || '') !== k && !state.enrollments.some(e =>
            String(e.student_id) === String(s.student_id) && String(e.class_id) === k)) return false;
          if (!q) return true;
          const hay = `${s.nis || ''} ${s.nisn || ''} ${s.nama || ''} ${s.nama_kelas || ''}`.toLowerCase();
          return hay.includes(q);
        });

        const classMap = new Map();
        for (const c of state.classes) {
          classMap.set(String(c.class_id), `${c.nama_kelas} (${c.nama_tahun_ajaran})`);
        }
        const enrollByStudent = new Map();
        for (const e of state.enrollments) {
          const sid = String(e.student_id);
          const list = enrollByStudent.get(sid) || [];
          list.push(classMap.get(String(e.class_id)) || e.nama_kelas || e.nama_tahun_ajaran);
          enrollByStudent.set(sid, list);
        }

        const rowsHtml = filteredStudents.length
          ? filteredStudents.map(s => {
              const st = String(s.status || 'aktif').toLowerCase();
              const badgeCls = st === 'aktif' ? 'badge' : (st === 'lulus' ? 'badge badge-warn' : 'badge badge-off');
              const penempatan = (enrollByStudent.get(String(s.student_id)) || []).join(', ') || (s.nama_kelas || '-');
              return `
                <tr>
                  <td>${esc(s.nis)}</td>
                  <td>${esc(s.nisn || '-')}</td>
                  <td><strong>${esc(s.nama)}</strong></td>
                  <td>${esc(s.jenis_kelamin)}</td>
                  <td><span class="${badgeCls}">${esc(st)}</span></td>
                  <td>${esc(penempatan)}</td>
                  ${isServer ? `
                    <td>
                      <button type="button" class="btn btn-outline btn-sm" data-edit-student="${esc(s.student_id)}">Ubah</button>
                    </td>
                  ` : ''}
                </tr>
              `;
            }).join('')
          : `<tr><td colspan="${isServer ? 7 : 6}">${renderStateBox('empty', 'Belum ada data siswa', 'Tidak ada siswa yang sesuai dengan pencarian/filter.')}</td></tr>`;

        const formHtml = isServer ? `
          <form id="diStudentForm" class="card" style="background:#f8fafc;margin-bottom:16px;">
            <h4 style="margin:0 0 12px;">${editing ? 'Ubah Data Siswa' : 'Tambah Siswa'}</h4>
            <input type="hidden" name="student_id" value="${esc(editing ? editing.student_id : '')}" />
            <div class="form-grid">
              <div>
                <label for="diStudentNis">NIS</label>
                <input id="diStudentNis" name="nis" type="text" required placeholder="Contoh: 2026001" value="${esc(editing ? editing.nis : '')}" />
              </div>
              <div>
                <label for="diStudentNisn">NISN (boleh kosong)</label>
                <input id="diStudentNisn" name="nisn" type="text" placeholder="Contoh: 0081234567" value="${esc(editing ? (editing.nisn || '') : '')}" />
              </div>
              <div>
                <label for="diStudentNama">Nama Lengkap</label>
                <input id="diStudentNama" name="nama" type="text" required placeholder="Nama siswa" value="${esc(editing ? editing.nama : '')}" />
              </div>
              <div>
                <label for="diStudentJk">Jenis Kelamin</label>
                <select id="diStudentJk" name="jenis_kelamin" required>
                  <option value="L" ${editing && editing.jenis_kelamin === 'L' ? 'selected' : ''}>L (Laki-laki)</option>
                  <option value="P" ${editing && editing.jenis_kelamin === 'P' ? 'selected' : ''}>P (Perempuan)</option>
                </select>
              </div>
              <div>
                <label for="diStudentStatus">Status</label>
                <select id="diStudentStatus" name="status" required>
                  <option value="aktif" ${!editing || editing.status === 'aktif' ? 'selected' : ''}>aktif</option>
                  <option value="lulus" ${editing && editing.status === 'lulus' ? 'selected' : ''}>lulus</option>
                  <option value="pindah" ${editing && editing.status === 'pindah' ? 'selected' : ''}>pindah</option>
                </select>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button type="submit" class="btn btn-primary" id="diStudentSubmitBtn">${editing ? 'Simpan Perubahan' : 'Simpan Siswa'}</button>
              ${editing ? '<button type="button" class="btn btn-outline" id="diStudentCancelBtn">Batal</button>' : ''}
            </div>
          </form>
        ` : '';

        const classFilterOptions = state.classes.map(c => {
          const sel = state.filterKelasSiswa === String(c.class_id) ? 'selected' : '';
          return `<option value="${esc(c.class_id)}" ${sel}>${esc(`${c.nama_kelas} (${c.nama_tahun_ajaran})`)}</option>`;
        }).join('');

        return `
          ${formHtml}
          <div class="form-grid" style="margin-bottom:12px;">
            <div>
              <label for="diSearchSiswa">Cari Siswa (NIS / NISN / Nama)</label>
              <input id="diSearchSiswa" type="search" placeholder="Ketik kata kunci..." value="${esc(state.searchSiswa)}" />
            </div>
            <div>
              <label for="diFilterKelasSiswa">Filter Kelas</label>
              <select id="diFilterKelasSiswa">
                <option value="">Semua Kelas</option>
                ${classFilterOptions}
              </select>
            </div>
            <div>
              <label for="diFilterStatusSiswa">Filter Status</label>
              <select id="diFilterStatusSiswa">
                <option value="" ${state.filterStatusSiswa === '' ? 'selected' : ''}>Semua Status</option>
                <option value="aktif" ${state.filterStatusSiswa === 'aktif' ? 'selected' : ''}>aktif</option>
                <option value="lulus" ${state.filterStatusSiswa === 'lulus' ? 'selected' : ''}>lulus</option>
                <option value="pindah" ${state.filterStatusSiswa === 'pindah' ? 'selected' : ''}>pindah</option>
              </select>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>NIS</th>
                  <th>NISN</th>
                  <th>Nama</th>
                  <th>JK</th>
                  <th>Status</th>
                  <th>Penempatan</th>
                  ${isServer ? '<th>Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      }

      function renderEnrollmentTab() {
        const yearOptions = Array.from(new Set(state.academicYears.map(y => String(y.nama || '').trim()).filter(Boolean)));
        const defaultYear = state.enrollYear || (state.academicYears.find(y => y.is_active)?.nama || yearOptions[0] || '');
        const classOptions = state.classes
          .filter(c => !defaultYear || String(c.nama_tahun_ajaran || '') === defaultYear)
          .map(c => {
            const sel = state.enrollClassId === String(c.class_id) ? 'selected' : '';
            return `<option value="${esc(c.class_id)}" ${sel}>${esc(`${c.nama_kelas} (${c.tingkat})`)}</option>`;
          }).join('');

        const q = String(state.enrollSearch || '').trim().toLowerCase();
        const candidateStudents = state.students.filter(s => {
          if (!q) return true;
          return `${s.nis || ''} ${s.nisn || ''} ${s.nama || ''}`.toLowerCase().includes(q);
        });

        const selectedCount = state.selectedStudentIds.size;
        const allVisibleChecked = candidateStudents.length > 0 && candidateStudents.every(s => state.selectedStudentIds.has(String(s.student_id)));

        const pickerHtml = candidateStudents.length
          ? `
            <div class="roles-picker" id="diEnrollPicker">
              ${candidateStudents.map(s => {
                const sid = String(s.student_id);
                const checked = state.selectedStudentIds.has(sid) ? 'checked' : '';
                return `
                  <label>
                    <input type="checkbox" data-enroll-sid="${esc(sid)}" ${checked} />
                    <span><strong>${esc(s.nama)}</strong> <span class="muted">(${esc(s.nis)})</span></span>
                  </label>
                `;
              }).join('')}
            </div>
          `
          : renderStateBox('empty', 'Tidak ada siswa ditemukan', 'Ubah kata kunci pencarian siswa.');

        const studentNameMap = new Map();
        for (const s of state.students) studentNameMap.set(String(s.student_id), `${s.nama} (${s.nis})`);

        const enrollRows = state.enrollments.length
          ? state.enrollments.slice(0, 100).map(e => `
              <tr>
                <td>${esc(e.nama_tahun_ajaran)}</td>
                <td><strong>${esc(e.nama_kelas || e.class_id)}</strong></td>
                <td>${esc(studentNameMap.get(String(e.student_id)) || e.student_id)}</td>
              </tr>
            `).join('')
          : `<tr><td colspan="3">${renderStateBox('empty', 'Belum ada riwayat penempatan', 'Pilih kelas dan siswa lalu klik Tempatkan Siswa.')}</td></tr>`;

        return `
          <form id="diBulkEnrollForm" class="card" style="background:#f8fafc;margin-bottom:16px;">
            <h4 style="margin:0 0 12px;">Penempatan Kelas (Pilih Banyak Siswa)</h4>
            <div class="form-grid" style="margin-bottom:12px;">
              <div>
                <label for="diEnrollYear">Tahun Ajaran</label>
                <input id="diEnrollYear" name="nama_tahun_ajaran" type="text" list="diEnrollYearList" required placeholder="Contoh: 2026/2027" value="${esc(defaultYear)}" />
                <datalist id="diEnrollYearList">
                  ${yearOptions.map(yn => `<option value="${esc(yn)}"></option>`).join('')}
                </datalist>
              </div>
              <div>
                <label for="diEnrollClass">Kelas Tujuan</label>
                <select id="diEnrollClass" name="class_id" required>
                  <option value="">-- Pilih Kelas --</option>
                  ${classOptions}
                </select>
              </div>
              <div>
                <label for="diEnrollSearch">Cari Siswa</label>
                <input id="diEnrollSearch" type="search" placeholder="NIS / NISN / Nama..." value="${esc(state.enrollSearch)}" />
              </div>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
              <label style="display:inline-flex;align-items:center;gap:6px;margin:0;cursor:pointer;">
                <input type="checkbox" id="diEnrollSelectAll" ${allVisibleChecked ? 'checked' : ''} />
                <span>Pilih semua hasil (${esc(candidateStudents.length)})</span>
              </label>
              <span class="badge">Terpilih: ${esc(selectedCount)} siswa</span>
            </div>

            ${pickerHtml}

            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button type="submit" class="btn btn-teal" id="diBulkEnrollBtn">Tempatkan Siswa Terpilih</button>
              <button type="button" class="btn btn-outline" id="diClearEnrollBtn">Bersihkan Pilihan</button>
            </div>
          </form>

          <h4 style="margin:0 0 8px;">Riwayat Penempatan Terbaru</h4>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tahun Ajaran</th>
                  <th>Kelas</th>
                  <th>Siswa</th>
                </tr>
              </thead>
              <tbody>${enrollRows}</tbody>
            </table>
          </div>
        `;
      }

      function renderSubjectsTab() {
        const editing = state.subjects.find(s => s.subject_id === state.editingSubjectId) || null;
        const rowsHtml = state.subjects.length
          ? state.subjects.map(s => `
              <tr>
                <td><strong>${esc(s.kode)}</strong></td>
                <td>${esc(s.nama)}</td>
                <td>${s.is_active ? '<span class="badge">Aktif</span>' : '<span class="badge badge-off">Nonaktif</span>'}</td>
                <td>
                  <button type="button" class="btn btn-outline btn-sm" data-edit-subject="${esc(s.subject_id)}">Ubah</button>
                  <button type="button" class="btn btn-outline btn-sm" data-toggle-subject="${esc(s.subject_id)}" data-active="${s.is_active ? '0' : '1'}">${s.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                </td>
              </tr>
            `).join('')
          : `<tr><td colspan="4">${renderStateBox('empty', 'Belum ada mata pelajaran', 'Tambahkan mata pelajaran pada formulir di atas.')}</td></tr>`;

        return `
          <form id="diSubjectForm" class="card" style="background:#f8fafc;margin-bottom:16px;">
            <h4 style="margin:0 0 12px;">${editing ? 'Ubah Mata Pelajaran' : 'Tambah Mata Pelajaran'}</h4>
            <input type="hidden" name="subject_id" value="${esc(editing ? editing.subject_id : '')}" />
            <div class="form-grid">
              <div>
                <label for="diSubjectKode">Kode Mapel</label>
                <input id="diSubjectKode" name="kode" type="text" required placeholder="Contoh: MTK" value="${esc(editing ? editing.kode : '')}" />
              </div>
              <div>
                <label for="diSubjectNama">Nama Mata Pelajaran</label>
                <input id="diSubjectNama" name="nama" type="text" required placeholder="Contoh: Matematika" value="${esc(editing ? editing.nama : '')}" />
              </div>
              <div>
                <label for="diSubjectActive">Status</label>
                <select id="diSubjectActive" name="is_active">
                  <option value="true" ${!editing || editing.is_active ? 'selected' : ''}>Aktif</option>
                  <option value="false" ${editing && !editing.is_active ? 'selected' : ''}>Nonaktif</option>
                </select>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button type="submit" class="btn btn-primary" id="diSubjectSubmitBtn">${editing ? 'Simpan Perubahan' : 'Simpan Mapel'}</button>
              ${editing ? '<button type="button" class="btn btn-outline" id="diSubjectCancelBtn">Batal</button>' : ''}
            </div>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Kode</th>
                  <th>Nama Mata Pelajaran</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      }

      function renderTeachingAssignmentsTab() {
        const editing = state.teachingAssignments.find(a => a.assignment_id === state.editingAssignmentId) || null;
        const ayOptions = state.academicYears.map(y => {
          const label = `${y.nama} - Sem ${y.semester}${y.is_active ? ' (Aktif)' : ''}`;
          return { id: y.academic_year_id, nama: y.nama, label };
        });

        const selectedAyId = editing
          ? editing.academic_year_id
          : (state.filterTaAyId || (state.academicYears.find(y => y.is_active)?.academic_year_id || (ayOptions[0]?.id || '')));
        const selectedAyObj = state.academicYears.find(y => y.academic_year_id === selectedAyId) || null;

        const filteredTa = state.teachingAssignments.filter(a => {
          if (state.filterTaAyId && String(a.academic_year_id) !== state.filterTaAyId) return false;
          if (state.filterTaClassId && String(a.class_id) !== state.filterTaClassId) return false;
          if (state.filterTaTeacherId && String(a.teacher_user_id) !== state.filterTaTeacherId) return false;
          return true;
        });

        // Hitung total jam per guru (hanya aktif, dan tidak menjumlahkan lintas semester)
        const distinctAyIds = Array.from(new Set(filteredTa.filter(a => a.is_active).map(a => String(a.academic_year_id))));
        let rekapJamHtml = '';
        if (distinctAyIds.length > 1) {
          rekapJamHtml = '<div class="muted">Pilih satu semester pada Filter Semester untuk menampilkan rekap Total Jam per Guru (jam dari semester berbeda tidak dijumlahkan).</div>';
        } else {
          const jamByTeacher = new Map();
          for (const a of filteredTa) {
            if (!a.is_active) continue;
            const tid = String(a.teacher_user_id);
            const cur = jamByTeacher.get(tid) || { name: a.teacher_name || a.teacher_username || tid, jam: 0, mapelCount: 0 };
            cur.jam += (a.jam_per_minggu !== null && a.jam_per_minggu !== undefined && a.jam_per_minggu !== '') ? (Number(a.jam_per_minggu) || 0) : 0;
            cur.mapelCount += 1;
            jamByTeacher.set(tid, cur);
          }
          rekapJamHtml = jamByTeacher.size
            ? Array.from(jamByTeacher.values()).map(g => `
                <div class="dist-item">
                  <div class="dist-head">
                    <span>${esc(g.name)}</span>
                    <span class="dist-count">${esc(g.jam)} JP</span>
                  </div>
                  <div class="muted" style="font-size:12px;">${esc(g.mapelCount)} penugasan aktif</div>
                </div>
              `).join('')
            : '<div class="muted">Belum ada data jam mengajar aktif pada filter ini.</div>';
        }

        const rowsHtml = filteredTa.length
          ? filteredTa.map(a => `
              <tr>
                <td><strong>${esc(a.nama_tahun_ajaran)}</strong><div class="muted">Sem ${esc(a.semester)}</div></td>
                <td><strong>${esc(a.nama_kelas)}</strong><div class="muted">${esc(a.tingkat)}</div></td>
                <td><strong>${esc(a.subject_nama)}</strong><div class="muted">${esc(a.subject_kode)}</div></td>
                <td>${esc(a.teacher_name || a.teacher_username)}</td>
                <td>${esc(a.jam_per_minggu !== null && a.jam_per_minggu !== undefined ? a.jam_per_minggu + ' JP' : '-')}</td>
                <td>${a.is_active ? '<span class="badge">Aktif</span>' : '<span class="badge badge-off">Nonaktif</span>'}</td>
                ${isServer ? `
                  <td>
                    <button type="button" class="btn btn-outline btn-sm" data-edit-ta="${esc(a.assignment_id)}">Ubah</button>
                    <button type="button" class="btn btn-outline btn-sm" data-toggle-ta="${esc(a.assignment_id)}" data-active="${a.is_active ? '0' : '1'}">${a.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                  </td>
                ` : ''}
              </tr>
            `).join('')
          : `<tr><td colspan="${isServer ? 7 : 6}">${renderStateBox('empty', 'Belum ada pembagian mengajar', 'Tidak ada data yang sesuai filter.')}</td></tr>`;

        const classesForForm = state.classes.filter(c => {
          if (!c.is_active && !(editing && editing.class_id === c.class_id)) return false;
          if (!selectedAyObj) return true;
          return String(c.nama_tahun_ajaran) === String(selectedAyObj.nama);
        });

        const subjectsForForm = state.subjects.filter(s => s.is_active || (editing && editing.subject_id === s.subject_id));
        const teachersForForm = state.staffList.filter(u => {
          const isEditingTeacher = editing && String(editing.teacher_user_id) === String(u.user_id);
          const hasGuruMapel = Array.isArray(u.roles) && u.roles.includes('GURU_MAPEL');
          return (u.is_active !== false && hasGuruMapel) || isEditingTeacher;
        });

        const copyPreviewHtml = state.copyPreview ? `
          <div class="card" style="background:#fff;margin-top:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
              <strong>Pratinjau Salin: ${esc(state.copyPreview.total_copied)} akan disalin, ${esc(state.copyPreview.total_skipped)} dilewati</strong>
              ${state.copyPreview.total_copied > 0 && state.copyPreview.preview
                ? `<button type="button" class="btn btn-teal btn-sm" id="diCopyConfirmBtn">Konfirmasi Salin Sekarang</button>`
                : ''}
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Kelas</th><th>Mapel</th><th>Guru</th><th>Jam</th><th>Status</th></tr></thead>
                <tbody>
                  ${(state.copyPreview.items || []).map(it => `
                    <tr>
                      <td>${esc(it.nama_kelas)}</td>
                      <td>${esc(it.subject_nama)}</td>
                      <td>${esc(it.teacher_name)}</td>
                      <td>${esc(it.jam_per_minggu ?? '-')}</td>
                      <td><span class="badge ${it.status === 'akan_disalin' || it.status === 'disalin' ? '' : 'badge-warn'}">${esc(it.status)}</span></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : '';

        const formHtml = isServer ? `
          <form id="diTaForm" class="card" style="background:#f8fafc;margin-bottom:16px;">
            <h4 style="margin:0 0 12px;">${editing ? 'Ubah Pembagian Mengajar' : 'Tambah Pembagian Mengajar'}</h4>
            <input type="hidden" name="assignment_id" value="${esc(editing ? editing.assignment_id : '')}" />
            <div class="form-grid">
              <div>
                <label for="diTaAy">Semester (Tahun Ajaran)</label>
                <select id="diTaAy" name="academic_year_id" required>
                  <option value="">-- Pilih Semester --</option>
                  ${ayOptions.map(o => `<option value="${esc(o.id)}" ${selectedAyId === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label for="diTaClass">Kelas</label>
                <select id="diTaClass" name="class_id" required>
                  <option value="">-- Pilih Kelas --</option>
                  ${classesForForm.map(c => `<option value="${esc(c.class_id)}" ${editing && editing.class_id === c.class_id ? 'selected' : ''}>${esc(c.nama_kelas)} (${esc(c.nama_tahun_ajaran)})</option>`).join('')}
                </select>
              </div>
              <div>
                <label for="diTaSubject">Mata Pelajaran</label>
                <select id="diTaSubject" name="subject_id" required>
                  <option value="">-- Pilih Mapel --</option>
                  ${subjectsForForm.map(s => `<option value="${esc(s.subject_id)}" ${editing && editing.subject_id === s.subject_id ? 'selected' : ''}>${esc(s.nama)} (${esc(s.kode)})</option>`).join('')}
                </select>
              </div>
              <div>
                <label for="diTaTeacher">Guru</label>
                <select id="diTaTeacher" name="teacher_user_id" required>
                  <option value="">-- Pilih Guru --</option>
                  ${teachersForForm.map(u => `<option value="${esc(u.user_id)}" ${editing && editing.teacher_user_id === u.user_id ? 'selected' : ''}>${esc(u.full_name || u.username)} (@${esc(u.username)})</option>`).join('')}
                </select>
              </div>
              <div>
                <label for="diTaJam">Jam / Minggu (boleh kosong)</label>
                <input id="diTaJam" name="jam_per_minggu" type="number" min="0" max="100" placeholder="Contoh: 4" value="${esc(editing && editing.jam_per_minggu !== null && editing.jam_per_minggu !== undefined ? editing.jam_per_minggu : '')}" />
              </div>
              <div>
                <label for="diTaActive">Status</label>
                <select id="diTaActive" name="is_active">
                  <option value="true" ${!editing || editing.is_active ? 'selected' : ''}>Aktif</option>
                  <option value="false" ${editing && !editing.is_active ? 'selected' : ''}>Nonaktif</option>
                </select>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button type="submit" class="btn btn-primary" id="diTaSubmitBtn">${editing ? 'Simpan Perubahan' : 'Simpan Pembagian'}</button>
              ${editing ? '<button type="button" class="btn btn-outline" id="diTaCancelBtn">Batal</button>' : ''}
            </div>
          </form>

          <div class="card" style="background:#f8fafc;margin-bottom:16px;">
            <h4 style="margin:0 0 8px;">Salin dari Semester Lain</h4>
            <div class="muted" style="margin-bottom:10px;">Menyalin pembagian mengajar aktif tanpa menimpa data yang sudah ada di semester tujuan.</div>
            <div class="form-grid">
              <div>
                <label for="diCopyFrom">Semester Asal</label>
                <select id="diCopyFrom">
                  <option value="">-- Pilih Semester Asal --</option>
                  ${ayOptions.map(o => `<option value="${esc(o.id)}" ${state.copyFromAyId === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label for="diCopyTo">Semester Tujuan</label>
                <select id="diCopyTo">
                  <option value="">-- Pilih Semester Tujuan --</option>
                  ${ayOptions.map(o => `<option value="${esc(o.id)}" ${state.copyToAyId === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div style="margin-top:10px;">
              <button type="button" class="btn btn-outline" id="diCopyPreviewBtn" ${state.copyLoading ? 'disabled' : ''}>Pratinjau Salin</button>
            </div>
            ${copyPreviewHtml}
          </div>
        ` : '';

        return `
          ${formHtml}
          <div class="form-grid" style="margin-bottom:12px;">
            <div>
              <label for="diFilterTaAy">Filter Semester</label>
              <select id="diFilterTaAy">
                <option value="">Semua Semester</option>
                ${ayOptions.map(o => `<option value="${esc(o.id)}" ${state.filterTaAyId === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label for="diFilterTaClass">Filter Kelas</label>
              <select id="diFilterTaClass">
                <option value="">Semua Kelas</option>
                ${state.classes.map(c => `<option value="${esc(c.class_id)}" ${state.filterTaClassId === c.class_id ? 'selected' : ''}>${esc(c.nama_kelas)} (${esc(c.nama_tahun_ajaran)})</option>`).join('')}
              </select>
            </div>
            ${isServer ? `
              <div>
                <label for="diFilterTaTeacher">Filter Guru</label>
                <select id="diFilterTaTeacher">
                  <option value="">Semua Guru</option>
                  ${state.staffList.map(u => `<option value="${esc(u.user_id)}" ${state.filterTaTeacherId === u.user_id ? 'selected' : ''}>${esc(u.full_name || u.username)}</option>`).join('')}
                </select>
              </div>
            ` : ''}
          </div>

          <h4 style="margin:0 0 8px;">Total Jam per Guru</h4>
          <div class="dist-grid" style="margin-bottom:16px;">${rekapJamHtml}</div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Semester</th>
                  <th>Kelas</th>
                  <th>Mata Pelajaran</th>
                  <th>Guru</th>
                  <th>Jam</th>
                  <th>Status</th>
                  ${isServer ? '<th>Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      }

      async function fetchAllData() {
        state.loading = true;
        state.error = '';
        renderShell();

        try {
          const requests = [
            callApi('list_academic_years', {}),
            callApi('list_classes', {}),
            callApi('list_students', {}),
            callApi('list_enrollments', {}),
            callApi('list_subjects', {}),
            callApi('list_teaching_assignments', {})
          ];
          if (isServer) {
            requests.push(callApi('list_staff', {}));
          }

          const results = await Promise.all(requests);
          state.academicYears = Array.isArray(results[0]) ? results[0] : [];
          state.classes = Array.isArray(results[1]) ? results[1] : [];
          state.students = Array.isArray(results[2]) ? results[2] : [];
          state.enrollments = Array.isArray(results[3]) ? results[3] : [];
          state.subjects = Array.isArray(results[4]) ? results[4] : [];
          state.teachingAssignments = Array.isArray(results[5]) ? results[5] : [];
          state.staffList = isServer && Array.isArray(results[6]) ? results[6] : [];

          if (!state.enrollYear) {
            const activeY = state.academicYears.find(y => !!y.is_active);
            state.enrollYear = activeY ? String(activeY.nama || '') : (state.academicYears[0]?.nama || '');
          }
          if (!state.filterTaAyId) {
            const activeY = state.academicYears.find(y => !!y.is_active);
            if (activeY && activeY.academic_year_id) {
              state.filterTaAyId = String(activeY.academic_year_id);
            }
          }
          state.loading = false;
          state.error = '';
        } catch (err) {
          state.loading = false;
          state.error = (err && err.message) ? err.message : 'Terjadi kesalahan saat memuat data.';
        }
        renderShell();
      }

      function bindEvents() {
        const refreshBtn = container.querySelector('#diRefreshBtn');
        if (refreshBtn) {
          refreshBtn.addEventListener('click', () => {
            setNotice(null, '');
            fetchAllData();
          });
        }

        const retryBtn = container.querySelector('#diRetryBtn');
        if (retryBtn) {
          retryBtn.addEventListener('click', () => fetchAllData());
        }

        container.querySelectorAll('[data-di-tab]').forEach(btn => {
          btn.addEventListener('click', () => {
            const nextTab = btn.getAttribute('data-di-tab');
            if (!nextTab || nextTab === state.activeTab) return;
            state.activeTab = nextTab;
            setNotice(null, '');
            renderShell();
          });
        });

        // Tahun Ajaran
        const yearForm = container.querySelector('#diYearForm');
        if (yearForm) {
          yearForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const submitBtn = yearForm.querySelector('#diYearSubmitBtn');
            if (submitBtn) submitBtn.disabled = true;
            try {
              const fd = new FormData(yearForm);
              const payload = {
                academic_year_id: String(fd.get('academic_year_id') || '').trim() || null,
                nama: String(fd.get('nama') || '').trim(),
                semester: Number(fd.get('semester') || 1),
                is_active: String(fd.get('is_active') || 'false') === 'true'
              };
              await callApi('save_academic_year', payload);
              state.editingYearId = '';
              setNotice('ok', 'Tahun ajaran berhasil disimpan.');
              await fetchAllData();
            } catch (err) {
              showError((err && err.message) ? err.message : 'Gagal menyimpan tahun ajaran.', ev.target);
            }
          });
        }

        const yearCancelBtn = container.querySelector('#diYearCancelBtn');
        if (yearCancelBtn) {
          yearCancelBtn.addEventListener('click', () => {
            state.editingYearId = '';
            renderShell();
          });
        }

        container.querySelectorAll('[data-edit-year]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.editingYearId = btn.getAttribute('data-edit-year') || '';
            setNotice(null, '');
            renderShell();
          });
        });

        // Kelas
        const classForm = container.querySelector('#diClassForm');
        if (classForm) {
          classForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const submitBtn = classForm.querySelector('#diClassSubmitBtn');
            if (submitBtn) submitBtn.disabled = true;
            try {
              const fd = new FormData(classForm);
              const payload = {
                class_id: String(fd.get('class_id') || '').trim() || null,
                nama_tahun_ajaran: String(fd.get('nama_tahun_ajaran') || '').trim(),
                nama_kelas: String(fd.get('nama_kelas') || '').trim(),
                tingkat: String(fd.get('tingkat') || '').trim(),
                wali_user_id: String(fd.get('wali_user_id') || '').trim() || null,
                is_active: String(fd.get('is_active') || 'true') === 'true'
              };
              await callApi('save_class', payload);
              state.editingClassId = '';
              setNotice('ok', 'Data kelas berhasil disimpan.');
              await fetchAllData();
            } catch (err) {
              showError((err && err.message) ? err.message : 'Gagal menyimpan kelas.', ev.target);
            }
          });
        }

        const classCancelBtn = container.querySelector('#diClassCancelBtn');
        if (classCancelBtn) {
          classCancelBtn.addEventListener('click', () => {
            state.editingClassId = '';
            renderShell();
          });
        }

        container.querySelectorAll('[data-edit-class]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.editingClassId = btn.getAttribute('data-edit-class') || '';
            setNotice(null, '');
            renderShell();
          });
        });

        const filterTahunKelas = container.querySelector('#diFilterTahunKelas');
        if (filterTahunKelas) {
          filterTahunKelas.addEventListener('change', () => {
            state.filterTahunKelas = filterTahunKelas.value;
            renderShell();
          });
        }

        // Siswa
        const studentForm = container.querySelector('#diStudentForm');
        if (studentForm) {
          studentForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const submitBtn = studentForm.querySelector('#diStudentSubmitBtn');
            if (submitBtn) submitBtn.disabled = true;
            try {
              const fd = new FormData(studentForm);
              const rawNisn = String(fd.get('nisn') || '').trim();
              const payload = {
                student_id: String(fd.get('student_id') || '').trim() || null,
                nis: String(fd.get('nis') || '').trim(),
                nisn: rawNisn ? rawNisn : null,
                nama: String(fd.get('nama') || '').trim(),
                jenis_kelamin: String(fd.get('jenis_kelamin') || 'L').trim().toUpperCase(),
                status: String(fd.get('status') || 'aktif').trim().toLowerCase()
              };
              await callApi('save_student', payload);
              state.editingStudentId = '';
              setNotice('ok', 'Data siswa berhasil disimpan.');
              await fetchAllData();
            } catch (err) {
              showError((err && err.message) ? err.message : 'Gagal menyimpan siswa.', ev.target);
            }
          });
        }

        const studentCancelBtn = container.querySelector('#diStudentCancelBtn');
        if (studentCancelBtn) {
          studentCancelBtn.addEventListener('click', () => {
            state.editingStudentId = '';
            renderShell();
          });
        }

        container.querySelectorAll('[data-edit-student]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.editingStudentId = btn.getAttribute('data-edit-student') || '';
            setNotice(null, '');
            renderShell();
          });
        });

        const searchSiswa = container.querySelector('#diSearchSiswa');
        if (searchSiswa) {
          searchSiswa.addEventListener('input', () => {
            state.searchSiswa = searchSiswa.value;
            renderShell();
            const nextInput = container.querySelector('#diSearchSiswa');
            if (nextInput) {
              nextInput.focus();
              const len = nextInput.value.length;
              nextInput.setSelectionRange(len, len);
            }
          });
        }

        const filterKelasSiswa = container.querySelector('#diFilterKelasSiswa');
        if (filterKelasSiswa) {
          filterKelasSiswa.addEventListener('change', () => {
            state.filterKelasSiswa = filterKelasSiswa.value;
            renderShell();
          });
        }

        const filterStatusSiswa = container.querySelector('#diFilterStatusSiswa');
        if (filterStatusSiswa) {
          filterStatusSiswa.addEventListener('change', () => {
            state.filterStatusSiswa = filterStatusSiswa.value;
            renderShell();
          });
        }

        // Penempatan Kelas (bulk)
        const enrollYearInput = container.querySelector('#diEnrollYear');
        if (enrollYearInput) {
          enrollYearInput.addEventListener('change', () => {
            state.enrollYear = enrollYearInput.value.trim();
            state.enrollClassId = '';
            renderShell();
          });
        }

        const enrollClassSelect = container.querySelector('#diEnrollClass');
        if (enrollClassSelect) {
          enrollClassSelect.addEventListener('change', () => {
            state.enrollClassId = enrollClassSelect.value;
          });
        }

        const enrollSearchInput = container.querySelector('#diEnrollSearch');
        if (enrollSearchInput) {
          enrollSearchInput.addEventListener('input', () => {
            state.enrollSearch = enrollSearchInput.value;
            renderShell();
            const nextInput = container.querySelector('#diEnrollSearch');
            if (nextInput) {
              nextInput.focus();
              const len = nextInput.value.length;
              nextInput.setSelectionRange(len, len);
            }
          });
        }

        const selectAllCb = container.querySelector('#diEnrollSelectAll');
        if (selectAllCb) {
          selectAllCb.addEventListener('change', () => {
            const q = String(state.enrollSearch || '').trim().toLowerCase();
            const visible = state.students.filter(s => {
              if (!q) return true;
              return `${s.nis || ''} ${s.nisn || ''} ${s.nama || ''}`.toLowerCase().includes(q);
            });
            if (selectAllCb.checked) {
              for (const s of visible) state.selectedStudentIds.add(String(s.student_id));
            } else {
              for (const s of visible) state.selectedStudentIds.delete(String(s.student_id));
            }
            renderShell();
          });
        }

        container.querySelectorAll('[data-enroll-sid]').forEach(cb => {
          cb.addEventListener('change', () => {
            const sid = cb.getAttribute('data-enroll-sid');
            if (!sid) return;
            if (cb.checked) state.selectedStudentIds.add(sid);
            else state.selectedStudentIds.delete(sid);
            renderShell();
          });
        });

        const clearEnrollBtn = container.querySelector('#diClearEnrollBtn');
        if (clearEnrollBtn) {
          clearEnrollBtn.addEventListener('click', () => {
            state.selectedStudentIds.clear();
            renderShell();
          });
        }

        const bulkForm = container.querySelector('#diBulkEnrollForm');
        if (bulkForm) {
          bulkForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const btn = bulkForm.querySelector('#diBulkEnrollBtn');
            if (btn) btn.disabled = true;
            try {
              const fd = new FormData(bulkForm);
              const tahun = String(fd.get('nama_tahun_ajaran') || '').trim();
              const classId = String(fd.get('class_id') || '').trim();
              const studentIds = Array.from(state.selectedStudentIds);
              if (!tahun || !classId) {
                throw new Error('Tahun ajaran dan kelas tujuan wajib dipilih.');
              }
              if (studentIds.length === 0) {
                throw new Error('Pilih minimal satu siswa untuk ditempatkan.');
              }
              const res = await callApi('bulk_enroll_students', {
                nama_tahun_ajaran: tahun,
                class_id: classId,
                student_ids: studentIds
              });
              state.selectedStudentIds.clear();
              setNotice('ok', `Berhasil menempatkan ${res.total_processed || studentIds.length} siswa ke kelas.`);
              await fetchAllData();
            } catch (err) {
              showError((err && err.message) ? err.message : 'Gagal menempatkan siswa.', ev.target);
            }
          });
        }

        // Mata Pelajaran (SERVER)
        const subjectForm = container.querySelector('#diSubjectForm');
        if (subjectForm) {
          subjectForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const btn = subjectForm.querySelector('#diSubjectSubmitBtn');
            if (btn) btn.disabled = true;
            try {
              const fd = new FormData(subjectForm);
              await callApi('save_subject', {
                subject_id: String(fd.get('subject_id') || '').trim() || null,
                kode: String(fd.get('kode') || '').trim(),
                nama: String(fd.get('nama') || '').trim(),
                is_active: String(fd.get('is_active') || 'true') === 'true'
              });
              state.editingSubjectId = '';
              setNotice('ok', 'Mata pelajaran berhasil disimpan.');
              await fetchAllData();
            } catch (err) {
              showError((err && err.message) ? err.message : 'Gagal menyimpan mata pelajaran.', ev.target);
            }
          });
        }

        const subjectCancelBtn = container.querySelector('#diSubjectCancelBtn');
        if (subjectCancelBtn) {
          subjectCancelBtn.addEventListener('click', () => {
            state.editingSubjectId = '';
            renderShell();
          });
        }

        container.querySelectorAll('[data-edit-subject]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.editingSubjectId = btn.getAttribute('data-edit-subject') || '';
            setNotice(null, '');
            renderShell();
          });
        });

        container.querySelectorAll('[data-toggle-subject]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const sid = btn.getAttribute('data-toggle-subject');
            const s = state.subjects.find(x => x.subject_id === sid);
            if (!s) return;
            btn.disabled = true;
            try {
              await callApi('save_subject', {
                subject_id: s.subject_id,
                kode: s.kode,
                nama: s.nama,
                is_active: btn.getAttribute('data-active') === '1'
              });
              setNotice('ok', 'Status mata pelajaran diperbarui.');
              await fetchAllData();
            } catch (err) {
              btn.disabled = false;
              setNotice('err', (err && err.message) ? err.message : 'Gagal mengubah status mapel.');
              renderShell();
            }
          });
        });

        // Pembagian Mengajar
        const filterTaAy = container.querySelector('#diFilterTaAy');
        if (filterTaAy) filterTaAy.addEventListener('change', () => { state.filterTaAyId = filterTaAy.value; renderShell(); });
        const filterTaClass = container.querySelector('#diFilterTaClass');
        if (filterTaClass) filterTaClass.addEventListener('change', () => { state.filterTaClassId = filterTaClass.value; renderShell(); });
        const filterTaTeacher = container.querySelector('#diFilterTaTeacher');
        if (filterTaTeacher) filterTaTeacher.addEventListener('change', () => { state.filterTaTeacherId = filterTaTeacher.value; renderShell(); });

        const taForm = container.querySelector('#diTaForm');
        if (taForm) {
          taForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const btn = taForm.querySelector('#diTaSubmitBtn');
            if (btn) btn.disabled = true;
            try {
              const fd = new FormData(taForm);
              const jamStr = String(fd.get('jam_per_minggu') ?? '').trim();
              await callApi('save_teaching_assignment', {
                assignment_id: String(fd.get('assignment_id') || '').trim() || null,
                academic_year_id: String(fd.get('academic_year_id') || '').trim(),
                class_id: String(fd.get('class_id') || '').trim(),
                subject_id: String(fd.get('subject_id') || '').trim(),
                teacher_user_id: String(fd.get('teacher_user_id') || '').trim(),
                jam_per_minggu: jamStr === '' ? null : Number(jamStr),
                is_active: String(fd.get('is_active') || 'true') === 'true'
              });
              state.editingAssignmentId = '';
              setNotice('ok', 'Pembagian mengajar berhasil disimpan.');
              await fetchAllData();
            } catch (err) {
              showError((err && err.message) ? err.message : 'Gagal menyimpan pembagian mengajar.', ev.target);
            }
          });
        }

        const taCancelBtn = container.querySelector('#diTaCancelBtn');
        if (taCancelBtn) taCancelBtn.addEventListener('click', () => { state.editingAssignmentId = ''; renderShell(); });

        container.querySelectorAll('[data-edit-ta]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.editingAssignmentId = btn.getAttribute('data-edit-ta') || '';
            setNotice(null, '');
            renderShell();
          });
        });

        container.querySelectorAll('[data-toggle-ta]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const aid = btn.getAttribute('data-toggle-ta');
            const a = state.teachingAssignments.find(x => x.assignment_id === aid);
            if (!a) return;
            btn.disabled = true;
            try {
              await callApi('save_teaching_assignment', {
                assignment_id: a.assignment_id,
                academic_year_id: a.academic_year_id,
                class_id: a.class_id,
                subject_id: a.subject_id,
                teacher_user_id: a.teacher_user_id,
                jam_per_minggu: a.jam_per_minggu,
                is_active: btn.getAttribute('data-active') === '1'
              });
              setNotice('ok', 'Status pembagian mengajar diperbarui.');
              await fetchAllData();
            } catch (err) {
              btn.disabled = false;
              setNotice('err', (err && err.message) ? err.message : 'Gagal mengubah status.');
              renderShell();
            }
          });
        });

        const copyFrom = container.querySelector('#diCopyFrom');
        if (copyFrom) copyFrom.addEventListener('change', () => { state.copyFromAyId = copyFrom.value; state.copyPreview = null; });
        const copyTo = container.querySelector('#diCopyTo');
        if (copyTo) copyTo.addEventListener('change', () => { state.copyToAyId = copyTo.value; state.copyPreview = null; });

        const copyPreviewBtn = container.querySelector('#diCopyPreviewBtn');
        if (copyPreviewBtn) {
          copyPreviewBtn.addEventListener('click', async () => {
            if (!state.copyFromAyId || !state.copyToAyId) {
              setNotice('err', 'Pilih semester asal dan semester tujuan terlebih dahulu.');
              renderShell();
              return;
            }
            state.copyLoading = true;
            setNotice(null, '');
            renderShell();
            try {
              state.copyPreview = await callApi('copy_teaching_assignments', {
                from_academic_year_id: state.copyFromAyId,
                to_academic_year_id: state.copyToAyId,
                preview: true
              });
            } catch (err) {
              setNotice('err', (err && err.message) ? err.message : 'Gagal membuat pratinjau.');
            } finally {
              state.copyLoading = false;
            }
            renderShell();
          });
        }

        const copyConfirmBtn = container.querySelector('#diCopyConfirmBtn');
        if (copyConfirmBtn) {
          copyConfirmBtn.addEventListener('click', async () => {
            copyConfirmBtn.disabled = true;
            try {
              const res = await callApi('copy_teaching_assignments', {
                from_academic_year_id: state.copyFromAyId,
                to_academic_year_id: state.copyToAyId,
                preview: false
              });
              state.copyPreview = null;
              setNotice('ok', `Berhasil menyalin ${res.total_copied || 0} pembagian mengajar (${res.total_skipped || 0} dilewati).`);
              await fetchAllData();
            } catch (err) {
              copyConfirmBtn.disabled = false;
              setNotice('err', (err && err.message) ? err.message : 'Gagal menyalin pembagian mengajar.');
              renderShell();
            }
          });
        }
      }

      await fetchAllData();
    }
  };
})();
