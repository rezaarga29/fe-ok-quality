import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  TrendingUp, HeartCrack, Search, Loader2, RefreshCw, Stethoscope, ChevronDown, ChevronRight,
  Eye, FileText, Users, Timer, AlertTriangle, X, Layers,
} from "lucide-react";
import Swal from "sweetalert2";
import { Bar } from "react-chartjs-2";
import {
  Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip, Legend,
} from "chart.js";
import {
  getDeathSummary, getDeathDokter, getDeathPasien, getDeathTrend, DEATH_NO_SPESIALIS,
} from "../../services/ok_quality.service";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);
import SuratKematianModal from "./SuratKematianModal";

// ─────────────────────────────────────────────────────────────────────────────
// OK DEATH — pasien operasi yang meninggal (ASESMEN_SURATKET_KEMATIAN).
// Data diambil bertahap supaya cepat:
//   1. Halaman  → ringkasan per spesialis (card)
//   2. Klik card → modal, ambil daftar dokter spesialis tsb
//   3. Klik dokter → ambil detail pasien dokter tsb
// Spesialis kosong → "Tidak Ada Spesialisasi". Filter tanggal = tgl meninggal.
// Kategori waktu (selesai operasi → meninggal): < 24 jam | 24–72 jam | > 72 jam.
// ─────────────────────────────────────────────────────────────────────────────

const TANPA_SPESIALIS = "Tidak Ada Spesialisasi";
const spLabel = (sp) => (String(sp ?? "").trim() || TANPA_SPESIALIS);
const spParam = (sp) => (String(sp ?? "").trim() || DEATH_NO_SPESIALIS);

const BUCKETS = [
  { key: "lt24",    label: "< 24 jam",       short: "<24j",  cls: "bg-red-100 text-red-700",       card: "bg-red-50 border-red-100",       icon: "text-red-500" },
  { key: "h24_72",  label: "24–72 jam",      short: "24–72j", cls: "bg-orange-100 text-orange-700", card: "bg-orange-50 border-orange-100", icon: "text-orange-500" },
  { key: "gt72",    label: "> 72 jam",       short: ">72j",  cls: "bg-sky-100 text-sky-700",       card: "bg-sky-50 border-sky-100",       icon: "text-sky-500" },
  { key: "invalid", label: "Tidak terhitung", short: "n/a",  cls: "bg-gray-100 text-gray-500",     card: "bg-gray-50 border-gray-100",     icon: "text-gray-400" },
];
const bucketOf = (key) => BUCKETS.find((b) => b.key === key) ?? BUCKETS[3];

// "yyyy-mm-dd hh:mm" dari BE (lokal, tanpa timezone) → "3 Nov 2026 14:20"
const fmtWaktu = (s, withTime = true) => {
  if (!s) return null;
  const [d, t] = String(s).split(" ");
  const dt = new Date(`${d}T00:00:00`);
  if (isNaN(dt.getTime())) return s;
  const tgl = dt.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  return withTime && t ? `${tgl} ${t.slice(0, 5)}` : tgl;
};

// Selisih menit → "2 hari 3 jam 15 mnt"
const fmtSelisih = (menit) => {
  if (menit === null || menit === undefined || menit === "") return null;
  const m = Number(menit);
  if (isNaN(m)) return null;
  let sisa = Math.abs(m);
  const hari = Math.floor(sisa / 1440); sisa -= hari * 1440;
  const jam  = Math.floor(sisa / 60);   sisa -= jam * 60;
  const parts = [];
  if (hari) parts.push(`${hari} hari`);
  if (jam)  parts.push(`${jam} jam`);
  if (sisa || parts.length === 0) parts.push(`${sisa} mnt`);
  return (m < 0 ? "-" : "") + parts.join(" ");
};

