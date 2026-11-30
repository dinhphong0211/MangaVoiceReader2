import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Volume2,
  Play,
  Pause,
  Square,
  Loader2,
} from "lucide-react";

const API = "http://127.0.0.1:8000";
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const FALLBACK_VOICES = [
  { id: "vi-VN-HoaiMyNeural", label: "Hoài My (nữ)" },
  { id: "vi-VN-NamMinhNeural", label: "Nam Minh (nam)" },
];

export default function ReaderPage({ chapterId, personalData, currentUser, onBack }) {
  const [chapterData, setChapterData] = useState(null);
  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [activeBubbleId, setActiveBubbleId] = useState(null);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [imgBox, setImgBox] = useState(null);

  const [voice, setVoice] = useState(
    () => localStorage.getItem("reader_voice") || FALLBACK_VOICES[0].id
  );
  const [speed, setSpeed] = useState(1);
  const [autoPlay, setAutoPlay] = useState(true);

  // refs để vòng lặp phát (async) luôn đọc được giá trị mới nhất
  const audioRef = useRef(null);
  const tokenRef = useRef(0);
  const pagesRef = useRef([]);
  const pageIdxRef = useRef(0);
  const speedRef = useRef(1);
  const voiceRef = useRef(voice);
  const autoPlayRef = useRef(true);
  const pausedRef = useRef(false);
  const imgRef = useRef(null);
  const changePageRef = useRef(null);

  // ---- đồng bộ state -> ref
  useEffect(() => {
    pagesRef.current = chapterData?.pages || [];
  }, [chapterData]);
  useEffect(() => {
    pageIdxRef.current = currentPageIdx;
  }, [currentPageIdx]);
  useEffect(() => {
    speedRef.current = speed;
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);
  useEffect(() => {
    voiceRef.current = voice;
    localStorage.setItem("reader_voice", voice);
  }, [voice]);
  useEffect(() => {
    autoPlayRef.current = autoPlay;
  }, [autoPlay]);

  // ---- audio element
  useEffect(() => {
    audioRef.current = new Audio();
    return () => {
      tokenRef.current += 1;
      audioRef.current?.pause();
    };
  }, []);

  const stopPlayback = useCallback(() => {
    tokenRef.current += 1;
    pausedRef.current = false;
    const a = audioRef.current;
    if (a) {
      a.pause();
      if (a.onended) a.onended(); // giải phóng promise đang chờ
    }
    setIsPlaying(false);
    setIsPaused(false);
    setActiveBubbleId(null);
    setLoadingAudio(false);
  }, []);

  // ---- tải dữ liệu chương (theo giọng đang chọn)
  useEffect(() => {
    if (personalData) {
      setChapterData(personalData);
      return;
    }
    if (!chapterId) return;

    const headers = {};
    if (currentUser?.email) headers["X-User-Email"] = currentUser.email;

    fetch(`${API}/api/chapters/${chapterId}/?voice=${encodeURIComponent(voice)}`, { headers })
      .then((res) => res.json())
      .then((data) => setChapterData(data))
      .catch((err) => console.error("Lỗi tải chương:", err));
  }, [chapterId, personalData, currentUser?.email, voice]);

  // đổi chương / truyện cá nhân => về trang đầu, dừng phát
  useEffect(() => {
    setCurrentPageIdx(0);
    pageIdxRef.current = 0;
    stopPlayback();
  }, [chapterId, personalData, stopPlayback]);

  // ---- phát 1 clip, trả về "ok" | "skip" | "blocked"
  const playClip = useCallback((url) => {
    return new Promise((resolve) => {
      const a = audioRef.current;
      a.src = url;
      a.playbackRate = speedRef.current;
      const finish = (result) => {
        a.onended = null;
        a.onerror = null;
        resolve(result);
      };
      a.onended = () => finish("ok");
      a.onerror = () => finish("skip");
      if (!pausedRef.current) {
        a.play().catch((e) => finish(e?.name === "NotAllowedError" ? "blocked" : "skip"));
      }
    });
  }, []);

  // ---- đảm bảo trang có audio (sinh tức thời nếu thiếu)
  const ensureAudio = useCallback(async (page) => {
    const missing = (page.bubbles || []).some((b) => b.text && !b.audio_url);
    if (!missing) return page;

    setLoadingAudio(true);
    try {
      const res = await fetch(
        `${API}/api/pages/${page.id}/audio/?voice=${encodeURIComponent(voiceRef.current)}`,
        { method: "POST" }
      );
      if (!res.ok) return page;
      const data = await res.json();
      const map = new Map((data.bubbles || []).map((x) => [x.id, x]));
      const merged = {
        ...page,
        bubbles: page.bubbles.map((b) =>
          map.has(b.id) ? { ...b, audio_url: map.get(b.id).audio_url } : b
        ),
      };
      setChapterData((prev) =>
        prev ? { ...prev, pages: prev.pages.map((p) => (p.id === merged.id ? merged : p)) } : prev
      );
      return merged;
    } catch {
      return page;
    } finally {
      setLoadingAudio(false);
    }
  }, []);

  // ---- vòng lặp đọc: hết bóng thoại -> tự lật sang trang sau -> đọc tiếp
  const playFrom = useCallback(
    async (startPageIdx, startBubbleId = null) => {
      const token = ++tokenRef.current;
      audioRef.current?.pause();
      pausedRef.current = false;
      setAudioError("");
      setIsPlaying(true);
      setIsPaused(false);

      let pi = startPageIdx;
      let firstId = startBubbleId;

      while (token === tokenRef.current) {
        const base = pagesRef.current[pi];
        if (!base) break;

        pageIdxRef.current = pi;
        setCurrentPageIdx(pi);
        setActiveBubbleId(null);

        const page = await ensureAudio(base);
        if (token !== tokenRef.current) return;

        const list = (page.bubbles || []).filter((b) => b.audio_url);
        const hasTextButNoAudio = (page.bubbles || []).some((b) => b.text && !b.audio_url);
        if (list.length === 0 && hasTextButNoAudio) {
          setAudioError("Không tạo được giọng đọc cho trang này (kiểm tra backend / kết nối mạng).");
          stopPlayback();
          return;
        }

        let start = firstId != null ? list.findIndex((b) => b.id === firstId) : 0;
        if (start < 0) start = 0;
        firstId = null;

        for (let i = start; i < list.length; i++) {
          if (token !== tokenRef.current) return;
          setActiveBubbleId(list[i].id);
          const result = await playClip(list[i].audio_url);
          if (token !== tokenRef.current) return;
          if (result === "blocked") {
            setAudioError("Trình duyệt chặn tự phát âm thanh. Hãy bấm nút Phát.");
            stopPlayback();
            return;
          }
        }

        setActiveBubbleId(null);
        pi += 1;
        if (pi >= pagesRef.current.length) break;
      }

      if (token === tokenRef.current) {
        setIsPlaying(false);
        setActiveBubbleId(null);
      }
    },
    [ensureAudio, playClip, stopPlayback]
  );

  // ---- chuyển trang thủ công: tự phát luôn nếu bật "Tự động phát"
  const changePage = (delta) => {
    const total = pagesRef.current.length;
    const target = Math.min(total - 1, Math.max(0, pageIdxRef.current + delta));
    if (target === pageIdxRef.current) return;

    pageIdxRef.current = target;
    setCurrentPageIdx(target);
    if (autoPlayRef.current && !personalData) playFrom(target);
    else stopPlayback();
  };

  useEffect(() => {
    changePageRef.current = changePage;
  });

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target.tagName === "SELECT" || e.target.tagName === "INPUT") return;
      if (e.key === "ArrowLeft") changePageRef.current?.(-1);
      if (e.key === "ArrowRight") changePageRef.current?.(1);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleTogglePlay = () => {
    if (!isPlaying) {
      playFrom(currentPageIdx);
      return;
    }
    const a = audioRef.current;
    if (!isPaused) {
      pausedRef.current = true;
      a.pause();
      setIsPaused(true);
    } else {
      pausedRef.current = false;
      setIsPaused(false);
      a.play().catch(() => {});
    }
  };

  const handleVoiceChange = (v) => {
    stopPlayback();
    setVoice(v);
  };

  // ---- vị trí ảnh thực tế để vẽ khung highlight chính xác
  const updateImgBox = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    setImgBox({
      left: img.offsetLeft,
      top: img.offsetTop,
      width: img.clientWidth,
      height: img.clientHeight,
    });
  }, []);

  useEffect(() => {
    const img = imgRef.current;
    if (!img) return undefined;
    const ro = new ResizeObserver(updateImgBox);
    ro.observe(img);
    window.addEventListener("resize", updateImgBox);
    updateImgBox();
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateImgBox);
    };
  }, [currentPageIdx, chapterData, updateImgBox]);

  if (!chapterData) {
    return <div className="text-center py-20 text-zinc-400">Đang tải dữ liệu chương truyện...</div>;
  }

  const totalPages = chapterData.pages?.length || 0;
  const currentPage = chapterData.pages[currentPageIdx];
  const voices = chapterData.voices || FALLBACK_VOICES;
  const canSpeak = !personalData && (chapterData.pages || []).some((p) => p.bubbles?.some((b) => b.text));
  const activeBubble = currentPage?.bubbles?.find((b) => b.id === activeBubbleId);

  return (
    <div className="max-w-5xl mx-auto px-4 py-3 pb-24 flex flex-col gap-2.5">
      {/* Thanh tiêu đề & nút chuyển trang */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#181824] border border-zinc-800 px-4 py-2.5 rounded-xl">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-xs font-bold text-zinc-300 hover:text-amber-400 transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Thư viện
        </button>

        <h1 className="font-bold text-white text-xs sm:text-sm truncate">
          {chapterData.comic_title} — <span className="text-amber-400">Chương {chapterData.chapter_no}</span>
        </h1>

        <div className="flex items-center gap-2">
          <button
            onClick={() => changePage(-1)}
            disabled={currentPageIdx === 0}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-white transition cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" /> Trước
          </button>

          <span className="text-xs font-bold text-amber-400 bg-[#11111b] border border-zinc-800 px-3 py-1 rounded-lg">
            Trang {currentPageIdx + 1} / {totalPages}
          </span>

          <button
            onClick={() => changePage(1)}
            disabled={currentPageIdx >= totalPages - 1}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-white transition cursor-pointer"
          >
            Sau <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Khung ảnh truyện + lớp highlight bóng thoại */}
      <div className="relative bg-black/95 rounded-xl border border-zinc-800 flex items-center justify-center h-[calc(100vh-215px)] min-h-[440px] overflow-hidden select-none">
        <button
          onClick={() => changePage(-1)}
          disabled={currentPageIdx === 0}
          title="Trang trước (Mũi tên trái)"
          className="absolute left-3 z-30 p-2.5 rounded-full bg-black/70 hover:bg-amber-400 hover:text-black text-white border border-zinc-700 disabled:opacity-20 disabled:pointer-events-none transition cursor-pointer shadow-lg"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>

        {currentPage && (
          <img
            ref={imgRef}
            src={currentPage.image_url}
            alt={`Trang ${currentPage.page_no}`}
            onLoad={updateImgBox}
            className="max-h-full max-w-full w-auto h-auto object-contain mx-auto"
          />
        )}

        {imgBox &&
          currentPage?.bubbles?.map((b) => {
            const isActive = b.id === activeBubbleId;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => b.text && playFrom(currentPageIdx, b.id)}
                title={b.text ? "Bấm để nghe từ ô thoại này" : undefined}
                style={{
                  left: imgBox.left + (b.x / currentPage.width) * imgBox.width,
                  top: imgBox.top + (b.y / currentPage.height) * imgBox.height,
                  width: (b.w / currentPage.width) * imgBox.width,
                  height: (b.h / currentPage.height) * imgBox.height,
                }}
                className={`absolute rounded-md transition-all duration-200 cursor-pointer ${
                  isActive
                    ? "z-20 border-[3px] border-amber-400 bg-amber-400/25 shadow-[0_0_22px_rgba(251,191,36,0.95)] animate-pulse"
                    : "z-10 border border-transparent hover:border-amber-400/60 hover:bg-amber-400/10"
                }`}
              />
            );
          })}

        <button
          onClick={() => changePage(1)}
          disabled={currentPageIdx >= totalPages - 1}
          title="Trang sau (Mũi tên phải)"
          className="absolute right-3 z-30 p-2.5 rounded-full bg-black/70 hover:bg-amber-400 hover:text-black text-white border border-zinc-700 disabled:opacity-20 disabled:pointer-events-none transition cursor-pointer shadow-lg"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      </div>

      {/* Thanh điều khiển giọng đọc */}
      <div className="fixed bottom-0 inset-x-0 z-50 bg-[#181824]/95 backdrop-blur-md border-t border-zinc-800 px-4 py-2.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-full bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
              {loadingAudio ? (
                <Loader2 className="w-4 h-4 text-amber-400 animate-spin" />
              ) : (
                <Volume2 className="w-4 h-4 text-amber-400" />
              )}
            </div>
            <p className="text-xs font-bold text-white truncate">
              {audioError ||
                (personalData
                  ? "Truyện cá nhân chưa có giọng đọc"
                  : !canSpeak
                  ? "Chương này chưa có lời thoại để đọc"
                  : loadingAudio
                  ? "Đang tạo giọng đọc..."
                  : activeBubble
                  ? `🔊 ${activeBubble.text}`
                  : isPlaying
                  ? "Đang đọc..."
                  : `Giọng đọc Voice AI — Trang ${currentPageIdx + 1}/${totalPages}`)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={voice}
              onChange={(e) => handleVoiceChange(e.target.value)}
              className="bg-[#11111b] border border-zinc-700 rounded-lg text-xs text-zinc-200 px-2 py-1.5 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>

            <select
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="bg-[#11111b] border border-zinc-700 rounded-lg text-xs text-zinc-200 px-2 py-1.5 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}x
                </option>
              ))}
            </select>

            <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoPlay}
                onChange={(e) => setAutoPlay(e.target.checked)}
                className="rounded border-zinc-600 text-amber-400"
              />
              Tự phát khi lật trang
            </label>

            <button
              onClick={handleTogglePlay}
              disabled={!canSpeak}
              className="flex items-center gap-1.5 bg-amber-400 hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed text-black text-xs font-extrabold px-5 py-2 rounded-full transition cursor-pointer shadow-md"
            >
              {isPlaying && !isPaused ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-black" /> Tạm dừng
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-black" /> {isPaused ? "Tiếp tục" : "Phát âm thanh"}
                </>
              )}
            </button>

            {isPlaying && (
              <button
                onClick={stopPlayback}
                title="Dừng hẳn"
                className="flex items-center gap-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-extrabold px-4 py-2 rounded-full transition cursor-pointer shadow-md"
              >
                <Square className="w-3.5 h-3.5 fill-white" /> Dừng
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}