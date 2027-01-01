(() => {
  'use strict';

  const STATUS_LIST = [
    { code: 'Hadir', short: 'H', cls: 'aj-st-hadir' },
    { code: 'Sakit', short: 'S', cls: 'aj-st-sakit' },
    { code: 'Izin', short: 'I', cls: 'aj-st-izin' },
    { code: 'Alpa', short: 'A', cls: 'aj-st-alpa' }
  ];

  const MAX_TEXT_LENGTH = 2000;
  const MAX_SHORT_TEXT_LENGTH = 500;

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

  function todayJakarta() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date());
    } catch (_) {
      const now = new Date();
      const utc = now.getTime() + now.getTimezoneOffset() * 60000;
      const wib = new Date(utc + 7 * 3600000);
      const y = wib.getUTCFullYear();
      const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
      const d = String(wib.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  function formatDateID(iso) {
    if (!iso) return '-';
    const s = String(iso).slice(0, 10);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return s;
    return `${m[3]}-${m[2]}-${m[1]}`;
  }

  function formatTimeShort(val) {
    if (!val) return '';
    return String(val).trim().slice(0, 5);
  }

  function formatJamLabel(mulai, selesai, waktuMulai, waktuSelesai) {
    const jam = Number(mulai) === Number(selesai)
      ? `Jam ${mulai}`
      : `Jam ${mulai}–${selesai}`;
    const w1 = formatTimeShort(waktuMulai);
    const w2 = formatTimeShort(waktuSelesai);
    return (w1 && w2) ? `${jam} (${w1}–${w2})` : jam;
  }

  const CALENDAR_SVG =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>' +
    '<line x1="16" y1="2" x2="16" y2="6"></line>' +
    '<line x1="8" y1="2" x2="8" y2="6"></line>' +
    '<line x1="3" y1="10" x2="21" y2="10"></line>' +
    '</svg>';

  function isValidIsoDate(val) {
    const s = String(val || '').trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  }

  function isoToDDMMYYYY(iso) {
    const s = String(iso || '').trim().slice(0, 10);
    if (!isValidIsoDate(s)) return '';
    const [y, m, d] = s.split('-');
    return `${d}-${m}-${y}`;
  }

  function normalizeDateInputText(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    if (/^\d{8}$/.test(s)) {
      return `${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 8)}`;
    }
    return s;
  }

  function parseDDMMYYYY(raw, maxIso = '') {
    const normalized = normalizeDateInputText(raw);
    if (!normalized) {
      return { ok: true, empty: true, iso: '', display: '', error: '' };
    }
    const m = normalized.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!m) {
      return { ok: false, empty: false, iso: '', display: normalized, error: 'Format tanggal harus DD-MM-YYYY (contoh: 15-08-2026).' };
    }
    const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (y < 1900 || y > 2100 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
      return { ok: false, empty: false, iso: '', display: normalized, error: 'Tanggal tidak valid.' };
    }
    const iso = `${m[3]}-${m[2]}-${m[1]}`;
    if (maxIso && isValidIsoDate(maxIso) && iso > maxIso) {
      return { ok: false, empty: false, iso: '', display: normalized, error: `Tanggal tidak boleh melebihi ${isoToDDMMYYYY(maxIso)}.` };
    }
    return { ok: true, empty: false, iso, display: `${m[1]}-${m[2]}-${m[3]}`, error: '' };
  }

  function renderDateFieldHtml({ id, isoValue, maxIso = '', required = false, rawValue = null, error = '' }) {
    const displayVal = error && rawValue !== null ? rawValue : isoToDDMMYYYY(isoValue);
    const nativeVal = isValidIsoDate(isoValue) ? String(isoValue).slice(0, 10) : '';
    return `
      <div class="sp-date-wrap" data-sp-date-wrap="${esc(id)}">
        <input type="text"
               id="${esc(id)}"
               class="sp-date-text ${error ? 'sp-date-invalid' : ''}"
               inputmode="numeric"
               autocomplete="off"
               maxlength="10"
               placeholder="DD-MM-YYYY"
               value="${esc(displayVal)}"
               data-sp-date-text="${esc(id)}"
               data-sp-date-max="${esc(maxIso)}"
               ${required ? 'required' : ''} />
        <button type="button" class="sp-date-btn" data-sp-date-btn="${esc(id)}" aria-label="Pilih tanggal dari kalender" title="Pilih dari kalender">
          ${CALENDAR_SVG}
          <input type="date"
                 class="sp-date-native"
                 tabindex="-1"
                 aria-hidden="true"
                 value="${esc(nativeVal)}"
                 ${maxIso ? `max="${esc(maxIso)}"` : ''}
                 data-sp-date-native="${esc(id)}" />
        </button>
      </div>
      <div class="sp-date-err" id="${esc(id)}Err" role="alert" ${error ? '' : 'hidden'}>${esc(error || '')}</div>
    `;
  }

  function semesterLabel(p) {
    if (!p) return '-';
    const sem = Number(p.semester) === 1 ? 'Ganjil' : (Number(p.semester) === 2 ? 'Genap' : p.semester);
    return `${p.nama} — Sem. ${sem}${p.academic_year_is_active ? ' (Aktif)' : ''}`;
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

  function defaultStatusFromBk(bkStatus) {
    return bkStatus === 'Sakit' || bkStatus === 'Izin' ? bkStatus : 'Hadir';
  }

  function statusBadgeClass(status) {
    switch (String(status || '')) {
      case 'Hadir': return 'aj-badge-hadir';
      case 'Sakit': return 'aj-badge-sakit';
      case 'Izin': return 'aj-badge-izin';
      case 'Alpa': return 'aj-badge-alpa';
      case 'Bolos': return 'aj-badge-bolos';
      case 'Perlu dicek': return 'aj-badge-warn';
      default: return 'aj-badge-muted';
    }
  }

  function countStatuses(rows) {
    const counts = { Hadir: 0, Sakit: 0, Izin: 0, Alpa: 0, total: rows.length };
    for (const r of rows) {
      if (Object.prototype.hasOwnProperty.call(counts, r.status)) {
        counts[r.status]++;
      }
    }
    return counts;
  }

  function renderStatusSummaryHtml(rows, idPrefix = '') {
    const c = countStatuses(rows);
    const idAttr = (key) => (idPrefix ? `id="${idPrefix}-${key}"` : '');
    return `
      <div class="aj-summary-bar" aria-live="polite">
        <span class="aj-chip aj-chip-hadir">Hadir: <strong ${idAttr('hadir')}>${c.Hadir}</strong></span>
        <span class="aj-chip aj-chip-sakit">Sakit: <strong ${idAttr('sakit')}>${c.Sakit}</strong></span>
        <span class="aj-chip aj-chip-izin">Izin: <strong ${idAttr('izin')}>${c.Izin}</strong></span>
        <span class="aj-chip aj-chip-alpa">Alpa: <strong ${idAttr('alpa')}>${c.Alpa}</strong></span>
        <span class="aj-chip aj-chip-total">Total: <strong ${idAttr('total')}>${c.total}</strong></span>
      </div>
    `;
  }

  function updateSummaryDom(rows, idPrefix) {
    const c = countStatuses(rows);
    const map = { hadir: c.Hadir, sakit: c.Sakit, izin: c.Izin, alpa: c.Alpa, total: c.total };
    for (const [k, v] of Object.entries(map)) {
      const el = document.getElementById(`${idPrefix}-${k}`);
      if (el) el.textContent = String(v);
    }
  }

  function getPeriodHint(period, isServer) {
    if (!period) return null;
    if (!period.period_id || !period.tanggal_mulai || !period.tanggal_selesai) {
      return {
        type: 'err',
        text: isServer
          ? 'Periode tanggal semester ini belum diatur. Silakan atur di tab Periode Semester sebelum mengisi absensi/jurnal.'
          : 'Periode tanggal semester ini belum diatur oleh SERVER. Pengisian absensi/jurnal belum dapat disimpan.'
      };
    }
    const today = todayJakarta();
    const range = `${formatDateID(period.tanggal_mulai)} s.d. ${formatDateID(period.tanggal_selesai)}`;
    if (!isServer && !period.academic_year_is_active) {
      return {
        type: 'info',
        text: `Semester ini tidak aktif (periode: ${range}). Perubahan hanya dapat dilakukan oleh SERVER.`
      };
    }
    if (!isServer && today > period.tanggal_selesai) {
      return {
        type: 'info',
        text: `Periode semester telah berakhir (${range}). Perubahan hanya dapat dilakukan oleh SERVER.`
      };
    }
    return {
      type: 'info',
      text: `Periode semester: ${range}. Hari ini (WIB): ${formatDateID(today)}. Tanggal masa depan ditolak.`
    };
  }

  let activeLoadSeq = 0;

  window.SP_ABSENSI_JURNAL = {
    async load(container, session = {}) {
      if (!container) return;
      const mySeq = ++activeLoadSeq;
      const isAlive = () => mySeq === activeLoadSeq && container.isConnected;

      const isServer = hasRole(session, 'SERVER');
      const isGuru = hasRole(session, 'GURU_MAPEL');
      const isBk = hasRole(session, 'BK');
      const isWali = hasRole(session, 'WALI_KELAS');

      if (!isServer && !isGuru && !isBk && !isWali) {
        container.innerHTML = `
          <div class="card">
            <h3>Absensi &amp; Jurnal</h3>
            ${renderAlert('err', 'Akses ditolak. Menu Absensi & Jurnal hanya untuk Guru Mapel, BK, Wali Kelas, atau SERVER.')}
          </div>
        `;
        return;
      }

      const tabs = [];
      if (isGuru || isServer) tabs.push({ id: 'jurnal-form', label: 'Input Jurnal' });
      if (isGuru || isWali || isBk || isServer) tabs.push({ id: 'jurnal-list', label: 'Riwayat Jurnal' });
      if (isBk || isServer) tabs.push({ id: 'bk', label: 'Absensi Harian BK' });
      if (isWali || isBk || isServer) tabs.push({ id: 'rekap', label: 'Rekap Absensi' });
      if (isServer) tabs.push({ id: 'periode', label: 'Periode Semester' });

      const today = todayJakarta();

      const state = {
        activeTab: tabs[0].id,
        loadingInit: true,
        initError: '',
        periods: [],
        selectedAyId: '',
        // Shared class list for SERVER/BK/WALI_KELAS
        absensiClasses: [],
        classesLoading: false,
        classesError: '',
        // Teacher assignments (for GURU_MAPEL / SERVER)
        teacherAssignments: [],
        assignmentsLoading: false,
        assignmentsError: '',
        // Shared date validation tracking (DD-MM-YYYY inputs)
        dateErrors: {},
        dateRaw: {},
        // Journal Input / Edit Form
        jf: {
          editingJournalId: '',
          editingMeta: null, // snapshot info when editing
          assignmentId: '',
          classId: '',
          tanggal: today,
          jamMulai: 1,
          jamSelesai: 2,
          materi: '',
          catatan: '',
          students: [], // { student_id, nis, nama, status, keterangan, bk_status, bk_keterangan, is_existing_only }
          studentsLoading: false,
          studentsError: '',
          schedulesLoading: false,
          schedulesError: '',
          schedulesPayload: null,
          selectedScheduleId: '',
          manualMode: false,
          schedulesSeq: 0,
          saving: false,
          alert: null
        },
        // Journal History
        jl: {
          classId: '',
          assignmentId: '',
          tanggalMulai: '',
          tanggalSelesai: '',
          includeInactive: false,
          items: [],
          loading: false,
          error: '',
          alert: null,
          expandedId: ''
        },
        // BK Daily Attendance
        bk: {
          classId: '',
          tanggal: today,
          students: [], // { student_id, nis, nama, status, keterangan, bk_attendance_id }
          studentsLoading: false,
          studentsError: '',
          saving: false,
          alert: null,
          // BK History
          histClassId: '',
          histMulai: '',
          histSelesai: '',
          histIncludeInactive: false,
          histItems: [],
          histLoading: false,
          histError: ''
        },
        // Recap
        rk: {
          classId: '',
          tanggalMulai: today.slice(0, 8) + '01',
          tanggalSelesai: today,
          subjectFilter: '',
          data: null,
          loading: false,
          error: '',
          expandedStudentId: ''
        },
        // Semester period form (SERVER only)
        sp: {
          academicYearId: '',
          tanggalMulai: '',
          tanggalSelesai: '',
          isActive: true,
          saving: false,
          alert: null
        },
        // Confirmation modal
        confirmModal: null // { title, message, confirmLabel, onConfirm, busy, error }
      };

      function getSelectedPeriod() {
        return state.periods.find(p => String(p.academic_year_id) === String(state.selectedAyId)) || null;
      }

      function dateField(id, isoValue, opts = {}) {
        return renderDateFieldHtml({
          id,
          isoValue,
          maxIso: opts.maxIso || '',
          required: Boolean(opts.required),
          rawValue: Object.prototype.hasOwnProperty.call(state.dateRaw, id) ? state.dateRaw[id] : null,
          error: state.dateErrors[id] || ''
        });
      }

      function setDateFieldErrorDom(id, errMsg) {
        const textEl = container.querySelector(`#${id}`);
        const errEl = container.querySelector(`#${id}Err`);
        if (textEl) textEl.classList.toggle('sp-date-invalid', Boolean(errMsg));
        if (errEl) {
          errEl.textContent = errMsg || '';
          errEl.hidden = !errMsg;
        }
      }

      function clearDateError(id) {
        delete state.dateErrors[id];
        delete state.dateRaw[id];
      }

      function syncAndValidateDate(id, { maxIso = '', required = false, setIso }) {
        const textEl = container.querySelector(`#${id}`);
        if (!textEl) return { ok: true, iso: '' };
        const parsed = parseDDMMYYYY(textEl.value, maxIso);
        if (!parsed.ok) {
          state.dateErrors[id] = parsed.error;
          state.dateRaw[id] = parsed.display;
          setDateFieldErrorDom(id, parsed.error);
          return { ok: false, iso: '', error: parsed.error };
        }
        if (required && parsed.empty) {
          const msg = 'Tanggal wajib diisi (format DD-MM-YYYY).';
          state.dateErrors[id] = msg;
          state.dateRaw[id] = '';
          setDateFieldErrorDom(id, msg);
          return { ok: false, iso: '', error: msg };
        }
        clearDateError(id);
        textEl.value = parsed.display;
        setDateFieldErrorDom(id, '');
        const nativeEl = container.querySelector(`[data-sp-date-native="${id}"]`);
        if (nativeEl) nativeEl.value = parsed.iso;
        if (setIso) setIso(parsed.iso);
        return { ok: true, iso: parsed.iso, error: '' };
      }

      function bindDateField(id, { maxIso = '', required = false, getIso, setIso, onValidChange }) {
        const textEl = container.querySelector(`#${id}`);
        const btnEl = container.querySelector(`[data-sp-date-btn="${id}"]`);
        const nativeEl = container.querySelector(`[data-sp-date-native="${id}"]`);
        if (!textEl) return;

        const commitText = async () => {
          const prevIso = getIso ? String(getIso() || '') : '';
          const parsed = parseDDMMYYYY(textEl.value, maxIso);
          if (!parsed.ok) {
            state.dateErrors[id] = parsed.error;
            state.dateRaw[id] = parsed.display;
            setDateFieldErrorDom(id, parsed.error);
            return;
          }
          if (required && parsed.empty) {
            const msg = 'Tanggal wajib diisi (format DD-MM-YYYY).';
            state.dateErrors[id] = msg;
            state.dateRaw[id] = '';
            setDateFieldErrorDom(id, msg);
            return;
          }
          clearDateError(id);
          textEl.value = parsed.display;
          setDateFieldErrorDom(id, '');
          if (nativeEl) nativeEl.value = parsed.iso;
          if (setIso) setIso(parsed.iso);
          if (onValidChange && parsed.iso !== prevIso) {
            await onValidChange(parsed.iso);
          }
        };

        textEl.oninput = () => {
          state.dateRaw[id] = textEl.value;
          if (state.dateErrors[id]) {
            const check = parseDDMMYYYY(textEl.value, maxIso);
            if (check.ok && (!required || !check.empty)) {
              clearDateError(id);
              setDateFieldErrorDom(id, '');
            }
          }
        };
        textEl.onchange = () => { commitText(); };
        textEl.onblur = () => {
          if (state.dateRaw[id] !== undefined) commitText();
        };

        if (btnEl && nativeEl) {
          btnEl.onclick = (ev) => {
            if (ev.target === nativeEl) return;
            try {
              if (typeof nativeEl.showPicker === 'function') nativeEl.showPicker();
              else nativeEl.click();
            } catch (_) {
              nativeEl.focus();
            }
          };
          nativeEl.onchange = async () => {
            const val = String(nativeEl.value || '').trim();
            if (!val) {
              if (required) return;
              const prevIso = getIso ? String(getIso() || '') : '';
              clearDateError(id);
              textEl.value = '';
              setDateFieldErrorDom(id, '');
              if (setIso) setIso('');
              if (onValidChange && prevIso !== '') await onValidChange('');
              return;
            }
            if (!isValidIsoDate(val)) return;
            if (maxIso && isValidIsoDate(maxIso) && val > maxIso) {
              const msg = `Tanggal tidak boleh melebihi ${isoToDDMMYYYY(maxIso)}.`;
              state.dateErrors[id] = msg;
              state.dateRaw[id] = isoToDDMMYYYY(val);
              setDateFieldErrorDom(id, msg);
              return;
            }
            const prevIso = getIso ? String(getIso() || '') : '';
            clearDateError(id);
            textEl.value = isoToDDMMYYYY(val);
            setDateFieldErrorDom(id, '');
            if (setIso) setIso(val);
            if (onValidChange && val !== prevIso) {
              await onValidChange(val);
            }
          };
        }
      }

      function renderModal() {
        const m = state.confirmModal;
        if (!m) return '';
        return `
          <div class="modal-backdrop modal-backdrop-top" id="ajConfirmBackdrop" role="dialog" aria-modal="true">
            <div class="card modal-card" style="margin:0;">
              <h3 style="margin-top:0;">${esc(m.title)}</h3>
              <p class="muted" style="line-height:1.5;">${esc(m.message)}</p>
              ${m.error ? renderAlert('err', m.error) : ''}
              <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap;">
                <button type="button" class="btn btn-outline" id="ajConfirmCancel" ${m.busy ? 'disabled' : ''}>Batal</button>
                <button type="button" class="btn btn-danger" id="ajConfirmOk" ${m.busy ? 'disabled' : ''}>
                  ${m.busy ? '<span class="spinner spinner-sm" aria-hidden="true"></span> Memproses...' : esc(m.confirmLabel || 'Ya, Lanjutkan')}
                </button>
              </div>
            </div>
          </div>
        `;
      }

      function openConfirm(title, message, confirmLabel, onConfirm) {
        state.confirmModal = { title, message, confirmLabel, onConfirm, busy: false, error: '' };
        render();
      }

      function renderAySelector() {
        if (!state.periods.length) return '';
        const options = state.periods.map(p =>
          `<option value="${esc(p.academic_year_id)}" ${String(p.academic_year_id) === String(state.selectedAyId) ? 'selected' : ''}>${esc(semesterLabel(p))}</option>`
        ).join('');
        const hint = getPeriodHint(getSelectedPeriod(), isServer);
        return `
          <div class="card aj-compact-card">
            <div class="aj-ay-row">
              <div class="aj-ay-field">
                <label for="ajAySelect">Semester</label>
                <select id="ajAySelect">${options}</select>
              </div>
              <button type="button" class="btn btn-outline btn-sm" id="ajRefreshAllBtn">Muat Ulang</button>
            </div>
            ${hint ? `<div class="alert ${hint.type === 'err' ? 'alert-err' : 'alert-info'}" style="margin:10px 0 0;font-size:13px;">${esc(hint.text)}</div>` : ''}
          </div>
        `;
      }

      function renderJournalFormTab() {
        const jf = state.jf;
        const isEditing = !!jf.editingJournalId;

        if (state.assignmentsLoading && !isEditing) {
          return `<div class="card">${renderStateBox('loading', 'Memuat pembagian mengajar...')}</div>`;
        }
        if (state.assignmentsError && !isEditing) {
          return `<div class="card">${renderAlert('err', state.assignmentsError)}</div>`;
        }

        const asgOptions = state.teacherAssignments.map(a =>
          `<option value="${esc(a.assignment_id)}" ${String(a.assignment_id) === String(jf.assignmentId) ? 'selected' : ''}>${esc(`${a.nama_kelas} — ${a.subject_nama}`)}</option>`
        ).join('');

        const noOwnAssignments = !isEditing && state.teacherAssignments.length === 0;

        let studentSectionHtml = '';
        if (jf.studentsLoading) {
          studentSectionHtml = renderStateBox('loading', 'Memuat daftar siswa...');
        } else if (jf.studentsError) {
          studentSectionHtml = renderStateBox('error', 'Gagal memuat daftar siswa', jf.studentsError);
        } else if (!isEditing && !jf.assignmentId) {
          studentSectionHtml = renderStateBox('empty', 'Pilih Kelas & Mapel', 'Daftar siswa akan muncul setelah Anda memilih pembagian mengajar.');
        } else if (jf.students.length === 0) {
          studentSectionHtml = renderStateBox('empty', 'Belum Ada Siswa Aktif', 'Tidak ada siswa aktif pada kelas dan tahun ajaran ini.');
        } else {
          const rowsHtml = jf.students.map((st, idx) => {
            const bkBadge = st.bk_status
              ? `<span class="badge aj-badge ${statusBadgeClass(st.bk_status)}" title="${esc(st.bk_keterangan || '')}">BK: ${esc(st.bk_status)}</span>`
              : `<span class="badge aj-badge aj-badge-muted">BK: -</span>`;
            const movedBadge = st.is_existing_only
              ? `<span class="badge badge-warn">Riwayat</span>`
              : '';
            const btnsHtml = STATUS_LIST.map(s => {
              const active = st.status === s.code;
              return `<button type="button" class="aj-st-btn ${s.cls} ${active ? 'active' : ''}" data-jf-st-idx="${idx}" data-jf-status="${s.code}" aria-pressed="${active ? 'true' : 'false'}" aria-label="${esc(st.nama)}: ${s.code}">${s.short}</button>`;
            }).join('');
            return `
              <div class="aj-student-row">
                <div class="aj-student-info">
                  <div class="aj-student-name">
                    <span class="aj-student-num">${idx + 1}.</span>
                    <span>${esc(st.nama)}</span>
                    ${movedBadge}
                  </div>
                  <div class="aj-student-meta">
                    <span class="muted">NIS: ${esc(st.nis || '-')}</span>
                    ${bkBadge}
                  </div>
                </div>
                <div class="aj-student-controls">
                  <div class="aj-st-group" role="group" aria-label="Status kehadiran ${esc(st.nama)}">${btnsHtml}</div>
                  <input type="text" class="aj-ket-input" maxlength="${MAX_SHORT_TEXT_LENGTH}" placeholder="Keterangan (opsional)" value="${esc(st.keterangan || '')}" data-jf-ket-idx="${idx}" />
                </div>
              </div>
            `;
          }).join('');

          studentSectionHtml = `
            <div class="aj-list-head">
              <strong>Absensi Siswa (${jf.students.length})</strong>
              <button type="button" class="btn btn-outline btn-sm" id="ajJfAllHadirBtn">Semua Hadir</button>
            </div>
            ${renderStatusSummaryHtml(jf.students, 'ajJfSum')}
            <div class="aj-student-list">${rowsHtml}</div>
          `;
        }

        const editBanner = isEditing && jf.editingMeta
          ? `
            <div class="alert alert-info aj-edit-banner">
              <div>
                <strong>Mode Ubah Jurnal</strong> — ${esc(jf.editingMeta.nama_kelas)} • ${esc(jf.editingMeta.subject_nama)}
                ${jf.editingMeta.teacher_name ? ` • Guru: ${esc(jf.editingMeta.teacher_name)}` : ''}
              </div>
              <button type="button" class="btn btn-outline btn-sm" id="ajJfCancelEditBtn">Batal Ubah</button>
            </div>
          `
          : '';

        const dateLabel = isValidIsoDate(jf.tanggal) ? isoToDDMMYYYY(jf.tanggal) : '-';
        let schedulePickerHtml = '';
        if (!isEditing) {
          let pickerBody = '';
          if (jf.schedulesLoading) {
            pickerBody = `<div class="muted" style="display:flex;align-items:center;gap:8px;"><span class="spinner spinner-sm" aria-hidden="true"></span><span>Memuat jadwal Anda pada tanggal ${esc(dateLabel)}...</span></div>`;
          } else if (jf.schedulesError) {
            pickerBody = `
              <div class="alert alert-info" style="margin:0;font-size:13px;">
                Jadwal tidak dapat dimuat: ${esc(jf.schedulesError)}. Input manual di bawah tetap dapat digunakan.
              </div>
            `;
          } else if (jf.schedulesPayload) {
            const p = jf.schedulesPayload;
            const banners = [];
            if (p.is_holiday) {
              banners.push(`<div class="alert jp-alert-warn" style="margin:0 0 8px;font-size:13px;"><strong>Hari Libur:</strong> ${esc(p.holiday_keterangan || 'Sekolah libur pada tanggal ini.')} Input manual tetap tersedia bila ada jam pengganti.</div>`);
            }
            if (p.is_school_day === false) {
              banners.push(`<div class="alert alert-info" style="margin:0 0 8px;font-size:13px;">Hari <strong>${esc(p.day_name || '')}</strong> bukan hari belajar aktif. Input manual tetap tersedia untuk jam pengganti.</div>`);
            }
            if (p.in_semester_period === false) {
              banners.push(`<div class="alert alert-info" style="margin:0 0 8px;font-size:13px;">Tanggal ${esc(dateLabel)} berada di luar periode tanggal semester aktif.</div>`);
            }
            const list = Array.isArray(p.schedules) ? p.schedules : [];
            if (!list.length) {
              pickerBody = `${banners.join('')}<div class="aj-sch-note" style="margin-top:0;">Tidak ada jadwal mengajar Anda pada tanggal ${esc(dateLabel)}. Silakan isi manual di bawah jika mengajar jam pengganti.</div>`;
            } else {
              pickerBody = `
                ${banners.join('')}
                <div class="aj-sch-list">
                  ${list.map((s) => {
                    const isDone = s.has_journal === true;
                    const isSelected = !isDone && String(jf.selectedScheduleId) === String(s.schedule_id);
                    const cls = ['aj-sch-item'];
                    if (isSelected) cls.push('active');
                    if (isDone) cls.push('is-done');
                    if (s.has_conflict) cls.push('has-conflict');
                    return `
                      <button type="button"
                              class="${cls.join(' ')}"
                              data-jf-sch-id="${esc(s.schedule_id)}"
                              ${isDone ? 'disabled aria-disabled="true"' : ''}
                              aria-pressed="${isSelected ? 'true' : 'false'}">
                        <div class="aj-sch-top">
                          <span class="aj-sch-time">${esc(formatJamLabel(s.jam_mulai, s.jam_selesai, s.waktu_mulai, s.waktu_selesai))}</span>
                          <span class="aj-sch-badges">
                            ${isDone ? '<span class="badge jp-badge-ok">Sudah Diisi</span>' : ''}
                            ${isSelected ? '<span class="badge aj-badge-hadir">Dipilih</span>' : ''}
                            ${s.has_conflict ? '<span class="badge jp-badge-danger">Bentrok</span>' : ''}
                            ${s.assignment_is_active === false ? '<span class="badge jp-badge-warn">Nonaktif</span>' : ''}
                          </span>
                        </div>
                        <div class="aj-sch-title">${esc(s.subject_nama || '-')} ${s.subject_kode ? `<span class="muted">(${esc(s.subject_kode)})</span>` : ''}</div>
                        <div class="aj-sch-meta">Kelas <strong>${esc(s.nama_kelas || '-')}</strong>${isDone ? ' • Jurnal sudah tersimpan' : ''}</div>
                      </button>
                    `;
                  }).join('')}
                </div>
                <div class="aj-sch-note">Pilih salah satu jadwal untuk mengisi otomatis kelas/mapel dan jam pelajaran, atau gunakan form di bawah untuk input manual (jam pengganti).</div>
              `;
            }
          } else {
            pickerBody = `<div class="aj-sch-note" style="margin-top:0;">Masukkan tanggal yang valid (DD-MM-YYYY) untuk melihat jadwal Anda.</div>`;
          }

          schedulePickerHtml = `
            <div class="aj-sch-box" aria-live="polite">
              <div class="aj-sch-head">
                <strong>Jadwal Mengajar Saya (${esc(dateLabel)})</strong>
                <div class="jp-inline-actions">
                  <button type="button" class="btn btn-outline btn-sm" id="ajJfReloadSchBtn" ${jf.schedulesLoading ? 'disabled' : ''}>Muat Ulang Jadwal</button>
                  <button type="button" class="btn btn-outline btn-sm" id="ajJfManualBtn">Input Manual (Jam Pengganti)</button>
                </div>
              </div>
              ${pickerBody}
            </div>
          `;
        }

        return `
          <div class="card">
            <h3 style="margin-top:0;">${isEditing ? 'Ubah Jurnal Mengajar' : 'Input Jurnal Mengajar'}</h3>
            ${editBanner}
            ${jf.alert ? renderAlert(jf.alert.type, jf.alert.message) : ''}
            ${noOwnAssignments ? renderAlert('info', isServer
              ? 'Belum ada pembagian mengajar milik akun Anda pada semester ini. Anda tetap dapat mengoreksi jurnal guru lain melalui tab Riwayat Jurnal.'
              : 'Anda belum memiliki pembagian mengajar aktif pada semester ini.') : ''}

            <form id="ajJournalForm" novalidate>
              <div class="form-grid">
                <div>
                  <label for="ajJfTanggal">Tanggal (DD-MM-YYYY)</label>
                  ${dateField('ajJfTanggal', jf.tanggal, { maxIso: today, required: true })}
                </div>
              </div>

              ${schedulePickerHtml}

              <div class="form-grid" style="margin-top:12px;">
                <div>
                  <label for="ajJfAsg">Kelas &amp; Mata Pelajaran</label>
                  ${isEditing && jf.editingMeta
                    ? `<input type="text" value="${esc(`${jf.editingMeta.nama_kelas} — ${jf.editingMeta.subject_nama}`)}" disabled />`
                    : `<select id="ajJfAsg" ${noOwnAssignments ? 'disabled' : ''} required>
                        <option value="">-- Pilih Kelas &amp; Mapel --</option>
                        ${asgOptions}
                      </select>`
                  }
                </div>
                <div class="aj-jam-grid">
                  <div>
                    <label for="ajJfJamMulai">Jam ke Mulai</label>
                    <input type="number" id="ajJfJamMulai" min="1" max="20" step="1" value="${esc(jf.jamMulai)}" required />
                  </div>
                  <div>
                    <label for="ajJfJamSelesai">Jam ke Selesai</label>
                    <input type="number" id="ajJfJamSelesai" min="1" max="20" step="1" value="${esc(jf.jamSelesai)}" required />
                  </div>
                </div>
              </div>

              <div style="margin-top:12px;">
                <label for="ajJfMateri">Materi Pembelajaran <span style="color:var(--danger);">*</span></label>
                <textarea id="ajJfMateri" rows="3" maxlength="${MAX_TEXT_LENGTH}" placeholder="Tuliskan materi yang diajarkan..." required>${esc(jf.materi)}</textarea>
                <div class="muted" style="text-align:right;font-size:11px;" id="ajJfMateriCount">${jf.materi.length}/${MAX_TEXT_LENGTH}</div>
              </div>

              <div style="margin-top:10px;">
                <label for="ajJfCatatan">Catatan (opsional)</label>
                <textarea id="ajJfCatatan" rows="2" maxlength="${MAX_TEXT_LENGTH}" placeholder="Catatan tambahan kelas, kendala, atau tindak lanjut...">${esc(jf.catatan)}</textarea>
              </div>

              <div style="margin-top:16px;">${studentSectionHtml}</div>

              <div class="aj-save-bar">
                <button type="submit" class="btn btn-teal aj-save-btn" id="ajJfSaveBtn" ${jf.saving || noOwnAssignments || jf.studentsLoading ? 'disabled' : ''}>
                  ${jf.saving
                    ? '<span class="spinner spinner-sm" aria-hidden="true"></span> Menyimpan...'
                    : (isEditing ? 'Simpan Perubahan Jurnal' : 'Simpan Jurnal & Absensi')}
                </button>
              </div>
            </form>
          </div>
        `;
      }

      function getFilterClassOptions(selectedClassId) {
        if (isServer || isBk || isWali) {
          return state.absensiClasses.map(c =>
            `<option value="${esc(c.class_id)}" ${String(c.class_id) === String(selectedClassId) ? 'selected' : ''}>${esc(c.nama_kelas)} (Tingkat ${esc(c.tingkat)})</option>`
          ).join('');
        }
        // GURU_MAPEL only
        const uniq = new Map();
        for (const a of state.teacherAssignments) {
          if (!uniq.has(a.class_id)) {
            uniq.set(a.class_id, { class_id: a.class_id, nama_kelas: a.nama_kelas, tingkat: a.tingkat });
          }
        }
        return Array.from(uniq.values()).map(c =>
          `<option value="${esc(c.class_id)}" ${String(c.class_id) === String(selectedClassId) ? 'selected' : ''}>${esc(c.nama_kelas)} (Tingkat ${esc(c.tingkat)})</option>`
        ).join('');
      }

      function renderJournalListTab() {
        const jl = state.jl;
        const asgOptions = state.teacherAssignments.map(a =>
          `<option value="${esc(a.assignment_id)}" ${String(a.assignment_id) === String(jl.assignmentId) ? 'selected' : ''}>${esc(`${a.nama_kelas} — ${a.subject_nama}`)}</option>`
        ).join('');

        let listHtml = '';
        if (jl.loading) {
          listHtml = renderStateBox('loading', 'Memuat riwayat jurnal...');
        } else if (jl.error) {
          listHtml = renderStateBox('error', 'Gagal memuat riwayat jurnal', jl.error);
        } else if (jl.items.length === 0) {
          listHtml = renderStateBox('empty', 'Belum Ada Jurnal', 'Tidak ada jurnal yang cocok dengan filter pada semester ini.');
        } else {
          listHtml = jl.items.map(j => {
            const atts = Array.isArray(j.attendances) ? j.attendances : [];
            const sum = countStatuses(atts);
            const isActive = j.is_active !== false;
            const canEditOrCancel = isActive && (isServer || String(j.teacher_user_id) === String(session.user_id));
            const isExpanded = state.jl.expandedId === j.journal_id;
            return `
              <article class="aj-journal-card ${isActive ? '' : 'aj-journal-inactive'}">
                <div class="aj-jc-head">
                  <div>
                    <div class="aj-jc-title">
                      <span>${esc(formatDateID(j.tanggal))}</span>
                      <span class="badge aj-badge">Jam ${esc(j.jam_mulai)}–${esc(j.jam_selesai)}</span>
                      ${isActive ? '' : '<span class="badge badge-off">Dibatalkan</span>'}
                    </div>
                    <div class="aj-jc-sub">
                      <strong>${esc(j.nama_kelas)}</strong> • ${esc(j.subject_nama)} • Guru: ${esc(j.teacher_name || '-')}
                    </div>
                  </div>
                  <div class="aj-jc-actions">
                    <button type="button" class="btn btn-outline btn-sm" data-jl-toggle="${esc(j.journal_id)}">${isExpanded ? 'Tutup' : 'Detail'}</button>
                    ${canEditOrCancel ? `<button type="button" class="btn btn-primary btn-sm" data-jl-edit="${esc(j.journal_id)}">Ubah</button>` : ''}
                    ${canEditOrCancel ? `<button type="button" class="btn btn-danger btn-sm" data-jl-cancel="${esc(j.journal_id)}">Batalkan</button>` : ''}
                  </div>
                </div>
                <div class="aj-jc-materi"><strong>Materi:</strong> ${esc(j.materi)}</div>
                ${j.catatan ? `<div class="muted" style="margin-top:4px;"><strong>Catatan:</strong> ${esc(j.catatan)}</div>` : ''}
                <div class="aj-summary-bar" style="margin-top:8px;">
                  <span class="aj-chip aj-chip-hadir">H: <strong>${sum.Hadir}</strong></span>
                  <span class="aj-chip aj-chip-sakit">S: <strong>${sum.Sakit}</strong></span>
                  <span class="aj-chip aj-chip-izin">I: <strong>${sum.Izin}</strong></span>
                  <span class="aj-chip aj-chip-alpa">A: <strong>${sum.Alpa}</strong></span>
                  <span class="aj-chip aj-chip-total">Total: <strong>${sum.total}</strong></span>
                </div>
                ${isExpanded ? `
                  <div class="table-wrap" style="margin-top:10px;">
                    <table>
                      <thead>
                        <tr><th>No</th><th>NIS</th><th>Nama Siswa</th><th>Status</th><th>Keterangan</th></tr>
                      </thead>
                      <tbody>
                        ${atts.length === 0
                          ? `<tr><td colspan="5" class="muted">Tidak ada rincian absensi aktif.</td></tr>`
                          : atts.map((a, i) => `
                            <tr>
                              <td>${i + 1}</td>
                              <td>${esc(a.nis || '-')}</td>
                              <td>${esc(a.nama)}</td>
                              <td><span class="badge aj-badge ${statusBadgeClass(a.status)}">${esc(a.status)}</span></td>
                              <td>${esc(a.keterangan || '-')}</td>
                            </tr>
                          `).join('')}
                      </tbody>
                    </table>
                  </div>
                ` : ''}
              </article>
            `;
          }).join('');
        }

        return `
          <div class="card">
            <h3 style="margin-top:0;">Riwayat Jurnal Mengajar</h3>
            ${jl.alert ? renderAlert(jl.alert.type, jl.alert.message) : ''}
            <form id="ajJlFilterForm" class="form-grid" style="margin-bottom:14px;">
              <div>
                <label for="ajJlClass">Kelas</label>
                <select id="ajJlClass">
                  <option value="">Semua Kelas</option>
                  ${getFilterClassOptions(jl.classId)}
                </select>
              </div>
              ${(isGuru || isServer) && state.teacherAssignments.length ? `
                <div>
                  <label for="ajJlAsg">Pembagian Saya</label>
                  <select id="ajJlAsg">
                    <option value="">Semua</option>
                    ${asgOptions}
                  </select>
                </div>
              ` : ''}
              <div>
                <label for="ajJlMulai">Dari Tanggal (DD-MM-YYYY)</label>
                ${dateField('ajJlMulai', jl.tanggalMulai)}
              </div>
              <div>
                <label for="ajJlSelesai">Sampai Tanggal (DD-MM-YYYY)</label>
                ${dateField('ajJlSelesai', jl.tanggalSelesai)}
              </div>
              <div class="aj-filter-end">
                <label class="aj-check-label">
                  <input type="checkbox" id="ajJlIncInactive" ${jl.includeInactive ? 'checked' : ''} />
                  <span>Tampilkan yang dibatalkan</span>
                </label>
                <button type="submit" class="btn btn-primary btn-sm">Tampilkan</button>
              </div>
            </form>
            <div class="aj-journal-list">${listHtml}</div>
          </div>
        `;
      }

      function renderBkTab() {
        const bk = state.bk;
        const classOptions = state.absensiClasses.map(c =>
          `<option value="${esc(c.class_id)}" ${String(c.class_id) === String(bk.classId) ? 'selected' : ''}>${esc(c.nama_kelas)} (Tingkat ${esc(c.tingkat)})</option>`
        ).join('');
        const histClassOptions = state.absensiClasses.map(c =>
          `<option value="${esc(c.class_id)}" ${String(c.class_id) === String(bk.histClassId) ? 'selected' : ''}>${esc(c.nama_kelas)} (Tingkat ${esc(c.tingkat)})</option>`
        ).join('');

        let studentHtml = '';
        if (state.classesLoading) {
          studentHtml = renderStateBox('loading', 'Memuat daftar kelas...');
        } else if (state.classesError) {
          studentHtml = renderStateBox('error', 'Gagal memuat daftar kelas', state.classesError);
        } else if (bk.studentsLoading) {
          studentHtml = renderStateBox('loading', 'Memuat siswa & status BK...');
        } else if (bk.studentsError) {
          studentHtml = renderStateBox('error', 'Gagal memuat siswa', bk.studentsError);
        } else if (!bk.classId) {
          studentHtml = renderStateBox('empty', 'Pilih Kelas & Tanggal', 'Pilih kelas untuk mengisi absensi harian BK.');
        } else if (bk.students.length === 0) {
          studentHtml = renderStateBox('empty', 'Belum Ada Siswa Aktif', 'Tidak ada siswa aktif di kelas ini pada tahun ajaran tersebut.');
        } else {
          const rowsHtml = bk.students.map((st, idx) => {
            const btnsHtml = STATUS_LIST.map(s => {
              const active = st.status === s.code;
              return `<button type="button" class="aj-st-btn ${s.cls} ${active ? 'active' : ''}" data-bk-st-idx="${idx}" data-bk-status="${s.code}" aria-pressed="${active ? 'true' : 'false'}" aria-label="${esc(st.nama)}: ${s.code}">${s.short}</button>`;
            }).join('');
            return `
              <div class="aj-student-row">
                <div class="aj-student-info">
                  <div class="aj-student-name">
                    <span class="aj-student-num">${idx + 1}.</span>
                    <span>${esc(st.nama)}</span>
                    ${st.bk_attendance_id ? `<span class="badge aj-badge">Tersimpan</span>` : ''}
                  </div>
                  <div class="aj-student-meta">
                    <span class="muted">NIS: ${esc(st.nis || '-')}</span>
                  </div>
                </div>
                <div class="aj-student-controls">
                  <div class="aj-st-group" role="group" aria-label="Status BK ${esc(st.nama)}">${btnsHtml}</div>
                  <input type="text" class="aj-ket-input" maxlength="${MAX_SHORT_TEXT_LENGTH}" placeholder="Keterangan (opsional)" value="${esc(st.keterangan || '')}" data-bk-ket-idx="${idx}" />
                </div>
              </div>
            `;
          }).join('');

          studentHtml = `
            <div class="aj-list-head">
              <strong>Absensi Harian BK (${bk.students.length})</strong>
              <button type="button" class="btn btn-outline btn-sm" id="ajBkAllHadirBtn">Semua Hadir</button>
            </div>
            ${renderStatusSummaryHtml(bk.students, 'ajBkSum')}
            <div class="aj-student-list">${rowsHtml}</div>
            <div class="aj-save-bar">
              <button type="submit" class="btn btn-teal aj-save-btn" id="ajBkSaveBtn" ${bk.saving ? 'disabled' : ''}>
                ${bk.saving ? '<span class="spinner spinner-sm" aria-hidden="true"></span> Menyimpan...' : 'Simpan Absensi Harian BK'}
              </button>
            </div>
          `;
        }

        let histHtml = '';
        if (bk.histLoading) {
          histHtml = renderStateBox('loading', 'Memuat riwayat absensi BK...');
        } else if (bk.histError) {
          histHtml = renderStateBox('error', 'Gagal memuat riwayat BK', bk.histError);
        } else if (bk.histItems.length === 0) {
          histHtml = renderStateBox('empty', 'Belum Ada Catatan BK', 'Tidak ada data absensi BK pada filter ini.');
        } else {
          histHtml = `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Tanggal</th><th>Kelas</th><th>NIS</th><th>Nama Siswa</th><th>Status</th><th>Keterangan</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  ${bk.histItems.map(item => `
                    <tr class="${item.is_active === false ? 'aj-row-inactive' : ''}">
                      <td>${esc(formatDateID(item.tanggal))}</td>
                      <td>${esc(item.nama_kelas)}</td>
                      <td>${esc(item.nis || '-')}</td>
                      <td>${esc(item.student_nama)}</td>
                      <td>
                        <span class="badge aj-badge ${statusBadgeClass(item.status)}">${esc(item.status)}</span>
                        ${item.is_active === false ? '<span class="badge badge-off">Batal</span>' : ''}
                      </td>
                      <td>${esc(item.keterangan || '-')}</td>
                      <td>
                        ${item.is_active !== false
                          ? `<button type="button" class="btn btn-danger btn-sm" data-bk-cancel="${esc(item.bk_attendance_id)}" data-bk-cancel-label="${esc(`${item.student_nama} (${formatDateID(item.tanggal)})`)}">Batalkan</button>`
                          : '<span class="muted">-</span>'}
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `;
        }

        return `
          <div class="card">
            <h3 style="margin-top:0;">Input Absensi Harian BK</h3>
            ${bk.alert ? renderAlert(bk.alert.type, bk.alert.message) : ''}
            <form id="ajBkForm" novalidate>
              <div class="form-grid" style="margin-bottom:14px;">
                <div>
                  <label for="ajBkTanggal">Tanggal (DD-MM-YYYY)</label>
                  ${dateField('ajBkTanggal', bk.tanggal, { maxIso: today, required: true })}
                </div>
                <div>
                  <label for="ajBkClass">Kelas</label>
                  <select id="ajBkClass" required>
                    <option value="">-- Pilih Kelas --</option>
                    ${classOptions}
                  </select>
                </div>
              </div>
              ${studentHtml}
            </form>
          </div>

          <div class="card">
            <h3 style="margin-top:0;">Riwayat Absensi Harian BK</h3>
            <form id="ajBkHistForm" class="form-grid" style="margin-bottom:12px;">
              <div>
                <label for="ajBkHistClass">Kelas</label>
                <select id="ajBkHistClass">
                  <option value="">Semua Kelas</option>
                  ${histClassOptions}
                </select>
              </div>
              <div>
                <label for="ajBkHistMulai">Dari Tanggal (DD-MM-YYYY)</label>
                ${dateField('ajBkHistMulai', bk.histMulai)}
              </div>
              <div>
                <label for="ajBkHistSelesai">Sampai Tanggal (DD-MM-YYYY)</label>
                ${dateField('ajBkHistSelesai', bk.histSelesai)}
              </div>
              <div class="aj-filter-end">
                <label class="aj-check-label">
                  <input type="checkbox" id="ajBkHistIncInactive" ${bk.histIncludeInactive ? 'checked' : ''} />
                  <span>Tampilkan yang dibatalkan</span>
                </label>
                <button type="submit" class="btn btn-primary btn-sm">Tampilkan</button>
              </div>
            </form>
            ${histHtml}
          </div>
        `;
      }

      function renderRecapTab() {
        const rk = state.rk;
        const classOptions = state.absensiClasses.map(c =>
          `<option value="${esc(c.class_id)}" ${String(c.class_id) === String(rk.classId) ? 'selected' : ''}>${esc(c.nama_kelas)} (Tingkat ${esc(c.tingkat)})</option>`
        ).join('');

        let subjectOptionsMap = new Map();
        if (rk.data && Array.isArray(rk.data.students)) {
          for (const st of rk.data.students) {
            for (const pm of (Array.isArray(st.per_mapel) ? st.per_mapel : [])) {
              subjectOptionsMap.set(pm.subject_id, pm.subject_nama);
            }
          }
        }
        const subjectOptions = Array.from(subjectOptionsMap.entries())
          .sort((a, b) => a[1].localeCompare(b[1]))
          .map(([id, nama]) => `<option value="${esc(id)}" ${String(id) === String(rk.subjectFilter) ? 'selected' : ''}>${esc(nama)}</option>`)
          .join('');

        let resultHtml = '';
        if (state.classesLoading) {
          resultHtml = renderStateBox('loading', 'Memuat daftar kelas...');
        } else if (state.classesError) {
          resultHtml = renderStateBox('error', 'Gagal memuat daftar kelas', state.classesError);
        } else if (rk.loading) {
          resultHtml = renderStateBox('loading', 'Menghitung rekap absensi...');
        } else if (rk.error) {
          resultHtml = renderStateBox('error', 'Gagal memuat rekap', rk.error);
        } else if (!rk.data) {
          resultHtml = renderStateBox('empty', 'Pilih Kelas & Rentang Tanggal', 'Klik Tampilkan Rekap untuk melihat ringkasan kehadiran siswa.');
        } else if (!Array.isArray(rk.data.students) || rk.data.students.length === 0) {
          resultHtml = renderStateBox('empty', 'Belum Ada Data', 'Tidak ada siswa aktif atau catatan absensi pada rentang tanggal ini.');
        } else {
          const isSubjectFiltered = !!rk.subjectFilter;
          const rowsHtml = rk.data.students.map((st, idx) => {
            if (isSubjectFiltered) {
              const pm = (Array.isArray(st.per_mapel) ? st.per_mapel : []).find(x => String(x.subject_id) === String(rk.subjectFilter));
              return `
                <tr>
                  <td>${idx + 1}</td>
                  <td>${esc(st.nis || '-')}</td>
                  <td><strong>${esc(st.nama)}</strong></td>
                  <td>${esc(pm ? pm.hadir : 0)}</td>
                  <td>${esc(pm ? pm.sakit : 0)}</td>
                  <td>${esc(pm ? pm.izin : 0)}</td>
                  <td>${esc(pm ? pm.alpa : 0)}</td>
                </tr>
              `;
            }

            const isExp = rk.expandedStudentId === st.student_id;
            const harian = Array.isArray(st.harian) ? st.harian : [];
            const perMapel = Array.isArray(st.per_mapel) ? st.per_mapel : [];

            const detailRow = isExp ? `
              <tr class="aj-detail-tr">
                <td colspan="10">
                  <div class="aj-detail-grid">
                    <div>
                      <strong>Rincian Status Harian</strong>
                      <div class="table-wrap" style="margin-top:6px;">
                        <table>
                          <thead><tr><th>Tanggal</th><th>Status</th><th>Mapel</th><th>Keterangan</th></tr></thead>
                          <tbody>
                            ${harian.length === 0
                              ? `<tr><td colspan="4" class="muted">Belum ada data harian.</td></tr>`
                              : harian.map(h => {
                                  const bolosText = Array.isArray(h.bolos_detail) && h.bolos_detail.length
                                    ? h.bolos_detail.map(b => `${b.subject_nama} (Jam ${b.jam_mulai}–${b.jam_selesai})`).join(', ')
                                    : '';
                                  const ket = [h.keterangan || '', bolosText ? `Bolos: ${bolosText}` : ''].filter(Boolean).join(' • ');
                                  return `
                                    <tr>
                                      <td>${esc(formatDateID(h.tanggal))}</td>
                                      <td><span class="badge aj-badge ${statusBadgeClass(h.status)}">${esc(h.status)}</span></td>
                                      <td>${esc(h.jumlah_mapel ?? 0)}</td>
                                      <td>${esc(ket || '-')}</td>
                                    </tr>
                                  `;
                                }).join('')}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div>
                      <strong>Rincian Per Mata Pelajaran</strong>
                      <div class="table-wrap" style="margin-top:6px;">
                        <table>
                          <thead><tr><th>Mapel</th><th>H</th><th>S</th><th>I</th><th>A</th></tr></thead>
                          <tbody>
                            ${perMapel.length === 0
                              ? `<tr><td colspan="5" class="muted">Belum ada data mapel.</td></tr>`
                              : perMapel.map(pm => `
                                  <tr>
                                    <td>${esc(pm.subject_nama)}</td>
                                    <td>${esc(pm.hadir)}</td>
                                    <td>${esc(pm.sakit)}</td>
                                    <td>${esc(pm.izin)}</td>
                                    <td>${esc(pm.alpa)}</td>
                                  </tr>
                                `).join('')}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </td>
              </tr>
            ` : '';

            return `
              <tr>
                <td>${idx + 1}</td>
                <td>${esc(st.nis || '-')}</td>
                <td><strong>${esc(st.nama)}</strong></td>
                <td>${esc(st.hadir ?? 0)}</td>
                <td>${esc(st.sakit ?? 0)}</td>
                <td>${esc(st.izin ?? 0)}</td>
                <td>${esc(st.alpa ?? 0)}</td>
                <td>${Number(st.bolos || 0) > 0 ? `<span class="badge aj-badge aj-badge-bolos">${esc(st.bolos)}</span>` : '0'}</td>
                <td>${Number(st.perlu_dicek || 0) > 0 ? `<span class="badge aj-badge aj-badge-warn">${esc(st.perlu_dicek)}</span>` : '0'}</td>
                <td><button type="button" class="btn btn-outline btn-sm" data-rk-toggle="${esc(st.student_id)}">${isExp ? 'Tutup' : 'Rincian'}</button></td>
              </tr>
              ${detailRow}
            `;
          }).join('');

          resultHtml = `
            <div class="aj-list-head" style="margin-bottom:8px;">
              <div class="muted">
                Rekap ${esc(formatDateID(rk.data.tanggal_mulai))} s.d. ${esc(formatDateID(rk.data.tanggal_selesai))}
                ${isSubjectFiltered ? ` • Saring mapel: <strong>${esc(subjectOptionsMap.get(rk.subjectFilter) || '')}</strong>` : ' • Status Harian Terpadu (BK + Guru Mapel)'}
              </div>
              <div style="min-width:190px;">
                <select id="ajRkSubjectFilter" aria-label="Saring per mata pelajaran">
                  <option value="">Semua Mapel (Status Harian)</option>
                  ${subjectOptions}
                </select>
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  ${isSubjectFiltered
                    ? `<tr><th>No</th><th>NIS</th><th>Nama Siswa</th><th>H</th><th>S</th><th>I</th><th>A</th></tr>`
                    : `<tr><th>No</th><th>NIS</th><th>Nama Siswa</th><th>H</th><th>S</th><th>I</th><th>A</th><th>Bolos</th><th>Perlu Dicek</th><th>Detail</th></tr>`}
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
          `;
        }

        return `
          <div class="card">
            <h3 style="margin-top:0;">Rekap Absensi Kelas</h3>
            <form id="ajRkForm" class="form-grid" style="margin-bottom:14px;">
              <div>
                <label for="ajRkClass">Kelas</label>
                <select id="ajRkClass" required>
                  <option value="">-- Pilih Kelas --</option>
                  ${classOptions}
                </select>
              </div>
              <div>
                <label for="ajRkMulai">Dari Tanggal (DD-MM-YYYY)</label>
                ${dateField('ajRkMulai', rk.tanggalMulai, { required: true })}
              </div>
              <div>
                <label for="ajRkSelesai">Sampai Tanggal (DD-MM-YYYY)</label>
                ${dateField('ajRkSelesai', rk.tanggalSelesai, { required: true })}
              </div>
              <div class="aj-filter-end">
                <button type="submit" class="btn btn-primary" ${rk.loading ? 'disabled' : ''}>Tampilkan Rekap</button>
              </div>
            </form>
            ${resultHtml}
          </div>
        `;
      }

      function renderPeriodTab() {
        const sp = state.sp;
        const ayOptions = state.periods.map(p =>
          `<option value="${esc(p.academic_year_id)}" ${String(p.academic_year_id) === String(sp.academicYearId) ? 'selected' : ''}>${esc(semesterLabel(p))}</option>`
        ).join('');

        const tableRows = state.periods.map(p => {
          const hasPeriod = !!p.period_id;
          return `
            <tr>
              <td>${esc(p.nama)}</td>
              <td>${Number(p.semester) === 1 ? 'Ganjil (1)' : 'Genap (2)'}</td>
              <td>${p.academic_year_is_active ? '<span class="badge aj-badge aj-badge-hadir">Aktif</span>' : '<span class="badge aj-badge aj-badge-muted">Nonaktif</span>'}</td>
              <td>${hasPeriod ? `${esc(formatDateID(p.tanggal_mulai))} s.d. ${esc(formatDateID(p.tanggal_selesai))}` : '<span class="muted">Belum diatur</span>'}</td>
              <td><button type="button" class="btn btn-outline btn-sm" data-sp-pick="${esc(p.academic_year_id)}">Atur</button></td>
            </tr>
          `;
        }).join('');

        return `
          <div class="card">
            <h3 style="margin-top:0;">Atur Periode Tanggal Semester</h3>
            <p class="muted" style="margin-top:0;">Periode antar semester yang aktif tidak boleh saling tumpang tindih. Guru &amp; BK hanya dapat mengisi selama semester aktif dan periode belum berakhir.</p>
            ${sp.alert ? renderAlert(sp.alert.type, sp.alert.message) : ''}
            <form id="ajSpForm" novalidate>
              <div class="form-grid">
                <div>
                  <label for="ajSpAy">Semester</label>
                  <select id="ajSpAy" required>${ayOptions}</select>
                </div>
                <div>
                  <label for="ajSpMulai">Tanggal Mulai (DD-MM-YYYY)</label>
                  ${dateField('ajSpMulai', sp.tanggalMulai, { required: true })}
                </div>
                <div>
                  <label for="ajSpSelesai">Tanggal Selesai (DD-MM-YYYY)</label>
                  ${dateField('ajSpSelesai', sp.tanggalSelesai, { required: true })}
                </div>
              </div>
              <label class="aj-check-label" style="margin-top:12px;">
                <input type="checkbox" id="ajSpActive" ${sp.isActive ? 'checked' : ''} />
                <span>Periode aktif</span>
              </label>
              <div style="margin-top:14px;">
                <button type="submit" class="btn btn-teal" id="ajSpSaveBtn" ${sp.saving ? 'disabled' : ''}>
                  ${sp.saving ? '<span class="spinner spinner-sm" aria-hidden="true"></span> Menyimpan...' : 'Simpan Periode Semester'}
                </button>
              </div>
            </form>
          </div>

          <div class="card">
            <h3 style="margin-top:0;">Daftar Periode Semester</h3>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Tahun Ajaran</th><th>Semester</th><th>Status TA</th><th>Periode Aktif</th><th>Aksi</th></tr></thead>
                <tbody>${tableRows || `<tr><td colspan="5" class="muted">Belum ada tahun ajaran.</td></tr>`}</tbody>
              </table>
            </div>
          </div>
        `;
      }

      function render() {
        if (!isAlive()) return;

        if (state.loadingInit) {
          container.innerHTML = `<div class="card">${renderStateBox('loading', 'Memuat modul Absensi & Jurnal...')}</div>`;
          return;
        }
        if (state.initError) {
          container.innerHTML = `
            <div class="card">
              <h3>Absensi &amp; Jurnal</h3>
              ${renderStateBox('error', 'Gagal memuat data awal', state.initError)}
              <div style="text-align:center;margin-top:12px;">
                <button type="button" class="btn btn-primary btn-sm" id="ajRetryInitBtn">Coba Lagi</button>
              </div>
            </div>
          `;
          const retryBtn = container.querySelector('#ajRetryInitBtn');
          if (retryBtn) retryBtn.onclick = () => initLoad();
          return;
        }
        if (state.periods.length === 0) {
          container.innerHTML = `
            <div class="card">
              <h3>Absensi &amp; Jurnal</h3>
              ${renderStateBox('empty', 'Belum Ada Tahun Ajaran / Semester', 'Tambahkan tahun ajaran dan semester terlebih dahulu di menu Data Induk.')}
            </div>
          `;
          return;
        }

        const tabsHtml = tabs.map(t =>
          `<button type="button" class="tab-btn aj-tab-btn ${state.activeTab === t.id ? 'active' : ''}" data-aj-tab="${t.id}">${esc(t.label)}</button>`
        ).join('');

        let tabBody = '';
        if (state.activeTab === 'jurnal-form') tabBody = renderJournalFormTab();
        else if (state.activeTab === 'jurnal-list') tabBody = renderJournalListTab();
        else if (state.activeTab === 'bk') tabBody = renderBkTab();
        else if (state.activeTab === 'rekap') tabBody = renderRecapTab();
        else if (state.activeTab === 'periode') tabBody = renderPeriodTab();

        container.innerHTML = `
          ${renderAySelector()}
          <div class="tabs aj-tabs" role="tablist">${tabsHtml}</div>
          ${tabBody}
          ${renderModal()}
        `;

        bindEvents();
      }

      function bindEvents() {
        const aySelect = container.querySelector('#ajAySelect');
        if (aySelect) {
          aySelect.onchange = async () => {
            state.selectedAyId = aySelect.value;
            resetForSemesterChange();
            await loadSemesterScopedData();
          };
        }

        const refreshAllBtn = container.querySelector('#ajRefreshAllBtn');
        if (refreshAllBtn) {
          refreshAllBtn.onclick = async () => {
            await initLoad(true);
          };
        }

        container.querySelectorAll('[data-aj-tab]').forEach(btn => {
          btn.onclick = async () => {
            const nextTab = btn.dataset.ajTab;
            state.activeTab = nextTab;
            if (nextTab === 'jurnal-form' && !state.jf.editingJournalId && (isGuru || isServer) && !state.jf.schedulesLoading && isValidIsoDate(state.jf.tanggal) && state.jf.tanggal <= todayJakarta()) {
              await loadTeacherSchedulesOnDate();
              return;
            }
            if (nextTab === 'jurnal-list' && state.jl.items.length === 0 && !state.jl.loading) {
              await loadJournals();
              return;
            }
            if (nextTab === 'bk') {
              if (!state.bk.classId && state.absensiClasses.length === 1) {
                state.bk.classId = state.absensiClasses[0].class_id;
                await loadBkStudents();
              }
              if (state.bk.histItems.length === 0 && !state.bk.histLoading) {
                await loadBkHistory();
                return;
              }
            }
            if (nextTab === 'rekap' && !state.rk.classId && state.absensiClasses.length === 1) {
              state.rk.classId = state.absensiClasses[0].class_id;
            }
            if (nextTab === 'periode' && !state.sp.academicYearId) {
              selectPeriodForForm(state.selectedAyId);
            }
            render();
          };
        });

        // Confirmation modal events
        if (state.confirmModal) {
          const cancelBtn = container.querySelector('#ajConfirmCancel');
          const okBtn = container.querySelector('#ajConfirmOk');
          if (cancelBtn) {
            cancelBtn.onclick = () => {
              state.confirmModal = null;
              render();
            };
          }
          if (okBtn) {
            okBtn.onclick = async () => {
              const fn = state.confirmModal && state.confirmModal.onConfirm;
              if (!fn || state.confirmModal.busy) return;
              state.confirmModal.busy = true;
              state.confirmModal.error = '';
              render();
              try {
                await fn();
                state.confirmModal = null;
                render();
              } catch (err) {
                if (state.confirmModal) {
                  state.confirmModal.busy = false;
                  state.confirmModal.error = err.message || 'Gagal memproses permintaan.';
                  render();
                }
              }
            };
          }
        }

        // Bind Journal Form tab
        if (state.activeTab === 'jurnal-form') {
          bindJournalFormEvents();
        }
        // Bind Journal List tab
        if (state.activeTab === 'jurnal-list') {
          bindJournalListEvents();
        }
        // Bind BK tab
        if (state.activeTab === 'bk') {
          bindBkEvents();
        }
        // Bind Recap tab
        if (state.activeTab === 'rekap') {
          bindRecapEvents();
        }
        // Bind Semester Period tab
        if (state.activeTab === 'periode') {
          bindPeriodEvents();
        }
      }

      function bindJournalFormEvents() {
        const jf = state.jf;
        const asgEl = container.querySelector('#ajJfAsg');
        const jmEl = container.querySelector('#ajJfJamMulai');
        const jsEl = container.querySelector('#ajJfJamSelesai');
        const matEl = container.querySelector('#ajJfMateri');
        const matCountEl = container.querySelector('#ajJfMateriCount');
        const catEl = container.querySelector('#ajJfCatatan');
        const form = container.querySelector('#ajJournalForm');
        const allHadirBtn = container.querySelector('#ajJfAllHadirBtn');
        const cancelEditBtn = container.querySelector('#ajJfCancelEditBtn');
        const reloadSchBtn = container.querySelector('#ajJfReloadSchBtn');
        const manualBtn = container.querySelector('#ajJfManualBtn');

        const clearSelectedScheduleDom = () => {
          jf.selectedScheduleId = '';
          jf.manualMode = true;
          container.querySelectorAll('[data-jf-sch-id]').forEach(el => {
            el.classList.remove('active');
            el.setAttribute('aria-pressed', 'false');
          });
        };

        bindDateField('ajJfTanggal', {
          maxIso: today,
          required: true,
          getIso: () => jf.tanggal,
          setIso: (v) => { jf.tanggal = v; },
          onValidChange: async (newIso) => {
            if (!newIso) return;
            if (!jf.editingJournalId) {
              jf.selectedScheduleId = '';
              jf.schedulesPayload = null;
            }
            const tasks = [];
            if (!jf.editingJournalId) {
              tasks.push(loadTeacherSchedulesOnDate());
            }
            if (jf.classId && jf.tanggal) {
              tasks.push(loadJournalStudents(true));
            }
            if (tasks.length) {
              await Promise.all(tasks);
            } else {
              render();
            }
          }
        });

        if (reloadSchBtn) {
          reloadSchBtn.onclick = async () => {
            const check = syncAndValidateDate('ajJfTanggal', {
              maxIso: today,
              required: true,
              setIso: (v) => { jf.tanggal = v; }
            });
            if (!check.ok) return;
            await loadTeacherSchedulesOnDate();
          };
        }

        if (manualBtn) {
          manualBtn.onclick = () => {
            clearSelectedScheduleDom();
            if (asgEl && !asgEl.disabled) asgEl.focus();
            else render();
          };
        }

        container.querySelectorAll('[data-jf-sch-id]').forEach(btn => {
          btn.onclick = async () => {
            const schId = btn.dataset.jfSchId;
            const list = (jf.schedulesPayload && Array.isArray(jf.schedulesPayload.schedules))
              ? jf.schedulesPayload.schedules
              : [];
            const s = list.find(x => String(x.schedule_id) === String(schId));
            if (!s || s.has_journal === true) return;
            if (s.assignment_is_active === false) {
              jf.alert = { type: 'err', message: 'Pembagian mengajar pada jadwal ini sudah nonaktif. Silakan pilih manual jika mengajar jam pengganti.' };
              render();
              return;
            }
            if (s.academic_year_id && state.selectedAyId && String(s.academic_year_id) !== String(state.selectedAyId)) {
              jf.alert = { type: 'err', message: 'Jadwal ini berada pada semester yang berbeda dari pilihan Semester di atas. Silakan sesuaikan Semester terlebih dahulu.' };
              render();
              return;
            }
            const found = state.teacherAssignments.find(a => String(a.assignment_id) === String(s.assignment_id));
            if (!found) {
              jf.alert = { type: 'err', message: 'Pembagian mengajar untuk jadwal ini tidak ditemukan pada daftar Anda semester ini. Anda tetap dapat menggunakan input manual.' };
              render();
              return;
            }
            jf.selectedScheduleId = s.schedule_id;
            jf.assignmentId = s.assignment_id;
            jf.classId = s.class_id || found.class_id;
            jf.jamMulai = Number(s.jam_mulai);
            jf.jamSelesai = Number(s.jam_selesai);
            jf.manualMode = false;
            jf.alert = null;
            await loadJournalStudents(false);
          };
        });

        if (asgEl) {
          asgEl.onchange = async () => {
            jf.assignmentId = asgEl.value;
            jf.selectedScheduleId = '';
            jf.manualMode = true;
            const found = state.teacherAssignments.find(a => String(a.assignment_id) === String(jf.assignmentId));
            jf.classId = found ? found.class_id : '';
            jf.students = [];
            jf.studentsError = '';
            jf.alert = null;
            if (jf.assignmentId && jf.classId && jf.tanggal && isValidIsoDate(jf.tanggal)) {
              await loadJournalStudents(false);
            } else {
              render();
            }
          };
        }
        if (jmEl) {
          jmEl.oninput = () => {
            jf.jamMulai = jmEl.value;
            if (!jf.editingJournalId) clearSelectedScheduleDom();
          };
        }
        if (jsEl) {
          jsEl.oninput = () => {
            jf.jamSelesai = jsEl.value;
            if (!jf.editingJournalId) clearSelectedScheduleDom();
          };
        }
        if (matEl) {
          matEl.oninput = () => {
            jf.materi = matEl.value;
            if (matCountEl) matCountEl.textContent = `${jf.materi.length}/${MAX_TEXT_LENGTH}`;
          };
        }
        if (catEl) catEl.oninput = () => { jf.catatan = catEl.value; };

        if (cancelEditBtn) {
          cancelEditBtn.onclick = async () => {
            resetJournalFormToCreate();
            clearDateError('ajJfTanggal');
            const tasks = [loadTeacherSchedulesOnDate()];
            if (jf.assignmentId && jf.classId && jf.tanggal && isValidIsoDate(jf.tanggal)) {
              tasks.push(loadJournalStudents(false));
            }
            await Promise.all(tasks);
          };
        }

        if (allHadirBtn) {
          allHadirBtn.onclick = () => {
            for (const st of jf.students) st.status = 'Hadir';
            render();
          };
        }

        container.querySelectorAll('[data-jf-st-idx]').forEach(btn => {
          btn.onclick = () => {
            const idx = Number(btn.dataset.jfStIdx);
            const nextStatus = btn.dataset.jfStatus;
            if (!jf.students[idx]) return;
            jf.students[idx].status = nextStatus;
            jf.students[idx].status_manual = true;
            const group = btn.parentElement;
            if (group) {
              group.querySelectorAll('.aj-st-btn').forEach(b => {
                const isAct = b === btn;
                b.classList.toggle('active', isAct);
                b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
              });
            }
            updateSummaryDom(jf.students, 'ajJfSum');
          };
        });

        container.querySelectorAll('[data-jf-ket-idx]').forEach(inp => {
          inp.oninput = () => {
            const idx = Number(inp.dataset.jfKetIdx);
            if (jf.students[idx]) {
              jf.students[idx].keterangan = inp.value;
              jf.students[idx].ket_manual = true;
            }
          };
        });

        if (form) {
          form.onsubmit = async (ev) => {
            ev.preventDefault();
            if (jf.saving) return;
            jf.alert = null;

            const tglCheck = syncAndValidateDate('ajJfTanggal', {
              maxIso: todayJakarta(),
              required: true,
              setIso: (v) => { jf.tanggal = v; }
            });
            if (!tglCheck.ok) {
              jf.alert = { type: 'err', message: tglCheck.error };
              render();
              return;
            }

            const isEditing = !!jf.editingJournalId;
            if (!jf.tanggal || !isValidIsoDate(jf.tanggal)) {
              jf.alert = { type: 'err', message: 'Tanggal wajib diisi dengan format DD-MM-YYYY.' };
              render();
              return;
            }
            if (jf.tanggal > todayJakarta()) {
              jf.alert = { type: 'err', message: `Tanggal tidak boleh di masa depan (hari ini: ${formatDateID(todayJakarta())}).` };
              render();
              return;
            }
            if (!isEditing && !jf.assignmentId) {
              jf.alert = { type: 'err', message: 'Kelas dan mata pelajaran wajib dipilih.' };
              render();
              return;
            }
            const jamMulai = Number(jf.jamMulai);
            const jamSelesai = Number(jf.jamSelesai);
            if (!Number.isInteger(jamMulai) || !Number.isInteger(jamSelesai) || jamMulai < 1 || jamSelesai > 20 || jamSelesai < jamMulai) {
              jf.alert = { type: 'err', message: 'Jam ke harus bilangan bulat 1–20 dan jam selesai >= jam mulai.' };
              render();
              return;
            }
            const materi = String(jf.materi || '').trim();
            if (!materi) {
              jf.alert = { type: 'err', message: 'Materi pembelajaran wajib diisi.' };
              render();
              return;
            }
            if (materi.length > MAX_TEXT_LENGTH) {
              jf.alert = { type: 'err', message: `Materi maksimal ${MAX_TEXT_LENGTH} karakter.` };
              render();
              return;
            }
            if (!isEditing && jf.students.length === 0) {
              jf.alert = { type: 'err', message: 'Daftar absensi siswa wajib tersedia sebelum menyimpan jurnal baru.' };
              render();
              return;
            }

            const payload = {
              journal_id: isEditing ? jf.editingJournalId : null,
              assignment_id: isEditing ? null : jf.assignmentId,
              tanggal: jf.tanggal,
              jam_mulai: jamMulai,
              jam_selesai: jamSelesai,
              materi,
              catatan: String(jf.catatan || '').trim() || null,
              attendances: jf.students.map(st => ({
                student_id: st.student_id,
                status: st.status || 'Hadir',
                keterangan: String(st.keterangan || '').trim() || null
              }))
            };

            jf.saving = true;
            render();
            try {
              await callApi('save_journal', payload);
              jf.saving = false;
              const successMsg = isEditing
                ? 'Perubahan jurnal & absensi berhasil disimpan.'
                : 'Jurnal & absensi siswa berhasil disimpan.';
              resetJournalFormToCreate();
              jf.alert = { type: 'ok', message: successMsg };
              state.jl.items = [];
              state.rk.data = null;
              const refreshTasks = [loadTeacherSchedulesOnDate()];
              if (jf.assignmentId && jf.classId && jf.tanggal) {
                refreshTasks.push(loadJournalStudents(false));
              }
              await Promise.all(refreshTasks);
            } catch (err) {
              jf.saving = false;
              jf.alert = { type: 'err', message: err.message || 'Gagal menyimpan jurnal.' };
              render();
            }
          };
        }
      }

      function bindJournalListEvents() {
        const jl = state.jl;
        const form = container.querySelector('#ajJlFilterForm');
        const clsEl = container.querySelector('#ajJlClass');
        const asgEl = container.querySelector('#ajJlAsg');
        const incEl = container.querySelector('#ajJlIncInactive');

        if (clsEl) clsEl.onchange = () => { jl.classId = clsEl.value; };
        if (asgEl) asgEl.onchange = () => { jl.assignmentId = asgEl.value; };
        bindDateField('ajJlMulai', { getIso: () => jl.tanggalMulai, setIso: (v) => { jl.tanggalMulai = v; } });
        bindDateField('ajJlSelesai', { getIso: () => jl.tanggalSelesai, setIso: (v) => { jl.tanggalSelesai = v; } });
        if (incEl) incEl.onchange = () => { jl.includeInactive = !!incEl.checked; };

        if (form) {
          form.onsubmit = async (ev) => {
            ev.preventDefault();
            const c1 = syncAndValidateDate('ajJlMulai', { setIso: (v) => { jl.tanggalMulai = v; } });
            const c2 = syncAndValidateDate('ajJlSelesai', { setIso: (v) => { jl.tanggalSelesai = v; } });
            if (!c1.ok || !c2.ok) {
              jl.alert = { type: 'err', message: !c1.ok ? c1.error : c2.error };
              render();
              return;
            }
            if (jl.tanggalMulai && jl.tanggalSelesai && jl.tanggalSelesai < jl.tanggalMulai) {
              jl.alert = { type: 'err', message: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' };
              render();
              return;
            }
            jl.alert = null;
            await loadJournals();
          };
        }

        container.querySelectorAll('[data-jl-toggle]').forEach(btn => {
          btn.onclick = () => {
            const id = btn.dataset.jlToggle;
            jl.expandedId = jl.expandedId === id ? '' : id;
            render();
          };
        });

        container.querySelectorAll('[data-jl-edit]').forEach(btn => {
          btn.onclick = async () => {
            const id = btn.dataset.jlEdit;
            const j = jl.items.find(x => String(x.journal_id) === String(id));
            if (!j) return;
            await openJournalEdit(j);
          };
        });

        container.querySelectorAll('[data-jl-cancel]').forEach(btn => {
          btn.onclick = () => {
            const id = btn.dataset.jlCancel;
            const j = jl.items.find(x => String(x.journal_id) === String(id));
            if (!j) return;
            openConfirm(
              'Batalkan Jurnal Mengajar?',
              `Jurnal ${j.nama_kelas} — ${j.subject_nama} tanggal ${formatDateID(j.tanggal)} (Jam ${j.jam_mulai}–${j.jam_selesai}) beserta absensinya akan ditandai dibatalkan dan tidak dapat diubah lagi.`,
              'Ya, Batalkan Jurnal',
              async () => {
                await callApi('cancel_journal', { journal_id: j.journal_id });
                jl.alert = { type: 'ok', message: 'Jurnal berhasil dibatalkan.' };
                state.rk.data = null;
                await loadJournals();
              }
            );
          };
        });
      }

      function bindBkEvents() {
        const bk = state.bk;
        const clsEl = container.querySelector('#ajBkClass');
        const allHadirBtn = container.querySelector('#ajBkAllHadirBtn');
        const form = container.querySelector('#ajBkForm');

        bindDateField('ajBkTanggal', {
          maxIso: today,
          required: true,
          getIso: () => bk.tanggal,
          setIso: (v) => { bk.tanggal = v; },
          onValidChange: async () => {
            bk.alert = null;
            if (bk.classId && bk.tanggal && isValidIsoDate(bk.tanggal)) {
              await loadBkStudents();
            } else {
              render();
            }
          }
        });
        if (clsEl) {
          clsEl.onchange = async () => {
            bk.classId = clsEl.value;
            bk.alert = null;
            if (bk.classId && bk.tanggal && isValidIsoDate(bk.tanggal)) {
              await loadBkStudents();
            } else {
              bk.students = [];
              render();
            }
          };
        }
        if (allHadirBtn) {
          allHadirBtn.onclick = () => {
            for (const st of bk.students) st.status = 'Hadir';
            render();
          };
        }

        container.querySelectorAll('[data-bk-st-idx]').forEach(btn => {
          btn.onclick = () => {
            const idx = Number(btn.dataset.bkStIdx);
            const nextStatus = btn.dataset.bkStatus;
            if (!bk.students[idx]) return;
            bk.students[idx].status = nextStatus;
            const group = btn.parentElement;
            if (group) {
              group.querySelectorAll('.aj-st-btn').forEach(b => {
                const isAct = b === btn;
                b.classList.toggle('active', isAct);
                b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
              });
            }
            updateSummaryDom(bk.students, 'ajBkSum');
          };
        });

        container.querySelectorAll('[data-bk-ket-idx]').forEach(inp => {
          inp.oninput = () => {
            const idx = Number(inp.dataset.bkKetIdx);
            if (bk.students[idx]) bk.students[idx].keterangan = inp.value;
          };
        });

        if (form) {
          form.onsubmit = async (ev) => {
            ev.preventDefault();
            if (bk.saving) return;
            bk.alert = null;
            const tglCheck = syncAndValidateDate('ajBkTanggal', {
              maxIso: todayJakarta(),
              required: true,
              setIso: (v) => { bk.tanggal = v; }
            });
            if (!tglCheck.ok) {
              bk.alert = { type: 'err', message: tglCheck.error };
              render();
              return;
            }
            if (!bk.classId || !bk.tanggal) {
              bk.alert = { type: 'err', message: 'Kelas dan tanggal wajib dipilih.' };
              render();
              return;
            }
            if (bk.tanggal > todayJakarta()) {
              bk.alert = { type: 'err', message: `Tanggal tidak boleh di masa depan (hari ini: ${formatDateID(todayJakarta())}).` };
              render();
              return;
            }
            if (bk.students.length === 0) {
              bk.alert = { type: 'err', message: 'Daftar siswa kosong.' };
              render();
              return;
            }

            bk.saving = true;
            render();
            try {
              const res = await callApi('save_bk_attendances', {
                academic_year_id: state.selectedAyId,
                class_id: bk.classId,
                tanggal: bk.tanggal,
                attendances: bk.students.map(st => ({
                  student_id: st.student_id,
                  status: st.status || 'Hadir',
                  keterangan: String(st.keterangan || '').trim() || null
                }))
              });
              bk.saving = false;
              bk.alert = {
                type: 'ok',
                message: `Absensi harian BK tersimpan (${res && res.saved_count ? res.saved_count : bk.students.length} siswa).`
              };
              state.rk.data = null;
              await loadBkStudents();
              await loadBkHistory();
            } catch (err) {
              bk.saving = false;
              bk.alert = { type: 'err', message: err.message || 'Gagal menyimpan absensi BK.' };
              render();
            }
          };
        }

        // History filter & cancel
        const hForm = container.querySelector('#ajBkHistForm');
        const hCls = container.querySelector('#ajBkHistClass');
        const hInc = container.querySelector('#ajBkHistIncInactive');

        if (hCls) hCls.onchange = () => { bk.histClassId = hCls.value; };
        bindDateField('ajBkHistMulai', { getIso: () => bk.histMulai, setIso: (v) => { bk.histMulai = v; } });
        bindDateField('ajBkHistSelesai', { getIso: () => bk.histSelesai, setIso: (v) => { bk.histSelesai = v; } });
        if (hInc) hInc.onchange = () => { bk.histIncludeInactive = !!hInc.checked; };
        if (hForm) {
          hForm.onsubmit = async (ev) => {
            ev.preventDefault();
            const c1 = syncAndValidateDate('ajBkHistMulai', { setIso: (v) => { bk.histMulai = v; } });
            const c2 = syncAndValidateDate('ajBkHistSelesai', { setIso: (v) => { bk.histSelesai = v; } });
            if (!c1.ok || !c2.ok) {
              bk.histError = !c1.ok ? c1.error : c2.error;
              render();
              return;
            }
            if (bk.histMulai && bk.histSelesai && bk.histSelesai < bk.histMulai) {
              bk.histError = 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.';
              render();
              return;
            }
            await loadBkHistory();
          };
        }

        container.querySelectorAll('[data-bk-cancel]').forEach(btn => {
          btn.onclick = () => {
            const id = btn.dataset.bkCancel;
            const label = btn.dataset.bkCancelLabel || id;
            openConfirm(
              'Batalkan Absensi BK?',
              `Catatan absensi harian BK untuk ${label} akan ditandai dibatalkan (tidak dihapus permanen).`,
              'Ya, Batalkan',
              async () => {
                await callApi('cancel_bk_attendance', { bk_attendance_id: id });
                bk.alert = { type: 'ok', message: 'Catatan absensi BK berhasil dibatalkan.' };
                state.rk.data = null;
                await loadBkHistory();
                if (bk.classId && bk.tanggal) await loadBkStudents();
              }
            );
          };
        });
      }

      function bindRecapEvents() {
        const rk = state.rk;
        const form = container.querySelector('#ajRkForm');
        const clsEl = container.querySelector('#ajRkClass');
        const subEl = container.querySelector('#ajRkSubjectFilter');

        if (clsEl) clsEl.onchange = () => { rk.classId = clsEl.value; };
        bindDateField('ajRkMulai', { required: true, getIso: () => rk.tanggalMulai, setIso: (v) => { rk.tanggalMulai = v; } });
        bindDateField('ajRkSelesai', { required: true, getIso: () => rk.tanggalSelesai, setIso: (v) => { rk.tanggalSelesai = v; } });
        if (subEl) {
          subEl.onchange = () => {
            rk.subjectFilter = subEl.value;
            rk.expandedStudentId = '';
            render();
          };
        }
        if (form) {
          form.onsubmit = async (ev) => {
            ev.preventDefault();
            const c1 = syncAndValidateDate('ajRkMulai', { required: true, setIso: (v) => { rk.tanggalMulai = v; } });
            const c2 = syncAndValidateDate('ajRkSelesai', { required: true, setIso: (v) => { rk.tanggalSelesai = v; } });
            if (!c1.ok || !c2.ok) {
              rk.error = !c1.ok ? c1.error : c2.error;
              render();
              return;
            }
            await loadRecap();
          };
        }
        container.querySelectorAll('[data-rk-toggle]').forEach(btn => {
          btn.onclick = () => {
            const sid = btn.dataset.rkToggle;
            rk.expandedStudentId = rk.expandedStudentId === sid ? '' : sid;
            render();
          };
        });
      }

      function bindPeriodEvents() {
        const sp = state.sp;
        const ayEl = container.querySelector('#ajSpAy');
        const actEl = container.querySelector('#ajSpActive');
        const form = container.querySelector('#ajSpForm');

        if (ayEl) {
          ayEl.onchange = () => {
            selectPeriodForForm(ayEl.value);
            clearDateError('ajSpMulai');
            clearDateError('ajSpSelesai');
            sp.alert = null;
            render();
          };
        }
        bindDateField('ajSpMulai', { required: true, getIso: () => sp.tanggalMulai, setIso: (v) => { sp.tanggalMulai = v; } });
        bindDateField('ajSpSelesai', { required: true, getIso: () => sp.tanggalSelesai, setIso: (v) => { sp.tanggalSelesai = v; } });
        if (actEl) actEl.onchange = () => { sp.isActive = !!actEl.checked; };

        container.querySelectorAll('[data-sp-pick]').forEach(btn => {
          btn.onclick = () => {
            selectPeriodForForm(btn.dataset.spPick);
            clearDateError('ajSpMulai');
            clearDateError('ajSpSelesai');
            sp.alert = null;
            render();
          };
        });

        if (form) {
          form.onsubmit = async (ev) => {
            ev.preventDefault();
            if (sp.saving) return;
            sp.alert = null;
            const c1 = syncAndValidateDate('ajSpMulai', { required: true, setIso: (v) => { sp.tanggalMulai = v; } });
            const c2 = syncAndValidateDate('ajSpSelesai', { required: true, setIso: (v) => { sp.tanggalSelesai = v; } });
            if (!c1.ok || !c2.ok) {
              sp.alert = { type: 'err', message: !c1.ok ? c1.error : c2.error };
              render();
              return;
            }
            if (!sp.academicYearId || !sp.tanggalMulai || !sp.tanggalSelesai) {
              sp.alert = { type: 'err', message: 'Semester, tanggal mulai, dan tanggal selesai wajib diisi.' };
              render();
              return;
            }
            if (sp.tanggalSelesai < sp.tanggalMulai) {
              sp.alert = { type: 'err', message: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' };
              render();
              return;
            }
            sp.saving = true;
            render();
            try {
              await callApi('save_semester_period', {
                academic_year_id: sp.academicYearId,
                tanggal_mulai: sp.tanggalMulai,
                tanggal_selesai: sp.tanggalSelesai,
                is_active: Boolean(sp.isActive)
              });
              sp.saving = false;
              sp.alert = { type: 'ok', message: 'Periode semester berhasil disimpan.' };
              const periods = await callApi('get_semester_periods', {});
              state.periods = Array.isArray(periods) ? periods : [];
              selectPeriodForForm(sp.academicYearId);
              render();
            } catch (err) {
              sp.saving = false;
              sp.alert = { type: 'err', message: err.message || 'Gagal menyimpan periode semester.' };
              render();
            }
          };
        }
      }

      function resetJournalFormToCreate() {
        const jf = state.jf;
        jf.editingJournalId = '';
        jf.editingMeta = null;
        jf.selectedScheduleId = '';
        jf.manualMode = false;
        jf.jamMulai = 1;
        jf.jamSelesai = 2;
        jf.materi = '';
        jf.catatan = '';
        jf.students = [];
        jf.studentsError = '';
        if (state.teacherAssignments.length === 1) {
          jf.assignmentId = state.teacherAssignments[0].assignment_id;
          jf.classId = state.teacherAssignments[0].class_id;
        } else {
          jf.assignmentId = '';
          jf.classId = '';
        }
      }

      function resetForSemesterChange() {
        state.absensiClasses = [];
        state.teacherAssignments = [];
        state.jf.editingJournalId = '';
        state.jf.editingMeta = null;
        state.jf.selectedScheduleId = '';
        state.jf.manualMode = false;
        state.jf.schedulesPayload = null;
        state.jf.schedulesError = '';
        state.jf.assignmentId = '';
        state.jf.classId = '';
        state.jf.students = [];
        state.jf.alert = null;
        state.jl.classId = '';
        state.jl.assignmentId = '';
        state.jl.items = [];
        state.jl.alert = null;
        state.jl.expandedId = '';
        state.bk.classId = '';
        state.bk.students = [];
        state.bk.alert = null;
        state.bk.histClassId = '';
        state.bk.histItems = [];
        state.rk.classId = '';
        state.rk.data = null;
        state.rk.subjectFilter = '';
        state.rk.expandedStudentId = '';
      }

      function selectPeriodForForm(ayId) {
        const p = state.periods.find(x => String(x.academic_year_id) === String(ayId));
        state.sp.academicYearId = ayId || '';
        state.sp.tanggalMulai = p && p.tanggal_mulai ? String(p.tanggal_mulai).slice(0, 10) : '';
        state.sp.tanggalSelesai = p && p.tanggal_selesai ? String(p.tanggal_selesai).slice(0, 10) : '';
        state.sp.isActive = p && p.period_id ? p.is_active !== false : true;
      }

      async function openJournalEdit(journal) {
        const jf = state.jf;
        jf.editingJournalId = journal.journal_id;
        jf.selectedScheduleId = '';
        jf.manualMode = false;
        clearDateError('ajJfTanggal');
        jf.editingMeta = {
          nama_kelas: journal.nama_kelas,
          subject_nama: journal.subject_nama,
          teacher_name: journal.teacher_name,
          academic_year_id: journal.academic_year_id
        };
        jf.assignmentId = journal.assignment_id;
        jf.classId = journal.class_id;
        jf.tanggal = String(journal.tanggal).slice(0, 10);
        jf.jamMulai = Number(journal.jam_mulai);
        jf.jamSelesai = Number(journal.jam_selesai);
        jf.materi = journal.materi || '';
        jf.catatan = journal.catatan || '';
        jf.alert = null;

        const existingMap = new Map();
        for (const a of (Array.isArray(journal.attendances) ? journal.attendances : [])) {
          existingMap.set(a.student_id, a);
        }

        state.activeTab = 'jurnal-form';
        jf.studentsLoading = true;
        jf.studentsError = '';
        render();

        try {
          const fresh = await callApi('get_class_students_with_bk', {
            class_id: journal.class_id,
            academic_year_id: journal.academic_year_id,
            tanggal: jf.tanggal
          });
          const freshArr = Array.isArray(fresh) ? fresh : [];
          const seen = new Set();
          const merged = [];

          for (const st of freshArr) {
            seen.add(st.student_id);
            const prev = existingMap.get(st.student_id);
            merged.push({
              student_id: st.student_id,
              nis: st.nis,
              nama: st.nama,
              status: prev ? prev.status : defaultStatusFromBk(st.bk_status),
              keterangan: prev ? (prev.keterangan || '') : '',
              status_manual: !!prev,
              ket_manual: !!prev,
              bk_status: st.bk_status || null,
              bk_keterangan: st.bk_keterangan || null,
              is_existing_only: false
            });
          }

          // Keep previously recorded students even if moved/inactive
          for (const [sid, prev] of existingMap.entries()) {
            if (!seen.has(sid)) {
              merged.push({
                student_id: sid,
                nis: prev.nis || '',
                nama: prev.nama || sid,
                status: prev.status || 'Hadir',
                keterangan: prev.keterangan || '',
                status_manual: true,
                ket_manual: true,
                bk_status: null,
                bk_keterangan: null,
                is_existing_only: true
              });
            }
          }

          merged.sort((a, b) => String(a.nama).localeCompare(String(b.nama)));
          jf.students = merged;
        } catch (_) {
          // Fallback strictly to existing recorded attendances
          jf.students = Array.from(existingMap.values()).map(prev => ({
            student_id: prev.student_id,
            nis: prev.nis || '',
            nama: prev.nama || prev.student_id,
            status: prev.status || 'Hadir',
            keterangan: prev.keterangan || '',
            status_manual: true,
            ket_manual: true,
            bk_status: null,
            bk_keterangan: null,
            is_existing_only: false
          }));
        } finally {
          jf.studentsLoading = false;
          render();
        }
      }

      async function loadTeacherSchedulesOnDate() {
        const jf = state.jf;
        if (jf.editingJournalId) return;
        if (!jf.tanggal || !isValidIsoDate(jf.tanggal) || jf.tanggal > todayJakarta()) {
          jf.schedulesPayload = null;
          jf.schedulesError = '';
          jf.selectedScheduleId = '';
          jf.schedulesLoading = false;
          render();
          return;
        }
        const reqSeq = ++jf.schedulesSeq;
        jf.schedulesLoading = true;
        jf.schedulesError = '';
        render();
        try {
          const data = await callApi('get_teacher_schedule_on_date', {
            tanggal: jf.tanggal,
            teacher_user_id: session.user_id || null
          });
          if (!isAlive() || reqSeq !== jf.schedulesSeq) return;
          jf.schedulesPayload = data || null;
          const list = (data && Array.isArray(data.schedules)) ? data.schedules : [];
          if (jf.selectedScheduleId) {
            const stillOpen = list.some(s => String(s.schedule_id) === String(jf.selectedScheduleId) && s.has_journal !== true);
            if (!stillOpen) jf.selectedScheduleId = '';
          }
        } catch (err) {
          if (!isAlive() || reqSeq !== jf.schedulesSeq) return;
          jf.schedulesPayload = null;
          jf.schedulesError = (err && err.message) ? err.message : 'Gagal memuat jadwal.';
          jf.selectedScheduleId = '';
        } finally {
          if (isAlive() && reqSeq === jf.schedulesSeq) {
            jf.schedulesLoading = false;
            render();
          }
        }
      }

      async function loadJournalStudents(preserveTyped) {
        const jf = state.jf;
        if (!jf.classId || !jf.tanggal) return;
        const ayId = (jf.editingMeta && jf.editingMeta.academic_year_id) || state.selectedAyId;
        if (!ayId) return;

        const prevMap = new Map();
        if (preserveTyped) {
          for (const st of jf.students) {
            prevMap.set(st.student_id, {
              status: st.status,
              keterangan: st.keterangan,
              status_manual: !!st.status_manual,
              ket_manual: !!st.ket_manual,
              is_existing_only: st.is_existing_only,
              nis: st.nis,
              nama: st.nama
            });
          }
        }

        jf.studentsLoading = true;
        jf.studentsError = '';
        render();

        try {
          const rows = await callApi('get_class_students_with_bk', {
            class_id: jf.classId,
            academic_year_id: ayId,
            tanggal: jf.tanggal
          });
          const list = Array.isArray(rows) ? rows : [];
          const seen = new Set();
          const next = list.map(st => {
            seen.add(st.student_id);
            const prev = prevMap.get(st.student_id);
            const keepStatus = !!(prev && prev.status_manual);
            const keepKet = !!(prev && prev.ket_manual);
            return {
              student_id: st.student_id,
              nis: st.nis,
              nama: st.nama,
              status: keepStatus ? prev.status : defaultStatusFromBk(st.bk_status),
              keterangan: keepKet ? prev.keterangan : '',
              status_manual: keepStatus,
              ket_manual: keepKet,
              bk_status: st.bk_status || null,
              bk_keterangan: st.bk_keterangan || null,
              is_existing_only: false
            };
          });
          if (preserveTyped && jf.editingJournalId) {
            for (const [sid, prev] of prevMap.entries()) {
              if (!seen.has(sid) && prev.is_existing_only) {
                next.push({
                  student_id: sid,
                  nis: prev.nis,
                  nama: prev.nama,
                  status: prev.status,
                  keterangan: prev.keterangan,
                  status_manual: prev.status_manual,
                  ket_manual: prev.ket_manual,
                  bk_status: null,
                  bk_keterangan: null,
                  is_existing_only: true
                });
              }
            }
          }
          next.sort((a, b) => String(a.nama).localeCompare(String(b.nama)));
          jf.students = next;
        } catch (err) {
          jf.studentsError = err.message || 'Gagal memuat daftar siswa.';
        } finally {
          jf.studentsLoading = false;
          render();
        }
      }

      async function loadJournals() {
        const jl = state.jl;
        jl.loading = true;
        jl.error = '';
        render();
        try {
          const rows = await callApi('get_journals', {
            academic_year_id: state.selectedAyId || null,
            class_id: jl.classId || null,
            assignment_id: jl.assignmentId || null,
            tanggal_mulai: jl.tanggalMulai || null,
            tanggal_selesai: jl.tanggalSelesai || null,
            include_inactive: Boolean(jl.includeInactive)
          });
          jl.items = Array.isArray(rows) ? rows : [];
        } catch (err) {
          jl.error = err.message || 'Gagal memuat riwayat jurnal.';
        } finally {
          jl.loading = false;
          render();
        }
      }

      async function loadBkStudents() {
        const bk = state.bk;
        if (!bk.classId || !bk.tanggal || !state.selectedAyId) return;
        bk.studentsLoading = true;
        bk.studentsError = '';
        render();
        try {
          const rows = await callApi('get_class_students_with_bk', {
            class_id: bk.classId,
            academic_year_id: state.selectedAyId,
            tanggal: bk.tanggal
          });
          bk.students = (Array.isArray(rows) ? rows : []).map(st => ({
            student_id: st.student_id,
            nis: st.nis,
            nama: st.nama,
            status: st.bk_status || 'Hadir',
            keterangan: st.bk_keterangan || '',
            bk_attendance_id: st.bk_attendance_id || null
          }));
        } catch (err) {
          bk.studentsError = err.message || 'Gagal memuat siswa.';
        } finally {
          bk.studentsLoading = false;
          render();
        }
      }

      async function loadBkHistory() {
        const bk = state.bk;
        bk.histLoading = true;
        bk.histError = '';
        render();
        try {
          const rows = await callApi('get_bk_attendances', {
            class_id: bk.histClassId || null,
            tanggal_mulai: bk.histMulai || null,
            tanggal_selesai: bk.histSelesai || null,
            include_inactive: Boolean(bk.histIncludeInactive)
          });
          bk.histItems = Array.isArray(rows) ? rows : [];
        } catch (err) {
          bk.histError = err.message || 'Gagal memuat riwayat absensi BK.';
        } finally {
          bk.histLoading = false;
          render();
        }
      }

      async function loadRecap() {
        const rk = state.rk;
        if (!rk.classId || !rk.tanggalMulai || !rk.tanggalSelesai || !state.selectedAyId) {
          rk.error = 'Kelas dan rentang tanggal wajib diisi.';
          render();
          return;
        }
        if (rk.tanggalSelesai < rk.tanggalMulai) {
          rk.error = 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.';
          render();
          return;
        }
        rk.loading = true;
        rk.error = '';
        rk.expandedStudentId = '';
        render();
        try {
          const data = await callApi('get_attendance_recap', {
            academic_year_id: state.selectedAyId,
            class_id: rk.classId,
            tanggal_mulai: rk.tanggalMulai,
            tanggal_selesai: rk.tanggalSelesai
          });
          rk.data = data || null;
          rk.subjectFilter = '';
        } catch (err) {
          rk.error = err.message || 'Gagal memuat rekap absensi.';
          rk.data = null;
        } finally {
          rk.loading = false;
          render();
        }
      }

      async function loadSemesterScopedData() {
        const tasks = [];

        if (isServer || isBk || isWali) {
          state.classesLoading = true;
          state.classesError = '';
          tasks.push(
            callApi('get_absensi_classes', { academic_year_id: state.selectedAyId })
              .then(rows => { state.absensiClasses = Array.isArray(rows) ? rows : []; })
              .catch(err => { state.classesError = err.message || 'Gagal memuat kelas.'; })
              .finally(() => { state.classesLoading = false; })
          );
        }

        if (isGuru || isServer) {
          state.assignmentsLoading = true;
          state.assignmentsError = '';
          tasks.push(
            callApi('get_teacher_assignments', { academic_year_id: state.selectedAyId })
              .then(rows => { state.teacherAssignments = Array.isArray(rows) ? rows : []; })
              .catch(err => { state.assignmentsError = err.message || 'Gagal memuat pembagian mengajar.'; })
              .finally(() => { state.assignmentsLoading = false; })
          );
        }

        render();
        await Promise.all(tasks);
        if (!isAlive()) return;

        // Auto-select single teaching assignment for convenience
        if (state.teacherAssignments.length === 1 && !state.jf.assignmentId && !state.jf.editingJournalId) {
          state.jf.assignmentId = state.teacherAssignments[0].assignment_id;
          state.jf.classId = state.teacherAssignments[0].class_id;
        }

        if (state.activeTab === 'jurnal-form') {
          const initTasks = [];
          if (!state.jf.editingJournalId && (isGuru || isServer)) {
            initTasks.push(loadTeacherSchedulesOnDate());
          }
          if (state.jf.assignmentId && state.jf.classId && state.jf.tanggal && isValidIsoDate(state.jf.tanggal)) {
            initTasks.push(loadJournalStudents(false));
          }
          if (initTasks.length) {
            await Promise.all(initTasks);
            return;
          }
        }
        if (state.activeTab === 'jurnal-list') {
          await loadJournals();
          return;
        }
        if (state.activeTab === 'bk') {
          if (state.absensiClasses.length === 1 && !state.bk.classId) {
            state.bk.classId = state.absensiClasses[0].class_id;
            await loadBkStudents();
          }
          await loadBkHistory();
          return;
        }
        if (state.activeTab === 'rekap' && state.absensiClasses.length === 1 && !state.rk.classId) {
          state.rk.classId = state.absensiClasses[0].class_id;
        }
        if (isServer && !state.sp.academicYearId) {
          selectPeriodForForm(state.selectedAyId);
        }
        render();
      }

      async function initLoad(preserveSelection = false) {
        state.loadingInit = true;
        state.initError = '';
        render();
        try {
          const periods = await callApi('get_semester_periods', {});
          if (!isAlive()) return;
          state.periods = Array.isArray(periods) ? periods : [];
          if (state.periods.length > 0) {
            const existingMatch = preserveSelection && state.periods.some(p => String(p.academic_year_id) === String(state.selectedAyId));
            if (!existingMatch) {
              const active = state.periods.find(p => p.academic_year_is_active) || state.periods[0];
              state.selectedAyId = active.academic_year_id;
            }
            if (isServer) selectPeriodForForm(state.sp.academicYearId || state.selectedAyId);
          }
          state.loadingInit = false;
          if (state.periods.length > 0) {
            await loadSemesterScopedData();
          } else {
            render();
          }
        } catch (err) {
          state.loadingInit = false;
          state.initError = err.message || 'Gagal memuat periode semester.';
          render();
        }
      }

      await initLoad(false);
    }
  };
})();
