"""
Motor de exportación a MP4 para Mi Top Musical usando FFmpeg + Pillow.
- Cuenta regresiva (#N -> #1) igual que el Modo Show.
- Recorta únicamente los fragmentos seleccionados desde AnimeThemes.moe.
- Estampa overlay visual (#puesto, canción, artista, anime) mediante Pillow RGBA.
- Une clips con crossfade de video (xfade) y audio de igual potencia (acrossfade qsin).
- Limita concurrencia a 1 render a la vez (seguro para EC2 t2.small) y limpia temporales.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from urllib.parse import urlparse

from PIL import Image, ImageDraw, ImageFont

ALLOWED_VIDEO_HOSTS = {
    'v.animethemes.moe',
    'animethemes.moe',
    'www.animethemes.moe',
}

MAX_CLIPS_EXPORT = 20
MAX_TOTAL_SECONDS = 360
JOB_TTL_SECONDS = 20 * 60  # 20 minutos

_RENDER_SEMAPHORE = threading.Semaphore(1)
_JOBS_LOCK = threading.Lock()
_EXPORT_JOBS: dict[str, dict] = {}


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


def _run_ffmpeg(cmd: list[str], timeout: int = 300) -> None:
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
    )
    if proc.returncode != 0:
        err_tail = proc.stderr.decode('utf-8', errors='replace')[-600:]
        raise RuntimeError(f'FFmpeg falló (código {proc.returncode}): {err_tail}')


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
        args=(job_id, ffmpeg_bin, title, valid_items, fade_seconds, include_overlay, work_dir, filename),
        daemon=True,
    )
    worker.start()

    return dict(job_record)


def _render_worker(
    job_id: str,
    ffmpeg_bin: str,
    title: str,
    valid_items: list[dict],
    fade_seconds: int,
    include_overlay: bool,
    work_dir: str,
    filename: str,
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
                clip_out = os.path.join(work_dir, f'clip_{i:02d}.mp4')

                base_vf = (
                    'scale=1280:720:force_original_aspect_ratio=decrease,'
                    'pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,'
                    'fps=30,setsar=1'
                )

                if include_overlay:
                    overlay_png = os.path.join(work_dir, f'ov_{i:02d}.png')
                    _create_overlay_png(
                        output_path=overlay_png,
                        rank=rank,
                        song_title=song_name,
                        artists_display=str(it.get('artists_display') or ''),
                        anime_title=str(it.get('anime_title') or ''),
                        slug=str(it.get('slug') or f"{it.get('theme_type', 'OP')}{it.get('sequence', 1)}"),
                        top_title=title,
                    )
                    cmd = [
                        ffmpeg_bin, '-y',
                        '-ss', f'{start_sec:.2f}',
                        '-t', f'{length_sec:.2f}',
                        '-i', video_url,
                        '-loop', '1', '-t', f'{length_sec:.2f}', '-i', overlay_png,
                        '-filter_complex',
                        f'[0:v]{base_vf}[bg];[bg][1:v]overlay=0:0:shortest=1,format=yuv420p[vout]',
                        '-map', '[vout]',
                        '-map', '0:a?',
                        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22',
                        '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
                        '-shortest',
                        clip_out,
                    ]
                else:
                    cmd = [
                        ffmpeg_bin, '-y',
                        '-ss', f'{start_sec:.2f}',
                        '-t', f'{length_sec:.2f}',
                        '-i', video_url,
                        '-vf', f'{base_vf},format=yuv420p',
                        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22',
                        '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
                        clip_out,
                    ]

                _run_ffmpeg(cmd, timeout=180)
                clip_paths.append(clip_out)
                clip_durations.append(length_sec)

            # Ensamblaje final con crossfade (o concat si fade == 0 o 1 solo clip)
            _update_job(job_id, progress=80, stage='Uniendo clips y aplicando transiciones crossfade...')
            final_path = os.path.join(work_dir, filename)
            fade = max(0.0, min(5.0, float(fade_seconds or 0)))

            if len(clip_paths) == 1:
                dur0 = clip_durations[0]
                fout_start = max(0.0, dur0 - 1.0)
                cmd_final = [
                    ffmpeg_bin, '-y',
                    '-i', clip_paths[0],
                    '-vf', f'fade=t=in:st=0:d=0.6,fade=t=out:st={fout_start:.2f}:d=1.0',
                    '-af', f'afade=t=in:st=0:d=0.5,afade=t=out:st={fout_start:.2f}:d=1.0',
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
                    '-c:a', 'aac', '-b:a', '160k',
                    '-movflags', '+faststart',
                    final_path,
                ]
                _run_ffmpeg(cmd_final, timeout=180)
            elif fade > 0:
                inputs = []
                for p in clip_paths:
                    inputs.extend(['-i', p])

                v_filters = []
                a_filters = []
                prev_v = '[0:v]'
                prev_a = '[0:a]'
                cum_dur = clip_durations[0]

                for idx in range(1, len(clip_paths)):
                    d_fade = min(fade, clip_durations[idx - 1] / 2.2, clip_durations[idx] / 2.2)
                    offset = max(0.1, cum_dur - d_fade)
                    out_v = f'[v{idx}]'
                    out_a = f'[a{idx}]'
                    v_filters.append(
                        f'{prev_v}[{idx}:v]xfade=transition=fade:duration={d_fade:.2f}:offset={offset:.2f}{out_v}'
                    )
                    a_filters.append(
                        f'{prev_a}[{idx}:a]acrossfade=d={d_fade:.2f}:c1=qsin:c2=qsin{out_a}'
                    )
                    prev_v = out_v
                    prev_a = out_a
                    cum_dur = offset + clip_durations[idx]

                fout_start = max(0.0, cum_dur - 1.0)
                v_filters.append(f'{prev_v}fade=t=out:st={fout_start:.2f}:d=1.0,format=yuv420p[vfinal]')
                a_filters.append(f'{prev_a}afade=t=out:st={fout_start:.2f}:d=1.0[afinal]')
                filter_graph = ';'.join(v_filters + a_filters)

                cmd_final = [
                    ffmpeg_bin, '-y',
                    *inputs,
                    '-filter_complex', filter_graph,
                    '-map', '[vfinal]',
                    '-map', '[afinal]',
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
                    '-c:a', 'aac', '-b:a', '160k',
                    '-movflags', '+faststart',
                    final_path,
                ]
                _run_ffmpeg(cmd_final, timeout=300)
            else:
                inputs = []
                concat_in = []
                for idx, p in enumerate(clip_paths):
                    inputs.extend(['-i', p])
                    concat_in.append(f'[{idx}:v][{idx}:a]')
                filter_graph = f'{"".join(concat_in)}concat=n={len(clip_paths)}:v=1:a=1[vfinal][afinal]'
                cmd_final = [
                    ffmpeg_bin, '-y',
                    *inputs,
                    '-filter_complex', filter_graph,
                    '-map', '[vfinal]',
                    '-map', '[afinal]',
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
                    '-c:a', 'aac', '-b:a', '160k',
                    '-movflags', '+faststart',
                    final_path,
                ]
                _run_ffmpeg(cmd_final, timeout=300)

            # Eliminar clips intermedios para liberar disco de inmediato
            for p in clip_paths:
                try:
                    os.remove(p)
                except OSError:
                    pass

            file_size = os.path.getsize(final_path) if os.path.exists(final_path) else 0
            _update_job(
                job_id,
                status='ready',
                progress=100,
                stage='¡Video MP4 listo para descargar!',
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
