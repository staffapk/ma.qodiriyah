import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const VALID_ROLES = [
  "SERVER", "KEPALA_SEKOLAH", "WAKA_KURIKULUM", "WAKA_KESISWAAN", "WAKA_HUMAS",
  "WAKA_SARPRAS", "BENDAHARA", "BK", "WALI_KELAS", "GURU_MAPEL", "TU",
  "STAF_KANTIN", "STAF_KEBUN", "KEPALA_PERPUSTAKAAN", "PUSTAKAWAN",
  "KEPALA_LABORATORIUM", "LABORAN", "OPERATOR_SEKOLAH", "PEMBINA_EKSTRAKURIKULER",
  "SATPAM", "GURU_PIKET", "PETUGAS_KEBERSIHAN", "PETUGAS_UKS", "STAF_KOPERASI"
];

const RATE_LIMIT_MAX_ATTEMPTS = 5;
const RATE_LIMIT_LOCK_SECONDS = 15 * 60;
const PASSWORD_HASH_ITERATIONS = 1000;

const ATTENDANCE_STATUSES = new Set(["Hadir", "Sakit", "Izin", "Alpa"]);
const MAX_TEXT_LENGTH = 2000;
const MAX_SHORT_TEXT_LENGTH = 500;
const MAX_ATTENDANCE_ROWS = 500;
const ABSENSI_DB_ERROR_MSG = "Terjadi kesalahan saat memproses data absensi. Silakan coba lagi.";
const JADWAL_DB_ERROR_MSG = "Terjadi kesalahan saat memproses data jadwal pelajaran. Silakan coba lagi.";
const PENILAIAN_DB_ERROR_MSG = "Terjadi kesalahan saat memproses data penilaian. Silakan coba lagi.";
const PENILAIAN_JENIS = new Set(["FORMATIF", "SUMATIF_MATERI", "STS", "ASAS"]);
const PENILAIAN_REMEDIAL_MODES = new Set(["BATAS_KKTP", "NILAI_TERTINGGI"]);
const PENILAIAN_MAX_OBJECTIVE_IDS = 50;
const PENILAIAN_MAX_SCORE_ROWS = 500;
const PENILAIAN_READ_ROLES = ["SERVER", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "WALI_KELAS", "GURU_MAPEL"];
const PENILAIAN_OVERVIEW_ROLES = ["SERVER", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "WALI_KELAS"];
const MAX_LABEL_LENGTH = 100;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonOk(data: unknown) {
  return new Response(JSON.stringify({ ok: true, data }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" }
  });
}

function jsonErr(error: string, code = "SERVER_ERROR") {
  return new Response(JSON.stringify({ ok: false, error, code }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" }
  });
}

function getPepperOrThrow(): string {
  const pepper = Deno.env.get("PEPPER") || "";
  if (!pepper.trim()) {
    const e = new Error("PEPPER belum dikonfigurasi di Secrets Supabase.");
    (e as { code?: string }).code = "PEPPER_MISSING";
    throw e;
  }
  return pepper;
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256Hex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const sa = String(a || "").toLowerCase();
  const sb = String(b || "").toLowerCase();
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

async function hashPasswordV2(secret: string, salt: string, iterations = PASSWORD_HASH_ITERATIONS): Promise<string> {
  const pepper = getPepperOrThrow();
  if (!salt) throw new Error("Salt wajib diisi untuk membuat hash v2.");
  const key = `${pepper}:${salt}`;
  let digest = await hmacSha256Hex(key, String(secret));
  for (let i = 1; i < iterations; i++) {
    digest = await hmacSha256Hex(key, `${digest}:${i}`);
  }
  return `v2$${iterations}$${digest}`;
}

function isV2Hash(stored: string): boolean {
  return /^v2\$\d+\$[0-9a-fA-F]+$/.test(String(stored || "").trim());
}

async function verifyHash(input: string, salt: string, stored: string): Promise<boolean> {
  const s = String(stored || "").trim();
  if (!s) return false;
  if (isV2Hash(s)) {
    const [, iterStr, storedHex] = s.split("$");
    const iter = parseInt(iterStr, 10);
    if (!Number.isInteger(iter) || iter <= 0 || !storedHex) return false;
    const computed = await hashPasswordV2(input, salt, iter);
    return timingSafeEqualHex(computed.split("$")[2], storedHex);
  }
  const legacyHex = await sha256Hex(`${salt}:${input}`);
  return timingSafeEqualHex(legacyHex, s);
}

function validateDateDDMMYYYY(val: unknown, label: string): string {
  const s = String(val ?? "").trim();
  if (!s) return "";
  const m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!m) throw new Error(`${label} harus berformat DD-MM-YYYY.`);
  const d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = parseInt(m[3], 10);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new Error(`${label} bukan tanggal yang valid.`);
  }
  return s;
}

function toIsoFromDDMMYYYY(s: string): string | null {
  if (!s) return null;
  const [d, m, y] = s.split("-");
  return `${y}-${m}-${d}`;
}

function toDDMMYYYYFromIso(v: string | null): string {
  if (!v) return "";
  const m = String(v).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(v);
}

// Helper validasi khusus Modul Absensi & Jurnal Mengajar
function validateIsoDateYYYYMMDD(val: unknown, label: string, required = true): string | null {
  const s = String(val ?? "").trim();
  if (!s) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`${label} harus berformat YYYY-MM-DD.`);
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new Error(`${label} bukan tanggal yang valid.`);
  }
  return s;
}

function validateEntityId(val: unknown, label: string, required = true): string | null {
  const s = String(val ?? "").trim();
  if (!s) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  if (s.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(s)) {
    throw new Error(`Format ${label} tidak valid.`);
  }
  return s;
}

function validateJamRange(mulaiRaw: unknown, selesaiRaw: unknown): { jamMulai: number; jamSelesai: number } {
  const mulai = Number(mulaiRaw);
  const selesai = Number(selesaiRaw);
  if (!Number.isInteger(mulai) || !Number.isInteger(selesai)) {
    throw new Error("Jam ke mulai dan selesai harus berupa bilangan bulat.");
  }
  if (mulai < 1 || selesai > 20 || selesai < mulai) {
    throw new Error("Jam ke tidak valid (1–20, jam selesai harus >= jam mulai).");
  }
  return { jamMulai: mulai, jamSelesai: selesai };
}

function validateBoundedText(val: unknown, label: string, maxLen: number, required = false): string | null {
  if (val === undefined || val === null) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  if (typeof val !== "string") {
    throw new Error(`${label} harus berupa teks.`);
  }
  const s = val.trim();
  if (!s) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  if (s.length > maxLen) {
    throw new Error(`${label} maksimal ${maxLen} karakter.`);
  }
  return s;
}

function validateOptionalBoolean(val: unknown, label: string, defaultValue: boolean): boolean {
  if (val === undefined || val === null) {
    return defaultValue;
  }
  if (typeof val !== "boolean") {
    throw new Error(`${label} harus berupa boolean (true/false).`);
  }
  return val;
}

function throwAbsensiRpcError(error: { code?: string; message?: string }, context: string): never {
  if (error.code === "P0001") {
    const e = new Error(error.message || ABSENSI_DB_ERROR_MSG);
    (e as { code?: string }).code = "P0001";
    throw e;
  }
  console.error(`[absensi_jurnal:${context}]`, error);
  const e = new Error(ABSENSI_DB_ERROR_MSG);
  (e as { code?: string }).code = "DB_ERROR";
  throw e;
}

// Helper validasi & penanganan error khusus Modul Jadwal Pelajaran
function throwJadwalRpcError(error: { code?: string; message?: string }, context: string): never {
  if (error.code === "P0001") {
    const e = new Error(error.message || JADWAL_DB_ERROR_MSG);
    (e as { code?: string }).code = "P0001";
    throw e;
  }
  console.error(`[jadwal_pelajaran:${context}]`, error);
  const e = new Error(JADWAL_DB_ERROR_MSG);
  (e as { code?: string }).code = "DB_ERROR";
  throw e;
}

// Helper validasi & penanganan error khusus Modul Penilaian
function throwPenilaianRpcError(error: { code?: string; message?: string }, context: string): never {
  if (error.code === "P0001") {
    const e = new Error(error.message || PENILAIAN_DB_ERROR_MSG);
    (e as { code?: string }).code = "P0001";
    throw e;
  }
  console.error(`[penilaian:${context}]`, error);
  const e = new Error(PENILAIAN_DB_ERROR_MSG);
  (e as { code?: string }).code = "DB_ERROR";
  throw e;
}

function validateStrictIntRange(
  val: unknown,
  label: string,
  min: number,
  max: number,
  required = true
): number | null {
  if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  if (typeof val === "boolean") {
    throw new Error(`${label} harus berupa bilangan bulat ${min} sampai ${max}.`);
  }
  let num: number;
  if (typeof val === "number") {
    if (!Number.isFinite(val) || !Number.isInteger(val)) {
      throw new Error(`${label} harus berupa bilangan bulat ${min} sampai ${max}.`);
    }
    num = val;
  } else if (typeof val === "string") {
    const s = val.trim();
    if (!/^\d+$/.test(s)) {
      throw new Error(`${label} harus berupa bilangan bulat ${min} sampai ${max}.`);
    }
    num = parseInt(s, 10);
  } else {
    throw new Error(`${label} harus berupa bilangan bulat ${min} sampai ${max}.`);
  }
  if (num < min || num > max) {
    throw new Error(`${label} harus berupa bilangan bulat ${min} sampai ${max}.`);
  }
  return num;
}

function validatePenilaianJenis(val: unknown, required = true): string | null {
  if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
    if (required) throw new Error("Jenis penilaian wajib diisi.");
    return null;
  }
  if (typeof val !== "string") {
    throw new Error("Jenis penilaian harus FORMATIF, SUMATIF_MATERI, STS, atau ASAS.");
  }
  const s = val.trim().toUpperCase();
  if (!PENILAIAN_JENIS.has(s)) {
    throw new Error("Jenis penilaian harus FORMATIF, SUMATIF_MATERI, STS, atau ASAS.");
  }
  return s;
}

function validateRemedialCapMode(val: unknown): string {
  if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
    return "BATAS_KKTP";
  }
  if (typeof val !== "string") {
    throw new Error("Kebijakan remedial harus BATAS_KKTP atau NILAI_TERTINGGI.");
  }
  const s = val.trim().toUpperCase();
  if (!PENILAIAN_REMEDIAL_MODES.has(s)) {
    throw new Error("Kebijakan remedial harus BATAS_KKTP atau NILAI_TERTINGGI.");
  }
  return s;
}

