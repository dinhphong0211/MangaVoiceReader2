"""
Dịch vụ TTS (UC11): text_tts -> clip mp3, có bộ nhớ đệm theo (text_hash, voice).

- Engine: edge-tts (miễn phí, có giọng tiếng Việt).  pip install edge-tts
- audio_clips.text_hash = sha256(text_tts); đổi văn bản => hash đổi => clip được sinh lại.
- Cùng (voice, text_hash) chỉ sinh 1 file mp3 duy nhất, nhiều bóng thoại dùng chung.
"""
import asyncio
import hashlib
import os

import edge_tts
from django.conf import settings
from django.core.files.storage import default_storage
from django.utils import timezone

from analysis.models import AIModel, AudioClip, Bubble, ProcessingJob
from analysis.ocr_service import clean_text, to_tts_text

VOICES = {
    "vi-VN-HoaiMyNeural": "Hoài My (nữ)",
    "vi-VN-NamMinhNeural": "Nam Minh (nam)",
}
DEFAULT_VOICE = "vi-VN-HoaiMyNeural"
TTS_MODEL_NAME = "edge-tts"
MAX_PARALLEL = 4
RETRIES = 3


# ---------------------------------------------------------------- helpers
def media_url(rel_path: str) -> str:
    return f"http://127.0.0.1:8000{settings.MEDIA_URL}{rel_path}"


def text_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def speech_text(ocr) -> str:
    """Văn bản đưa vào TTS của 1 OCRResult (ưu tiên text_tts đã chuẩn hóa)."""
    if not ocr:
        return ""
    if ocr.text_tts and ocr.text_tts.strip():
        return ocr.text_tts.strip()
    return to_tts_text(clean_text(ocr.text_corrected or ocr.text_raw or ""))


def _rel_path(voice: str, h: str) -> str:
    return f"audio/{voice}/{h}.mp3"


# ---------------------------------------------------------------- synth
def _synth_many(jobs: dict) -> set:
    """jobs: {hash: (text, voice, abs_path)}. Trả về tập hash bị lỗi."""

    async def runner():
        sem = asyncio.Semaphore(MAX_PARALLEL)
        failed = set()

        async def one(h, text, voice, path):
            async with sem:
                tmp = path + ".part"
                for attempt in range(RETRIES):
                    try:
                        await edge_tts.Communicate(text, voice).save(tmp)
                        os.replace(tmp, path)
                        return
                    except Exception as e:  # noqa: BLE001
                        print(f"[TTS] lỗi ({attempt + 1}/{RETRIES}) '{text[:30]}': {e}")
                        if os.path.exists(tmp):
                            os.remove(tmp)
                        await asyncio.sleep(1 + attempt)
                failed.add(h)

        await asyncio.gather(*(one(h, *v) for h, v in jobs.items()))
        return failed

    return asyncio.run(runner())


def ensure_clips(bubbles, voice: str = DEFAULT_VOICE, force: bool = False):
    """
    Đảm bảo mỗi bóng thoại có clip hợp lệ cho `voice`.
    Trả về (số bóng thoại đã có clip, danh sách bubble_id bị lỗi).
    `bubbles` nên được select_related('ocr_result').
    """
    if voice not in VOICES:
        raise ValueError(f"Giọng đọc không hợp lệ: {voice}")

    tts_model, _ = AIModel.objects.get_or_create(
        task=AIModel.Task.TTS, name=TTS_MODEL_NAME, version="v1",
        defaults={"is_active": True},
    )

    todo, pending = [], {}
    for b in bubbles:
        ocr = getattr(b, "ocr_result", None)
        text = speech_text(ocr)
        if not text or b.bubble_type == Bubble.BubbleType.SFX:
            # Không còn gì để đọc: xóa clip cũ (nếu có)
            AudioClip.objects.filter(bubble=b, voice=voice).delete()
            continue
        h = text_hash(text)
        rel = _rel_path(voice, h)
        abs_path = os.path.join(settings.MEDIA_ROOT, rel)
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        if force or not os.path.exists(abs_path):
            pending[h] = (text, voice, abs_path)
        todo.append((b, text, h, rel))

    failed_hashes = _synth_many(pending) if pending else set()

    ready, failed_ids = 0, []
    for b, text, h, rel in todo:
        if h in failed_hashes:
            failed_ids.append(b.id)
            continue
        AudioClip.objects.filter(bubble=b, voice=voice).exclude(text_hash=h).delete()
        AudioClip.objects.update_or_create(
            bubble=b, voice=voice, text_hash=h,
            defaults={
                "tts_model": tts_model,
                "file_path": rel,
                "duration_ms": max(800, len(text) * 70),  # ước lượng
            },
        )
        ready += 1
    return ready, failed_ids


