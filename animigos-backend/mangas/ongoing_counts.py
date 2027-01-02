"""
Sincronización de capítulos y volúmenes publicados para mangas, manhwas, manhuas
y novelas ligeras en publicación (`RELEASING` / `HIATUS`) usando MangaUpdates API v1.

MangaUpdates mantiene conteos actualizados de `latest_chapter` y `status`
(ej. "43 Volumes (Ongoing)", "45 Volumes + 13 Short Story Volumes (Ongoing)",
"210 Chapters (Ongoing)") tanto para Manga/Manhwa/Manhua como para Novelas Ligeras.
"""

import json
import re
import urllib.error
import urllib.request
from typing import Optional

from django.utils import timezone

from .models import Manga

MU_API_BASE = 'https://api.mangaupdates.com/v1'
MU_USER_AGENT = 'AnimigosOngoingSync/1.0'

_VOL_REGEX = re.compile(r'(?:^|\b)(\d{1,4})\s+Volumes?\b', re.IGNORECASE)
_CHAP_REGEX = re.compile(r'(?:^|\b)(\d{1,5})(?:\.\d+)?\s+(?:Chapters?|Episodes?)\b', re.IGNORECASE)
_NON_ALNUM = re.compile(r'[^a-z0-9]+')


def _norm_title(raw: Optional[str]) -> str:
    if not raw:
        return ''
    s = raw.lower()
    s = re.sub(r'\((?:novel|light novel|manga|manhwa|manhua)\)', ' ', s)
    return _NON_ALNUM.sub(' ', s).strip()


def _title_similarity(a: str, b: str) -> float:
    na, nb = _norm_title(a), _norm_title(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    if na in nb or nb in na:
        shorter = min(len(na), len(nb))
        longer = max(len(na), len(nb))
        return 0.72 + 0.25 * (shorter / max(1, longer))
    ta, tb = set(na.split()), set(nb.split())
    if not ta or not tb:
        return 0.0
    inter = len(ta & tb)
    union = len(ta | tb)
    return inter / max(1, union)


def _mu_request(path: str, payload: Optional[dict] = None, timeout: float = 10.0) -> Optional[dict]:
    url = f'{MU_API_BASE}{path}'
    headers = {'User-Agent': MU_USER_AGENT, 'Accept': 'application/json'}
    data = None
    method = 'GET'
    if payload is not None:
        data = json.dumps(payload).encode('utf-8')
        headers['Content-Type'] = 'application/json'
        method = 'POST'
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode('utf-8'))
    except Exception:
        return None


def _parse_volumes_from_status(status_text: str) -> Optional[int]:
    if not status_text:
        return None
    first_line = status_text.split('\n')[0]
    m = _VOL_REGEX.search(first_line)
    if m:
        val = int(m.group(1))
        if 0 < val <= 500:
            return val
    return None


def _parse_chapters_from_status(status_text: str) -> Optional[int]:
    if not status_text:
        return None
    first_line = status_text.split('\n')[0]
    m = _CHAP_REGEX.search(first_line)
    if m:
        val = int(m.group(1))
        if 0 < val <= 20000:
            return val
    return None


def _find_mu_series_id(manga: Manga, timeout: float = 10.0) -> Optional[int]:
    is_novel = str(manga.format or '').upper() == 'NOVEL'
    mu_types = ['Novel'] if is_novel else ['Manga', 'Manhwa', 'Manhua']

    candidate_titles = [
        t for t in [manga.title, manga.title_english] if t and t.strip()
    ]
    if not candidate_titles:
        return None

    all_local_titles = list(candidate_titles)
    if isinstance(manga.synonyms, list):
        all_local_titles.extend(str(s) for s in manga.synonyms[:6] if s)

    best_sid = None
    best_score = 0.0

    for query_title in candidate_titles[:2]:
        res = _mu_request(
            '/series/search',
            payload={'search': query_title, 'type': mu_types, 'perpage': 6},
            timeout=timeout,
        )
        results = (res or {}).get('results') or []
        for item in results:
            rec = item.get('record') or {}
            sid = rec.get('series_id')
            rec_title = rec.get('title') or ''
            if not sid or not rec_title:
                continue
            # Evitar doujinshis / antologías si no están en el título original
            rec_type = str(rec.get('type') or '').lower()
            if rec_type == 'doujinshi':
                continue
            sim = max(_title_similarity(lt, rec_title) for lt in all_local_titles)
            if sim > best_score:
                best_score = sim
                best_sid = int(sid)
        if best_score >= 0.92:
            break

    if best_sid and best_score >= 0.58:
        return best_sid
    return None


def sync_ongoing_manga_progress(manga: Manga, timeout: float = 10.0) -> bool:
    """
    Consulta MangaUpdates v1 para obtener capítulos actuales (`latest_chapter`)
    y volúmenes publicados (`volumes`) de un manga o novela ligera en emisión.
    Devuelve True si actualizó algún campo en la BD.
    """
    sid = manga.mangaupdates_id
    updated_fields: list[str] = []

    if not sid:
        found_sid = _find_mu_series_id(manga, timeout=timeout)
        if not found_sid:
            return False
        sid = found_sid
        # Guardar mangaupdates_id solo si no colisiona con otra fila
        if not Manga.objects.filter(mangaupdates_id=sid).exclude(pk=manga.pk).exists():
            manga.mangaupdates_id = sid
            updated_fields.append('mangaupdates_id')

    detail = _mu_request(f'/series/{sid}', timeout=timeout)
    if not detail:
        if updated_fields:
            manga.save(update_fields=updated_fields)
        return bool(updated_fields)

    status_text = str(detail.get('status') or '')
    mu_latest_raw = detail.get('latest_chapter')
    mu_latest_int = 0
    if isinstance(mu_latest_raw, (int, float)) and mu_latest_raw > 0:
        mu_latest_int = int(mu_latest_raw)

    status_chaps = _parse_chapters_from_status(status_text) or 0
    best_chaps = max(mu_latest_int, status_chaps)

    status_vols = _parse_volumes_from_status(status_text)

    if best_chaps > 0:
        current_num = float(manga.latest_chapter_num or 0)
        if best_chaps > current_num or not manga.latest_chapter:
            manga.latest_chapter = str(best_chaps)
            manga.latest_chapter_num = float(best_chaps)
            manga.latest_chapter_at = timezone.now()
            updated_fields.extend(['latest_chapter', 'latest_chapter_num', 'latest_chapter_at'])

    if status_vols and status_vols > 0:
        if not manga.volumes or status_vols > manga.volumes:
            manga.volumes = status_vols
            updated_fields.append('volumes')

    if updated_fields:
        unique_fields = list(dict.fromkeys(updated_fields))
        manga.save(update_fields=unique_fields)
        return True
    return False
