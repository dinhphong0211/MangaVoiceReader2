import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Sparkles,
  Loader2,
  Eye,
  MessageSquareText,
  AlertTriangle,
  BookOpen,
  ArrowLeft,
  CheckCircle2,
  Mic,
  Play,
  Pencil,
  Save,
  Trash2,
  X,
} from "lucide-react";

const API = "http://127.0.0.1:8000";
const DEFAULT_VOICES = [
  { id: "vi-VN-HoaiMyNeural", label: "Hoài My (nữ)" },
  { id: "vi-VN-NamMinhNeural", label: "Nam Minh (nam)" },
];

// Luôn đọc dạng text rồi mới parse JSON, để hiện lỗi thật thay vì "Unexpected token '<'"
async function callApi(url, user, { method = "POST", body } = {}) {
  const headers = { "X-User-Role": user?.role || "user" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `Server lỗi ${res.status} (không trả JSON). Xem terminal chạy Django để biết chi tiết.`
    );
  }
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data;
}

function BubbleCard({ bubble, hovered, onHover, onSave, onDelete, onPlay }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const startEdit = () => {
    setDraft(bubble.text || "");
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(bubble.id, draft);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onMouseEnter={() => onHover(bubble.id)}
      onMouseLeave={() => onHover(null)}
      className={`p-3 rounded-xl border transition ${
        hovered
          ? "bg-amber-400/10 border-amber-400"
          : bubble.needs_review
          ? "bg-amber-500/5 border-amber-500/40"
          : "bg-[#181824] border-zinc-800"
      }`}
    >
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <span className="text-xs font-extrabold text-[#00ff00]">#{bubble.reading_order}</span>

        <div className="flex items-center gap-1.5">
          {bubble.needs_review && (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-400">
              <AlertTriangle className="w-3 h-3" /> Cần kiểm tra
            </span>
          )}
          {bubble.audio_url && (
            <button
              type="button"
              title="Nghe thử"
              onClick={() => onPlay(bubble.audio_url)}
              className="p-1.5 rounded-md bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/30 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-emerald-400" />
            </button>
          )}
          {!editing && (
            <button
              type="button"
              title="Sửa chữ"
              onClick={startEdit}
              className="p-1.5 rounded-md bg-zinc-800 text-zinc-300 hover:text-amber-400 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Xóa bóng thoại"
            onClick={() => onDelete(bubble.id)}
            className="p-1.5 rounded-md bg-zinc-800 text-zinc-400 hover:text-red-400 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {editing ? (
        <div className="space-y-2">
          <textarea
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full bg-black/60 border border-zinc-700 focus:border-amber-400 rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
          />
          {bubble.text_raw && bubble.text_raw !== draft && (
            <p className="text-[10px] text-zinc-500">OCR gốc: {bubble.text_raw}</p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-1 bg-emerald-500 hover:bg-emerald-400 text-black text-[11px] font-extrabold px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Lưu &amp; tạo lại giọng
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="inline-flex items-center gap-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] font-bold px-3 py-1.5 rounded-lg cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Hủy
            </button>
          </div>
        </div>
      ) : (
        <div className="text-xs bg-black/50 border border-zinc-800 rounded-lg px-3 py-2 space-y-1">
          {bubble.text ? (
            <>
              <p className="text-zinc-100 font-medium leading-relaxed">{bubble.text}</p>
              {bubble.text_tts && bubble.text_tts !== bubble.text && (
                <p className="text-[11px] text-emerald-400/90 border-t border-zinc-800/80 pt-1">
                  🔊 Chuẩn đọc: {bubble.text_tts}
                </p>
              )}
              {!bubble.audio_url && (
                <p className="text-[10px] text-zinc-500 italic">Chưa có giọng đọc (bấm nút 3).</p>
              )}
            </>
          ) : (
            <span className="text-zinc-500 italic">Chưa nhận diện chữ (bấm nút 2) hoặc bấm ✏️ để nhập tay.</span>
          )}
        </div>
      )}
    </div>
  );
}

export default function AdminStudioPage({ chapterId, currentUser, onBackToUpload, onOpenReader }) {
  const [detecting, setDetecting] = useState(false);
  const [ocring, setOcring] = useState(false);
  const [ttsing, setTtsing] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");

  const [chapterInfo, setChapterInfo] = useState(null);
  const [pages, setPages] = useState([]);
  const [voices, setVoices] = useState(DEFAULT_VOICES);
  const [voice, setVoice] = useState(DEFAULT_VOICES[0].id);
  const [hoveredBubbleId, setHoveredBubbleId] = useState(null);
  const audioRef = useRef(null);

  const busy = detecting || ocring || ttsing;

  const loadChapter = useCallback(
    async (voiceId) => {
      if (!chapterId) return;
      try {
        const res = await fetch(
          `${API}/api/chapters/${chapterId}/?voice=${encodeURIComponent(voiceId)}`
        );
        const data = await res.json();
        setChapterInfo({ comic_title: data.comic_title, chapter_no: data.chapter_no });
        setPages(data.pages || []);
        if (data.voices?.length) setVoices(data.voices);
      } catch {
        setError("Không tải được dữ liệu chương truyện.");
      }
    },
    [chapterId]
  );

  useEffect(() => {
    loadChapter(voice);
  }, [loadChapter, voice]);

  useEffect(() => {
    audioRef.current = new Audio();
    return () => audioRef.current?.pause();
  }, []);

  const playClip = (url) => {
    const a = audioRef.current;
    if (!a) return;
    a.pause();
    a.src = url;
    a.play().catch(() => {});
  };

  const run = async (setFlag, fn) => {
    setFlag(true);
    setError("");
    setStatusMsg("");
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    } finally {
      setFlag(false);
    }
  };

  // Nút 1: nhận diện bóng thoại
  const handleDetect = () =>
    run(setDetecting, async () => {
      const data = await callApi(`${API}/api/chapters/${chapterId}/detect-bubbles/`, currentUser);
      await loadChapter(voice);
      setStatusMsg(`✅ Đã nhận diện & lưu ${data.total_bubbles} bóng thoại trên ${(data.pages || []).length} trang!`);
    });

  // Nút 2: OCR tiếng Việt
  const handleOcr = () =>
    run(setOcring, async () => {
      const data = await callApi(`${API}/api/chapters/${chapterId}/ocr-bubbles/`, currentUser);
      await loadChapter(voice);
      setStatusMsg(`🎉 ${data.message}`);
    });

  // Nút 3: sinh giọng đọc
  const handleTts = () =>
    run(setTtsing, async () => {
      const data = await callApi(
        `${API}/api/chapters/${chapterId}/tts-bubbles/?voice=${encodeURIComponent(voice)}`,
        currentUser
      );
      setPages(data.pages || []);
      setStatusMsg(`🔊 ${data.message}`);
    });

  const replaceBubble = (updated) =>
    setPages((prev) =>
      prev.map((p) => ({
        ...p,
        bubbles: p.bubbles.map((b) => (b.id === updated.id ? updated : b)),
      }))
    );

  const handleSaveBubble = async (id, text) => {
    setError("");
    try {
      const updated = await callApi(
        `${API}/api/bubbles/${id}/?voice=${encodeURIComponent(voice)}`,
        currentUser,
        { method: "PATCH", body: { text } }
      );
      replaceBubble(updated);
    } catch (err) {
      setError(err.message);
      throw err;
    }
  };

  const handleDeleteBubble = async (id) => {
    if (!window.confirm("Xóa bóng thoại này (kèm kết quả OCR và âm thanh)?")) return;
    setError("");
    try {
      await callApi(`${API}/api/bubbles/${id}/`, currentUser, { method: "DELETE" });
      setPages((prev) => prev.map((p) => ({ ...p, bubbles: p.bubbles.filter((b) => b.id !== id) })));
    } catch (err) {
      setError(err.message);
    }
  };

  const hasAnyBubbles = pages.some((p) => p.bubbles?.length > 0);
  const hasAnyText = pages.some((p) => p.bubbles?.some((b) => b.text));

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      {/* Thanh Header Studio */}
      <div className="bg-[#181824] border border-zinc-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBackToUpload}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Đăng chương khác
            </button>
            <span className="text-zinc-600">•</span>
            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-[#e11d48] text-white">
              AI Studio Kiểm Duyệt
            </span>
          </div>

          <h1 className="text-xl sm:text-2xl font-bold text-white">
            {chapterInfo
              ? `${chapterInfo.comic_title} — Chương ${chapterInfo.chapter_no}`
              : `Xử lý AI cho Chapter #${chapterId}`}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleDetect}
            disabled={busy}
            className="flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-black text-xs font-extrabold px-4 py-2.5 rounded-xl transition cursor-pointer disabled:opacity-50"
          >
            {detecting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Đang chạy YOLOv8...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" /> ⚡ 1. Nhận diện bóng thoại
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleOcr}
            disabled={busy || !hasAnyBubbles}
            className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold px-4 py-2.5 rounded-xl transition cursor-pointer disabled:opacity-50"
          >
            {ocring ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Đang chạy Gemini OCR...
              </>
            ) : (
              <>🔤 2. Nhận diện tiếng Việt</>
            )}
          </button>

          <div className="flex items-center gap-2 bg-[#11111b] border border-zinc-800 rounded-xl pl-3 pr-1 py-1">
            <select
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
              disabled={busy}
              className="bg-transparent text-xs text-zinc-200 focus:outline-none cursor-pointer"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id} className="bg-[#181824]">
                  {v.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleTts}
              disabled={busy || !hasAnyText}
              className="flex items-center gap-2 bg-violet-500 hover:bg-violet-400 text-white text-xs font-extrabold px-4 py-2 rounded-lg transition cursor-pointer disabled:opacity-50"
            >
              {ttsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Đang tạo giọng...
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" /> 3. Tạo giọng đọc
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenReader(chapterId)}
            className="flex items-center gap-1.5 bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition cursor-pointer"
          >
            <BookOpen className="w-4 h-4" /> Xem trang đọc →
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {error}
        </div>
      )}

      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-sm font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {busy && (
        <p className="text-xs text-amber-300 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Đang xử lý {pages.length} trang, có thể mất vài phút...
        </p>
      )}

      {pages.map((page) => (
        <div key={page.id} className="bg-[#181824] border border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-400 pb-3 border-b border-zinc-800">
            <Eye className="w-4 h-4" />
            <span>
              Trang {page.page_no} / {pages.length} — {page.bubbles?.length || 0} bóng thoại
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* TRÁI: ảnh + khung xanh */}
            <div className="lg:col-span-7 flex justify-center bg-black/95 rounded-xl p-3 border border-zinc-800">
              <div className="relative inline-block max-w-full">
                <img
                  src={page.image_url}
                  alt={`Trang ${page.page_no}`}
                  className="block max-h-[800px] w-auto h-auto select-none"
                />

                {(page.bubbles || []).map((b) => {
                  const isHovered = hoveredBubbleId === b.id;
                  return (
                    <div
                      key={b.id}
                      onMouseEnter={() => setHoveredBubbleId(b.id)}
                      onMouseLeave={() => setHoveredBubbleId(null)}
                      style={{
                        left: `${(b.x / page.width) * 100}%`,
                        top: `${(b.y / page.height) * 100}%`,
                        width: `${(b.w / page.width) * 100}%`,
                        height: `${(b.h / page.height) * 100}%`,
                      }}
                      className={`absolute border-[3px] transition-colors ${
                        isHovered ? "border-amber-400 bg-amber-400/15 z-20" : "border-[#00ff00] z-10"
                      }`}
                    >
                      <span
                        className={`absolute -top-6 -left-[3px] text-black text-[11px] font-extrabold px-1.5 py-0.5 leading-none whitespace-nowrap shadow ${
                          isHovered ? "bg-amber-400" : "bg-[#00ff00]"
                        }`}
                      >
                        #{b.reading_order}
                        {b.confidence ? ` (${Number(b.confidence).toFixed(2)})` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* PHẢI: hội thoại */}
            <div className="lg:col-span-5 bg-[#11111b] border border-zinc-800 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 pb-2 border-b border-zinc-800">
                <MessageSquareText className="w-4 h-4 text-amber-400" />
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                  Thứ tự đọc &amp; Hội thoại tiếng Việt
                </h3>
              </div>

              {!page.bubbles || page.bubbles.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-8">
                  Chưa có bóng thoại. Bấm nút <strong className="text-amber-400">1. Nhận diện bóng thoại</strong>.
                </p>
              ) : (
                page.bubbles.map((b) => (
                  <BubbleCard
                    key={b.id}
                    bubble={b}
                    hovered={hoveredBubbleId === b.id}
                    onHover={setHoveredBubbleId}
                    onSave={handleSaveBubble}
                    onDelete={handleDeleteBubble}
                    onPlay={playClip}
                  />
                ))
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}