"""
Utilidad compartida para detectar y enriquecer registros incompletos (stubs) de Anime
desde Jikan v4 (MyAnimeList) y limpiar entidades HTML doblemente escapadas.
"""

import html
import json
import re
import urllib.error
import urllib.request
from decimal import Decimal
from typing import Optional

from animes.models import Anime

STUB_SYNOPSIS_PREFIXES = (
    'Importado desde Top MyAnimeList',
    'Importado automáticamente desde MyAnimeList',
)

JIKAN_STATUS_MAP = {
    'Finished Airing': 'FINISHED',
    'Currently Airing': 'RELEASING',
    'Not yet aired': 'NOT_YET_RELEASED',
}


def clean_html_text(raw: Optional[str]) -> str:
    """Decodifica entidades HTML incluso cuando vienen doblemente escapadas (&amp;#039; -> ')."""
    if not raw:
        return ''
    text = str(raw).strip()
    for _ in range(3):
        unescaped = html.unescape(text)
        if unescaped == text:
            break
        text = unescaped
    return text


def is_anime_stub(anime: Anime) -> bool:
    """Devuelve True si el anime es un registro stub sin imagen real o sin metadatos."""
    img = (anime.image_url or '').strip().lower()
    if not img or 'placeholder' in img:
        return True
    syn = (anime.synopsis or '').strip()
    if any(syn.startswith(prefix) for prefix in STUB_SYNOPSIS_PREFIXES):
        return True
    title = anime.title or ''
    if '&amp;' in title or '&#039;' in title or '&quot;' in title:
        return True
    return False


def _parse_jikan_duration_minutes(raw_duration: Optional[str]) -> Optional[Decimal]:
    if not raw_duration:
        return None
    s = str(raw_duration).lower()
    total = 0.0
    hr_m = re.search(r'(\d+)\s*hr', s)
    min_m = re.search(r'(\d+)\s*min', s)
    sec_m = re.search(r'(\d+)\s*sec', s)
    if hr_m:
        total += int(hr_m.group(1)) * 60
    if min_m:
        total += int(min_m.group(1))
    if sec_m and total == 0:
        total += round(int(sec_m.group(1)) / 60.0, 2)
    if total > 0:
        return Decimal(str(round(total, 2)))
    return None


