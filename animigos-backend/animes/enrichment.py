"""
Utilidad compartida para detectar y enriquecer registros incompletos (stubs) de Anime
usando una cascada de 2 niveles compatible con AWS EC2:
  1. AniList GraphQL API (rápida, ~60ms, soporta batch por idMal_in + tags ponderados)
  2. MyAnimeList HTML directo (fallback ~350ms para PVs, CMs, Recaps y Planetariums
     que no existen en AniList; evita Jikan que suele bloquear IPs de AWS).
"""

import html
import json
import re
import urllib.error
import urllib.request
from decimal import Decimal
from typing import Dict, List, Optional

from animes.models import Anime
from animes.origin import compute_is_japanese_origin

STUB_SYNOPSIS_PREFIXES = (
    'Importado desde Top MyAnimeList',
    'Importado automáticamente desde MyAnimeList',
)

ANILIST_URL = 'https://graphql.anilist.co'
MAL_USER_AGENT = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
    'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
)

ANILIST_FORMAT_MAP = {
    'TV': 'TV',
    'TV_SHORT': 'TV',
    'MOVIE': 'Movie',
    'SPECIAL': 'Special',
    'OVA': 'OVA',
    'ONA': 'ONA',
    'MUSIC': 'Music',
}

MAL_STATUS_MAP = {
    'finished airing': 'FINISHED',
    'currently airing': 'RELEASING',
    'not yet aired': 'NOT_YET_RELEASED',
}

ANILIST_BATCH_QUERY = """
query ($malIds: [Int], $perPage: Int) {
  Page(perPage: $perPage) {
    media(idMal_in: $malIds, type: ANIME) {
      id
      idMal
      title { romaji english native }
      coverImage { extraLarge large }
      bannerImage
      description(asHtml: false)
      format
      episodes
      duration
      status
      season
      seasonYear
      averageScore
      countryOfOrigin
      genres
      tags { name category rank isMediaSpoiler }
      studios(isMain: true) { nodes { name } }
      relations {
        edges {
          relationType
          node {
            type
            countryOfOrigin
          }
        }
      }
    }
  }
}
"""


def clean_html_text(raw: Optional[str]) -> str:
    """Decodifica entidades HTML (incluyendo doble escape &amp;#039;) y limpia etiquetas."""
    if not raw:
        return ''
    text = str(raw).strip()
    for _ in range(3):
        unescaped = html.unescape(text)
        if unescaped == text:
            break
        text = unescaped
    return text


def _strip_html_tags(raw: Optional[str]) -> str:
    if not raw:
        return ''
    text = re.sub(r'<br\s*/?>', '\n', str(raw), flags=re.IGNORECASE)
    text = re.sub(r'<[^>]+>', '', text)
    text = clean_html_text(text)
    text = re.sub(r'\n{3,}', '\n\n', text).strip()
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


def _parse_duration_minutes(raw_duration: Optional[str]) -> Optional[Decimal]:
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


