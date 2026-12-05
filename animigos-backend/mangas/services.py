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

MANGA_CATALOG_QUERY = """
query (
  $page: Int,
  $perPage: Int,
  $search: String,
  $genre: String,
  $tag: String,
  $formats: [MediaFormat],
  $country: CountryCode,
  $status: MediaStatus,
  $startGreater: FuzzyDateInt,
  $startLesser: FuzzyDateInt,
  $minScore: Int,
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
      isAdult: false,
      search: $search,
      genre: $genre,
      tag: $tag,
      format_in: $formats,
      countryOfOrigin: $country,
      status: $status,
      startDate_greater: $startGreater,
      startDate_lesser: $startLesser,
      averageScore_greater: $minScore,
      sort: $sort
    ) {
      id
      idMal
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
    }
  }
}
"""

MANGA_DETAIL_FRAGMENT = """
  id
  idMal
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


def _translate_manga_author_role(raw_role: str) -> tuple[str, str]:
    if not raw_role:
        return 'Autor / Mangaka', 'author'
    lower = raw_role.lower()
    if 'story' in lower and 'art' in lower:
        return 'Historia y Arte', 'author'
    if 'story' in lower or 'original creator' in lower or 'script' in lower or 'author' in lower:
        return 'Historia / Guion', 'author'
    if 'art' in lower or 'illustrat' in lower or 'character design' in lower:
        return 'Arte / Ilustración', 'author'
    if 'assist' in lower:
        return 'Asistente', 'other'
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
        else:
            fmt_display = FORMAT_NAMES.get(fmt, fmt)

        items.append({
            'relation_type': r_type,
            'relation_type_display': relation_names.get(r_type, r_type.replace('_', ' ').capitalize()),
            'media_type': m_type,
            'anilist_id': int(al_id),
            'mal_id': int(mal_id) if mal_id else None,
            'in_animigos_catalog': bool(mal_id and int(mal_id) in existing_anime_ids) if m_type == 'ANIME' else True,
            'format': fmt,
            'format_display': fmt_display,
            'title': titles.get('romaji') or titles.get('english') or titles.get('native') or 'Obra relacionada',
            'title_english': titles.get('english') or '',
            'image_url': cover.get('extraLarge') or cover.get('large') or cover.get('medium') or '',
            'year': year,
            'status': node.get('status') or '',
            'score': round(float(avg_score) / 10.0, 2) if avg_score else None,
            'priority': priority_map.get(r_type, 99),
        })

    items.sort(key=lambda r: (0 if r['media_type'] == 'ANIME' else 1, r['priority'], r['year'] or 9999))
    return items


def _extract_external_links(raw_links: list | None) -> list[dict]:
    links: list[dict] = []
    seen_urls: set[str] = set()
    for lk in raw_links or []:
        url = (lk.get('url') or '').strip()
        site = (lk.get('site') or '').strip()
        if not url or not site or url in seen_urls:
            continue
        # Descartar redes sociales genéricas cuando buscamos sitios de lectura/info oficial
        if site.lower() in ('twitter', 'x', 'youtube', 'tiktok', 'facebook', 'instagram'):
            continue
        seen_urls.add(url)
        known = KNOWN_READING_SITES.get(site, {})
        links.append({
            'site': site,
            'url': url,
            'type': lk.get('type') or 'INFO',
            'language': lk.get('language') or '',
            'color': lk.get('color') or known.get('color') or '#a855f7',
            'icon': lk.get('icon') or '',
        })
    # Priorizar plataformas de lectura (STREAMING) sobre INFO
    links.sort(key=lambda x: (0 if x.get('type') == 'STREAMING' or x['site'] in KNOWN_READING_SITES else 1, x['site']))
    return links


def _parse_media_node(node: dict, is_detail: bool = False) -> dict:
    titles = node.get('title') or {}
    cover = node.get('coverImage') or {}
    start_year, start_date = _parse_fuzzy_date(node.get('startDate'))
    end_year, end_date = _parse_fuzzy_date(node.get('endDate'))
    avg_score = node.get('averageScore')
    score_dec = Decimal(str(round(float(avg_score) / 10.0, 2))) if avg_score else None
    clean_syn = _clean_character_description(node.get('description') or '')

    parsed = {
        'anilist_id': int(node['id']),
        'mal_id': int(node['idMal']) if node.get('idMal') else None,
        'title': (titles.get('romaji') or titles.get('english') or titles.get('native') or 'Manga')[:350],
        'title_english': (titles.get('english') or '')[:350],
        'title_native': (titles.get('native') or '')[:350],
        'synopsis': clean_syn,
        'image_url': cover.get('extraLarge') or cover.get('large') or cover.get('medium') or '',
        'banner_url': node.get('bannerImage') or '',
        'cover_color': (cover.get('color') or '')[:20],
        'score': score_dec,
        'popularity': int(node.get('popularity') or 0),
        'favourites': int(node.get('favourites') or 0),
        'trending': int(node.get('trending') or 0),
        'format': (node.get('format') or 'MANGA')[:30],
        'country_of_origin': (node.get('countryOfOrigin') or 'JP')[:10],
        'status': (node.get('status') or 'FINISHED')[:40],
        'chapters': int(node['chapters']) if node.get('chapters') else None,
        'volumes': int(node['volumes']) if node.get('volumes') else None,
        'start_year': start_year,
        'end_year': end_year,
        'start_date': start_date,
        'end_date': end_date,
        'genres': list(node.get('genres') or []),
        'tags_data': _extract_tags(node.get('tags')),
        'authors_data': _extract_authors(node.get('staff')),
    }

    if is_detail:
        parsed['characters_data'] = _extract_characters(node.get('characters'))
        parsed['relations_data'] = _extract_relations(node.get('relations'))
        parsed['external_links'] = _extract_external_links(node.get('externalLinks'))
        parsed['is_detail_synced'] = True
        parsed['detail_synced_at'] = timezone.now()

    return parsed


def upsert_mangas_batch(parsed_items: list[dict], is_detail: bool = False) -> list[Manga]:
    """
    Inserta o actualiza un lote de mangas en PostgreSQL / SQLite preservando
    sinopsis traducidas y datos enriquecidos previamente cacheados.
    """
    if not parsed_items:
        return []

    ids = [it['anilist_id'] for it in parsed_items]
    existing_map = {m.anilist_id: m for m in Manga.objects.filter(anilist_id__in=ids)}

    to_create: list[Manga] = []
    to_update: list[Manga] = []
    result_objs: list[Manga] = []

    base_update_fields = [
        'mal_id', 'title', 'title_english', 'title_native', 'synopsis',
        'image_url', 'banner_url', 'cover_color', 'score', 'popularity',
        'favourites', 'trending', 'format', 'country_of_origin', 'status',
        'chapters', 'volumes', 'start_year', 'end_year', 'start_date', 'end_date',
        'genres', 'tags_data', 'authors_data', 'last_synced_at',
    ]
    detail_extra_fields = [
        'characters_data', 'relations_data', 'external_links',
        'is_detail_synced', 'detail_synced_at', 'synopsis_es',
    ]

    now = timezone.now()
    for data in parsed_items:
        aid = data['anilist_id']
        if aid in existing_map:
            obj = existing_map[aid]
            for field in base_update_fields:
                if field == 'last_synced_at':
                    obj.last_synced_at = now
                elif field == 'authors_data' and obj.is_detail_synced and not is_detail:
                    # Conservar el listado completo de autores si ya tenía ficha completa
                    continue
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


def query_local_manga_fallback(params: dict) -> tuple[int, list[Manga]]:
    """Fallback resiliente sobre SQLite / PostgreSQL cuando AniList no está disponible."""
    qs = Manga.objects.all()
    q = (params.get('q') or '').strip()
    if q:
        qs = qs.filter(
            Q(title__icontains=q)
            | Q(title_english__icontains=q)
            | Q(title_native__icontains=q)
        )

    genre = (params.get('genre') or '').strip()
    if genre:
        qs = qs.filter(genres__icontains=genre)

    tag = (params.get('tag') or '').strip()
    if tag:
        qs = qs.filter(tags_data__icontains=tag)

    formato = (params.get('formato') or '').strip().upper()
    if formato == 'MANGA':
        qs = qs.filter(format='MANGA', country_of_origin='JP')
    elif formato == 'MANHWA':
        qs = qs.filter(format='MANGA', country_of_origin='KR')
    elif formato == 'MANHUA':
        qs = qs.filter(format='MANGA', country_of_origin__in=['CN', 'TW', 'HK'])
    elif formato in ('NOVEL', 'ONE_SHOT'):
        qs = qs.filter(format=formato)

    status_val = (params.get('status') or '').strip().upper()
    if status_val:
        qs = qs.filter(status=status_val)

    year_val = params.get('year')
    if year_val and str(year_val).isdigit():
        qs = qs.filter(start_year=int(year_val))

    min_score = params.get('min_score')
    if min_score not in (None, ''):
        try:
            qs = qs.filter(score__gte=Decimal(str(min_score)))
        except Exception:
            pass

    ordering = (params.get('ordering') or '-popularity').strip()
    allowed_orderings = {
        '-popularity': ('-popularity', '-score'),
        '-trending': ('-trending', '-popularity'),
        '-score': ('-score', '-popularity'),
        'score': ('score', '-popularity'),
        '-start_year': ('-start_year', '-popularity'),
        'start_year': ('start_year', '-popularity'),
        'title': ('title',),
        '-favourites': ('-favourites', '-popularity'),
    }
    qs = qs.order_by(*allowed_orderings.get(ordering, ('-popularity', '-score')))

    total = qs.count()
    page = max(1, int(params.get('page') or 1))
    page_size = max(1, min(50, int(params.get('page_size') or 24)))
    offset = (page - 1) * page_size
    return total, list(qs[offset:offset + page_size])


def fetch_and_cache_manga_catalog(params: dict) -> dict:
    """
    Obtiene una página del catálogo de mangas combinando AniList GraphQL + caché + persistencia local.
    Retorna: {'count': int, 'page': int, 'page_size': int, 'has_next': bool, 'results': list[Manga], 'source': str}
    """
    page = max(1, int(params.get('page') or 1))
    page_size = max(1, min(50, int(params.get('page_size') or 24)))
    q = (params.get('q') or '').strip()
    genre = (params.get('genre') or '').strip()
    tag = (params.get('tag') or '').strip()
    formato = (params.get('formato') or '').strip().upper()
    status_val = (params.get('status') or '').strip().upper()
    year_raw = str(params.get('year') or '').strip()
    min_score_raw = str(params.get('min_score') or '').strip()
    ordering = (params.get('ordering') or '').strip()

    key_payload = json.dumps(
        {
            'p': page,
            'ps': page_size,
            'q': q.lower(),
            'g': genre,
            't': tag,
            'f': formato,
            'st': status_val,
            'y': year_raw,
            'ms': min_score_raw,
            'o': ordering,
        },
        sort_keys=True,
    )
    cache_key = f"manga_cat_v1_{hashlib.md5(key_payload.encode('utf-8')).hexdigest()}"
    cached_meta = cache.get(cache_key)
    if cached_meta:
        ids = cached_meta.get('ids') or []
        by_id = {m.anilist_id: m for m in Manga.objects.filter(anilist_id__in=ids)}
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

    formats_var, country_var = _map_formato_filter(formato)
    variables: dict = {
        'page': page,
        'perPage': page_size,
        'sort': _map_ordering_to_anilist(ordering, bool(q)),
    }
    if q:
        variables['search'] = q
    if genre:
        variables['genre'] = genre
    if tag:
        variables['tag'] = tag
    if formats_var:
        variables['formats'] = formats_var
    if country_var:
        variables['country'] = country_var
    if status_val in ('RELEASING', 'FINISHED', 'HIATUS', 'CANCELLED', 'NOT_YET_RELEASED'):
        variables['status'] = status_val
    if year_raw.isdigit():
        yr = int(year_raw)
        variables['startGreater'] = yr * 10000 - 1
        variables['startLesser'] = (yr + 1) * 10000
    if min_score_raw:
        try:
            ms_int = max(0, min(99, int(float(min_score_raw) * 10) - 1))
            if ms_int > 0:
                variables['minScore'] = ms_int
        except ValueError:
            pass

    try:
        resp = _post_json(ANILIST_URL, {'query': MANGA_CATALOG_QUERY, 'variables': variables})
        page_block = (resp.get('data') or {}).get('Page') or {}
        media_list = page_block.get('media') or []
        page_info = page_block.get('pageInfo') or {}

        parsed_list = [_parse_media_node(node, is_detail=False) for node in media_list if node.get('id')]
        objs = upsert_mangas_batch(parsed_list, is_detail=False)

        total_count = int(page_info.get('total') or len(objs))
        has_next = bool(page_info.get('hasNextPage'))
        cache.set(
            cache_key,
            {
                'ids': [o.anilist_id for o in objs],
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
            'anilist_id': -abs(int(mal_id)),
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
    Obtiene la ficha completa de un manga por `anilist_id` (o `mal_id` si `by_mal=True`).
    Si ya está sincronizada en BD con `is_detail_synced=True` y menos de 7 días de antigüedad,
    la devuelve instantáneamente desde PostgreSQL/SQLite.
    """
    existing = (
        Manga.objects.filter(mal_id=identifier).first()
        if by_mal
        else Manga.objects.filter(anilist_id=identifier).first()
    )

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
        else:
            resp = _post_json(ANILIST_URL, {'query': MANGA_DETAIL_BY_ID_QUERY, 'variables': {'id': identifier}})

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


