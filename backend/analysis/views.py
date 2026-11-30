import traceback

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from library.models import Chapter, Page
from .models import Bubble, OCRResult
from .ocr_service import clean_text, to_tts_text
from .tts_service import (
    DEFAULT_VOICE,
    VOICES,
    ensure_clips,
    process_chapter_tts,
    serialize_bubbles,
    serialize_chapter_pages,
)


def _is_admin(request) -> bool:
    return request.headers.get("X-User-Role", "user") == "admin"


def _voice(request) -> str:
    v = request.query_params.get("voice") or request.data.get("voice") or DEFAULT_VOICE
    return v if v in VOICES else DEFAULT_VOICE


@api_view(["POST"])
def tts_chapter_api(request, chapter_id):
    """CHỈ ADMIN: sinh âm thanh TTS cho toàn bộ bóng thoại của chương (UC11)."""
    if not _is_admin(request):
        return Response({"error": "Chỉ Admin mới có quyền chạy TTS!"}, status=status.HTTP_403_FORBIDDEN)

    try:
        chapter = Chapter.objects.get(id=chapter_id)
    except Chapter.DoesNotExist:
        return Response({"error": "Không tìm thấy chương."}, status=status.HTTP_404_NOT_FOUND)

    voice = _voice(request)
    try:
        total = process_chapter_tts(chapter, voice)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        return Response({"error": f"Lỗi TTS: {e}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    return Response({
        "message": f"Đã tạo giọng đọc cho {total} bóng thoại ({VOICES[voice]})!",
        "total_clips": total,
        "voice": voice,
        "pages": serialize_chapter_pages(chapter, voice),
    })


@api_view(["POST"])
def page_audio_api(request, page_id):
    """Ai cũng gọi được: sinh tức thời clip còn thiếu của 1 trang (đổi giọng / chưa chạy TTS)."""
    try:
        page = Page.objects.get(id=page_id)
    except Page.DoesNotExist:
        return Response({"error": "Không tìm thấy trang."}, status=status.HTTP_404_NOT_FOUND)

    voice = _voice(request)
    bubbles = list(page.bubbles.select_related("ocr_result").order_by("reading_order"))
    try:
        ensure_clips(bubbles, voice)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        return Response({"error": f"Lỗi TTS: {e}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    data = serialize_bubbles(bubbles, voice)
    return Response({
        "voice": voice,
        "bubbles": [{"id": d["id"], "audio_url": d["audio_url"], "duration_ms": d["duration_ms"]} for d in data],
    })


@api_view(["PATCH", "DELETE"])
def bubble_detail(request, bubble_id):
    """CHỈ ADMIN (UC12): sửa chữ / loại bóng thoại, hoặc xóa bóng thoại."""
    if not _is_admin(request):
        return Response({"error": "Chỉ Admin mới có quyền chỉnh sửa!"}, status=status.HTTP_403_FORBIDDEN)

    try:
        bubble = Bubble.objects.get(id=bubble_id)
    except Bubble.DoesNotExist:
        return Response({"error": "Không tìm thấy bóng thoại."}, status=status.HTTP_404_NOT_FOUND)

    if request.method == "DELETE":
        bubble.delete()  # cascade xóa OCR + audio_clips
        return Response({"deleted": True, "id": bubble_id})

    text = request.data.get("text")
    if text is not None:
        text = str(text).strip()
        ocr, _ = OCRResult.objects.get_or_create(bubble=bubble, defaults={"text_raw": ""})
        ocr.text_corrected = text                       # giữ nguyên text_raw
        ocr.text_tts = to_tts_text(clean_text(text))    # chuẩn hóa lại để đọc
        ocr.confidence = 1.0                            # admin đã kiểm chứng
        ocr.save()

    btype = request.data.get("bubble_type")
    if btype in Bubble.BubbleType.values:
        bubble.bubble_type = btype
        bubble.save(update_fields=["bubble_type"])

    bubble = Bubble.objects.select_related("ocr_result").get(id=bubble_id)
    voice = _voice(request)
    try:
        ensure_clips([bubble], voice)  # hash mới => sinh clip mới để nghe thử ngay
    except Exception:  # noqa: BLE001
        traceback.print_exc()

    return Response(serialize_bubbles([bubble], voice)[0])