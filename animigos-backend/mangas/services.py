"""
Servicio híbrido de catálogo y fichas de Manga (AniList GraphQL + respaldo Jikan + persistencia local).

Arquitectura:
1. Consulta paginada y filtrada a AniList GraphQL con caché intermedia en memoria/Redis.
2. Cada lote recibido se sincroniza de forma persistente (upsert) en la tabla `Manga` (PostgreSQL / SQLite)
   sin sobrescribir los campos enriquecidos de detalle (`characters_data`, `relations_data`, `synopsis_es`)
   si ya estaban cacheados.
3. Si la fuente externa no responde o limita tráfico, conmuta automáticamente al catálogo local en BD.
4. Al consultar la ficha individual de una obra, descarga autores, personajes, adaptaciones al anime,
   franquicia relacionada y enlaces oficiales de lectura, persistiendo todo en BD para lecturas futuras instantáneas.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import logging
import urllib.error
import urllib.request
from decimal import Decimal
from django.core.cache import cache
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from core.services.fuentes_externas import (
    ANILIST_URL,
    USER_AGENT,
    RELATION_TYPE_NAMES,
    FORMAT_NAMES,
    CHARACTER_ROLE_NAMES,
    _post_json,
    _clean_character_description,
    _translate_description_es,
    _translate_staff_role,
)
from .models import Manga

logger = logging.getLogger(__name__)

MANGA_FORMAT_LABELS = {
    'MANGA': 'Manga',
    'MANHWA': 'Manhwa',
    'MANHUA': 'Manhua',
    'NOVEL': 'Novela Ligera',
    'ONE_SHOT': 'One-Shot',
    'PORNHWA': 'Pornhwa (+18)',
}

MANGA_STATUS_LABELS = {
    'RELEASING': 'En publicación',
    'FINISHED': 'Finalizado',
    'HIATUS': 'En pausa',
    'CANCELLED': 'Cancelado',
    'NOT_YET_RELEASED': 'Próximamente',
}

KNOWN_READING_SITES = {
    'Manga Plus': {'color': '#DC2626'},
    'VIZ': {'color': '#EF4444'},
    'WEBTOON': {'color': '#00D564'},
    'Line Webtoon': {'color': '#00D564'},
    'Tapas': {'color': '#FFCC00'},
    'Tappytoon': {'color': '#EC4899'},
    'Lezhin': {'color': '#E11D48'},
    'KakaoPage': {'color': '#FACC15'},
    'Naver Webtoon': {'color': '#00D564'},
    'BookWalker': {'color': '#2563EB'},
    'Kodansha': {'color': '#0EA5E9'},
    'Yen Press': {'color': '#8B5CF6'},
    'J-Novel Club': {'color': '#3B82F6'},
    'Seven Seas Entertainment': {'color': '#0284C7'},
    'Bilibili Comics': {'color': '#00A1D6'},
    'Manta': {'color': '#7C3AED'},
    'Pocket Comics': {'color': '#F97316'},
}

KR_CN_ORIGINS = ('KR', 'CN', 'TW', 'HK')


def resolve_manga_primary_title(
    title_romaji: str | None,
    title_english: str | None,
    title_native: str | None = '',
    country_of_origin: str | None = 'JP',
    synonyms: list | None = None,
) -> str:
    """
    Para Manhwas (KR) y Manhuas (CN/TW/HK), prioriza el título en inglés
    a primera vista porque la romanización coreana o pinyin chino no resulta
    comprensible de inmediato; para Manga/LN japoneses mantiene el estándar romaji.
    """
    romaji = (title_romaji or '').strip()
    english = (title_english or '').strip()
    native = (title_native or '').strip()
    origin = (country_of_origin or 'JP').strip().upper()

    if origin in KR_CN_ORIGINS:
        if english:
            return english[:350]
        if not any('a' <= ch.lower() <= 'z' for ch in romaji):
            for syn in (synonyms or []):
                s = str(syn or '').strip()
                if s and any('a' <= ch.lower() <= 'z' for ch in s):
                    return s[:350]
    return (romaji or english or native or 'Manga')[:350]


MANGA_CATALOG_QUERY = """
query (
  $page: Int,
  $perPage: Int,
  $search: String,
  $genres: [String],
  $tags: [String],
  $formats: [MediaFormat],
  $country: CountryCode,
  $status: MediaStatus,
  $isAdult: Boolean,
  $startGreater: FuzzyDateInt,
  $startLesser: FuzzyDateInt,
  $minScore: Int,
  $maxScore: Int,
  $licensedBy: [String],
  $sort: [MediaSort]
) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      total
      currentPage
      lastPage
      hasNextPage
      perPage
    }
    media(
      type: MANGA,
      isAdult: $isAdult,
      search: $search,
      genre_in: $genres,
      tag_in: $tags,
      format_in: $formats,
      countryOfOrigin: $country,
      status: $status,
      startDate_greater: $startGreater,
      startDate_lesser: $startLesser,
      averageScore_greater: $minScore,
      averageScore_lesser: $maxScore,
      licensedBy_in: $licensedBy,
      sort: $sort
    ) {
      id
      idMal
      isAdult
      format
      countryOfOrigin
      status(version: 2)
      chapters
      volumes
      averageScore
      popularity
      favourites
      trending
      genres
      synonyms
      description(asHtml: false)
      startDate { year month day }
      endDate { year month day }
      title { romaji english native }
      coverImage { extraLarge large medium color }
      bannerImage
      tags {
        name
        category
        rank
        isMediaSpoiler
        isGeneralSpoiler
      }
      staff(sort: [RELEVANCE, ID], perPage: 4) {
        edges {
          role
          node {
            id
            name { full native }
            image { large medium }
          }
        }
      }
      relations {
        edges {
          relationType(version: 2)
          node {
            id
            idMal
            type
          }
        }
      }
    }
  }
}
"""

MANGA_DETAIL_FRAGMENT = """
  id
  idMal
  isAdult
  synonyms
  format
  countryOfOrigin
  status(version: 2)
  chapters
  volumes
  averageScore
  popularity
  favourites
  trending
  genres
  description(asHtml: false)
  startDate { year month day }
  endDate { year month day }
  title { romaji english native }
  coverImage { extraLarge large medium color }
  bannerImage
  tags {
    name
    category
    rank
    isMediaSpoiler
    isGeneralSpoiler
  }
  externalLinks {
    id
    url
    site
    type
    language
    color
    icon
  }
  staff(sort: [RELEVANCE, ID], perPage: 16) {
    edges {
      role
      node {
        id
        name { full native }
        languageV2
        primaryOccupations
        image { large medium }
      }
    }
  }
  characters(sort: [ROLE, RELEVANCE, ID], perPage: 24) {
    edges {
      role
      node {
        id
        name { full native alternative }
        image { large medium }
        description
        favourites
      }
    }
  }
  relations {
    edges {
      relationType(version: 2)
      node {
        id
        idMal
        type
        format
        countryOfOrigin
        status(version: 2)
        seasonYear
        startDate { year }
        averageScore
        title { romaji english native }
        coverImage { extraLarge large medium }
      }
    }
  }
