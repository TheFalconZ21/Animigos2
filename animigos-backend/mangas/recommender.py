"""
Motor Recomendador Híbrido para Manga, Manhwa, Manhua y Novelas Ligeras.
Extiende las capacidades del Recomendador de Anime:
- Perfil personalizado desde Mi Lista de Manga/Novelas (notas, favoritos, dropeados),
  cruzado con Mi Lista de Anime y el Test de Gustos previo del usuario.
- Referencias puntuales de Películas/Series (TMDb), Animes o Mangas/Novelas.
- Barra de popularidad dinámica (0 = Joyas ocultas / De nicho .. 100 = Muy populares).
- Opción de excluir secuelas y spin-offs usando relations_data de AniList.
"""
from __future__ import annotations

import logging
import math
import re
from typing import Any, Dict, List, Optional, Set

from django.db.models import F, Q

from animes.models import Anime, ExternalReferenceMedia
from animes.recommender import (
    GENERIC_REFERENCE_TAGS,
    TMDB_KEYWORD_TO_ANILIST_TAGS,
    TROPE_TO_ANILIST_TAGS,
    _extract_reference_profile,
)
from animes.tmdb_service import TMDB_TO_ANIME_GENRES
from .models import Manga
from .serializers import MangaListSerializer

logger = logging.getLogger(__name__)

LOW_SIGNAL_MANGA_TAGS: Set[str] = {
    'male protagonist',
    'female protagonist',
    'primarily male cast',
    'primarily female cast',
    'primarily teen cast',
    'primarily adult cast',
    'primarily child cast',
    'ensemble cast',
    'shounen',
    'seinen',
    'shoujo',
    'josei',
    'heterosexual',
    'full color',
}

DISTINCTIVE_MANGA_IDENTITY_TAGS: Set[str] = {
    'mahou shoujo',
    'henshin',
    'crossover',
    'kids',
    'idol',
    'cute girls doing cute things',
    "boys' love",
    "girls' love",
    'ecchi',
    'harem',
    'reverse harem',
    'card battle',
    'vtuber',
    'chibi',
    'yuri',
    'yaoi',
}

MANGA_SPINOFF_REGEX = re.compile(
    r'\b(?:'
    r'Side\s+Story|Spin-?off|Gaiden|Anthology|4-koma|Yon-?koma|'
    r'Specials?|Recap|Summary|Guidebook|Fanbook|Artbook|Memorial|'
    r'Season\s*[2-9]|Part\s*[2-9]|II|III|IV'
    r')\b',
    re.IGNORECASE,
)

MANGA_RELATION_FORMATS: Set[str] = {'MANGA', 'NOVEL', 'ONE_SHOT', ''}


def _is_manga_spinoff_or_sequel(
    manga: Manga,
    seen_manga_ids: Set[int],
    seen_anilist_ids: Set[int],
    seen_title_prefixes: List[str],
) -> bool:
    rels = getattr(manga, 'relations_data', None)
    if isinstance(rels, list):
        for rel in rels:
            if not isinstance(rel, dict):
                continue
            rtype = str(rel.get('relation_type') or rel.get('relationType') or '').upper().strip()
            rfmt = str(rel.get('format') or rel.get('type') or '').upper().strip()
            if rfmt not in MANGA_RELATION_FORMATS:
                continue
            if rtype in ('PARENT', 'PREQUEL', 'SUMMARY', 'COMPILATION'):
                return True
            try:
                rel_al = int(rel.get('anilist_id') or rel.get('id') or 0)
                if rel_al > 0 and rel_al in seen_anilist_ids:
                    return True
            except (TypeError, ValueError):
                pass

    title_l = (manga.title or '').lower().strip()
    if title_l and any(
        title_l.startswith(pref + ':') or title_l.startswith(pref + ' ')
        for pref in seen_title_prefixes
    ):
        return True

    if manga.title and MANGA_SPINOFF_REGEX.search(manga.title):
        return True
    if manga.title_english and MANGA_SPINOFF_REGEX.search(manga.title_english):
        return True

    return False