function validateObjectiveIdsArray(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Daftar Tujuan Pembelajaran (objective_ids) harus berupa array.");
  }
  if (raw.length > PENILAIAN_MAX_OBJECTIVE_IDS) {
    throw new Error(`Maksimal ${PENILAIAN_MAX_OBJECTIVE_IDS} Tujuan Pembelajaran per penilaian.`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const id = validateEntityId(raw[i], `objective_ids item ke-${i + 1}`, true) as string;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function validatePenilaianScoreRows(raw: unknown): Array<{
  student_id: string;
  nilai_asli: number | null;
  nilai_remedial: number | null;
  is_excluded: boolean;
  excluded_reason: string | null;
  catatan: string | null;
}> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("Daftar nilai siswa wajib berupa array dan tidak boleh kosong.");
  }
  if (raw.length > PENILAIAN_MAX_SCORE_ROWS) {
    throw new Error(`Maksimal ${PENILAIAN_MAX_SCORE_ROWS} baris nilai siswa per penyimpanan.`);
  }
  const seen = new Set<string>();
  const normalized: Array<{
    student_id: string;
    nilai_asli: number | null;
    nilai_remedial: number | null;
    is_excluded: boolean;
    excluded_reason: string | null;
    catatan: string | null;
  }> = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Baris nilai ke-${i + 1} tidak valid.`);
    }
    const r = item as Record<string, unknown>;
    const studentId = validateEntityId(r.student_id, `student_id baris ke-${i + 1}`, true) as string;
    if (seen.has(studentId)) {
      throw new Error(`Duplikat student_id (${studentId}) dalam satu kiriman nilai.`);
    }
    seen.add(studentId);
    const isExcluded = validateOptionalBoolean(r.is_excluded, `is_excluded baris ke-${i + 1}`, false);
    const excludedReason = validateBoundedText(r.excluded_reason, `Alasan pengecualian baris ke-${i + 1}`, 300, isExcluded);
    const catatan = validateBoundedText(r.catatan, `Catatan baris ke-${i + 1}`, 300, false);
    const nilaiAsli = isExcluded
      ? null
      : validateStrictIntRange(r.nilai_asli, `Nilai asli baris ke-${i + 1}`, 0, 100, false);
    const nilaiRemedial = isExcluded
      ? null
      : validateStrictIntRange(r.nilai_remedial, `Nilai remedial baris ke-${i + 1}`, 0, 100, false);
    if (!isExcluded && nilaiRemedial !== null && nilaiAsli === null) {
      throw new Error(`Baris ke-${i + 1}: nilai asli wajib diisi sebelum memasukkan nilai remedial.`);
    }
    normalized.push({
      student_id: studentId,
      nilai_asli: nilaiAsli,
      nilai_remedial: nilaiRemedial,
      is_excluded: isExcluded,
      excluded_reason: isExcluded ? excludedReason : null,
      catatan
    });
  }
  return normalized;
}

function validateDayOfWeek(val: unknown, label: string, required = true): number | null {
  if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  if (typeof val === "boolean" || (typeof val !== "number" && typeof val !== "string")) {
    throw new Error(`${label} harus berupa bilangan bulat 1 (Senin) sampai 7 (Minggu).`);
  }
  const num = Number(val);
  if (!Number.isInteger(num) || num < 1 || num > 7) {
    throw new Error(`${label} harus berupa bilangan bulat 1 (Senin) sampai 7 (Minggu).`);
  }
  return num;
}

function validateSingleJamKe(val: unknown, label: string, required = true): number | null {
  if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  if (typeof val === "boolean" || (typeof val !== "number" && typeof val !== "string")) {
    throw new Error(`${label} harus berupa bilangan bulat 1–20.`);
  }
  const num = Number(val);
  if (!Number.isInteger(num) || num < 1 || num > 20) {
    throw new Error(`${label} harus berupa bilangan bulat 1–20.`);
  }
  return num;
}

function validateScheduleJamRange(mulaiRaw: unknown, selesaiRaw: unknown): { jamMulai: number; jamSelesai: number } {
  const jamMulai = validateSingleJamKe(mulaiRaw, "Jam ke mulai", true) as number;
  const jamSelesai = validateSingleJamKe(selesaiRaw, "Jam ke selesai", true) as number;
  if (jamSelesai < jamMulai) {
    throw new Error("Jam ke selesai tidak boleh lebih kecil dari jam ke mulai.");
  }
  return { jamMulai, jamSelesai };
}

function validateTimeHHMM(val: unknown, label: string, required = true): string | null {
  if (val === undefined || val === null) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  if (typeof val !== "string") {
    throw new Error(`${label} harus berupa teks berformat HH:MM.`);
  }
  const s = val.trim();
  if (!s) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return null;
  }
  const m = s.match(/^(\d{2}):(\d{2})$/);
  if (!m) throw new Error(`${label} harus berformat HH:MM.`);
  const h = parseInt(m[1], 10);
  const mi = parseInt(m[2], 10);
  if (h < 0 || h > 23 || mi < 0 || mi > 59) {
    throw new Error(`${label} bukan waktu yang valid (00:00–23:59).`);
  }
  return s;
}

function validateSchoolDaysArray(raw: unknown): Array<{ day_of_week: number; is_active: boolean }> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("Daftar hari belajar wajib berupa array yang tidak kosong.");
  }
  if (raw.length > 7) {
    throw new Error("Daftar hari belajar maksimal 7 hari.");
  }
  const seen = new Set<number>();
  const normalized: Array<{ day_of_week: number; is_active: boolean }> = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Item hari belajar ke-${i + 1} tidak valid.`);
    }
    const r = item as Record<string, unknown>;
    const dow = validateDayOfWeek(r.day_of_week, `day_of_week item ke-${i + 1}`, true) as number;
    if (seen.has(dow)) {
      throw new Error(`Hari ke-${dow} tidak boleh duplikat dalam daftar.`);
    }
    seen.add(dow);
    if (typeof r.is_active !== "boolean") {
      throw new Error(`is_active untuk hari ke-${dow} harus berupa boolean (true/false).`);
    }
    normalized.push({ day_of_week: dow, is_active: r.is_active });
  }
  return normalized;
}

function isoDateDiffDays(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000);
}

function validateAttendanceRows(raw: unknown, label: string, required: boolean) {
  if (raw === undefined || raw === null) {
    if (required) throw new Error(`${label} wajib diisi.`);
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error(`${label} harus berupa daftar (array).`);
  }
  if (raw.length > MAX_ATTENDANCE_ROWS) {
    throw new Error(`${label} melebihi batas maksimal ${MAX_ATTENDANCE_ROWS} baris.`);
  }
  const seenStudents = new Set<string>();
  const normalized: Array<{ student_id: string; status: string; keterangan: string | null }> = [];
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i];
    if (!row || typeof row !== "object") {
      throw new Error(`Baris ${label} ke-${i + 1} tidak valid.`);
    }
    const r = row as Record<string, unknown>;
    const studentId = validateEntityId(r.student_id, `student_id baris ${i + 1}`, true) as string;
    if (seenStudents.has(studentId)) {
      throw new Error(`Daftar siswa pada ${label} tidak boleh ganda (duplikat: ${studentId}).`);
    }
    seenStudents.add(studentId);
    const status = String(r.status ?? "Hadir").trim() || "Hadir";
    if (!ATTENDANCE_STATUSES.has(status)) {
      throw new Error(`Status absensi baris ${i + 1} harus Hadir, Sakit, Izin, atau Alpa.`);
    }
    const ket = validateBoundedText(r.keterangan, `Keterangan baris ${i + 1}`, MAX_SHORT_TEXT_LENGTH, false);
    normalized.push({ student_id: studentId, status, keterangan: ket });
  }
  return normalized;
}

async function rateLimitKey(bucket: string, id: string): Promise<string> {
  return "RL_" + (await sha256Hex(`${bucket}|${id}`)).slice(0, 48);
}

// deno-lint-ignore no-explicit-any
async function checkRateLimit(sb: any, bucket: string, id: string) {
  const key = await rateLimitKey(bucket, id);
  const { data } = await sb.from("rate_limits").select("*").eq("key", key).maybeSingle();
  if (data?.locked_until && new Date(data.locked_until).getTime() > Date.now()) {
    const e = new Error("Terlalu banyak percobaan gagal. Silakan coba lagi setelah 15 menit.");
    (e as { code?: string }).code = "RATE_LIMITED";
    throw e;
  }
}

// deno-lint-ignore no-explicit-any
async function recordRateLimitFailure(sb: any, bucket: string, id: string) {
  const key = await rateLimitKey(bucket, id);
  const now = Date.now();
  const { data } = await sb.from("rate_limits").select("*").eq("key", key).maybeSingle();
  let attempts = (data?.attempts || 0) + 1;
  let lockedUntil: string | null = null;
  if (attempts >= RATE_LIMIT_MAX_ATTEMPTS) {
    lockedUntil = new Date(now + RATE_LIMIT_LOCK_SECONDS * 1000).toISOString();
    attempts = 0;
  }
  await sb.from("rate_limits").upsert({
    key,
    attempts,
    locked_until: lockedUntil,
    updated_at: new Date(now).toISOString()
  });
}

// deno-lint-ignore no-explicit-any
async function clearRateLimit(sb: any, bucket: string, id: string) {
  const key = await rateLimitKey(bucket, id);
  await sb.from("rate_limits").delete().eq("key", key);
}

// deno-lint-ignore no-explicit-any
async function writeAudit(sb: any, instId: string, actorId: string, actorUsername: string, action: string, target: string, meta: unknown) {
  await sb.from("audit_logs").insert({
    audit_id: "AUD-" + crypto.randomUUID().slice(0, 8),
    institution_id: instId,
    actor_user_id: actorId || null,
    actor_username: actorUsername,
    action,
    target,
    metadata_json: JSON.stringify(meta || {}),
    created_at: new Date().toISOString()
  });
}

// deno-lint-ignore no-explicit-any
async function getUserRoles(sb: any, instId: string, userId: string): Promise<string[]> {
  const { data } = await sb.from("user_roles")
    .select("role_code")
    .eq("institution_id", instId)
    .eq("user_id", userId)
    .eq("is_active", true);
  return (data || []).map((r: { role_code: string }) => r.role_code);
}

// deno-lint-ignore no-explicit-any
async function requireAuth(sb: any, token: string, allowMustChange = false) {
  if (!token) {
    const e = new Error("Sesi tidak ditemukan. Silakan login.");
    (e as { code?: string }).code = "UNAUTHORIZED";
    throw e;
  }
  const tokenHash = await sha256Hex(token);
  const { data: sess } = await sb.from("sessions").select("*").eq("token_hash", tokenHash).maybeSingle();
  if (!sess || sess.revoked || new Date(sess.expires_at).getTime() < Date.now()) {
    const e = new Error("Sesi berakhir atau telah dicabut.");
    (e as { code?: string }).code = "SESSION_EXPIRED";
    throw e;
  }
  const { data: inst } = await sb.from("institutions").select("*").eq("institution_id", sess.institution_id).maybeSingle();
  if (!inst || !inst.is_active) {
    const e = new Error("Lembaga tidak aktif.");
    (e as { code?: string }).code = "INSTITUTION_INACTIVE";
    throw e;
  }
  const { data: user } = await sb.from("users").select("*").eq("institution_id", sess.institution_id).eq("user_id", sess.user_id).maybeSingle();
  if (!user || !user.is_active) {
    const e = new Error("Akun tidak aktif.");
    (e as { code?: string }).code = "USER_INACTIVE";
    throw e;
  }
  if (user.must_change_password && !allowMustChange) {
    const e = new Error("Anda wajib mengganti password sementara sebelum melanjutkan.");
    (e as { code?: string }).code = "MUST_CHANGE_PASSWORD";
    throw e;
  }
  const roles = await getUserRoles(sb, sess.institution_id, sess.user_id);
  return { institution_id: sess.institution_id, user_id: sess.user_id, username: user.username, roles, user, token_hash: tokenHash };
}

function requireRole(auth: { roles: string[] }, roleCode: string) {
  if (!auth.roles.includes(roleCode)) {
    const e = new Error(`Akses ditolak: memerlukan peran ${roleCode}.`);
    (e as { code?: string }).code = "FORBIDDEN";
    throw e;
  }
}

function requireAnyRole(auth: { roles: string[] }, roleCodes: string[]) {
  if (!roleCodes.some(rc => auth.roles.includes(rc))) {
    const e = new Error(`Akses ditolak: memerlukan peran ${roleCodes.join(" atau ")}.`);
    (e as { code?: string }).code = "FORBIDDEN";
    throw e;
  }
}

// deno-lint-ignore no-explicit-any
async function issueSession(sb: any, instId: string, userId: string): Promise<string> {
  const rawToken = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const tokenHash = await sha256Hex(rawToken);
  await sb.from("sessions").insert({
    token_hash: tokenHash,
    institution_id: instId,
    user_id: userId,
    expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    revoked: false,
    created_at: new Date().toISOString()
  });
  return rawToken;
}