// Badge kecil jumlah per kategori (dipakai di card spesialis & baris dokter)
function BucketCounts({ agg, compact = false }) {
  return (
    <div className="flex flex-wrap gap-1">
      {BUCKETS.map((b) => {
        const n = agg?.[b.key] ?? 0;
        if (b.key === "invalid" && !n) return null;
        return (
          <span key={b.key} className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${n ? b.cls : "bg-gray-50 text-gray-300"}`}
            title={`${b.label}: ${n} pasien`}>
            {compact ? b.short : b.label} <strong>{n}</strong>
          </span>
        );
      })}
    </div>
  );
}

function StatCard({ label, value, hint, icon, color, active, onClick }) {
  return (
    <button onClick={onClick}
      className={`rounded-2xl border p-4 flex items-center gap-3 w-full text-left transition-all ${color}
        ${active ? "ring-2 ring-[#2d6a4f] ring-offset-1" : "hover:shadow-sm"}`}>
      <div className="w-9 h-9 shrink-0 rounded-xl bg-white shadow-sm flex items-center justify-center">{icon}</div>
      <div>
        <p className="text-2xl font-extrabold text-gray-800 leading-none">{value}</p>
        <p className="text-xs text-gray-500 mt-0.5">{label}</p>
        {hint && <p className="text-[10px] text-gray-400 leading-tight">{hint}</p>}
      </div>
    </button>
  );
}

// ── Kartu pasien (di dalam modal) ────────────────────────────────────────────
function PasienItem({ row, onSurat, onView }) {
  const b = bucketOf(row.Bucket);
  const jamKosong = Number(row.Jam_Meninggal_Kosong) === 1;
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-3 flex flex-col sm:flex-row sm:items-start gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold text-gray-800 text-sm">{row.Nama_Pasien || "-"}</p>
          {Number(row.Id_Penilaian) ? (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">Sudah dinilai</span>
          ) : (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">Belum dinilai</span>
          )}
        </div>
        <p className="text-[11px] text-gray-400 font-mono">{row.No_Reg} · {row.No_MR || "-"} · {row.No_Jadwal}</p>
        <p className="text-xs text-gray-600 mt-1 line-clamp-2" title={row.Tindakan || ""}>{row.Tindakan || "-"}</p>
        {Number(row.Jml_Operasi) > 1 && (
          <p className="text-[10px] text-sky-600 mt-0.5">{row.Jml_Operasi}× operasi — ditampilkan operasi terakhir</p>
        )}
        <div className="grid grid-cols-2 gap-2 mt-2 text-[11px]">
          <div>
            <p className="text-gray-400">Selesai operasi</p>
            <p className="text-gray-700 font-medium">{fmtWaktu(row.Waktu_Selesai_OP) || "-"}</p>
            {Number(row.Selesai_Estimasi) === 1 && row.Waktu_Selesai_OP && (
              <p className="text-[10px] text-amber-600">estimasi (jam mulai + durasi)</p>
            )}
          </div>
          <div>
            <p className="text-gray-400">Meninggal</p>
            <p className="text-gray-700 font-medium">{fmtWaktu(row.Waktu_Meninggal, !jamKosong) || "-"}</p>
            {jamKosong && <p className="text-[10px] text-amber-600">jam meninggal kosong</p>}
          </div>
        </div>
      </div>
      <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0">
        <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap ${b.cls}`}
          title={Number(row.Selisih_Menit) < 0 ? "Waktu meninggal lebih awal dari selesai operasi — cek data" : b.label}>
          <Timer className="w-3 h-3" />
          {fmtSelisih(row.Selisih_Menit) ?? "tidak terhitung"}
        </span>
        <div className="flex gap-1 ml-auto sm:ml-0">
          <button onClick={() => onSurat(row)} className="p-1.5 rounded-lg text-gray-400 hover:bg-rose-50 hover:text-rose-600" title="Surat Keterangan Kematian">
            <FileText className="w-3.5 h-3.5" />
          </button>
          {row.Id_Penilaian && (
            <button onClick={() => onView(row.Id_Penilaian)} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600" title="Lihat penilaian">
              <Eye className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Modal spesialis: daftar dokter (lazy) → pasien per dokter (lazy) ────────
function SpesialisModal({ spesialis, filters, onClose, onSurat, onView }) {
  const [dokter, setDokter]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen]       = useState(null);   // DPJP yang sedang dibuka
  const [pasien, setPasien]   = useState({});     // { [DPJP]: rows } — cache
  const [loadingDk, setLoadingDk] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getDeathDokter({ ...filters, spesialis: spParam(spesialis.Spesialis) })
      .then((res) => { if (active) setDokter(res.data || []); })
      .catch(() => { if (active) Swal.fire({ icon: "error", title: "Gagal memuat dokter", timer: 2000, showConfirmButton: false }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [spesialis, filters]);

  useEffect(() => {
    const h = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const toggleDokter = async (dpjp) => {
    if (open === dpjp) { setOpen(null); return; }
    setOpen(dpjp);
    if (pasien[dpjp]) return; // sudah pernah diambil
    setLoadingDk(dpjp);
    try {
      const res = await getDeathPasien({ ...filters, spesialis: spParam(spesialis.Spesialis), dpjp });
      setPasien((p) => ({ ...p, [dpjp]: res.data || [] }));
    } catch {
      Swal.fire({ icon: "error", title: "Gagal memuat pasien", timer: 2000, showConfirmButton: false });
      setOpen(null);
    } finally {
      setLoadingDk(null);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-gray-50 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 px-5 py-4 bg-white border-b border-gray-100">
          <div className="w-9 h-9 rounded-xl bg-rose-100 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-rose-600" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="font-bold text-gray-800 truncate">{spLabel(spesialis.Spesialis)}</h3>
            <p className="text-xs text-gray-500">{spesialis.total} pasien · {spesialis.dokter} dokter</p>
            <div className="mt-1.5"><BucketCounts agg={spesialis} /></div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {loading ? (
            <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 text-[#2d6a4f] animate-spin" /></div>
          ) : dokter.length === 0 ? (
            <p className="text-center text-sm text-gray-400 py-10">Tidak ada data.</p>
          ) : dokter.map((d) => {
            const isOpen = open === d.DPJP;
            return (
              <div key={d.DPJP || "_"} className="rounded-xl border border-gray-100 bg-white overflow-hidden">
                <button onClick={() => toggleDokter(d.DPJP)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50">
                  {isOpen ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronRight className="w-4 h-4 text-gray-400" />}
                  <Stethoscope className="w-4 h-4 text-[#2d6a4f] shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-700 truncate">{d.Nama_Dokter || d.DPJP || "(tanpa DPJP)"}</p>
                    <div className="mt-1"><BucketCounts agg={d} compact /></div>
                  </div>
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 shrink-0">{d.total}</span>
                </button>
                {isOpen && (
                  <div className="border-t border-gray-100 bg-gray-50/60 p-3 space-y-2">
                    {loadingDk === d.DPJP ? (
                      <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 text-[#2d6a4f] animate-spin" /></div>
                    ) : (pasien[d.DPJP] || []).map((r) => (
                      <PasienItem key={r.No_Reg} row={r} onSurat={onSurat} onView={onView} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Grafik tren meninggal per minggu / per bulan ────────────────────────────
// Rentang selalu N periode terakhir (tidak ikut filter tanggal halaman);
// filter lain ikut. Klik batang → filter tanggal halaman = periode tsb.
const TREND_COLORS = {
  lt24:    "#ef4444",
  h24_72:  "#f97316",
  gt72:    "#0ea5e9",
  invalid: "#d1d5db",
};

// Plugin kecil (tanpa library tambahan): tulis angka tiap segmen di dalam
// batang (kalau cukup tinggi) dan total di atas tumpukan.
const trendLabelsPlugin = {
  id: "trendLabels",
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    const n = chart.data.labels?.length || 0;
    const totals = new Array(n).fill(0);
    const tops = new Array(n).fill(Infinity);
    const xs = new Array(n).fill(null);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    chart.data.datasets.forEach((ds, di) => {
      const meta = chart.getDatasetMeta(di);
      if (meta.hidden) return;
      meta.data.forEach((bar, i) => {
        const v = Number(ds.data[i]) || 0;
        if (!v) return;
        totals[i] += v;
        xs[i] = bar.x;
        tops[i] = Math.min(tops[i], bar.y);
        const h = Math.abs(bar.base - bar.y);
        if (h >= 14 && bar.width >= 16) {
          ctx.font = "600 10px sans-serif";
          ctx.fillStyle = ds.labelColor || "#ffffff";
          ctx.fillText(String(v), bar.x, bar.y + h / 2);
        }
      });
    });
    ctx.font = "700 11px sans-serif";
    ctx.fillStyle = "#374151";
    ctx.textBaseline = "bottom";
    totals.forEach((t, i) => {
      if (t && xs[i] != null) ctx.fillText(String(t), xs[i], tops[i] - 3);
    });
    ctx.restore();
  },
};

function TrendCard({ filters, onPickPeriode, reloadKey }) {
  const [periode, setPeriode] = useState("bulan"); // "bulan" | "minggu"
  const [points,  setPoints]  = useState([]);
  const [loading, setLoading] = useState(true);

  // Cache hasil per (periode + filter) di sisi FE → pindah Per Minggu / Per
  // Bulan tidak request ulang. reloadKey berubah (tombol Refresh) → paksa ambil baru.
  const cacheRef = useRef(new Map());
  const lastReload = useRef(reloadKey);

  useEffect(() => {
    let active = true;
    // filter tanggal halaman tidak dipakai untuk tren
    const { tanggal_dari, tanggal_sampai, ...rest } = filters; // eslint-disable-line no-unused-vars
    const forced = lastReload.current !== reloadKey;
    if (forced) { cacheRef.current.clear(); lastReload.current = reloadKey; }
    const key = JSON.stringify({ ...rest, periode });
    const cached = cacheRef.current.get(key);
    if (cached) { setPoints(cached); setLoading(false); return; }
    setLoading(true);
    getDeathTrend({ ...rest, periode, jumlah: 12, ...(forced && { refresh: 1 }) })
      .then((res) => {
        const pts = res.data?.points || [];
        cacheRef.current.set(key, pts);
        if (active) setPoints(pts);
      })
      .catch(() => { if (active) setPoints([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters, periode, reloadKey]);

  const total = points.reduce((n, p) => n + p.total, 0);
  // Periode terakhir masih berjalan (belum selesai) → tidak dipakai untuk
  // rata-rata & perbandingan, supaya angkanya tidak menyesatkan.
  const selesai = points.slice(0, -1);
  const rata    = selesai.length ? (selesai.reduce((n, p) => n + p.total, 0) / selesai.length).toFixed(1) : 0;
  const berjalan = points[points.length - 1]?.total ?? 0;
  const lalu     = selesai[selesai.length - 1]?.total ?? 0;
  const sblm     = selesai[selesai.length - 2]?.total ?? 0;
  const diff     = lalu - sblm;
  const unit     = periode === "bulan" ? "bulan" : "minggu";

  const data = {
    labels: points.map((p) => p.label),
    datasets: BUCKETS.map((b) => ({
      label: b.label,
      data: points.map((p) => p[b.key]),
      backgroundColor: TREND_COLORS[b.key],
      labelColor: b.key === "invalid" ? "#4b5563" : "#ffffff",
      borderRadius: 4,
      stack: "meninggal",
    })),
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 18 } }, // ruang untuk angka total di atas batang
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, font: { size: 11 } } },
      tooltip: {
        callbacks: {
          title: (items) => {
            const p = points[items[0]?.dataIndex];
            return p ? `${p.label} (${p.start} s/d ${p.end})` : "";
          },
          footer: (items) => {
            const p = points[items[0]?.dataIndex];
            return p ? `Total: ${p.total} pasien${p.belum_dinilai ? ` · ${p.belum_dinilai} belum dinilai` : ""}` : "";
          },
        },
      },
    },
    scales: {
      x: { stacked: true, grid: { display: false }, ticks: { font: { size: 10 } } },
      y: { stacked: true, beginAtZero: true, ticks: { precision: 0, font: { size: 10 } } },
    },
    onClick: (_evt, els) => {
      const p = points[els?.[0]?.index];
      if (p) onPickPeriode(p);
    },
    onHover: (evt, els) => {
      if (evt?.native?.target) evt.native.target.style.cursor = els?.length ? "pointer" : "default";
    },
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <div className="w-8 h-8 rounded-lg bg-rose-50 flex items-center justify-center">
          <TrendingUp className="w-4 h-4 text-rose-500" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-bold text-sm text-gray-800">Tren Pasien Meninggal</p>
          <p className="text-[11px] text-gray-500">
            12 {unit} terakhir · rata-rata {rata} / {unit}
            {selesai.length > 1 && (
              <> · {unit} lalu {lalu}
                <span className={diff > 0 ? "text-red-600" : diff < 0 ? "text-emerald-600" : "text-gray-400"}>
                  {" "}({diff > 0 ? "+" : ""}{diff} vs sebelumnya)
                </span>
              </>
            )}
            {" "}· {unit} ini {berjalan} <span className="text-gray-400">(masih berjalan)</span>
          </p>
        </div>
        <div className="flex rounded-xl border border-gray-200 overflow-hidden text-xs font-medium">
          {[["minggu", "Per Minggu"], ["bulan", "Per Bulan"]].map(([k, l]) => (
            <button key={k} onClick={() => setPeriode(k)}
              className={`px-3 py-1.5 ${periode === k ? "bg-[#2d6a4f] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="h-64 relative">
        {loading ? (
          <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="w-6 h-6 text-[#2d6a4f] animate-spin" /></div>
        ) : total === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-400">Belum ada data.</div>
        ) : (
          <Bar data={data} options={options} plugins={[trendLabelsPlugin]} />
        )}
      </div>
      <p className="text-[10px] text-gray-400 mt-2">Klik batang untuk menampilkan data periode tersebut di bawah. Minggu dihitung Senin–Minggu. Rata-rata &amp; perbandingan tidak menghitung periode yang masih berjalan.</p>
    </div>
  );
}

export default function OkDeathPage() {
  const navigate = useNavigate();

  const today = new Date().toISOString().slice(0, 10);
  const oneMonthAgo = (() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 10); })();

  // v2: key baru supaya filter lama (default 3 bulan) di sessionStorage diabaikan
  const FILTER_KEY = "okdeath_filters_v2";
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(FILTER_KEY)) || {}; } catch { return {}; } })();

  const [tanggalDari,   setTanggalDari]   = useState(saved.tanggalDari   ?? oneMonthAgo);
  const [tanggalSampai, setTanggalSampai] = useState(saved.tanggalSampai ?? today);
  const [searchInput,   setSearchInput]   = useState(saved.search ?? "");
  const [search,        setSearch]        = useState(saved.search ?? "");
  const [dinilai,       setDinilai]       = useState(saved.dinilai ?? ""); // "" | "sudah" | "belum"
  const [bucket,        setBucket]        = useState(saved.bucket ?? "");  // "" | lt24 | h24_72 | gt72 | invalid

  const [summary,  setSummary]  = useState({ totals: null, spesialis: [] });
  const [loading,  setLoading]  = useState(true);
  const [modalSp,  setModalSp]  = useState(null);
  const [suratModal, setSuratModal] = useState(null);
  const [trendReload, setTrendReload] = useState(0);

  useEffect(() => {
    sessionStorage.setItem(FILTER_KEY, JSON.stringify({ tanggalDari, tanggalSampai, search, dinilai, bucket }));
  }, [tanggalDari, tanggalSampai, search, dinilai, bucket]);

  // Filter yang sama dikirim ke summary, dokter & pasien
  const filters = useMemo(() => ({
    ...(tanggalDari   && { tanggal_dari: tanggalDari }),
    ...(tanggalSampai && { tanggal_sampai: tanggalSampai }),
    ...(search        && { search }),
    ...(dinilai       && { dinilai }),
    ...(bucket        && { bucket }),
  }), [tanggalDari, tanggalSampai, search, dinilai, bucket]);

  // refresh=true → BE abaikan cache & ambil ulang dari DB
  const fetchSummary = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      const res = await getDeathSummary({ ...filters, ...(refresh && { refresh: 1 }) });
      setSummary(res.data || { totals: null, spesialis: [] });
    } catch {
      Swal.fire({ icon: "error", title: "Gagal memuat data", timer: 2000, showConfirmButton: false });
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { fetchSummary(); }, [fetchSummary]);

  const t = summary.totals || {};
  // Urut pasien terbanyak; "Tidak Ada Spesialisasi" selalu terakhir
  const spList = [...(summary.spesialis || [])].sort((a, b) =>
    (!a.Spesialis) - (!b.Spesialis) || b.total - a.total || spLabel(a.Spesialis).localeCompare(spLabel(b.Spesialis)));

  const toggleBucket = (k) => setBucket((cur) => (cur === k ? "" : k));

  return (
    <div className="min-h-[calc(100vh-57px)] lg:min-h-screen p-4 sm:p-6 lg:p-8 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center">
          <HeartCrack className="w-5 h-5 text-rose-600" />
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-extrabold text-gray-800">Ok Death</h1>
          <p className="text-xs text-gray-500">Pasien operasi yang meninggal (Surat Ket. Kematian), per spesialis &amp; dokter DPJP</p>
        </div>
        <button onClick={() => { fetchSummary(true); setTrendReload((n) => n + 1); }} disabled={loading} className="p-2 rounded-xl border border-gray-200 bg-white text-gray-600 hover:bg-gray-50" title="Refresh">
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Filter */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-gray-500 mb-1">Tgl meninggal dari</label>
          <input type="date" value={tanggalDari} onChange={(e) => setTanggalDari(e.target.value)}
            className="px-3 py-2 text-sm border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2d6a4f]/30" />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-gray-500 mb-1">Sampai</label>
          <input type="date" value={tanggalSampai} onChange={(e) => setTanggalSampai(e.target.value)}
            className="px-3 py-2 text-sm border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2d6a4f]/30" />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-gray-500 mb-1">Status penilaian</label>
          <select value={dinilai} onChange={(e) => setDinilai(e.target.value)}
            className="px-3 py-2 text-sm border border-gray-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#2d6a4f]/30">
            <option value="">— Semua —</option>
            <option value="sudah">Sudah dinilai</option>
            <option value="belum">Belum dinilai</option>
          </select>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); setSearch(searchInput.trim()); }} className="flex-1 min-w-[220px]">
          <label className="block text-[11px] font-semibold text-gray-500 mb-1">Cari</label>
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Nama pasien, No. Reg, No. MR, nama dokter… (Enter)"
              className="w-full pl-9 pr-9 py-2 text-sm border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2d6a4f]/30" />
            {searchInput && (
              <button type="button" onClick={() => { setSearchInput(""); setSearch(""); }}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Ringkasan — kategori bisa diklik jadi filter */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <StatCard label="Pasien Meninggal" hint={`${t.dokter ?? 0} dokter DPJP`} value={t.total ?? 0}
          color="bg-rose-50 border-rose-100" icon={<HeartCrack className="w-4 h-4 text-rose-500" />}
          active={!bucket} onClick={() => setBucket("")} />
        {BUCKETS.slice(0, 3).map((b) => (
          <StatCard key={b.key} label={b.label} hint="selesai operasi → meninggal" value={t[b.key] ?? 0}
            color={b.card} icon={<Timer className={`w-4 h-4 ${b.icon}`} />}
            active={bucket === b.key} onClick={() => toggleBucket(b.key)} />
        ))}
        <StatCard label="Belum Dinilai" hint={t.invalid ? `${t.invalid} pasien waktu tidak terhitung` : "di OK Quality"} value={t.belum_dinilai ?? 0}
          color="bg-gray-50 border-gray-100" icon={<AlertTriangle className="w-4 h-4 text-gray-500" />}
          active={dinilai === "belum"} onClick={() => setDinilai((d) => (d === "belum" ? "" : "belum"))} />
      </div>

      {/* Tren per minggu / per bulan */}
      <TrendCard
        filters={filters}
        reloadKey={trendReload}
        onPickPeriode={(p) => {
          const todayStr = new Date().toISOString().slice(0, 10);
          setTanggalDari(p.start);
          setTanggalSampai(p.end > todayStr ? todayStr : p.end);
        }}
      />

      {/* Card per spesialis */}
      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-[#2d6a4f] animate-spin" /></div>
      ) : spList.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-10 text-center text-sm text-gray-400">
          Tidak ada pasien operasi yang meninggal pada periode / filter ini.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4">
          {spList.map((sp) => {
            const isTanpa = !sp.Spesialis;
            return (
              <button key={sp.Spesialis || "_none"} onClick={() => setModalSp(sp)}
                className={`text-left rounded-2xl border p-4 shadow-sm hover:shadow-md transition-all flex flex-col gap-3
                  ${isTanpa ? "bg-gray-50 border-dashed border-gray-200" : "bg-white border-gray-100 hover:border-[#2d6a4f]/30"}`}>
                <div className="flex items-start gap-3">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isTanpa ? "bg-gray-200" : "bg-[#2d6a4f]/10"}`}>
                    <Layers className={`w-4 h-4 ${isTanpa ? "text-gray-500" : "text-[#2d6a4f]"}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`font-bold text-sm leading-tight ${isTanpa ? "text-gray-500 italic" : "text-[#1b4332]"}`}>{spLabel(sp.Spesialis)}</p>
                    <p className="text-[11px] text-gray-500 flex items-center gap-1 mt-0.5"><Users className="w-3 h-3" />{sp.dokter} dokter</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-2xl font-extrabold text-rose-600 leading-none">{sp.total}</p>
                    <p className="text-[10px] text-gray-400">pasien</p>
                  </div>
                </div>
                <BucketCounts agg={sp} />
              </button>
            );
          })}
        </div>
      )}

      {modalSp && (
        <SpesialisModal
          spesialis={modalSp}
          filters={filters}
          onClose={() => setModalSp(null)}
          onSurat={(row) => setSuratModal({ noReg: row.No_Reg, nama: row.Nama_Pasien })}
          onView={(id) => navigate(`/ok-quality/${id}`, { state: { activeMenu: "/ok-death" } })}
        />
      )}
      {suratModal && (
        <SuratKematianModal noReg={suratModal.noReg} namaPasien={suratModal.nama} onClose={() => setSuratModal(null)} />
      )}
    </div>
  );
}