def _extract_manga_reference_profile(
    ref_work: Dict[str, Any],
    seen_manga_ids: Set[int],
) -> Optional[Dict[str, Any]]:
    """Extrae huella semántica desde una referencia de Película/Serie (TMDb), Anime o Manga/Novela."""
    if not isinstance(ref_work, dict):
        return None
    kind = str(ref_work.get('kind') or 'movie').strip().lower()
    raw_title = str(ref_work.get('title') or '').strip()

    if kind in ('manga', 'novel'):
        m_obj = None
        if ref_work.get('manga_id'):
            try:
                m_obj = Manga.objects.filter(id=int(ref_work['manga_id'])).first()
            except (TypeError, ValueError):
                pass
        if not m_obj and raw_title:
            m_obj = (
                Manga.objects.filter(Q(title__iexact=raw_title) | Q(title_english__iexact=raw_title))
                .order_by('-popularity')
                .first()
                or Manga.objects.filter(Q(title__icontains=raw_title) | Q(title_english__icontains=raw_title))
                .order_by('-popularity')
                .first()
            )
        if m_obj:
            seen_manga_ids.add(m_obj.id)
            genres = {str(g) for g in (m_obj.genres or []) if g}
            specific_tags: Dict[str, str] = {}
            generic_tags: Dict[str, str] = {}
            all_tags: Dict[str, str] = {}
            for t in (m_obj.tags_data or []):
                if not isinstance(t, dict) or t.get('spoiler'):
                    continue
                tn = str(t.get('name') or '').strip()
                tr = int(t.get('rank') or 60)
                if tn and tr >= 55:
                    tl = tn.lower()
                    all_tags[tl] = tn
                    if tl in GENERIC_REFERENCE_TAGS or tl in LOW_SIGNAL_MANGA_TAGS:
                        generic_tags[tl] = tn
                    else:
                        specific_tags[tl] = tn
            co_rec_al_ids: Set[int] = set()
            for rec in (m_obj.recommendations_data or []):
                if isinstance(rec, dict):
                    try:
                        rid = int(rec.get('anilist_id') or rec.get('id') or 0)
                        if rid > 0:
                            co_rec_al_ids.add(rid)
                    except (TypeError, ValueError):
                        pass
            return {
                'title': m_obj.title,
                'genres': genres,
                'anchor_tags': dict(list(specific_tags.items())[:5]),
                'specific_tags': specific_tags,
                'generic_tags': generic_tags,
                'tags': all_tags,
                'co_rec_al_ids': co_rec_al_ids,
                'anti_tags': set(),
            }
        return None

    # Reutilizar extractor del recomendador de anime para Películas/Series TMDb y Animes
    base_prof = _extract_reference_profile(ref_work, set(), [])
    if base_prof:
        base_prof['co_rec_al_ids'] = set()
        return base_prof
    return None