def process_chapter_tts(chapter, voice: str = DEFAULT_VOICE, force: bool = False) -> int:
    """Sinh âm thanh cho toàn bộ bóng thoại của chương (task 'tts')."""
    job = ProcessingJob.objects.create(
        chapter=chapter, task=AIModel.Task.TTS,
        status=ProcessingJob.JobStatus.RUNNING, started_at=timezone.now(),
    )
    try:
        bubbles = list(
            Bubble.objects.filter(page__chapter=chapter)
            .select_related("ocr_result")
            .order_by("page__page_no", "reading_order")
        )
        ready, failed = ensure_clips(bubbles, voice, force=force)
        if failed and not ready:
            raise RuntimeError("Không sinh được âm thanh nào (kiểm tra kết nối mạng / edge-tts).")
        if failed:
            job.error_message = f"{len(failed)} bóng thoại sinh âm thanh lỗi: {failed[:20]}"
        job.status = ProcessingJob.JobStatus.DONE
        job.finished_at = timezone.now()
        job.save(update_fields=["status", "error_message", "finished_at"])
        return ready
    except Exception as exc:
        job.status = ProcessingJob.JobStatus.FAILED
        job.error_message = str(exc)
        job.finished_at = timezone.now()
        job.save(update_fields=["status", "error_message", "finished_at"])
        raise


# ---------------------------------------------------------------- serialize
def _clip_map(bubble_ids, voice):
    clips = {}
    for c in AudioClip.objects.filter(bubble_id__in=list(bubble_ids), voice=voice).order_by("id"):
        clips[c.bubble_id] = c  # clip mới nhất đè clip cũ
    return clips


def _bubble_dict(b, clips) -> dict:
    ocr = getattr(b, "ocr_result", None)
    tts = speech_text(ocr)
    clip = clips.get(b.id)

    audio_url, duration = None, None
    if clip and tts and clip.text_hash == text_hash(tts) and default_storage.exists(clip.file_path):
        audio_url = media_url(clip.file_path)
        duration = clip.duration_ms

    shown = ((ocr.text_corrected or ocr.text_raw) if ocr else "") or ""
    return {
        "id": b.id,
        "x": b.x, "y": b.y, "w": b.w, "h": b.h,
        "reading_order": b.reading_order,
        "confidence": b.confidence,
        "bubble_type": b.bubble_type,
        "text": shown,
        "text_raw": ocr.text_raw if ocr else "",
        "text_corrected": ocr.text_corrected if ocr else None,
        "text_tts": tts,
        "needs_review": bool(ocr and ocr.confidence is not None and ocr.confidence < 0.9),
        "audio_url": audio_url,
        "duration_ms": duration,
    }


def serialize_bubbles(bubbles, voice: str = DEFAULT_VOICE) -> list:
    clips = _clip_map([b.id for b in bubbles], voice)
    return [_bubble_dict(b, clips) for b in bubbles]


def serialize_chapter_pages(chapter, voice: str = DEFAULT_VOICE) -> list:
    pages = list(chapter.pages.all().order_by("page_no").prefetch_related("bubbles__ocr_result"))
    all_bubbles = [b for p in pages for b in p.bubbles.all()]
    clips = _clip_map([b.id for b in all_bubbles], voice)

    out = []
    for p in pages:
        bubbles = sorted(p.bubbles.all(), key=lambda b: (b.reading_order or 0, b.id))
        out.append({
            "id": p.id,
            "page_no": p.page_no,
            "image_url": f"http://127.0.0.1:8000/media/{p.image_path}",
            "width": p.width,
            "height": p.height,
            "bubbles": [_bubble_dict(b, clips) for b in bubbles],
        })
    return out