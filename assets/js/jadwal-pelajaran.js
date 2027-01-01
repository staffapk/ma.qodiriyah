(() => {
  'use strict';

  const DAY_NAMES = {
    1: 'Senin',
    2: 'Selasa',
    3: 'Rabu',
    4: 'Kamis',
    5: 'Jumat',
    6: 'Sabtu',
    7: 'Minggu'
  };

  const MAX_SHORT_TEXT_LENGTH = 500;
  const MAX_LABEL_LENGTH = 100;

  const READ_ROLES = [
    'SERVER',
    'WAKA_KURIKULUM',
    'KEPALA_SEKOLAH',
    'BK',
    'GURU_PIKET',
    'WALI_KELAS',
    'GURU_MAPEL'
  ];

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

  function hasAnyRole(session, roleCodes) {
    return roleCodes.some((r) => hasRole(session, r));
  }

  async function callApi(action, payload = {}) {
    if (!window.SP_API || typeof window.SP_API.call !== 'function') {
      throw new Error('SP_API tidak tersedia.');
    }
    return await window.SP_API.call(action, payload);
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

  function addDaysIso(iso, delta) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return todayJakarta();
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta));
    const y = dt.getUTCFullYear();
    const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${mo}-${d}`;
  }

  function isoDiffDays(startIso, endIso) {
    const [sy, sm, sd] = startIso.split('-').map(Number);
    const [ey, em, ed] = endIso.split('-').map(Number);
    return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000);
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
    if (w1 && w2) return `${jam} (${w1}–${w2})`;
    return jam;
  }

  function semesterLabel(ay) {
    if (!ay) return '-';
    const sem = Number(ay.semester) === 1 ? 'Ganjil' : (Number(ay.semester) === 2 ? 'Genap' : ay.semester);
    return `${ay.nama} — Sem. ${sem}${ay.is_active ? ' (Aktif)' : ''}`;
  }

  function optNull(val) {
    const s = String(val ?? '').trim();
    return s === '' ? null : s;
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

  function renderWarningBox(warningPayload) {
    if (!warningPayload) return '';
    const list = Array.isArray(warningPayload.warnings) ? warningPayload.warnings.filter(Boolean) : [];
    if (!list.length) return '';
    const summary = (warningPayload.jam_per_minggu !== null && warningPayload.jam_per_minggu !== undefined)
      ? `Total jam terjadwal: ${warningPayload.total_jam_minggu ?? '-'} jam/minggu (alokasi pembagian mengajar: ${warningPayload.jam_per_minggu} jam/minggu).`
      : '';
    return `
      <div class="jp-warning-box" role="status">
        <div class="jp-warning-title">Jadwal tersimpan dengan peringatan</div>
        ${summary ? `<div class="jp-warning-meta">${esc(summary)}</div>` : ''}
        <ul class="jp-warning-list">
          ${list.map((w) => `<li>${esc(w)}</li>`).join('')}
        </ul>
      </div>
    `;
  }

  function isValidIsoDate(val) {
    const s = String(val || '').trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  }

  const CALENDAR_SVG =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>' +
    '<line x1="16" y1="2" x2="16" y2="6"></line>' +
    '<line x1="8" y1="2" x2="8" y2="6"></line>' +
    '<line x1="3" y1="10" x2="21" y2="10"></line>' +
    '</svg>';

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

  function isValidHHMM(val) {
    const s = String(val || '').trim();
    const m = s.match(/^(\d{2}):(\d{2})$/);
    if (!m) return false;
    const h = Number(m[1]), mi = Number(m[2]);
    return h >= 0 && h <= 23 && mi >= 0 && mi <= 59;
  }

  let activeLoadSeq = 0;

  window.SP_JADWAL_PELAJARAN = {
    async load(container, session = {}) {
      if (!container) return;
      const mySeq = ++activeLoadSeq;
      const isAlive = () => mySeq === activeLoadSeq && container.isConnected;

      if (!hasAnyRole(session, READ_ROLES)) {
        container.innerHTML = `
          <div class="card">
            <h3>Jadwal Pelajaran</h3>
            ${renderAlert('err', 'Akses ditolak. Anda tidak memiliki izin untuk membuka modul Jadwal Pelajaran.')}
          </div>
        `;
        return;
      }

      const isServer = hasRole(session, 'SERVER');
      const isWaka = hasRole(session, 'WAKA_KURIKULUM');
      const isKepsek = hasRole(session, 'KEPALA_SEKOLAH');
      const isBk = hasRole(session, 'BK');
      const isPiket = hasRole(session, 'GURU_PIKET');
      const isWali = hasRole(session, 'WALI_KELAS');

      const canManageSchedules = isServer || isWaka;
      const canSeeAllSchool = isServer || isWaka || isKepsek || isBk || isPiket;
      const canUseClassFilter = canSeeAllSchool || isWali;
      const canSeeUnfilled = isServer || isWaka || isBk || isKepsek || isWali;

      const tabs = [
        { id: 'harian', label: 'Jadwal Harian' },
        { id: 'lihat', label: 'Lihat Jadwal' }
      ];
      if (canManageSchedules) tabs.push({ id: 'kelola', label: 'Kelola Jadwal' });
      if (canSeeUnfilled) tabs.push({ id: 'unfilled', label: 'Jurnal Belum Diisi' });
      if (isServer) tabs.push({ id: 'pengaturan', label: 'Pengaturan Jadwal' });

      const today = todayJakarta();

      const state = {
        activeTab: tabs[0].id,
        loadingInit: true,
        initError: '',
        semesters: [],
        selectedAyId: '',
        schoolDays: [],
        lessonPeriods: [],
        staffList: [],
        classes: [],
        assignments: [],
        classesLoadedForAy: '',
        assignmentsLoadedForAy: '',
        // Shared date validation tracking (DD-MM-YYYY inputs)
        dateErrors: {},
        dateRaw: {},
        // Feedback global per tab
        daily: {
          tanggal: today,
          teacherUserId: '',
          loading: false,
          error: '',
          data: null
        },
        list: {
          classId: '',
          teacherUserId: '',
          dayOfWeek: '',
          effectiveOn: '',
          includeInactive: false,
          loading: false,
          error: '',
          rows: [],
          notice: null,
          warning: null
        },
        form: {
          assignmentId: '',
          dayOfWeek: '',
          jamMulai: '',
          jamSelesai: '',
          berlakuMulai: today,
          berlakuSampai: '',
          saving: false,
          error: '',
          success: '',
          warning: null
        },
        unfilled: {
          tanggalMulai: addDaysIso(today, -6),
          tanggalSelesai: today,
          academicYearId: '',
          classId: '',
          loading: false,
          error: '',
          rows: null
        },
        settings: {
          subTab: 'days', // 'days' | 'holidays' | 'periods'
          daysSaving: false,
          daysError: '',
          daysSuccess: '',
          daysDraft: {},
          // Holidays
          holidaysFilterStart: '',
          holidaysFilterEnd: '',
          holidaysIncludeInactive: false,
          holidaysLoading: false,
          holidaysError: '',
          holidays: [],
          holidayForm: {
            holidayId: '',
            tanggalMulai: today,
            tanggalSelesai: '',
            keterangan: '',
            isActive: true,
            saving: false,
            error: '',
            success: ''
          },
          // Lesson periods
          periodsFilterDay: '',
          periodsIncludeInactive: false,
          periodsLoading: false,
          periodsError: '',
          periodsRows: [],
          periodForm: {
            lessonPeriodId: '',
            dayOfWeek: '1',
            isBreak: false,
            jamKe: '1',
            label: '',
            waktuMulai: '07:00',
            waktuSelesai: '07:45',
            isActive: true,
            saving: false,
            error: '',
            success: ''
          }
        },
        modal: null
      };

      function getSelectedSemester() {
        return state.semesters.find((s) => s.academic_year_id === state.selectedAyId) || null;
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

      function getActiveDays() {
        return state.schoolDays.filter((d) => d.is_active === true);
      }

      function getActiveLessonSlotsForDay(dow) {
        const num = Number(dow);
        if (!num) return [];
        return state.lessonPeriods
          .filter((lp) => lp.is_active === true && lp.is_break !== true && Number(lp.day_of_week) === num)
          .sort((a, b) => Number(a.jam_ke) - Number(b.jam_ke));
      }

      function getDefaultPeriodStart() {
        const ay = getSelectedSemester();
        if (ay && ay.tanggal_mulai && ay.tanggal_selesai) {
          if (today >= ay.tanggal_mulai && today <= ay.tanggal_selesai) return today;
          return ay.tanggal_mulai;
        }
        return today;
      }

      function syncDaysDraftFromServer() {
        const draft = {};
        for (let d = 1; d <= 7; d++) {
          const found = state.schoolDays.find((x) => Number(x.day_of_week) === d);
          draft[d] = Boolean(found && found.is_active === true);
        }
        state.settings.daysDraft = draft;
      }

      function syncFormDefaultDayAndJam() {
        const activeDays = getActiveDays();
        if (!activeDays.some((d) => String(d.day_of_week) === String(state.form.dayOfWeek))) {
          state.form.dayOfWeek = activeDays.length ? String(activeDays[0].day_of_week) : '';
        }
        const slots = getActiveLessonSlotsForDay(state.form.dayOfWeek);
        if (!slots.some((s) => String(s.jam_ke) === String(state.form.jamMulai))) {
          state.form.jamMulai = slots.length ? String(slots[0].jam_ke) : '';
        }
        if (!slots.some((s) => String(s.jam_ke) === String(state.form.jamSelesai)) || Number(state.form.jamSelesai) < Number(state.form.jamMulai)) {
          state.form.jamSelesai = state.form.jamMulai;
        }
      }

      async function loadBaseData() {
        state.loadingInit = true;
        state.initError = '';
        render();
        try {
          const [semesters, schoolDays, lessonPeriods, staffList] = await Promise.all([
            callApi('get_jadwal_semesters'),
            callApi('get_school_days'),
            callApi('get_lesson_periods', { day_of_week: null, include_inactive: false }),
            canSeeAllSchool ? callApi('list_staff').catch(() => []) : Promise.resolve([])
          ]);
          if (!isAlive()) return;
          state.semesters = Array.isArray(semesters) ? semesters : [];
          state.schoolDays = Array.isArray(schoolDays) ? schoolDays : [];
          state.lessonPeriods = Array.isArray(lessonPeriods) ? lessonPeriods : [];
          state.staffList = Array.isArray(staffList) ? staffList : [];

          syncDaysDraftFromServer();

          if (!state.selectedAyId && state.semesters.length) {
            const activeAy = state.semesters.find((s) => s.is_active === true) || state.semesters[0];
            state.selectedAyId = activeAy.academic_year_id;
          }
          if (state.selectedAyId) {
            state.unfilled.academicYearId = state.selectedAyId;
            state.form.berlakuMulai = getDefaultPeriodStart();
          }
          syncFormDefaultDayAndJam();
        } catch (err) {
          if (!isAlive()) return;
          state.initError = err.message || 'Gagal memuat data awal Jadwal Pelajaran.';
        } finally {
          if (!isAlive()) return;
          state.loadingInit = false;
          render();
          if (!state.initError) {
            await ensureSemesterScopedData(state.selectedAyId);
            if (isAlive()) await refreshCurrentTab();
          }
        }
      }

      async function ensureSemesterScopedData(ayId) {
        if (!ayId) {
          state.classes = [];
          state.assignments = [];
          state.classesLoadedForAy = '';
          state.assignmentsLoadedForAy = '';
          return;
        }
        const jobs = [];
        if (canUseClassFilter && state.classesLoadedForAy !== ayId) {
          jobs.push(
            callApi('get_jadwal_classes', { academic_year_id: ayId })
              .then((rows) => {
                if (!isAlive()) return;
                state.classes = Array.isArray(rows) ? rows : [];
                state.classesLoadedForAy = ayId;
              })
              .catch(() => {
                if (!isAlive()) return;
                state.classes = [];
                state.classesLoadedForAy = '';
              })
          );
        }
        if (canManageSchedules && state.assignmentsLoadedForAy !== ayId) {
          jobs.push(
            callApi('get_jadwal_assignments', { academic_year_id: ayId })
              .then((rows) => {
                if (!isAlive()) return;
                state.assignments = Array.isArray(rows) ? rows : [];
                state.assignmentsLoadedForAy = ayId;
                if (!state.assignments.some((a) => a.assignment_id === state.form.assignmentId)) {
                  state.form.assignmentId = '';
                }
              })
              .catch(() => {
                if (!isAlive()) return;
                state.assignments = [];
                state.assignmentsLoadedForAy = '';
              })
          );
        }
        if (jobs.length) await Promise.all(jobs);
      }

      async function refreshDaily() {
        const chk = syncAndValidateDate('jpDailyDate', {
          required: true,
          setIso: (v) => { state.daily.tanggal = v; }
        });
        if (!chk.ok) {
          state.daily.error = chk.error;
          render();
          return;
        }
        if (!isValidIsoDate(state.daily.tanggal)) {
          state.daily.error = 'Tanggal wajib diisi dengan format DD-MM-YYYY.';
          render();
          return;
        }
        state.daily.loading = true;
        state.daily.error = '';
        render();
        try {
          const data = await callApi('get_teacher_schedule_on_date', {
            tanggal: state.daily.tanggal,
            teacher_user_id: canSeeAllSchool ? optNull(state.daily.teacherUserId) : null
          });
          if (!isAlive()) return;
          state.daily.data = data || null;
        } catch (err) {
          if (!isAlive()) return;
          state.daily.error = err.message || 'Gagal memuat jadwal harian.';
          state.daily.data = null;
        } finally {
          if (!isAlive()) return;
          state.daily.loading = false;
          render();
        }
      }

      async function refreshScheduleList() {
        const effChk = syncAndValidateDate('jpListEffective', {
          setIso: (v) => { state.list.effectiveOn = v; }
        });
        if (!effChk.ok) {
          state.list.error = effChk.error;
          render();
          return;
        }
        if (!state.selectedAyId) {
          state.list.rows = [];
          state.list.error = '';
          render();
          return;
        }
        state.list.loading = true;
        state.list.error = '';
        render();
        try {
          const rows = await callApi('get_schedules', {
            academic_year_id: state.selectedAyId,
            class_id: canUseClassFilter ? optNull(state.list.classId) : null,
            teacher_user_id: canSeeAllSchool ? optNull(state.list.teacherUserId) : null,
            day_of_week: state.list.dayOfWeek ? Number(state.list.dayOfWeek) : null,
            effective_on: optNull(state.list.effectiveOn),
            include_inactive: Boolean(state.list.includeInactive)
          });
          if (!isAlive()) return;
          state.list.rows = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          state.list.error = err.message || 'Gagal memuat daftar jadwal.';
          state.list.rows = [];
        } finally {
          if (!isAlive()) return;
          state.list.loading = false;
          render();
        }
      }

      async function refreshUnfilled() {
        const u = state.unfilled;
        const c1 = syncAndValidateDate('jpUfStart', { required: true, setIso: (v) => { u.tanggalMulai = v; } });
        const c2 = syncAndValidateDate('jpUfEnd', { required: true, setIso: (v) => { u.tanggalSelesai = v; } });
        if (!c1.ok || !c2.ok) {
          u.error = !c1.ok ? c1.error : c2.error;
          render();
          return;
        }
        if (!isValidIsoDate(u.tanggalMulai) || !isValidIsoDate(u.tanggalSelesai)) {
          u.error = 'Tanggal mulai dan tanggal selesai wajib diisi (format DD-MM-YYYY).';
          render();
          return;
        }
        if (u.tanggalSelesai < u.tanggalMulai) {
          u.error = 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.';
          render();
          return;
        }
        if (isoDiffDays(u.tanggalMulai, u.tanggalSelesai) > 366) {
          u.error = 'Rentang tanggal maksimal 366 hari per permintaan.';
          render();
          return;
        }
        u.loading = true;
        u.error = '';
        render();
        try {
          const rows = await callApi('get_unfilled_journals', {
            tanggal_mulai: u.tanggalMulai,
            tanggal_selesai: u.tanggalSelesai,
            academic_year_id: optNull(u.academicYearId),
            class_id: optNull(u.classId)
          });
          if (!isAlive()) return;
          u.rows = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          u.error = err.message || 'Gagal memuat daftar jurnal belum diisi.';
          u.rows = null;
        } finally {
          if (!isAlive()) return;
          u.loading = false;
          render();
        }
      }

      async function refreshHolidays() {
        const st = state.settings;
        const c1 = syncAndValidateDate('jpHolFilterStart', { setIso: (v) => { st.holidaysFilterStart = v; } });
        const c2 = syncAndValidateDate('jpHolFilterEnd', { setIso: (v) => { st.holidaysFilterEnd = v; } });
        if (!c1.ok || !c2.ok) {
          st.holidaysError = !c1.ok ? c1.error : c2.error;
          render();
          return;
        }
        if (st.holidaysFilterStart && st.holidaysFilterEnd && st.holidaysFilterEnd < st.holidaysFilterStart) {
          st.holidaysError = 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.';
          render();
          return;
        }
        st.holidaysLoading = true;
        st.holidaysError = '';
        render();
        try {
          const rows = await callApi('get_school_holidays', {
            tanggal_mulai: optNull(st.holidaysFilterStart),
            tanggal_selesai: optNull(st.holidaysFilterEnd),
            include_inactive: Boolean(st.holidaysIncludeInactive)
          });
          if (!isAlive()) return;
          st.holidays = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          st.holidaysError = err.message || 'Gagal memuat daftar hari libur.';
          st.holidays = [];
        } finally {
          if (!isAlive()) return;
          st.holidaysLoading = false;
          render();
        }
      }

      async function refreshPeriodsSettings() {
        const st = state.settings;
        st.periodsLoading = true;
        st.periodsError = '';
        render();
        try {
          const rows = await callApi('get_lesson_periods', {
            day_of_week: st.periodsFilterDay ? Number(st.periodsFilterDay) : null,
            include_inactive: Boolean(st.periodsIncludeInactive)
          });
          if (!isAlive()) return;
          st.periodsRows = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          st.periodsError = err.message || 'Gagal memuat daftar jam pelajaran.';
          st.periodsRows = [];
        } finally {
          if (!isAlive()) return;
          st.periodsLoading = false;
          render();
        }
      }

      async function refreshGlobalPeriodCache() {
        try {
          const [schoolDays, lessonPeriods] = await Promise.all([
            callApi('get_school_days'),
            callApi('get_lesson_periods', { day_of_week: null, include_inactive: false })
          ]);
          if (!isAlive()) return;
          state.schoolDays = Array.isArray(schoolDays) ? schoolDays : [];
          state.lessonPeriods = Array.isArray(lessonPeriods) ? lessonPeriods : [];
          syncDaysDraftFromServer();
          syncFormDefaultDayAndJam();
        } catch (_) {
          // Biarkan state lama tetap tampil jika refresh latar gagal
        }
      }

      async function refreshCurrentTab() {
        if (state.activeTab === 'harian') return await refreshDaily();
        if (state.activeTab === 'lihat') return await refreshScheduleList();
        if (state.activeTab === 'kelola') {
          await ensureSemesterScopedData(state.selectedAyId);
          await refreshGlobalPeriodCache();
          render();
          return;
        }
        if (state.activeTab === 'unfilled') return await refreshUnfilled();
        if (state.activeTab === 'pengaturan') {
          if (state.settings.subTab === 'days') {
            await refreshGlobalPeriodCache();
            render();
          } else if (state.settings.subTab === 'holidays') {
            await refreshHolidays();
          } else if (state.settings.subTab === 'periods') {
            await refreshPeriodsSettings();
          }
        }
      }

      // -----------------------------------------------------------------------
      // Render Sub-Views
      // -----------------------------------------------------------------------

      function renderTeacherOptions(selectedVal, emptyLabel) {
        const opts = [`<option value="">${esc(emptyLabel)}</option>`];
        const sorted = [...state.staffList].sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id'));
        for (const u of sorted) {
          const sel = u.user_id === selectedVal ? 'selected' : '';
          opts.push(`<option value="${esc(u.user_id)}" ${sel}>${esc(u.full_name || u.username || u.user_id)}</option>`);
        }
        return opts.join('');
      }

      function renderClassOptions(selectedVal, emptyLabel = 'Semua kelas') {
        const opts = [`<option value="">${esc(emptyLabel)}</option>`];
        for (const c of state.classes) {
          const sel = c.class_id === selectedVal ? 'selected' : '';
          opts.push(`<option value="${esc(c.class_id)}" ${sel}>${esc(c.tingkat ? `${c.tingkat} — ${c.nama_kelas}` : c.nama_kelas)}</option>`);
        }
        return opts.join('');
      }

      function renderDayOptions(selectedVal, onlyActive, emptyLabel = '') {
        const opts = [];
        if (emptyLabel) opts.push(`<option value="">${esc(emptyLabel)}</option>`);
        const source = onlyActive
          ? getActiveDays().map((d) => Number(d.day_of_week))
          : [1, 2, 3, 4, 5, 6, 7];
        for (const d of source) {
          const sel = String(d) === String(selectedVal) ? 'selected' : '';
          opts.push(`<option value="${d}" ${sel}>${esc(DAY_NAMES[d] || `Hari ${d}`)}</option>`);
        }
        return opts.join('');
      }

      function renderJamSlotOptions(dow, selectedVal) {
        const slots = getActiveLessonSlotsForDay(dow);
        if (!slots.length) return '<option value="">-- Belum ada jam pelajaran aktif --</option>';
        return slots.map((s) => {
          const sel = String(s.jam_ke) === String(selectedVal) ? 'selected' : '';
          const timeText = s.waktu_mulai && s.waktu_selesai
            ? ` (${formatTimeShort(s.waktu_mulai)}–${formatTimeShort(s.waktu_selesai)})`
            : '';
          return `<option value="${esc(s.jam_ke)}" ${sel}>Jam ${esc(s.jam_ke)}${esc(timeText)}</option>`;
        }).join('');
      }

      function renderDailyTab() {
        const d = state.daily;
        const payload = d.data;
        let bodyHtml = '';
        if (d.loading) {
          bodyHtml = renderStateBox('loading', 'Memuat jadwal harian...');
        } else if (d.error) {
          bodyHtml = renderAlert('err', d.error);
        } else if (!payload) {
          bodyHtml = renderStateBox('empty', 'Pilih tanggal lalu tekan Tampilkan');
        } else {
          const banners = [];
          if (payload.is_holiday) {
            banners.push(`<div class="alert jp-alert-warn"><strong>Hari Libur:</strong> ${esc(payload.holiday_keterangan || 'Tanggal ini ditandai sebagai hari libur sekolah.')}</div>`);
          }
          if (payload.is_school_day === false) {
            banners.push(`<div class="alert alert-info">Hari <strong>${esc(payload.day_name || '')}</strong> bukan hari belajar aktif.</div>`);
          }
          if (payload.in_semester_period === false) {
            banners.push(`<div class="alert alert-info">Tanggal ${esc(formatDateID(payload.tanggal))} berada di luar periode tanggal semester aktif.</div>`);
          }
          const list = Array.isArray(payload.schedules) ? payload.schedules : [];
          if (!list.length) {
            bodyHtml = banners.join('') + renderStateBox(
              'empty',
              'Tidak ada jadwal mengajar pada tanggal ini',
              payload.is_holiday ? 'Sekolah libur pada tanggal yang dipilih.' : `${payload.day_name || ''}, ${formatDateID(payload.tanggal)}`
            );
          } else {
            bodyHtml = `
              ${banners.join('')}
              <div class="jp-day-header">
                <strong>${esc(payload.day_name || '')}, ${esc(formatDateID(payload.tanggal))}</strong>
                <span class="badge">${list.length} jadwal</span>
              </div>
              <div class="jp-card-list">
                ${list.map((s) => `
                  <article class="jp-item-card ${s.has_conflict ? 'jp-item-conflict' : ''}">
                    <div class="jp-item-head">
                      <div>
                        <div class="jp-item-time">${esc(formatJamLabel(s.jam_mulai, s.jam_selesai, s.waktu_mulai, s.waktu_selesai))}</div>
                        <div class="jp-item-title">${esc(s.subject_nama || '-')} ${s.subject_kode ? `<span class="muted">(${esc(s.subject_kode)})</span>` : ''}</div>
                        <div class="jp-item-sub">Kelas <strong>${esc(s.nama_kelas || '-')}</strong> • Guru: ${esc(s.teacher_name || '-')}</div>
                      </div>
                      <div class="jp-badge-group">
                        ${s.has_journal
                          ? '<span class="badge jp-badge-ok">Jurnal Sudah Diisi</span>'
                          : '<span class="badge jp-badge-muted">Belum Ada Jurnal</span>'}
                        ${s.has_conflict ? '<span class="badge jp-badge-danger">Bentrok</span>' : ''}
                        ${s.assignment_is_active === false ? '<span class="badge jp-badge-warn">Pengajaran Nonaktif</span>' : ''}
                      </div>
                    </div>
                  </article>
                `).join('')}
              </div>
            `;
          }
        }

        return `
          <div class="card">
            <h3>Jadwal Harian</h3>
            <p class="muted">Lihat jadwal mengajar pada tanggal tertentu lengkap dengan status hari libur dan pengisian jurnal.</p>
            <div class="form-grid jp-filter-grid">
              <div>
                <label for="jpDailyDate">Tanggal (DD-MM-YYYY)</label>
                ${dateField('jpDailyDate', d.tanggal, { required: true })}
              </div>
              ${canSeeAllSchool ? `
                <div>
                  <label for="jpDailyTeacher">Guru (Opsional)</label>
                  <select id="jpDailyTeacher">${renderTeacherOptions(d.teacherUserId, 'Jadwal saya sendiri')}</select>
                </div>
              ` : ''}
              <div class="jp-filter-actions">
                <button id="jpDailyTodayBtn" type="button" class="btn btn-outline">Hari Ini</button>
                <button id="jpDailyLoadBtn" type="button" class="btn btn-primary" ${d.loading ? 'disabled' : ''}>Tampilkan</button>
              </div>
            </div>
          </div>
          <div class="card">${bodyHtml}</div>
        `;
      }

      function renderConflictDetails(s) {
        if (!s.has_conflict) return '';
        const types = Array.isArray(s.conflict_types) ? s.conflict_types : [];
        const details = Array.isArray(s.conflict_details) ? s.conflict_details : [];
        const typeLabel = types.map((t) => (t === 'class' ? 'Bentrok Kelas' : (t === 'teacher' ? 'Bentrok Guru' : t))).join(', ');
        return `
          <div class="jp-conflict-box">
            <strong>Peringatan Bentrok${typeLabel ? `: ${esc(typeLabel)}` : ''}</strong>
            ${details.length ? `
              <ul>
                ${details.map((cd) => {
                  const jam = formatJamLabel(cd.jam_mulai, cd.jam_selesai, null, null);
                  const who = [cd.nama_kelas, cd.subject_nama, cd.teacher_name].filter(Boolean).join(' • ');
                  return `<li>${esc(jam)}${who ? ` — ${esc(who)}` : ' — Bertabrakan dengan jadwal aktif lain'}</li>`;
                }).join('')}
              </ul>
            ` : '<div class="muted">Terdeteksi jadwal aktif lain pada jam dan masa berlaku yang beririsan.</div>'}
          </div>
        `;
      }

      function renderListTab() {
        const l = state.list;
        let bodyHtml = '';
        if (!state.selectedAyId) {
          bodyHtml = renderStateBox('empty', 'Belum ada semester', 'Tambahkan semester terlebih dahulu di menu Data Induk.');
        } else if (l.loading) {
          bodyHtml = renderStateBox('loading', 'Memuat daftar jadwal...');
        } else if (l.error) {
          bodyHtml = renderAlert('err', l.error);
        } else if (!l.rows.length) {
          bodyHtml = renderStateBox('empty', 'Belum ada jadwal ditemukan', 'Ubah filter atau tambahkan jadwal di tab Kelola Jadwal.');
        } else {
          // Group by day_of_week 1..7
          const groups = new Map();
          for (const row of l.rows) {
            const dow = Number(row.day_of_week) || 0;
            if (!groups.has(dow)) groups.set(dow, []);
            groups.get(dow).push(row);
          }
          const orderedDays = Array.from(groups.keys()).sort((a, b) => a - b);
          bodyHtml = orderedDays.map((dow) => {
            const items = groups.get(dow).sort((a, b) => {
              const jDiff = Number(a.jam_mulai) - Number(b.jam_mulai);
              if (jDiff !== 0) return jDiff;
              return String(a.nama_kelas || '').localeCompare(String(b.nama_kelas || ''), 'id');
            });
            return `
              <div class="jp-day-group">
                <div class="jp-day-header">
                  <strong>${esc(DAY_NAMES[dow] || `Hari ${dow}`)}</strong>
                  <span class="badge">${items.length} jadwal</span>
                </div>
                <div class="jp-card-list">
                  ${items.map((s) => {
                    const active = s.is_active === true;
                    const rangeText = `${formatDateID(s.berlaku_mulai)} s.d. ${s.berlaku_sampai ? formatDateID(s.berlaku_sampai) : 'akhir semester'}`;
                    return `
                      <article class="jp-item-card ${!active ? 'jp-item-inactive' : ''} ${s.has_conflict ? 'jp-item-conflict' : ''}">
                        <div class="jp-item-head">
                          <div>
                            <div class="jp-item-time">${esc(formatJamLabel(s.jam_mulai, s.jam_selesai, s.waktu_mulai, s.waktu_selesai))}</div>
                            <div class="jp-item-title">${esc(s.subject_nama || '-')} ${s.subject_kode ? `<span class="muted">(${esc(s.subject_kode)})</span>` : ''}</div>
                            <div class="jp-item-sub">Kelas <strong>${esc(s.nama_kelas || '-')}</strong> • Guru: ${esc(s.teacher_name || '-')}</div>
                            <div class="jp-item-meta">Berlaku: ${esc(rangeText)}</div>
                          </div>
                          <div class="jp-badge-group">
                            ${active ? '<span class="badge">Aktif</span>' : '<span class="badge badge-off">Dibatalkan</span>'}
                            ${s.has_conflict ? '<span class="badge jp-badge-danger">Bentrok</span>' : ''}
                            ${s.assignment_is_active === false ? '<span class="badge jp-badge-warn">Pengajaran Nonaktif</span>' : ''}
                          </div>
                        </div>
                        ${renderConflictDetails(s)}
                        ${(canManageSchedules && active) ? `
                          <div class="jp-item-actions">
                            <button type="button" class="btn btn-outline btn-sm" data-jp-replace="${esc(s.schedule_id)}">Ganti/Ubah Efektif</button>
                            <button type="button" class="btn btn-outline btn-sm" data-jp-end="${esc(s.schedule_id)}">Akhiri</button>
                            <button type="button" class="btn btn-danger btn-sm" data-jp-cancel="${esc(s.schedule_id)}">Batalkan</button>
                          </div>
                        ` : ''}
                      </article>
                    `;
                  }).join('')}
                </div>
              </div>
            `;
          }).join('');
        }

        return `
          <div class="card">
            <h3>Lihat Jadwal</h3>
            ${l.notice ? renderAlert(l.notice.type, l.notice.text) : ''}
            ${renderWarningBox(l.warning)}
            <div class="form-grid jp-filter-grid">
              ${canUseClassFilter ? `
                <div>
                  <label for="jpListClass">Kelas</label>
                  <select id="jpListClass">${renderClassOptions(l.classId, 'Semua kelas')}</select>
                </div>
              ` : ''}
              ${canSeeAllSchool ? `
                <div>
                  <label for="jpListTeacher">Guru</label>
                  <select id="jpListTeacher">${renderTeacherOptions(l.teacherUserId, 'Semua guru')}</select>
                </div>
              ` : ''}
              <div>
                <label for="jpListDay">Hari</label>
                <select id="jpListDay">${renderDayOptions(l.dayOfWeek, false, 'Semua hari')}</select>
              </div>
              <div>
                <label for="jpListEffective">Berlaku Pada Tanggal (DD-MM-YYYY)</label>
                ${dateField('jpListEffective', l.effectiveOn)}
              </div>
            </div>
            <div class="aj-filter-end jp-mt-10">
              <label class="aj-check-label">
                <input id="jpListIncludeInactive" type="checkbox" ${l.includeInactive ? 'checked' : ''} />
                <span>Tampilkan jadwal yang dibatalkan</span>
              </label>
              <button id="jpListLoadBtn" type="button" class="btn btn-primary" ${l.loading ? 'disabled' : ''}>Terapkan Filter</button>
            </div>
          </div>
          <div class="card">${bodyHtml}</div>
        `;
      }

      function renderManageTab() {
        const f = state.form;
        const activeDays = getActiveDays();
        const assignOpts = state.assignments.map((a) => {
          const sel = a.assignment_id === f.assignmentId ? 'selected' : '';
          const jamInfo = a.jam_per_minggu !== null && a.jam_per_minggu !== undefined ? ` • ${a.jam_per_minggu} jam/mgg` : '';
          return `<option value="${esc(a.assignment_id)}" ${sel}>${esc(a.nama_kelas)} — ${esc(a.subject_nama)} (${esc(a.teacher_name)})${esc(jamInfo)}</option>`;
        }).join('');

        const hasDays = activeDays.length > 0;
        const slots = getActiveLessonSlotsForDay(f.dayOfWeek);
        const hasSlots = slots.length > 0;
        const canSubmit = state.selectedAyId && state.assignments.length > 0 && hasDays && hasSlots && !f.saving;

        return `
          <div class="card">
            <h3>Tambah Jadwal Pelajaran</h3>
            <p class="muted">Jadwal dibuat dari pembagian mengajar aktif, hari belajar aktif, dan nomor jam pelajaran aktif (bukan istirahat).</p>
            ${f.error ? renderAlert('err', f.error) : ''}
            ${f.success ? renderAlert('ok', f.success) : ''}
            ${renderWarningBox(f.warning)}
            ${!state.selectedAyId ? renderAlert('info', 'Pilih semester terlebih dahulu di bagian atas.') : ''}
            ${(state.selectedAyId && !state.assignments.length) ? renderAlert('info', 'Belum ada pembagian mengajar aktif pada semester ini. Tambahkan dulu di menu Data Induk.') : ''}
            ${!hasDays ? renderAlert('info', 'Belum ada hari belajar aktif. SERVER perlu mengaturnya di tab Pengaturan Jadwal.') : ''}
            ${(hasDays && !hasSlots) ? renderAlert('info', `Belum ada jam pelajaran aktif untuk hari ${DAY_NAMES[Number(f.dayOfWeek)] || ''}. SERVER perlu mengaturnya di tab Pengaturan Jadwal.`) : ''}

            <form id="jpCreateScheduleForm" class="jp-mt-10">
              <div class="form-grid">
                <div class="jp-col-span-2">
                  <label for="jpFormAssignment">Pembagian Mengajar Aktif</label>
                  <select id="jpFormAssignment" required>
                    <option value="">-- pilih kelas, mapel, dan guru --</option>
                    ${assignOpts}
                  </select>
                </div>
                <div>
                  <label for="jpFormDay">Hari Belajar Aktif</label>
                  <select id="jpFormDay" required>
                    ${hasDays ? renderDayOptions(f.dayOfWeek, true) : '<option value="">-- Tidak ada hari aktif --</option>'}
                  </select>
                </div>
                <div>
                  <label for="jpFormJamMulai">Jam Ke Mulai</label>
                  <select id="jpFormJamMulai" required>${renderJamSlotOptions(f.dayOfWeek, f.jamMulai)}</select>
                </div>
                <div>
                  <label for="jpFormJamSelesai">Jam Ke Selesai</label>
                  <select id="jpFormJamSelesai" required>${renderJamSlotOptions(f.dayOfWeek, f.jamSelesai)}</select>
                </div>
                <div>
                  <label for="jpFormStart">Berlaku Mulai (DD-MM-YYYY)</label>
                  ${dateField('jpFormStart', f.berlakuMulai, { required: true })}
                </div>
                <div>
                  <label for="jpFormEnd">Berlaku Sampai (Opsional, DD-MM-YYYY)</label>
                  ${dateField('jpFormEnd', f.berlakuSampai)}
                </div>
              </div>
              <div class="jp-save-bar">
                <button type="submit" class="btn btn-teal jp-save-btn" ${canSubmit ? '' : 'disabled'}>
                  ${f.saving ? '<span class="spinner spinner-sm"></span> Menyimpan...' : 'Simpan Jadwal'}
                </button>
              </div>
            </form>
          </div>
        `;
      }

      function renderUnfilledTab() {
        const u = state.unfilled;
        let bodyHtml = '';
        if (u.loading) {
          bodyHtml = renderStateBox('loading', 'Memeriksa jurnal yang belum diisi...');
        } else if (u.error) {
          bodyHtml = renderAlert('err', u.error);
        } else if (u.rows === null) {
          bodyHtml = renderStateBox('empty', 'Pilih rentang tanggal lalu tekan Tampilkan');
        } else if (!u.rows.length) {
          bodyHtml = renderStateBox('empty', 'Semua jurnal pada rentang ini sudah terisi', `${formatDateID(u.tanggalMulai)} s.d. ${formatDateID(u.tanggalSelesai)}`);
        } else {
          bodyHtml = `
            <div class="jp-day-header">
              <strong>Daftar Jurnal Belum Diisi</strong>
              <span class="badge jp-badge-warn">${u.rows.length} jadwal</span>
            </div>
            <div class="jp-card-list">
              ${u.rows.map((r) => `
                <article class="jp-item-card">
                  <div class="jp-item-head">
                    <div>
                      <div class="jp-item-time">${esc(r.day_name || '')}, ${esc(formatDateID(r.tanggal))} • ${esc(formatJamLabel(r.jam_mulai, r.jam_selesai, r.waktu_mulai, r.waktu_selesai))}</div>
                      <div class="jp-item-title">${esc(r.subject_nama || '-')} ${r.subject_kode ? `<span class="muted">(${esc(r.subject_kode)})</span>` : ''}</div>
                      <div class="jp-item-sub">Kelas <strong>${esc(r.nama_kelas || '-')}</strong> • Guru: ${esc(r.teacher_name || '-')}</div>
                    </div>
                    <div class="jp-badge-group">
                      <span class="badge jp-badge-danger">Belum Diisi</span>
                    </div>
                  </div>
                </article>
              `).join('')}
            </div>
          `;
        }

        const semOpts = ['<option value="">Semua semester</option>']
          .concat(state.semesters.map((ay) => `<option value="${esc(ay.academic_year_id)}" ${ay.academic_year_id === u.academicYearId ? 'selected' : ''}>${esc(semesterLabel(ay))}</option>`))
          .join('');

        return `
          <div class="card">
            <h3>Jurnal Belum Diisi</h3>
            <p class="muted">Memantau jadwal yang jam selesainya sudah lewat (WIB) tetapi belum memiliki jurnal aktif. Rentang maksimal 366 hari.</p>
            <div class="form-grid jp-filter-grid">
              <div>
                <label for="jpUfStart">Tanggal Mulai (DD-MM-YYYY)</label>
                ${dateField('jpUfStart', u.tanggalMulai, { required: true })}
              </div>
              <div>
                <label for="jpUfEnd">Tanggal Selesai (DD-MM-YYYY)</label>
                ${dateField('jpUfEnd', u.tanggalSelesai, { required: true })}
              </div>
              <div>
                <label for="jpUfAy">Semester (Opsional)</label>
                <select id="jpUfAy">${semOpts}</select>
              </div>
              <div>
                <label for="jpUfClass">Kelas (Opsional)</label>
                <select id="jpUfClass">${renderClassOptions(u.classId, isWali && !canSeeAllSchool ? 'Semua kelas binaan saya' : 'Semua kelas')}</select>
              </div>
            </div>
            <div class="jp-save-bar">
              <button id="jpUfLoadBtn" type="button" class="btn btn-primary" ${u.loading ? 'disabled' : ''}>Tampilkan</button>
            </div>
          </div>
          <div class="card">${bodyHtml}</div>
        `;
      }

      function renderSettingsDays() {
        const st = state.settings;
        return `
          <div class="card">
            <h3>Hari Belajar Aktif</h3>
            <p class="muted">Centang hari sekolah yang aktif. Jadwal hanya dapat dibuat pada hari yang aktif.</p>
            ${st.daysError ? renderAlert('err', st.daysError) : ''}
            ${st.daysSuccess ? renderAlert('ok', st.daysSuccess) : ''}
            <form id="jpDaysForm">
              <div class="jp-days-grid">
                ${[1, 2, 3, 4, 5, 6, 7].map((d) => `
                  <label class="jp-day-check">
                    <input type="checkbox" data-jp-day-check="${d}" ${st.daysDraft[d] ? 'checked' : ''} />
                    <span>${esc(DAY_NAMES[d])}</span>
                  </label>
                `).join('')}
              </div>
              <div class="jp-save-bar">
                <button type="submit" class="btn btn-teal jp-save-btn" ${st.daysSaving ? 'disabled' : ''}>
                  ${st.daysSaving ? '<span class="spinner spinner-sm"></span> Menyimpan...' : 'Simpan Hari Belajar'}
                </button>
              </div>
            </form>
          </div>
        `;
      }

      function renderSettingsHolidays() {
        const st = state.settings;
        const hf = st.holidayForm;
        return `
          <div class="card">
            <h3>${hf.holidayId ? 'Ubah Hari Libur' : 'Tambah Hari Libur'}</h3>
            ${hf.error ? renderAlert('err', hf.error) : ''}
            ${hf.success ? renderAlert('ok', hf.success) : ''}
            <form id="jpHolidayForm">
              <div class="form-grid">
                <div>
                  <label for="jpHolStart">Tanggal Mulai Libur (DD-MM-YYYY)</label>
                  ${dateField('jpHolStart', hf.tanggalMulai, { required: true })}
                </div>
                <div>
                  <label for="jpHolEnd">Tanggal Selesai (Opsional, DD-MM-YYYY)</label>
                  ${dateField('jpHolEnd', hf.tanggalSelesai)}
                </div>
                <div class="jp-col-span-2">
                  <label for="jpHolKet">Keterangan Libur (maks. 500 karakter)</label>
                  <input id="jpHolKet" type="text" maxlength="${MAX_SHORT_TEXT_LENGTH}" placeholder="contoh: Libur Idul Fitri" value="${esc(hf.keterangan)}" required />
                </div>
              </div>
              <div class="aj-filter-end jp-mt-10">
                <label class="aj-check-label">
                  <input id="jpHolActive" type="checkbox" ${hf.isActive ? 'checked' : ''} />
                  <span>Aktif</span>
                </label>
                <div class="jp-inline-actions">
                  ${hf.holidayId ? '<button id="jpHolResetBtn" type="button" class="btn btn-outline">Batal Ubah</button>' : ''}
                  <button type="submit" class="btn btn-teal" ${hf.saving ? 'disabled' : ''}>
                    ${hf.saving ? '<span class="spinner spinner-sm"></span> Menyimpan...' : (hf.holidayId ? 'Simpan Perubahan' : 'Tambah Hari Libur')}
                  </button>
                </div>
              </div>
            </form>
          </div>

          <div class="card">
            <h3>Daftar Hari Libur</h3>
            <div class="form-grid jp-filter-grid">
              <div>
                <label for="jpHolFilterStart">Dari Tanggal (DD-MM-YYYY)</label>
                ${dateField('jpHolFilterStart', st.holidaysFilterStart)}
              </div>
              <div>
                <label for="jpHolFilterEnd">Sampai Tanggal (DD-MM-YYYY)</label>
                ${dateField('jpHolFilterEnd', st.holidaysFilterEnd)}
              </div>
            </div>
            <div class="aj-filter-end jp-mt-10">
              <label class="aj-check-label">
                <input id="jpHolIncludeInactive" type="checkbox" ${st.holidaysIncludeInactive ? 'checked' : ''} />
                <span>Tampilkan yang dibatalkan</span>
              </label>
              <button id="jpHolLoadBtn" type="button" class="btn btn-primary" ${st.holidaysLoading ? 'disabled' : ''}>Tampilkan</button>
            </div>
            <div class="jp-mt-12">
              ${st.holidaysLoading
                ? renderStateBox('loading', 'Memuat hari libur...')
                : (st.holidaysError
                  ? renderAlert('err', st.holidaysError)
                  : (!st.holidays.length
                    ? renderStateBox('empty', 'Belum ada data hari libur')
                    : `<div class="jp-card-list">
                        ${st.holidays.map((h) => {
                          const range = h.tanggal_mulai === h.tanggal_selesai
                            ? formatDateID(h.tanggal_mulai)
                            : `${formatDateID(h.tanggal_mulai)} s.d. ${formatDateID(h.tanggal_selesai)}`;
                          return `
                            <article class="jp-item-card ${h.is_active ? '' : 'jp-item-inactive'}">
                              <div class="jp-item-head">
                                <div>
                                  <div class="jp-item-time">${esc(range)}</div>
                                  <div class="jp-item-title">${esc(h.keterangan || '-')}</div>
                                </div>
                                <div class="jp-badge-group">
                                  ${h.is_active ? '<span class="badge">Aktif</span>' : '<span class="badge badge-off">Dibatalkan</span>'}
                                </div>
                              </div>
                              <div class="jp-item-actions">
                                <button type="button" class="btn btn-outline btn-sm" data-jp-hol-edit="${esc(h.holiday_id)}">Ubah</button>
                                ${h.is_active ? `<button type="button" class="btn btn-danger btn-sm" data-jp-hol-cancel="${esc(h.holiday_id)}">Batalkan</button>` : ''}
                              </div>
                            </article>
                          `;
                        }).join('')}
                      </div>`))}
            </div>
          </div>
        `;
      }

      function renderSettingsPeriods() {
        const st = state.settings;
        const pf = st.periodForm;
        return `
          <div class="card">
            <h3>${pf.lessonPeriodId ? 'Ubah Jam Pelajaran' : 'Tambah Jam Pelajaran'}</h3>
            <p class="muted">Waktu mulai dan selesai tidak boleh tumpang tindih pada hari yang sama. Centang Istirahat untuk slot tanpa nomor jam.</p>
            ${pf.error ? renderAlert('err', pf.error) : ''}
            ${pf.success ? renderAlert('ok', pf.success) : ''}
            <form id="jpPeriodForm">
              <div class="form-grid">
                <div>
                  <label for="jpPerDay">Hari</label>
                  <select id="jpPerDay" required>${renderDayOptions(pf.dayOfWeek, false)}</select>
                </div>
                <div>
                  <label for="jpPerJamKe">Nomor Jam (1–20)</label>
                  <input id="jpPerJamKe" type="number" min="1" max="20" step="1" value="${pf.isBreak ? '' : esc(pf.jamKe)}" ${pf.isBreak ? 'disabled placeholder="Istirahat"' : 'required'} />
                </div>
                <div>
                  <label for="jpPerStart">Waktu Mulai (HH:MM)</label>
                  <input id="jpPerStart" type="time" value="${esc(pf.waktuMulai)}" required />
                </div>
                <div>
                  <label for="jpPerEnd">Waktu Selesai (HH:MM)</label>
                  <input id="jpPerEnd" type="time" value="${esc(pf.waktuSelesai)}" required />
                </div>
                <div class="jp-col-span-2">
                  <label for="jpPerLabel">Label (Opsional, maks. 100 karakter)</label>
                  <input id="jpPerLabel" type="text" maxlength="${MAX_LABEL_LENGTH}" placeholder="contoh: Istirahat Pertama / Upacara" value="${esc(pf.label)}" />
                </div>
              </div>
              <div class="aj-filter-end jp-mt-10">
                <div class="jp-inline-checks">
                  <label class="aj-check-label">
                    <input id="jpPerBreak" type="checkbox" ${pf.isBreak ? 'checked' : ''} />
                    <span>Istirahat (tanpa nomor jam)</span>
                  </label>
                  <label class="aj-check-label">
                    <input id="jpPerActive" type="checkbox" ${pf.isActive ? 'checked' : ''} />
                    <span>Aktif</span>
                  </label>
                </div>
                <div class="jp-inline-actions">
                  ${pf.lessonPeriodId ? '<button id="jpPerResetBtn" type="button" class="btn btn-outline">Batal Ubah</button>' : ''}
                  <button type="submit" class="btn btn-teal" ${pf.saving ? 'disabled' : ''}>
                    ${pf.saving ? '<span class="spinner spinner-sm"></span> Menyimpan...' : (pf.lessonPeriodId ? 'Simpan Perubahan' : 'Tambah Jam')}
                  </button>
                </div>
              </div>
            </form>
          </div>

          <div class="card">
            <h3>Daftar Jam Pelajaran</h3>
            <div class="form-grid jp-filter-grid">
              <div>
                <label for="jpPerFilterDay">Filter Hari</label>
                <select id="jpPerFilterDay">${renderDayOptions(st.periodsFilterDay, false, 'Semua hari')}</select>
              </div>
              <div class="jp-filter-actions">
                <label class="aj-check-label">
                  <input id="jpPerIncludeInactive" type="checkbox" ${st.periodsIncludeInactive ? 'checked' : ''} />
                  <span>Tampilkan nonaktif</span>
                </label>
                <button id="jpPerLoadBtn" type="button" class="btn btn-primary" ${st.periodsLoading ? 'disabled' : ''}>Tampilkan</button>
              </div>
            </div>
            <div class="jp-mt-12">
              ${st.periodsLoading
                ? renderStateBox('loading', 'Memuat jam pelajaran...')
                : (st.periodsError
                  ? renderAlert('err', st.periodsError)
                  : (!st.periodsRows.length
                    ? renderStateBox('empty', 'Belum ada jam pelajaran')
                    : `<div class="jp-card-list">
                        ${st.periodsRows.map((p) => `
                          <article class="jp-item-card ${p.is_active ? '' : 'jp-item-inactive'} ${p.is_break ? 'jp-item-break' : ''}">
                            <div class="jp-item-head">
                              <div>
                                <div class="jp-item-time">${esc(DAY_NAMES[Number(p.day_of_week)] || p.day_name || '')} • ${esc(formatTimeShort(p.waktu_mulai))}–${esc(formatTimeShort(p.waktu_selesai))}</div>
                                <div class="jp-item-title">
                                  ${p.is_break ? 'Istirahat' : `Jam ke-${esc(p.jam_ke)}`}
                                  ${p.label ? `<span class="muted">— ${esc(p.label)}</span>` : ''}
                                </div>
                              </div>
                              <div class="jp-badge-group">
                                ${p.is_break ? '<span class="badge jp-badge-warn">Istirahat</span>' : ''}
                                ${p.is_active ? '<span class="badge">Aktif</span>' : '<span class="badge badge-off">Dibatalkan</span>'}
                              </div>
                            </div>
                            <div class="jp-item-actions">
                              <button type="button" class="btn btn-outline btn-sm" data-jp-per-edit="${esc(p.lesson_period_id)}">Ubah</button>
                              ${p.is_active ? `<button type="button" class="btn btn-danger btn-sm" data-jp-per-cancel="${esc(p.lesson_period_id)}">Batalkan</button>` : ''}
                            </div>
                          </article>
                        `).join('')}
                      </div>`))}
            </div>
          </div>
        `;
      }

      function renderSettingsTab() {
        const sub = state.settings.subTab;
        const subNav = `
          <div class="card aj-compact-card">
            <div class="tabs jp-subtabs">
              <button type="button" class="tab-btn ${sub === 'days' ? 'active' : ''}" data-jp-sub="days">Hari Belajar</button>
              <button type="button" class="tab-btn ${sub === 'holidays' ? 'active' : ''}" data-jp-sub="holidays">Hari Libur</button>
              <button type="button" class="tab-btn ${sub === 'periods' ? 'active' : ''}" data-jp-sub="periods">Jam Pelajaran</button>
            </div>
          </div>
        `;
        if (sub === 'holidays') return subNav + renderSettingsHolidays();
        if (sub === 'periods') return subNav + renderSettingsPeriods();
        return subNav + renderSettingsDays();
      }

      function renderModal() {
        const m = state.modal;
        if (!m) return '';
        if (m.type === 'confirm') {
          return `
            <div class="modal-backdrop modal-backdrop-top" role="dialog" aria-modal="true">
              <div class="card modal-card">
                <h3>${esc(m.title)}</h3>
                <p class="muted">${esc(m.message)}</p>
                ${m.error ? renderAlert('err', m.error) : ''}
                <div class="jp-modal-actions">
                  <button id="jpModalCloseBtn" type="button" class="btn btn-outline" ${m.busy ? 'disabled' : ''}>Tutup</button>
                  <button id="jpModalConfirmBtn" type="button" class="btn btn-danger" ${m.busy ? 'disabled' : ''}>
                    ${m.busy ? '<span class="spinner spinner-sm"></span> Memproses...' : esc(m.confirmLabel || 'Ya, Lanjutkan')}
                  </button>
                </div>
              </div>
            </div>
          `;
        }
        if (m.type === 'end') {
          return `
            <div class="modal-backdrop modal-backdrop-top" role="dialog" aria-modal="true">
              <div class="card modal-card">
                <h3>Akhiri Jadwal</h3>
                <p class="muted">${esc(m.summary)}</p>
                ${m.error ? renderAlert('err', m.error) : ''}
                <form id="jpEndForm">
                  <div>
                    <label for="jpEndDate">Tanggal Terakhir Berlaku (DD-MM-YYYY)</label>
                    ${dateField('jpEndDate', m.berlakuSampai, { required: true })}
                  </div>
                  <div class="jp-modal-actions">
                    <button id="jpModalCloseBtn" type="button" class="btn btn-outline" ${m.busy ? 'disabled' : ''}>Batal</button>
                    <button type="submit" class="btn btn-primary" ${m.busy ? 'disabled' : ''}>
                      ${m.busy ? '<span class="spinner spinner-sm"></span> Menyimpan...' : 'Akhiri Jadwal'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          `;
        }
        if (m.type === 'replace') {
          const activeDays = getActiveDays();
          const assignOpts = state.assignments.map((a) => {
            const sel = a.assignment_id === m.assignmentId ? 'selected' : '';
            return `<option value="${esc(a.assignment_id)}" ${sel}>${esc(a.nama_kelas)} — ${esc(a.subject_nama)} (${esc(a.teacher_name)})</option>`;
          }).join('');
          return `
            <div class="modal-backdrop modal-backdrop-top" role="dialog" aria-modal="true">
              <div class="card modal-card jp-modal-lg">
                <h3>Ganti / Ubah Jadwal Efektif</h3>
                <p class="muted">Jadwal lama akan diakhiri sehari sebelum tanggal efektif baru agar riwayat tetap utuh.</p>
                ${m.error ? renderAlert('err', m.error) : ''}
                <form id="jpReplaceForm">
                  <div class="form-grid">
                    <div>
                      <label for="jpRepDate">Tanggal Efektif Baru (DD-MM-YYYY)</label>
                      ${dateField('jpRepDate', m.tanggalEfektif, { required: true })}
                    </div>
                    <div>
                      <label for="jpRepEnd">Berlaku Sampai (Opsional, DD-MM-YYYY)</label>
                      ${dateField('jpRepEnd', m.berlakuSampai)}
                    </div>
                    <div class="jp-col-span-2">
                      <label for="jpRepAssignment">Pembagian Mengajar Aktif</label>
                      <select id="jpRepAssignment" required>${assignOpts}</select>
                    </div>
                    <div>
                      <label for="jpRepDay">Hari Belajar Aktif</label>
                      <select id="jpRepDay" required>${activeDays.length ? renderDayOptions(m.dayOfWeek, true) : '<option value="">-- Tidak ada hari aktif --</option>'}</select>
                    </div>
                    <div>
                      <label for="jpRepJamMulai">Jam Ke Mulai</label>
                      <select id="jpRepJamMulai" required>${renderJamSlotOptions(m.dayOfWeek, m.jamMulai)}</select>
                    </div>
                    <div>
                      <label for="jpRepJamSelesai">Jam Ke Selesai</label>
                      <select id="jpRepJamSelesai" required>${renderJamSlotOptions(m.dayOfWeek, m.jamSelesai)}</select>
                    </div>
                  </div>
                  <div class="jp-modal-actions">
                    <button id="jpModalCloseBtn" type="button" class="btn btn-outline" ${m.busy ? 'disabled' : ''}>Batal</button>
                    <button type="submit" class="btn btn-teal" ${m.busy ? 'disabled' : ''}>
                      ${m.busy ? '<span class="spinner spinner-sm"></span> Menyimpan...' : 'Simpan Perubahan'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          `;
        }
        return '';
      }

      // -----------------------------------------------------------------------
      // Main Render + Event Binding
      // -----------------------------------------------------------------------

      function render() {
        if (!isAlive()) return;
        const ayOpts = state.semesters.length
          ? state.semesters.map((ay) => `<option value="${esc(ay.academic_year_id)}" ${ay.academic_year_id === state.selectedAyId ? 'selected' : ''}>${esc(semesterLabel(ay))}</option>`).join('')
          : '<option value="">-- Belum ada semester --</option>';

        let tabContent = '';
        if (state.loadingInit) {
          tabContent = `<div class="card">${renderStateBox('loading', 'Memuat modul Jadwal Pelajaran...')}</div>`;
        } else if (state.initError) {
          tabContent = `
            <div class="card">
              ${renderAlert('err', state.initError)}
              <button id="jpRetryInitBtn" type="button" class="btn btn-outline btn-sm">Coba Lagi</button>
            </div>
          `;
        } else if (state.activeTab === 'harian') {
          tabContent = renderDailyTab();
        } else if (state.activeTab === 'lihat') {
          tabContent = renderListTab();
        } else if (state.activeTab === 'kelola') {
          tabContent = renderManageTab();
        } else if (state.activeTab === 'unfilled') {
          tabContent = renderUnfilledTab();
        } else if (state.activeTab === 'pengaturan') {
          tabContent = renderSettingsTab();
        }

        container.innerHTML = `
          <div class="card aj-compact-card">
            <div class="aj-ay-row">
              <div class="aj-ay-field">
                <label for="jpAySelect">Semester (Jadwal Pelajaran)</label>
                <select id="jpAySelect" ${state.loadingInit ? 'disabled' : ''}>${ayOpts}</select>
              </div>
              <button id="jpRefreshAllBtn" type="button" class="btn btn-outline btn-sm" ${state.loadingInit ? 'disabled' : ''}>Muat Ulang</button>
            </div>
            <div class="tabs aj-tabs jp-mt-12" role="tablist">
              ${tabs.map((t) => `<button type="button" class="tab-btn aj-tab-btn ${state.activeTab === t.id ? 'active' : ''}" data-jp-tab="${esc(t.id)}">${esc(t.label)}</button>`).join('')}
            </div>
          </div>
          ${tabContent}
          ${renderModal()}
        `;

        bindEvents();
      }

      function bindEvents() {
        const $q = (id) => container.querySelector(`#${id}`);

        const retryInit = $q('jpRetryInitBtn');
        if (retryInit) retryInit.onclick = loadBaseData;

        const aySel = $q('jpAySelect');
        if (aySel) {
          aySel.onchange = async () => {
            state.selectedAyId = aySel.value;
            state.list.classId = '';
            state.list.warning = null;
            state.list.notice = null;
            state.form.assignmentId = '';
            state.form.warning = null;
            state.form.success = '';
            state.form.error = '';
            state.form.berlakuMulai = getDefaultPeriodStart();
            state.unfilled.academicYearId = state.selectedAyId;
            state.unfilled.classId = '';
            await ensureSemesterScopedData(state.selectedAyId);
            await refreshCurrentTab();
          };
        }

        const refreshAllBtn = $q('jpRefreshAllBtn');
        if (refreshAllBtn) {
          refreshAllBtn.onclick = async () => {
            state.classesLoadedForAy = '';
            state.assignmentsLoadedForAy = '';
            await refreshGlobalPeriodCache();
            await ensureSemesterScopedData(state.selectedAyId);
            await refreshCurrentTab();
          };
        }

        container.querySelectorAll('[data-jp-tab]').forEach((btn) => {
          btn.onclick = async () => {
            const tab = btn.dataset.jpTab;
            if (!tab) return;
            state.activeTab = tab;
            await ensureSemesterScopedData(state.selectedAyId);
            await refreshCurrentTab();
          };
        });

        // --- TAB HARIAN ---
        bindDateField('jpDailyDate', {
          required: true,
          getIso: () => state.daily.tanggal,
          setIso: (v) => { state.daily.tanggal = v; }
        });
        const dailyTeacher = $q('jpDailyTeacher');
        if (dailyTeacher) dailyTeacher.onchange = () => { state.daily.teacherUserId = dailyTeacher.value; };
        const dailyTodayBtn = $q('jpDailyTodayBtn');
        if (dailyTodayBtn) {
          dailyTodayBtn.onclick = () => {
            clearDateError('jpDailyDate');
            state.daily.tanggal = todayJakarta();
            const textEl = $q('jpDailyDate');
            if (textEl) textEl.value = isoToDDMMYYYY(state.daily.tanggal);
            refreshDaily();
          };
        }
        const dailyLoadBtn = $q('jpDailyLoadBtn');
        if (dailyLoadBtn) dailyLoadBtn.onclick = refreshDaily;

        // --- TAB LIHAT ---
        const listClass = $q('jpListClass');
        if (listClass) listClass.onchange = () => { state.list.classId = listClass.value; };
        const listTeacher = $q('jpListTeacher');
        if (listTeacher) listTeacher.onchange = () => { state.list.teacherUserId = listTeacher.value; };
        const listDay = $q('jpListDay');
        if (listDay) listDay.onchange = () => { state.list.dayOfWeek = listDay.value; };
        bindDateField('jpListEffective', {
          getIso: () => state.list.effectiveOn,
          setIso: (v) => { state.list.effectiveOn = v; }
        });
        const listInc = $q('jpListIncludeInactive');
        if (listInc) listInc.onchange = () => { state.list.includeInactive = listInc.checked; };
        const listLoadBtn = $q('jpListLoadBtn');
        if (listLoadBtn) listLoadBtn.onclick = refreshScheduleList;

        container.querySelectorAll('[data-jp-cancel]').forEach((btn) => {
          btn.onclick = () => {
            const row = state.list.rows.find((x) => x.schedule_id === btn.dataset.jpCancel);
            if (!row) return;
            state.modal = {
              type: 'confirm',
              title: 'Batalkan Jadwal',
              message: `Batalkan jadwal ${row.subject_nama} kelas ${row.nama_kelas} (${DAY_NAMES[Number(row.day_of_week)] || ''}, ${formatJamLabel(row.jam_mulai, row.jam_selesai, null, null)})?`,
              confirmLabel: 'Ya, Batalkan',
              busy: false,
              error: '',
              onConfirm: async () => {
                await callApi('cancel_schedule', { schedule_id: row.schedule_id });
                state.modal = null;
                state.list.notice = { type: 'ok', text: 'Jadwal berhasil dibatalkan.' };
                state.list.warning = null;
                await refreshScheduleList();
              }
            };
            render();
          };
        });

        container.querySelectorAll('[data-jp-end]').forEach((btn) => {
          btn.onclick = () => {
            const row = state.list.rows.find((x) => x.schedule_id === btn.dataset.jpEnd);
            if (!row) return;
            clearDateError('jpEndDate');
            state.modal = {
              type: 'end',
              scheduleId: row.schedule_id,
              berlakuMulai: row.berlaku_mulai,
              berlakuSampai: row.berlaku_sampai || todayJakarta(),
              summary: `${row.subject_nama} — ${row.nama_kelas} (${DAY_NAMES[Number(row.day_of_week)] || ''}, ${formatJamLabel(row.jam_mulai, row.jam_selesai, null, null)})`,
              busy: false,
              error: ''
            };
            render();
          };
        });

        container.querySelectorAll('[data-jp-replace]').forEach((btn) => {
          btn.onclick = async () => {
            const row = state.list.rows.find((x) => x.schedule_id === btn.dataset.jpReplace);
            if (!row) return;
            await ensureSemesterScopedData(row.academic_year_id || state.selectedAyId);
            await refreshGlobalPeriodCache();
            clearDateError('jpRepDate');
            clearDateError('jpRepEnd');
            state.modal = {
              type: 'replace',
              oldScheduleId: row.schedule_id,
              tanggalEfektif: todayJakarta() > row.berlaku_mulai ? todayJakarta() : row.berlaku_mulai,
              assignmentId: row.assignment_id,
              dayOfWeek: String(row.day_of_week),
              jamMulai: String(row.jam_mulai),
              jamSelesai: String(row.jam_selesai),
              berlakuSampai: row.berlaku_sampai || '',
              busy: false,
              error: ''
            };
            render();
          };
        });

        // --- TAB KELOLA ---
        const formAssign = $q('jpFormAssignment');
        if (formAssign) formAssign.onchange = () => { state.form.assignmentId = formAssign.value; };
        const formDay = $q('jpFormDay');
        if (formDay) {
          formDay.onchange = () => {
            state.form.dayOfWeek = formDay.value;
            syncFormDefaultDayAndJam();
            render();
          };
        }
        const formJamMulai = $q('jpFormJamMulai');
        if (formJamMulai) {
          formJamMulai.onchange = () => {
            state.form.jamMulai = formJamMulai.value;
            if (Number(state.form.jamSelesai) < Number(state.form.jamMulai)) {
              state.form.jamSelesai = state.form.jamMulai;
            }
            render();
          };
        }
        const formJamSelesai = $q('jpFormJamSelesai');
        if (formJamSelesai) formJamSelesai.onchange = () => { state.form.jamSelesai = formJamSelesai.value; };
        bindDateField('jpFormStart', {
          required: true,
          getIso: () => state.form.berlakuMulai,
          setIso: (v) => { state.form.berlakuMulai = v; }
        });
        bindDateField('jpFormEnd', {
          getIso: () => state.form.berlakuSampai,
          setIso: (v) => { state.form.berlakuSampai = v; }
        });

        const createForm = $q('jpCreateScheduleForm');
        if (createForm) {
          createForm.onsubmit = async (e) => {
            e.preventDefault();
            const f = state.form;
            f.error = '';
            f.success = '';
            f.warning = null;

            const c1 = syncAndValidateDate('jpFormStart', { required: true, setIso: (v) => { f.berlakuMulai = v; } });
            const c2 = syncAndValidateDate('jpFormEnd', { setIso: (v) => { f.berlakuSampai = v; } });
            if (!c1.ok || !c2.ok) { f.error = !c1.ok ? c1.error : c2.error; render(); return; }

            const jm = Number(f.jamMulai);
            const js = Number(f.jamSelesai);
            if (!state.selectedAyId) { f.error = 'Pilih semester terlebih dahulu.'; render(); return; }
            if (!f.assignmentId) { f.error = 'Pilih pembagian mengajar aktif.'; render(); return; }
            if (!f.dayOfWeek) { f.error = 'Pilih hari belajar aktif.'; render(); return; }
            if (!Number.isInteger(jm) || !Number.isInteger(js) || js < jm) {
              f.error = 'Jam ke selesai tidak boleh lebih kecil dari jam ke mulai.';
              render();
              return;
            }
            if (!isValidIsoDate(f.berlakuMulai)) { f.error = 'Tanggal berlaku mulai tidak valid.'; render(); return; }
            if (f.berlakuSampai && f.berlakuSampai < f.berlakuMulai) {
              f.error = 'Tanggal berlaku sampai tidak boleh lebih awal dari berlaku mulai.';
              render();
              return;
            }

            f.saving = true;
            render();
            try {
              const res = await callApi('save_schedule', {
                academic_year_id: state.selectedAyId,
                day_of_week: Number(f.dayOfWeek),
                jam_mulai: jm,
                jam_selesai: js,
                assignment_id: f.assignmentId,
                berlaku_mulai: f.berlakuMulai,
                berlaku_sampai: optNull(f.berlakuSampai)
              });
              if (!isAlive()) return;
              if (res && Array.isArray(res.warnings) && res.warnings.length > 0) {
                f.warning = res;
                f.success = '';
              } else {
                f.success = 'Jadwal pelajaran berhasil disimpan.';
              }
            } catch (err) {
              if (!isAlive()) return;
              f.error = err.message || 'Gagal menyimpan jadwal.';
            } finally {
              if (!isAlive()) return;
              f.saving = false;
              render();
            }
          };
        }

        // --- TAB UNFILLED ---
        bindDateField('jpUfStart', {
          required: true,
          getIso: () => state.unfilled.tanggalMulai,
          setIso: (v) => { state.unfilled.tanggalMulai = v; }
        });
        bindDateField('jpUfEnd', {
          required: true,
          getIso: () => state.unfilled.tanggalSelesai,
          setIso: (v) => { state.unfilled.tanggalSelesai = v; }
        });
        const ufAy = $q('jpUfAy');
        if (ufAy) ufAy.onchange = () => { state.unfilled.academicYearId = ufAy.value; };
        const ufClass = $q('jpUfClass');
        if (ufClass) ufClass.onchange = () => { state.unfilled.classId = ufClass.value; };
        const ufLoadBtn = $q('jpUfLoadBtn');
        if (ufLoadBtn) ufLoadBtn.onclick = refreshUnfilled;

        // --- TAB PENGATURAN ---
        container.querySelectorAll('[data-jp-sub]').forEach((btn) => {
          btn.onclick = async () => {
            state.settings.subTab = btn.dataset.jpSub;
            await refreshCurrentTab();
          };
        });

        container.querySelectorAll('[data-jp-day-check]').forEach((cb) => {
          cb.onchange = () => {
            const dow = Number(cb.dataset.jpDayCheck);
            state.settings.daysDraft[dow] = Boolean(cb.checked);
          };
        });

        const daysForm = $q('jpDaysForm');
        if (daysForm) {
          daysForm.onsubmit = async (e) => {
            e.preventDefault();
            const st = state.settings;
            st.daysError = '';
            st.daysSuccess = '';
            st.daysSaving = true;
            render();
            try {
              const days = [1, 2, 3, 4, 5, 6, 7].map((d) => ({
                day_of_week: d,
                is_active: Boolean(st.daysDraft[d])
              }));
              await callApi('save_school_days', { days });
              if (!isAlive()) return;
              await refreshGlobalPeriodCache();
              st.daysSuccess = 'Pengaturan hari belajar berhasil disimpan.';
            } catch (err) {
              if (!isAlive()) return;
              st.daysError = err.message || 'Gagal menyimpan hari belajar.';
            } finally {
              if (!isAlive()) return;
              st.daysSaving = false;
              render();
            }
          };
        }

        // Holidays
        bindDateField('jpHolStart', {
          required: true,
          getIso: () => state.settings.holidayForm.tanggalMulai,
          setIso: (v) => { state.settings.holidayForm.tanggalMulai = v; }
        });
        bindDateField('jpHolEnd', {
          getIso: () => state.settings.holidayForm.tanggalSelesai,
          setIso: (v) => { state.settings.holidayForm.tanggalSelesai = v; }
        });
        const holKet = $q('jpHolKet');
        if (holKet) holKet.oninput = () => { state.settings.holidayForm.keterangan = holKet.value; };
        const holActive = $q('jpHolActive');
        if (holActive) holActive.onchange = () => { state.settings.holidayForm.isActive = Boolean(holActive.checked); };
        const holResetBtn = $q('jpHolResetBtn');
        if (holResetBtn) {
          holResetBtn.onclick = () => {
            clearDateError('jpHolStart');
            clearDateError('jpHolEnd');
            state.settings.holidayForm = {
              holidayId: '', tanggalMulai: todayJakarta(), tanggalSelesai: '', keterangan: '', isActive: true, saving: false, error: '', success: ''
            };
            render();
          };
        }
        const holForm = $q('jpHolidayForm');
        if (holForm) {
          holForm.onsubmit = async (e) => {
            e.preventDefault();
            const hf = state.settings.holidayForm;
            hf.error = '';
            hf.success = '';
            const c1 = syncAndValidateDate('jpHolStart', { required: true, setIso: (v) => { hf.tanggalMulai = v; } });
            const c2 = syncAndValidateDate('jpHolEnd', { setIso: (v) => { hf.tanggalSelesai = v; } });
            if (!c1.ok || !c2.ok) {
              hf.error = !c1.ok ? c1.error : c2.error;
              render();
              return;
            }
            const start = String(hf.tanggalMulai || '').trim();
            const end = optNull(hf.tanggalSelesai) || start;
            const ket = String(hf.keterangan || '').trim();
            if (!isValidIsoDate(start) || !isValidIsoDate(end)) {
              hf.error = 'Format tanggal libur tidak valid.';
              render();
              return;
            }
            if (end < start) {
              hf.error = 'Tanggal selesai libur tidak boleh lebih awal dari tanggal mulai.';
              render();
              return;
            }
            if (!ket || ket.length > MAX_SHORT_TEXT_LENGTH) {
              hf.error = `Keterangan wajib diisi (maks. ${MAX_SHORT_TEXT_LENGTH} karakter).`;
              render();
              return;
            }
            hf.saving = true;
            render();
            try {
              await callApi('save_school_holiday', {
                holiday_id: optNull(hf.holidayId),
                tanggal_mulai: start,
                tanggal_selesai: end,
                keterangan: ket,
                is_active: Boolean(hf.isActive)
              });
              if (!isAlive()) return;
              const wasEdit = Boolean(hf.holidayId);
              state.settings.holidayForm = {
                holidayId: '', tanggalMulai: todayJakarta(), tanggalSelesai: '', keterangan: '', isActive: true, saving: false,
                error: '', success: wasEdit ? 'Hari libur berhasil diperbarui.' : 'Hari libur berhasil ditambahkan.'
              };
              await refreshHolidays();
            } catch (err) {
              if (!isAlive()) return;
              hf.error = err.message || 'Gagal menyimpan hari libur.';
              hf.saving = false;
              render();
            }
          };
        }
        bindDateField('jpHolFilterStart', {
          getIso: () => state.settings.holidaysFilterStart,
          setIso: (v) => { state.settings.holidaysFilterStart = v; }
        });
        bindDateField('jpHolFilterEnd', {
          getIso: () => state.settings.holidaysFilterEnd,
          setIso: (v) => { state.settings.holidaysFilterEnd = v; }
        });
        const holInc = $q('jpHolIncludeInactive');
        if (holInc) holInc.onchange = () => { state.settings.holidaysIncludeInactive = Boolean(holInc.checked); };
        const holLoadBtn = $q('jpHolLoadBtn');
        if (holLoadBtn) holLoadBtn.onclick = refreshHolidays;

        container.querySelectorAll('[data-jp-hol-edit]').forEach((btn) => {
          btn.onclick = () => {
            const h = state.settings.holidays.find((x) => x.holiday_id === btn.dataset.jpHolEdit);
            if (!h) return;
            clearDateError('jpHolStart');
            clearDateError('jpHolEnd');
            state.settings.holidayForm = {
              holidayId: h.holiday_id,
              tanggalMulai: h.tanggal_mulai,
              tanggalSelesai: h.tanggal_selesai === h.tanggal_mulai ? '' : h.tanggal_selesai,
              keterangan: h.keterangan || '',
              isActive: h.is_active === true,
              saving: false,
              error: '',
              success: ''
            };
            render();
          };
        });
        container.querySelectorAll('[data-jp-hol-cancel]').forEach((btn) => {
          btn.onclick = () => {
            const h = state.settings.holidays.find((x) => x.holiday_id === btn.dataset.jpHolCancel);
            if (!h) return;
            state.modal = {
              type: 'confirm',
              title: 'Batalkan Hari Libur',
              message: `Batalkan hari libur "${h.keterangan}" (${formatDateID(h.tanggal_mulai)})?`,
              confirmLabel: 'Ya, Batalkan',
              busy: false,
              error: '',
              onConfirm: async () => {
                await callApi('cancel_school_holiday', { holiday_id: h.holiday_id });
                state.modal = null;
                await refreshHolidays();
              }
            };
            render();
          };
        });

        // Lesson Periods
        const perDay = $q('jpPerDay');
        if (perDay) perDay.onchange = () => { state.settings.periodForm.dayOfWeek = perDay.value; };
        const perJam = $q('jpPerJamKe');
        if (perJam) perJam.oninput = () => { state.settings.periodForm.jamKe = perJam.value; };
        const perStart = $q('jpPerStart');
        if (perStart) perStart.onchange = () => { state.settings.periodForm.waktuMulai = perStart.value; };
        const perEnd = $q('jpPerEnd');
        if (perEnd) perEnd.onchange = () => { state.settings.periodForm.waktuSelesai = perEnd.value; };
        const perLabel = $q('jpPerLabel');
        if (perLabel) perLabel.oninput = () => { state.settings.periodForm.label = perLabel.value; };
        const perBreak = $q('jpPerBreak');
        if (perBreak) {
          perBreak.onchange = () => {
            state.settings.periodForm.isBreak = Boolean(perBreak.checked);
            if (state.settings.periodForm.isBreak) state.settings.periodForm.jamKe = '';
            render();
          };
        }
        const perActive = $q('jpPerActive');
        if (perActive) perActive.onchange = () => { state.settings.periodForm.isActive = Boolean(perActive.checked); };
        const perResetBtn = $q('jpPerResetBtn');
        if (perResetBtn) {
          perResetBtn.onclick = () => {
            state.settings.periodForm = {
              lessonPeriodId: '', dayOfWeek: state.settings.periodsFilterDay || '1', isBreak: false, jamKe: '1', label: '',
              waktuMulai: '07:00', waktuSelesai: '07:45', isActive: true, saving: false, error: '', success: ''
            };
            render();
          };
        }
        const perForm = $q('jpPeriodForm');
        if (perForm) {
          perForm.onsubmit = async (e) => {
            e.preventDefault();
            const pf = state.settings.periodForm;
            pf.error = '';
            pf.success = '';
            const w1 = formatTimeShort(pf.waktuMulai);
            const w2 = formatTimeShort(pf.waktuSelesai);
            if (!isValidHHMM(w1) || !isValidHHMM(w2)) {
              pf.error = 'Waktu mulai dan selesai wajib berformat HH:MM.';
              render();
              return;
            }
            if (w2 <= w1) {
              pf.error = 'Waktu selesai harus lebih besar dari waktu mulai.';
              render();
              return;
            }
            const label = String(pf.label || '').trim();
            if (label.length > MAX_LABEL_LENGTH) {
              pf.error = `Label maksimal ${MAX_LABEL_LENGTH} karakter.`;
              render();
              return;
            }
            let jamVal = null;
            if (!pf.isBreak) {
              const n = Number(pf.jamKe);
              if (!Number.isInteger(n) || n < 1 || n > 20) {
                pf.error = 'Nomor jam pelajaran harus bilangan bulat 1–20.';
                render();
                return;
              }
              jamVal = n;
            }
            pf.saving = true;
            render();
            try {
              await callApi('save_lesson_period', {
                lesson_period_id: optNull(pf.lessonPeriodId),
                day_of_week: Number(pf.dayOfWeek),
                is_break: Boolean(pf.isBreak),
                jam_ke: pf.isBreak ? null : jamVal,
                label: optNull(label),
                waktu_mulai: w1,
                waktu_selesai: w2,
                is_active: Boolean(pf.isActive)
              });
              if (!isAlive()) return;
              const wasEdit = Boolean(pf.lessonPeriodId);
              await refreshGlobalPeriodCache();
              state.settings.periodForm = {
                lessonPeriodId: '', dayOfWeek: pf.dayOfWeek, isBreak: false, jamKe: pf.isBreak ? '1' : String(Math.min(20, (jamVal || 0) + 1)),
                label: '', waktuMulai: w2, waktuSelesai: w2, isActive: true, saving: false,
                error: '', success: wasEdit ? 'Jam pelajaran berhasil diperbarui.' : 'Jam pelajaran berhasil ditambahkan.'
              };
              await refreshPeriodsSettings();
            } catch (err) {
              if (!isAlive()) return;
              pf.error = err.message || 'Gagal menyimpan jam pelajaran.';
              pf.saving = false;
              render();
            }
          };
        }
        const perFDay = $q('jpPerFilterDay');
        if (perFDay) perFDay.onchange = () => { state.settings.periodsFilterDay = perFDay.value; };
        const perInc = $q('jpPerIncludeInactive');
        if (perInc) perInc.onchange = () => { state.settings.periodsIncludeInactive = Boolean(perInc.checked); };
        const perLoadBtn = $q('jpPerLoadBtn');
        if (perLoadBtn) perLoadBtn.onclick = refreshPeriodsSettings;

        container.querySelectorAll('[data-jp-per-edit]').forEach((btn) => {
          btn.onclick = () => {
            const p = state.settings.periodsRows.find((x) => x.lesson_period_id === btn.dataset.jpPerEdit);
            if (!p) return;
            state.settings.periodForm = {
              lessonPeriodId: p.lesson_period_id,
              dayOfWeek: String(p.day_of_week),
              isBreak: p.is_break === true,
              jamKe: p.is_break ? '' : String(p.jam_ke ?? ''),
              label: p.label || '',
              waktuMulai: formatTimeShort(p.waktu_mulai),
              waktuSelesai: formatTimeShort(p.waktu_selesai),
              isActive: p.is_active === true,
              saving: false,
              error: '',
              success: ''
            };
            render();
          };
        });
        container.querySelectorAll('[data-jp-per-cancel]').forEach((btn) => {
          btn.onclick = () => {
            const p = state.settings.periodsRows.find((x) => x.lesson_period_id === btn.dataset.jpPerCancel);
            if (!p) return;
            const label = p.is_break ? `Istirahat ${formatTimeShort(p.waktu_mulai)}–${formatTimeShort(p.waktu_selesai)}` : `Jam ke-${p.jam_ke} (${DAY_NAMES[Number(p.day_of_week)] || ''})`;
            state.modal = {
              type: 'confirm',
              title: 'Batalkan Jam Pelajaran',
              message: `Batalkan slot ${label}?`,
              confirmLabel: 'Ya, Batalkan',
              busy: false,
              error: '',
              onConfirm: async () => {
                await callApi('cancel_lesson_period', { lesson_period_id: p.lesson_period_id });
                state.modal = null;
                await refreshGlobalPeriodCache();
                await refreshPeriodsSettings();
              }
            };
            render();
          };
        });

        // --- MODALS ---
        const closeBtn = $q('jpModalCloseBtn');
        if (closeBtn) {
          closeBtn.onclick = () => {
            if (state.modal && state.modal.busy) return;
            clearDateError('jpEndDate');
            clearDateError('jpRepDate');
            clearDateError('jpRepEnd');
            state.modal = null;
            render();
          };
        }
        const confirmBtn = $q('jpModalConfirmBtn');
        if (confirmBtn && state.modal && state.modal.type === 'confirm') {
          confirmBtn.onclick = async () => {
            if (state.modal.busy) return;
            state.modal.busy = true;
            state.modal.error = '';
            render();
            try {
              await state.modal.onConfirm();
            } catch (err) {
              if (!isAlive() || !state.modal) return;
              state.modal.busy = false;
              state.modal.error = err.message || 'Gagal memproses permintaan.';
              render();
            }
          };
        }
        if (state.modal && state.modal.type === 'end') {
          bindDateField('jpEndDate', {
            required: true,
            getIso: () => state.modal.berlakuSampai,
            setIso: (v) => { state.modal.berlakuSampai = v; }
          });
        }
        const endForm = $q('jpEndForm');
        if (endForm && state.modal && state.modal.type === 'end') {
          endForm.onsubmit = async (e) => {
            e.preventDefault();
            const m = state.modal;
            const chk = syncAndValidateDate('jpEndDate', { required: true, setIso: (v) => { m.berlakuSampai = v; } });
            if (!chk.ok) {
              m.error = chk.error;
              render();
              return;
            }
            if (!isValidIsoDate(m.berlakuSampai)) {
              m.error = 'Tanggal berakhir tidak valid.';
              render();
              return;
            }
            if (m.berlakuMulai && m.berlakuSampai < m.berlakuMulai) {
              m.error = 'Tanggal berakhir tidak boleh lebih awal dari tanggal mulai berlaku.';
              render();
              return;
            }
            m.busy = true;
            m.error = '';
            render();
            try {
              await callApi('end_schedule', {
                schedule_id: m.scheduleId,
                berlaku_sampai: m.berlakuSampai
              });
              if (!isAlive()) return;
              state.modal = null;
              state.list.notice = { type: 'ok', text: 'Jadwal berhasil diakhiri.' };
              state.list.warning = null;
              await refreshScheduleList();
            } catch (err) {
              if (!isAlive() || !state.modal) return;
              m.busy = false;
              m.error = err.message || 'Gagal mengakhiri jadwal.';
              render();
            }
          };
        }

        if (state.modal && state.modal.type === 'replace') {
          bindDateField('jpRepDate', {
            required: true,
            getIso: () => state.modal.tanggalEfektif,
            setIso: (v) => { state.modal.tanggalEfektif = v; }
          });
          bindDateField('jpRepEnd', {
            getIso: () => state.modal.berlakuSampai,
            setIso: (v) => { state.modal.berlakuSampai = v; }
          });
        }
        const repAssign = $q('jpRepAssignment');
        if (repAssign && state.modal && state.modal.type === 'replace') {
          repAssign.onchange = () => { state.modal.assignmentId = repAssign.value; };
        }
        const repDay = $q('jpRepDay');
        if (repDay && state.modal && state.modal.type === 'replace') {
          repDay.onchange = () => {
            state.modal.dayOfWeek = repDay.value;
            const slots = getActiveLessonSlotsForDay(state.modal.dayOfWeek);
            state.modal.jamMulai = slots.length ? String(slots[0].jam_ke) : '';
            state.modal.jamSelesai = state.modal.jamMulai;
            render();
          };
        }
        const repJm = $q('jpRepJamMulai');
        if (repJm && state.modal && state.modal.type === 'replace') {
          repJm.onchange = () => {
            state.modal.jamMulai = repJm.value;
            if (Number(state.modal.jamSelesai) < Number(state.modal.jamMulai)) {
              state.modal.jamSelesai = state.modal.jamMulai;
            }
            render();
          };
        }
        const repJs = $q('jpRepJamSelesai');
        if (repJs && state.modal && state.modal.type === 'replace') {
          repJs.onchange = () => { state.modal.jamSelesai = repJs.value; };
        }
        const repForm = $q('jpReplaceForm');
        if (repForm && state.modal && state.modal.type === 'replace') {
          repForm.onsubmit = async (e) => {
            e.preventDefault();
            const m = state.modal;
            const c1 = syncAndValidateDate('jpRepDate', { required: true, setIso: (v) => { m.tanggalEfektif = v; } });
            const c2 = syncAndValidateDate('jpRepEnd', { setIso: (v) => { m.berlakuSampai = v; } });
            if (!c1.ok || !c2.ok) {
              m.error = !c1.ok ? c1.error : c2.error;
              render();
              return;
            }
            const jm = Number(m.jamMulai);
            const js = Number(m.jamSelesai);
            if (!isValidIsoDate(m.tanggalEfektif)) { m.error = 'Tanggal efektif tidak valid.'; render(); return; }
            if (m.berlakuSampai && m.berlakuSampai < m.tanggalEfektif) {
              m.error = 'Tanggal berlaku sampai tidak boleh lebih awal dari tanggal efektif.';
              render();
              return;
            }
            if (!Number.isInteger(jm) || !Number.isInteger(js) || js < jm) {
              m.error = 'Jam ke selesai tidak boleh lebih kecil dari jam ke mulai.';
              render();
              return;
            }
            m.busy = true;
            m.error = '';
            render();
            try {
              const res = await callApi('replace_schedule', {
                old_schedule_id: m.oldScheduleId,
                tanggal_efektif: m.tanggalEfektif,
                day_of_week: Number(m.dayOfWeek),
                jam_mulai: jm,
                jam_selesai: js,
                assignment_id: m.assignmentId,
                berlaku_sampai: optNull(m.berlakuSampai)
              });
              if (!isAlive()) return;
              state.modal = null;
              if (res && Array.isArray(res.warnings) && res.warnings.length > 0) {
                state.list.warning = res;
                state.list.notice = null;
              } else {
                state.list.warning = null;
                state.list.notice = { type: 'ok', text: 'Perubahan jadwal efektif berhasil disimpan.' };
              }
              await refreshScheduleList();
            } catch (err) {
              if (!isAlive() || !state.modal) return;
              m.busy = false;
              m.error = err.message || 'Gagal menyimpan perubahan jadwal.';
              render();
            }
          };
        }
      }

      await loadBaseData();
    }
  };
})();