def recommend_mangas(
    *,
    user=None,
    formato: str = 'ALL',
    include_adult: bool = False,
    genres: Optional[List[str]] = None,
    tropes: Optional[List[str]] = None,
    status_pref: str = '',
    popularity_level: int = 50,
    exclude_sequels_and_spinoffs: bool = True,
    exclude_in_list: bool = True,
    exclude_ids: Optional[List[int]] = None,
    reference_work: Optional[Dict[str, Any]] = None,
    tmdb_movies: Optional[List[Dict[str, Any]]] = None,
    liked_anime_ids: Optional[List[int]] = None,
    favorite_genres: Optional[List[str]] = None,
    disliked_genres: Optional[List[str]] = None,
    test_tropes: Optional[List[str]] = None,
    limit: int = 20,
) -> List[Dict[str, Any]]:
    formato = str(formato or 'ALL').strip().upper()
    include_adult = bool(include_adult) or formato == 'PORNHWA'
    explicit_genres = [str(g).strip() for g in (genres or []) if str(g).strip()]
    explicit_genres_lower = {g.lower() for g in explicit_genres}
    explicit_tropes = [str(t).strip() for t in (tropes or []) if str(t).strip()]
    explicit_tropes_lower = {t.lower() for t in explicit_tropes}
    status_pref = str(status_pref or '').strip().upper()
    limit = max(1, min(30, int(limit or 20)))

    try:
        pop_level = max(0, min(100, int(popularity_level)))
    except (ValueError, TypeError):
        pop_level = 50
    pop_bias = (pop_level - 50.0) / 50.0  # -1.0 (muy nicho) .. 0.0 (equilibrado) .. +1.0 (muy popular)

    seen_manga_ids: Set[int] = {int(x) for x in (exclude_ids or []) if str(x).isdigit()}
    seen_anilist_ids: Set[int] = set()
    seen_title_prefixes: List[str] = []

    manga_pos_weights: Dict[int, float] = {}
    manga_neg_weights: Dict[int, float] = {}
    anime_pos_weights: Dict[int, float] = {int(x): 1.1 for x in (liked_anime_ids or []) if str(x).isdigit()}
    anime_neg_weights: Dict[int, float] = {}

    pref_fav_genres: Set[str] = {str(g) for g in (favorite_genres or []) if g}
    pref_disliked_genres: Set[str] = {str(g) for g in (disliked_genres or []) if g}
    pref_tropes: List[str] = list(test_tropes or [])
    pref_tmdb_movies: List[Dict[str, Any]] = list(tmdb_movies or [])

    # 1. Cargar perfil real desde Mi Lista de Mangas/Novelas, Mi Lista de Animes y Test previo
    if user and getattr(user, 'is_authenticated', False):
        try:
            from users.models import UserAnimeEntry, UserMangaEntry, UserPreferences

            # A) Lista de Mangas / Novelas del usuario
            m_entries = list(
                UserMangaEntry.objects.filter(user=user).values(
                    'manga_id', 'manga__anilist_id', 'manga__title', 'score', 'is_favorite', 'status'
                )
            )
            for me in m_entries:
                mid = me['manga_id']
                if exclude_in_list:
                    seen_manga_ids.add(mid)
                if me.get('manga__anilist_id'):
                    seen_anilist_ids.add(me['manga__anilist_id'])
                mt = (me.get('manga__title') or '').strip().lower()
                if len(mt) >= 5:
                    seen_title_prefixes.append(mt)

                sc = me['score']
                is_fav = bool(me['is_favorite'])
                st = str(me['status'] or '').lower()
                if is_fav or (sc is not None and sc >= 10):
                    manga_pos_weights[mid] = max(manga_pos_weights.get(mid, 0.0), 2.0)
                elif sc == 9:
                    manga_pos_weights[mid] = max(manga_pos_weights.get(mid, 0.0), 1.45)
                elif sc == 8:
                    manga_pos_weights[mid] = max(manga_pos_weights.get(mid, 0.0), 1.0)
                elif st == 'dropeado' or (sc is not None and sc <= 5):
                    manga_neg_weights[mid] = max(manga_neg_weights.get(mid, 0.0), 1.3 if st == 'dropeado' else 0.9)

            if len(manga_pos_weights) < 6:
                for me in m_entries:
                    if me['score'] == 7 and me['manga_id'] not in manga_pos_weights:
                        manga_pos_weights[me['manga_id']] = 0.45

            # B) Lista de Animes del usuario (enriquece gustos cross-media)
            a_entries = list(
                UserAnimeEntry.objects.filter(user=user).values('anime_id', 'score', 'is_favorite', 'status')
            )
            for ae in a_entries:
                aid = ae['anime_id']
                sc = ae['score']
                is_fav = bool(ae['is_favorite'])
                st = str(ae['status'] or '').lower()
                if is_fav or (sc is not None and sc >= 10):
                    anime_pos_weights[aid] = max(anime_pos_weights.get(aid, 0.0), 1.8)
                elif sc == 9:
                    anime_pos_weights[aid] = max(anime_pos_weights.get(aid, 0.0), 1.3)
                elif sc == 8:
                    anime_pos_weights[aid] = max(anime_pos_weights.get(aid, 0.0), 0.9)
                elif st == 'dropeado' or (sc is not None and sc <= 5):
                    anime_neg_weights[aid] = max(anime_neg_weights.get(aid, 0.0), 1.1)

            # C) Test previo guardado en UserPreferences
            if hasattr(user, 'profile'):
                pref = UserPreferences.objects.filter(profile=user.profile).first()
                if pref:
                    if not pref_fav_genres and pref.favorite_genres:
                        pref_fav_genres.update(pref.favorite_genres)
                    if not pref_disliked_genres and pref.disliked_genres:
                        pref_disliked_genres.update(pref.disliked_genres)
                    p_meta = pref.privacy_settings or {}
                    if not pref_tmdb_movies and p_meta.get('tmdb_movies'):
                        pref_tmdb_movies = list(p_meta['tmdb_movies'])
                    if not pref_tropes and p_meta.get('tropes'):
                        pref_tropes = list(p_meta['tropes'])
                    for saved_id in p_meta.get('liked_anime_ids', []):
                        try:
                            anime_pos_weights.setdefault(int(saved_id), 1.0)
                        except (TypeError, ValueError):
                            pass
        except Exception as exc:
            logger.warning('Error cargando perfil de usuario en recomendador de mangas: %s', exc)

    # 2. Construir vectores normalizados de géneros y tags del usuario
    genre_weights: Dict[str, float] = {g.lower(): 5.0 for g in pref_fav_genres}
    user_tag_weights: Dict[str, float] = {}
    disliked_tag_weights: Dict[str, float] = {}

    liked_mangas = list(
        Manga.objects.filter(id__in=list(manga_pos_weights.keys())).only('id', 'genres', 'tags_data', 'recommendations_data')
    ) if manga_pos_weights else []
    disliked_mangas = list(
        Manga.objects.filter(id__in=list(manga_neg_weights.keys())).only('id', 'genres', 'tags_data')
    ) if manga_neg_weights else []

    co_rec_al_weights: Dict[int, float] = {}
    for lm in liked_mangas:
        w_m = manga_pos_weights.get(lm.id, 1.0)
        for g in (lm.genres or []):
            gl = str(g).lower()
            genre_weights[gl] = genre_weights.get(gl, 0.0) + (3.2 * w_m)
        for t in (lm.tags_data or []):
            if not isinstance(t, dict) or t.get('spoiler'):
                continue
            tn = str(t.get('name') or '').strip()
            tr = float(t.get('rank') or 60)
            if tn and tr >= 45:
                tl = tn.lower()
                sig = 0.25 if tl in LOW_SIGNAL_MANGA_TAGS else 1.0
                user_tag_weights[tl] = user_tag_weights.get(tl, 0.0) + ((tr / 100.0) * w_m * sig)
        for rec in (lm.recommendations_data or []):
            if isinstance(rec, dict):
                try:
                    rid = int(rec.get('anilist_id') or rec.get('id') or 0)
                    if rid > 0:
                        co_rec_al_weights[rid] = co_rec_al_weights.get(rid, 0.0) + w_m
                except (TypeError, ValueError):
                    pass

    for dm in disliked_mangas:
        w_d = manga_neg_weights.get(dm.id, 1.0)
        for t in (dm.tags_data or []):
            if not isinstance(t, dict) or t.get('spoiler'):
                continue
            tn = str(t.get('name') or '').strip()
            tr = float(t.get('rank') or 60)
            if tn and tr >= 65:
                tl = tn.lower()
                if tl not in LOW_SIGNAL_MANGA_TAGS:
                    disliked_tag_weights[tl] = disliked_tag_weights.get(tl, 0.0) + ((tr / 100.0) * w_d)

    # Cruce con Mi Lista de Anime (peso 0.65 si ya tiene >=3 mangas en lista, 1.0 si aún tiene pocos)
    anime_blend = 0.65 if len(liked_mangas) >= 3 else 1.0
    if anime_pos_weights:
        for la in Anime.objects.filter(mal_id__in=list(anime_pos_weights.keys())).only('mal_id', 'genres', 'tags_data'):
            w_a = anime_pos_weights.get(la.mal_id, 1.0) * anime_blend
            for g in (la.genres or []):
                gl = str(g).lower()
                genre_weights[gl] = genre_weights.get(gl, 0.0) + (2.4 * w_a)
            for t in (la.tags_data or []):
                if not isinstance(t, dict) or t.get('spoiler'):
                    continue
                tn = str(t.get('name') or '').strip()
                tr = float(t.get('rank') or 60)
                if tn and tr >= 45:
                    tl = tn.lower()
                    sig = 0.25 if tl in LOW_SIGNAL_MANGA_TAGS else 1.0
                    user_tag_weights[tl] = user_tag_weights.get(tl, 0.0) + ((tr / 100.0) * w_a * sig)

    if anime_neg_weights:
        for da in Anime.objects.filter(mal_id__in=list(anime_neg_weights.keys())).only('mal_id', 'tags_data'):
            w_d = anime_neg_weights.get(da.mal_id, 1.0) * anime_blend
            for t in (da.tags_data or []):
                if not isinstance(t, dict) or t.get('spoiler'):
                    continue
                tn = str(t.get('name') or '').strip()
                tr = float(t.get('rank') or 60)
                if tn and tr >= 65:
                    tl = tn.lower()
                    if tl not in LOW_SIGNAL_MANGA_TAGS:
                        disliked_tag_weights[tl] = disliked_tag_weights.get(tl, 0.0) + ((tr / 100.0) * w_d)

    # Tropos y películas TMDb del Test previo
    trope_unit = max(1.4, (max(user_tag_weights.values()) * 0.30) if user_tag_weights else 2.2)
    for tr in pref_tropes:
        for mapped_tag in TROPE_TO_ANILIST_TAGS.get(tr, []):
            tl = mapped_tag.lower()
            user_tag_weights[tl] = user_tag_weights.get(tl, 0.0) + trope_unit

    for m in pref_tmdb_movies:
        title = str(m.get('title') or m.get('original_title') or '').strip()
        genres_pool = list(m.get('genres') or [])
        overview_text = str(m.get('overview') or '')
        if (not genres_pool or len(overview_text) < 20) and title:
            ext_m = ExternalReferenceMedia.objects.filter(
                Q(title__iexact=title) | Q(original_title__iexact=title)
            ).first()
            if ext_m:
                genres_pool = genres_pool or list(ext_m.genres or [])
                overview_text = overview_text or str(ext_m.overview or '')
        for mg in genres_pool:
            for ag in TMDB_TO_ANIME_GENRES.get(mg, []):
                gl = ag.lower()
                genre_weights[gl] = genre_weights.get(gl, 0.0) + 3.0
        blob = f'{overview_text} {title}'.lower()
        for kw_key, mapped_tags in TMDB_KEYWORD_TO_ANILIST_TAGS.items():
            matched = bool(re.search(r'\b' + re.escape(kw_key) + r'\b', blob)) if len(kw_key) <= 5 else (kw_key in blob)
            if matched:
                for mt in mapped_tags:
                    mtl = mt.lower()
                    user_tag_weights[mtl] = user_tag_weights.get(mtl, 0.0) + (trope_unit * 0.7)

    max_tag_w = max(user_tag_weights.values()) if user_tag_weights else 1.0
    norm_user_tags = {k: min(1.0, v / max_tag_w) for k, v in user_tag_weights.items() if v > 0}
    max_genre_w = max(genre_weights.values()) if genre_weights else 1.0
    norm_user_genres = {k: min(1.0, v / max_genre_w) for k, v in genre_weights.items() if v > 0}
    max_disliked_w = max(disliked_tag_weights.values()) if disliked_tag_weights else 1.0
    norm_disliked_tags = {
        k: min(1.0, v / max_disliked_w)
        for k, v in disliked_tag_weights.items()
        if v > 0 and norm_user_tags.get(k, 0.0) < 0.25
    }
    has_rich_profile = (len(liked_mangas) + len(anime_pos_weights)) >= 3 or len(norm_user_tags) >= 6

    # 3. Extraer perfil de Referencia puntual si existe (Película/Serie TMDb, Anime o Manga/Novela)
    ref_prof = _extract_manga_reference_profile(reference_work, seen_manga_ids) if reference_work else None

    # 4. Filtrar Universo de Candidatos en BD
    qs = Manga.objects.all()
    if formato == 'PORNHWA':
        qs = qs.filter(country_of_origin='KR', is_adult=True).exclude(format='NOVEL')
    elif formato == 'NOVEL':
        qs = qs.filter(format='NOVEL')
        if not include_adult:
            qs = qs.filter(is_adult=False)
    else:
        qs = qs.exclude(format='NOVEL')
        if not include_adult:
            qs = qs.filter(is_adult=False)
        if formato == 'MANGA':
            qs = qs.filter(format='MANGA', country_of_origin='JP')
        elif formato == 'MANHWA':
            qs = qs.filter(format='MANGA', country_of_origin='KR')
        elif formato == 'MANHUA':
            qs = qs.filter(format='MANGA', country_of_origin__in=['CN', 'TW', 'HK'])

    if status_pref in ('RELEASING', 'FINISHED'):
        qs = qs.filter(status=status_pref)

    if seen_manga_ids:
        qs = qs.exclude(id__in=seen_manga_ids)

    # Filtro de calidad mínima suave para evitar ruido
    quality_qs = qs.filter(Q(score__isnull=True) | Q(score__gte=6.4))
    if quality_qs.count() >= 40:
        qs = quality_qs

    # Ajuste suave del pool por barra de popularidad (con respaldo automático si hay pocos resultados)
    is_novel = formato == 'NOVEL'
    if pop_level <= 35:
        max_pop_cap = (5500 if is_novel else 18000) if pop_level <= 15 else (14000 if is_novel else 45000)
        niche_qs = qs.filter(popularity__gt=0, popularity__lte=max_pop_cap)
        if niche_qs.count() >= max(20, limit * 2):
            qs = niche_qs
    elif pop_level >= 65:
        min_pop_cap = (18000 if is_novel else 70000) if pop_level >= 85 else (7000 if is_novel else 28000)
        pop_qs = qs.filter(popularity__gte=min_pop_cap)
        if pop_qs.count() >= max(20, limit * 2):
            qs = pop_qs

    pool_ordering = (
        (F('score').desc(nulls_last=True), 'popularity')
        if pop_level < 40
        else (('-popularity', F('score').desc(nulls_last=True)) if pop_level > 60 else (F('score').desc(nulls_last=True), '-popularity'))
    )

    pool_limit = 650 if exclude_sequels_and_spinoffs else 450
    if ref_prof:
        ref_q = Q()
        for anc, anc_disp in list((ref_prof.get('anchor_tags') or {}).items())[:10]:
            ref_q |= Q(tags_data__icontains=anc_disp or anc) | Q(genres__icontains=anc_disp or anc)
        for st, st_disp in list((ref_prof.get('specific_tags') or {}).items())[:12]:
            ref_q |= Q(tags_data__icontains=st_disp or st)
        for rg in list(ref_prof.get('genres') or [])[:4]:
            ref_q |= Q(genres__icontains=rg)
        ref_candidates = list(qs.filter(ref_q).order_by(*pool_ordering)[:pool_limit]) if ref_q else []
        candidates = ref_candidates if len(ref_candidates) >= 20 else list(qs.order_by(*pool_ordering)[:pool_limit])
    else:
        candidates = list(qs.order_by(*pool_ordering)[:pool_limit])

    # 5. Scoring híbrido por candidato
    disliked_genres_lower = {g.lower() for g in pref_disliked_genres} - explicit_genres_lower
    scored: List[tuple[float, Manga, List[str], int]] = []

    for m in candidates:
        if exclude_sequels_and_spinoffs and _is_manga_spinoff_or_sequel(
            m, seen_manga_ids, seen_anilist_ids, seen_title_prefixes
        ):
            continue

        m_genres_raw = [str(g) for g in (m.genres or []) if g]
        m_genres_lower = {g.lower() for g in m_genres_raw}

        # Respetar géneros vetados del test salvo que el usuario los haya seleccionado explícitamente
        if disliked_genres_lower and disliked_genres_lower.intersection(m_genres_lower) and not ref_prof:
            continue

        m_tag_ranks: Dict[str, tuple[str, float]] = {g.lower(): (g, 0.90) for g in m_genres_raw}
        matched_user_tags: List[tuple[float, str]] = []
        cand_total_w = 0.0
        cand_matched_w = 0.0
        niche_mismatch = 0
        disliked_penalty = 0.0

        for t in (m.tags_data or []):
            if not isinstance(t, dict) or t.get('spoiler'):
                continue
            tn = str(t.get('name') or '').strip()
            if not tn:
                continue
            tl = tn.lower()
            tr_raw = int(t.get('rank') or 60)
            tr = float(tr_raw) / 100.0
            m_tag_ranks[tl] = (tn, tr)

            is_low = tl in LOW_SIGNAL_MANGA_TAGS
            cw = tr * (0.25 if is_low else 1.0)
            if tr_raw >= 55:
                cand_total_w += cw

            u_norm = norm_user_tags.get(tl, 0.0)
            if u_norm > 0.0:
                contrib = u_norm * cw
                cand_matched_w += contrib
                if not is_low and u_norm >= 0.14 and tr_raw >= 55:
                    matched_user_tags.append((contrib, tn))

            d_norm = norm_disliked_tags.get(tl, 0.0)
            if d_norm > 0.25 and tr_raw >= 65:
                disliked_penalty += d_norm * tr * 4.0

            if (
                has_rich_profile
                and not ref_prof
                and not include_adult
                and tl in DISTINCTIVE_MANGA_IDENTITY_TAGS
                and tr_raw >= 75
                and u_norm < 0.12
                and tl not in explicit_genres_lower
                and tl not in explicit_tropes_lower
            ):
                niche_mismatch += 1

        matched_user_tags.sort(key=lambda x: x[0], reverse=True)
        top_user_tag_names = [name for _, name in matched_user_tags[:3]]
        tag_prec = (cand_matched_w / max(1.2, cand_total_w)) if cand_total_w > 0 else 0.0
        top_strength = sum(v for v, _ in matched_user_tags[:5]) / 3.2
        tag_aff = min(1.0, (0.58 * tag_prec * 1.65) + (0.42 * min(1.0, top_strength)))

        if m_genres_lower and norm_user_genres:
            g_sum = sum(norm_user_genres.get(gl, 0.0) for gl in m_genres_lower)
            genre_aff = min(1.0, g_sum / max(1.5, min(3.0, float(len(m_genres_lower)))))
        else:
            genre_aff = 0.0

        # A) Filtros explícitos elegidos por el usuario (géneros y tropos)
        exp_genre_hits = [g for g in explicit_genres if g.lower() in m_genres_lower]
        exp_trope_hits = [t for t in explicit_tropes if any(t.lower() in tk for tk in m_tag_ranks.keys())]
        explicit_pts = (len(exp_genre_hits) * 14.0) + (len(exp_trope_hits) * 14.0)

        # B) Perfil personalizado del usuario
        user_pts = (36.0 * tag_aff) + (18.0 * genre_aff) + explicit_pts
        if m.anilist_id and m.anilist_id in co_rec_al_weights:
            user_pts += min(10.0, co_rec_al_weights[m.anilist_id] * 4.5)
        if disliked_penalty > 0:
            user_pts = max(0.0, user_pts - min(12.0, disliked_penalty))
        if niche_mismatch > 0:
            user_pts *= (0.52 ** min(2, niche_mismatch))

        # C) Calidad objetiva + Barra de Popularidad dinámica
        score_val = float(m.score or 7.2)
        score_pts = max(0.0, min(14.0, (score_val - 6.3) * 5.0))
        pop_val = max(50, int(m.popularity or 100))
        # log10(pop): ~100 -> 2.0 (0.0), ~10k -> 4.0 (~0.6), ~300k -> 5.5 (1.0)
        pop_floor = 2.0 if is_novel else 2.3
        pop_span = 2.7 if is_novel else 3.1
        norm_pop = max(0.0, min(1.0, (math.log10(pop_val) - pop_floor) / pop_span))
        if abs(pop_bias) < 0.05:
            pop_pts = 6.0 * norm_pop
        elif pop_bias > 0:
            pop_pts = (14.0 * pop_bias * norm_pop) - (6.0 * pop_bias * (1.0 - norm_pop))
        else:
            ns = abs(pop_bias)
            pop_pts = (14.0 * ns * (1.0 - norm_pop)) - (8.0 * ns * norm_pop)

        user_pts += score_pts + pop_pts

        # D) Similitud con Referencia puntual (Película, Serie, Anime o Manga/Novela)
        ref_pts = 0.0
        ref_matched_names: List[str] = []
        if ref_prof:
            anchor_map = ref_prof.get('anchor_tags') or {}
            spec_map = ref_prof.get('specific_tags') or {}
            gen_map = ref_prof.get('generic_tags') or {}
            ref_genres_l = {str(g).lower() for g in (ref_prof.get('genres') or set())}

            anc_hits = 0.0
            spec_hits = 0.0
            gen_hits = 0.0
            for stl, disp in spec_map.items():
                if stl in m_tag_ranks:
                    dname, tr = m_tag_ranks[stl]
                    if stl in anchor_map:
                        anc_hits += 24.0 * tr
                        ref_matched_names.append(dname or disp)
                    else:
                        spec_hits += 14.0 * tr
                        if len(ref_matched_names) < 4:
                            ref_matched_names.append(dname or disp)
            for gtl, disp in gen_map.items():
                if gtl in m_tag_ranks:
                    dname, tr = m_tag_ranks[gtl]
                    gen_hits += 6.0 * tr
                    if len(ref_matched_names) < 3:
                        ref_matched_names.append(dname or disp)

            shared_rg = [g for g in m_genres_raw if g.lower() in ref_genres_l]
            anc_r = min(1.0, anc_hits / max(1.0, min(2.0, float(len(anchor_map))) * 20.0)) if anchor_map else 0.0
            spec_r = min(1.0, spec_hits / 30.0) if spec_map else 0.0
            gen_r = min(1.0, gen_hits / 14.0) if gen_map else 0.0
            g_r = (len(shared_rg) / max(1, min(3, len(ref_genres_l)))) if ref_genres_l else 0.0
            corec_hit = 1.0 if (m.anilist_id and m.anilist_id in (ref_prof.get('co_rec_al_ids') or set())) else 0.0

            ref_sim = (0.45 * anc_r) + (0.25 * spec_r) + (0.10 * gen_r) + (0.12 * g_r) + (0.08 * corec_hit)
            if anchor_map and anc_hits == 0 and corec_hit == 0:
                ref_sim *= 0.45
            ref_pts = min(100.0, ref_sim * 100.0)
            if not ref_matched_names and shared_rg:
                ref_matched_names = shared_rg[:3]

            total_score = (ref_pts * 0.72) + (user_pts * 0.40)
            max_theo = 105.0
        else:
            total_score = user_pts
            max_theo = 82.0 + (len(explicit_genres) * 10.0) + (len(explicit_tropes) * 10.0)

        ratio = max(0.0, min(1.0, total_score / max(50.0, max_theo)))
        match_pct = int(min(98, max(56, round(54 + 44 * (ratio ** 1.35)))))

        # Razones claras y honestas
        reasons: List[str] = []
        if ref_prof and ref_matched_names:
            reasons.append(f"Parecido a '{ref_prof['title']}' ({', '.join(ref_matched_names[:3])})")
        elif ref_prof:
            reasons.append(f"En la línea de '{ref_prof['title']}'")
        if exp_genre_hits:
            reasons.append(f"Géneros: {', '.join(exp_genre_hits[:3])}")
        if exp_trope_hits:
            reasons.append(f"Tropos: {', '.join(exp_trope_hits[:3])}")
        if top_user_tag_names and len(reasons) < 2:
            reasons.append(f"Afín a tus gustos en {', '.join(top_user_tag_names[:3])}")
        if not reasons and m.score:
            reasons.append(f"Muy bien valorado (★ {score_val:.2f}) en su categoría")

        scored.append((total_score, m, reasons[:2], match_pct))

    scored.sort(key=lambda x: (-x[0], -float(x[1].score or 0)))
    top = scored[:limit]

    results = []
    for _, m, reasons, match_pct in top:
        item = MangaListSerializer(m).data
        item['match_percent'] = match_pct
        item['match_reasons'] = reasons
        results.append(item)

    return results