def enrich_anime_from_jikan(anime: Anime, timeout: float = 5.0) -> bool:
    """
    Consulta Jikan v4 para hidratar un Anime stub con póster real, tipo, sinopsis,
    estudio, año, episodios, géneros, score y títulos limpios.
    Devuelve True si se guardaron mejoras en la BD.
    """
    updated_fields = set()

    # 1. Siempre limpiar entidades HTML del título local incluso si Jikan falla
    cleaned_local_title = clean_html_text(anime.title)
    if cleaned_local_title and cleaned_local_title != anime.title:
        anime.title = cleaned_local_title[:300]
        updated_fields.add('title')

    url = f"https://api.jikan.moe/v4/anime/{anime.mal_id}"
    req = urllib.request.Request(
        url,
        headers={'User-Agent': 'Animigos/2.0 (Anime Platform; respectful client)'},
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                if updated_fields:
                    anime.save(update_fields=list(updated_fields))
                return bool(updated_fields)
            payload = json.loads(resp.read().decode('utf-8'))
            j_data = payload.get('data') or {}
    except urllib.error.HTTPError as e:
        if updated_fields:
            anime.save(update_fields=list(updated_fields))
        if e.code == 429:
            raise  # Permitir que comandos batch apliquen backoff
        return bool(updated_fields)
    except Exception:
        if updated_fields:
            anime.save(update_fields=list(updated_fields))
        return bool(updated_fields)

    if not j_data:
        if updated_fields:
            anime.save(update_fields=list(updated_fields))
        return bool(updated_fields)

    # Títulos
    j_title = clean_html_text(j_data.get('title'))
    if j_title and j_title != anime.title:
        anime.title = j_title[:300]
        updated_fields.add('title')

    j_title_en = clean_html_text(j_data.get('title_english'))
    if j_title_en and not anime.title_english:
        anime.title_english = j_title_en[:300]
        updated_fields.add('title_english')

    j_title_jp = clean_html_text(j_data.get('title_japanese'))
    if j_title_jp and not anime.title_japanese:
        anime.title_japanese = j_title_jp[:300]
        updated_fields.add('title_japanese')

    # Imagen real
    images = j_data.get('images') or {}
    jpg = images.get('jpg') or {}
    webp = images.get('webp') or {}
    real_img = (
        jpg.get('large_image_url')
        or jpg.get('image_url')
        or webp.get('large_image_url')
        or webp.get('image_url')
        or ''
    )
    if real_img and 'placeholder' not in real_img.lower():
        if real_img != anime.image_url:
            anime.image_url = real_img
            updated_fields.add('image_url')

    # Sinopsis
    j_syn = clean_html_text(j_data.get('synopsis'))
    cur_syn = (anime.synopsis or '').strip()
    is_stub_syn = not cur_syn or any(cur_syn.startswith(p) for p in STUB_SYNOPSIS_PREFIXES)
    if j_syn and is_stub_syn:
        anime.synopsis = j_syn
        updated_fields.add('synopsis')
    elif not j_syn and is_stub_syn:
        anime.synopsis = 'Sin sinopsis disponible.'
        updated_fields.add('synopsis')

    # Tipo real (PV, CM, Special, OVA, ONA, Movie, TV, Music, etc.)
    j_type = (j_data.get('type') or '').strip()
    if j_type and j_type != anime.type:
        anime.type = j_type[:30]
        updated_fields.add('type')

    # Episodios y duración
    j_eps = j_data.get('episodes')
    if j_eps is not None and not anime.episodes:
        try:
            anime.episodes = int(j_eps)
            updated_fields.add('episodes')
        except (TypeError, ValueError):
            pass

    parsed_dur = _parse_jikan_duration_minutes(j_data.get('duration'))
    if parsed_dur is not None and anime.duration is None:
        anime.duration = parsed_dur
        updated_fields.add('duration')

    # Estado
    j_status_raw = (j_data.get('status') or '').strip()
    mapped_status = JIKAN_STATUS_MAP.get(j_status_raw)
    if mapped_status and mapped_status != anime.status:
        anime.status = mapped_status
        updated_fields.add('status')

    # Temporada y año
    j_season = (j_data.get('season') or '').strip().upper()
    if j_season and not anime.season:
        anime.season = j_season[:20]
        updated_fields.add('season')

    j_year = j_data.get('year')
    if not j_year:
        aired_from = ((j_data.get('aired') or {}).get('prop') or {}).get('from') or {}
        j_year = aired_from.get('year')
    if j_year and not anime.season_year:
        try:
            anime.season_year = int(j_year)
            updated_fields.add('season_year')
        except (TypeError, ValueError):
            pass

    # Métricas MAL
    j_score = j_data.get('score')
    if j_score is not None and anime.score is None:
        try:
            anime.score = Decimal(str(round(float(j_score), 2)))
            updated_fields.add('score')
        except Exception:
            pass

    j_scored_by = j_data.get('scored_by') or j_data.get('members')
    if j_scored_by and not anime.scored_by:
        try:
            anime.scored_by = int(j_scored_by)
            updated_fields.add('scored_by')
        except (TypeError, ValueError):
            pass

    j_rank = j_data.get('rank')
    if j_rank and not anime.rank:
        try:
            anime.rank = int(j_rank)
            updated_fields.add('rank')
        except (TypeError, ValueError):
            pass

    j_pop = j_data.get('popularity')
    if j_pop and not anime.popularity:
        try:
            anime.popularity = int(j_pop)
            updated_fields.add('popularity')
        except (TypeError, ValueError):
            pass

    # Estudio
    studios = j_data.get('studios') or []
    producers = j_data.get('producers') or []
    studio_name = ''
    if studios and studios[0].get('name'):
        studio_name = clean_html_text(studios[0]['name'])
    elif producers and producers[0].get('name'):
        studio_name = clean_html_text(producers[0]['name'])
    if studio_name and not anime.studio:
        anime.studio = studio_name[:100]
        updated_fields.add('studio')

    # Géneros (genres + themes + demographics)
    if not anime.genres:
        collected = []
        seen = set()
        for key in ('genres', 'explicit_genres', 'themes', 'demographics'):
            for g in j_data.get(key) or []:
                name = clean_html_text(g.get('name'))
                if name and name.lower() not in seen:
                    seen.add(name.lower())
                    collected.append(name)
        if collected:
            anime.genres = collected
            updated_fields.add('genres')

    if updated_fields:
        anime.save(update_fields=list(updated_fields))
        return True
    return False