def search_staff_hybrid(query: str, limit: int = 5) -> list[dict]:
    """
    Búsqueda híbrida de Mangakas, Directores, Seiyuus y Staff para el buscador global Ctrl+K:
    1. Consulta AniList GraphQL (Page.staff ordenada por favoritos) con caché corta.
    2. Si AniList falla o está sin conexión, extrae coincidencias de `Manga.authors_data`
       y `Anime.staff_data` almacenados localmente en la base de datos.
    """
    clean_q = (query or '').strip()
    if len(clean_q) < 2:
        return []

    safe_limit = max(1, min(int(limit or 5), 15))
    cache_key = f"manga_staff_search_v1:{hashlib.md5(f'{clean_q.lower()}:{safe_limit}'.encode('utf-8')).hexdigest()}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    gql = """
    query ($search: String, $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        staff(search: $search, sort: [FAVOURITES_DESC, SEARCH_MATCH]) {
          id
          name { full native }
          image { large medium }
          primaryOccupations
          favourites
        }
      }
    }
    """
    try:
        resp = _post_json(ANILIST_URL, {'query': gql, 'variables': {'search': clean_q, 'perPage': safe_limit}})
        staff_nodes = ((resp.get('data') or {}).get('Page') or {}).get('staff') or []
        results: list[dict] = []
        occ_map = {
            'Manga Artist': 'Mangaka',
            'Mangaka': 'Mangaka',
            'Light Novel Author': 'Autor de Novela Ligera',
            'Writer': 'Guionista / Autor',
            'Illustrator': 'Ilustrador/a',
            'Director': 'Director/a',
            'Voice Actor': 'Seiyuu / Actor de Voz',
            'Music': 'Compositor/a',
            'Character Designer': 'Diseño de Personajes',
        }
        for node in staff_nodes:
            sid = node.get('id')
            name_obj = node.get('name') or {}
            full_name = (name_obj.get('full') or '').strip()
            if not sid or not full_name:
                continue
            occs = [o for o in (node.get('primaryOccupations') or []) if o]
            role_label = 'Mangaka / Staff'
            if occs:
                mapped = [occ_map.get(o, o) for o in occs[:2]]
                role_label = ' · '.join(dict.fromkeys(mapped))
            img_obj = node.get('image') or {}
            results.append({
                'id': int(sid),
                'name': full_name,
                'native_name': (name_obj.get('native') or '').strip(),
                'image_url': img_obj.get('large') or img_obj.get('medium') or '',
                'role_display': role_label,
                'favourites': int(node.get('favourites') or 0),
            })
        cache.set(cache_key, results, 60 * 15)
        return results
    except Exception as exc:
        logger.debug("Fallback local en search_staff_hybrid para '%s': %s", clean_q, exc)

    # Fallback local sobre Manga.authors_data y Anime.staff_data
    q_low = clean_q.lower()
    seen_ids: set[int] = set()
    local_results: list[dict] = []

    for authors in Manga.objects.exclude(authors_data=[]).values_list('authors_data', flat=True)[:300]:
        if not isinstance(authors, list):
            continue
        for a in authors:
            if not isinstance(a, dict):
                continue
            aid = a.get('id')
            aname = str(a.get('name') or '').strip()
            anative = str(a.get('native_name') or '').strip()
            if not aid or not aname or int(aid) in seen_ids:
                continue
            if q_low in aname.lower() or (anative and q_low in anative.lower()):
                seen_ids.add(int(aid))
                local_results.append({
                    'id': int(aid),
                    'name': aname,
                    'native_name': anative,
                    'image_url': str(a.get('image_url') or ''),
                    'role_display': str(a.get('role_display') or 'Mangaka'),
                    'favourites': 0,
                })
                if len(local_results) >= safe_limit:
                    return local_results

    try:
        from animes.models import Anime
        for staff_list in Anime.objects.exclude(staff_data=[]).values_list('staff_data', flat=True)[:300]:
            if not isinstance(staff_list, list):
                continue
            for st in staff_list:
                if not isinstance(st, dict):
                    continue
                sid = st.get('id')
                sname = str(st.get('name') or '').strip()
                snative = str(st.get('native_name') or '').strip()
                if not sid or not sname or int(sid) in seen_ids:
                    continue
                if q_low in sname.lower() or (snative and q_low in snative.lower()):
                    seen_ids.add(int(sid))
                    local_results.append({
                        'id': int(sid),
                        'name': sname,
                        'native_name': snative,
                        'image_url': str(st.get('image_url') or ''),
                        'role_display': str(st.get('role_display') or 'Staff'),
                        'favourites': 0,
                    })
                    if len(local_results) >= safe_limit:
                        return local_results
    except Exception:
        pass

    return local_results
