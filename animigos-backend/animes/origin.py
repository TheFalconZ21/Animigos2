"""
Clasificación de origen japonés vs chino/coreano/no-japonés para el catálogo y recomendador.

Un anime se considera NO japonés (`is_japanese_origin = False`) si:
  1. Su país de producción en AniList (`country_of_origin`) no es 'JP' (ej. CN, KR, TW, HK).
  2. Fue producido por un estudio de animación no japonés (ej. estudios de donghua/aeni).
  3. Es una adaptación de contenido original no japonés (ej. manhwa/webtoon coreano o manhua/novela china,
     detectado vía `relations` de AniList o cruce con la tabla `Manga`).
"""

from typing import Iterable, List, Optional, Sequence

NON_JAPANESE_STUDIOS = {
    # Estudios chinos (Donghua)
    'b.cmay pictures',
    'g.cmay animation & film',
    'cmay',
    'haoliners animation league',
    'pb animation co. ltd.',
    'sparkly key animation',
    'studio lan',
    'lan studio',
    'colored pencil animation',
    'colored-pencil animation',
    'colored pencil animation japan',
    'foch film',
    'shanghai foch film',
    'motion magic',
    'tencent penguin pictures',
    'hmch',
    'big firebird culture',
    'nice boat animation',
    'cg year',
    'original force',
    'l²studio',
    'l2studio',
    'thundray',
    'wonder cat animation',
    'ruo hong culture',
    'suoyi technology',
    'soyep',
    'sharefun studio',
    'ask animation studio',
    'paper plane animation studio',
    'flint sugar',
    '2:10 animation',
    'chongzhuo animation',
    'rocen',
    'bedream',
    'shenman entertainment',
    'build dream',
    'garden culture',
    'wawayu animation',
    'light chaser animation studios',
    'fantawild animation',
    'vasoon animation',
    'taikong works',
    'djinn power',
    'qing xiang culture',
    'ling san wu animation',
    'chosen',
    'yhk entertainment',
    'han qi animation',
    'studio tumble',
    'cmc media',
    'qiyuan yinghua',
    'xuni yingye',
    'dc impression vision',
    'shenying animation',
    'make animation',
    'bilibili',
    'xing yi kai chen',
    'byment',
    'hong ying animation',
    'mili pictures',
    'oct media',
    'coloroom pictures',
    'chongqing coloroom',
    'd.rock-art',
    'dreamer studio',
    'shengying animation',
    'trio pen studio',
    'wulifang digital',
    'sparkling',
    'seven stone entertainment',
    'studio ppuri',
    # Estudios coreanos (Aeni)
    'studio mir',
    'dr movie',
    'red dog culture house',
    'studio animal',
    'mofac',
    'licon',
    'locus',
    'sunwoo entertainment',
    'dongwoo a&e',
    'rough draft korea',
    'koko enterprise',
    'studio shelter',
    'laftel',
}

NON_JAPANESE_STUDIO_SUBSTRINGS = (
    'b.cmay',
    'g.cmay',
    'haoliners',
    'colored pencil animation',
    'sparkly key',
    'foch film',
    'tencent penguin',
    'big firebird',
    'nice boat animation',
    'ruo hong',
    'suoyi technology',
    'studio mir',
    'red dog culture',
    'paper plane animation',
    'light chaser animation',
    'fantawild',
)


def is_non_japanese_studio(studio: Optional[str]) -> bool:
    """Devuelve True si el nombre del estudio corresponde a un estudio chino/coreano conocido."""
    if not studio:
        return False
    norm = ' '.join(str(studio).strip().lower().split())
    if not norm:
        return False
    if norm in NON_JAPANESE_STUDIOS:
        return True
    return any(sub in norm for sub in NON_JAPANESE_STUDIO_SUBSTRINGS)


def compute_is_japanese_origin(
    country_of_origin: Optional[str] = None,
    studio: Optional[str] = None,
    extra_studios: Optional[Iterable[str]] = None,
    anilist_relation_edges: Optional[Sequence[dict]] = None,
    linked_source_countries: Optional[Iterable[str]] = None,
) -> bool:
    """
    Evalúa si un anime cumple con ser producción japonesa y no adaptar contenido no japonés.
    """
    country = (country_of_origin or '').strip().upper()
    if country and country != 'JP':
        return False

    if is_non_japanese_studio(studio):
        return False

    if extra_studios:
        for st in extra_studios:
            if is_non_japanese_studio(st):
                return False

    if anilist_relation_edges:
        for edge in anilist_relation_edges:
            if not isinstance(edge, dict):
                continue
            rel_type = str(edge.get('relationType') or '').upper()
            node = edge.get('node') or {}
            node_country = str(node.get('countryOfOrigin') or '').strip().upper()
            if not node_country or node_country == 'JP':
                continue
            # Si adapta obra original no japonesa (manhwa/manhua/novela china/coreana)
            # o es secuela/spin-off de una franquicia no japonesa
            if rel_type in ('ADAPTATION', 'SOURCE', 'PARENT', 'PREQUEL'):
                return False

    if linked_source_countries:
        for c in linked_source_countries:
            code = str(c or '').strip().upper()
            if code and code != 'JP':
                return False

    return True