def fetch_anilist_by_mal_ids(mal_ids: List[int], timeout: float = 8.0) -> Dict[int, dict]:
    """Consulta AniList GraphQL en lote (hasta 50 mal_ids por llamada)."""
    if not mal_ids:
        return {}
    body = json.dumps({
        'query': ANILIST_BATCH_QUERY,
        'variables': {'malIds': mal_ids[:50], 'perPage': min(50, len(mal_ids))},
    }).encode('utf-8')
    req = urllib.request.Request(
        ANILIST_URL,
        data=body,
        headers={
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'User-Agent': 'Animigos/2.0',
        },
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                return {}
            data = json.loads(resp.read().decode('utf-8'))
            media_list = ((data.get('data') or {}).get('Page') or {}).get('media') or []
            return {int(m['idMal']): m for m in media_list if m and m.get('idMal')}
    except Exception:
        return {}


def apply_anilist_media(anime: Anime, media: dict) -> bool:
    """Aplica metadatos de un objeto Media de AniList a la instancia Anime y guarda."""
    updated_fields = set()

    titles = media.get('title') or {}
    romaji = clean_html_text(titles.get('romaji'))
    english = clean_html_text(titles.get('english'))
    native = clean_html_text(titles.get('native'))

    if romaji and (romaji != anime.title):
        anime.title = romaji[:300]
        updated_fields.add('title')
    if english and not anime.title_english:
        anime.title_english = english[:300]
        updated_fields.add('title_english')
    if native and not anime.title_japanese:
        anime.title_japanese = native[:300]
        updated_fields.add('title_japanese')

    cover = media.get('coverImage') or {}
    img = cover.get('extraLarge') or cover.get('large') or ''
    if img and 'placeholder' not in img.lower() and img != anime.image_url:
        anime.image_url = img
        updated_fields.add('image_url')

    banner = media.get('bannerImage') or ''
    if banner and not anime.banner_url:
        anime.banner_url = banner
        updated_fields.add('banner_url')

    desc = _strip_html_tags(media.get('description'))
    cur_syn = (anime.synopsis or '').strip()
    is_stub_syn = not cur_syn or any(cur_syn.startswith(p) for p in STUB_SYNOPSIS_PREFIXES)
    if desc and is_stub_syn:
        anime.synopsis = desc
        updated_fields.add('synopsis')
    elif not desc and is_stub_syn:
        anime.synopsis = 'Sin sinopsis disponible.'
        updated_fields.add('synopsis')

    fmt = ANILIST_FORMAT_MAP.get(str(media.get('format') or '').upper())
    if fmt and fmt != anime.type:
        anime.type = fmt
        updated_fields.add('type')

    if media.get('episodes') and not anime.episodes:
        anime.episodes = int(media['episodes'])
        updated_fields.add('episodes')

    if media.get('duration') and anime.duration is None:
        anime.duration = Decimal(str(media['duration']))
        updated_fields.add('duration')

    if media.get('status') and media['status'] != anime.status:
        anime.status = str(media['status'])[:50]
        updated_fields.add('status')

    if media.get('season') and not anime.season:
        anime.season = str(media['season']).upper()[:20]
        updated_fields.add('season')

    if media.get('seasonYear') and not anime.season_year:
        anime.season_year = int(media['seasonYear'])
        updated_fields.add('season_year')

    studios = (media.get('studios') or {}).get('nodes') or []
    if studios and studios[0].get('name') and not anime.studio:
        anime.studio = clean_html_text(studios[0]['name'])[:100]
        updated_fields.add('studio')

    country_code = str(media.get('countryOfOrigin') or '').strip().upper()[:10]
    extra_studios = [n.get('name') for n in studios if isinstance(n, dict) and n.get('name')]
    rel_edges = ((media.get('relations') or {}).get('edges') or [])
    computed_is_jp = compute_is_japanese_origin(
        country_of_origin=country_code,
        studio=anime.studio,
        extra_studios=extra_studios,
        anilist_relation_edges=rel_edges,
    )
    if country_code and anime.country_of_origin != country_code:
        anime.country_of_origin = country_code
        updated_fields.add('country_of_origin')
    if anime.is_japanese_origin != computed_is_jp:
        anime.is_japanese_origin = computed_is_jp
        updated_fields.add('is_japanese_origin')

    genres = [clean_html_text(g) for g in (media.get('genres') or []) if g]
    if genres and not anime.genres:
        anime.genres = genres
        updated_fields.add('genres')

    raw_tags = media.get('tags') or []
    if raw_tags and not anime.tags_data:
        tags_list = [
            {
                'name': clean_html_text(t['name']),
                'category': t.get('category') or 'Theme',
                'rank': int(t.get('rank') or 50),
                'spoiler': bool(t.get('isMediaSpoiler')),
            }
            for t in raw_tags
            if t.get('name')
        ]
        if tags_list:
            anime.tags_data = tags_list
            anime.tags_cache = '|' + '|'.join(t['name'].lower() for t in tags_list if not t['spoiler']) + '|'
            updated_fields.add('tags_data')
            updated_fields.add('tags_cache')

    if updated_fields:
        anime.save(update_fields=list(updated_fields))
        return True
    return False


def enrich_anime_from_mal_html(anime: Anime, timeout: float = 8.0) -> bool:
    """Fallback directo a la página HTML de MyAnimeList para PVs/CMs/Planetariums ausentes en AniList."""
    updated_fields = set()

    cleaned_local = clean_html_text(anime.title)
    if cleaned_local and cleaned_local != anime.title:
        anime.title = cleaned_local[:300]
        updated_fields.add('title')

    url = f"https://myanimelist.net/anime/{anime.mal_id}"
    req = urllib.request.Request(url, headers={'User-Agent': MAL_USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                if updated_fields:
                    anime.save(update_fields=list(updated_fields))
                return bool(updated_fields)
            page_html = resp.read().decode('utf-8', errors='replace')
    except urllib.error.HTTPError as e:
        if updated_fields:
            anime.save(update_fields=list(updated_fields))
        if e.code in (429, 403):
            raise
        return bool(updated_fields)
    except Exception:
        if updated_fields:
            anime.save(update_fields=list(updated_fields))
        return bool(updated_fields)

    # 1. Imagen real (og:image)
    og_img = re.search(r'<meta\s+property=["\']og:image["\']\s+content=["\']([^"\']+)["\']', page_html, re.IGNORECASE)
    if og_img:
        img_url = clean_html_text(og_img.group(1))
        if img_url and 'placeholder' not in img_url.lower() and 'apple-touch-icon' not in img_url.lower():
            if img_url != anime.image_url:
                anime.image_url = img_url
                updated_fields.add('image_url')

    # 2. Título oficial (og:title o h1.title-name)
    h1_m = re.search(r'<h1[^>]*class=["\'][^"\']*title-name[^"\']*["\'][^>]*>(.*?)</h1>', page_html, re.IGNORECASE | re.DOTALL)
    if h1_m:
        real_title = _strip_html_tags(h1_m.group(1))
        if real_title and real_title != anime.title:
            anime.title = real_title[:300]
            updated_fields.add('title')

    # 3. Sinopsis (<p itemprop="description">)
    syn_m = re.search(r'<p[^>]*itemprop=["\']description["\'][^>]*>(.*?)</p>', page_html, re.IGNORECASE | re.DOTALL)
    cur_syn = (anime.synopsis or '').strip()
    is_stub_syn = not cur_syn or any(cur_syn.startswith(p) for p in STUB_SYNOPSIS_PREFIXES)
    if syn_m and is_stub_syn:
        syn_text = _strip_html_tags(syn_m.group(1))
        if syn_text and 'no synopsis information has been added' not in syn_text.lower():
            anime.synopsis = syn_text
            updated_fields.add('synopsis')
        else:
            anime.synopsis = 'Sin sinopsis disponible.'
            updated_fields.add('synopsis')
    elif is_stub_syn:
        anime.synopsis = 'Sin sinopsis disponible.'
        updated_fields.add('synopsis')

    # 4. Tipo real (PV, CM, Special, OVA, ONA, Movie, TV, Music, TV Special)
    type_m = re.search(r'<span class="dark_text">Type:</span>\s*(?:<a[^>]*>)?([^<]+)', page_html, re.IGNORECASE)
    if type_m:
        t_val = clean_html_text(type_m.group(1))
        if t_val and t_val.lower() != 'unknown' and t_val != anime.type:
            anime.type = t_val[:30]
            updated_fields.add('type')

    # 5. Episodios
    ep_m = re.search(r'<span class="dark_text">Episodes:</span>\s*([0-9]+)', page_html, re.IGNORECASE)
    if ep_m and not anime.episodes:
        anime.episodes = int(ep_m.group(1))
        updated_fields.add('episodes')

    # 6. Estado
    st_m = re.search(r'<span class="dark_text">Status:</span>\s*([^<\n]+)', page_html, re.IGNORECASE)
    if st_m:
        mapped = MAL_STATUS_MAP.get(clean_html_text(st_m.group(1)).lower())
        if mapped and mapped != anime.status:
            anime.status = mapped
            updated_fields.add('status')

    # 7. Año (Aired:)
    aired_m = re.search(r'<span class="dark_text">Aired:</span>\s*([^<\n]+)', page_html, re.IGNORECASE)
    if aired_m:
        yr_m = re.search(r'(19\d{2}|20\d{2})', aired_m.group(1))
        if yr_m:
            real_yr = int(yr_m.group(1))
            if not anime.season_year or (
                str(anime.status or '').upper() == 'FINISHED'
                and anime.season_year >= 2027
                and real_yr < anime.season_year
            ):
                anime.season_year = real_yr
                updated_fields.add('season_year')

    # 8. Duración
    dur_m = re.search(r'<span class="dark_text">Duration:</span>\s*([^<\n]+)', page_html, re.IGNORECASE)
    if dur_m and anime.duration is None:
        parsed_dur = _parse_duration_minutes(dur_m.group(1))
        if parsed_dur is not None:
            anime.duration = parsed_dur
            updated_fields.add('duration')

    # 9. Estudio
    if not anime.studio:
        st_block = re.search(r'<span class="dark_text">Studios?:</span>(.*?)</div>', page_html, re.IGNORECASE | re.DOTALL)
        if st_block:
            st_links = re.findall(r'<a[^>]*>([^<]+)</a>', st_block.group(1))
            valid_studios = [clean_html_text(s) for s in st_links if s and 'add some' not in s.lower()]
            if valid_studios:
                anime.studio = valid_studios[0][:100]
                updated_fields.add('studio')

    # 10. Géneros / Temas / Demografía
    if not anime.genres:
        collected = []
        seen = set()
        for label in ('Genres?', 'Themes?', 'Demographics?'):
            blk = re.search(rf'<span class="dark_text">{label}:</span>(.*?)</div>', page_html, re.IGNORECASE | re.DOTALL)
            if blk:
                for g in re.findall(r'<span[^>]*itemprop="genre"[^>]*>([^<]+)</span>', blk.group(1)):
                    name = clean_html_text(g)
                    if name and name.lower() not in seen:
                        seen.add(name.lower())
                        collected.append(name)
        if collected:
            anime.genres = collected
            updated_fields.add('genres')

    # 11. Miembros / scored_by
    if not anime.scored_by:
        mem_m = re.search(r'<span class="dark_text">Members:</span>\s*([0-9,]+)', page_html, re.IGNORECASE)
        if mem_m:
            try:
                anime.scored_by = int(mem_m.group(1).replace(',', ''))
                updated_fields.add('scored_by')
            except ValueError:
                pass

    if updated_fields:
        anime.save(update_fields=list(updated_fields))
        return True
    return False


def enrich_anime_from_jikan(anime: Anime, timeout: float = 5.0) -> bool:
    """
    Enriquece un Anime stub usando AniList GraphQL primero (~60ms) y, si no existe
    en AniList (o sigue sin imagen), hace fallback a MyAnimeList HTML directo (~350ms).
    (Se mantiene el nombre de función por compatibilidad con llamadas existentes.)
    """
    anilist_map = fetch_anilist_by_mal_ids([anime.mal_id], timeout=timeout)
    media = anilist_map.get(anime.mal_id)
    if media:
        changed = apply_anilist_media(anime, media)
        if not is_anime_stub(anime):
            return changed

    return enrich_anime_from_mal_html(anime, timeout=timeout)