// deno-lint-ignore no-explicit-any
async function buildSessionPayload(sb: any, instId: string, userId: string) {
  const [{ data: inst }, { data: user }, { data: prof }, roles] = await Promise.all([
    sb.from("institutions").select("*").eq("institution_id", instId).maybeSingle(),
    sb.from("users").select("*").eq("institution_id", instId).eq("user_id", userId).maybeSingle(),
    sb.from("staff_profiles").select("*").eq("institution_id", instId).eq("user_id", userId).maybeSingle(),
    getUserRoles(sb, instId, userId)
  ]);
  return {
    institution_id: instId,
    institution_code: inst?.code || "",
    institution_name: inst?.name || "",
    user_id: userId,
    username: user?.username || "",
    full_name: prof?.full_name || user?.username || "",
    phone: prof?.phone || "",
    email: prof?.email || "",
    address: prof?.address || "",
    must_change_password: !!user?.must_change_password,
    roles
  };
}

// deno-lint-ignore no-explicit-any
async function validateRolesInput(sb: any, rawRoles: unknown, rawPrimaryRole: unknown, instId: string) {
  if (!Array.isArray(rawRoles) || rawRoles.length === 0) throw new Error("Pilih minimal satu peran.");
  const normalized = rawRoles.map(r => String(r ?? "").trim());
  const seen = new Set<string>();
  const { data: instRoles } = await sb.from("institution_roles").select("role_code,is_active").eq("institution_id", instId);
  const roleMap = new Map<string, boolean>(VALID_ROLES.map(rc => [rc, true]));
  for (const row of instRoles || []) {
    if (VALID_ROLES.includes(row.role_code)) roleMap.set(row.role_code, row.role_code === "SERVER" ? true : !!row.is_active);
  }
  for (const rc of normalized) {
    if (!VALID_ROLES.includes(rc)) throw new Error(`Kode peran tidak valid: ${rc}`);
    if (seen.has(rc)) throw new Error(`Daftar peran mengandung duplikat: ${rc}`);
    if (!roleMap.get(rc)) throw new Error(`Peran sedang dinonaktifkan di lembaga ini: ${rc}`);
    seen.add(rc);
  }
  const primaryRole = String(rawPrimaryRole ?? "").trim();
  if (!primaryRole || !VALID_ROLES.includes(primaryRole) || !seen.has(primaryRole)) {
    throw new Error("Peran utama (primary_role) tidak valid atau tidak ada dalam daftar peran.");
  }
  return { roles: normalized, primaryRole };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const sb = createClient(
      Deno.env.get("SUPABASE_URL") || "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || ""
    );

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    const token = String(body.token || "");
    const p = body.payload || {};

    switch (action) {
      case "register_institution": {
        getPepperOrThrow();
        await checkRateLimit(sb, "register_institution", "GLOBAL");
        const inviteCode = String(p.invite_code || "").trim().toUpperCase();
        const instName = String(p.institution_name || "").trim();
        const instCode = String(p.institution_code || "").trim().toUpperCase();
        const fullName = String(p.full_name || "").trim();
        const username = String(p.username || "").trim().toLowerCase();
        const password = String(p.password || "");
        if (!inviteCode || !instName || !instCode || !fullName || !username || password.length < 8) {
          throw new Error("Semua kolom pendaftaran wajib diisi dan password minimal 8 karakter.");
        }
        if (/\s/.test(username)) throw new Error("Username tidak boleh mengandung spasi.");

        const instId = "INST-" + crypto.randomUUID().slice(0, 8);
        const userId = "USR-" + crypto.randomUUID().slice(0, 8);
        const profileId = "PRF-" + crypto.randomUUID().slice(0, 8);
        const roleRowId = "URL-" + crypto.randomUUID().slice(0, 8);
        const auditId = "AUD-" + crypto.randomUUID().slice(0, 8);

        const salt = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
        const passHash = await hashPasswordV2(password, salt);
        const recoveryCode = "RCV-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
        const recoveryHash = await hashPasswordV2(recoveryCode, `recovery:${userId}`);

        const { error } = await sb.rpc("rpc_register_institution", {
          p_invite_code: inviteCode,
          p_inst_id: instId,
          p_inst_code: instCode,
          p_inst_name: instName,
          p_user_id: userId,
          p_username: username,
          p_password_hash: passHash,
          p_salt: salt,
          p_recovery_hash: recoveryHash,
          p_full_name: fullName,
          p_profile_id: profileId,
          p_role_row_id: roleRowId,
          p_audit_id: auditId
        });
        if (error) {
          await recordRateLimitFailure(sb, "register_institution", "GLOBAL");
          throw new Error(error.message);
        }
        await clearRateLimit(sb, "register_institution", "GLOBAL");
        const newToken = await issueSession(sb, instId, userId);
        return jsonOk({ token: newToken, recovery_code: recoveryCode, session: await buildSessionPayload(sb, instId, userId) });
      }

      case "login": {
        getPepperOrThrow();
        const instCode = String(p.institution_code || "").trim().toUpperCase();
        const username = String(p.username || "").trim().toLowerCase();
        const password = String(p.password || "");
        const rlKey = `${instCode}:${username}`;
        await checkRateLimit(sb, "login", rlKey);

        const { data: inst } = await sb.from("institutions").select("*").eq("code", instCode).maybeSingle();
        if (!inst || !inst.is_active) {
          await recordRateLimitFailure(sb, "login", rlKey);
          throw new Error("Kode lembaga tidak valid atau tidak aktif.");
        }
        const { data: u } = await sb.from("users").select("*").eq("institution_id", inst.institution_id).ilike("username", username).maybeSingle();
        if (!u) {
          await recordRateLimitFailure(sb, "login", rlKey);
          await writeAudit(sb, inst.institution_id, "", username, "LOGIN_FAILED", username, { reason: "user_not_found" });
          throw new Error("Kredensial login tidak valid.");
        }
        if (!u.is_active) {
          await recordRateLimitFailure(sb, "login", rlKey);
          throw new Error("Akun nonaktif. Hubungi SERVER lembaga.");
        }
        const salt = String(u.salt || "").trim();
        if (!salt) return jsonErr("Salt akun kosong. Minta SERVER untuk melakukan reset password.", "MISSING_SALT");

        if (!(await verifyHash(password, salt, u.password_hash))) {
          await recordRateLimitFailure(sb, "login", rlKey);
          await writeAudit(sb, inst.institution_id, u.user_id, u.username, "LOGIN_FAILED", u.username, { reason: "bad_password" });
          throw new Error("Kredensial login tidak valid.");
        }
        if (u.must_change_password && u.temp_password_expires_at && new Date(u.temp_password_expires_at).getTime() < Date.now()) {
          throw new Error("Password sementara sudah kedaluwarsa. Minta reset kepada SERVER.");
        }
        let upgraded = false;
        if (!isV2Hash(u.password_hash)) {
          const upgradedHash = await hashPasswordV2(password, salt);
          await sb.from("users").update({ password_hash: upgradedHash }).eq("user_id", u.user_id);
          upgraded = true;
        }
        await clearRateLimit(sb, "login", rlKey);
        await writeAudit(sb, inst.institution_id, u.user_id, u.username, "LOGIN_SUCCESS", u.username, { hash_upgraded: upgraded });
        const newToken = await issueSession(sb, inst.institution_id, u.user_id);
        return jsonOk({ token: newToken, session: await buildSessionPayload(sb, inst.institution_id, u.user_id) });
      }

      case "recover_server": {
        getPepperOrThrow();
        const instCode = String(p.institution_code || "").trim().toUpperCase();
        const username = String(p.username || "").trim().toLowerCase();
        const recoveryCode = String(p.recovery_code || "").trim();
        const newPassword = String(p.new_password || "");
        const rlKey = `${instCode}:${username}`;
        await checkRateLimit(sb, "recover_server", rlKey);
        if (newPassword.length < 8) throw new Error("Password baru minimal 8 karakter.");

        const { data: inst } = await sb.from("institutions").select("*").eq("code", instCode).maybeSingle();
        if (!inst || !inst.is_active) throw new Error("Lembaga tidak ditemukan atau tidak aktif.");
        const { data: u } = await sb.from("users").select("*").eq("institution_id", inst.institution_id).ilike("username", username).maybeSingle();
        if (!u || !u.is_active) throw new Error("Akun tidak ditemukan atau nonaktif.");

        const roles = await getUserRoles(sb, inst.institution_id, u.user_id);
        if (!roles.includes("SERVER")) throw new Error("Pemulihan kode hanya berlaku untuk akun SERVER.");

        const recoverySalt = `recovery:${u.user_id}`;
        if (!u.recovery_code_hash || !(await verifyHash(recoveryCode, recoverySalt, u.recovery_code_hash))) {
          await recordRateLimitFailure(sb, "recover_server", rlKey);
          throw new Error("Kode pemulihan tidak valid.");
        }
        await clearRateLimit(sb, "recover_server", rlKey);

        const newSalt = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
        const newHash = await hashPasswordV2(newPassword, newSalt);
        const newRecoveryCode = "RCV-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
        const newRecoveryHash = await hashPasswordV2(newRecoveryCode, recoverySalt);

        await sb.from("users").update({
          password_hash: newHash,
          salt: newSalt,
          must_change_password: false,
          temp_password_expires_at: null,
          password_changed_at: new Date().toISOString(),
          recovery_code_hash: newRecoveryHash
        }).eq("user_id", u.user_id);

        await sb.from("sessions").update({ revoked: true }).eq("institution_id", inst.institution_id).eq("user_id", u.user_id);
        await writeAudit(sb, inst.institution_id, u.user_id, u.username, "SERVER_RECOVERY_SUCCESS", u.username, { recovery_rotated: true });
        return jsonOk({ recovered: true, new_recovery_code: newRecoveryCode });
      }

      case "logout": {
        const auth = await requireAuth(sb, token, true);
        await sb.from("sessions").update({ revoked: true }).eq("token_hash", auth.token_hash);
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "LOGOUT", auth.username, {});
        return jsonOk({ logged_out: true });
      }

      case "me": {
        const auth = await requireAuth(sb, token, true);
        return jsonOk(await buildSessionPayload(sb, auth.institution_id, auth.user_id));
      }

      case "change_password_forced":
      case "change_password": {
        getPepperOrThrow();
        const forced = action === "change_password_forced";
        const auth = await requireAuth(sb, token, forced);
        const newPassword = String(p.new_password || "");
        if (newPassword.length < 8) throw new Error("Password baru minimal 8 karakter.");
        const u = auth.user;
        if (!u.salt) return jsonErr("Salt akun kosong.", "MISSING_SALT");

        if (forced) {
          if (!u.must_change_password) throw new Error("Perubahan password paksa tidak diizinkan.");
          if (u.temp_password_expires_at && new Date(u.temp_password_expires_at).getTime() < Date.now()) {
            throw new Error("Password sementara sudah kedaluwarsa.");
          }
          if (await verifyHash(newPassword, u.salt, u.password_hash)) {
            throw new Error("Password baru harus berbeda dari password lama.");
          }
        } else {
          const rlKey = `${auth.institution_id}:${auth.user_id}`;
          await checkRateLimit(sb, "check_old_password", rlKey);
          const oldPassword = String(p.old_password || "");
          if (!(await verifyHash(oldPassword, u.salt, u.password_hash))) {
            await recordRateLimitFailure(sb, "check_old_password", rlKey);
            throw new Error("Password lama tidak sesuai.");
          }
          await clearRateLimit(sb, "check_old_password", rlKey);
          if (newPassword === oldPassword) throw new Error("Password baru harus berbeda dari password lama.");
        }

        const newSalt = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
        const newHash = await hashPasswordV2(newPassword, newSalt);
        await sb.from("users").update({
          password_hash: newHash,
          salt: newSalt,
          must_change_password: false,
          temp_password_expires_at: null,
          password_changed_at: new Date().toISOString()
        }).eq("user_id", auth.user_id);

        await sb.from("sessions").update({ revoked: true })
          .eq("institution_id", auth.institution_id)
          .eq("user_id", auth.user_id)
          .neq("token_hash", auth.token_hash);

        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, forced ? "PASSWORD_CHANGED_FIRST_LOGIN" : "PASSWORD_CHANGED", auth.username, {});
        return jsonOk({ changed: true });
      }

      case "generate_recovery_code": {
        getPepperOrThrow();
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const currentPassword = String(p.current_password || p.password || "");
        if (!currentPassword) throw new Error("Password saat ini wajib diisi.");
        if (!(await verifyHash(currentPassword, auth.user.salt, auth.user.password_hash))) {
          throw new Error("Password saat ini tidak sesuai.");
        }
        const newRecoveryCode = "RCV-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
        const newRecoveryHash = await hashPasswordV2(newRecoveryCode, `recovery:${auth.user_id}`);
        await sb.from("users").update({ recovery_code_hash: newRecoveryHash }).eq("user_id", auth.user_id);
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "GENERATE_RECOVERY_CODE", auth.username, { rotated: true });
        return jsonOk({ recovery_code: newRecoveryCode });
      }

      case "update_own_profile": {
        const auth = await requireAuth(sb, token);
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (p.full_name) patch.full_name = String(p.full_name).trim();
        if (p.address !== undefined) patch.address = String(p.address || "").trim();
        if (p.phone !== undefined) patch.phone = String(p.phone || "").trim();
        if (p.email !== undefined) patch.email = String(p.email || "").trim();
        await sb.from("staff_profiles").update(patch).eq("institution_id", auth.institution_id).eq("user_id", auth.user_id);
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "UPDATE_OWN_PROFILE", auth.user_id, {});
        return jsonOk({ updated: true });
      }

      case "dashboard_summary": {
        const auth = await requireAuth(sb, token);
        const [{ data: users }, { data: roleRows }, { data: instRoles }] = await Promise.all([
          sb.from("users").select("user_id,is_active").eq("institution_id", auth.institution_id),
          sb.from("user_roles").select("user_id,role_code").eq("institution_id", auth.institution_id).eq("is_active", true),
          sb.from("institution_roles").select("role_code,is_active").eq("institution_id", auth.institution_id)
        ]);
        const roleMap = new Map<string, boolean>(VALID_ROLES.map(rc => [rc, true]));
        for (const r of instRoles || []) roleMap.set(r.role_code, r.role_code === "SERVER" ? true : !!r.is_active);

        const holders = new Map<string, Set<string>>(VALID_ROLES.map(rc => [rc, new Set()]));
        for (const r of roleRows || []) holders.get(r.role_code)?.add(r.user_id);

        const recentAudit = auth.roles.includes("SERVER")
          ? (await sb.from("audit_logs").select("*").eq("institution_id", auth.institution_id).order("created_at", { ascending: false }).limit(10)).data || []
          : [];

        return jsonOk({
          total_staff: (users || []).length,
          active_users: (users || []).filter((u: { is_active: boolean }) => u.is_active).length,
          inactive_users: (users || []).filter((u: { is_active: boolean }) => !u.is_active).length,
          roles_in_use: new Set((roleRows || []).map((r: { role_code: string }) => r.role_code)).size,
          role_distribution: VALID_ROLES.map(rc => ({
            role_code: rc,
            count: holders.get(rc)?.size || 0,
            is_active: !!roleMap.get(rc)
          })),
          recent_audit: recentAudit
        });
      }

      case "list_staff": {
        const auth = await requireAuth(sb, token);
        const canSeeFull = auth.roles.includes("SERVER") || auth.roles.includes("KEPALA_SEKOLAH");
        const [{ data: users }, { data: profiles }, { data: roleRows }] = await Promise.all([
          sb.from("users").select("*").eq("institution_id", auth.institution_id),
          sb.from("staff_profiles").select("*").eq("institution_id", auth.institution_id),
          sb.from("user_roles").select("*").eq("institution_id", auth.institution_id).eq("is_active", true)
        ]);
        const list = (users || []).map((u: Record<string, unknown>) => {
          const prof = (profiles || []).find((x: Record<string, unknown>) => x.user_id === u.user_id) || {};
          const uRoles = (roleRows || []).filter((r: Record<string, unknown>) => r.user_id === u.user_id);
          const primary = (uRoles.find((r: Record<string, unknown>) => r.is_primary) || uRoles[0] || {}).role_code || "";
          if (!canSeeFull && u.user_id !== auth.user_id) {
            return { user_id: u.user_id, full_name: prof.full_name || u.username, primary_role: primary, roles: uRoles.map((r: Record<string, unknown>) => r.role_code) };
          }
          const item: Record<string, unknown> = {
            user_id: u.user_id,
            username: u.username,
            full_name: prof.full_name || u.username,
            birth_place: prof.birth_place || "",
            birth_date: toDDMMYYYYFromIso(prof.birth_date as string | null),
            gender: prof.gender || "",
            phone: prof.phone || "",
            email: prof.email || "",
            address: prof.address || "",
            tmt: toDDMMYYYYFromIso(prof.tmt as string | null),
            education: prof.education || "",
            employment_status: prof.employment_status || "",
            staff_number: prof.staff_number || "",
            is_active: !!u.is_active,
            must_change_password: !!u.must_change_password,
            password_changed_at: u.password_changed_at || "",
            primary_role: primary,
            roles: uRoles.map((r: Record<string, unknown>) => r.role_code)
          };
          if (canSeeFull) item.admin_notes = prof.admin_notes || "";
          return item;
        });
        return jsonOk(list);
      }

      case "create_staff": {
        getPepperOrThrow();
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const username = String(p.username || "").trim().toLowerCase();
        const fullName = String(p.full_name || "").trim();
        if (!username || !fullName) throw new Error("Nama lengkap dan username wajib diisi.");
        const birthDate = validateDateDDMMYYYY(p.birth_date, "Tanggal Lahir");
        const tmt = validateDateDDMMYYYY(p.tmt, "TMT");
        const { roles, primaryRole } = await validateRolesInput(sb, p.roles, p.primary_role, auth.institution_id);

        const { data: existing } = await sb.from("users").select("user_id").eq("institution_id", auth.institution_id).ilike("username", username).maybeSingle();
        if (existing) throw new Error("Username sudah digunakan di lembaga ini.");

        const userId = "USR-" + crypto.randomUUID().slice(0, 8);
        const tempPassword = "TMP-" + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
        const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
        const salt = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
        const passHash = await hashPasswordV2(tempPassword, salt);
        const now = new Date().toISOString();

        await sb.from("users").insert({
          user_id: userId, institution_id: auth.institution_id, account_type: "STAFF",
          username, password_hash: passHash, salt, is_active: true, must_change_password: true,
          temp_password_expires_at: expiresAt, created_at: now
        });
        await sb.from("staff_profiles").insert({
          profile_id: "PRF-" + crypto.randomUUID().slice(0, 8),
          institution_id: auth.institution_id, user_id: userId, full_name: fullName,
          birth_place: String(p.birth_place || "").trim(), birth_date: toIsoFromDDMMYYYY(birthDate),
          gender: String(p.gender || "").trim(), address: String(p.address || "").trim(),
          phone: String(p.phone || "").trim(), email: String(p.email || "").trim(),
          tmt: toIsoFromDDMMYYYY(tmt), education: String(p.education || "").trim(),
          employment_status: String(p.employment_status || "").trim(),
          staff_number: String(p.staff_number || "").trim(), admin_notes: String(p.admin_notes || "").trim(),
          updated_at: now
        });
        await sb.from("user_roles").insert(roles.map(rc => ({
          id: "URL-" + crypto.randomUUID().slice(0, 8),
          institution_id: auth.institution_id, user_id: userId, role_code: rc,
          is_primary: rc === primaryRole, is_active: true, assigned_at: now
        })));
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "CREATE_STAFF", username, { roles });
        return jsonOk({ user_id: userId, temp_password: tempPassword, expires_at: expiresAt });
      }

      case "update_staff_profile": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const targetId = String(p.target_user_id || "").trim();
        const fullName = String(p.full_name || "").trim();
        if (!targetId || !fullName) throw new Error("ID pegawai dan nama lengkap wajib diisi.");
        const birthDate = validateDateDDMMYYYY(p.birth_date, "Tanggal Lahir");
        const tmt = validateDateDDMMYYYY(p.tmt, "TMT");
        const { data: targetUser } = await sb.from("users").select("username").eq("institution_id", auth.institution_id).eq("user_id", targetId).maybeSingle();
        if (!targetUser) throw new Error("Pengguna tidak ditemukan.");

        await sb.from("staff_profiles").upsert({
          profile_id: "PRF-" + crypto.randomUUID().slice(0, 8),
          institution_id: auth.institution_id, user_id: targetId, full_name: fullName,
          birth_place: String(p.birth_place || "").trim(), birth_date: toIsoFromDDMMYYYY(birthDate),
          gender: String(p.gender || "").trim(), address: String(p.address || "").trim(),
          phone: String(p.phone || "").trim(), email: String(p.email || "").trim(),
          tmt: toIsoFromDDMMYYYY(tmt), education: String(p.education || "").trim(),
          employment_status: String(p.employment_status || "").trim(),
          staff_number: String(p.staff_number || "").trim(), admin_notes: String(p.admin_notes || "").trim(),
          updated_at: new Date().toISOString()
        }, { onConflict: "user_id" });
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "UPDATE_STAFF_PROFILE", targetUser.username, { full_name: fullName });
        return jsonOk({ updated: true });
      }

      case "toggle_user_status": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const targetId = String(p.target_user_id || "");
        const active = Boolean(p.is_active);
        const { data: target } = await sb.from("users").select("username").eq("institution_id", auth.institution_id).eq("user_id", targetId).maybeSingle();
        if (!target) throw new Error("Pengguna tidak ditemukan.");

        if (!active) {
          const { data: servers } = await sb.rpc("count_active_server_users", { p_inst_id: auth.institution_id });
          if (Array.isArray(servers) && servers.includes(targetId) && servers.length <= 1) {
            throw new Error("Tidak dapat menonaktifkan akun SERVER terakhir di lembaga ini.");
          }
          await sb.from("sessions").update({ revoked: true }).eq("institution_id", auth.institution_id).eq("user_id", targetId);
        }
        await sb.from("users").update({ is_active: active }).eq("institution_id", auth.institution_id).eq("user_id", targetId);
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, active ? "ACTIVATE_USER" : "DEACTIVATE_USER", target.username, {});
        return jsonOk({ updated: true });
      }

      case "reset_staff_password": {
        getPepperOrThrow();
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const targetId = String(p.target_user_id || "");
        const { data: target } = await sb.from("users").select("username").eq("institution_id", auth.institution_id).eq("user_id", targetId).maybeSingle();
        if (!target) throw new Error("Pengguna tidak ditemukan.");

        const tempPassword = "TMP-" + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
        const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
        const salt = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
        const passHash = await hashPasswordV2(tempPassword, salt);

        await sb.from("users").update({
          password_hash: passHash, salt, must_change_password: true, temp_password_expires_at: expiresAt
        }).eq("institution_id", auth.institution_id).eq("user_id", targetId);
        await sb.from("sessions").update({ revoked: true }).eq("institution_id", auth.institution_id).eq("user_id", targetId);
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "RESET_STAFF_PASSWORD", target.username, {});
        return jsonOk({ temp_password: tempPassword, expires_at: expiresAt });
      }

      case "update_user_roles": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const targetId = String(p.target_user_id || "");
        const { roles, primaryRole } = await validateRolesInput(sb, p.roles, p.primary_role, auth.institution_id);
        const { data, error } = await sb.rpc("rpc_update_user_roles", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_target_user_id: targetId,
          p_primary_role: primaryRole,
          p_roles: roles
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "transfer_role": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const fromUserId = String(p.from_user_id || "").trim();
        const toUserId = String(p.to_user_id || "").trim();
        const roleCode = String(p.role_code || "").trim();
        if (!fromUserId || !toUserId || !roleCode) throw new Error("Staf asal, staf tujuan, dan peran wajib diisi.");
        if (!VALID_ROLES.includes(roleCode)) throw new Error(`Kode peran tidak valid: ${roleCode}`);
        const { data, error } = await sb.rpc("rpc_transfer_role", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_from_user_id: fromUserId,
          p_to_user_id: toUserId,
          p_role_code: roleCode
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "get_institution_roles": {
        const auth = await requireAuth(sb, token);
        const [{ data: instRoles }, { data: roleRows }] = await Promise.all([
          sb.from("institution_roles").select("role_code,is_active").eq("institution_id", auth.institution_id),
          sb.from("user_roles").select("user_id,role_code").eq("institution_id", auth.institution_id).eq("is_active", true)
        ]);
        const roleMap = new Map<string, boolean>(VALID_ROLES.map(rc => [rc, true]));
        for (const r of instRoles || []) roleMap.set(r.role_code, r.role_code === "SERVER" ? true : !!r.is_active);
        const holders = new Map<string, Set<string>>(VALID_ROLES.map(rc => [rc, new Set()]));
        for (const r of roleRows || []) holders.get(r.role_code)?.add(r.user_id);
        return jsonOk(VALID_ROLES.map(rc => ({
          role_code: rc,
          is_active: !!roleMap.get(rc),
          holder_count: holders.get(rc)?.size || 0
        })));
      }

      case "toggle_institution_role": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const roleCode = String(p.role_code || "").trim();
        const isActive = Boolean(p.is_active);
        if (!VALID_ROLES.includes(roleCode)) throw new Error(`Kode peran tidak valid: ${roleCode}`);
        if (roleCode === "SERVER" && !isActive) throw new Error("Peran SERVER tidak dapat dinonaktifkan.");
        if (!isActive) {
          const { data: holders } = await sb.from("user_roles")
            .select("user_id").eq("institution_id", auth.institution_id).eq("role_code", roleCode).eq("is_active", true);
          const count = new Set((holders || []).map((h: { user_id: string }) => h.user_id)).size;
          if (count > 0) throw new Error(`Peran ${roleCode} masih dipegang oleh ${count} staf dan tidak dapat dinonaktifkan.`);
        }
        await sb.from("institution_roles").upsert({
          institution_id: auth.institution_id, role_code: roleCode, is_active: isActive, updated_at: new Date().toISOString()
        });
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, isActive ? "ACTIVATE_INSTITUTION_ROLE" : "DEACTIVATE_INSTITUTION_ROLE", roleCode, { is_active: isActive });
        return jsonOk({ role_code: roleCode, is_active: isActive });
      }

      case "get_institution_settings": {
        const auth = await requireAuth(sb, token);
        const { data } = await sb.from("institution_settings").select("*").eq("institution_id", auth.institution_id).maybeSingle();
        return jsonOk(data || { institution_id: auth.institution_id, institution_name: "", address: "", phone: "", academic_year: "" });
      }

      case "update_institution_settings": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const now = new Date().toISOString();
        const instName = String(p.institution_name || "").trim();
        await sb.from("institution_settings").upsert({
          institution_id: auth.institution_id,
          institution_name: instName,
          address: String(p.address || "").trim(),
          phone: String(p.phone || "").trim(),
          academic_year: String(p.academic_year || "").trim(),
          updated_at: now
        });
        if (instName) {
          await sb.from("institutions").update({ name: instName }).eq("institution_id", auth.institution_id);
        }
        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "UPDATE_INSTITUTION_SETTINGS", auth.institution_id, {});
        return jsonOk({ updated: true });
      }

      case "list_audit_logs": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const { data } = await sb.from("audit_logs")
          .select("*").eq("institution_id", auth.institution_id)
          .order("created_at", { ascending: false }).limit(100);
        return jsonOk(data || []);
      }

      // =========================================================================
      // TAHAP 2: MODUL DATA INDUK (Lihat, Simpan, Penempatan Banyak Siswa)
      // - institution_id & peran diambil dari sesi di server (requireAuth)
      // - SERVER: tambah & ubah + penempatan banyak siswa
      // - WALI_KELAS: hanya melihat kelasnya dan siswanya
      // - Peran lain: ditolak (FORBIDDEN)
      // =========================================================================

      case "list_academic_years": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WALI_KELAS", "GURU_MAPEL"]);
        const { data, error } = await sb
          .from("academic_years")
          .select("*")
          .eq("institution_id", auth.institution_id)
          .order("nama", { ascending: false })
          .order("semester", { ascending: false });
        if (error) throw new Error(error.message);
        return jsonOk(data || []);
      }

      case "save_academic_year": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const { data, error } = await sb.rpc("rpc_save_academic_year", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: p.academic_year_id ? String(p.academic_year_id).trim() : null,
          p_nama: String(p.nama || "").trim(),
          p_semester: Number(p.semester),
          p_is_active: Boolean(p.is_active)
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "list_classes": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WALI_KELAS"]);
        const tahun = p.nama_tahun_ajaran ? String(p.nama_tahun_ajaran).trim() : null;
        const { data, error } = await sb.rpc("rpc_get_classes", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_nama_tahun_ajaran: tahun
        });
        if (error) throw new Error(error.message);
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_class": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const { data, error } = await sb.rpc("rpc_save_class", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_class_id: p.class_id ? String(p.class_id).trim() : null,
          p_nama_tahun_ajaran: String(p.nama_tahun_ajaran || "").trim(),
          p_nama_kelas: String(p.nama_kelas || "").trim(),
          p_tingkat: String(p.tingkat || "").trim(),
          p_wali_user_id: p.wali_user_id ? String(p.wali_user_id).trim() : null,
          p_is_active: p.is_active === undefined ? true : Boolean(p.is_active)
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "list_students": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WALI_KELAS"]);
        const classId = p.class_id ? String(p.class_id).trim() : null;
        const { data, error } = await sb.rpc("rpc_get_students", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_class_id: classId
        });
        if (error) throw new Error(error.message);
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_student": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const { data, error } = await sb.rpc("rpc_save_student", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_student_id: p.student_id ? String(p.student_id).trim() : null,
          p_nis: String(p.nis || "").trim(),
          p_nisn: p.nisn !== undefined && p.nisn !== null ? String(p.nisn).trim() : null,
          p_nama: String(p.nama || "").trim(),
          p_jenis_kelamin: String(p.jenis_kelamin || "").trim().toUpperCase(),
          p_status: String(p.status || "aktif").trim().toLowerCase()
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "save_enrollment": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const { data, error } = await sb.rpc("rpc_save_enrollment", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_student_id: String(p.student_id || "").trim(),
          p_class_id: String(p.class_id || "").trim(),
          p_nama_tahun_ajaran: String(p.nama_tahun_ajaran || "").trim()
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "bulk_enroll_students": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const classId = String(p.class_id || "").trim();
        const tahun = String(p.nama_tahun_ajaran || "").trim();
        const studentIds = Array.isArray(p.student_ids)
          ? Array.from(new Set(p.student_ids.map((x: unknown) => String(x || "").trim()).filter(Boolean)))
          : [];
        if (!classId || !tahun || studentIds.length === 0) {
          throw new Error("Kelas, nama tahun ajaran, dan daftar siswa (student_ids) wajib diisi.");
        }

        const { data: results, error } = await sb.rpc("rpc_bulk_enroll_students", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_class_id: classId,
          p_nama_tahun_ajaran: tahun,
          p_student_ids: studentIds
        });
        if (error) throw new Error(error.message);

        await writeAudit(sb, auth.institution_id, auth.user_id, auth.username, "BULK_ENROLL_STUDENTS", classId, {
          nama_tahun_ajaran: tahun,
          total: results.length
        });

        return jsonOk({
          class_id: classId,
          nama_tahun_ajaran: tahun,
          total_processed: results.length,
          results
        });
      }

      case "list_enrollments": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WALI_KELAS"]);
        const isServer = auth.roles.includes("SERVER");
        const classId = p.class_id ? String(p.class_id).trim() : "";
        const tahun = p.nama_tahun_ajaran ? String(p.nama_tahun_ajaran).trim() : "";

        let query = sb
          .from("enrollments")
          .select("enrollment_id,institution_id,student_id,class_id,nama_tahun_ajaran,created_at,updated_at")
          .eq("institution_id", auth.institution_id);
        if (classId) query = query.eq("class_id", classId);
        if (tahun) query = query.eq("nama_tahun_ajaran", tahun);

        const { data: enrollments, error } = await query.order("nama_tahun_ajaran", { ascending: false });
        if (error) throw new Error(error.message);

        const { data: classes, error: clsErr } = await sb
          .from("classes")
          .select("class_id,nama_kelas,tingkat,wali_user_id,nama_tahun_ajaran")
          .eq("institution_id", auth.institution_id);
        if (clsErr) throw new Error(clsErr.message);

        const classMap = new Map<string, Record<string, unknown>>();
        for (const c of classes || []) classMap.set(String(c.class_id), c);

        const filtered = (enrollments || []).filter((e: Record<string, unknown>) => {
          const cls = classMap.get(String(e.class_id));
          if (!cls) return false;
          if (!isServer && String(cls.wali_user_id || "") !== auth.user_id) return false;
          return true;
        }).map((e: Record<string, unknown>) => {
          const cls = classMap.get(String(e.class_id)) || {};
          return {
            ...e,
            nama_kelas: cls.nama_kelas || "",
            tingkat: cls.tingkat || ""
          };
        });

        return jsonOk(filtered);
      }

      // =========================================================================
      // MODUL MATA PELAJARAN DAN PEMBAGIAN MENGAJAR (Kiriman 1)
      // - institution_id & peran diambil dari sesi di server (requireAuth)
      // - SERVER: tambah & ubah mapel serta pembagian mengajar + salin semester
      // - GURU_MAPEL: hanya melihat tugas mengajarnya & siswa (NIS, nama, JK)
      // - WALI_KELAS: melihat daftar mapel dan guru di kelasnya
      // =========================================================================

      case "list_subjects": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL", "WALI_KELAS"]);
        const onlyActive = Boolean(p.only_active);
        const { data, error } = await sb.rpc("rpc_get_subjects", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_only_active: onlyActive
        });
        if (error) throw new Error(error.message);
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_subject": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const { data, error } = await sb.rpc("rpc_save_subject", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_subject_id: p.subject_id ? String(p.subject_id).trim() : null,
          p_kode: String(p.kode || "").trim(),
          p_nama: String(p.nama || "").trim(),
          p_is_active: p.is_active === undefined ? true : Boolean(p.is_active)
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "list_teaching_assignments": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL", "WALI_KELAS"]);
        const { data, error } = await sb.rpc("rpc_get_teaching_assignments", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: p.academic_year_id ? String(p.academic_year_id).trim() : null,
          p_class_id: p.class_id ? String(p.class_id).trim() : null,
          p_teacher_user_id: p.teacher_user_id ? String(p.teacher_user_id).trim() : null
        });
        if (error) throw new Error(error.message);
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_teaching_assignment": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const jamRaw = p.jam_per_minggu;
        const jam = jamRaw === null || jamRaw === undefined || String(jamRaw).trim() === ""
          ? null
          : Number(jamRaw);
        const { data, error } = await sb.rpc("rpc_save_teaching_assignment", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_assignment_id: p.assignment_id ? String(p.assignment_id).trim() : null,
          p_academic_year_id: String(p.academic_year_id || "").trim(),
          p_class_id: String(p.class_id || "").trim(),
          p_subject_id: String(p.subject_id || "").trim(),
          p_teacher_user_id: String(p.teacher_user_id || "").trim(),
          p_jam_per_minggu: jam,
          p_is_active: p.is_active === undefined ? true : Boolean(p.is_active)
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "copy_teaching_assignments": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const preview = p.preview === undefined ? true : Boolean(p.preview);
        const { data, error } = await sb.rpc("rpc_copy_teaching_assignments", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_from_academic_year_id: String(p.from_academic_year_id || "").trim(),
          p_to_academic_year_id: String(p.to_academic_year_id || "").trim(),
          p_preview: preview
        });
        if (error) throw new Error(error.message);
        return jsonOk(data);
      }

      case "list_my_class_students": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL", "WALI_KELAS"]);
        const { data, error } = await sb.rpc("rpc_get_my_class_students", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_class_id: String(p.class_id || "").trim(),
          p_academic_year_id: p.academic_year_id ? String(p.academic_year_id).trim() : null
        });
        if (error) throw new Error(error.message);
        return jsonOk(Array.isArray(data) ? data : []);
      }

      // =========================================================================
      // TAHAP 2: MODUL ABSENSI DAN JURNAL MENGAJAR
      // - Identitas & peran diambil dari sesi di server (requireAuth)
      // - Memanggil fungsi rpc_* di absensi_jurnal.sql dengan service_role
      // =========================================================================

      case "get_absensi_classes": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK", "WALI_KELAS"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const { data, error } = await sb.rpc("rpc_get_absensi_classes", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId
        });
        if (error) throwAbsensiRpcError(error, "get_absensi_classes");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_semester_periods": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL", "BK", "WALI_KELAS"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", false);
        const { data, error } = await sb.rpc("rpc_get_semester_periods", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId
        });
        if (error) throwAbsensiRpcError(error, "get_semester_periods");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_semester_period": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const tanggalMulai = validateIsoDateYYYYMMDD(p.tanggal_mulai, "Tanggal mulai", true) as string;
        const tanggalSelesai = validateIsoDateYYYYMMDD(p.tanggal_selesai, "Tanggal selesai", true) as string;
        if (tanggalSelesai < tanggalMulai) {
          throw new Error("Tanggal selesai tidak boleh lebih awal dari tanggal mulai.");
        }
        const isActive = validateOptionalBoolean(p.is_active, "is_active", true);
        const { data, error } = await sb.rpc("rpc_save_semester_period", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_tanggal_mulai: tanggalMulai,
          p_tanggal_selesai: tanggalSelesai,
          p_is_active: isActive
        });
        if (error) throwAbsensiRpcError(error, "save_semester_period");
        return jsonOk(data);
      }

      case "get_teacher_assignments": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["GURU_MAPEL", "SERVER"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", false);
        const { data, error } = await sb.rpc("rpc_get_teacher_assignments", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId
        });
        if (error) throwAbsensiRpcError(error, "get_teacher_assignments");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_class_students_with_bk": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK", "GURU_MAPEL", "WALI_KELAS"]);
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const tanggal = validateIsoDateYYYYMMDD(p.tanggal, "Tanggal", true) as string;
        const { data, error } = await sb.rpc("rpc_get_class_students_with_bk", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_class_id: classId,
          p_academic_year_id: academicYearId,
          p_tanggal: tanggal
        });
        if (error) throwAbsensiRpcError(error, "get_class_students_with_bk");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_journals": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK", "GURU_MAPEL", "WALI_KELAS"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", false);
        const classId = validateEntityId(p.class_id, "class_id", false);
        const assignmentId = validateEntityId(p.assignment_id, "assignment_id", false);
        const tanggalMulai = validateIsoDateYYYYMMDD(p.tanggal_mulai, "Tanggal mulai", false);
        const tanggalSelesai = validateIsoDateYYYYMMDD(p.tanggal_selesai, "Tanggal selesai", false);
        if (tanggalMulai && tanggalSelesai && tanggalSelesai < tanggalMulai) {
          throw new Error("Tanggal selesai tidak boleh lebih awal dari tanggal mulai.");
        }
        const includeInactive = validateOptionalBoolean(p.include_inactive, "include_inactive", false);
        const { data, error } = await sb.rpc("rpc_get_journals", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_assignment_id: assignmentId,
          p_tanggal_mulai: tanggalMulai,
          p_tanggal_selesai: tanggalSelesai,
          p_include_inactive: includeInactive
        });
        if (error) throwAbsensiRpcError(error, "get_journals");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_journal": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL"]);
        const journalId = validateEntityId(p.journal_id, "journal_id", false);
        const assignmentId = validateEntityId(p.assignment_id, "assignment_id", !journalId);
        const tanggal = validateIsoDateYYYYMMDD(p.tanggal, "Tanggal", true) as string;
        const { jamMulai, jamSelesai } = validateJamRange(p.jam_mulai, p.jam_selesai);
        const materi = validateBoundedText(p.materi, "Materi pembelajaran", MAX_TEXT_LENGTH, true) as string;
        const catatan = validateBoundedText(p.catatan, "Catatan", MAX_TEXT_LENGTH, false);
        const attendances = validateAttendanceRows(p.attendances, "Daftar absensi", !journalId);

        if (journalId) {
          const { data: existingJournal, error: jErr } = await sb
            .from("teaching_journals")
            .select("journal_id,is_active")
            .eq("institution_id", auth.institution_id)
            .eq("journal_id", journalId)
            .maybeSingle();
          if (jErr) throw new Error("Gagal memeriksa status jurnal.");
          if (!existingJournal) throw new Error("Jurnal tidak ditemukan di lembaga ini.");
          if (existingJournal.is_active === false) {
            throw new Error("Jurnal yang sudah dibatalkan tidak dapat diubah.");
          }
        }

        const { data, error } = await sb.rpc("rpc_save_journal", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_journal_id: journalId,
          p_assignment_id: assignmentId,
          p_tanggal: tanggal,
          p_jam_mulai: jamMulai,
          p_jam_selesai: jamSelesai,
          p_materi: materi,
          p_catatan: catatan,
          p_attendances: attendances
        });
        if (error) throwAbsensiRpcError(error, "save_journal");
        return jsonOk(data);
      }

      case "cancel_journal": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL"]);
        const journalId = validateEntityId(p.journal_id, "journal_id", true) as string;
        const { data, error } = await sb.rpc("rpc_cancel_journal", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_journal_id: journalId
        });
        if (error) throwAbsensiRpcError(error, "cancel_journal");
        return jsonOk(data);
      }

      case "get_bk_attendances": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK", "WALI_KELAS"]);
        const classId = validateEntityId(p.class_id, "class_id", false);
        const tanggalMulai = validateIsoDateYYYYMMDD(p.tanggal_mulai, "Tanggal mulai", false);
        const tanggalSelesai = validateIsoDateYYYYMMDD(p.tanggal_selesai, "Tanggal selesai", false);
        if (tanggalMulai && tanggalSelesai && tanggalSelesai < tanggalMulai) {
          throw new Error("Tanggal selesai tidak boleh lebih awal dari tanggal mulai.");
        }
        const includeInactive = validateOptionalBoolean(p.include_inactive, "include_inactive", false);
        const { data, error } = await sb.rpc("rpc_get_bk_attendances", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_class_id: classId,
          p_tanggal_mulai: tanggalMulai,
          p_tanggal_selesai: tanggalSelesai,
          p_include_inactive: includeInactive
        });
        if (error) throwAbsensiRpcError(error, "get_bk_attendances");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_bk_attendances": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const tanggal = validateIsoDateYYYYMMDD(p.tanggal, "Tanggal", true) as string;
        const attendances = validateAttendanceRows(p.attendances, "Daftar absensi BK", true);
        const { data, error } = await sb.rpc("rpc_save_bk_attendances", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_tanggal: tanggal,
          p_attendances: attendances
        });
        if (error) throwAbsensiRpcError(error, "save_bk_attendances");
        return jsonOk(data);
      }

      case "cancel_bk_attendance": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK"]);
        const bkAttendanceId = validateEntityId(p.bk_attendance_id, "bk_attendance_id", true) as string;
        const { data, error } = await sb.rpc("rpc_cancel_bk_attendance", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_bk_attendance_id: bkAttendanceId
        });
        if (error) throwAbsensiRpcError(error, "cancel_bk_attendance");
        return jsonOk(data);
      }

      case "get_attendance_recap": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK", "WALI_KELAS"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const tanggalMulai = validateIsoDateYYYYMMDD(p.tanggal_mulai, "Tanggal mulai", true) as string;
        const tanggalSelesai = validateIsoDateYYYYMMDD(p.tanggal_selesai, "Tanggal selesai", true) as string;
        if (tanggalSelesai < tanggalMulai) {
          throw new Error("Tanggal selesai tidak boleh lebih awal dari tanggal mulai.");
        }
        const { data, error } = await sb.rpc("rpc_get_attendance_recap", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_tanggal_mulai: tanggalMulai,
          p_tanggal_selesai: tanggalSelesai
        });
        if (error) throwAbsensiRpcError(error, "get_attendance_recap");
        return jsonOk(data);
      }

      // =========================================================================
      // TAHAP 2: MODUL JADWAL PELAJARAN
      // - Identitas & peran diambil dari sesi di server (requireAuth)
      // - Memanggil fungsi rpc_* di jadwal_pelajaran.sql dengan service_role
      // =========================================================================

      case "get_school_days": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "BK", "GURU_PIKET", "WALI_KELAS", "GURU_MAPEL"]);
        const { data, error } = await sb.rpc("rpc_get_school_days", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id
        });
        if (error) throwJadwalRpcError(error, "get_school_days");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_school_days": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const days = validateSchoolDaysArray(p.days);
        const { data, error } = await sb.rpc("rpc_save_school_days", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_days: days
        });
        if (error) throwJadwalRpcError(error, "save_school_days");
        return jsonOk(data);
      }

      case "get_school_holidays": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "BK", "GURU_PIKET", "WALI_KELAS", "GURU_MAPEL"]);
        const tanggalMulai = validateIsoDateYYYYMMDD(p.tanggal_mulai, "Tanggal mulai", false);
        const tanggalSelesai = validateIsoDateYYYYMMDD(p.tanggal_selesai, "Tanggal selesai", false);
        if (tanggalMulai && tanggalSelesai && tanggalSelesai < tanggalMulai) {
          throw new Error("Tanggal selesai tidak boleh lebih awal dari tanggal mulai.");
        }
        const includeInactive = validateOptionalBoolean(p.include_inactive, "include_inactive", false);
        const { data, error } = await sb.rpc("rpc_get_school_holidays", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_tanggal_mulai: tanggalMulai,
          p_tanggal_selesai: tanggalSelesai,
          p_include_inactive: includeInactive
        });
        if (error) throwJadwalRpcError(error, "get_school_holidays");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_school_holiday": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const holidayId = validateEntityId(p.holiday_id, "holiday_id", false);
        const tanggalMulai = validateIsoDateYYYYMMDD(p.tanggal_mulai, "Tanggal mulai libur", true) as string;
        const tanggalSelesai = (validateIsoDateYYYYMMDD(p.tanggal_selesai, "Tanggal selesai libur", false) ?? tanggalMulai) as string;
        if (tanggalSelesai < tanggalMulai) {
          throw new Error("Tanggal selesai libur tidak boleh lebih awal dari tanggal mulai.");
        }
        const keterangan = validateBoundedText(p.keterangan, "Keterangan hari libur", MAX_SHORT_TEXT_LENGTH, true) as string;
        const isActive = validateOptionalBoolean(p.is_active, "is_active", true);
        const { data, error } = await sb.rpc("rpc_save_school_holiday", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_holiday_id: holidayId,
          p_tanggal_mulai: tanggalMulai,
          p_tanggal_selesai: tanggalSelesai,
          p_keterangan: keterangan,
          p_is_active: isActive
        });
        if (error) throwJadwalRpcError(error, "save_school_holiday");
        return jsonOk(data);
      }

      case "cancel_school_holiday": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const holidayId = validateEntityId(p.holiday_id, "holiday_id", true) as string;
        const { data, error } = await sb.rpc("rpc_cancel_school_holiday", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_holiday_id: holidayId
        });
        if (error) throwJadwalRpcError(error, "cancel_school_holiday");
        return jsonOk(data);
      }

      case "get_lesson_periods": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "BK", "GURU_PIKET", "WALI_KELAS", "GURU_MAPEL"]);
        const dayOfWeek = validateDayOfWeek(p.day_of_week, "Hari (day_of_week)", false);
        const includeInactive = validateOptionalBoolean(p.include_inactive, "include_inactive", false);
        const { data, error } = await sb.rpc("rpc_get_lesson_periods", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_day_of_week: dayOfWeek,
          p_include_inactive: includeInactive
        });
        if (error) throwJadwalRpcError(error, "get_lesson_periods");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_lesson_period": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const lessonPeriodId = validateEntityId(p.lesson_period_id, "lesson_period_id", false);
        const dayOfWeek = validateDayOfWeek(p.day_of_week, "Hari (day_of_week)", true) as number;
        const isBreak = validateOptionalBoolean(p.is_break, "is_break", false);
        const jamKe = isBreak ? null : (validateSingleJamKe(p.jam_ke, "Nomor jam pelajaran", true) as number);
        const label = validateBoundedText(p.label, "Label jam pelajaran", MAX_LABEL_LENGTH, false);
        const waktuMulai = validateTimeHHMM(p.waktu_mulai, "Waktu mulai", true) as string;
        const waktuSelesai = validateTimeHHMM(p.waktu_selesai, "Waktu selesai", true) as string;
        if (waktuSelesai <= waktuMulai) {
          throw new Error("Waktu selesai harus lebih besar dari waktu mulai.");
        }
        const isActive = validateOptionalBoolean(p.is_active, "is_active", true);
        const { data, error } = await sb.rpc("rpc_save_lesson_period", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_lesson_period_id: lessonPeriodId,
          p_day_of_week: dayOfWeek,
          p_is_break: isBreak,
          p_jam_ke: jamKe,
          p_label: label,
          p_waktu_mulai: waktuMulai,
          p_waktu_selesai: waktuSelesai,
          p_is_active: isActive
        });
        if (error) throwJadwalRpcError(error, "save_lesson_period");
        return jsonOk(data);
      }

      case "cancel_lesson_period": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const lessonPeriodId = validateEntityId(p.lesson_period_id, "lesson_period_id", true) as string;
        const { data, error } = await sb.rpc("rpc_cancel_lesson_period", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_lesson_period_id: lessonPeriodId
        });
        if (error) throwJadwalRpcError(error, "cancel_lesson_period");
        return jsonOk(data);
      }

      case "get_schedules": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK", "GURU_PIKET", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "WALI_KELAS", "GURU_MAPEL"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", false);
        const teacherUserId = validateEntityId(p.teacher_user_id, "teacher_user_id", false);
        const dayOfWeek = validateDayOfWeek(p.day_of_week, "Hari (day_of_week)", false);
        const effectiveOn = validateIsoDateYYYYMMDD(p.effective_on, "Tanggal efektif", false);
        const includeInactive = validateOptionalBoolean(p.include_inactive, "include_inactive", false);
        const { data, error } = await sb.rpc("rpc_get_schedules", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_teacher_user_id: teacherUserId,
          p_day_of_week: dayOfWeek,
          p_effective_on: effectiveOn,
          p_include_inactive: includeInactive
        });
        if (error) throwJadwalRpcError(error, "get_schedules");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_schedule": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const dayOfWeek = validateDayOfWeek(p.day_of_week, "Hari (day_of_week)", true) as number;
        const { jamMulai, jamSelesai } = validateScheduleJamRange(p.jam_mulai, p.jam_selesai);
        const assignmentId = validateEntityId(p.assignment_id, "assignment_id", true) as string;
        const berlakuMulai = validateIsoDateYYYYMMDD(p.berlaku_mulai, "Tanggal berlaku mulai", true) as string;
        const berlakuSampai = validateIsoDateYYYYMMDD(p.berlaku_sampai, "Tanggal berlaku sampai", false);
        if (berlakuSampai && berlakuSampai < berlakuMulai) {
          throw new Error("Tanggal berlaku sampai tidak boleh lebih awal dari berlaku mulai.");
        }
        const { data, error } = await sb.rpc("rpc_save_schedule", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_day_of_week: dayOfWeek,
          p_jam_mulai: jamMulai,
          p_jam_selesai: jamSelesai,
          p_assignment_id: assignmentId,
          p_berlaku_mulai: berlakuMulai,
          p_berlaku_sampai: berlakuSampai
        });
        if (error) throwJadwalRpcError(error, "save_schedule");
        return jsonOk(data);
      }

      case "end_schedule": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM"]);
        const scheduleId = validateEntityId(p.schedule_id, "schedule_id", true) as string;
        const berlakuSampai = validateIsoDateYYYYMMDD(p.berlaku_sampai, "Tanggal berakhir", true) as string;
        const { data, error } = await sb.rpc("rpc_end_schedule", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_schedule_id: scheduleId,
          p_berlaku_sampai: berlakuSampai
        });
        if (error) throwJadwalRpcError(error, "end_schedule");
        return jsonOk(data);
      }

      case "cancel_schedule": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM"]);
        const scheduleId = validateEntityId(p.schedule_id, "schedule_id", true) as string;
        const { data, error } = await sb.rpc("rpc_cancel_schedule", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_schedule_id: scheduleId
        });
        if (error) throwJadwalRpcError(error, "cancel_schedule");
        return jsonOk(data);
      }

      case "replace_schedule": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM"]);
        const oldScheduleId = validateEntityId(p.old_schedule_id, "old_schedule_id", true) as string;
        const tanggalEfektif = validateIsoDateYYYYMMDD(p.tanggal_efektif, "Tanggal efektif perubahan", true) as string;
        const dayOfWeek = validateDayOfWeek(p.day_of_week, "Hari (day_of_week)", true) as number;
        const { jamMulai, jamSelesai } = validateScheduleJamRange(p.jam_mulai, p.jam_selesai);
        const assignmentId = validateEntityId(p.assignment_id, "assignment_id", true) as string;
        const berlakuSampai = validateIsoDateYYYYMMDD(p.berlaku_sampai, "Tanggal berlaku sampai", false);
        if (berlakuSampai && berlakuSampai < tanggalEfektif) {
          throw new Error("Tanggal berlaku sampai tidak boleh lebih awal dari tanggal efektif.");
        }
        const { data, error } = await sb.rpc("rpc_replace_schedule", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_old_schedule_id: oldScheduleId,
          p_tanggal_efektif: tanggalEfektif,
          p_day_of_week: dayOfWeek,
          p_jam_mulai: jamMulai,
          p_jam_selesai: jamSelesai,
          p_assignment_id: assignmentId,
          p_berlaku_sampai: berlakuSampai
        });
        if (error) throwJadwalRpcError(error, "replace_schedule");
        return jsonOk(data);
      }

      case "get_teacher_schedule_on_date": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "BK", "GURU_PIKET", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "WALI_KELAS", "GURU_MAPEL"]);
        const tanggal = validateIsoDateYYYYMMDD(p.tanggal, "Tanggal", true) as string;
        const teacherUserId = validateEntityId(p.teacher_user_id, "teacher_user_id", false);
        const { data, error } = await sb.rpc("rpc_get_teacher_schedule_on_date", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_tanggal: tanggal,
          p_teacher_user_id: teacherUserId
        });
        if (error) throwJadwalRpcError(error, "get_teacher_schedule_on_date");
        return jsonOk(data);
      }

      case "get_unfilled_journals": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "BK", "KEPALA_SEKOLAH", "WALI_KELAS"]);
        const tanggalMulai = validateIsoDateYYYYMMDD(p.tanggal_mulai, "Tanggal mulai", true) as string;
        const tanggalSelesai = validateIsoDateYYYYMMDD(p.tanggal_selesai, "Tanggal selesai", true) as string;
        if (tanggalSelesai < tanggalMulai) {
          throw new Error("Tanggal selesai tidak boleh lebih awal dari tanggal mulai.");
        }
        if (isoDateDiffDays(tanggalMulai, tanggalSelesai) > 366) {
          throw new Error("Rentang tanggal maksimal 366 hari per permintaan.");
        }
        const classId = validateEntityId(p.class_id, "class_id", false);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", false);
        const { data, error } = await sb.rpc("rpc_get_unfilled_journals", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_tanggal_mulai: tanggalMulai,
          p_tanggal_selesai: tanggalSelesai,
          p_class_id: classId,
          p_academic_year_id: academicYearId
        });
        if (error) throwJadwalRpcError(error, "get_unfilled_journals");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      // Helper dropdown khusus Modul Jadwal Pelajaran (tidak mengubah hak akses action lama)
      case "get_jadwal_semesters": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "BK", "GURU_PIKET", "WALI_KELAS", "GURU_MAPEL"]);
        const { data, error } = await sb.rpc("rpc_get_jadwal_semesters", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id
        });
        if (error) throwJadwalRpcError(error, "get_jadwal_semesters");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_jadwal_classes": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "KEPALA_SEKOLAH", "BK", "GURU_PIKET", "WALI_KELAS"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const { data, error } = await sb.rpc("rpc_get_jadwal_classes", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId
        });
        if (error) throwJadwalRpcError(error, "get_jadwal_classes");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_jadwal_assignments": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const { data, error } = await sb.rpc("rpc_get_jadwal_assignments", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId
        });
        if (error) throwJadwalRpcError(error, "get_jadwal_assignments");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      // =========================================================================
      // TAHAP 2: MODUL PENILAIAN
      // - Identitas & peran diambil dari sesi di server (requireAuth)
      // - Memanggil 21 fungsi rpc_* di penilaian.sql dengan service_role
      // - Tidak mengubah action lama
      // =========================================================================

      case "get_penilaian_semesters": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const { data, error } = await sb.rpc("rpc_get_penilaian_semesters", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id
        });
        if (error) throwPenilaianRpcError(error, "get_penilaian_semesters");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_penilaian_targets": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const { data, error } = await sb.rpc("rpc_get_penilaian_targets", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId
        });
        if (error) throwPenilaianRpcError(error, "get_penilaian_targets");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_grade_settings": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const { data, error } = await sb.rpc("rpc_get_grade_settings", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId
        });
        if (error) throwPenilaianRpcError(error, "get_grade_settings");
        return jsonOk(data);
      }

      case "save_grade_settings": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const bobotMateri = validateStrictIntRange(p.bobot_materi, "Bobot Sumatif Materi", 0, 100, true) as number;
        const bobotSts = validateStrictIntRange(p.bobot_sts, "Bobot STS", 0, 100, true) as number;
        const bobotAsas = validateStrictIntRange(p.bobot_asas, "Bobot ASAS", 0, 100, true) as number;
        if (bobotMateri + bobotSts + bobotAsas !== 100) {
          throw new Error("Total bobot (Sumatif Materi + STS + ASAS) harus tepat 100%.");
        }
        const remedialCapMode = validateRemedialCapMode(p.remedial_cap_mode);
        const { data, error } = await sb.rpc("rpc_save_grade_settings", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_bobot_materi: bobotMateri,
          p_bobot_sts: bobotSts,
          p_bobot_asas: bobotAsas,
          p_remedial_cap_mode: remedialCapMode
        });
        if (error) throwPenilaianRpcError(error, "save_grade_settings");
        return jsonOk(data);
      }

      case "set_grade_semester_lock": {
        const auth = await requireAuth(sb, token);
        requireRole(auth, "SERVER");
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        if (typeof p.semester_locked !== "boolean") {
          throw new Error("semester_locked wajib berupa boolean (true/false).");
        }
        const reason = validateBoundedText(p.reason, "Alasan", 500, !p.semester_locked);
        if (!p.semester_locked && (!reason || reason.length < 5)) {
          throw new Error("Alasan buka kunci semester wajib diisi (minimal 5 karakter).");
        }
        const { data, error } = await sb.rpc("rpc_set_grade_semester_lock", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_semester_locked: p.semester_locked,
          p_reason: reason
        });
        if (error) throwPenilaianRpcError(error, "set_grade_semester_lock");
        return jsonOk(data);
      }

      case "get_grade_kktp": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", false);
        const tingkat = validateBoundedText(p.tingkat, "Tingkat", 50, false);
        const { data, error } = await sb.rpc("rpc_get_grade_kktp", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_subject_id: subjectId,
          p_tingkat: tingkat
        });
        if (error) throwPenilaianRpcError(error, "get_grade_kktp");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_grade_kktp": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const tingkat = validateBoundedText(p.tingkat, "Tingkat", 50, true) as string;
        const kktp = validateStrictIntRange(p.kktp, "Nilai KKTP", 0, 100, true) as number;
        const { data, error } = await sb.rpc("rpc_save_grade_kktp", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_subject_id: subjectId,
          p_tingkat: tingkat,
          p_kktp: kktp
        });
        if (error) throwPenilaianRpcError(error, "save_grade_kktp");
        return jsonOk(data);
      }

      case "get_learning_objectives": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", false);
        const tingkat = validateBoundedText(p.tingkat, "Tingkat", 50, false);
        const includeInactive = validateOptionalBoolean(p.include_inactive, "include_inactive", false);
        const { data, error } = await sb.rpc("rpc_get_learning_objectives", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_subject_id: subjectId,
          p_tingkat: tingkat,
          p_include_inactive: includeInactive
        });
        if (error) throwPenilaianRpcError(error, "get_learning_objectives");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_learning_objective": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "GURU_MAPEL"]);
        const objectiveId = validateEntityId(p.objective_id, "objective_id", false);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const tingkat = validateBoundedText(p.tingkat, "Tingkat", 50, true) as string;
        const kode = validateBoundedText(p.kode, "Kode TP", 40, false);
        const deskripsi = validateBoundedText(p.deskripsi, "Deskripsi TP", 500, true) as string;
        const urutan = (validateStrictIntRange(p.urutan, "Urutan TP", 1, 999, false) ?? 1) as number;
        const isActive = validateOptionalBoolean(p.is_active, "is_active", true);
        const { data, error } = await sb.rpc("rpc_save_learning_objective", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_objective_id: objectiveId,
          p_academic_year_id: academicYearId,
          p_subject_id: subjectId,
          p_tingkat: tingkat,
          p_kode: kode,
          p_deskripsi: deskripsi,
          p_urutan: urutan,
          p_is_active: isActive
        });
        if (error) throwPenilaianRpcError(error, "save_learning_objective");
        return jsonOk(data);
      }

      case "cancel_learning_objective": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM", "GURU_MAPEL"]);
        const objectiveId = validateEntityId(p.objective_id, "objective_id", true) as string;
        const { data, error } = await sb.rpc("rpc_cancel_learning_objective", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_objective_id: objectiveId
        });
        if (error) throwPenilaianRpcError(error, "cancel_learning_objective");
        return jsonOk(data);
      }

      case "get_assessments": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const jenis = validatePenilaianJenis(p.jenis, false);
        const includeInactive = validateOptionalBoolean(p.include_inactive, "include_inactive", false);
        const { data, error } = await sb.rpc("rpc_get_assessments", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_subject_id: subjectId,
          p_jenis: jenis,
          p_include_inactive: includeInactive
        });
        if (error) throwPenilaianRpcError(error, "get_assessments");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "save_assessment": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL"]);
        const assessmentId = validateEntityId(p.assessment_id, "assessment_id", false);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const jenis = validatePenilaianJenis(p.jenis, true) as string;
        const judul = validateBoundedText(p.judul, "Judul penilaian", 150, true) as string;
        const tanggal = validateIsoDateYYYYMMDD(p.tanggal, "Tanggal penilaian", true) as string;
        const keterangan = validateBoundedText(p.keterangan, "Keterangan penilaian", 500, false);
        const objectiveIds = validateObjectiveIdsArray(p.objective_ids);
        if (jenis === "SUMATIF_MATERI" && objectiveIds.length === 0) {
          throw new Error("Setiap penilaian Sumatif Materi wajib dikaitkan dengan minimal satu Tujuan Pembelajaran (TP).");
        }
        const { data, error } = await sb.rpc("rpc_save_assessment", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_assessment_id: assessmentId,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_subject_id: subjectId,
          p_jenis: jenis,
          p_judul: judul,
          p_tanggal: tanggal,
          p_keterangan: keterangan,
          p_objective_ids: objectiveIds
        });
        if (error) throwPenilaianRpcError(error, "save_assessment");
        return jsonOk(data);
      }

      case "cancel_assessment": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL"]);
        const assessmentId = validateEntityId(p.assessment_id, "assessment_id", true) as string;
        const { data, error } = await sb.rpc("rpc_cancel_assessment", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_assessment_id: assessmentId
        });
        if (error) throwPenilaianRpcError(error, "cancel_assessment");
        return jsonOk(data);
      }

      case "get_assessment_scores": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const assessmentId = validateEntityId(p.assessment_id, "assessment_id", true) as string;
        const { data, error } = await sb.rpc("rpc_get_assessment_scores", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_assessment_id: assessmentId
        });
        if (error) throwPenilaianRpcError(error, "get_assessment_scores");
        return jsonOk(data);
      }

      case "save_assessment_scores": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL"]);
        const assessmentId = validateEntityId(p.assessment_id, "assessment_id", true) as string;
        const scores = validatePenilaianScoreRows(p.scores);
        const { data, error } = await sb.rpc("rpc_save_assessment_scores", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_assessment_id: assessmentId,
          p_scores: scores
        });
        if (error) throwPenilaianRpcError(error, "save_assessment_scores");
        return jsonOk(data);
      }

      case "get_class_grades": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_READ_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const { data, error } = await sb.rpc("rpc_get_class_grades", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_subject_id: subjectId
        });
        if (error) throwPenilaianRpcError(error, "get_class_grades");
        return jsonOk(data);
      }

      case "save_grade_description": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const studentId = validateEntityId(p.student_id, "student_id", true) as string;
        const useManual = validateOptionalBoolean(p.use_manual, "use_manual", true);
        const deskripsiManual = useManual
          ? (validateBoundedText(p.deskripsi_manual, "Deskripsi capaian", 1000, true) as string)
          : null;
        const { data, error } = await sb.rpc("rpc_save_grade_description", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_subject_id: subjectId,
          p_student_id: studentId,
          p_deskripsi_manual: deskripsiManual,
          p_use_manual: useManual
        });
        if (error) throwPenilaianRpcError(error, "save_grade_description");
        return jsonOk(data);
      }

      case "lock_grades": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "GURU_MAPEL"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const { data, error } = await sb.rpc("rpc_lock_grades", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_subject_id: subjectId
        });
        if (error) throwPenilaianRpcError(error, "lock_grades");
        return jsonOk(data);
      }

      case "unlock_grades": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, ["SERVER", "WAKA_KURIKULUM"]);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const subjectId = validateEntityId(p.subject_id, "subject_id", true) as string;
        const reason = validateBoundedText(p.reason, "Alasan buka kunci", 500, true) as string;
        if (reason.length < 5) {
          throw new Error("Alasan buka kunci wajib diisi (minimal 5 karakter).");
        }
        const { data, error } = await sb.rpc("rpc_unlock_grades", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_actor_username: auth.username,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_subject_id: subjectId,
          p_reason: reason
        });
        if (error) throwPenilaianRpcError(error, "unlock_grades");
        return jsonOk(data);
      }

      case "get_class_lock_overview": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_OVERVIEW_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", false);
        const { data, error } = await sb.rpc("rpc_get_class_lock_overview", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_class_id: classId
        });
        if (error) throwPenilaianRpcError(error, "get_class_lock_overview");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      case "get_locked_grades_for_rapor": {
        const auth = await requireAuth(sb, token);
        requireAnyRole(auth, PENILAIAN_OVERVIEW_ROLES);
        const academicYearId = validateEntityId(p.academic_year_id, "academic_year_id", true) as string;
        const classId = validateEntityId(p.class_id, "class_id", true) as string;
        const studentId = validateEntityId(p.student_id, "student_id", false);
        const { data, error } = await sb.rpc("rpc_get_locked_grades_for_rapor", {
          p_inst_id: auth.institution_id,
          p_actor_user_id: auth.user_id,
          p_academic_year_id: academicYearId,
          p_class_id: classId,
          p_student_id: studentId
        });
        if (error) throwPenilaianRpcError(error, "get_locked_grades_for_rapor");
        return jsonOk(Array.isArray(data) ? data : []);
      }

      default:
        return jsonErr("Action tidak dikenal.", "UNKNOWN_ACTION");
    }
  } catch (err) {
    const e = err as { message?: string; code?: string };
    const pesan: Record<string, string> = {
      students_inst_nis_unique: "NIS sudah dipakai siswa lain.",
      students_inst_nisn_unique: "NISN sudah dipakai siswa lain.",
      classes_inst_tahun_nama_unique: "Nama kelas sudah ada pada tahun ajaran tersebut.",
      academic_years_inst_nama_semester_unique: "Tahun ajaran dan semester tersebut sudah ada.",
      enrollments_class_same_inst_year_fk: "Kelas tidak cocok dengan tahun ajaran, atau kelas sudah berisi siswa sehingga tahunnya tidak bisa diubah.",
      subjects_inst_kode_unique: "Kode mata pelajaran sudah dipakai di lembaga ini.",
      subjects_inst_kode_lower_unique: "Kode mata pelajaran sudah dipakai di lembaga ini.",
      subjects_inst_nama_unique: "Nama mata pelajaran sudah dipakai di lembaga ini.",
      subjects_inst_nama_lower_unique: "Nama mata pelajaran sudah dipakai di lembaga ini.",
      teaching_assignments_one_active_per_class_subject_sem: "Mata pelajaran tersebut di kelas dan semester ini sudah memiliki guru aktif.",
      teaching_assignments_class_same_inst_year_fk: "Kelas tidak berasal dari tahun ajaran yang sama dengan semester yang dipilih.",
      teaching_assignments_ay_same_inst_year_fk: "Semester tidak cocok dengan lembaga ini.",
      teaching_assignments_subject_same_inst_fk: "Mata pelajaran tidak berasal dari lembaga ini.",
      teaching_assignments_teacher_same_inst_fk: "Guru tidak berasal dari lembaga ini."
    };
    const kunci = Object.keys(pesan).find(k => String(e.message || "").includes(k));
    return jsonErr(kunci ? pesan[kunci] : e.message || "Kesalahan internal.", e.code || "SERVER_ERROR");
  }
});