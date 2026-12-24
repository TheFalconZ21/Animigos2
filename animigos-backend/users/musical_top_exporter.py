"""
Motor de exportación a MP4 para Mi Top Musical usando FFmpeg + Pillow.
- Cuenta regresiva (#N -> #1) igual que el Modo Show.
- Recorta únicamente los fragmentos seleccionados desde AnimeThemes.moe.
- Estampa overlay visual (#puesto, canción, artista, anime) mediante Pillow RGBA.
- Une clips con crossfade de video (xfade) y audio de igual potencia (acrossfade qsin).
- Limita concurrencia a 1 render a la vez (seguro para EC2 t2.small) y limpia temporales.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.request
import uuid
from urllib.parse import urlparse

from django.conf import settings
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

CHROME_USER_AGENT = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
    'AppleWebKit/537.36 (KHTML, like Gecko) '
    'Chrome/124.0.0.0 Safari/537.36'
)

ALLOWED_VIDEO_HOSTS = {
    'v.animethemes.moe',
    'animethemes.moe',
    'www.animethemes.moe',
}

MAX_CLIPS_EXPORT = 20
MAX_TOTAL_SECONDS = 360
JOB_TTL_SECONDS = 20 * 60  # 20 minutos
PERSISTENT_MAX_FILES = 60
PERSISTENT_MAX_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB tope seguro en EC2 (16 GB libres)

_RENDER_SEMAPHORE = threading.Semaphore(1)
_JOBS_LOCK = threading.Lock()
_EXPORT_JOBS: dict[str, dict] = {}


def _get_persistent_dir() -> str:
    base = getattr(settings, 'MEDIA_ROOT', None) or tempfile.gettempdir()
    path = os.path.join(str(base), 'musical_tops')
    os.makedirs(path, exist_ok=True)
    return path


def compute_top_render_signature(title: str, items: list[dict], fade_seconds: int) -> str:
    payload = {
        'v': 2,
        't': str(title or '').strip(),
        'f': int(fade_seconds or 0),
        'i': [
            (
                str(it.get('video_url') or '').strip(),
                round(float(it.get('start_sec') or 0.0), 1),
                int(round(float(it.get('length_sec') or 15))),
                str(it.get('song_title') or it.get('anime_title') or '').strip(),
            )
            for it in (items or [])
        ],
    }
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode('utf-8')
    return hashlib.md5(raw).hexdigest()[:12]


def _persistent_paths(top_id: str) -> tuple[str, str]:
    pdir = _get_persistent_dir()
    safe_id = re.sub(r'[^a-zA-Z0-9_-]', '', str(top_id))
    return (
        os.path.join(pdir, f'{safe_id}.mp4'),
        os.path.join(pdir, f'{safe_id}.meta.json'),
    )


def _cleanup_persistent_renders() -> None:
    try:
        pdir = _get_persistent_dir()
        mp4s = []
        for fname in os.listdir(pdir):
            if fname.endswith('.mp4'):
                fpath = os.path.join(pdir, fname)
                try:
                    st = os.stat(fpath)
                    mp4s.append((st.st_mtime, st.st_size, fpath))
                except OSError:
                    continue
        mp4s.sort(key=lambda x: x[0], reverse=True)
        total_bytes = sum(x[1] for x in mp4s)
        while mp4s and (len(mp4s) > PERSISTENT_MAX_FILES or total_bytes > PERSISTENT_MAX_BYTES):
            _, sz, old_mp4 = mp4s.pop()
            total_bytes -= sz
            try:
                os.remove(old_mp4)
            except OSError:
                pass
            old_meta = old_mp4[:-4] + '.meta.json'
            if os.path.exists(old_meta):
                try:
                    os.remove(old_meta)
                except OSError:
                    pass
    except Exception:
        pass


def delete_persistent_top_video(top_id: str) -> None:
    """Elimina de inmediato el MP4 y metadatos guardados de un Top (al editarlo o borrarlo)."""
    mp4_path, meta_path = _persistent_paths(top_id)
    for path in (mp4_path, meta_path):
        if os.path.exists(path):
            try:
                os.remove(path)
            except OSError:
                pass


def get_persistent_top_video_path(top_id: str) -> tuple[str | None, str]:
    mp4_path, meta_path = _persistent_paths(top_id)
    if not os.path.exists(mp4_path) or os.path.getsize(mp4_path) <= 0:
        return None, 'mi_top_musical.mp4'
    filename = 'mi_top_musical.mp4'
    if os.path.exists(meta_path):
        try:
            meta = json.loads(open(meta_path, 'r', encoding='utf-8').read())
            filename = str(meta.get('filename') or filename)
        except Exception:
            pass
    return mp4_path, filename


def get_top_render_state(top_id: str, title: str, items: list[dict], fade_seconds: int) -> dict:
    valid_items = [it for it in (items or []) if _is_allowed_video_url(str(it.get('video_url') or ''))]
    if not valid_items:
        return {
            'render_status': 'none',
            'render_progress': 0,
            'render_stage': '',
            'render_video_url': None,
            'render_file_size': 0,
            'render_error': None,
        }

    sig = compute_top_render_signature(title, valid_items, fade_seconds)
    mp4_path, meta_path = _persistent_paths(top_id)

    if os.path.exists(mp4_path) and os.path.exists(meta_path):
        try:
            meta = json.loads(open(meta_path, 'r', encoding='utf-8').read())
            if meta.get('signature') == sig and os.path.getsize(mp4_path) > 0:
                return {
                    'render_status': 'ready',
                    'render_progress': 100,
                    'render_stage': 'Video MP4 listo para reproducción instantánea',
                    'render_video_url': f'/api/users/musical-tops/{top_id}/video/?v={sig}',
                    'render_file_size': os.path.getsize(mp4_path),
                    'render_error': None,
                }
        except Exception:
            pass

    now = time.time()
    with _JOBS_LOCK:
        matching = [
            j for j in _EXPORT_JOBS.values()
            if j.get('top_id') == str(top_id) and j.get('persist_signature') == sig
        ]
    matching.sort(key=lambda x: x.get('created_at', 0), reverse=True)
    if matching:
        latest = matching[0]
        if latest['status'] in ('queued', 'rendering'):
            return {
                'render_status': latest['status'],
                'render_progress': latest['progress'],
                'render_stage': latest['stage'],
                'render_video_url': None,
                'render_file_size': 0,
                'render_error': None,
            }
        if latest['status'] == 'error' and (now - latest.get('created_at', 0)) < 300:
            return {
                'render_status': 'error',
                'render_progress': 0,
                'render_stage': latest['stage'],
                'render_video_url': None,
                'render_file_size': 0,
                'render_error': latest.get('error'),
            }

    return {
        'render_status': 'none',
        'render_progress': 0,
        'render_stage': '',
        'render_video_url': None,
        'render_file_size': 0,
        'render_error': None,
    }


def ensure_top_rendered(
    top_id: str,
    title: str,
    items: list[dict],
    fade_seconds: int = 3,
    owner_id: int | None = None,
) -> dict:
    state = get_top_render_state(top_id, title, items, fade_seconds)
    if state['render_status'] in ('ready', 'queued', 'rendering'):
        return state

    valid_items = [it for it in (items or []) if _is_allowed_video_url(str(it.get('video_url') or ''))]
    if not valid_items:
        delete_persistent_top_video(top_id)
        return state
    if len(valid_items) > MAX_CLIPS_EXPORT:
        return state
    total_sec = sum(max(5, min(90, int(round(float(it.get('length_sec') or 15))))) for it in valid_items)
    if total_sec > MAX_TOTAL_SECONDS or not get_ffmpeg_binary():
        return state

    # Si había un MP4 antiguo de una versión previa de este mismo Top, eliminarlo de inmediato para liberar espacio
    delete_persistent_top_video(top_id)

    sig = compute_top_render_signature(title, valid_items, fade_seconds)
    try:
        job = start_musical_top_export(
            top_id=top_id,
            title=title,
            items=valid_items,
            fade_seconds=fade_seconds,
            include_overlay=True,
            owner_id=owner_id,
            persist_signature=sig,
        )
        return {
            'render_status': job['status'],
            'render_progress': job['progress'],
            'render_stage': job['stage'],
            'render_video_url': None,
            'render_file_size': 0,
            'render_error': None,
        }
    except Exception as exc:
        return {
            'render_status': 'error',
            'render_progress': 0,
            'render_stage': 'No se pudo iniciar el renderizado',
            'render_video_url': None,
            'render_file_size': 0,
            'render_error': str(exc)[:300],
        }


def get_ffmpeg_binary() -> str | None:
    """Busca ffmpeg en el PATH del sistema y, si no está, usa el binario de imageio-ffmpeg."""
    system_bin = shutil.which('ffmpeg')
    if system_bin:
        return system_bin
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def _is_allowed_video_url(url: str) -> bool:
    try:
        parsed = urlparse(url.strip())
        if parsed.scheme not in ('https', 'http'):
            return False
        host = (parsed.hostname or '').lower()
        return host in ALLOWED_VIDEO_HOSTS or host.endswith('.animethemes.moe')
    except Exception:
        return False


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            'C:/Windows/Fonts/segoeuib.ttf',
            'C:/Windows/Fonts/arialbd.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
            '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
        ]
        if bold
        else [
            'C:/Windows/Fonts/segoeui.ttf',
            'C:/Windows/Fonts/arial.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
            '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
        ]
    )
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _truncate_text(draw: ImageDraw.ImageDraw, text: str, font, max_width: int) -> str:
    if not text:
        return ''
    if draw.textlength(text, font=font) <= max_width:
        return text
    ellipsis = '…'
    trimmed = text
    while len(trimmed) > 1 and draw.textlength(trimmed + ellipsis, font=font) > max_width:
        trimmed = trimmed[:-1]
    return trimmed + ellipsis


def _create_overlay_png(
    output_path: str,
    rank: int,
    song_title: str,
    artists_display: str,
    anime_title: str,
    slug: str,
    top_title: str,
    width: int = 1280,
    height: int = 720,
) -> None:
    """Genera un PNG transparente 1280x720 con el banner inferior del ranking."""
    img = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Degradado inferior oscuro para legibilidad
    grad_height = 210
    y_start = height - grad_height
    for i in range(grad_height):
        alpha = int(220 * ((i / grad_height) ** 1.45))
        draw.line([(0, y_start + i), (width, y_start + i)], fill=(10, 10, 18, alpha))

    # Pastilla discreta arriba a la derecha con título del Top + marca Animigos
    font_brand = _load_font(20, bold=True)
    badge_text = _truncate_text(draw, f'{top_title}  ·  Animigos', font_brand, 540)
    bw = int(draw.textlength(badge_text, font=font_brand)) + 28
    bx = width - bw - 28
    by = 22
    draw.rounded_rectangle(
        [(bx, by), (bx + bw, by + 36)],
        radius=10,
        fill=(14, 14, 24, 175),
        outline=(255, 77, 125, 160),
        width=1,
    )
    draw.text((bx + 14, by + 7), badge_text, font=font_brand, fill=(240, 240, 250, 235))

    # Número de ranking grande a la izquierda
    font_rank = _load_font(86, bold=True)
    rank_str = f'#{rank}'
    rank_x = 42
    rank_y = height - 134
    # Sombra
    draw.text((rank_x + 3, rank_y + 3), rank_str, font=font_rank, fill=(0, 0, 0, 210))
    draw.text((rank_x, rank_y), rank_str, font=font_rank, fill=(255, 77, 125, 255))

    rank_w = int(draw.textlength(rank_str, font=font_rank))
    text_x = rank_x + rank_w + 26
    max_text_w = width - text_x - 42

    font_song = _load_font(38, bold=True)
    font_artist = _load_font(24, bold=True)
    font_meta = _load_font(22, bold=False)

    song_clean = _truncate_text(draw, song_title or anime_title, font_song, max_text_w)
    meta_parts = [p for p in [anime_title, slug] if p]
    meta_clean = _truncate_text(draw, '  ·  '.join(meta_parts), font_meta, max_text_w)

    if artists_display:
        artist_clean = _truncate_text(draw, artists_display, font_artist, max_text_w)
        draw.text((text_x + 2, height - 134), song_clean, font=font_song, fill=(0, 0, 0, 190))
        draw.text((text_x, height - 136), song_clean, font=font_song, fill=(255, 255, 255, 255))
        draw.text((text_x, height - 86), artist_clean, font=font_artist, fill=(242, 242, 252, 240))
        draw.text((text_x, height - 54), meta_clean, font=font_meta, fill=(196, 196, 216, 225))
    else:
        draw.text((text_x + 2, height - 118), song_clean, font=font_song, fill=(0, 0, 0, 190))
        draw.text((text_x, height - 120), song_clean, font=font_song, fill=(255, 255, 255, 255))
        draw.text((text_x, height - 68), meta_clean, font=font_meta, fill=(196, 196, 216, 230))

    img.save(output_path, 'PNG')


def _download_url_to_file(url: str, dest_path: str, timeout: int = 90) -> bool:
    """Descarga una URL a disco por chunks (0 impacto en RAM) con reintentos ante 5XX/429."""
    for attempt in range(2):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    'User-Agent': CHROME_USER_AGENT,
                    'Accept': '*/*',
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status >= 400:
                    raise RuntimeError(f'HTTP {resp.status}')
                with open(dest_path, 'wb') as fh:
                    while True:
                        chunk = resp.read(131072)
                        if not chunk:
                            break
                        fh.write(chunk)
            if os.path.exists(dest_path) and os.path.getsize(dest_path) > 32768:
                return True
        except Exception:
            if os.path.exists(dest_path):
                try:
                    os.remove(dest_path)
                except OSError:
                    pass
            if attempt == 0:
                time.sleep(5.0)
    return False


def _create_fallback_frame_png(
    output_path: str,
    overlay_png: str,
    poster_url: str,
    width: int = 1280,
    height: int = 720,
) -> None:
    """Crea un cuadro HD (póster difuminado + póster centrado + overlay) para el respaldo .ogg."""
    canvas = Image.new('RGBA', (width, height), (12, 12, 22, 255))

    poster_img: Image.Image | None = None
    if poster_url and poster_url.startswith(('http://', 'https://')):
        try:
            req = urllib.request.Request(poster_url, headers={'User-Agent': CHROME_USER_AGENT})
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = resp.read(5 * 1024 * 1024)
            poster_img = Image.open(io.BytesIO(data)).convert('RGBA')
        except Exception:
            poster_img = None

    if poster_img is not None:
        # Fondo difuminado cubriendo todo el lienzo 16:9
        scale_bg = max(width / poster_img.width, height / poster_img.height)
        bg_w = int(poster_img.width * scale_bg)
        bg_h = int(poster_img.height * scale_bg)
        bg = poster_img.resize((bg_w, bg_h), Image.Resampling.LANCZOS)
        left = (bg_w - width) // 2
        top = (bg_h - height) // 2
        bg = bg.crop((left, top, left + width, top + height))
        bg = bg.filter(ImageFilter.GaussianBlur(radius=28))
        bg = ImageEnhance.Brightness(bg).enhance(0.32)
        canvas.alpha_composite(bg)

        # Póster nítido centrado arriba de la barra de texto
        target_h = 410
        target_w = max(160, int(poster_img.width * (target_h / poster_img.height)))
        if target_w > 460:
            target_w = 460
            target_h = max(160, int(poster_img.height * (target_w / poster_img.width)))
        fg = poster_img.resize((target_w, target_h), Image.Resampling.LANCZOS)
        px = (width - target_w) // 2
        py = 62
        # Borde sutil detrás del póster
        draw_bg = ImageDraw.Draw(canvas)
        draw_bg.rounded_rectangle(
            [(px - 4, py - 4), (px + target_w + 4, py + target_h + 4)],
            radius=14,
            fill=(255, 255, 255, 45),
        )
        canvas.paste(fg, (px, py), fg)

    if os.path.exists(overlay_png):
        ov = Image.open(overlay_png).convert('RGBA')
        if ov.size != (width, height):
            ov = ov.resize((width, height), Image.Resampling.LANCZOS)
        canvas.alpha_composite(ov)

    canvas.convert('RGB').save(output_path, 'PNG')


def _run_ffmpeg(cmd: list[str], timeout: int = 300) -> None:
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
    )
    if proc.returncode != 0:
        raw_err = proc.stderr.decode('utf-8', errors='replace').strip()
        # Quedarse con las últimas líneas reales de error (nunca el banner de compilación)
        lines = [ln.strip() for ln in raw_err.splitlines() if ln.strip() and not ln.strip().startswith('configuration:')]
        tail = ' | '.join(lines[-5:]) if lines else raw_err[-400:]
        raise RuntimeError(f'FFmpeg falló (código {proc.returncode}): {tail[-360:]}')


def _probe_clip_info(ffmpeg_bin: str, clip_path: str) -> tuple[float | None, bool, bool]:
    """Obtiene duración real (segundos), si tiene video y si tiene audio usando `ffmpeg -i`."""
    try:
        if not os.path.exists(clip_path) or os.path.getsize(clip_path) < 15000:
            return None, False, False
        proc = subprocess.run(
            [ffmpeg_bin, '-hide_banner', '-i', clip_path],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=15,
            check=False,
        )
        txt = proc.stderr.decode('utf-8', errors='replace')
        has_video = bool(re.search(r'Stream\s+#\d+:\d+.*Video:', txt))
        has_audio = bool(re.search(r'Stream\s+#\d+:\d+.*Audio:', txt))
        m = re.search(r'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)', txt)
        dur = None
        if m:
            dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
        return dur, has_video, has_audio
    except Exception:
        return None, False, False


def _update_job(job_id: str, **patch) -> None:
    with _JOBS_LOCK:
        job = _EXPORT_JOBS.get(job_id)
        if job:
            job.update(patch)


def cleanup_expired_jobs() -> None:
    now = time.time()
    to_remove = []
    with _JOBS_LOCK:
        for jid, job in list(_EXPORT_JOBS.items()):
            if now - job.get('created_at', now) > JOB_TTL_SECONDS and job.get('status') in ('ready', 'error'):
                to_remove.append((jid, job.get('work_dir')))
        for jid, _ in to_remove:
            _EXPORT_JOBS.pop(jid, None)

    for _, wdir in to_remove:
        if wdir and os.path.isdir(wdir):
            shutil.rmtree(wdir, ignore_errors=True)


def get_export_job(job_id: str) -> dict | None:
    cleanup_expired_jobs()
    with _JOBS_LOCK:
        job = _EXPORT_JOBS.get(job_id)
        return dict(job) if job else None


def _safe_filename(title: str) -> str:
    slug = re.sub(r'[^a-zA-Z0-9_-]+', '_', (title or 'mi_top_musical').strip()).strip('_')
    return f'{slug[:60] or "mi_top_musical"}.mp4'


def start_musical_top_export(
    *,
    top_id: str,
    title: str,
    items: list[dict],
    fade_seconds: int = 3,
    include_overlay: bool = True,
    owner_id: int | None = None,
    persist_signature: str | None = None,
) -> dict:
    """Encola un trabajo de exportación a MP4 en segundo plano y retorna el estado inicial."""
    cleanup_expired_jobs()

    ffmpeg_bin = get_ffmpeg_binary()
    if not ffmpeg_bin:
        raise ValueError('FFmpeg no está disponible en este servidor.')

    valid_items = [it for it in (items or []) if _is_allowed_video_url(str(it.get('video_url') or ''))]
    if not valid_items:
        raise ValueError('El Top no contiene videos válidos de AnimeThemes.moe para exportar.')
    if len(valid_items) > MAX_CLIPS_EXPORT:
        raise ValueError(f'Por rendimiento, la exportación a MP4 permite un máximo de {MAX_CLIPS_EXPORT} temas por video.')

    total_sec = sum(max(5, min(90, int(round(float(it.get('length_sec') or 15))))) for it in valid_items)
    if total_sec > MAX_TOTAL_SECONDS:
        raise ValueError(f'La duración total ({total_sec}s) supera el máximo permitido de {MAX_TOTAL_SECONDS}s (6 min).')

    job_id = uuid.uuid4().hex
    work_dir = tempfile.mkdtemp(prefix=f'animigos_mtop_{job_id[:8]}_')
    filename = _safe_filename(title)

    job_record = {
        'job_id': job_id,
        'top_id': str(top_id),
        'owner_id': owner_id,
        'persist_signature': persist_signature,
        'title': title,
        'filename': filename,
        'status': 'queued',
        'progress': 3,
        'stage': 'En cola para renderizar...',
        'work_dir': work_dir,
        'file_path': None,
        'file_size': 0,
        'error': None,
        'created_at': time.time(),
    }
    with _JOBS_LOCK:
        _EXPORT_JOBS[job_id] = job_record

    worker = threading.Thread(
        target=_render_worker,
        args=(job_id, str(top_id), ffmpeg_bin, title, valid_items, fade_seconds, include_overlay, work_dir, filename, persist_signature),
        daemon=True,
    )
    worker.start()

    return dict(job_record)


def _render_worker(
    job_id: str,
    top_id: str,
    ffmpeg_bin: str,
    title: str,
    valid_items: list[dict],
    fade_seconds: int,
    include_overlay: bool,
    work_dir: str,
    filename: str,
    persist_signature: str | None = None,
) -> None:
    try:
        with _RENDER_SEMAPHORE:
            _update_job(job_id, status='rendering', progress=6, stage='Preparando clips del Top...')

            # Cuenta regresiva igual que Modo Show: #N -> #1
            countdown = [(it, idx + 1) for idx, it in enumerate(valid_items)]
            countdown.reverse()
            total_clips = len(countdown)

            clip_paths: list[str] = []
            clip_durations: list[float] = []

            for i, (it, rank) in enumerate(countdown):
                song_name = str(it.get('song_title') or it.get('anime_title') or f'Puesto #{rank}')
                pct = 8 + int((i / total_clips) * 68)
                _update_job(
                    job_id,
                    progress=pct,
                    stage=f'Procesando #{rank} ({i + 1}/{total_clips}): {song_name[:42]}',
                )

                start_sec = max(0.0, float(it.get('start_sec') or 0.0))
                length_sec = float(max(5, min(90, int(round(float(it.get('length_sec') or 15))))))
                video_url = str(it.get('video_url')).strip()
                audio_url = str(it.get('audio_url') or '').strip()
                if not audio_url and 'v.animethemes.moe/' in video_url:
                    audio_url = (
                        video_url
                        .replace('https://v.animethemes.moe/', 'https://a.animethemes.moe/')
                        .replace('http://v.animethemes.moe/', 'https://a.animethemes.moe/')
                    )
                    if audio_url.lower().endswith('.webm'):
                        audio_url = audio_url[:-5] + '.ogg'

                clip_out = os.path.join(work_dir, f'clip_{i:02d}.mp4')

                base_vf = (
                    'scale=1280:720:force_original_aspect_ratio=decrease,'
                    'pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,'
                    'fps=30,setsar=1,settb=1/30,setpts=PTS-STARTPTS'
                )

                overlay_png = os.path.join(work_dir, f'ov_{i:02d}.png')
                if include_overlay:
                    _create_overlay_png(
                        output_path=overlay_png,
                        rank=rank,
                        song_title=song_name,
                        artists_display=str(it.get('artists_display') or ''),
                        anime_title=str(it.get('anime_title') or ''),
                        slug=str(it.get('slug') or f"{it.get('theme_type', 'OP')}{it.get('sequence', 1)}"),
                        top_title=title,
                    )

                net_flags = [
                    '-hide_banner', '-loglevel', 'error',
                    '-user_agent', CHROME_USER_AGENT,
                    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '3',
                    '-rw_timeout', '15000000',
                ]

                def _build_clip_cmd(src_path: str, is_remote: bool) -> list[str]:
                    prefix = net_flags if is_remote else ['-hide_banner', '-loglevel', 'error']
                    if include_overlay:
                        return [
                            ffmpeg_bin, '-y',
                            *prefix,
                            '-ss', f'{start_sec:.2f}',
                            '-t', f'{length_sec:.2f}',
                            '-i', src_path,
                            '-loop', '1', '-t', f'{length_sec:.2f}', '-i', overlay_png,
                            '-filter_complex',
                            f'[0:v]{base_vf}[bg];[bg][1:v]overlay=0:0:shortest=1,format=yuv420p[vout]',
                            '-map', '[vout]',
                            '-map', '0:a?',
                            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-threads', '2',
                            '-video_track_timescale', '30000',
                            '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
                            '-t', f'{length_sec:.2f}',
                            clip_out,
                        ]
                    return [
                        ffmpeg_bin, '-y',
                        *prefix,
                        '-ss', f'{start_sec:.2f}',
                        '-t', f'{length_sec:.2f}',
                        '-i', src_path,
                        '-vf', f'{base_vf},format=yuv420p',
                        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-threads', '2',
                        '-video_track_timescale', '30000',
                        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
                        '-t', f'{length_sec:.2f}',
                        clip_out,
                    ]

                # Pausa breve entre clips para evitar rate-limit 503 de v.animethemes.moe
                if i > 0:
                    time.sleep(2.5)

                clip_ok = False
                last_exc: Exception | None = None
                real_dur: float | None = None
                has_video = False
                has_audio = False

                # Intento 1: recorte remoto directo (más rápido cuando v.animethemes.moe no limita Range)
                try:
                    _run_ffmpeg(_build_clip_cmd(video_url, is_remote=True), timeout=90)
                    real_dur, has_video, has_audio = _probe_clip_info(ffmpeg_bin, clip_out)
                    if has_video and (real_dur is None or real_dur >= max(2.0, length_sec * 0.5)):
                        clip_ok = True
                except Exception as exc:
                    last_exc = exc

                # Intento 2: descarga secuencial 1-request a disco (evita ráfagas Range 503) + corte local exacto
                if not clip_ok:
                    time.sleep(3.5)
                    raw_webm = os.path.join(work_dir, f'raw_{i:02d}.webm')
                    try:
                        if _download_url_to_file(video_url, raw_webm, timeout=110):
                            _run_ffmpeg(_build_clip_cmd(raw_webm, is_remote=False), timeout=90)
                            real_dur, has_video, has_audio = _probe_clip_info(ffmpeg_bin, clip_out)
                            if has_video and (real_dur is None or real_dur >= 1.0):
                                clip_ok = True
                    except Exception as exc:
                        last_exc = exc
                    finally:
                        if os.path.exists(raw_webm):
                            try:
                                os.remove(raw_webm)
                            except OSError:
                                pass

                # Respaldo final por clip: audio .ogg + cuadro HD con póster del anime (nunca pantalla negra)
                if not clip_ok and audio_url:
                    if not os.path.exists(overlay_png):
                        _create_overlay_png(
                            output_path=overlay_png,
                            rank=rank,
                            song_title=song_name,
                            artists_display=str(it.get('artists_display') or ''),
                            anime_title=str(it.get('anime_title') or ''),
                            slug=str(it.get('slug') or f"{it.get('theme_type', 'OP')}{it.get('sequence', 1)}"),
                            top_title=title,
                        )
                    fallback_frame = os.path.join(work_dir, f'fb_{i:02d}.png')
                    _create_fallback_frame_png(
                        output_path=fallback_frame,
                        overlay_png=overlay_png,
                        poster_url=str(it.get('anime_image') or ''),
                    )
                    fallback_cmd = [
                        ffmpeg_bin, '-y',
                        '-hide_banner', '-loglevel', 'error',
                        '-loop', '1', '-t', f'{length_sec:.2f}', '-i', fallback_frame,
                        '-user_agent', CHROME_USER_AGENT,
                        '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '3',
                        '-rw_timeout', '15000000',
                        '-ss', f'{start_sec:.2f}', '-t', f'{length_sec:.2f}', '-i', audio_url,
                        '-map', '0:v:0', '-map', '1:a:0',
                        '-vf', 'fps=30,format=yuv420p',
                        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-threads', '2',
                        '-video_track_timescale', '30000',
                        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
                        '-shortest',
                        clip_out,
                    ]
                    _run_ffmpeg(fallback_cmd, timeout=90)
                    real_dur, has_video, has_audio = _probe_clip_info(ffmpeg_bin, clip_out)
                elif not clip_ok and last_exc is not None:
                    raise last_exc

                if has_video and not has_audio:
                    # Inyectar pista de audio silenciosa para que acrossfade/concat nunca falle por falta de stream :a
                    fixed_out = os.path.join(work_dir, f'clip_{i:02d}_a.mp4')
                    dur_sil = real_dur or length_sec
                    _run_ffmpeg(
                        [
                            ffmpeg_bin, '-y', '-hide_banner', '-loglevel', 'error',
                            '-i', clip_out,
                            '-f', 'lavfi', '-t', f'{dur_sil:.2f}', '-i', 'anullsrc=r=48000:cl=stereo',
                            '-map', '0:v:0', '-map', '1:a:0',
                            '-c:v', 'copy',
                            '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
                            '-shortest',
                            fixed_out,
                        ],
                        timeout=60,
                    )
                    os.replace(fixed_out, clip_out)

                clip_paths.append(clip_out)
                clip_durations.append(max(1.0, float(real_dur or length_sec)))

            # Ensamblaje final en bloques de máx. 4 clips para mantener la RAM < 220 MB (nunca OOM en t2.small)
            _update_job(job_id, progress=80, stage='Uniendo clips y aplicando transiciones crossfade...')
            final_path = os.path.join(work_dir, filename)
            fade = max(0.0, min(5.0, float(fade_seconds or 0)))

            def _concat_demuxer(parts: list[str], out_path: str) -> None:
                list_file = os.path.join(work_dir, f'concat_{uuid.uuid4().hex[:6]}.txt')
                with open(list_file, 'w', encoding='utf-8') as lf:
                    for part in parts:
                        escaped = part.replace("'", "'\\''")
                        lf.write(f"file '{escaped}'\n")
                try:
                    _run_ffmpeg(
                        [
                            ffmpeg_bin, '-y', '-hide_banner', '-loglevel', 'error',
                            '-f', 'concat', '-safe', '0', '-i', list_file,
                            '-c', 'copy',
                            '-movflags', '+faststart',
                            out_path,
                        ],
                        timeout=120,
                    )
                finally:
                    if os.path.exists(list_file):
                        try:
                            os.remove(list_file)
                        except OSError:
                            pass

            def _merge_small_group(
                g_paths: list[str],
                g_durs: list[float],
                out_path: str,
                fade_in_start: bool,
                fade_out_end: bool,
            ) -> None:
                if len(g_paths) == 1:
                    dur0 = g_durs[0]
                    vf_parts = ['settb=AVTB,fps=30,setpts=PTS-STARTPTS']
                    af_parts = ['aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS']
                    if fade_in_start:
                        vf_parts.append('fade=t=in:st=0:d=0.5')
                        af_parts.append('afade=t=in:st=0:d=0.5')
                    if fade_out_end:
                        st_out = max(0.0, round(dur0 - 0.8, 2))
                        vf_parts.append(f'fade=t=out:st={st_out:.2f}:d=0.8')
                        af_parts.append(f'afade=t=out:st={st_out:.2f}:d=0.8')
                    vf_parts.append('format=yuv420p')
                    _run_ffmpeg(
                        [
                            ffmpeg_bin, '-y', '-hide_banner', '-loglevel', 'error',
                            '-i', g_paths[0],
                            '-vf', ','.join(vf_parts),
                            '-af', ','.join(af_parts),
                            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27',
                            '-maxrate', '1600k', '-bufsize', '3200k', '-threads', '1',
                            '-video_track_timescale', '30000',
                            '-c:a', 'aac', '-b:a', '112k', '-ar', '48000', '-ac', '2',
                            '-movflags', '+faststart',
                            out_path,
                        ],
                        timeout=180,
                    )
                    return

                inputs = []
                prep_filters = []
                for idx, p in enumerate(g_paths):
                    inputs.extend(['-i', p])
                    prep_filters.append(
                        f'[{idx}:v]settb=AVTB,fps=30,setpts=PTS-STARTPTS,format=yuv420p[vn{idx}]'
                    )
                    prep_filters.append(
                        f'[{idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[an{idx}]'
                    )

                if fade > 0:
                    v_filters = []
                    a_filters = []
                    prev_v = '[vn0]'
                    prev_a = '[an0]'
                    cum_dur = g_durs[0]

                    for idx in range(1, len(g_paths)):
                        d_fade = min(fade, g_durs[idx - 1] * 0.4, g_durs[idx] * 0.4)
                        d_fade = max(0.25, round(d_fade, 2))
                        offset = max(0.1, round(cum_dur - d_fade, 3))
                        out_v = f'[v{idx}]'
                        out_a = f'[a{idx}]'
                        v_filters.append(
                            f'{prev_v}[vn{idx}]xfade=transition=fade:duration={d_fade:.2f}:offset={offset:.3f}{out_v}'
                        )
                        a_filters.append(
                            f'{prev_a}[an{idx}]acrossfade=d={d_fade:.2f}:c1=qsin:c2=qsin{out_a}'
                        )
                        prev_v = out_v
                        prev_a = out_a
                        cum_dur = offset + g_durs[idx]

                    v_tail = []
                    a_tail = []
                    if fade_in_start:
                        v_tail.append('fade=t=in:st=0:d=0.45')
                        a_tail.append('afade=t=in:st=0:d=0.45')
                    if fade_out_end:
                        fout_start = max(0.0, round(cum_dur - 0.85, 2))
                        v_tail.append(f'fade=t=out:st={fout_start:.2f}:d=0.85')
                        a_tail.append(f'afade=t=out:st={fout_start:.2f}:d=0.85')
                    v_tail.append('format=yuv420p')

                    v_filters.append(f'{prev_v}{",".join(v_tail)}[vfinal]')
                    a_filters.append(f'{prev_a}{",".join(a_tail) if a_tail else "anull"}[afinal]')
                    fg = ';'.join(prep_filters + v_filters + a_filters)
                else:
                    concat_in = ''.join(f'[vn{idx}][an{idx}]' for idx in range(len(g_paths)))
                    fg = ';'.join(prep_filters) + f';{concat_in}concat=n={len(g_paths)}:v=1:a=1[vfinal][afinal]'

                _run_ffmpeg(
                    [
                        ffmpeg_bin, '-y', '-hide_banner', '-loglevel', 'error',
                        *inputs,
                        '-filter_complex', fg,
                        '-map', '[vfinal]',
                        '-map', '[afinal]',
                        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27',
                        '-maxrate', '1600k', '-bufsize', '3200k', '-threads', '1',
                        '-video_track_timescale', '30000',
                        '-c:a', 'aac', '-b:a', '112k', '-ar', '48000', '-ac', '2',
                        '-movflags', '+faststart',
                        out_path,
                    ],
                    timeout=240,
                )

            if len(clip_paths) <= 4:
                _merge_small_group(
                    clip_paths,
                    clip_durations,
                    final_path,
                    fade_in_start=True,
                    fade_out_end=True,
                )
            else:
                chunk_size = 4
                batch_paths: list[str] = []
                total_batches = (len(clip_paths) + chunk_size - 1) // chunk_size
                for b_idx in range(total_batches):
                    start_i = b_idx * chunk_size
                    end_i = min(len(clip_paths), start_i + chunk_size)
                    pct_b = 80 + int(((b_idx + 1) / (total_batches + 1)) * 16)
                    _update_job(
                        job_id,
                        progress=pct_b,
                        stage=f'Uniendo bloque {b_idx + 1}/{total_batches} con transiciones...',
                    )
                    batch_out = os.path.join(work_dir, f'batch_{b_idx:02d}.mp4')
                    _merge_small_group(
                        clip_paths[start_i:end_i],
                        clip_durations[start_i:end_i],
                        batch_out,
                        fade_in_start=True,
                        fade_out_end=True,
                    )
                    batch_paths.append(batch_out)
                    # Borrar de inmediato los clips ya fusionados para liberar /tmp
                    for p in clip_paths[start_i:end_i]:
                        try:
                            os.remove(p)
                        except OSError:
                            pass

                _update_job(job_id, progress=96, stage='Ensamblando video MP4 final...')
                _concat_demuxer(batch_paths, final_path)
                for bp in batch_paths:
                    try:
                        os.remove(bp)
                    except OSError:
                        pass

            # Eliminar cualquier clip intermedio restante para liberar disco de inmediato
            for p in clip_paths:
                if os.path.exists(p):
                    try:
                        os.remove(p)
                    except OSError:
                        pass

            file_size = os.path.getsize(final_path) if os.path.exists(final_path) else 0

            # Persistir copia estable para streaming instantáneo en Modo Show / Tablón
            if persist_signature and os.path.exists(final_path) and file_size > 0:
                try:
                    mp4_dst, meta_dst = _persistent_paths(top_id)
                    tmp_dst = mp4_dst + '.tmp'
                    shutil.copy2(final_path, tmp_dst)
                    os.replace(tmp_dst, mp4_dst)
                    with open(meta_dst, 'w', encoding='utf-8') as mf:
                        json.dump(
                            {
                                'top_id': top_id,
                                'signature': persist_signature,
                                'filename': filename,
                                'file_size': file_size,
                                'rendered_at': time.time(),
                            },
                            mf,
                        )
                    _cleanup_persistent_renders()
                except Exception:
                    pass

            _update_job(
                job_id,
                status='ready',
                progress=100,
                stage='¡Video MP4 listo para reproducir y descargar!',
                file_path=final_path,
                file_size=file_size,
            )
    except Exception as exc:
        _update_job(
            job_id,
            status='error',
            progress=100,
            stage='Error al generar el video',
            error=str(exc)[:400],
        )
