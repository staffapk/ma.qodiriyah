(() => {
  'use strict';

  const READ_ROLES = ['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS', 'GURU_MAPEL'];
  const OVERVIEW_ROLES = ['SERVER', 'WAKA_KURIKULUM', 'KEPALA_SEKOLAH', 'WALI_KELAS'];
  const TP_MANAGE_ROLES = ['SERVER', 'WAKA_KURIKULUM', 'GURU_MAPEL'];
  const KKTP_ROLES = ['SERVER', 'WAKA_KURIKULUM'];

  const JENIS_META = {
    FORMATIF: { label: 'Formatif', short: 'Formatif', cls: 'pn-badge-muted' },
    SUMATIF_MATERI: { label: 'Sumatif Materi', short: 'Sumatif Materi', cls: 'pn-badge-info' },
    STS: { label: 'Sumatif Tengah Semester (STS)', short: 'STS', cls: 'pn-badge-warn' },
    ASAS: { label: 'Sumatif Akhir Semester (ASAS)', short: 'ASAS', cls: 'pn-badge-navy' }
  };

  const CALENDAR_SVG =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>' +
    '<line x1="16" y1="2" x2="16" y2="6"></line>' +
    '<line x1="8" y1="2" x2="8" y2="6"></line>' +
    '<line x1="3" y1="10" x2="21" y2="10"></line>' +
    '</svg>';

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
      const wib = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 7 * 3600000);
      return `${wib.getUTCFullYear()}-${String(wib.getUTCMonth() + 1).padStart(2, '0')}-${String(wib.getUTCDate()).padStart(2, '0')}`;
    }
  }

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

  function formatDateID(iso) {
    const f = isoToDDMMYYYY(iso);
    return f || (iso ? String(iso) : '-');
  }

  function formatDateTimeID(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}-${mm}-${yy} ${hh}:${mi}`;
  }

  function normalizeDateInputText(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    if (/^\d{8}$/.test(s)) return `${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 8)}`;
    return s;
  }

  function parseDDMMYYYY(raw) {
    const normalized = normalizeDateInputText(raw);
    if (!normalized) return { ok: true, empty: true, iso: '', display: '', error: '' };
    const m = normalized.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!m) {
      return { ok: false, empty: false, iso: '', display: normalized, error: 'Format tanggal harus DD-MM-YYYY (contoh: 15-08-2026).' };
    }
    const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (y < 1900 || y > 2100 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
      return { ok: false, empty: false, iso: '', display: normalized, error: 'Tanggal tidak valid.' };
    }
    return { ok: true, empty: false, iso: `${m[3]}-${m[2]}-${m[1]}`, display: `${m[1]}-${m[2]}-${m[3]}`, error: '' };
  }

  function renderDateFieldHtml({ id, isoValue, required = false, rawValue = null, error = '' }) {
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
               ${required ? 'required' : ''} />
        <button type="button" class="sp-date-btn" data-sp-date-btn="${esc(id)}" aria-label="Pilih tanggal dari kalender" title="Pilih dari kalender">
          ${CALENDAR_SVG}
          <input type="date"
                 class="sp-date-native"
                 tabindex="-1"
                 aria-hidden="true"
                 value="${esc(nativeVal)}"
                 data-sp-date-native="${esc(id)}" />
        </button>
      </div>
      <div class="sp-date-err" id="${esc(id)}Err" role="alert" ${error ? '' : 'hidden'}>${esc(error || '')}</div>
    `;
  }

  function bindDateWidget(root, id, onValidIso) {
    const textEl = root.querySelector(`[data-sp-date-text="${id}"]`);
    const nativeEl = root.querySelector(`[data-sp-date-native="${id}"]`);
    const errEl = root.querySelector(`#${id}Err`);
    if (!textEl) return;

    const showErr = (msg) => {
      textEl.classList.toggle('sp-date-invalid', Boolean(msg));
      if (errEl) {
        errEl.textContent = msg || '';
        errEl.hidden = !msg;
      }
    };

    textEl.addEventListener('blur', () => {
      const parsed = parseDDMMYYYY(textEl.value);
      if (!parsed.ok) {
        showErr(parsed.error);
        if (onValidIso) onValidIso('', textEl.value, parsed.error);
        return;
      }
      showErr('');
      textEl.value = parsed.display;
      if (nativeEl) nativeEl.value = parsed.iso;
      if (onValidIso) onValidIso(parsed.iso, parsed.display, '');
    });

    textEl.addEventListener('input', () => {
      if (textEl.classList.contains('sp-date-invalid')) {
        const parsed = parseDDMMYYYY(textEl.value);
        if (parsed.ok) {
          showErr('');
          if (nativeEl) nativeEl.value = parsed.iso;
          if (onValidIso) onValidIso(parsed.iso, parsed.display, '');
        }
      }
    });

    if (nativeEl) {
      nativeEl.addEventListener('change', () => {
        const iso = String(nativeEl.value || '').trim();
        if (!iso) return;
        const disp = isoToDDMMYYYY(iso);
        textEl.value = disp;
        showErr('');
        if (onValidIso) onValidIso(iso, disp, '');
      });
    }
  }

  function normalizeTingkatKey(val) {
    return String(val ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  }

  function semesterLabel(ay) {
    if (!ay) return '-';
    const sem = Number(ay.semester) === 1 ? 'Ganjil' : Number(ay.semester) === 2 ? 'Genap' : ay.semester;
    return `${ay.nama} — Sem. ${sem}${ay.is_active ? ' (Aktif)' : ' (Arsip)'}`;
  }

  function computeEffectivePreview(asliRaw, remRaw, kktp, capMode, jenis) {
    if (asliRaw === null || asliRaw === undefined || asliRaw === '') return null;
    const asli = Number(asliRaw);
    if (!Number.isInteger(asli) || asli < 0 || asli > 100) return null;
    if (jenis === 'FORMATIF') return asli;
    if (remRaw === null || remRaw === undefined || remRaw === '') return asli;
    const rem = Number(remRaw);
    if (!Number.isInteger(rem) || rem < 0 || rem > 100) return asli;
    if (capMode === 'NILAI_TERTINGGI') return Math.max(asli, rem);
    return Math.max(asli, Math.min(rem, Number(kktp || 75)));
  }

  function parseScoreIntOrNull(raw) {
    const s = String(raw ?? '').trim();
    if (s === '') return { ok: true, value: null };
    if (!/^\d{1,3}$/.test(s)) return { ok: false, error: 'Nilai harus bilangan bulat 0–100 (tanpa desimal).' };
    const n = parseInt(s, 10);
    if (n < 0 || n > 100) return { ok: false, error: 'Nilai harus antara 0 sampai 100.' };
    return { ok: true, value: n };
  }

  function renderStateBox(type, title, detail = '') {
    const cls = type === 'error' ? 'state-error' : type === 'empty' ? 'state-empty' : 'state-loading';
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
    const cls = type === 'ok' ? 'alert-ok' : type === 'info' ? 'alert-info' : 'alert-err';
    return `<div class="alert ${cls}" role="alert">${esc(message)}</div>`;
  }

  function targetKey(t) {
    return `${t.class_id}::${t.subject_id}`;
  }

  function uniqueSubjectsFromTargets(targets) {
    const map = new Map();
    (targets || []).forEach((t) => {
      if (t.subject_id && !map.has(t.subject_id)) {
        map.set(t.subject_id, { subject_id: t.subject_id, kode: t.subject_kode || '', nama: t.subject_nama || t.subject_id });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }

  function uniqueTingkatFromTargets(targets) {
    const map = new Map();
    (targets || []).forEach((t) => {
      const k = normalizeTingkatKey(t.tingkat_key || t.tingkat);
      if (k && !map.has(k)) map.set(k, { key: k, label: t.tingkat || k });
    });
    return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key, 'id'));
  }

  function uniqueClassesFromTargets(targets) {
    const map = new Map();
    (targets || []).forEach((t) => {
      if (t.class_id && !map.has(t.class_id)) {
        map.set(t.class_id, { class_id: t.class_id, nama_kelas: t.nama_kelas || t.class_id, tingkat: t.tingkat || '' });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.nama_kelas.localeCompare(b.nama_kelas, 'id'));
  }

  function predikatBadgeClass(pred) {
    if (pred === 'A') return 'pn-badge-ok';
    if (pred === 'B') return 'pn-badge-info';
    if (pred === 'C') return 'pn-badge-warn';
    if (pred === 'D') return 'pn-badge-danger';
    return 'pn-badge-muted';
  }

  function remedialModeLabel(mode) {
    return mode === 'NILAI_TERTINGGI' ? 'Nilai Tertinggi' : 'Dibatasi Maks. KKTP';
  }

  let activeLoadSeq = 0;

  window.SP_PENILAIAN = {
    async load(container, session = {}) {
      if (!container) return;
      const mySeq = ++activeLoadSeq;
      const isAlive = () => mySeq === activeLoadSeq && container.isConnected;

      if (!hasAnyRole(session, READ_ROLES)) {
        container.innerHTML = `
          <div class="card">
            <h3>Penilaian & Nilai Rapor</h3>
            ${renderStateBox('error', 'Akses Ditolak', 'Modul Penilaian hanya dapat diakses oleh SERVER, Waka Kurikulum, Kepala Sekolah, Wali Kelas, dan Guru Mapel.')}
          </div>
        `;
        return;
      }

      const isServer = hasRole(session, 'SERVER');
      const isWaka = hasRole(session, 'WAKA_KURIKULUM');
      const canOverview = hasAnyRole(session, OVERVIEW_ROLES);
      const canManageTpRole = hasAnyRole(session, TP_MANAGE_ROLES);
      const canManageKktp = hasAnyRole(session, KKTP_ROLES);

      const tabs = [
        { id: 'nilai', label: 'Penilaian & Nilai' },
        { id: 'rekap', label: 'Rekap Rapor' },
        { id: 'tp', label: 'Tujuan Pembelajaran' }
      ];
      if (canOverview) tabs.push({ id: 'pantau', label: 'Pantau & Rapor Terkunci' });
      if (canManageKktp) tabs.push({ id: 'pengaturan', label: 'Bobot & KKTP' });

      const st = {
        activeTab: 'nilai',
        flash: null,
        semesters: [],
        academicYearId: '',
        targets: [],
        selectedTargetKey: '',
        settings: null,
        kktpList: [],
        tpList: [],
        tpFilterSubject: '',
        tpFilterTingkat: '',
        tpIncludeInactive: false,
        tpEditing: null,
        tpLoading: false,
        tpError: '',
        assessments: [],
        assessmentFilterJenis: '',
        assessmentIncludeInactive: false,
        assessmentsLoading: false,
        assessmentsError: '',
        selectedAssessmentId: '',
        scoreData: null,
        scoreDraft: {},
        scoreLoading: false,
        scoreError: '',
        scoreSaving: false,
        gradesData: null,
        gradesLoading: false,
        gradesError: '',
        expandedStudentIds: new Set(),
        overviewList: [],
        overviewFilterClass: '',
        overviewLoading: false,
        overviewError: '',
        raporLockedList: null,
        raporFilterStudent: '',
        raporLoading: false,
        raporError: '',
        modal: null
      };

      const setFlash = (type, message) => {
        st.flash = message ? { type, message } : null;
      };

      const getCurrentSemester = () => st.semesters.find((s) => s.academic_year_id === st.academicYearId) || null;
      const getCurrentTarget = () => st.targets.find((t) => targetKey(t) === st.selectedTargetKey) || null;

      const canEditTargetTp = (subjectId, tingkat) => {
        if (isServer) return true;
        const sem = getCurrentSemester();
        if (!sem || !sem.is_active) return false;
        if (st.settings && st.settings.semester_locked) return false;
        if (isWaka) return true;
        if (!canManageTpRole) return false;
        const key = normalizeTingkatKey(tingkat);
        return st.targets.some(
          (t) =>
            t.subject_id === subjectId &&
            normalizeTingkatKey(t.tingkat_key || t.tingkat) === key &&
            t.teacher_user_id === session.user_id
        );
      };

      const ensureValidTargetSelection = () => {
        if (!st.targets.length) {
          st.selectedTargetKey = '';
          return;
        }
        const exists = st.targets.some((t) => targetKey(t) === st.selectedTargetKey);
        if (!exists) st.selectedTargetKey = targetKey(st.targets[0]);
      };

      const loadSemesters = async () => {
        const list = await callApi('get_penilaian_semesters');
        if (!isAlive()) return;
        st.semesters = Array.isArray(list) ? list : [];
        if (!st.semesters.length) {
          st.academicYearId = '';
          return;
        }
        const active = st.semesters.find((s) => s.is_active);
        st.academicYearId = (active || st.semesters[0]).academic_year_id;
      };

      const loadSemesterContext = async () => {
        if (!st.academicYearId) {
          st.targets = [];
          st.settings = null;
          st.selectedTargetKey = '';
          return;
        }
        const [targets, settings] = await Promise.all([
          callApi('get_penilaian_targets', { academic_year_id: st.academicYearId }),
          callApi('get_grade_settings', { academic_year_id: st.academicYearId })
        ]);
        if (!isAlive()) return;
        st.targets = Array.isArray(targets) ? targets : [];
        st.settings = settings || null;
        ensureValidTargetSelection();
      };

      const loadAssessments = async () => {
        const t = getCurrentTarget();
        if (!st.academicYearId || !t) {
          st.assessments = [];
          return;
        }
        st.assessmentsLoading = true;
        st.assessmentsError = '';
        render();
        try {
          const rows = await callApi('get_assessments', {
            academic_year_id: st.academicYearId,
            class_id: t.class_id,
            subject_id: t.subject_id,
            jenis: st.assessmentFilterJenis || undefined,
            include_inactive: st.assessmentIncludeInactive
          });
          if (!isAlive()) return;
          st.assessments = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          st.assessmentsError = err.message || 'Gagal memuat daftar penilaian.';
          st.assessments = [];
        } finally {
          if (isAlive()) {
            st.assessmentsLoading = false;
            render();
          }
        }
      };

      const loadScores = async (assessmentId) => {
        st.selectedAssessmentId = assessmentId;
        st.scoreLoading = true;
        st.scoreError = '';
        st.scoreData = null;
        st.scoreDraft = {};
        render();
        try {
          const data = await callApi('get_assessment_scores', { assessment_id: assessmentId });
          if (!isAlive()) return;
          st.scoreData = data;
          const draft = {};
          (data && Array.isArray(data.students) ? data.students : []).forEach((s) => {
            draft[s.student_id] = {
              nilai_asli: s.nilai_asli === null || s.nilai_asli === undefined ? '' : String(s.nilai_asli),
              nilai_remedial: s.nilai_remedial === null || s.nilai_remedial === undefined ? '' : String(s.nilai_remedial),
              is_excluded: Boolean(s.is_excluded),
              excluded_reason: s.excluded_reason || '',
              catatan: s.catatan || ''
            };
          });
          st.scoreDraft = draft;
        } catch (err) {
          if (!isAlive()) return;
          st.scoreError = err.message || 'Gagal memuat nilai siswa.';
        } finally {
          if (isAlive()) {
            st.scoreLoading = false;
            render();
          }
        }
      };

      const loadClassGrades = async () => {
        const t = getCurrentTarget();
        if (!st.academicYearId || !t) {
          st.gradesData = null;
          return;
        }
        st.gradesLoading = true;
        st.gradesError = '';
        render();
        try {
          const data = await callApi('get_class_grades', {
            academic_year_id: st.academicYearId,
            class_id: t.class_id,
            subject_id: t.subject_id
          });
          if (!isAlive()) return;
          st.gradesData = data;
        } catch (err) {
          if (!isAlive()) return;
          st.gradesError = err.message || 'Gagal memuat rekap nilai rapor.';
          st.gradesData = null;
        } finally {
          if (isAlive()) {
            st.gradesLoading = false;
            render();
          }
        }
      };

      const loadTp = async () => {
        if (!st.academicYearId) {
          st.tpList = [];
          return;
        }
        st.tpLoading = true;
        st.tpError = '';
        render();
        try {
          const rows = await callApi('get_learning_objectives', {
            academic_year_id: st.academicYearId,
            subject_id: st.tpFilterSubject || undefined,
            tingkat: st.tpFilterTingkat || undefined,
            include_inactive: st.tpIncludeInactive
          });
          if (!isAlive()) return;
          st.tpList = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          st.tpError = err.message || 'Gagal memuat Tujuan Pembelajaran.';
          st.tpList = [];
        } finally {
          if (isAlive()) {
            st.tpLoading = false;
            render();
          }
        }
      };

      const loadOverview = async () => {
        if (!canOverview || !st.academicYearId) {
          st.overviewList = [];
          return;
        }
        st.overviewLoading = true;
        st.overviewError = '';
        render();
        try {
          const rows = await callApi('get_class_lock_overview', {
            academic_year_id: st.academicYearId,
            class_id: st.overviewFilterClass || undefined
          });
          if (!isAlive()) return;
          st.overviewList = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          st.overviewError = err.message || 'Gagal memuat status kunci kelas.';
          st.overviewList = [];
        } finally {
          if (isAlive()) {
            st.overviewLoading = false;
            render();
          }
        }
      };

      const loadLockedRapor = async () => {
        if (!canOverview || !st.academicYearId || !st.overviewFilterClass) {
          st.raporLockedList = null;
          return;
        }
        st.raporLoading = true;
        st.raporError = '';
        render();
        try {
          const rows = await callApi('get_locked_grades_for_rapor', {
            academic_year_id: st.academicYearId,
            class_id: st.overviewFilterClass,
            student_id: st.raporFilterStudent || undefined
          });
          if (!isAlive()) return;
          st.raporLockedList = Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (!isAlive()) return;
          st.raporError = err.message || 'Gagal memuat nilai terkunci untuk rapor.';
          st.raporLockedList = [];
        } finally {
          if (isAlive()) {
            st.raporLoading = false;
            render();
          }
        }
      };

      const loadSettingsTab = async () => {
        if (!canManageKktp || !st.academicYearId) return;
        const [settings, kktp] = await Promise.all([
          callApi('get_grade_settings', { academic_year_id: st.academicYearId }),
          callApi('get_grade_kktp', { academic_year_id: st.academicYearId })
        ]);
        if (!isAlive()) return;
        st.settings = settings || null;
        st.kktpList = Array.isArray(kktp) ? kktp : [];
        render();
      };

      const loadActiveTabData = async () => {
        if (!st.academicYearId) {
          render();
          return;
        }
        if (st.activeTab === 'nilai') {
          st.selectedAssessmentId = '';
          st.scoreData = null;
          await loadAssessments();
        } else if (st.activeTab === 'rekap') {
          await loadClassGrades();
        } else if (st.activeTab === 'tp') {
          await loadTp();
        } else if (st.activeTab === 'pantau') {
          st.raporLockedList = null;
          await loadOverview();
        } else if (st.activeTab === 'pengaturan') {
          await loadSettingsTab();
        }
      };

      const renderTargetSelectorCard = (showMeta = true) => {
        if (!st.targets.length) {
          return renderStateBox(
            'empty',
            'Belum Ada Kelas & Mapel Tersedia',
            'Belum ada pembagian mengajar aktif yang dapat Anda akses pada semester ini.'
          );
        }
        const cur = getCurrentTarget();
        const opts = st.targets.map((t) => {
          const k = targetKey(t);
          const lockTxt = t.is_locked ? ' [Terkunci]' : '';
          return `<option value="${esc(k)}" ${k === st.selectedTargetKey ? 'selected' : ''}>${esc(t.nama_kelas)} — ${esc(t.subject_nama)} (${esc(t.teacher_name || '-')})${esc(lockTxt)}</option>`;
        }).join('');

        const metaHtml = showMeta && cur && st.settings ? `
          <div class="pn-meta-strip">
            <span class="badge ${cur.is_locked ? 'pn-badge-ok' : 'pn-badge-warn'}">${cur.is_locked ? 'Nilai Terkunci' : 'Draf'}</span>
            <span class="pn-chip">KKTP: <strong>${esc(cur.kktp ?? 75)}</strong></span>
            <span class="pn-chip">Bobot: <strong>${esc(st.settings.bobot_materi)}% / ${esc(st.settings.bobot_sts)}% / ${esc(st.settings.bobot_asas)}%</strong></span>
            <span class="pn-chip">Remedial: <strong>${esc(remedialModeLabel(st.settings.remedial_cap_mode))}</strong></span>
            ${cur.semester_locked ? '<span class="badge pn-badge-danger">Semester Dikunci Penuh</span>' : ''}
          </div>
        ` : '';

        return `
          <div class="card">
            <div class="form-grid pn-target-grid">
              <div>
                <label for="pnTargetSelect">Pilih Kelas &amp; Mata Pelajaran</label>
                <select id="pnTargetSelect">${opts}</select>
              </div>
              <div class="pn-target-right">
                <span class="muted">Nilai menempel ke kelas, mapel, dan semester sehingga aman saat pergantian guru.</span>
              </div>
            </div>
            ${metaHtml}
          </div>
        `;
      };

      const renderNilaiTab = () => {
        const cur = getCurrentTarget();
        if (!cur) return renderTargetSelectorCard(false);

        if (st.selectedAssessmentId) {
          return renderScoreEditorView(cur);
        }

        const list = st.assessments;
        let bodyHtml = '';
        if (st.assessmentsLoading) {
          bodyHtml = renderStateBox('loading', 'Memuat daftar penilaian...');
        } else if (st.assessmentsError) {
          bodyHtml = renderStateBox('error', 'Gagal Memuat Penilaian', st.assessmentsError);
        } else if (!list.length) {
          bodyHtml = renderStateBox(
            'empty',
            'Belum Ada Penilaian',
            cur.can_edit
              ? 'Klik "+ Tambah Penilaian" untuk membuat Formatif, Sumatif Materi, STS, atau ASAS.'
              : 'Belum ada data penilaian pada kelas dan mata pelajaran ini.'
          );
        } else {
          bodyHtml = `
            <div class="pn-card-list">
              ${list.map((a) => {
                const meta = JENIS_META[a.jenis] || { short: a.jenis, cls: 'pn-badge-muted' };
                const objs = Array.isArray(a.objectives) ? a.objectives : [];
                return `
                  <div class="pn-item-card ${a.is_active ? '' : 'pn-item-inactive'}">
                    <div class="pn-item-head">
                      <div>
                        <div class="pn-badge-group">
                          <span class="badge ${esc(meta.cls)}">${esc(meta.short)}</span>
                          ${a.is_active ? '' : '<span class="badge pn-badge-danger">Dibatalkan</span>'}
                          <span class="muted pn-date-inline">${esc(formatDateID(a.tanggal))}</span>
                        </div>
                        <div class="pn-item-title">${esc(a.judul)}</div>
                        ${a.keterangan ? `<div class="pn-item-sub">${esc(a.keterangan)}</div>` : ''}
                        <div class="pn-item-meta">Dinilai/dikecualikan: <strong>${esc(a.scored_count || 0)}</strong> siswa</div>
                        ${objs.length ? `
                          <div class="pn-tp-chips">
                            ${objs.map((o) => `<span class="pn-tp-chip" title="${esc(o.deskripsi)}">${esc(o.kode || 'TP')}: ${esc(o.deskripsi.length > 48 ? o.deskripsi.slice(0, 48) + '…' : o.deskripsi)}</span>`).join('')}
                          </div>
                        ` : ''}
                      </div>
                      <div class="pn-item-actions-inline">
                        <button type="button" class="btn btn-primary btn-sm" data-pn-open-scores="${esc(a.assessment_id)}">
                          ${cur.can_edit && a.is_active ? 'Input Nilai' : 'Lihat Nilai'}
                        </button>
                        ${cur.can_edit && a.is_active ? `
                          <button type="button" class="btn btn-outline btn-sm" data-pn-edit-asm="${esc(a.assessment_id)}">Edit</button>
                          <button type="button" class="btn btn-danger btn-sm" data-pn-cancel-asm="${esc(a.assessment_id)}">Batalkan</button>
                        ` : ''}
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `;
        }

        return `
          ${renderTargetSelectorCard(true)}
          <div class="card">
            <div class="pn-toolbar">
              <div class="pn-toolbar-filters">
                <div>
                  <label for="pnFilterJenis">Jenis Penilaian</label>
                  <select id="pnFilterJenis">
                    <option value="">Semua Jenis</option>
                    <option value="FORMATIF" ${st.assessmentFilterJenis === 'FORMATIF' ? 'selected' : ''}>Formatif</option>
                    <option value="SUMATIF_MATERI" ${st.assessmentFilterJenis === 'SUMATIF_MATERI' ? 'selected' : ''}>Sumatif Materi</option>
                    <option value="STS" ${st.assessmentFilterJenis === 'STS' ? 'selected' : ''}>STS</option>
                    <option value="ASAS" ${st.assessmentFilterJenis === 'ASAS' ? 'selected' : ''}>ASAS</option>
                  </select>
                </div>
                <label class="aj-check-label pn-check-pt">
                  <input type="checkbox" id="pnAsmIncInactive" ${st.assessmentIncludeInactive ? 'checked' : ''} />
                  <span>Tampilkan yang dibatalkan</span>
                </label>
              </div>
              <div class="pn-toolbar-actions">
                ${cur.can_edit ? '<button type="button" class="btn btn-teal" id="pnNewAsmBtn">+ Tambah Penilaian</button>' : ''}
              </div>
            </div>
            <div class="pn-mt-12">${bodyHtml}</div>
          </div>
        `;
      };

      const renderScoreEditorView = (cur) => {
        if (st.scoreLoading) {
          return `<div class="card">${renderStateBox('loading', 'Memuat daftar siswa dan nilai...')}</div>`;
        }
        if (st.scoreError || !st.scoreData) {
          return `
            <div class="card">
              <button type="button" class="btn btn-outline btn-sm" id="pnBackToAsmBtn">← Kembali ke Daftar</button>
              <div class="pn-mt-12">${renderStateBox('error', 'Gagal Memuat Nilai', st.scoreError || 'Data tidak ditemukan.')}</div>
            </div>
          `;
        }

        const data = st.scoreData;
        const asm = data.assessment || {};
        const meta = JENIS_META[asm.jenis] || { short: asm.jenis, cls: 'pn-badge-muted' };
        const isFormatif = asm.jenis === 'FORMATIF';
        const isSumatifMateri = asm.jenis === 'SUMATIF_MATERI';
        const writable = Boolean(cur.can_edit && !data.is_locked && asm.is_active);
        const students = Array.isArray(data.students) ? data.students : [];
        const moved = Array.isArray(data.moved_students) ? data.moved_students : [];

        return `
          <div class="card">
            <div class="pn-toolbar">
              <div>
                <button type="button" class="btn btn-outline btn-sm" id="pnBackToAsmBtn">← Kembali</button>
                <div class="pn-editor-title">
                  <span class="badge ${esc(meta.cls)}">${esc(meta.short)}</span>
                  <strong>${esc(asm.judul)}</strong>
                  ${data.is_locked ? '<span class="badge pn-badge-ok">Terkunci</span>' : ''}
                  ${asm.is_active ? '' : '<span class="badge pn-badge-danger">Dibatalkan</span>'}
                </div>
                <div class="muted pn-mt-4">
                  ${esc(cur.nama_kelas)} — ${esc(cur.subject_nama)} • Tanggal: <strong>${esc(formatDateID(asm.tanggal))}</strong>
                  • KKTP: <strong>${esc(data.kktp)}</strong> • Remedial: <strong>${esc(remedialModeLabel(data.remedial_cap_mode))}</strong>
                </div>
              </div>
              <div class="pn-toolbar-actions">
                <button type="button" class="btn btn-excel" id="pnExportScoreXlsxBtn" ${students.length === 0 && moved.length === 0 ? 'disabled' : ''}>Ekspor Excel (.xlsx)</button>
                ${writable ? `<button type="button" class="btn btn-teal pn-save-btn" id="pnSaveScoresTopBtn" ${st.scoreSaving ? 'disabled' : ''}>${st.scoreSaving ? 'Menyimpan...' : 'Simpan Nilai'}</button>` : ''}
              </div>
            </div>

            ${!writable ? `<div class="pn-mt-10">${renderAlert('info', data.is_locked ? 'Nilai sudah terkunci (mode baca saja).' : !asm.is_active ? 'Penilaian sudah dibatalkan (mode baca saja).' : 'Mode baca saja sesuai hak akses peran Anda.')}</div>` : ''}
            ${isFormatif ? `<div class="pn-mt-10 muted">Penilaian Formatif tidak masuk perhitungan nilai rapor dan tidak memiliki remedial/pengecualian.</div>` : ''}

            ${!students.length ? `<div class="pn-mt-12">${renderStateBox('empty', 'Belum Ada Siswa Aktif', 'Tidak ada siswa aktif yang terdaftar di kelas ini.')}</div>` : `
              <form id="pnScoresForm" class="pn-mt-12">
                <div class="pn-score-list">
                  ${students.map((s, idx) => {
                    const row = st.scoreDraft[s.student_id] || {
                      nilai_asli: '',
                      nilai_remedial: '',
                      is_excluded: false,
                      excluded_reason: '',
                      catatan: ''
                    };
                    const eff = row.is_excluded
                      ? null
                      : computeEffectivePreview(row.nilai_asli, row.nilai_remedial, data.kktp, data.remedial_cap_mode, asm.jenis);
                    const belowKktp = eff !== null && eff < Number(data.kktp || 75);
                    return `
                      <div class="pn-score-row ${row.is_excluded ? 'pn-score-excluded' : ''}" data-score-row="${esc(s.student_id)}">
                        <div class="pn-score-student">
                          <div class="pn-score-name">${idx + 1}. ${esc(s.nama)}</div>
                          <div class="muted">NIS: ${esc(s.nis || '-')} ${row.is_excluded ? '<span class="badge pn-badge-warn">Dikecualikan</span>' : ''}</div>
                        </div>
                        <div class="pn-score-inputs">
                          <div class="pn-score-field">
                            <label>Nilai Asli</label>
                            <input type="text"
                                   inputmode="numeric"
                                   maxlength="3"
                                   placeholder="0–100"
                                   data-sf="nilai_asli"
                                   data-sid="${esc(s.student_id)}"
                                   value="${esc(row.nilai_asli)}"
                                   ${!writable || row.is_excluded ? 'disabled' : ''} />
                          </div>
                          ${!isFormatif ? `
                            <div class="pn-score-field">
                              <label>Remedial</label>
                              <input type="text"
                                     inputmode="numeric"
                                     maxlength="3"
                                     placeholder="-"
                                     data-sf="nilai_remedial"
                                     data-sid="${esc(s.student_id)}"
                                     value="${esc(row.nilai_remedial)}"
                                     ${!writable || row.is_excluded || row.nilai_asli === '' ? 'disabled' : ''} />
                            </div>
                            <div class="pn-score-eff">
                              <label>Efektif</label>
                              <span class="badge ${eff === null ? 'pn-badge-muted' : belowKktp ? 'pn-badge-danger' : 'pn-badge-ok'}" data-eff="${esc(s.student_id)}">
                                ${eff === null ? 'Kosong' : esc(eff)}
                              </span>
                            </div>
                          ` : ''}
                          <div class="pn-score-field pn-score-note">
                            <label>Catatan</label>
                            <input type="text"
                                   maxlength="300"
                                   placeholder="Opsional"
                                   data-sf="catatan"
                                   data-sid="${esc(s.student_id)}"
                                   value="${esc(row.catatan)}"
                                   ${!writable ? 'disabled' : ''} />
                          </div>
                        </div>
                        ${isSumatifMateri ? `
                          <div class="pn-score-exclude">
                            <label class="aj-check-label">
                              <input type="checkbox"
                                     data-sf="is_excluded"
                                     data-sid="${esc(s.student_id)}"
                                     ${row.is_excluded ? 'checked' : ''}
                                     ${!writable ? 'disabled' : ''} />
                              <span>Dikecualikan (siswa pindahan)</span>
                            </label>
                            ${row.is_excluded ? `
                              <input type="text"
                                     maxlength="300"
                                     placeholder="Alasan pengecualian wajib diisi..."
                                     data-sf="excluded_reason"
                                     data-sid="${esc(s.student_id)}"
                                     value="${esc(row.excluded_reason)}"
                                     ${!writable ? 'disabled' : ''} />
                            ` : ''}
                          </div>
                        ` : ''}
                      </div>
                    `;
                  }).join('')}
                </div>
                ${writable ? `
                  <div class="pn-save-bar">
                    <span class="muted">Kosong tidak dihitung 0 (status: Belum lengkap). Hanya bilangan bulat 0–100.</span>
                    <button type="submit" class="btn btn-teal pn-save-btn" ${st.scoreSaving ? 'disabled' : ''}>${st.scoreSaving ? 'Menyimpan...' : 'Simpan Nilai'}</button>
                  </div>
                ` : ''}
              </form>
            `}
          </div>
          ${moved.length ? `
            <div class="card">
              <h3>Siswa Pindah Kelas (Baca Saja)</h3>
              <p class="muted">Riwayat nilai siswa berikut tetap tersimpan dan tidak menghalangi penguncian nilai kelas ini.</p>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr><th>NIS</th><th>Nama</th><th>Status / Kelas Saat Ini</th><th>Asli</th><th>Remedial</th><th>Efektif</th></tr>
                  </thead>
                  <tbody>
                    ${moved.map((m) => `
                      <tr>
                        <td>${esc(m.nis || '-')}</td>
                        <td>${esc(m.nama)}</td>
                        <td>${esc(m.current_class_name ? `Pindah ke ${m.current_class_name}` : m.student_status || 'Tidak aktif')}</td>
                        <td>${m.is_excluded ? 'Dikecualikan' : m.nilai_asli ?? '-'}</td>
                        <td>${m.nilai_remedial ?? '-'}</td>
                        <td>${m.nilai_efektif ?? '-'}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : ''}
        `;
      };

      const renderRekapTab = () => {
        const cur = getCurrentTarget();
        if (!cur) return renderTargetSelectorCard(false);

        let bodyHtml = '';
        if (st.gradesLoading) {
          bodyHtml = renderStateBox('loading', 'Menghitung rekap nilai rapor...');
        } else if (st.gradesError) {
          bodyHtml = renderStateBox('error', 'Gagal Memuat Rekap', st.gradesError);
        } else if (!st.gradesData) {
          bodyHtml = renderStateBox('empty', 'Data Belum Tersedia', 'Pilih kelas dan mata pelajaran untuk melihat rekap rapor.');
        } else {
          const g = st.gradesData;
          const students = Array.isArray(g.students) ? g.students : [];
          const moved = Array.isArray(g.moved_students) ? g.moved_students : [];
          const completeCount = students.filter((s) => s.is_complete).length;
          const incompleteCount = students.length - completeCount;
          const isLocked = Boolean(g.is_locked);

          bodyHtml = `
            <div class="card">
              <div class="pn-toolbar">
                <div>
                  <div class="pn-badge-group">
                    <span class="badge ${isLocked ? 'pn-badge-ok' : 'pn-badge-warn'}">${isLocked ? 'TERKUNCI (Siap Rapor)' : 'DRAF'}</span>
                    <span class="pn-chip">Bobot: <strong>${esc(g.bobot_materi)}% / ${esc(g.bobot_sts)}% / ${esc(g.bobot_asas)}%</strong></span>
                    <span class="pn-chip">KKTP: <strong>${esc(g.kktp)}</strong></span>
                    <span class="pn-chip">Lengkap: <strong>${completeCount}/${students.length}</strong></span>
                    ${incompleteCount > 0 ? `<span class="badge pn-badge-danger">${incompleteCount} Belum lengkap</span>` : ''}
                  </div>
                  ${isLocked && g.locked_at ? `<div class="muted pn-mt-4">Dikunci pada: ${esc(formatDateTimeID(g.locked_at))}</div>` : ''}
                </div>
                <div class="pn-toolbar-actions">
                  <button type="button" class="btn btn-excel" id="pnExportRekapXlsxBtn" ${students.length === 0 ? 'disabled' : ''}>Ekspor Excel (.xlsx)</button>
                  ${!isLocked && cur.can_lock ? `<button type="button" class="btn btn-teal" id="pnLockGradesBtn" ${students.length === 0 ? 'disabled' : ''}>Kunci Nilai</button>` : ''}
                  ${isLocked && cur.can_unlock ? `<button type="button" class="btn btn-danger" id="pnUnlockGradesBtn">Buka Kunci</button>` : ''}
                </div>
              </div>

              ${!students.length ? `<div class="pn-mt-12">${renderStateBox('empty', 'Belum Ada Siswa Aktif', 'Tidak ada siswa aktif di kelas ini.')}</div>` : `
                <div class="table-wrap pn-mt-12">
                  <table>
                    <thead>
                      <tr>
                        <th>No</th>
                        <th>Siswa</th>
                        <th>Sum. Materi</th>
                        <th>STS</th>
                        <th>ASAS</th>
                        <th>Rapor</th>
                        <th>Predikat</th>
                        <th>Status</th>
                        <th>Deskripsi Capaian</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${students.map((s, idx) => {
                        const isExp = st.expandedStudentIds.has(s.student_id);
                        const details = Array.isArray(s.detail_sumatif) ? s.detail_sumatif : [];
                        const reasons = Array.isArray(s.missing_reasons) ? s.missing_reasons : [];
                        return `
                          <tr>
                            <td>${idx + 1}</td>
                            <td>
                              <strong>${esc(s.nama)}</strong>
                              <div class="muted">${esc(s.nis || '-')}</div>
                              ${details.length ? `<button type="button" class="pn-link-btn" data-pn-toggle-det="${esc(s.student_id)}">${isExp ? 'Tutup rincian' : `Rincian (${details.length})`}</button>` : ''}
                            </td>
                            <td>${s.nilai_materi_avg === null || s.nilai_materi_avg === undefined ? '-' : esc(s.nilai_materi_avg)}</td>
                            <td>
                              ${s.nilai_sts === null || s.nilai_sts === undefined ? '-' : esc(s.nilai_sts)}
                              ${s.has_duplicate_sts ? '<div class="badge pn-badge-warn">Duplikat</div>' : ''}
                            </td>
                            <td>
                              ${s.nilai_asas === null || s.nilai_asas === undefined ? '-' : esc(s.nilai_asas)}
                              ${s.has_duplicate_asas ? '<div class="badge pn-badge-warn">Duplikat</div>' : ''}
                            </td>
                            <td><strong class="pn-rapor-val">${s.nilai_rapor === null || s.nilai_rapor === undefined ? '-' : esc(s.nilai_rapor)}</strong></td>
                            <td>${s.predikat ? `<span class="badge ${predikatBadgeClass(s.predikat)}">${esc(s.predikat)}</span>` : '-'}</td>
                            <td>
                              <span class="badge ${s.is_complete ? 'pn-badge-ok' : 'pn-badge-warn'}">${s.is_complete ? 'Lengkap' : 'Belum lengkap'}</span>
                              ${reasons.length ? `<div class="muted pn-small-list">${reasons.map((r) => esc(r)).join('; ')}</div>` : ''}
                            </td>
                            <td class="pn-desc-cell">
                              <div>${esc(s.deskripsi_capaian || '-')}</div>
                              <div class="pn-desc-meta">
                                <span class="badge ${s.is_manual_description ? 'pn-badge-info' : 'pn-badge-muted'}">${s.is_manual_description ? 'Manual' : 'Otomatis'}</span>
                                ${cur.can_edit && !isLocked ? `<button type="button" class="pn-link-btn" data-pn-edit-desc="${esc(s.student_id)}">Sunting</button>` : ''}
                              </div>
                            </td>
                          </tr>
                          ${isExp ? `
                            <tr class="pn-detail-tr">
                              <td colspan="9">
                                <div class="pn-detail-title">Rincian Sumatif Materi (lintas kelas)</div>
                                <div class="pn-detail-items">
                                  ${details.map((d) => `
                                    <div class="pn-detail-chip">
                                      <strong>${esc(d.judul)}</strong> (${esc(formatDateID(d.tanggal))})
                                      ${d.from_other_class ? `<span class="badge pn-badge-info">Dari ${esc(d.nama_kelas)}</span>` : ''}
                                      — ${d.is_excluded ? `<span class="badge pn-badge-warn">Dikecualikan: ${esc(d.excluded_reason || '-')}</span>` : `Asli: ${esc(d.nilai_asli ?? '-')}${d.nilai_remedial !== null && d.nilai_remedial !== undefined ? `, Rem: ${esc(d.nilai_remedial)}` : ''}, Efektif: <strong>${esc(d.nilai_efektif ?? '-')}</strong>`}
                                    </div>
                                  `).join('')}
                                </div>
                              </td>
                            </tr>
                          ` : ''}
                        `;
                      }).join('')}
                    </tbody>
                  </table>
                </div>
              `}
            </div>
            ${moved.length ? `
              <div class="card">
                <h3>Siswa Pindah Kelas</h3>
                <p class="muted">Nilai lama tetap tersimpan dan ikut dihitung di kelas barunya. Daftar ini tidak menghalangi penguncian kelas ini.</p>
                <div class="pn-badge-group">
                  ${moved.map((m) => `<span class="pn-chip">${esc(m.nama)} (${esc(m.current_class_name ? `→ ${m.current_class_name}` : m.student_status || '-')})</span>`).join('')}
                </div>
              </div>
            ` : ''}
          `;
        }

        return `${renderTargetSelectorCard(true)}${bodyHtml}`;
      };

      const renderTpTab = () => {
        const subjects = uniqueSubjectsFromTargets(st.targets);
        const tingkatList = uniqueTingkatFromTargets(st.targets);
        const list = st.tpList;

        let listHtml = '';
        if (st.tpLoading) {
          listHtml = renderStateBox('loading', 'Memuat Tujuan Pembelajaran...');
        } else if (st.tpError) {
          listHtml = renderStateBox('error', 'Gagal Memuat TP', st.tpError);
        } else if (!list.length) {
          listHtml = renderStateBox('empty', 'Belum Ada TP', 'Tambahkan Tujuan Pembelajaran (TP) sebelum membuat penilaian Sumatif Materi.');
        } else {
          listHtml = `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Urutan</th><th>Kode</th><th>Mapel &amp; Tingkat</th><th>Deskripsi TP</th><th>Status</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  ${list.map((tp) => {
                    const editable = canEditTargetTp(tp.subject_id, tp.tingkat_key);
                    return `
                      <tr class="${tp.is_active ? '' : 'aj-row-inactive'}">
                        <td>${esc(tp.urutan)}</td>
                        <td><strong>${esc(tp.kode || '-')}</strong></td>
                        <td>${esc(tp.subject_nama)}<div class="muted">Tingkat: ${esc(tp.tingkat_label || tp.tingkat_key)}</div></td>
                        <td class="pn-desc-cell">${esc(tp.deskripsi)}</td>
                        <td><span class="badge ${tp.is_active ? 'pn-badge-ok' : 'pn-badge-muted'}">${tp.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                        <td>
                          ${editable ? `
                            <div class="pn-item-actions-inline">
                              <button type="button" class="btn btn-outline btn-sm" data-pn-edit-tp="${esc(tp.objective_id)}">Edit</button>
                              ${tp.is_active ? `<button type="button" class="btn btn-danger btn-sm" data-pn-cancel-tp="${esc(tp.objective_id)}">Nonaktifkan</button>` : ''}
                            </div>
                          ` : '<span class="muted">-</span>'}
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `;
        }

        const editing = st.tpEditing;
        const formHtml = canManageTpRole ? `
          <div class="card">
            <h3>${editing ? 'Edit Tujuan Pembelajaran (TP)' : 'Tambah Tujuan Pembelajaran (TP)'}</h3>
            <p class="muted">TP dibagi bersama untuk seluruh kelas paralel dengan mata pelajaran dan tingkat yang sama (contoh: "x" dan "X " otomatis disamakan).</p>
            <form id="pnTpForm">
              <div class="form-grid">
                <div>
                  <label>Mata Pelajaran</label>
                  <select name="subject_id" required>
                    <option value="">-- pilih mapel --</option>
                    ${subjects.map((sb) => `<option value="${esc(sb.subject_id)}" ${(editing ? editing.subject_id : st.tpFilterSubject) === sb.subject_id ? 'selected' : ''}>${esc(sb.nama)}${sb.kode ? ` (${esc(sb.kode)})` : ''}</option>`).join('')}
                  </select>
                </div>
                <div>
                  <label>Tingkat</label>
                  <input type="text" name="tingkat" list="pnTingkatDatalist" maxlength="50" required placeholder="Contoh: X / XI / 7" value="${esc(editing ? editing.tingkat_label : st.tpFilterTingkat)}" />
                  <datalist id="pnTingkatDatalist">
                    ${tingkatList.map((t) => `<option value="${esc(t.label)}"></option>`).join('')}
                  </datalist>
                </div>
                <div>
                  <label>Kode TP (Opsional)</label>
                  <input type="text" name="kode" maxlength="40" placeholder="Contoh: TP-1" value="${esc(editing ? editing.kode || '' : '')}" />
                </div>
                <div>
                  <label>Urutan</label>
                  <input type="number" name="urutan" min="1" max="999" required value="${esc(editing ? editing.urutan : 1)}" />
                </div>
              </div>
              <div class="pn-mt-10">
                <label>Deskripsi Tujuan Pembelajaran (maks. 500 karakter)</label>
                <textarea name="deskripsi" rows="2" maxlength="500" required placeholder="Contoh: memahami konsep persamaan linear satu variabel">${esc(editing ? editing.deskripsi : '')}</textarea>
              </div>
              <div class="pn-toolbar-actions pn-mt-12">
                ${editing ? '<button type="button" class="btn btn-outline" id="pnTpCancelEditBtn">Batal Edit</button>' : ''}
                <button type="submit" class="btn btn-teal">${editing ? 'Simpan Perubahan TP' : 'Simpan TP'}</button>
              </div>
            </form>
          </div>
        ` : '';

        return `
          ${formHtml}
          <div class="card">
            <div class="pn-toolbar">
              <div class="pn-toolbar-filters">
                <div>
                  <label for="pnTpFilterSubject">Filter Mapel</label>
                  <select id="pnTpFilterSubject">
                    <option value="">Semua Mapel</option>
                    ${subjects.map((sb) => `<option value="${esc(sb.subject_id)}" ${st.tpFilterSubject === sb.subject_id ? 'selected' : ''}>${esc(sb.nama)}</option>`).join('')}
                  </select>
                </div>
                <div>
                  <label for="pnTpFilterTingkat">Filter Tingkat</label>
                  <input type="text" id="pnTpFilterTingkat" list="pnTingkatDatalistFilter" placeholder="Semua tingkat" value="${esc(st.tpFilterTingkat)}" />
                  <datalist id="pnTingkatDatalistFilter">
                    ${tingkatList.map((t) => `<option value="${esc(t.label)}"></option>`).join('')}
                  </datalist>
                </div>
                <label class="aj-check-label pn-check-pt">
                  <input type="checkbox" id="pnTpIncInactive" ${st.tpIncludeInactive ? 'checked' : ''} />
                  <span>Tampilkan nonaktif</span>
                </label>
              </div>
              <div class="pn-toolbar-actions">
                <button type="button" class="btn btn-outline" id="pnTpApplyFilterBtn">Terapkan Filter</button>
              </div>
            </div>
            <div class="pn-mt-12">${listHtml}</div>
          </div>
        `;
      };

      const renderPantauTab = () => {
        const classes = uniqueClassesFromTargets(st.targets);
        let ovHtml = '';
        if (st.overviewLoading) {
          ovHtml = renderStateBox('loading', 'Memuat status penguncian kelas...');
        } else if (st.overviewError) {
          ovHtml = renderStateBox('error', 'Gagal Memuat Status', st.overviewError);
        } else if (!st.overviewList.length) {
          ovHtml = renderStateBox('empty', 'Belum Ada Data', 'Tidak ada pembagian mengajar aktif untuk dipantau.');
        } else {
          const lockedCnt = st.overviewList.filter((r) => r.is_locked).length;
          ovHtml = `
            <div class="pn-meta-strip">
              <span class="pn-chip">Total mapel kelas: <strong>${st.overviewList.length}</strong></span>
              <span class="badge pn-badge-ok">Terkunci: ${lockedCnt}</span>
              <span class="badge pn-badge-warn">Belum dikunci: ${st.overviewList.length - lockedCnt}</span>
            </div>
            <div class="table-wrap pn-mt-12">
              <table>
                <thead>
                  <tr><th>Kelas</th><th>Mapel</th><th>Guru Pengampu</th><th>KKTP</th><th>Status</th><th>Waktu Kunci</th></tr>
                </thead>
                <tbody>
                  ${st.overviewList.map((r) => `
                    <tr>
                      <td><strong>${esc(r.nama_kelas)}</strong><div class="muted">Tingkat: ${esc(r.tingkat)}</div></td>
                      <td>${esc(r.subject_nama)}</td>
                      <td>${esc(r.teacher_name || '-')}</td>
                      <td>${esc(r.kktp ?? 75)}</td>
                      <td><span class="badge ${r.is_locked ? 'pn-badge-ok' : 'pn-badge-warn'}">${r.is_locked ? 'Terkunci' : 'Draf'}</span></td>
                      <td>${r.locked_at ? esc(formatDateTimeID(r.locked_at)) : '-'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `;
        }

        let raporHtml = '';
        if (st.overviewFilterClass && st.raporLockedList !== null) {
          if (st.raporLoading) {
            raporHtml = renderStateBox('loading', 'Memuat nilai rapor terkunci...');
          } else if (st.raporError) {
            raporHtml = renderStateBox('error', 'Gagal Memuat Nilai Rapor', st.raporError);
          } else if (!st.raporLockedList.length) {
            raporHtml = renderStateBox('empty', 'Belum Ada Nilai Terkunci', 'Hanya mata pelajaran yang sudah dikunci oleh guru yang tampil di sini.');
          } else {
            raporHtml = `
              <div class="table-wrap pn-mt-12">
                <table>
                  <thead>
                    <tr><th>Siswa</th><th>Mapel</th><th>Sum. Materi</th><th>STS</th><th>ASAS</th><th>Rapor</th><th>Predikat</th><th>Deskripsi</th></tr>
                  </thead>
                  <tbody>
                    ${st.raporLockedList.map((r) => `
                      <tr>
                        <td><strong>${esc(r.nama_snapshot)}</strong><div class="muted">${esc(r.nis_snapshot || '-')}</div></td>
                        <td>${esc(r.subject_nama)}</td>
                        <td>${r.nilai_materi_avg ?? '-'}</td>
                        <td>${r.nilai_sts ?? '-'}</td>
                        <td>${r.nilai_asas ?? '-'}</td>
                        <td><strong>${esc(r.nilai_rapor)}</strong></td>
                        <td><span class="badge ${predikatBadgeClass(r.predikat)}">${esc(r.predikat)}</span></td>
                        <td class="pn-desc-cell">${esc(r.deskripsi_capaian || '-')}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `;
          }
        }

        return `
          <div class="card">
            <div class="pn-toolbar">
              <div class="pn-toolbar-filters">
                <div>
                  <label for="pnOverviewClass">Filter Kelas</label>
                  <select id="pnOverviewClass">
                    <option value="">Semua Kelas yang Dapat Dipantau</option>
                    ${classes.map((c) => `<option value="${esc(c.class_id)}" ${st.overviewFilterClass === c.class_id ? 'selected' : ''}>${esc(c.nama_kelas)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="pn-toolbar-actions">
                ${st.overviewList.length ? '<button type="button" class="btn btn-outline" id="pnExportOverviewXlsxBtn">Ekspor Status (.xlsx)</button>' : ''}
                ${st.overviewFilterClass ? '<button type="button" class="btn btn-primary" id="pnLoadRaporBtn">Lihat Nilai Terkunci (Siap Rapor)</button>' : ''}
                ${st.overviewFilterClass ? '<button type="button" class="btn btn-excel" id="pnExportLegerXlsxBtn">Ekspor Leger Kelas (.xlsx)</button>' : ''}
              </div>
            </div>
            <div class="pn-mt-12">${ovHtml}</div>
          </div>
          ${st.overviewFilterClass && st.raporLockedList !== null ? `
            <div class="card">
              <h3>Nilai Terkunci Siap Rapor</h3>
              <p class="muted">Hanya memuat snapshot nilai resmi dari mata pelajaran yang sudah dikunci.</p>
              ${raporHtml}
            </div>
          ` : ''}
        `;
      };

      const renderPengaturanTab = () => {
        const s = st.settings || { bobot_materi: 60, bobot_sts: 0, bobot_asas: 40, remedial_cap_mode: 'BATAS_KKTP', semester_locked: false };
        const subjects = uniqueSubjectsFromTargets(st.targets);
        const tingkatList = uniqueTingkatFromTargets(st.targets);

        const settingsCard = isServer ? `
          <div class="card">
            <h3>Bobot Nilai Rapor &amp; Kebijakan Remedial (Khusus SERVER)</h3>
            <p class="muted">Total bobot harus tepat <strong>100%</strong>. Perubahan berlaku untuk nilai berstatus Draf; nilai yang sudah dikunci menyimpan snapshot bobot lama.</p>
            <form id="pnSettingsForm">
              <div class="form-grid">
                <div>
                  <label>Bobot Sumatif Materi (%)</label>
                  <input type="number" name="bobot_materi" min="0" max="100" required value="${esc(s.bobot_materi)}" />
                </div>
                <div>
                  <label>Bobot STS (%)</label>
                  <input type="number" name="bobot_sts" min="0" max="100" required value="${esc(s.bobot_sts)}" />
                </div>
                <div>
                  <label>Bobot ASAS (%)</label>
                  <input type="number" name="bobot_asas" min="0" max="100" required value="${esc(s.bobot_asas)}" />
                </div>
                <div>
                  <label>Kebijakan Nilai Remedial</label>
                  <select name="remedial_cap_mode">
                    <option value="BATAS_KKTP" ${s.remedial_cap_mode === 'BATAS_KKTP' ? 'selected' : ''}>Dibatasi Maks. KKTP</option>
                    <option value="NILAI_TERTINGGI" ${s.remedial_cap_mode === 'NILAI_TERTINGGI' ? 'selected' : ''}>Ambil Nilai Tertinggi</option>
                  </select>
                </div>
              </div>
              <div class="pn-save-bar">
                <span id="pnWeightTotalLabel" class="badge pn-badge-ok">Total: ${Number(s.bobot_materi) + Number(s.bobot_sts) + Number(s.bobot_asas)}%</span>
                <button type="submit" class="btn btn-teal">Simpan Bobot &amp; Remedial</button>
              </div>
            </form>
          </div>
          <div class="card">
            <h3>Kunci Semester Penuh (Khusus SERVER)</h3>
            <p class="muted">Saat dikunci penuh, guru dan Waka Kurikulum tidak dapat mengubah nilai, TP, KKTP, atau membuka kunci kelas.</p>
            <div class="pn-toolbar">
              <div>
                Status saat ini: <span class="badge ${s.semester_locked ? 'pn-badge-danger' : 'pn-badge-ok'}">${s.semester_locked ? 'Terkunci Penuh' : 'Terbuka'}</span>
              </div>
              <button type="button" class="btn ${s.semester_locked ? 'btn-primary' : 'btn-danger'}" id="pnToggleSemLockBtn">
                ${s.semester_locked ? 'Buka Kunci Semester' : 'Kunci Semester Penuh'}
              </button>
            </div>
          </div>
        ` : `
          <div class="card">
            <h3>Bobot Nilai Rapor (Baca Saja)</h3>
            <div class="pn-meta-strip">
              <span class="pn-chip">Sumatif Materi: <strong>${esc(s.bobot_materi)}%</strong></span>
              <span class="pn-chip">STS: <strong>${esc(s.bobot_sts)}%</strong></span>
              <span class="pn-chip">ASAS: <strong>${esc(s.bobot_asas)}%</strong></span>
              <span class="pn-chip">Remedial: <strong>${esc(remedialModeLabel(s.remedial_cap_mode))}</strong></span>
              <span class="badge ${s.semester_locked ? 'pn-badge-danger' : 'pn-badge-ok'}">${s.semester_locked ? 'Semester Dikunci Penuh' : 'Semester Terbuka'}</span>
            </div>
            <p class="muted pn-mt-10">Pengaturan bobot, kebijakan remedial, dan kunci semester penuh hanya dapat diubah oleh akun SERVER.</p>
          </div>
        `;

        const kktpCard = `
          <div class="card">
            <h3>KKTP per Mata Pelajaran &amp; Tingkat</h3>
            <p class="muted">Default KKTP adalah <strong>75</strong>. Penulisan tingkat seperti "x", "X ", atau "X" otomatis disamakan.</p>
            <form id="pnKktpForm">
              <div class="form-grid">
                <div>
                  <label>Mata Pelajaran</label>
                  <select name="subject_id" required>
                    <option value="">-- pilih mapel --</option>
                    ${subjects.map((sb) => `<option value="${esc(sb.subject_id)}">${esc(sb.nama)}${sb.kode ? ` (${esc(sb.kode)})` : ''}</option>`).join('')}
                  </select>
                </div>
                <div>
                  <label>Tingkat</label>
                  <input type="text" name="tingkat" list="pnKktpTingkatList" maxlength="50" required placeholder="Contoh: X / XI / 7" />
                  <datalist id="pnKktpTingkatList">
                    ${tingkatList.map((t) => `<option value="${esc(t.label)}"></option>`).join('')}
                  </datalist>
                </div>
                <div>
                  <label>Nilai KKTP (0–100)</label>
                  <input type="number" name="kktp" min="0" max="100" required value="75" />
                </div>
              </div>
              <div class="pn-save-bar">
                <button type="submit" class="btn btn-teal">Simpan KKTP</button>
              </div>
            </form>
            <div class="table-wrap pn-mt-12">
              ${!st.kktpList.length ? renderStateBox('empty', 'Semua Menggunakan Default 75', 'Belum ada pengaturan KKTP khusus pada semester ini.') : `
                <table>
                  <thead>
                    <tr><th>Mata Pelajaran</th><th>Tingkat</th><th>KKTP</th><th>Diperbarui</th></tr>
                  </thead>
                  <tbody>
                    ${st.kktpList.map((k) => `
                      <tr>
                        <td><strong>${esc(k.subject_nama)}</strong><div class="muted">${esc(k.subject_kode || '')}</div></td>
                        <td>${esc(k.tingkat_label || k.tingkat_key)}</td>
                        <td><strong>${esc(k.kktp)}</strong></td>
                        <td>${esc(formatDateTimeID(k.updated_at))}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              `}
            </div>
          </div>
        `;

        return `${settingsCard}${kktpCard}`;
      };

      const renderModal = () => {
        if (!st.modal) return '';
        const m = st.modal;

        if (m.type === 'assessment') {
          const isSumatif = m.jenis === 'SUMATIF_MATERI';
          return `
            <div class="modal-backdrop modal-backdrop-top" id="pnModalBackdrop">
              <div class="card modal-card pn-modal-lg">
                <h3>${m.assessment_id ? 'Edit Penilaian' : 'Tambah Penilaian'}</h3>
                <form id="pnAsmModalForm">
                  <div class="form-grid">
                    <div>
                      <label>Jenis Penilaian</label>
                      <select id="pnAsmJenis" name="jenis" required>
                        <option value="FORMATIF" ${m.jenis === 'FORMATIF' ? 'selected' : ''}>Formatif (tidak masuk rapor)</option>
                        <option value="SUMATIF_MATERI" ${m.jenis === 'SUMATIF_MATERI' ? 'selected' : ''}>Sumatif Materi (wajib TP)</option>
                        <option value="STS" ${m.jenis === 'STS' ? 'selected' : ''}>STS (maks. 1 aktif)</option>
                        <option value="ASAS" ${m.jenis === 'ASAS' ? 'selected' : ''}>ASAS (maks. 1 aktif)</option>
                      </select>
                    </div>
                    <div>
                      <label for="pnAsmDate">Tanggal Penilaian (DD-MM-YYYY)</label>
                      ${renderDateFieldHtml({ id: 'pnAsmDate', isoValue: m.tanggal, rawValue: m.rawTanggal, error: m.dateError, required: true })}
                    </div>
                  </div>
                  <div class="pn-mt-10">
                    <label>Judul Penilaian (maks. 150 karakter)</label>
                    <input type="text" name="judul" maxlength="150" required value="${esc(m.judul)}" placeholder="Contoh: Sumatif Bab 1 — Persamaan Linear" />
                  </div>
                  <div class="pn-mt-10">
                    <label>Keterangan (opsional)</label>
                    <textarea name="keterangan" rows="2" maxlength="500">${esc(m.keterangan)}</textarea>
                  </div>
                  <div class="pn-mt-10" id="pnAsmTpSection">
                    <label>Tujuan Pembelajaran (TP) ${isSumatif ? '<span class="pn-req">*wajib minimal 1 untuk Sumatif Materi</span>' : '(opsional)'}</label>
                    ${m.tpLoading ? '<div class="muted">Memuat daftar TP...</div>' : !m.availableTps.length ? `
                      <div class="alert alert-info">Belum ada TP aktif untuk mapel &amp; tingkat kelas ini. Tambahkan dulu di tab <strong>Tujuan Pembelajaran</strong>.</div>
                    ` : `
                      <div class="pn-tp-picker">
                        ${m.availableTps.map((tp) => `
                          <label class="pn-tp-option">
                            <input type="checkbox" name="objective_ids" value="${esc(tp.objective_id)}" ${m.objective_ids.includes(tp.objective_id) ? 'checked' : ''} />
                            <span><strong>${esc(tp.kode || 'TP')}</strong> — ${esc(tp.deskripsi)}</span>
                          </label>
                        `).join('')}
                      </div>
                    `}
                  </div>
                  <div id="pnAsmModalErr"></div>
                  <div class="pn-modal-actions">
                    <button type="button" class="btn btn-outline" id="pnModalCloseBtn">Batal</button>
                    <button type="submit" class="btn btn-teal">${m.assessment_id ? 'Simpan Perubahan' : 'Simpan Penilaian'}</button>
                  </div>
                </form>
              </div>
            </div>
          `;
        }

        if (m.type === 'description') {
          return `
            <div class="modal-backdrop modal-backdrop-top" id="pnModalBackdrop">
              <div class="card modal-card pn-modal-lg">
                <h3>Sunting Deskripsi Capaian — ${esc(m.nama)}</h3>
                <div class="pn-auto-desc-box">
                  <div class="muted">Deskripsi otomatis (dari capaian TP):</div>
                  <div>${esc(m.deskripsi_otomatis || 'Belum ada deskripsi otomatis (TP belum dinilai).')}</div>
                </div>
                <form id="pnDescModalForm" class="pn-mt-12">
                  <label class="aj-check-label">
                    <input type="checkbox" id="pnDescUseManual" name="use_manual" ${m.use_manual ? 'checked' : ''} />
                    <span>Gunakan deskripsi manual</span>
                  </label>
                  <div class="pn-mt-10" id="pnDescManualWrap" ${m.use_manual ? '' : 'hidden'}>
                    <label>Teks Deskripsi Manual (maks. 1000 karakter)</label>
                    <textarea name="deskripsi_manual" rows="4" maxlength="1000">${esc(m.deskripsi_manual)}</textarea>
                  </div>
                  <div id="pnDescModalErr"></div>
                  <div class="pn-modal-actions">
                    <button type="button" class="btn btn-outline" id="pnModalCloseBtn">Batal</button>
                    <button type="submit" class="btn btn-teal">Simpan Deskripsi</button>
                  </div>
                </form>
              </div>
            </div>
          `;
        }

        if (m.type === 'confirm' || m.type === 'reason') {
          return `
            <div class="modal-backdrop modal-backdrop-top" id="pnModalBackdrop">
              <div class="card modal-card">
                <h3>${esc(m.title)}</h3>
                <p class="muted">${esc(m.message)}</p>
                <form id="pnConfirmModalForm">
                  ${m.type === 'reason' ? `
                    <div class="pn-mt-10">
                      <label>${esc(m.reasonLabel || 'Alasan (min. 5 karakter)')}</label>
                      <textarea name="reason" rows="3" maxlength="500" minlength="5" required placeholder="Tuliskan alasan secara jelas..."></textarea>
                    </div>
                  ` : ''}
                  <div id="pnConfirmModalErr"></div>
                  <div class="pn-modal-actions">
                    <button type="button" class="btn btn-outline" id="pnModalCloseBtn">Batal</button>
                    <button type="submit" class="btn ${esc(m.btnClass || 'btn-danger')}">${esc(m.confirmText || 'Ya, Lanjutkan')}</button>
                  </div>
                </form>
              </div>
            </div>
          `;
        }

        return '';
      };

      const render = () => {
        if (!isAlive()) return;
        const sem = getCurrentSemester();
        let tabHtml = '';
        if (!st.academicYearId) {
          tabHtml = `<div class="card">${renderStateBox('empty', 'Belum Ada Semester', 'Tambahkan tahun ajaran & semester terlebih dahulu di modul Data Induk.')}</div>`;
        } else if (st.activeTab === 'nilai') {
          tabHtml = renderNilaiTab();
        } else if (st.activeTab === 'rekap') {
          tabHtml = renderRekapTab();
        } else if (st.activeTab === 'tp') {
          tabHtml = renderTpTab();
        } else if (st.activeTab === 'pantau') {
          tabHtml = renderPantauTab();
        } else if (st.activeTab === 'pengaturan') {
          tabHtml = renderPengaturanTab();
        }

        container.innerHTML = `
          <div class="pn-root">
            <div class="card pn-header-card">
              <div class="pn-header-top">
                <div>
                  <h2 class="pn-page-title">Penilaian &amp; Nilai Rapor</h2>
                  <p class="muted">Formatif untuk pemantauan • Sumatif Materi, STS, dan ASAS menjadi dasar nilai rapor.</p>
                </div>
                <div class="pn-sem-picker">
                  <label for="pnSemSelect">Semester</label>
                  <select id="pnSemSelect">
                    ${st.semesters.map((ay) => `<option value="${esc(ay.academic_year_id)}" ${ay.academic_year_id === st.academicYearId ? 'selected' : ''}>${esc(semesterLabel(ay))}</option>`).join('')}
                  </select>
                </div>
              </div>
              ${sem && !sem.is_active ? `<div class="pn-mt-10">${renderAlert('info', isServer ? 'Semester ini berstatus Arsip (tidak aktif). Hanya akun SERVER yang dapat mengubah data.' : 'Semester ini berstatus Arsip (mode baca saja).')}</div>` : ''}
              ${st.flash ? `<div class="pn-mt-10">${renderAlert(st.flash.type, st.flash.message)}</div>` : ''}
              <div class="tabs pn-tabs">
                ${tabs.map((tb) => `<button type="button" class="tab-btn ${st.activeTab === tb.id ? 'active' : ''}" data-pn-tab="${esc(tb.id)}">${esc(tb.label)}</button>`).join('')}
              </div>
            </div>
            ${tabHtml}
            ${renderModal()}
          </div>
        `;

        bindEvents();
      };

      const openAssessmentModal = async (existing = null) => {
        const cur = getCurrentTarget();
        if (!cur) return;
        st.modal = {
          type: 'assessment',
          assessment_id: existing ? existing.assessment_id : '',
          jenis: existing ? existing.jenis : 'SUMATIF_MATERI',
          judul: existing ? existing.judul : '',
          tanggal: existing ? String(existing.tanggal || '').slice(0, 10) : todayJakarta(),
          rawTanggal: null,
          dateError: '',
          keterangan: existing ? (existing.keterangan || '') : '',
          objective_ids: existing && Array.isArray(existing.objectives)
            ? existing.objectives.map((o) => o.objective_id)
            : [],
          availableTps: [],
          tpLoading: true
        };
        render();
        try {
          const rows = await callApi('get_learning_objectives', {
            academic_year_id: st.academicYearId,
            subject_id: cur.subject_id,
            tingkat: cur.tingkat,
            include_inactive: false
          });
          if (!isAlive() || !st.modal || st.modal.type !== 'assessment') return;
          const activeForm = container.querySelector('#pnAsmModalForm');
          if (activeForm) {
            const jenisEl = activeForm.querySelector('#pnAsmJenis');
            const judulEl = activeForm.querySelector('input[name="judul"]');
            const ketEl = activeForm.querySelector('textarea[name="keterangan"]');
            const dtEl = activeForm.querySelector('#pnAsmDate');
            if (jenisEl) st.modal.jenis = jenisEl.value;
            if (judulEl) st.modal.judul = judulEl.value;
            if (ketEl) st.modal.keterangan = ketEl.value;
            if (dtEl) {
              const pDt = parseDDMMYYYY(dtEl.value);
              st.modal.rawTanggal = dtEl.value;
              if (pDt.ok && !pDt.empty) {
                st.modal.tanggal = pDt.iso;
                st.modal.dateError = '';
              }
            }
          }
          st.modal.availableTps = Array.isArray(rows) ? rows : [];
          st.modal.tpLoading = false;
          render();
        } catch (err) {
          if (!isAlive() || !st.modal || st.modal.type !== 'assessment') return;
          st.modal.tpLoading = false;
          render();
        }
      };

      const handleSaveScores = async () => {
        if (!st.scoreData || st.scoreSaving) return;
        const asm = st.scoreData.assessment || {};
        const isFormatif = asm.jenis === 'FORMATIF';
        const students = Array.isArray(st.scoreData.students) ? st.scoreData.students : [];
        const payloadRows = [];

        for (let i = 0; i < students.length; i++) {
          const s = students[i];
          const row = st.scoreDraft[s.student_id] || {};
          const isExcluded = asm.jenis === 'SUMATIF_MATERI' && Boolean(row.is_excluded);
          const excludedReason = String(row.excluded_reason || '').trim();
          const catatan = String(row.catatan || '').trim();

          if (catatan.length > 300) {
            setFlash('err', `Catatan untuk ${s.nama} maksimal 300 karakter.`);
            render();
            return;
          }
          if (isExcluded) {
            if (!excludedReason) {
              setFlash('err', `Alasan pengecualian wajib diisi untuk ${s.nama}.`);
              render();
              return;
            }
            payloadRows.push({
              student_id: s.student_id,
              nilai_asli: null,
              nilai_remedial: null,
              is_excluded: true,
              excluded_reason: excludedReason,
              catatan: catatan || null
            });
            continue;
          }

          const pAsli = parseScoreIntOrNull(row.nilai_asli);
          if (!pAsli.ok) {
            setFlash('err', `${s.nama} (Nilai Asli): ${pAsli.error}`);
            render();
            return;
          }
          const pRem = isFormatif ? { ok: true, value: null } : parseScoreIntOrNull(row.nilai_remedial);
          if (!pRem.ok) {
            setFlash('err', `${s.nama} (Nilai Remedial): ${pRem.error}`);
            render();
            return;
          }
          if (pRem.value !== null && pAsli.value === null) {
            setFlash('err', `${s.nama}: nilai asli wajib diisi sebelum nilai remedial.`);
            render();
            return;
          }

          payloadRows.push({
            student_id: s.student_id,
            nilai_asli: pAsli.value,
            nilai_remedial: pRem.value,
            is_excluded: false,
            excluded_reason: null,
            catatan: catatan || null
          });
        }

        if (!payloadRows.length) return;
        st.scoreSaving = true;
        setFlash(null, '');
        render();
        try {
          const res = await callApi('save_assessment_scores', {
            assessment_id: asm.assessment_id,
            scores: payloadRows
          });
          setFlash('ok', `Berhasil menyimpan nilai (${res && res.saved_count ? res.saved_count : payloadRows.length} siswa).`);
          st.scoreSaving = false;
          await loadScores(asm.assessment_id);
        } catch (err) {
          st.scoreSaving = false;
          setFlash('err', err.message || 'Gagal menyimpan nilai siswa.');
          render();
        }
      };

      const toNumOrBlank = (v) => {
        if (v === null || v === undefined || v === '') return '';
        const n = Number(v);
        return Number.isFinite(n) ? n : '';
      };

      const ensureXlsxReady = () => {
        if (!window.SP_XLSX || typeof window.SP_XLSX.downloadXlsx !== 'function') {
          setFlash('err', 'Komponen ekspor Excel belum termuat. Silakan muat ulang halaman (Hard Refresh).');
          render();
          return false;
        }
        return true;
      };

      const safeTextCell = (val) => ({
        v: val === null || val === undefined || val === '' ? '' : String(val),
        t: 's'
      });

      const handleExportScoreXlsx = () => {
        if (!ensureXlsxReady()) return;
        const cur = getCurrentTarget();
        if (!cur || !st.scoreData) return;
        const data = st.scoreData;
        const asm = data.assessment || {};
        const sem = getCurrentSemester();
        const isFormatif = asm.jenis === 'FORMATIF';
        const isSumatifMateri = asm.jenis === 'SUMATIF_MATERI';
        const meta = JENIS_META[asm.jenis] || { short: asm.jenis };
        const students = Array.isArray(data.students) ? data.students : [];
        const moved = Array.isArray(data.moved_students) ? data.moved_students : [];

        const headers = ['No', 'NIS', 'NISN', 'Nama Siswa', 'Nilai Asli'];
        const aligns = ['center', 'center', 'center', 'left', 'center'];
        const numFmts = ['int', '', '', '', 'int'];
        const wraps = [false, false, false, false, false];
        const widths = [6, 15, 16, 30, 12];

        if (!isFormatif) {
          headers.push('Nilai Remedial', 'Nilai Efektif');
          aligns.push('center', 'center');
          numFmts.push('int', 'int');
          wraps.push(false, false);
          widths.push(14, 13);
        }
        if (isSumatifMateri) {
          headers.push('Dikecualikan', 'Alasan Pengecualian');
          aligns.push('center', 'left');
          numFmts.push('', '');
          wraps.push(false, true);
          widths.push(14, 28);
        }
        headers.push('Catatan');
        aligns.push('left');
        numFmts.push('');
        wraps.push(true);
        widths.push(28);

        const rows = students.map((s, idx) => {
          const row = st.scoreDraft[s.student_id] || {};
          const excluded = isSumatifMateri && Boolean(row.is_excluded);
          const pAsli = excluded ? { ok: true, value: null } : parseScoreIntOrNull(row.nilai_asli);
          const pRem = excluded || isFormatif ? { ok: true, value: null } : parseScoreIntOrNull(row.nilai_remedial);
          const eff = excluded
            ? null
            : computeEffectivePreview(row.nilai_asli, row.nilai_remedial, data.kktp, data.remedial_cap_mode, asm.jenis);

          const cells = [
            idx + 1,
            safeTextCell(s.nis || ''),
            safeTextCell(s.nisn || ''),
            s.nama || '',
            pAsli.ok && pAsli.value !== null ? pAsli.value : ''
          ];
          if (!isFormatif) {
            cells.push(pRem.ok && pRem.value !== null ? pRem.value : '');
            cells.push(eff !== null ? eff : '');
          }
          if (isSumatifMateri) {
            cells.push(excluded ? 'Ya' : 'Tidak');
            cells.push(excluded ? (row.excluded_reason || '') : '');
          }
          cells.push(row.catatan || '');
          return cells;
        });

        const sheets = [
          {
            name: 'Nilai Penilaian',
            headers,
            rows,
            alignments: aligns,
            numberFormats: numFmts,
            wraps,
            widths
          },
          {
            name: 'Info Penilaian',
            headers: ['Keterangan', 'Nilai'],
            rows: [
              ['Semester', sem ? semesterLabel(sem) : '-'],
              ['Kelas', cur.nama_kelas || '-'],
              ['Mata Pelajaran', cur.subject_nama || '-'],
              ['Jenis Penilaian', meta.label || meta.short || '-'],
              ['Judul Penilaian', asm.judul || '-'],
              ['Tanggal Penilaian', formatDateID(asm.tanggal)],
              ['KKTP', toNumOrBlank(data.kktp)],
              ['Kebijakan Remedial', remedialModeLabel(data.remedial_cap_mode)],
              ['Status Kunci Kelas', data.is_locked ? 'TERKUNCI' : 'DRAF'],
              ['Jumlah Siswa Aktif', students.length],
              ['Waktu Ekspor', formatDateTimeID(new Date().toISOString())]
            ],
            widths: [26, 44],
            wraps: [false, true],
            autoFilter: false
          }
        ];

        if (moved.length) {
          sheets.push({
            name: 'Siswa Pindah Kelas',
            headers: ['No', 'NIS', 'NISN', 'Nama Siswa', 'Status / Kelas Saat Ini', 'Nilai Asli', 'Remedial', 'Efektif', 'Dikecualikan'],
            rows: moved.map((m, idx) => [
              idx + 1,
              safeTextCell(m.nis || ''),
              safeTextCell(m.nisn || ''),
              m.nama || '',
              m.current_class_name ? `Pindah ke ${m.current_class_name}` : (m.student_status || 'Tidak aktif'),
              m.is_excluded ? '' : toNumOrBlank(m.nilai_asli),
              m.is_excluded ? '' : toNumOrBlank(m.nilai_remedial),
              m.is_excluded ? '' : toNumOrBlank(m.nilai_efektif),
              m.is_excluded ? 'Ya' : 'Tidak'
            ]),
            alignments: ['center', 'center', 'center', 'left', 'left', 'center', 'center', 'center', 'center'],
            numberFormats: ['int', '', '', '', '', 'int', 'int', 'int', ''],
            widths: [6, 15, 16, 28, 26, 11, 11, 11, 13]
          });
        }

        try {
          const fname = `Nilai_${cur.nama_kelas}_${cur.subject_kode || cur.subject_nama}_${asm.judul}`;
          const info = window.SP_XLSX.downloadXlsx(fname, sheets);
          setFlash('ok', `File Excel berhasil diunduh: ${info.filename}`);
        } catch (err) {
          setFlash('err', err.message || 'Gagal membuat file Excel.');
        }
        render();
      };

      const handleExportRekapXlsx = () => {
        if (!ensureXlsxReady()) return;
        const cur = getCurrentTarget();
        if (!cur || !st.gradesData) return;
        const g = st.gradesData;
        const sem = getCurrentSemester();
        const students = Array.isArray(g.students) ? g.students : [];
        const completeCount = students.filter((s) => s.is_complete).length;

        const raporRows = students.map((s, idx) => {
          const reasons = Array.isArray(s.missing_reasons) ? s.missing_reasons.join('; ') : '';
          return [
            idx + 1,
            safeTextCell(s.nis || ''),
            safeTextCell(s.nisn || ''),
            s.nama || '',
            toNumOrBlank(s.nilai_materi_avg),
            toNumOrBlank(s.nilai_sts),
            toNumOrBlank(s.nilai_asas),
            toNumOrBlank(s.nilai_rapor),
            s.predikat || '',
            s.is_complete ? 'Lengkap' : 'Belum lengkap',
            reasons,
            s.deskripsi_capaian || '',
            s.is_manual_description ? 'Manual' : 'Otomatis'
          ];
        });

        const detailRows = [];
        let detNo = 1;
        students.forEach((s) => {
          const details = Array.isArray(s.detail_sumatif) ? s.detail_sumatif : [];
          details.forEach((d) => {
            detailRows.push([
              detNo++,
              safeTextCell(s.nis || ''),
              safeTextCell(s.nisn || ''),
              s.nama || '',
              'Sumatif Materi',
              d.judul || '',
              formatDateID(d.tanggal),
              d.nama_kelas || cur.nama_kelas || '',
              d.from_other_class ? 'Ya' : 'Tidak',
              d.is_excluded ? '' : toNumOrBlank(d.nilai_asli),
              d.is_excluded ? '' : toNumOrBlank(d.nilai_remedial),
              d.is_excluded ? '' : toNumOrBlank(d.nilai_efektif),
              d.is_excluded ? 'Ya' : 'Tidak',
              d.is_excluded ? (d.excluded_reason || '') : ''
            ]);
          });
        });

        const sheets = [
          {
            name: 'Nilai Rapor',
            headers: [
              'No', 'NIS', 'NISN', 'Nama Siswa',
              'Sumatif Materi', 'STS', 'ASAS', 'Nilai Rapor',
              'Predikat', 'Status', 'Keterangan Belum Lengkap',
              'Deskripsi Capaian', 'Sumber Deskripsi'
            ],
            rows: raporRows,
            alignments: ['center', 'center', 'center', 'left', 'center', 'center', 'center', 'center', 'center', 'center', 'left', 'left', 'center'],
            numberFormats: ['int', '', '', '', 'dec', 'int', 'int', 'int', '', '', '', '', ''],
            wraps: [false, false, false, false, false, false, false, false, false, false, true, true, false],
            widths: [6, 15, 16, 28, 15, 10, 10, 12, 10, 14, 28, 46, 15]
          },
          {
            name: 'Rincian Sumatif',
            headers: [
              'No', 'NIS', 'NISN', 'Nama Siswa',
              'Jenis', 'Judul Penilaian', 'Tanggal', 'Kelas Asal', 'Lintas Kelas',
              'Nilai Asli', 'Remedial', 'Nilai Efektif', 'Dikecualikan', 'Alasan Pengecualian'
            ],
            rows: detailRows,
            alignments: ['center', 'center', 'center', 'left', 'center', 'left', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'left'],
            numberFormats: ['int', '', '', '', '', '', '', '', '', 'int', 'int', 'int', '', ''],
            wraps: [false, false, false, false, false, true, false, false, false, false, false, false, false, true],
            widths: [6, 15, 16, 26, 15, 28, 13, 14, 12, 11, 11, 12, 13, 28]
          },
          {
            name: 'Info & Bobot',
            headers: ['Keterangan', 'Nilai'],
            rows: [
              ['Semester', sem ? semesterLabel(sem) : '-'],
              ['Kelas', g.nama_kelas || cur.nama_kelas || '-'],
              ['Tingkat', g.tingkat || cur.tingkat || '-'],
              ['Mata Pelajaran', g.subject_nama || cur.subject_nama || '-'],
              ['Kode Mapel', g.subject_kode || cur.subject_kode || '-'],
              ['Status Nilai', g.is_locked ? 'TERKUNCI (Siap Rapor)' : 'DRAF'],
              ['Waktu Kunci', g.locked_at ? formatDateTimeID(g.locked_at) : '-'],
              ['Bobot Sumatif Materi (%)', toNumOrBlank(g.bobot_materi)],
              ['Bobot STS (%)', toNumOrBlank(g.bobot_sts)],
              ['Bobot ASAS (%)', toNumOrBlank(g.bobot_asas)],
              ['KKTP', toNumOrBlank(g.kktp)],
              ['Kebijakan Remedial', remedialModeLabel(g.remedial_cap_mode)],
              ['Jumlah Siswa Aktif', students.length],
              ['Lengkap', completeCount],
              ['Belum Lengkap', students.length - completeCount],
              ['Waktu Ekspor', formatDateTimeID(new Date().toISOString())]
            ],
            widths: [26, 42],
            wraps: [false, true],
            autoFilter: false
          }
        ];

        try {
          const semTxt = sem ? `${sem.tahun_ajaran}_${sem.semester}` : 'semester';
          const fname = `Rapor_${g.nama_kelas || cur.nama_kelas}_${g.subject_kode || g.subject_nama || cur.subject_nama}_${semTxt}`;
          const info = window.SP_XLSX.downloadXlsx(fname, sheets);
          setFlash('ok', `File Excel rekap rapor berhasil diunduh: ${info.filename}`);
        } catch (err) {
          setFlash('err', err.message || 'Gagal membuat file Excel rekap.');
        }
        render();
      };

      const handleExportOverviewXlsx = () => {
        if (!ensureXlsxReady()) return;
        if (!st.overviewList.length) return;
        const sem = getCurrentSemester();
        const rows = st.overviewList.map((r, idx) => [
          idx + 1,
          r.nama_kelas || '',
          r.tingkat || '',
          r.subject_kode || '',
          r.subject_nama || '',
          r.teacher_name || '-',
          toNumOrBlank(r.kktp ?? 75),
          r.is_locked ? 'Terkunci' : 'Draf',
          r.locked_at ? formatDateTimeID(r.locked_at) : '-'
        ]);
        try {
          const semTxt = sem ? `${sem.tahun_ajaran}_${sem.semester}` : 'semester';
          const info = window.SP_XLSX.downloadXlsx(`Status_Kunci_Penilaian_${semTxt}`, [
            {
              name: 'Status Kunci',
              headers: ['No', 'Kelas', 'Tingkat', 'Kode Mapel', 'Mata Pelajaran', 'Guru Pengampu', 'KKTP', 'Status', 'Waktu Kunci'],
              rows,
              alignments: ['center', 'left', 'center', 'center', 'left', 'left', 'center', 'center', 'center'],
              numberFormats: ['int', '', '', '', '', '', 'int', '', ''],
              widths: [6, 16, 10, 12, 28, 26, 9, 12, 20]
            }
          ]);
          setFlash('ok', `Status kunci berhasil diekspor: ${info.filename}`);
        } catch (err) {
          setFlash('err', err.message || 'Gagal mengekspor status kunci.');
        }
        render();
      };

      const handleExportLegerXlsx = async () => {
        if (!ensureXlsxReady()) return;
        if (!canOverview || !st.academicYearId || !st.overviewFilterClass) return;
        const sem = getCurrentSemester();
        const classes = uniqueClassesFromTargets(st.targets);
        const clsObj = classes.find((c) => c.class_id === st.overviewFilterClass);
        const clsName = clsObj ? clsObj.nama_kelas : 'Kelas';

        let lockedRows = st.raporLockedList;
        if (lockedRows === null) {
          try {
            const res = await callApi('get_locked_grades_for_rapor', {
              academic_year_id: st.academicYearId,
              class_id: st.overviewFilterClass,
              student_id: st.raporFilterStudent || undefined
            });
            if (!isAlive()) return;
            lockedRows = Array.isArray(res) ? res : [];
            st.raporLockedList = lockedRows;
          } catch (err) {
            setFlash('err', err.message || 'Gagal memuat nilai rapor terkunci untuk ekspor.');
            render();
            return;
          }
        }

        if (!lockedRows.length) {
          setFlash('err', 'Belum ada mata pelajaran terkunci pada kelas ini untuk diekspor ke leger.');
          render();
          return;
        }

        // Build pivoted leger matrix aligned to Legger_dd4e9dea.pdf template
        const subjectMap = new Map();
        const studentMap = new Map();
        lockedRows.forEach((r) => {
          const sbjKey = r.subject_id;
          if (!subjectMap.has(sbjKey)) {
            subjectMap.set(sbjKey, {
              subject_id: r.subject_id,
              kode: r.subject_kode || '',
              nama: r.subject_nama || sbjKey,
              kktp: toNumOrBlank(r.kktp_dipakai ?? 75)
            });
          } else if (subjectMap.get(sbjKey).kktp === '' && r.kktp_dipakai !== null && r.kktp_dipakai !== undefined) {
            subjectMap.get(sbjKey).kktp = toNumOrBlank(r.kktp_dipakai);
          }
          if (!studentMap.has(r.student_id)) {
            studentMap.set(r.student_id, {
              student_id: r.student_id,
              nis: r.nis_snapshot || '',
              nisn: r.nisn_snapshot || '',
              nama: r.nama_snapshot || '',
              grades: {}
            });
          }
          studentMap.get(r.student_id).grades[sbjKey] = r.nilai_rapor;
        });

        const subjects = Array.from(subjectMap.values()).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
        const students = Array.from(studentMap.values()).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));

        // Precompute Jumlah, Rata-rata, and standard competition Ranking (1, 2, 2, 4)
        const stats = students.map((s) => {
          let sum = 0;
          let count = 0;
          const gCells = subjects.map((sb) => {
            const val = s.grades[sb.subject_id];
            if (val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val))) {
              const num = Number(val);
              sum += num;
              count++;
              return num;
            }
            return '';
          });
          const avgRaw = count > 0 ? sum / count : null;
          const avg = avgRaw !== null ? Math.round(avgRaw * 100) / 100 : null;
          return { s, gCells, sum, count, avgRaw, avg, rank: null };
        });

        const rankedPool = stats
          .filter((item) => item.count > 0 && item.avgRaw !== null)
          .slice()
          .sort((a, b) => {
            if (b.avgRaw !== a.avgRaw) return b.avgRaw - a.avgRaw;
            if (b.sum !== a.sum) return b.sum - a.sum;
            return a.s.nama.localeCompare(b.s.nama, 'id');
          });
        let prevRank = 0;
        let prevAvg = null;
        let prevSum = null;
        rankedPool.forEach((item, idx) => {
          if (idx > 0 && Math.abs(item.avgRaw - prevAvg) < 1e-9 && item.sum === prevSum) {
            item.rank = prevRank;
          } else {
            item.rank = idx + 1;
            prevRank = item.rank;
            prevAvg = item.avgRaw;
            prevSum = item.sum;
          }
        });

        // Column indices (0-based):
        // 0: NO, 1: NIS, 2: NISN, 3: NAMA
        // 4 .. 4+N-1: Subjects
        // sumCol, avgCol, rankCol
        // sCol, iCol, aCol (KETERANGAN: S, I, A)
        // sosCol, spiCol, praCol (PENGEMBANGAN DIRI: Sosial, Spiritual, Pramuka)
        // noteCol (CATATAN WALI KELAS)
        const nSubj = subjects.length;
        const firstSubjCol = 4;
        const lastSubjCol = firstSubjCol + nSubj - 1;
        const sumCol = firstSubjCol + nSubj;
        const avgCol = sumCol + 1;
        const rankCol = sumCol + 2;
        const sCol = sumCol + 3;
        const iCol = sumCol + 4;
        const aCol = sumCol + 5;
        const sosCol = sumCol + 6;
        const spiCol = sumCol + 7;
        const praCol = sumCol + 8;
        const noteCol = sumCol + 9;
        const totalCols = noteCol + 1;

        const instName = String((session && session.institution_name) || 'STAFF PENDIDIK').trim().toUpperCase();
        const semUpper = sem ? String(sem.semester || '').trim().toUpperCase() : '';
        const taLabel = sem ? String(sem.tahun_ajaran || '').trim() : '';
        const kopSubtitle = `PENILAIAN SEMESTER ${semUpper || '-'} TAHUN PELAJARAN ${taLabel || '-'}`;

        const superHeader = new Array(totalCols).fill('');
        superHeader[0] = 'NO';
        superHeader[1] = 'NIS';
        superHeader[2] = 'NISN';
        superHeader[3] = 'NAMA';
        if (nSubj > 0) superHeader[firstSubjCol] = 'NILAI';
        superHeader[sumCol] = 'Jumlah';
        superHeader[avgCol] = 'Rata-rata';
        superHeader[rankCol] = 'Ranking';
        superHeader[sCol] = 'KETERANGAN';
        superHeader[sosCol] = 'PENGEMBANGAN DIRI';
        superHeader[noteCol] = 'CATATAN WALI KELAS';

        const legerHeaders = [
          'NO', 'NIS', 'NISN', 'NAMA',
          ...subjects.map((sb) => sb.nama),
          'Jumlah', 'Rata-rata', 'Ranking',
          'S', 'I', 'A',
          'Sosial', 'Spiritual', 'Pramuka',
          'Catatan Wali Kelas'
        ];
        const legerHeaderStyles = new Array(totalCols).fill(1);
        for (let c = firstSubjCol; c <= lastSubjCol; c++) legerHeaderStyles[c] = 20;

        const kkmValues = new Array(totalCols).fill('');
        kkmValues[0] = 'KKM';
        subjects.forEach((sb, idx) => {
          kkmValues[firstSubjCol + idx] = sb.kktp === '' ? '' : { v: sb.kktp, t: 'n', s: 15 };
        });

        const legerMerges = [
          // Kop rows
          { r1: 0, c1: 0, r2: 0, c2: totalCols - 1 },
          { r1: 1, c1: 0, r2: 1, c2: totalCols - 1 },
          { r1: 2, c1: 0, r2: 2, c2: totalCols - 1 },
          { r1: 4, c1: 0, r2: 4, c2: totalCols - 1 },
          // Super-header vertical & horizontal merges (rows 5 & 6, 0-based)
          { r1: 5, c1: 0, r2: 6, c2: 0 },
          { r1: 5, c1: 1, r2: 6, c2: 1 },
          { r1: 5, c1: 2, r2: 6, c2: 2 },
          { r1: 5, c1: 3, r2: 6, c2: 3 },
          { r1: 5, c1: sumCol, r2: 6, c2: sumCol },
          { r1: 5, c1: avgCol, r2: 6, c2: avgCol },
          { r1: 5, c1: rankCol, r2: 6, c2: rankCol },
          { r1: 5, c1: sCol, r2: 5, c2: aCol },
          { r1: 5, c1: sosCol, r2: 5, c2: praCol },
          { r1: 5, c1: noteCol, r2: 6, c2: noteCol },
          // KKM label merged across NO..NAMA (row 7, 0-based)
          { r1: 7, c1: 0, r2: 7, c2: 3 }
        ];
        if (nSubj > 1) {
          legerMerges.push({ r1: 5, c1: firstSubjCol, r2: 5, c2: lastSubjCol });
        }

        const legerTopRows = [
          { values: ['DAFTAR NILAI DAN PERINGKAT KELAS'], style: 12, height: 22 },
          { values: [kopSubtitle], style: 13, height: 19 },
          { values: [instName], style: 13, height: 19 },
          { values: [''], style: 14, height: 8 },
          { values: [`Kelas : ${clsName}`], style: 14, height: 19 },
          { values: superHeader, style: 1, height: 24 }
        ];

        const legerAligns = [
          'center', 'center', 'center', 'left',
          ...subjects.map(() => 'center'),
          'center', 'center', 'center',
          'center', 'center', 'center',
          'center', 'center', 'center',
          'left'
        ];
        const legerNumFmts = [
          'int', '', '', '',
          ...subjects.map(() => 'int'),
          'int', 'dec', 'int',
          '', '', '',
          '', '', '',
          ''
        ];
        const legerWidths = [
          5, 11, 13.5, 28,
          ...subjects.map(() => 5.5),
          8.5, 9, 8.5,
          4.5, 4.5, 4.5,
          8, 8.5, 8.5,
          24
        ];

        const legerRows = stats.map((item, idx) => [
          idx + 1,
          safeTextCell(item.s.nis),
          safeTextCell(item.s.nisn),
          item.s.nama,
          ...item.gCells,
          item.count > 0 ? { v: item.sum, t: 'n', s: 17 } : { v: '', s: 16 },
          item.avg !== null ? { v: item.avg, t: 'n', s: 22 } : { v: '', s: 22 },
          item.rank !== null ? { v: item.rank, t: 'n', s: 21 } : { v: '', s: 21 },
          // Placeholders S, I, A & Sosial, Spiritual, Pramuka & Catatan Wali Kelas
          '', '', '',
          '', '', '',
          { v: '', s: 19 }
        ]);

        const detailRows = lockedRows.map((r, idx) => [
          idx + 1,
          safeTextCell(r.nis_snapshot || ''),
          safeTextCell(r.nisn_snapshot || ''),
          r.nama_snapshot || '',
          r.subject_kode || '',
          r.subject_nama || '',
          toNumOrBlank(r.nilai_materi_avg),
          toNumOrBlank(r.nilai_sts),
          toNumOrBlank(r.nilai_asas),
          toNumOrBlank(r.nilai_rapor),
          r.predikat || '',
          toNumOrBlank(r.kktp_dipakai),
          r.deskripsi_capaian || '',
          r.locked_at ? formatDateTimeID(r.locked_at) : '-'
        ]);

        const statusRows = st.overviewList.map((r, idx) => [
          idx + 1,
          r.nama_kelas || clsName,
          r.tingkat || '',
          r.subject_kode || '',
          r.subject_nama || '',
          r.teacher_name || '-',
          toNumOrBlank(r.kktp ?? 75),
          r.is_locked ? 'Terkunci' : 'Draf',
          r.locked_at ? formatDateTimeID(r.locked_at) : '-'
        ]);

        const sheets = [
          {
            name: 'Leger Rapor',
            topRows: legerTopRows,
            headers: legerHeaders,
            headerStyles: legerHeaderStyles,
            headerHeight: 112,
            subHeaderRows: [{ values: kkmValues, style: 15, height: 20 }],
            rows: legerRows,
            merges: legerMerges,
            alignments: legerAligns,
            numberFormats: legerNumFmts,
            widths: legerWidths,
            freezeRow: 8,
            autoFilter: false,
            orientation: 'landscape',
            fitToWidth: 1
          },
          {
            name: 'Detail Semua Mapel',
            headers: [
              'No', 'NIS', 'NISN', 'Nama Siswa', 'Kode Mapel', 'Mata Pelajaran',
              'Sumatif Materi', 'STS', 'ASAS', 'Nilai Rapor', 'Predikat', 'KKTP',
              'Deskripsi Capaian', 'Waktu Kunci'
            ],
            rows: detailRows,
            alignments: ['center', 'center', 'center', 'left', 'center', 'left', 'center', 'center', 'center', 'center', 'center', 'center', 'left', 'center'],
            numberFormats: ['int', '', '', '', '', '', 'dec', 'int', 'int', 'int', '', 'int', '', ''],
            wraps: [false, false, false, false, false, false, false, false, false, false, false, false, true, false],
            widths: [6, 15, 16, 26, 12, 24, 14, 9, 9, 12, 10, 8, 44, 19]
          },
          {
            name: 'Status Kunci Kelas',
            headers: ['No', 'Kelas', 'Tingkat', 'Kode Mapel', 'Mata Pelajaran', 'Guru Pengampu', 'KKTP', 'Status', 'Waktu Kunci'],
            rows: statusRows,
            alignments: ['center', 'left', 'center', 'center', 'left', 'left', 'center', 'center', 'center'],
            numberFormats: ['int', '', '', '', '', '', 'int', '', ''],
            widths: [6, 16, 10, 12, 28, 26, 9, 12, 20]
          }
        ];

        try {
          const semTxt = sem ? `${sem.tahun_ajaran}_${sem.semester}` : 'semester';
          const info = window.SP_XLSX.downloadXlsx(`Leger_Rapor_${clsName}_${semTxt}`, sheets);
          setFlash('ok', `Leger rapor kelas berhasil diunduh: ${info.filename}`);
        } catch (err) {
          setFlash('err', err.message || 'Gagal membuat file Excel leger.');
        }
        render();
      };

      const bindEvents = () => {
        const semSel = container.querySelector('#pnSemSelect');
        if (semSel) {
          semSel.onchange = async () => {
            st.academicYearId = semSel.value;
            st.selectedAssessmentId = '';
            st.scoreData = null;
            st.gradesData = null;
            st.tpEditing = null;
            st.overviewFilterClass = '';
            st.raporLockedList = null;
            setFlash(null, '');
            try {
              await loadSemesterContext();
              await loadActiveTabData();
            } catch (err) {
              setFlash('err', err.message || 'Gagal mengganti semester.');
              render();
            }
          };
        }

        container.querySelectorAll('[data-pn-tab]').forEach((btn) => {
          btn.onclick = async () => {
            st.activeTab = btn.dataset.pnTab;
            setFlash(null, '');
            await loadActiveTabData();
          };
        });

        const tgtSel = container.querySelector('#pnTargetSelect');
        if (tgtSel) {
          tgtSel.onchange = async () => {
            st.selectedTargetKey = tgtSel.value;
            st.selectedAssessmentId = '';
            st.scoreData = null;
            st.expandedStudentIds.clear();
            setFlash(null, '');
            if (st.activeTab === 'nilai') await loadAssessments();
            if (st.activeTab === 'rekap') await loadClassGrades();
          };
        }

        // Nilai tab filters & actions
        const fJenis = container.querySelector('#pnFilterJenis');
        if (fJenis) {
          fJenis.onchange = async () => {
            st.assessmentFilterJenis = fJenis.value;
            await loadAssessments();
          };
        }
        const fInc = container.querySelector('#pnAsmIncInactive');
        if (fInc) {
          fInc.onchange = async () => {
            st.assessmentIncludeInactive = fInc.checked;
            await loadAssessments();
          };
        }
        const newAsmBtn = container.querySelector('#pnNewAsmBtn');
        if (newAsmBtn) newAsmBtn.onclick = () => openAssessmentModal(null);

        container.querySelectorAll('[data-pn-open-scores]').forEach((btn) => {
          btn.onclick = () => loadScores(btn.dataset.pnOpenScores);
        });
        container.querySelectorAll('[data-pn-edit-asm]').forEach((btn) => {
          btn.onclick = () => {
            const asm = st.assessments.find((x) => x.assessment_id === btn.dataset.pnEditAsm);
            if (asm) openAssessmentModal(asm);
          };
        });
        container.querySelectorAll('[data-pn-cancel-asm]').forEach((btn) => {
          btn.onclick = () => {
            const asm = st.assessments.find((x) => x.assessment_id === btn.dataset.pnCancelAsm);
            if (!asm) return;
            st.modal = {
              type: 'confirm',
              title: 'Batalkan Penilaian',
              message: `Batalkan penilaian "${asm.judul}"? Data tidak dihapus permanen, namun tidak lagi dihitung dalam rapor.`,
              confirmText: 'Ya, Batalkan',
              btnClass: 'btn-danger',
              onConfirm: async () => {
                await callApi('cancel_assessment', { assessment_id: asm.assessment_id });
                setFlash('ok', 'Penilaian dibatalkan.');
                await loadAssessments();
              }
            };
            render();
          };
        });

        // Score editor
        const backBtn = container.querySelector('#pnBackToAsmBtn');
        if (backBtn) {
          backBtn.onclick = async () => {
            st.selectedAssessmentId = '';
            st.scoreData = null;
            await loadAssessments();
          };
        }
        const expScoreBtn = container.querySelector('#pnExportScoreXlsxBtn');
        if (expScoreBtn) expScoreBtn.onclick = () => handleExportScoreXlsx();
        const saveTopBtn = container.querySelector('#pnSaveScoresTopBtn');
        if (saveTopBtn) saveTopBtn.onclick = () => handleSaveScores();

        const scoresForm = container.querySelector('#pnScoresForm');
        if (scoresForm) {
          scoresForm.onsubmit = (e) => {
            e.preventDefault();
            handleSaveScores();
          };
          scoresForm.querySelectorAll('[data-sf]').forEach((el) => {
            const sid = el.dataset.sid;
            const field = el.dataset.sf;
            const updateLiveEff = () => {
              if (!st.scoreData) return;
              const effEl = scoresForm.querySelector(`[data-eff="${sid}"]`);
              const row = st.scoreDraft[sid];
              if (!effEl || !row) return;
              const eff = row.is_excluded
                ? null
                : computeEffectivePreview(row.nilai_asli, row.nilai_remedial, st.scoreData.kktp, st.scoreData.remedial_cap_mode, st.scoreData.assessment.jenis);
              effEl.textContent = eff === null ? 'Kosong' : String(eff);
              effEl.className = 'badge ' + (eff === null ? 'pn-badge-muted' : eff < Number(st.scoreData.kktp || 75) ? 'pn-badge-danger' : 'pn-badge-ok');
            };

            if (field === 'is_excluded') {
              el.onchange = () => {
                if (!st.scoreDraft[sid]) return;
                st.scoreDraft[sid].is_excluded = el.checked;
                if (el.checked) {
                  st.scoreDraft[sid].nilai_asli = '';
                  st.scoreDraft[sid].nilai_remedial = '';
                }
                render();
              };
            } else {
              el.oninput = () => {
                if (!st.scoreDraft[sid]) return;
                st.scoreDraft[sid][field] = el.value;
                if (field === 'nilai_asli') {
                  const remEl = scoresForm.querySelector(`[data-sf="nilai_remedial"][data-sid="${sid}"]`);
                  if (remEl) {
                    const empty = String(el.value).trim() === '';
                    remEl.disabled = empty;
                    if (empty) {
                      remEl.value = '';
                      st.scoreDraft[sid].nilai_remedial = '';
                    }
                  }
                }
                if (field === 'nilai_asli' || field === 'nilai_remedial') updateLiveEff();
              };
            }
          });
        }

        // Rekap tab
        container.querySelectorAll('[data-pn-toggle-det]').forEach((btn) => {
          btn.onclick = () => {
            const sid = btn.dataset.pnToggleDet;
            if (st.expandedStudentIds.has(sid)) st.expandedStudentIds.delete(sid);
            else st.expandedStudentIds.add(sid);
            render();
          };
        });
        container.querySelectorAll('[data-pn-edit-desc]').forEach((btn) => {
          btn.onclick = () => {
            const sid = btn.dataset.pnEditDesc;
            const s = (st.gradesData && st.gradesData.students || []).find((x) => x.student_id === sid);
            if (!s) return;
            st.modal = {
              type: 'description',
              student_id: sid,
              nama: s.nama,
              deskripsi_otomatis: s.deskripsi_otomatis || '',
              use_manual: Boolean(s.is_manual_description),
              deskripsi_manual: s.deskripsi_manual || s.deskripsi_otomatis || ''
            };
            render();
          };
        });
        const expRekapBtn = container.querySelector('#pnExportRekapXlsxBtn');
        if (expRekapBtn) expRekapBtn.onclick = () => handleExportRekapXlsx();
        const lockBtn = container.querySelector('#pnLockGradesBtn');
        if (lockBtn) {
          lockBtn.onclick = () => {
            const cur = getCurrentTarget();
            if (!cur) return;
            st.modal = {
              type: 'confirm',
              title: 'Kunci Nilai Rapor',
              message: `Kunci nilai ${cur.nama_kelas} — ${cur.subject_nama}? Snapshot nilai akan dibekukan sebagai sumber resmi modul Rapor dan hanya dapat dibuka oleh Waka Kurikulum atau SERVER.`,
              confirmText: 'Ya, Kunci Nilai',
              btnClass: 'btn-teal',
              onConfirm: async () => {
                await callApi('lock_grades', {
                  academic_year_id: st.academicYearId,
                  class_id: cur.class_id,
                  subject_id: cur.subject_id
                });
                setFlash('ok', 'Nilai berhasil dikunci dan siap untuk modul Rapor.');
                await loadSemesterContext();
                await loadClassGrades();
              }
            };
            render();
          };
        }
        const unlockBtn = container.querySelector('#pnUnlockGradesBtn');
        if (unlockBtn) {
          unlockBtn.onclick = () => {
            const cur = getCurrentTarget();
            if (!cur) return;
            st.modal = {
              type: 'reason',
              title: 'Buka Kunci Nilai',
              message: `Buka kunci nilai ${cur.nama_kelas} — ${cur.subject_nama} agar dapat direvisi kembali.`,
              reasonLabel: 'Alasan Buka Kunci (wajib, min. 5 karakter)',
              confirmText: 'Buka Kunci',
              btnClass: 'btn-danger',
              onConfirm: async (reason) => {
                await callApi('unlock_grades', {
                  academic_year_id: st.academicYearId,
                  class_id: cur.class_id,
                  subject_id: cur.subject_id,
                  reason
                });
                setFlash('ok', 'Kunci nilai berhasil dibuka.');
                await loadSemesterContext();
                await loadClassGrades();
              }
            };
            render();
          };
        }

        // TP tab
        const tpForm = container.querySelector('#pnTpForm');
        if (tpForm) {
          tpForm.onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(tpForm);
            const btn = tpForm.querySelector('button[type="submit"]');
            if (btn) btn.disabled = true;
            try {
              await callApi('save_learning_objective', {
                objective_id: st.tpEditing ? st.tpEditing.objective_id : null,
                academic_year_id: st.academicYearId,
                subject_id: String(fd.get('subject_id') || '').trim(),
                tingkat: String(fd.get('tingkat') || '').trim(),
                kode: String(fd.get('kode') || '').trim() || null,
                deskripsi: String(fd.get('deskripsi') || '').trim(),
                urutan: Number(fd.get('urutan') || 1),
                is_active: true
              });
              st.tpEditing = null;
              setFlash('ok', 'Tujuan Pembelajaran berhasil disimpan.');
              await loadTp();
            } catch (err) {
              setFlash('err', err.message || 'Gagal menyimpan TP.');
              render();
            }
          };
        }
        const tpCancelEdit = container.querySelector('#pnTpCancelEditBtn');
        if (tpCancelEdit) tpCancelEdit.onclick = () => { st.tpEditing = null; render(); };

        const tpApply = container.querySelector('#pnTpApplyFilterBtn');
        if (tpApply) {
          tpApply.onclick = async () => {
            st.tpFilterSubject = (container.querySelector('#pnTpFilterSubject') || {}).value || '';
            st.tpFilterTingkat = (container.querySelector('#pnTpFilterTingkat') || {}).value || '';
            st.tpIncludeInactive = Boolean((container.querySelector('#pnTpIncInactive') || {}).checked);
            await loadTp();
          };
        }
        container.querySelectorAll('[data-pn-edit-tp]').forEach((btn) => {
          btn.onclick = () => {
            const tp = st.tpList.find((x) => x.objective_id === btn.dataset.pnEditTp);
            if (tp) {
              st.tpEditing = tp;
              render();
            }
          };
        });
        container.querySelectorAll('[data-pn-cancel-tp]').forEach((btn) => {
          btn.onclick = () => {
            const tp = st.tpList.find((x) => x.objective_id === btn.dataset.pnCancelTp);
            if (!tp) return;
            st.modal = {
              type: 'confirm',
              title: 'Nonaktifkan TP',
              message: `Nonaktifkan TP "${tp.kode || tp.deskripsi}"? Riwayat penilaian lama tetap utuh.`,
              confirmText: 'Ya, Nonaktifkan',
              btnClass: 'btn-danger',
              onConfirm: async () => {
                await callApi('cancel_learning_objective', { objective_id: tp.objective_id });
                setFlash('ok', 'Tujuan Pembelajaran dinonaktifkan.');
                await loadTp();
              }
            };
            render();
          };
        });

        // Pantau tab
        const ovClass = container.querySelector('#pnOverviewClass');
        if (ovClass) {
          ovClass.onchange = async () => {
            st.overviewFilterClass = ovClass.value;
            st.raporLockedList = null;
            await loadOverview();
          };
        }
        const expOverviewBtn = container.querySelector('#pnExportOverviewXlsxBtn');
        if (expOverviewBtn) expOverviewBtn.onclick = () => handleExportOverviewXlsx();
        const loadRaporBtn = container.querySelector('#pnLoadRaporBtn');
        if (loadRaporBtn) loadRaporBtn.onclick = () => loadLockedRapor();
        const expLegerBtn = container.querySelector('#pnExportLegerXlsxBtn');
        if (expLegerBtn) expLegerBtn.onclick = () => handleExportLegerXlsx();

        // Pengaturan tab
        const settingsForm = container.querySelector('#pnSettingsForm');
        if (settingsForm) {
          const updateSum = () => {
            const bm = Number(settingsForm.bobot_materi.value || 0);
            const bs = Number(settingsForm.bobot_sts.value || 0);
            const ba = Number(settingsForm.bobot_asas.value || 0);
            const total = bm + bs + ba;
            const lbl = settingsForm.querySelector('#pnWeightTotalLabel');
            if (lbl) {
              lbl.textContent = `Total: ${total}%`;
              lbl.className = 'badge ' + (total === 100 ? 'pn-badge-ok' : 'pn-badge-danger');
            }
          };
          settingsForm.bobot_materi.oninput = updateSum;
          settingsForm.bobot_sts.oninput = updateSum;
          settingsForm.bobot_asas.oninput = updateSum;
          settingsForm.onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(settingsForm);
            const bm = Number(fd.get('bobot_materi'));
            const bs = Number(fd.get('bobot_sts'));
            const ba = Number(fd.get('bobot_asas'));
            if (bm + bs + ba !== 100) {
              setFlash('err', 'Total bobot harus tepat 100%.');
              render();
              return;
            }
            try {
              await callApi('save_grade_settings', {
                academic_year_id: st.academicYearId,
                bobot_materi: bm,
                bobot_sts: bs,
                bobot_asas: ba,
                remedial_cap_mode: String(fd.get('remedial_cap_mode') || 'BATAS_KKTP')
              });
              setFlash('ok', 'Pengaturan bobot & kebijakan remedial berhasil disimpan.');
              await loadSettingsTab();
            } catch (err) {
              setFlash('err', err.message || 'Gagal menyimpan pengaturan bobot.');
              render();
            }
          };
        }

        const semLockBtn = container.querySelector('#pnToggleSemLockBtn');
        if (semLockBtn) {
          semLockBtn.onclick = () => {
            const currentlyLocked = Boolean(st.settings && st.settings.semester_locked);
            if (currentlyLocked) {
              st.modal = {
                type: 'reason',
                title: 'Buka Kunci Semester Penuh',
                message: 'Membuka kunci semester akan mengizinkan kembali pengeditan nilai oleh guru pengampu dan Waka Kurikulum.',
                reasonLabel: 'Alasan Buka Kunci Semester (min. 5 karakter)',
                confirmText: 'Buka Kunci Semester',
                btnClass: 'btn-primary',
                onConfirm: async (reason) => {
                  await callApi('set_grade_semester_lock', {
                    academic_year_id: st.academicYearId,
                    semester_locked: false,
                    reason
                  });
                  setFlash('ok', 'Kunci semester penuh berhasil dibuka.');
                  await loadSemesterContext();
                  await loadSettingsTab();
                }
              };
            } else {
              st.modal = {
                type: 'confirm',
                title: 'Kunci Semester Penuh',
                message: 'Kunci seluruh penilaian pada semester ini? Guru dan Waka Kurikulum tidak dapat mengubah nilai atau membuka kunci kelas selama semester terkunci penuh.',
                confirmText: 'Ya, Kunci Penuh',
                btnClass: 'btn-danger',
                onConfirm: async () => {
                  await callApi('set_grade_semester_lock', {
                    academic_year_id: st.academicYearId,
                    semester_locked: true,
                    reason: null
                  });
                  setFlash('ok', 'Semester berhasil dikunci penuh.');
                  await loadSemesterContext();
                  await loadSettingsTab();
                }
              };
            }
            render();
          };
        }

        const kktpForm = container.querySelector('#pnKktpForm');
        if (kktpForm) {
          kktpForm.onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(kktpForm);
            try {
              await callApi('save_grade_kktp', {
                academic_year_id: st.academicYearId,
                subject_id: String(fd.get('subject_id') || '').trim(),
                tingkat: String(fd.get('tingkat') || '').trim(),
                kktp: Number(fd.get('kktp'))
              });
              setFlash('ok', 'KKTP berhasil disimpan.');
              await loadSemesterContext();
              await loadSettingsTab();
            } catch (err) {
              setFlash('err', err.message || 'Gagal menyimpan KKTP.');
              render();
            }
          };
        }

        // Modal close & submit bindings
        const closeBtn = container.querySelector('#pnModalCloseBtn');
        if (closeBtn) closeBtn.onclick = () => { st.modal = null; render(); };

        if (st.modal && st.modal.type === 'assessment') {
          bindDateWidget(container, 'pnAsmDate', (iso, raw, err) => {
            if (!st.modal || st.modal.type !== 'assessment') return;
            st.modal.tanggal = iso || st.modal.tanggal;
            st.modal.rawTanggal = raw;
            st.modal.dateError = err;
          });
          const jenisSel = container.querySelector('#pnAsmJenis');
          if (jenisSel) {
            jenisSel.onchange = () => {
              st.modal.jenis = jenisSel.value;
              const tpLbl = container.querySelector('#pnAsmTpSection label');
              if (tpLbl) {
                tpLbl.innerHTML = 'Tujuan Pembelajaran (TP) ' + (jenisSel.value === 'SUMATIF_MATERI'
                  ? '<span class="pn-req">*wajib minimal 1 untuk Sumatif Materi</span>'
                  : '(opsional)');
              }
            };
          }
          const asmForm = container.querySelector('#pnAsmModalForm');
          if (asmForm) {
            asmForm.onsubmit = async (e) => {
              e.preventDefault();
              const cur = getCurrentTarget();
              if (!cur) return;
              const errBox = asmForm.querySelector('#pnAsmModalErr');
              const textEl = asmForm.querySelector('#pnAsmDate');
              const parsedDate = parseDDMMYYYY(textEl ? textEl.value : '');
              if (!parsedDate.ok || parsedDate.empty) {
                if (errBox) errBox.innerHTML = renderAlert('err', parsedDate.error || 'Tanggal penilaian wajib diisi (DD-MM-YYYY).');
                return;
              }
              const fd = new FormData(asmForm);
              const jenis = String(fd.get('jenis') || '');
              const objectiveIds = fd.getAll('objective_ids').map((x) => String(x));
              if (jenis === 'SUMATIF_MATERI' && objectiveIds.length === 0) {
                if (errBox) errBox.innerHTML = renderAlert('err', 'Sumatif Materi wajib dikaitkan dengan minimal satu Tujuan Pembelajaran (TP).');
                return;
              }
              const subBtn = asmForm.querySelector('button[type="submit"]');
              if (subBtn) subBtn.disabled = true;
              try {
                await callApi('save_assessment', {
                  assessment_id: st.modal.assessment_id || null,
                  academic_year_id: st.academicYearId,
                  class_id: cur.class_id,
                  subject_id: cur.subject_id,
                  jenis,
                  judul: String(fd.get('judul') || '').trim(),
                  tanggal: parsedDate.iso,
                  keterangan: String(fd.get('keterangan') || '').trim() || null,
                  objective_ids: objectiveIds
                });
                st.modal = null;
                setFlash('ok', 'Penilaian berhasil disimpan.');
                await loadAssessments();
              } catch (err) {
                if (subBtn) subBtn.disabled = false;
                if (errBox) errBox.innerHTML = renderAlert('err', err.message || 'Gagal menyimpan penilaian.');
              }
            };
          }
        }

        if (st.modal && st.modal.type === 'description') {
          const cb = container.querySelector('#pnDescUseManual');
          const wrap = container.querySelector('#pnDescManualWrap');
          if (cb && wrap) {
            cb.onchange = () => { wrap.hidden = !cb.checked; };
          }
          const dForm = container.querySelector('#pnDescModalForm');
          if (dForm) {
            dForm.onsubmit = async (e) => {
              e.preventDefault();
              const cur = getCurrentTarget();
              if (!cur) return;
              const fd = new FormData(dForm);
              const useManual = Boolean(cb && cb.checked);
              const text = String(fd.get('deskripsi_manual') || '').trim();
              const errBox = dForm.querySelector('#pnDescModalErr');
              if (useManual && !text) {
                if (errBox) errBox.innerHTML = renderAlert('err', 'Teks deskripsi manual wajib diisi.');
                return;
              }
              try {
                await callApi('save_grade_description', {
                  academic_year_id: st.academicYearId,
                  class_id: cur.class_id,
                  subject_id: cur.subject_id,
                  student_id: st.modal.student_id,
                  use_manual: useManual,
                  deskripsi_manual: useManual ? text : null
                });
                st.modal = null;
                setFlash('ok', 'Deskripsi capaian diperbarui.');
                await loadClassGrades();
              } catch (err) {
                if (errBox) errBox.innerHTML = renderAlert('err', err.message || 'Gagal menyimpan deskripsi.');
              }
            };
          }
        }

        if (st.modal && (st.modal.type === 'confirm' || st.modal.type === 'reason')) {
          const cForm = container.querySelector('#pnConfirmModalForm');
          if (cForm) {
            cForm.onsubmit = async (e) => {
              e.preventDefault();
              const errBox = cForm.querySelector('#pnConfirmModalErr');
              const fd = new FormData(cForm);
              const reason = st.modal.type === 'reason' ? String(fd.get('reason') || '').trim() : '';
              if (st.modal.type === 'reason' && reason.length < 5) {
                if (errBox) errBox.innerHTML = renderAlert('err', 'Alasan wajib diisi (minimal 5 karakter).');
                return;
              }
              const subBtn = cForm.querySelector('button[type="submit"]');
              if (subBtn) subBtn.disabled = true;
              const fn = st.modal.onConfirm;
              try {
                st.modal = null;
                await fn(reason);
              } catch (err) {
                setFlash('err', err.message || 'Tindakan gagal diproses.');
                render();
              }
            };
          }
        }
      };

      // Initial load
      container.innerHTML = `<div class="card">${renderStateBox('loading', 'Memuat modul Penilaian...')}</div>`;
      try {
        await loadSemesters();
        if (!isAlive()) return;
        await loadSemesterContext();
        if (!isAlive()) return;
        await loadActiveTabData();
      } catch (err) {
        if (!isAlive()) return;
        container.innerHTML = `
          <div class="card">
            <h3>Penilaian &amp; Nilai Rapor</h3>
            ${renderStateBox('error', 'Gagal Memuat Modul Penilaian', err.message || 'Terjadi kesalahan saat menghubungi server.')}
          </div>
        `;
      }
    }
  };
})();