"""

MANGA_DETAIL_BY_ID_QUERY = f"""
query ($id: Int) {{
  Media(id: $id, type: MANGA) {{
    {MANGA_DETAIL_FRAGMENT}
  }}
}}
"""

MANGA_DETAIL_BY_MAL_QUERY = f"""
query ($malId: Int) {{
  Media(idMal: $malId, type: MANGA) {{
    {MANGA_DETAIL_FRAGMENT}
  }}
}}
"""


def _parse_fuzzy_date(date_obj: dict | None) -> tuple[int | None, datetime.date | None]:
    if not date_obj:
        return None, None
    year = date_obj.get('year')
    month = date_obj.get('month') or 1
    day = date_obj.get('day') or 1
    if not year:
        return None, None
    try:
        return int(year), datetime.date(int(year), max(1, min(12, int(month))), max(1, min(28, int(day))))
    except Exception:
        return int(year), None


_NON_AUTHOR_ROLE_TOKENS = (
    'translator',
    'translation',
    'lettering',
    'touch-up',
    'touch up',
    'retouch',
    'editing',
    'editor',
    'proofread',
    'typeset',
    'adaptat',
    'localiz',
    'assistant',
    'production',
    'supervisor',
    'coloring',
    'publisher',
    'book design',
    'cover design',
    'graphic design',
    'producer',
    '(english)',
    '(spanish)',
    '(french)',
    '(german)',
    '(portuguese)',
    '(italian)',
    '(polish)',
    '(chinese)',
    '(korean)',
    '(russian)',
    '(thai)',
    '(vietnamese)',
    '(swedish)',
    '(turkish)',
    '(indonesian)',
    '(arabic)',
    '(dutch)',
    '(czech)',
    '(hungarian)',
)

_CREATOR_ROLE_TOKENS = (
    'story',
    'art',
    'original creator',
    'original plan',
    'author',
    'script',
    'illustrat',
    'character design',
    'storyboard',
    'mangaka',
    'historia',
    'guion',
    'ilustrac',
    'creador original',
    'diseño de personajes',
)


def is_primary_manga_author(entry: dict | None) -> bool:
    """
    Devuelve True solo si la entrada de staff corresponde a un creador real de la obra
    (mangaka, escritor, ilustrador, diseñador de personajes), excluyendo traductores,
    rotuladores (lettering), touch-up, editores, asistentes y personal de localización.
    """
    if not isinstance(entry, dict):
        return False
    name = str(entry.get('name') or '').strip()
    if not name or name.lower() == 'autor':
        return False
    raw_role = str(entry.get('role') or '').strip().lower()
    role_disp = str(entry.get('role_display') or '').strip().lower()
    combined = f"{raw_role} {role_disp}".strip()
    if not combined:
        return True
    if any(tok in combined for tok in _NON_AUTHOR_ROLE_TOKENS):
        return False
    if any(tok in combined for tok in _CREATOR_ROLE_TOKENS):
        return True
    return str(entry.get('category') or '').strip().lower() == 'author'


def _author_role_priority(entry: dict) -> int:
    raw = str(entry.get('role') or '').strip().lower()
    if not is_primary_manga_author(entry):
        return 99
    if 'story' in raw and 'art' in raw:
        return 0
    if raw in ('story', 'original story', 'original creator', 'author') or 'story' in raw:
        return 1
    if raw in ('art', 'illustration') or 'illustrat' in raw or 'art' in raw:
        return 2
    if 'character design' in raw:
        return 3
    return 4


def _translate_manga_author_role(raw_role: str) -> tuple[str, str]:
    if not raw_role:
        return 'Autor / Mangaka', 'author'
    lower = raw_role.lower()
    if any(tok in lower for tok in _NON_AUTHOR_ROLE_TOKENS):
        if 'assist' in lower:
            return 'Asistente', 'other'
        return _translate_staff_role(raw_role)
    if 'story' in lower and 'art' in lower:
        return 'Historia y Arte', 'author'
    if 'story' in lower or 'original creator' in lower or 'script' in lower or 'author' in lower:
        return 'Historia / Guion', 'author'
    if 'art' in lower or 'illustrat' in lower or 'character design' in lower:
        return 'Arte / Ilustración', 'author'
    return _translate_staff_role(raw_role)


def _extract_authors(staff_block: dict | None) -> list[dict]:
    edges = ((staff_block or {}).get('edges')) or []
    by_id: dict[int, dict] = {}
    for edge in edges:
        node = edge.get('node') or {}
        sid = node.get('id')
        if not sid:
            continue
        raw_role = (edge.get('role') or 'Story & Art').strip()
        role_es, cat = _translate_manga_author_role(raw_role)
        names = node.get('name') or {}
        imgs = node.get('image') or {}
        if sid in by_id:
            if role_es not in by_id[sid]['_roles']:
                by_id[sid]['_roles'].append(role_es)
                by_id[sid]['role_display'] = ' · '.join(by_id[sid]['_roles'][:3])
            if cat == 'author' and by_id[sid].get('category') != 'author':
                by_id[sid]['category'] = 'author'
                by_id[sid]['role'] = raw_role
        else:
            by_id[sid] = {
                'id': sid,
                'name': names.get('full') or 'Autor',
                'native_name': names.get('native') or '',
                'image_url': imgs.get('large') or imgs.get('medium') or '',
                'role': raw_role,
                'role_display': role_es,
                'category': cat,
                '_roles': [role_es],
            }
    result = list(by_id.values())
    for item in result:
        item.pop('_roles', None)
    result.sort(key=_author_role_priority)
    return result


def _extract_tags(raw_tags: list | None) -> list[dict]:
    tags: list[dict] = []
    for t in raw_tags or []:
        name = (t.get('name') or '').strip()
        if not name:
            continue
        tags.append({
            'name': name,
            'category': t.get('category') or 'Theme',
            'rank': int(t.get('rank') or 0),
            'spoiler': bool(t.get('isMediaSpoiler') or t.get('isGeneralSpoiler')),
        })
    tags.sort(key=lambda x: -x['rank'])
    return tags


def _extract_characters(chars_block: dict | None) -> list[dict]:
    edges = ((chars_block or {}).get('edges')) or []
    chars: list[dict] = []
    seen: set[int] = set()
    for edge in edges:
        node = edge.get('node') or {}
        cid = node.get('id')
        if not cid or cid in seen:
            continue
        seen.add(cid)
        names = node.get('name') or {}
        imgs = node.get('image') or {}
        role_raw = edge.get('role') or 'SUPPORTING'
        chars.append({
            'id': cid,
            'name': names.get('full') or 'Personaje',
            'native_name': names.get('native') or '',
            'image_url': imgs.get('large') or imgs.get('medium') or '',
            'role': role_raw,
            'role_display': CHARACTER_ROLE_NAMES.get(role_raw, 'Secundario'),
            'favourites': int(node.get('favourites') or 0),
            'description': _clean_character_description(node.get('description') or '')[:900],
        })
    return chars


def _resolve_subtype(fmt: str, origin: str) -> str:
    fmt_u = (fmt or 'MANGA').upper()
    if fmt_u == 'NOVEL':
        return 'NOVEL'
    if fmt_u == 'ONE_SHOT':
        return 'ONE_SHOT'
    orig_u = (origin or 'JP').upper()
    if orig_u == 'KR':
        return 'MANHWA'
    if orig_u in ('CN', 'TW', 'HK'):
        return 'MANHUA'
    return 'MANGA'


def _extract_relations(rels_block: dict | None) -> list[dict]:
    edges = ((rels_block or {}).get('edges')) or []
    if not edges:
        return []

    anime_mal_ids = [
        int(e['node']['idMal'])
        for e in edges
        if (e.get('node') or {}).get('type') == 'ANIME' and (e.get('node') or {}).get('idMal')
    ]
    existing_anime_ids: set[int] = set()
    if anime_mal_ids:
        try:
            from animes.models import Anime
            existing_anime_ids = set(
                Anime.objects.filter(mal_id__in=anime_mal_ids).values_list('mal_id', flat=True)
            )
        except Exception:
            existing_anime_ids = set()

    relation_names = {
        **RELATION_TYPE_NAMES,
        'ADAPTATION': 'Adaptación',
        'SOURCE': 'Obra original',
        'PREQUEL': 'Precuela',
        'SEQUEL': 'Secuela',
        'PARENT': 'Obra principal',
    }
    priority_map = {
        'ADAPTATION': 1,
        'PREQUEL': 2,
        'SEQUEL': 3,
        'SOURCE': 4,
        'PARENT': 5,
        'SIDE_STORY': 6,
        'SPIN_OFF': 7,
        'ALTERNATIVE': 8,
    }

    items: list[dict] = []
    seen: set[tuple[str, int]] = set()
    for edge in edges:
        node = edge.get('node') or {}
        m_type = node.get('type') or 'MANGA'
        if m_type not in ('ANIME', 'MANGA'):
            continue
        al_id = node.get('id')
        mal_id = node.get('idMal')
        if not al_id:
            continue
        key = (m_type, int(al_id))
        if key in seen:
            continue
        seen.add(key)

        r_type = edge.get('relationType') or 'OTHER'
        titles = node.get('title') or {}
        cover = node.get('coverImage') or {}
        fmt = node.get('format') or ('TV' if m_type == 'ANIME' else 'MANGA')
        origin = node.get('countryOfOrigin') or 'JP'
        year = node.get('seasonYear') or ((node.get('startDate') or {}).get('year'))
        avg_score = node.get('averageScore')

        if m_type == 'MANGA':
            subtype = _resolve_subtype(fmt, origin)
            fmt_display = MANGA_FORMAT_LABELS.get(subtype, fmt)
            rel_title = resolve_manga_primary_title(
                titles.get('romaji'),
                titles.get('english'),
                titles.get('native'),
                origin,
            )
        else:
            fmt_display = FORMAT_NAMES.get(fmt, fmt)
            rel_title = titles.get('romaji') or titles.get('english') or titles.get('native') or 'Obra relacionada'

        items.append({
            'relation_type': r_type,
            'relation_type_display': relation_names.get(r_type, r_type.replace('_', ' ').capitalize()),
            'media_type': m_type,
            'anilist_id': int(al_id),
            'mal_id': int(mal_id) if mal_id else None,
            'in_animigos_catalog': bool(mal_id and int(mal_id) in existing_anime_ids) if m_type == 'ANIME' else True,
            'format': fmt,
            'country_of_origin': origin,
            'format_display': fmt_display,
            'title': rel_title,
            'title_english': titles.get('english') or '',
            'image_url': cover.get('extraLarge') or cover.get('large') or cover.get('medium') or '',
            'year': year,
            'status': node.get('status') or '',
            'score': round(float(avg_score) / 10.0, 2) if avg_score else None,
            'priority': priority_map.get(r_type, 99),
        })

    items.sort(key=lambda r: (0 if r['media_type'] == 'ANIME' else 1, r['priority'], r['year'] or 9999))
    return items


def _normalize_reading_language(raw_lang: str | None) -> str | None:
    """Normaliza idioma a 'ES' o 'EN'; descarta cualquier otro idioma."""
    val = (raw_lang or '').strip().lower()
    if val in ('spanish', 'es', 'español', 'es-es', 'es-la', 'es-419'):
        return 'ES'
    if val in ('english', 'en', 'inglés', 'en-us', 'en-gb'):
        return 'EN'
    return None


def _extract_external_links(raw_links: list | None) -> list[dict]:
    links: list[dict] = []
    seen_keys: set[tuple[str, str]] = set()
    for lk in raw_links or []:
        url = (lk.get('url') or '').strip()
        site = (lk.get('site') or '').strip()
        if not url or not site:
            continue
        # Descartar redes sociales genéricas cuando buscamos sitios de lectura/info oficial
        if site.lower() in ('twitter', 'x', 'youtube', 'tiktok', 'facebook', 'instagram'):
            continue
        lang_code = _normalize_reading_language(lk.get('language'))
        if not lang_code:
            continue
        dedupe_key = (site.lower(), lang_code)
        if dedupe_key in seen_keys:
            continue
        seen_keys.add(dedupe_key)
        known = KNOWN_READING_SITES.get(site, {})
        links.append({
            'site': site,
            'url': url,
            'type': lk.get('type') or 'INFO',
            'language': 'Spanish' if lang_code == 'ES' else 'English',
            'lang_code': lang_code,
            'color': lk.get('color') or known.get('color') or '#a855f7',
            'icon': lk.get('icon') or '',
        })
    # Priorizar español primero, luego inglés, y plataformas de lectura sobre INFO
    links.sort(
        key=lambda x: (
            0 if x.get('lang_code') == 'ES' else 1,
            0 if x.get('type') == 'STREAMING' or x['site'] in KNOWN_READING_SITES else 1,
            x['site'],
        )
    )
    return links


def _extract_related_anime_mal_ids(rels_block: dict | None) -> list[int]:
    if not rels_block:
        return []
    seen: list[int] = []
    for edge in (rels_block.get('edges') or []):
        node = edge.get('node') or {}
        if node.get('type') == 'ANIME' and node.get('idMal'):
            mid = int(node['idMal'])
            if mid not in seen:
                seen.append(mid)
    return seen


def _parse_media_node(node: dict, is_detail: bool = False) -> dict:
    titles = node.get('title') or {}
    cover = node.get('coverImage') or {}
    start_year, start_date = _parse_fuzzy_date(node.get('startDate'))
    end_year, end_date = _parse_fuzzy_date(node.get('endDate'))
    avg_score = node.get('averageScore')
    score_dec = Decimal(str(round(float(avg_score) / 10.0, 2))) if avg_score else None
    clean_syn = _clean_character_description(node.get('description') or '')
    is_adult = bool(node.get('isAdult', False))
    genres_list = list(node.get('genres') or [])
    if is_adult:
        content_rating = 'pornographic'
    elif 'Ecchi' in genres_list:
        content_rating = 'suggestive'
    else:
        content_rating = 'safe'

    origin_code = (node.get('countryOfOrigin') or 'JP')[:10]
    raw_romaji = (titles.get('romaji') or '').strip()
    raw_english = (titles.get('english') or '').strip()
    raw_native = (titles.get('native') or '').strip()
    raw_synonyms = [str(s).strip()[:200] for s in (node.get('synonyms') or []) if str(s or '').strip()]

    primary_title = resolve_manga_primary_title(
        raw_romaji,
        raw_english,
        raw_native,
        origin_code,
        raw_synonyms,
    )
    if raw_romaji and raw_romaji.lower() != primary_title.lower():
        if not any(s.lower() == raw_romaji.lower() for s in raw_synonyms):
            raw_synonyms.insert(0, raw_romaji[:200])

    parsed = {
        'anilist_id': int(node['id']),
        'mal_id': int(node['idMal']) if node.get('idMal') else None,
        'title': primary_title[:350],
        'title_english': raw_english[:350],
        'title_native': raw_native[:350],
        'synonyms': raw_synonyms[:12],
        'synopsis': clean_syn,
        'image_url': cover.get('extraLarge') or cover.get('large') or cover.get('medium') or '',
        'banner_url': node.get('bannerImage') or '',
        'cover_color': (cover.get('color') or '')[:20],
        'score': score_dec,
        'popularity': int(node.get('popularity') or 0),
        'favourites': int(node.get('favourites') or 0),
        'trending': int(node.get('trending') or 0),
        'format': (node.get('format') or 'MANGA')[:30],
        'country_of_origin': origin_code,
        'status': (node.get('status') or 'FINISHED')[:40],
        'is_adult': is_adult,
        'content_rating': content_rating,
        'chapters': int(node['chapters']) if node.get('chapters') else None,
        'volumes': int(node['volumes']) if node.get('volumes') else None,
        'start_year': start_year,
        'end_year': end_year,
        'start_date': start_date,
        'end_date': end_date,
        'genres': genres_list,
        'tags_data': _extract_tags(node.get('tags')),
        'authors_data': _extract_authors(node.get('staff')),
        'related_anime_mal_ids': _extract_related_anime_mal_ids(node.get('relations')),
    }

    if is_detail:
        parsed['characters_data'] = _extract_characters(node.get('characters'))
        parsed['relations_data'] = _extract_relations(node.get('relations'))
        parsed['external_links'] = _extract_external_links(node.get('externalLinks'))
        parsed['is_detail_synced'] = True
        parsed['detail_synced_at'] = timezone.now()

    return parsed


def _find_existing_manga(data: dict) -> Manga | None:
    """Resolución determinística multi-ID: anilist_id -> mal_id -> mangadex_id -> mangaupdates_id."""
    if data.get('anilist_id'):
        m = Manga.objects.filter(anilist_id=data['anilist_id']).first()
        if m:
            return m
    if data.get('mal_id'):
        m = Manga.objects.filter(mal_id=data['mal_id']).first()
        if m:
            return m
    if data.get('mangadex_id'):
        m = Manga.objects.filter(mangadex_id=data['mangadex_id']).first()
        if m:
            return m
    if data.get('mangaupdates_id'):
        m = Manga.objects.filter(mangaupdates_id=data['mangaupdates_id']).first()
        if m:
            return m
    return None


def upsert_mangas_batch(parsed_items: list[dict], is_detail: bool = False) -> list[Manga]:
    """
    Inserta o actualiza un lote de mangas en PostgreSQL / SQLite usando resolución
    multi-ID (anilist_id, mal_id, mangadex_id, mangaupdates_id) y preservando
    sinopsis traducidas y datos enriquecidos previamente cacheados.
    """
    if not parsed_items:
        return []

    al_ids = [it['anilist_id'] for it in parsed_items if it.get('anilist_id')]
    mal_ids = [it['mal_id'] for it in parsed_items if it.get('mal_id')]
    existing_by_al = {m.anilist_id: m for m in Manga.objects.filter(anilist_id__in=al_ids)} if al_ids else {}
    existing_by_mal = {m.mal_id: m for m in Manga.objects.filter(mal_id__in=mal_ids)} if mal_ids else {}

    to_create: list[Manga] = []
    to_update: list[Manga] = []
    result_objs: list[Manga] = []
    seen_pks: set[int] = set()

    base_update_fields = [
        'anilist_id', 'mal_id', 'mangadex_id', 'mangaupdates_id',
        'title', 'title_english', 'title_native', 'synonyms', 'synopsis',
        'image_url', 'banner_url', 'cover_color', 'score', 'popularity',
        'favourites', 'trending', 'format', 'country_of_origin', 'status',
        'is_adult', 'content_rating', 'chapters', 'volumes',
        'start_year', 'end_year', 'start_date', 'end_date',
        'genres', 'tags_data', 'authors_data', 'related_anime_mal_ids', 'last_synced_at',
    ]
    detail_extra_fields = [
        'characters_data', 'relations_data', 'external_links',
        'is_detail_synced', 'detail_synced_at', 'synopsis_es',
    ]

    now = timezone.now()
    for data in parsed_items:
        aid = data.get('anilist_id')
        mid = data.get('mal_id')
        obj = (
            (existing_by_al.get(aid) if aid else None)
            or (existing_by_mal.get(mid) if mid else None)
            or _find_existing_manga(data)
        )
        if obj is not None:
            for field in base_update_fields:
                if field == 'last_synced_at':
                    obj.last_synced_at = now
                elif field == 'authors_data' and obj.is_detail_synced and not is_detail:
                    continue
                elif field == 'related_anime_mal_ids' and not data.get(field):
                    continue
                elif field in ('mal_id', 'anilist_id', 'mangadex_id', 'mangaupdates_id'):
                    # Evitar colisiones UNIQUE si otro registro ya posee ese ID externo
                    val = data.get(field)
                    if val and getattr(obj, field) != val:
                        if not Manga.objects.filter(**{field: val}).exclude(pk=obj.pk).exists():
                            setattr(obj, field, val)
                elif field in data and data[field] is not None:
                    setattr(obj, field, data[field])
            if is_detail:
                obj.characters_data = data.get('characters_data', [])
                obj.relations_data = data.get('relations_data', [])
                obj.external_links = data.get('external_links', [])
                obj.is_detail_synced = True
                obj.detail_synced_at = data.get('detail_synced_at', now)
                if data.get('synopsis_es'):
                    obj.synopsis_es = data['synopsis_es']
            if obj.pk not in seen_pks:
                seen_pks.add(obj.pk)
                to_update.append(obj)
            result_objs.append(obj)
        else:
            obj = Manga(**data)
            to_create.append(obj)
            result_objs.append(obj)

    try:
        with transaction.atomic():
            if to_create:
                Manga.objects.bulk_create(to_create, ignore_conflicts=True)
            if to_update:
                fields = base_update_fields + (detail_extra_fields if is_detail else [])
                Manga.objects.bulk_update(to_update, fields)
    except Exception as exc:
        logger.warning("Error parcial persistiendo lote de mangas en BD: %s", exc)

    return result_objs


def _map_formato_filter(formato: str) -> tuple[list[str] | None, str | None]:
    f = (formato or '').strip().upper()
    if not f:
        return None, None
    if f == 'MANGA':
        return ['MANGA'], 'JP'
    if f == 'MANHWA':
        return ['MANGA'], 'KR'
    if f == 'MANHUA':
        return ['MANGA'], 'CN'
    if f == 'NOVEL':
        return ['NOVEL'], None
    if f == 'ONE_SHOT':
        return ['ONE_SHOT'], None
    return [f], None


def _map_ordering_to_anilist(ordering: str, has_search: bool) -> list[str]:
    ord_clean = (ordering or '').strip()
    mapping = {
        '-trending': ['TRENDING_DESC', 'POPULARITY_DESC'],
        '-popularity': ['POPULARITY_DESC', 'SCORE_DESC'],
        '-score': ['SCORE_DESC', 'POPULARITY_DESC'],
        'score': ['SCORE', 'POPULARITY_DESC'],
        '-start_year': ['START_DATE_DESC', 'POPULARITY_DESC'],
        'start_year': ['START_DATE', 'POPULARITY_DESC'],
        'title': ['TITLE_ROMAJI'],
        '-favourites': ['FAVOURITES_DESC', 'POPULARITY_DESC'],
    }
    if ord_clean in mapping:
        return mapping[ord_clean]
    if has_search:
        return ['SEARCH_MATCH', 'POPULARITY_DESC']
    return ['POPULARITY_DESC', 'SCORE_DESC']


ANILIST_OFFICIAL_GENRES_MAP = {
    'action': 'Action',
    'adventure': 'Adventure',
    'comedy': 'Comedy',
    'drama': 'Drama',
    'ecchi': 'Ecchi',
    'fantasy': 'Fantasy',
    'hentai': 'Hentai',
    'horror': 'Horror',
    'mahou shoujo': 'Mahou Shoujo',
    'mecha': 'Mecha',
    'music': 'Music',
    'mystery': 'Mystery',
    'psychological': 'Psychological',
    'romance': 'Romance',
    'sci-fi': 'Sci-Fi',
    'slice of life': 'Slice of Life',
    'sports': 'Sports',
    'supernatural': 'Supernatural',
    'thriller': 'Thriller',
}

READING_PLATFORM_ALIASES = {
    'manga plus': ['Manga Plus', 'MANGA Plus'],
    'webtoon': ['WEBTOON', 'Line Webtoon', 'Naver Webtoon'],
    'tapas': ['Tapas'],
    'tappytoon': ['Tappytoon'],
    'viz': ['VIZ', 'Viz Media'],
    'lezhin': ['Lezhin', 'Lezhin Comics'],
    'bookwalker': ['BookWalker', 'BOOK☆WALKER', 'Book☆Walker'],
    'j-novel club': ['J-Novel Club'],
    'yen press': ['Yen Press'],
    'kodansha': ['Kodansha', 'K MANGA'],
    'bilibili comics': ['Bilibili Comics', 'Bilibili'],
    'manta': ['Manta'],
}


def _extract_combined_taxonomy_terms(params: dict) -> list[str]:
    """Unifica genre, tag y tags (separados por coma) en una lista limpia sin duplicados."""
    combined: list[str] = []
    seen: set[str] = set()
    for key in ('genre', 'tag', 'tags', 'taxonomies'):
        raw_val = params.get(key)
        if not raw_val:
            continue
        for token in str(raw_val).split(','):
            clean = token.strip().strip('[]"\' ')
            if not clean or clean.lower() in ('todos', 'todas', 'todos los géneros', 'todos los generos', 'all'):
                continue
            low = clean.lower()
            if low not in seen:
                seen.add(low)
                combined.append(ANILIST_OFFICIAL_GENRES_MAP.get(low, clean))
    return combined


def _parse_exclude_ids(params: dict) -> set[int]:
    ids: set[int] = set()
    raw = params.get('exclude_ids')
    if raw:
        for tok in str(raw).split(','):
            t = tok.strip()
            if t.isdigit():
                ids.add(int(t))
    user_id = params.get('user_id')
    not_in_list = str(params.get('not_in_my_list') or '').lower() in ('1', 'true', 'yes')
    if not_in_list and user_id:
        try:
            from users.models import UserMangaEntry
            for mid, aid in UserMangaEntry.objects.filter(user_id=user_id).values_list('manga_id', 'manga__anilist_id'):
                if mid:
                    ids.add(int(mid))
                if aid:
                    ids.add(int(aid))
        except Exception:
            pass
    return ids


def _is_sequel_title(title: str, title_en: str = '') -> bool:
    markers = (' 2nd', ' 3rd', ' 4th', 'season 2', 'season 3', 'part 2', 'part 3', 'part ii', 'the final')
    t_low = f"{title or ''} {title_en or ''}".lower()
    return any(mk in t_low for mk in markers)


def query_local_manga_fallback(params: dict) -> tuple[int, list[Manga]]:
    """Consulta filtrada completa sobre SQLite / PostgreSQL (soporta intersección multi-tag, rango de nota, autor y plataformas)."""
    qs = Manga.objects.all()
    q = (params.get('q') or '').strip()
    if q:
        qs = qs.filter(
            Q(title__icontains=q)
            | Q(title_english__icontains=q)
            | Q(title_native__icontains=q)
            | Q(synonyms__icontains=q)
            | Q(authors_data__icontains=q)
        )

    author = (params.get('author') or '').strip()
    if author and author.lower() not in ('todos', 'todos los autores', 'all'):
        qs = qs.filter(authors_data__icontains=author)

    combined_terms = _extract_combined_taxonomy_terms(params)
    for term in combined_terms:
        qs = qs.filter(Q(genres__icontains=term) | Q(tags_data__icontains=term))

    formato = (params.get('formato') or '').strip().upper()
    country_override = (params.get('country') or '').strip().upper()
    include_adult = str(params.get('include_adult', '')).lower() in ('1', 'true', 'yes')
    only_adult = str(params.get('only_adult', '')).lower() in ('1', 'true', 'yes')
    include_novels = str(params.get('include_novels', '')).lower() in ('1', 'true', 'yes')

    if formato == 'PORNHWA':
        qs = qs.filter(format='MANGA', country_of_origin='KR', is_adult=True)
    elif formato == 'NOVEL':
        if only_adult:
            qs = qs.filter(format='NOVEL', is_adult=True)
        elif not include_adult:
            qs = qs.filter(format='NOVEL', is_adult=False)
        else:
            qs = qs.filter(format='NOVEL')
        if country_override == 'CN':
            qs = qs.filter(country_of_origin__in=['CN', 'TW', 'HK'])
        elif country_override in ('JP', 'KR'):
            qs = qs.filter(country_of_origin=country_override)
    else:
        # En modo Manga/Manhwa/Manhua excluimos Novelas Ligeras salvo que el buscador global pida include_novels
        if not include_novels:
            qs = qs.exclude(format='NOVEL')
        if only_adult:
            qs = qs.filter(is_adult=True)
        elif not include_adult:
            qs = qs.filter(is_adult=False)

        if formato == 'MANGA':
            qs = qs.filter(format='MANGA', country_of_origin='JP')
        elif formato == 'MANHWA':
            qs = qs.filter(format='MANGA', country_of_origin='KR')
        elif formato == 'MANHUA':
            qs = qs.filter(format='MANGA', country_of_origin__in=['CN', 'TW', 'HK'])
        elif formato == 'ONE_SHOT':
            qs = qs.filter(format='ONE_SHOT')
        elif country_override == 'CN':
            qs = qs.filter(country_of_origin__in=['CN', 'TW', 'HK'])
        elif country_override in ('JP', 'KR'):
            qs = qs.filter(country_of_origin=country_override)

    status_val = (params.get('status') or '').strip().upper()
    if status_val:
        qs = qs.filter(status=status_val)

    year_val = params.get('year')
    if year_val and str(year_val).isdigit():
        qs = qs.filter(start_year=int(year_val))

    min_score = str(params.get('min_score') or '').strip().replace(',', '.')
    if min_score:
        try:
            qs = qs.filter(score__gte=Decimal(min_score))
        except Exception:
            pass

    max_score = str(params.get('max_score') or '').strip().replace(',', '.')
    if max_score:
        try:
            qs = qs.filter(score__lte=Decimal(max_score))
        except Exception:
            pass

    streaming_raw = (params.get('streaming') or params.get('platform') or '').strip()
    if streaming_raw and streaming_raw.lower() not in ('todas', 'todos', 'all'):
        platforms_q = Q()
        has_plat = False
        for token in streaming_raw.split(','):
            p_clean = token.strip()
            if not p_clean:
                continue
            aliases = READING_PLATFORM_ALIASES.get(p_clean.lower(), [p_clean])
            for alias in aliases:
                platforms_q |= Q(external_links__icontains=alias)
                has_plat = True
        if has_plat:
            qs = qs.filter(platforms_q)

    no_sequels = str(params.get('no_sequels') or '').lower() in ('1', 'true', 'yes')
    if no_sequels:
        qs = qs.exclude(
            Q(relations_data__icontains='"relation_type": "PREQUEL"')
            | Q(relations_data__icontains='"relation_type":"PREQUEL"')
            | Q(title__icontains=' 2nd')
            | Q(title__icontains=' 3rd')
            | Q(title__icontains='Season 2')
            | Q(title__icontains='Season 3')
            | Q(title__icontains='Part 2')
            | Q(title__icontains='Part 3')
            | Q(title_english__icontains='Season 2')
            | Q(title_english__icontains='Part 2')
        )

    not_in_list = str(params.get('not_in_my_list') or '').lower() in ('1', 'true', 'yes')
    user_id = params.get('user_id')
    if not_in_list:
        if user_id:
            qs = qs.exclude(user_entries__user_id=user_id)
        exclude_ids = _parse_exclude_ids(params)
        if exclude_ids:
            qs = qs.exclude(Q(id__in=exclude_ids) | Q(anilist_id__in=exclude_ids))

    from django.db.models import F

    ordering = (params.get('ordering') or 'rank').strip()
    allowed_orderings = {
        'rank': (F('rank_score').desc(nulls_last=True), F('score').desc(nulls_last=True), '-popularity'),
        '-popularity': ('-popularity', F('score').desc(nulls_last=True)),
        '-trending': ('-trending', '-popularity'),
        '-score': (F('score').desc(nulls_last=True), '-popularity'),
        'score': (F('score').asc(nulls_last=True), '-popularity'),
        '-start_year': (F('start_year').desc(nulls_last=True), '-popularity'),
        'start_year': (F('start_year').asc(nulls_last=True), '-popularity'),
        'title': ('title',),
        '-favourites': ('-favourites', '-popularity'),
    }
    qs = qs.order_by(*allowed_orderings.get(ordering, (F('rank_score').desc(nulls_last=True), '-popularity', F('score').desc(nulls_last=True))))

    total = qs.count()
    page = max(1, int(params.get('page') or 1))
    page_size = max(1, min(50, int(params.get('page_size') or 50)))
    offset = (page - 1) * page_size
    return total, list(qs[offset:offset + page_size])


def fetch_and_cache_manga_catalog(params: dict) -> dict:
    """
    Obtiene una página del catálogo de mangas combinando AniList GraphQL + caché + persistencia local.
    Retorna: {'count': int, 'page': int, 'page_size': int, 'has_next': bool, 'results': list[Manga], 'source': str}
    """
    page = max(1, int(params.get('page') or 1))
    page_size = max(1, min(50, int(params.get('page_size') or 50)))
    q = (params.get('q') or '').strip()
    author = (params.get('author') or '').strip()
    combined_terms = _extract_combined_taxonomy_terms(params)
    formato = (params.get('formato') or '').strip().upper()
    country_override = (params.get('country') or '').strip().upper()
    include_adult = str(params.get('include_adult', '')).lower() in ('1', 'true', 'yes')
    only_adult = str(params.get('only_adult', '')).lower() in ('1', 'true', 'yes')
    include_novels = str(params.get('include_novels', '')).lower() in ('1', 'true', 'yes')
    status_val = (params.get('status') or '').strip().upper()
    year_raw = str(params.get('year') or '').strip()
    min_score_raw = str(params.get('min_score') or '').strip().replace(',', '.')
    max_score_raw = str(params.get('max_score') or '').strip().replace(',', '.')
    streaming_raw = (params.get('streaming') or params.get('platform') or '').strip()
    no_sequels = str(params.get('no_sequels') or '').lower() in ('1', 'true', 'yes')
    not_in_list = str(params.get('not_in_my_list') or '').lower() in ('1', 'true', 'yes')
    exclude_ids = _parse_exclude_ids(params) if not_in_list else set()
    ordering = (params.get('ordering') or 'rank').strip()

    # Si se filtra por un autor presente en la taxonomía local, resolver directamente desde nuestra BD
    if author:
        total, local_objs = query_local_manga_fallback(params)
        if total > 0:
            return {
                'count': total,
                'page': page,
                'page_size': page_size,
                'has_next': (page * page_size) < total,
                'results': local_objs,
                'source': 'local_author_filter',
            }

    # Para el Ranking Unificado ('rank') sin búsqueda externa (y sin filtro de plataforma externa no sincronizada),
    # servimos directo desde nuestra base de datos unificada (Manga JP + Manhwa KR + Manhua CN).
    if ordering == 'rank' and not q and not streaming_raw and Manga.objects.filter(rank__isnull=False).exists():
        total, local_objs = query_local_manga_fallback({**params, 'ordering': 'rank'})
        if total > 0:
            return {
                'count': total,
                'page': page,
                'page_size': page_size,
                'has_next': (page * page_size) < total,
                'results': local_objs,
                'source': 'unified_ranking',
            }

    key_payload = json.dumps(
        {
            'p': page,
            'ps': page_size,
            'q': q.lower(),
            'au': author.lower(),
            'terms': combined_terms,
            'f': formato,
            'co': country_override,
            'ia': include_adult,
            'oa': only_adult,
            'in': include_novels,
            'st': status_val,
            'y': year_raw,
            'ms': min_score_raw,
            'xs': max_score_raw,
            'pl': streaming_raw.lower(),
            'ns': no_sequels,
            'ex': sorted(list(exclude_ids))[:60] if not_in_list else [],
            'o': ordering,
        },
        sort_keys=True,
    )
    cache_key = f"manga_cat_v3_{hashlib.md5(key_payload.encode('utf-8')).hexdigest()}"
    cached_meta = cache.get(cache_key)
    if cached_meta:
        ids = cached_meta.get('ids') or []
        by_id = {m.id: m for m in Manga.objects.filter(id__in=ids)}
        ordered = [by_id[i] for i in ids if i in by_id]
        if len(ordered) == len(ids) and len(ids) > 0:
            return {
                'count': cached_meta['count'],
                'page': page,
                'page_size': page_size,
                'has_next': cached_meta['has_next'],
                'results': ordered,
                'source': 'cache',
            }

    formats_var, country_var = _map_formato_filter('MANHWA' if formato == 'PORNHWA' else formato)
    if not formato and not formats_var:
        # Excluir Novelas Ligeras por defecto, salvo que el buscador global solicite include_novels
        formats_var = ['MANGA', 'ONE_SHOT', 'NOVEL'] if include_novels else ['MANGA', 'ONE_SHOT']
    if country_override in ('JP', 'KR', 'CN', 'TW', 'HK') and not country_var:
        country_var = country_override

    genres_var: list[str] = []
    tags_var: list[str] = []
    for term in combined_terms:
        canonical_genre = ANILIST_OFFICIAL_GENRES_MAP.get(term.lower())
        if canonical_genre:
            genres_var.append(canonical_genre)
        else:
            tags_var.append(term)

    licensed_by_var: list[str] = []
    if streaming_raw and streaming_raw.lower() not in ('todas', 'todos', 'all'):
        for tok in streaming_raw.split(','):
            clean_p = tok.strip()
            if clean_p:
                for alias in READING_PLATFORM_ALIASES.get(clean_p.lower(), [clean_p]):
                    if alias not in licensed_by_var:
                        licensed_by_var.append(alias)

    variables: dict = {
        'page': page,
        'perPage': page_size,
        'sort': _map_ordering_to_anilist(ordering, bool(q)),
    }
    if formato == 'PORNHWA' or only_adult:
        variables['isAdult'] = True
    elif not include_adult:
        variables['isAdult'] = False
    if q:
        variables['search'] = q
    elif author:
        variables['search'] = author
    if genres_var:
        variables['genres'] = genres_var
    if tags_var:
        variables['tags'] = tags_var
    if formats_var:
        variables['formats'] = formats_var
    if country_var:
        variables['country'] = country_var
    if licensed_by_var:
        variables['licensedBy'] = licensed_by_var
    if status_val in ('RELEASING', 'FINISHED', 'HIATUS', 'CANCELLED', 'NOT_YET_RELEASED'):
        variables['status'] = status_val
    if year_raw.isdigit():
        yr = int(year_raw)
        variables['startGreater'] = yr * 10000 - 1
        variables['startLesser'] = (yr + 1) * 10000
    if min_score_raw:
        try:
            ms_int = max(0, min(99, int(round(float(min_score_raw) * 10)) - 1))
            if ms_int > 0:
                variables['minScore'] = ms_int
        except ValueError:
            pass
    if max_score_raw:
        try:
            xs_int = max(1, min(101, int(round(float(max_score_raw) * 10)) + 1))
            variables['maxScore'] = xs_int
        except ValueError:
            pass

    try:
        resp = _post_json(ANILIST_URL, {'query': MANGA_CATALOG_QUERY, 'variables': variables})
        page_block = (resp.get('data') or {}).get('Page') or {}
        media_list = page_block.get('media') or []
        page_info = page_block.get('pageInfo') or {}

        parsed_list = [_parse_media_node(node, is_detail=False) for node in media_list if node.get('id')]
        objs = upsert_mangas_batch(parsed_list, is_detail=False)

        if no_sequels:
            objs = [o for o in objs if not _is_sequel_title(o.title, o.title_english)]
        if not_in_list and exclude_ids:
            objs = [o for o in objs if o.id not in exclude_ids and (o.anilist_id not in exclude_ids)]

        total_count = int(page_info.get('total') or len(objs))
        has_next = bool(page_info.get('hasNextPage'))
        cache.set(
            cache_key,
            {
                'ids': [o.id for o in objs if o.id],
                'count': total_count,
                'has_next': has_next,
            },
            timeout=60 * 20,  # 20 minutos de caché por combinación de página/filtros
        )
        return {
            'count': total_count,
            'page': page,
            'page_size': page_size,
            'has_next': has_next,
            'results': objs,
            'source': 'anilist_sync',
        }
    except Exception as exc:
        logger.warning("Fallo consultando AniList Manga Catalog (%s). Activando fallback local BD.", exc)
        total, local_objs = query_local_manga_fallback(params)
        return {
            'count': total,
            'page': page,
            'page_size': page_size,
            'has_next': (page * page_size) < total,
            'results': local_objs,
            'source': 'local_db_fallback',
        }


def _fetch_jikan_manga_fallback(mal_id: int) -> dict | None:
    """Respaldo secundario desde Jikan v4 (MyAnimeList) cuando sólo se conoce el mal_id."""
    url = f"https://api.jikan.moe/v4/manga/{mal_id}/full"
    req = urllib.request.Request(url, headers={'Accept': 'application/json', 'User-Agent': USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode('utf-8'))
        data = payload.get('data')
        if not data:
            return None
        imgs = (data.get('images') or {}).get('jpg') or {}
        score_val = data.get('score')
        published_from = ((data.get('published') or {}).get('prop') or {}).get('from') or {}
        status_map = {
            'Finished': 'FINISHED',
            'Publishing': 'RELEASING',
            'On Hiatus': 'HIATUS',
            'Discontinued': 'CANCELLED',
            'Not yet published': 'NOT_YET_RELEASED',
        }
        authors = [
            {
                'id': int(a.get('mal_id') or 0),
                'name': a.get('name') or 'Autor',
                'native_name': '',
                'image_url': '',
                'role': 'Author',
                'role_display': 'Autor / Arte',
                'category': 'author',
            }
            for a in (data.get('authors') or [])
        ]
        return {
            'anilist_id': None,
            'mal_id': int(mal_id),
            'title': (data.get('title') or 'Manga')[:350],
            'title_english': (data.get('title_english') or '')[:350],
            'title_native': (data.get('title_japanese') or '')[:350],
            'synopsis': (data.get('synopsis') or '').strip(),
            'image_url': imgs.get('large_image_url') or imgs.get('image_url') or '',
            'banner_url': '',
            'cover_color': '',
            'score': Decimal(str(round(float(score_val), 2))) if score_val else None,
            'popularity': int(data.get('members') or 0),
            'favourites': int(data.get('favorites') or 0),
            'trending': 0,
            'format': 'NOVEL' if 'novel' in str(data.get('type') or '').lower() else 'MANGA',
            'country_of_origin': 'KR' if str(data.get('type') or '').lower() == 'manhwa' else 'JP',
            'status': status_map.get(data.get('status') or '', 'FINISHED'),
            'chapters': data.get('chapters'),
            'volumes': data.get('volumes'),
            'start_year': published_from.get('year'),
            'end_year': None,
            'start_date': None,
            'end_date': None,
            'genres': [g['name'] for g in (data.get('genres') or []) if g.get('name')],
            'tags_data': [{'name': th['name'], 'category': 'Theme', 'rank': 75, 'spoiler': False} for th in (data.get('themes') or []) if th.get('name')],
            'authors_data': authors,
            'characters_data': [],
            'relations_data': [],
            'external_links': [{'site': e.get('name') or 'Enlace Oficial', 'url': e.get('url'), 'type': 'INFO', 'language': '', 'color': '#a855f7', 'icon': ''} for e in (data.get('external') or []) if e.get('url')],
            'is_detail_synced': True,
            'detail_synced_at': timezone.now(),
        }
    except Exception:
        return None


def get_or_sync_manga_detail(identifier: int, by_mal: bool = False) -> Manga | None:
    """
    Obtiene la ficha completa de un manga por `id` interno, `anilist_id` (o `mal_id` si `by_mal=True`).
    Si ya está sincronizada en BD con `is_detail_synced=True` y menos de 7 días de antigüedad,
    la devuelve instantáneamente desde PostgreSQL/SQLite.
    """
    if by_mal:
        existing = Manga.objects.filter(mal_id=identifier).first()
    else:
        existing = (
            Manga.objects.filter(anilist_id=identifier).first()
            or Manga.objects.filter(id=identifier).first()
        )
    anilist_lookup_id = existing.anilist_id if (existing and existing.anilist_id) else (None if by_mal else identifier)

    now = timezone.now()
    if (
        existing
        and existing.is_detail_synced
        and existing.detail_synced_at
        and (now - existing.detail_synced_at).days < 7
    ):
        if existing.synopsis and not existing.synopsis_es:
            tr = _translate_description_es(existing.synopsis)
            if tr and tr != existing.synopsis:
                existing.synopsis_es = tr
                existing.save(update_fields=['synopsis_es'])
        return existing

    try:
        if by_mal:
            resp = _post_json(ANILIST_URL, {'query': MANGA_DETAIL_BY_MAL_QUERY, 'variables': {'malId': identifier}})
        elif anilist_lookup_id:
            resp = _post_json(ANILIST_URL, {'query': MANGA_DETAIL_BY_ID_QUERY, 'variables': {'id': anilist_lookup_id}})
        else:
            resp = {}

        media = (resp.get('data') or {}).get('Media')
        if media and media.get('id'):
            parsed = _parse_media_node(media, is_detail=True)
            if existing and existing.synopsis_es:
                parsed['synopsis_es'] = existing.synopsis_es
            elif parsed.get('synopsis'):
                tr = _translate_description_es(parsed['synopsis'])
                if tr:
                    parsed['synopsis_es'] = tr
            objs = upsert_mangas_batch([parsed], is_detail=True)
            return objs[0] if objs else existing
    except Exception as exc:
        logger.warning("No se pudo sincronizar detalle de manga %s desde AniList: %s", identifier, exc)

    if by_mal and not existing:
        jikan_parsed = _fetch_jikan_manga_fallback(identifier)
        if jikan_parsed:
            if jikan_parsed.get('synopsis'):
                jikan_parsed['synopsis_es'] = _translate_description_es(jikan_parsed['synopsis'])
            objs = upsert_mangas_batch([jikan_parsed], is_detail=True)
            return objs[0] if objs else None

    return existing


# =====================================================================
# PIPELINE MULTI-API: MANGADEX (CRUCE DE IDs) + MANGAUPDATES (RELEASES)
# =====================================================================

MANGADEX_API_URL = 'https://api.mangadex.org/manga'
MANGAUPDATES_RELEASES_URL = 'https://api.mangaupdates.com/v1/releases/days'


def _parse_chapter_float(raw: str | None) -> float | None:
    if not raw:
        return None
    cleaned = str(raw).strip().lower().lstrip('c').lstrip('ch.').lstrip('v').strip()
    token = ''
    dot_seen = False
    for ch in cleaned:
        if ch.isdigit():
            token += ch
        elif ch == '.' and not dot_seen and token:
            dot_seen = True
            token += ch
        elif token:
            break
    try:
        return float(token) if token else None
    except ValueError:
        return None


def decode_mangaupdates_id(raw_mu: str | int | None) -> int | None:
    """
    Convierte el código `links.mu` de MangaDex al `series_id` numérico oficial de MangaUpdates.
    Soporta tanto IDs numéricos legados como los nuevos códigos alfanuméricos base-36.
    """
    if raw_mu is None:
        return None
    s = str(raw_mu).strip()
    if not s:
        return None
    if s.isdigit():
        return int(s)
    try:
        return int(s, 36)
    except ValueError:
        return None


def link_mangas_with_mangadex(max_pages: int = 10, delay_seconds: float = 0.35) -> dict:
    """
    Recorre MangaDex `/manga` (100 obras por página, incluyendo safe/suggestive/erotica/pornographic)
    y cruza de forma determinística por `links.al` -> `anilist_id` o `links.mal` -> `mal_id`
    para poblar `mangadex_id`, `mangaupdates_id`, `content_rating` y `latest_chapter`.
    """
    import time
    import uuid
    import requests

    by_al = {
        m.anilist_id: m
        for m in Manga.objects.exclude(anilist_id__isnull=True).only(
            'id', 'anilist_id', 'mal_id', 'mangadex_id', 'mangaupdates_id',
            'content_rating', 'is_adult', 'latest_chapter', 'latest_chapter_num',
        )
    }
    by_mal = {
        m.mal_id: m
        for m in Manga.objects.exclude(mal_id__isnull=True).only(
            'id', 'anilist_id', 'mal_id', 'mangadex_id', 'mangaupdates_id',
            'content_rating', 'is_adult', 'latest_chapter', 'latest_chapter_num',
        )
    }
    used_md_ids = set(Manga.objects.exclude(mangadex_id__isnull=True).values_list('mangadex_id', flat=True))
    used_mu_ids = set(Manga.objects.exclude(mangaupdates_id__isnull=True).values_list('mangaupdates_id', flat=True))

    linked_count = 0
    mu_linked_count = 0
    scanned = 0
    to_update_map: dict[int, Manga] = {}

    for page_idx in range(max_pages):
        params = {
            'limit': 100,
            'offset': page_idx * 100,
            'order[followedCount]': 'desc',
            'contentRating[]': ['safe', 'suggestive', 'erotica', 'pornographic'],
        }
        try:
            resp = requests.get(
                MANGADEX_API_URL,
                params=params,
                headers={'User-Agent': 'Animigos/1.0', 'Accept': 'application/json'},
                timeout=15,
            )
            if resp.status_code != 200:
                break
            items = resp.json().get('data') or []
        except Exception as exc:
            logger.warning("Error consultando MangaDex offset=%s: %s", page_idx * 100, exc)
            break

        if not items:
            break

        for item in items:
            scanned += 1
            attrs = item.get('attributes') or {}
            links = attrs.get('links') or {}
            al_raw = links.get('al')
            mal_raw = links.get('mal')
            mu_raw = links.get('mu')

            target: Manga | None = None
            if al_raw and str(al_raw).isdigit():
                target = by_al.get(int(al_raw))
            if target is None and mal_raw and str(mal_raw).isdigit():
                target = by_mal.get(int(mal_raw))
            if target is None:
                continue

            changed = False
            try:
                md_uuid = uuid.UUID(str(item.get('id')))
                if target.mangadex_id != md_uuid and md_uuid not in used_md_ids:
                    target.mangadex_id = md_uuid
                    used_md_ids.add(md_uuid)
                    linked_count += 1
                    changed = True
            except Exception:
                pass

            mu_id = decode_mangaupdates_id(mu_raw)
            if mu_id and target.mangaupdates_id != mu_id and mu_id not in used_mu_ids:
                target.mangaupdates_id = mu_id
                used_mu_ids.add(mu_id)
                mu_linked_count += 1
                changed = True

            rating = (attrs.get('contentRating') or '').strip().lower()
            if rating in ('safe', 'suggestive', 'erotica', 'pornographic') and target.content_rating != rating:
                target.content_rating = rating
                if rating == 'pornographic':
                    target.is_adult = True
                changed = True

            last_ch = (attrs.get('lastChapter') or '').strip()
            if last_ch:
                num = _parse_chapter_float(last_ch)
                if num is not None and (target.latest_chapter_num is None or num > target.latest_chapter_num):
                    target.latest_chapter = last_ch[:32]
                    target.latest_chapter_num = num
                    changed = True

            if changed:
                to_update_map[target.id] = target

        if delay_seconds > 0:
            time.sleep(delay_seconds)

    if to_update_map:
        with transaction.atomic():
            Manga.objects.bulk_update(
                list(to_update_map.values()),
                ['mangadex_id', 'mangaupdates_id', 'content_rating', 'is_adult', 'latest_chapter', 'latest_chapter_num'],
                batch_size=200,
            )

    return {
        'scanned': scanned,
        'mangadex_linked': linked_count,
        'mangaupdates_linked': mu_linked_count,
        'updated_rows': len(to_update_map),
    }


def sync_mangaupdates_releases(pages: int = 2) -> dict:
    """
    Sincroniza lanzamientos diarios de capítulos desde MangaUpdates `/v1/releases/days`
    cruzando por `mangaupdates_id` para alimentar Calendario y Agenda de Manga/Manhwa/Pornhwa.
    """
    import requests

    by_mu = {
        m.mangaupdates_id: m
        for m in Manga.objects.exclude(mangaupdates_id__isnull=True).only(
            'id', 'mangaupdates_id', 'latest_chapter', 'latest_chapter_num',
            'latest_chapter_at', 'release_weekday',
        )
    }
    if not by_mu:
        return {'releases_seen': 0, 'matched_mangas': 0}

    releases_seen = 0
    to_update_map: dict[int, Manga] = {}

    for page_num in range(1, pages + 1):
        try:
            resp = requests.get(
                MANGAUPDATES_RELEASES_URL,
                params={'page': page_num, 'include_metadata': 'true'},
                headers={'User-Agent': 'Animigos/1.0', 'Accept': 'application/json'},
                timeout=15,
            )
            if resp.status_code != 200:
                break
            results = resp.json().get('results') or []
        except Exception as exc:
            logger.warning("Error consultando MangaUpdates releases page=%s: %s", page_num, exc)
            break

        if not results:
            break

        for entry in results:
            releases_seen += 1
            rec = entry.get('record') or {}
            meta = entry.get('metadata') or {}
            series_info = meta.get('series') or {}
            sid = series_info.get('series_id') or rec.get('series_id')
            if not sid or int(sid) not in by_mu:
                continue

            manga = by_mu[int(sid)]
            chap_str = str(rec.get('chapter') or '').strip()
            chap_num = _parse_chapter_float(chap_str)
            rel_date_str = str(rec.get('release_date') or '').strip()

            rel_dt = None
            if rel_date_str:
                try:
                    d_obj = datetime.date.fromisoformat(rel_date_str[:10])
                    rel_dt = timezone.make_aware(datetime.datetime.combine(d_obj, datetime.time(12, 0)))
                except ValueError:
                    rel_dt = None

            changed = False
            if chap_num is not None and (manga.latest_chapter_num is None or chap_num >= manga.latest_chapter_num):
                manga.latest_chapter = chap_str[:32]
                manga.latest_chapter_num = chap_num
                changed = True
            if rel_dt and (manga.latest_chapter_at is None or rel_dt >= manga.latest_chapter_at):
                manga.latest_chapter_at = rel_dt
                manga.release_weekday = rel_dt.weekday()
                changed = True

            if changed:
                to_update_map[manga.id] = manga

    if to_update_map:
        with transaction.atomic():
            Manga.objects.bulk_update(
                list(to_update_map.values()),
                ['latest_chapter', 'latest_chapter_num', 'latest_chapter_at', 'release_weekday'],
                batch_size=200,
            )

    return {
        'releases_seen': releases_seen,
        'matched_mangas': len(to_update_map),
    }



def recompute_manga_rankings() -> dict:
    """
    Calcula el Ranking Unificado de Animigos combinando Manga (JP), Manhwa (KR) y Manhua (CN)
    mediante puntuación Bayesiana ponderada (estilo IMDb / MAL):

        W = (v / (v + m)) * R + (m / (v + m)) * C + bonus_favoritos

    - R: score de la obra (0..10)
    - v: popularity (lectores)
    - C: media global de score
    - m: umbral de confianza (mediana de popularidad acotada entre 1500 y 6000)
    Las obras +18 reciben su propio rank_score pero no desplazan el ranking general SFW.
    """
    all_mangas = list(
        Manga.objects.only('id', 'score', 'popularity', 'favourites', 'is_adult', 'rank', 'rank_score')
    )
    if not all_mangas:
        return {'ranked_sfw': 0, 'ranked_adult': 0, 'mean_score': 0.0, 'm_threshold': 0}

    manga_sfw = [m for m in all_mangas if not m.is_adult and m.format != 'NOVEL' and m.score is not None]
    novel_sfw = [m for m in all_mangas if not m.is_adult and m.format == 'NOVEL' and m.score is not None]
    adult_scored = [m for m in all_mangas if m.is_adult and m.score is not None]

    def _rank_group(group: list[Manga]) -> tuple[float, float]:
        if not group:
            return 0.0, 0.0
        scores = [float(m.score) for m in group]
        pops = sorted(int(m.popularity or 0) for m in group)
        c_mean = sum(scores) / len(scores)
        median_pop = pops[len(pops) // 2]
        m_thresh = float(max(1500, min(6000, median_pop)))

        scored_rows: list[tuple[float, Manga]] = []
        for m in group:
            r = float(m.score)
            v = float(max(0, int(m.popularity or 0)))
            favs = float(max(0, int(m.favourites or 0)))
            bayes = (v / (v + m_thresh)) * r + (m_thresh / (v + m_thresh)) * c_mean
            fav_ratio = min(1.0, (favs / max(1.0, v)) * 8.0) if v > 0 else 0.0
            final_w = round(bayes + (0.08 * fav_ratio), 4)
            m.rank_score = final_w
            scored_rows.append((final_w, m))

        scored_rows.sort(key=lambda x: (-x[0], -(x[1].popularity or 0), x[1].id))
        for idx, (_, m) in enumerate(scored_rows, start=1):
            m.rank = idx
        return round(c_mean, 3), m_thresh

    c_sfw, m_sfw = _rank_group(manga_sfw)
    _rank_group(novel_sfw)
    _rank_group(adult_scored)

    unscored = [m for m in all_mangas if m.score is None]
    for m in unscored:
        m.rank = None
        m.rank_score = None

    with transaction.atomic():
        Manga.objects.bulk_update(all_mangas, ['rank', 'rank_score'], batch_size=300)

    return {
        'ranked_manga': len(manga_sfw),
        'ranked_novels': len(novel_sfw),
        'ranked_adult': len(adult_scored),
        'mean_score': c_sfw,
        'm_threshold': int(m_sfw),
    }


def fetch_anilist_catalog_page_safe(
    *,
    formato: str,
    page: int,
    per_page: int = 50,
    ordering: str = '-popularity',
    max_retries: int = 6,
) -> dict:
    """
    Consulta una página de AniList GraphQL con control estricto de Rate Limit:
    - Lee `X-RateLimit-Remaining` y `X-RateLimit-Reset` para frenar ANTES de recibir 429.
    - Si recibe HTTP 429, respeta exactamente `Retry-After` (+2s de margen).
    - Ante errores de red/5xx aplica backoff exponencial.
    - Persiste inmediatamente el lote en BD mediante `upsert_mangas_from_anilist`.
    """
    import time

    fmt_upper = (formato or '').strip().upper()
    formats_var, country_var = _map_formato_filter('MANHWA' if fmt_upper == 'PORNHWA' else fmt_upper)
    variables: dict = {
        'page': max(1, int(page)),
        'perPage': max(1, min(50, int(per_page))),
        'sort': _map_ordering_to_anilist(ordering, False),
        'isAdult': True if fmt_upper == 'PORNHWA' else False,
    }
    if formats_var:
        variables['formats'] = formats_var
    if country_var:
        variables['country'] = country_var

    body_bytes = json.dumps({'query': MANGA_CATALOG_QUERY, 'variables': variables}).encode('utf-8')
    headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': USER_AGENT,
    }

    last_err = None
    for attempt in range(1, max_retries + 1):
        req = urllib.request.Request(ANILIST_URL, data=body_bytes, headers=headers, method='POST')
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                rem_raw = resp.headers.get('X-RateLimit-Remaining')
                lim_raw = resp.headers.get('X-RateLimit-Limit')
                reset_raw = resp.headers.get('X-RateLimit-Reset')
                payload = json.loads(resp.read().decode('utf-8'))

                page_obj = ((payload.get('data') or {}).get('Page')) or {}
                page_info = page_obj.get('pageInfo') or {}
                media_list = page_obj.get('media') or []
                parsed_list = [_parse_media_node(node, is_detail=False) for node in media_list if node.get('id')]
                saved_objs = upsert_mangas_batch(parsed_list, is_detail=False) if parsed_list else []

                remaining = int(rem_raw) if rem_raw and rem_raw.isdigit() else None
                limit = int(lim_raw) if lim_raw and lim_raw.isdigit() else None
                reset_ts = int(reset_raw) if reset_raw and reset_raw.isdigit() else None

                # Pausa preventiva si estamos cerca del límite
                if remaining is not None and remaining <= 3:
                    now_ts = int(time.time())
                    wait_s = max(6, (reset_ts - now_ts + 2) if reset_ts and reset_ts > now_ts else 15)
                    time.sleep(min(wait_s, 65))

                return {
                    'ok': True,
                    'count': len(saved_objs),
                    'has_next': bool(page_info.get('hasNextPage', False)),
                    'last_page': page_info.get('lastPage'),
                    'remaining': remaining,
                    'limit': limit,
                }
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code == 400:
                logger.info("AniList HTTP 400 en pág %s (%s): límite de paginación alcanzado.", page, fmt_upper)
                return {
                    'ok': True,
                    'count': 0,
                    'has_next': False,
                    'last_page': page - 1,
                    'remaining': None,
                    'limit': None,
                }
            if exc.code == 429:
                retry_hdr = exc.headers.get('Retry-After') if exc.headers else None
                wait_s = int(retry_hdr) + 3 if retry_hdr and retry_hdr.isdigit() else 63
                logger.warning("AniList HTTP 429 (pág %s %s): esperando %ss...", page, fmt_upper, wait_s)
                time.sleep(min(wait_s, 120))
                continue
            if exc.code in (500, 502, 503, 504):
                wait_s = min(60, 5 * attempt)
                logger.warning("AniList HTTP %s (intento %s): esperando %ss...", exc.code, attempt, wait_s)
                time.sleep(wait_s)
                continue
            raise
        except Exception as exc:
            last_err = exc
            wait_s = min(45, 5 * attempt)
            logger.warning("Error red AniList (intento %s): %s. Esperando %ss...", attempt, exc, wait_s)
            time.sleep(wait_s)

    return {
        'ok': False,
        'count': 0,
        'has_next': True,
        'error': str(last_err),
        'remaining': None,
        'limit': None,
    }


MANGA_RECOMMENDATIONS_QUERY = """
query ($id: Int) {
  Media(id: $id, type: MANGA) {
    recommendations(sort: [RATING_DESC], perPage: 16) {
      nodes {
        rating
        mediaRecommendation {
          id
          idMal
          isAdult
          format
          countryOfOrigin
          status(version: 2)
          chapters
          volumes
          averageScore
          popularity
          startDate { year }
          title { romaji english }
          coverImage { extraLarge large medium }
        }
      }
    }
  }
}
"""


def get_similar_mangas(manga: Manga, limit: int = 12, force_refresh: bool = False) -> list[dict]:
    """
    Obtiene recomendaciones de obras similares (Manga, Manhwa, Manhua o Novelas Ligeras)
    con estrategia DB-first (`manga.recommendations_data`):
    1. Si ya están persistidas en BD, responde en <2ms sin depender de internet.
    2. Si no, consulta AniList Recommendations API + respaldo de similitud local y guarda en BD.
    """
    if not force_refresh and isinstance(manga.recommendations_data, list) and len(manga.recommendations_data) > 0:
        return manga.recommendations_data[:limit]

    cache_key = f'animigos:manga_recs:v1:{manga.id}:{limit}'
    if not force_refresh:
        cached = cache.get(cache_key)
        if cached is not None:
            return cached

    is_novel = manga.format == 'NOVEL'
    allow_adult = bool(manga.is_adult)
    results: list[dict] = []
    seen_al: set[int] = set()
    if manga.anilist_id:
        seen_al.add(int(manga.anilist_id))

    # 1. Fuente primaria: AniList Recommendations API
    if manga.anilist_id:
        try:
            payload = _post_json(
                ANILIST_URL,
                {'query': MANGA_RECOMMENDATIONS_QUERY, 'variables': {'id': int(manga.anilist_id)}},
            )
            nodes = (
                (((payload.get('data') or {}).get('Media') or {}).get('recommendations') or {}).get('nodes')
                or []
            )
            for node in nodes:
                rec = node.get('mediaRecommendation') or {}
                rec_id = rec.get('id')
                if not rec_id or rec_id in seen_al:
                    continue
                if rec.get('isAdult') and not allow_adult:
                    continue
                fmt = (rec.get('format') or 'MANGA').upper()
                country = (rec.get('countryOfOrigin') or 'JP').upper()
                rec_is_novel = fmt == 'NOVEL'
                if is_novel and not rec_is_novel:
                    continue
                if not is_novel and rec_is_novel:
                    continue

                seen_al.add(int(rec_id))
                titles = rec.get('title') or {}
                cover = rec.get('coverImage') or {}
                raw_score = rec.get('averageScore')
                if rec_is_novel:
                    fmt_label = 'Novela Ligera'
                elif country == 'KR':
                    fmt_label = 'Pornhwa (+18)' if rec.get('isAdult') else 'Manhwa'
                elif country in ('CN', 'TW', 'HK'):
                    fmt_label = 'Manhua'
                else:
                    fmt_label = 'One-Shot' if fmt == 'ONE_SHOT' else 'Manga'

                results.append({
                    'anilist_id': int(rec_id),
                    'mal_id': rec.get('idMal'),
                    'title': resolve_manga_primary_title(
                        titles.get('romaji'),
                        titles.get('english'),
                        '',
                        country,
                    ),
                    'title_english': titles.get('english') or '',
                    'country_of_origin': country,
                    'image_url': cover.get('extraLarge') or cover.get('large') or cover.get('medium') or '',
                    'score': round(raw_score / 10.0, 2) if raw_score else None,
                    'format': fmt,
                    'subtype_display': fmt_label,
                    'is_novel': rec_is_novel,
                    'start_year': (rec.get('startDate') or {}).get('year'),
                    'strength': max(1, int(node.get('rating') or 1)),
                    'source': 'anilist',
                })
                if len(results) >= limit:
                    break
        except Exception as exc:
            logger.warning("Error consultando recomendaciones AniList para manga %s: %s", manga.id, exc)

    # 2. Respaldo / complemento por similitud local (géneros + tags en nuestra BD de 17k+ obras)
    if len(results) < limit:
        my_genres = {str(g).lower() for g in (manga.genres or [])}
        my_tags = {
            str(t.get('name', '')).lower(): int(t.get('rank') or 60)
            for t in (manga.tags_data or [])
            if isinstance(t, dict) and t.get('name')
        }
        qs = Manga.objects.exclude(id=manga.id)
        if is_novel:
            qs = qs.filter(format='NOVEL')
        else:
            qs = qs.exclude(format='NOVEL')
        if not allow_adult:
            qs = qs.filter(is_adult=False)

        candidates = list(qs.order_by('-popularity', '-score')[:400])
        scored: list[tuple[float, Manga]] = []
        for cand in candidates:
            if cand.anilist_id and int(cand.anilist_id) in seen_al:
                continue
            c_genres = {str(g).lower() for g in (cand.genres or [])}
            c_tags = {
                str(t.get('name', '')).lower()
                for t in (cand.tags_data or [])
                if isinstance(t, dict) and t.get('name')
            }
            g_overlap = len(my_genres & c_genres)
            t_overlap = sum(my_tags[t] / 100.0 for t in (set(my_tags.keys()) & c_tags))
            if g_overlap == 0 and t_overlap == 0:
                continue
            sim = (g_overlap * 14.0) + (t_overlap * 18.0) + (float(cand.score or 7.0) * 2.0)
            if cand.country_of_origin == manga.country_of_origin:
                sim += 4.0
            scored.append((sim, cand))

        scored.sort(key=lambda x: -x[0])
        for sim, cand in scored[: limit - len(results)]:
            if cand.anilist_id:
                seen_al.add(int(cand.anilist_id))
            results.append({
                'anilist_id': cand.anilist_id or cand.id,
                'mal_id': cand.mal_id,
                'title': resolve_manga_primary_title(
                    cand.title,
                    cand.title_english,
                    cand.title_native,
                    cand.country_of_origin,
                    cand.synonyms,
                ),
                'title_english': cand.title_english or '',
                'country_of_origin': cand.country_of_origin,
                'image_url': cand.image_url,
                'score': float(cand.score) if cand.score is not None else None,
                'format': cand.format,
                'subtype_display': MANGA_FORMAT_LABELS.get(cand.media_subtype, cand.media_subtype),
                'is_novel': cand.format == 'NOVEL',
                'start_year': cand.start_year,
                'strength': None,
                'match_percent': min(98, max(65, int(round(sim)))),
                'source': 'local_similarity',
            })

    if results:
        try:
            manga.recommendations_data = results
            manga.save(update_fields=['recommendations_data'])
        except Exception:
            pass
    cache.set(cache_key, results, timeout=60 * 60 * 24)
    return results
