import json
import math
import os
import re
import logging
from pathlib import Path
from typing import List, Dict, Any, Set, Optional
from django.db.models import Q, F
from .models import Anime, AnimeRecommendation, ExternalReferenceMedia
from .tmdb_service import TMDB_TO_ANIME_GENRES

logger = logging.getLogger(__name__)

RECOMMENDER_WEIGHTS_PATH = Path(__file__).resolve().parent / 'data' / 'recommender_weights.json'

DEFAULT_RECOMMENDER_WEIGHTS: Dict[str, float] = {
    'tags_max_weight': 38.0,
    'genres_max_weight': 20.0,
    'corec_max_weight': 14.0,
    'studio_bonus': 8.0,
    'score_max_weight': 14.0,
    'popularity_max_weight': 6.0,
    'pacing_bonus': 5.0,
    'year_proximity_bonus': 3.0,
    'reference_boost_multiplier': 1.0,
    'reference_min_similarity': 0.28,
    'reference_user_blend': 0.45,
    'reference_specificity_bonus': 1.5,
}

RECOMMENDER_WEIGHT_BOUNDS: Dict[str, tuple[float, float]] = {
    'tags_max_weight': (0.0, 60.0),
    'genres_max_weight': (0.0, 40.0),
    'corec_max_weight': (0.0, 30.0),
    'studio_bonus': (0.0, 20.0),
    'score_max_weight': (0.0, 30.0),
    'popularity_max_weight': (0.0, 20.0),
    'pacing_bonus': (0.0, 15.0),
    'year_proximity_bonus': (0.0, 12.0),
    'reference_boost_multiplier': (0.0, 2.0),
    'reference_min_similarity': (0.0, 0.80),
    'reference_user_blend': (0.0, 1.0),
    'reference_specificity_bonus': (1.0, 2.5),
}

_WEIGHTS_CACHE: Dict[str, Any] = {'mtime': None, 'data': dict(DEFAULT_RECOMMENDER_WEIGHTS)}


def _sanitize_recommender_weights(raw: Optional[Dict[str, Any]]) -> Dict[str, float]:
    merged = dict(DEFAULT_RECOMMENDER_WEIGHTS)
    if isinstance(raw, dict):
        for key, (lo, hi) in RECOMMENDER_WEIGHT_BOUNDS.items():
            if key in raw and raw[key] is not None:
                try:
                    val = float(raw[key])
                    if math.isfinite(val):
                        merged[key] = round(max(lo, min(hi, val)), 2)
                except (TypeError, ValueError):
                    pass
    return merged


def get_recommender_weights() -> Dict[str, float]:
    """Lee los pesos activos del Recomendador IA desde disco con caché por mtime."""
    try:
        if RECOMMENDER_WEIGHTS_PATH.exists():
            mtime = os.path.getmtime(RECOMMENDER_WEIGHTS_PATH)
            if _WEIGHTS_CACHE['mtime'] != mtime:
                with open(RECOMMENDER_WEIGHTS_PATH, 'r', encoding='utf-8') as f:
                    parsed = json.load(f)
                _WEIGHTS_CACHE['data'] = _sanitize_recommender_weights(parsed)
                _WEIGHTS_CACHE['mtime'] = mtime
            return dict(_WEIGHTS_CACHE['data'])
    except Exception as exc:
        logger.warning('No se pudo leer recommender_weights.json, usando defaults: %s', exc)
    return dict(DEFAULT_RECOMMENDER_WEIGHTS)


def save_recommender_weights(raw_weights: Dict[str, Any]) -> Dict[str, float]:
    """Valida, persiste en disco y actualiza en memoria los pesos del Recomendador IA."""
    clean = _sanitize_recommender_weights(raw_weights)
    RECOMMENDER_WEIGHTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = RECOMMENDER_WEIGHTS_PATH.with_suffix('.tmp')
    with open(tmp_path, 'w', encoding='utf-8') as f:
        json.dump(clean, f, indent=2)
    os.replace(tmp_path, RECOMMENDER_WEIGHTS_PATH)
    _WEIGHTS_CACHE['data'] = dict(clean)
    _WEIGHTS_CACHE['mtime'] = os.path.getmtime(RECOMMENDER_WEIGHTS_PATH)
    return clean

# Regex estricto anti-secuelas para títulos en Romaji e Inglés
SEQUEL_TITLE_REGEX = re.compile(
    r'(?:'
    r'Season\s*[2-9]|'
    r'\b[2-9](?:nd|rd|th)\s+Season|'
    r'\bPart\s*[2-9]\b|'
    r'\bPart\s*(?:II|III|IV|V)\b|'
    r'\bCour\s*[2-9]\b|'
    r'Final\s*Season|'
    r'\b(?:2nd|3rd|4th)\s+(?:Stage|Series|Attack|Raid)\b|'
    r'(?<!Part\s)\b(?:II|III|IV)\b(?:\s*:|\s*$)|'
    r':\s*(?:Second|Third|Fourth)\s+|'
    r'Shippuuden|Shippuden|'
    r'Zoku\s+'
    r')',
    re.IGNORECASE
)

SPINOFF_TITLE_REGEX = re.compile(
    r'\b(?:'
    r'Specials?|Recap|Summary|Picture\s+Drama|Soushuuhen|'
    r'Memorial\s+Edition|Gaiden|Side\s+Story|Spin-?off|'
    r'Mini\s+Anime|Chibi|Prologue|Epilogue|All\s+Stars|'
    r'OVA|OAD|The\s+Origin|Thunderbolt'
    r')\b',
    re.IGNORECASE
)

ANIME_RELATION_FORMATS: Set[str] = {'TV', 'TV_SHORT', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', ''}


def is_spinoff_or_derivative_anime(
    anime: Anime,
    seen_ids: Optional[Set[int]] = None,
    allow_special_or_ova: bool = False,
) -> bool:
    """
    Detecta spin-offs, side-stories, películas recopilatorias/alternativas de una serie TV,
    precuelas/OVAs derivadas y cualquier entrega vinculada a una franquicia que el usuario ya vio.
    """
    rels = getattr(anime, 'relations_data', None)
    atype = str(getattr(anime, 'type', '') or '').upper().strip()
    if isinstance(rels, list):
        for rel in rels:
            if not isinstance(rel, dict):
                continue
            rtype = str(rel.get('relation_type') or rel.get('relationType') or '').upper().strip()
            rfmt = str(rel.get('format') or rel.get('type') or '').upper().strip()
            # 1. Si el usuario ya vio/tiene en lista CUALQUIER obra conectada en la cronología de esta franquicia -> excluir
            if seen_ids and rfmt in ANIME_RELATION_FORMATS:
                try:
                    rel_mid = int(rel.get('mal_id') or 0)
                    if rel_mid > 0 and rel_mid in seen_ids:
                        return True
                except (TypeError, ValueError):
                    pass
            # 2. PARENT = spin-off / side-story / especial derivado de una obra padre
            #    PREQUEL = continuación/secuela; SUMMARY / COMPILATION = recopilatorio
            if rtype in ('PARENT', 'PREQUEL', 'SUMMARY', 'COMPILATION') and rfmt in ANIME_RELATION_FORMATS:
                return True
            # 3. Película / OVA / Especial que es versión ALTERNATIVE de una serie TV (película recopilatoria o remake)
            if rtype == 'ALTERNATIVE' and atype in ('MOVIE', 'OVA', 'SPECIAL') and rfmt == 'TV':
                return True

    if not allow_special_or_ova:
        if atype in ('SPECIAL', 'MUSIC'):
            return True
        if anime.title and SPINOFF_TITLE_REGEX.search(anime.title):
            return True
        if anime.title_english and SPINOFF_TITLE_REGEX.search(anime.title_english):
            return True

    return False

# Equivalencias semánticas entre Tropos del Test y Tags oficiales de AniList
TROPE_TO_ANILIST_TAGS: Dict[str, List[str]] = {
    'power_scaling': ['Shounen', 'Super Power', 'Martial Arts', 'Cultivation', 'Tournament', 'Swordplay'],
    'enemies_lovers': ['Enemies to Lovers', 'Tsundere', 'Heterosexual', 'Love Triangle', 'Kuudere'],
    'mastermind': ['Anti-Hero', 'Battle Royale', 'Conspiracy', 'Politics', 'Crime', 'Detective', 'Gambling', 'Philosophy'],
    'time_travel': ['Time Manipulation', 'Time Skip', 'Alternate Universe', 'Cosmic Horror', 'Deja Vu'],
    'antihero': ['Anti-Hero', 'Revenge', 'Crime', 'Noir', 'Assassins', 'Gangs', 'Mafia', 'Morally Ambiguous'],
    'slice_cozy': ['Iyashikei', 'Cute Girls Doing Cute Things', 'Food', 'Rural', 'Outdoor', 'Family Life', 'Episodic'],
    'dark_fantasy': ['Dark Fantasy', 'Gore', 'Tragedy', 'Demons', 'Survival', 'Body Horror', 'Post-Apocalyptic'],
    'psychological_twist': ['Psychological', 'Plot Twist', 'Denpa', 'Memory Manipulation', 'Philosophy', 'Thriller', 'Mystery'],
}

# Equivalencias semánticas entre Keywords/Temas de Películas y Series (TMDb) y Tags de AniList
TMDB_KEYWORD_TO_ANILIST_TAGS: Dict[str, List[str]] = {
    # Ciencia ficción, Espacio y Cyberpunk
    'sueño': ['Memory Manipulation', 'Surreal Comedy', 'Denpa', 'Philosophy', 'Alternate Universe'],
    'dream': ['Memory Manipulation', 'Surreal Comedy', 'Denpa', 'Philosophy', 'Alternate Universe'],
    'subconsciente': ['Memory Manipulation', 'Philosophy', 'Psychological'],
    'cyberpunk': ['Cyberpunk', 'Artificial Intelligence', 'Dystopian', 'Cyborg', 'Augmented Reality'],
    'androide': ['Artificial Intelligence', 'Cyborg', 'Robots', 'Philosophy', 'Cyberpunk'],
    'robot': ['Robots', 'Real Robot', 'Super Robot', 'Artificial Intelligence'],
    'distopía': ['Dystopian', 'Conspiracy', 'Psychological', 'Survival'],
    'distopia': ['Dystopian', 'Conspiracy', 'Psychological', 'Survival'],
    'dystopia': ['Dystopian', 'Conspiracy', 'Psychological', 'Survival'],
    'espacio': ['Space', 'Space Opera', 'Aliens', 'Time Manipulation'],
    'space': ['Space', 'Space Opera', 'Aliens', 'Time Manipulation'],
    'tiempo': ['Time Manipulation', 'Alternate Universe', 'Tragedy'],
    'time': ['Time Manipulation', 'Alternate Universe', 'Tragedy'],
    'time travel': ['Time Manipulation', 'Alternate Universe', 'Time Skip'],
    'viaje en el tiempo': ['Time Manipulation', 'Alternate Universe', 'Time Skip'],
    'time loop': ['Time Manipulation', 'Tragedy', 'Mystery', 'Alternate Universe'],
    'bucle temporal': ['Time Manipulation', 'Tragedy', 'Mystery', 'Alternate Universe'],
    'mind-bending': ['Psychological', 'Plot Twist', 'Philosophy', 'Cosmic Horror'],
    'generations': ['Family Life', 'Time Skip', 'Historical', 'Mystery'],
    'generaciones': ['Family Life', 'Time Skip', 'Historical', 'Mystery'],
    'upside down': ['Alternate Universe', 'Cosmic Horror', 'Supernatural'],
    'laboratory': ['Sci-Fi', 'Conspiracy', 'Artificial Intelligence'],
    'laboratorio': ['Sci-Fi', 'Conspiracy', 'Artificial Intelligence'],
    'simulación': ['Virtual World', 'Artificial Intelligence', 'Cyberpunk', 'Philosophy'],
    'realidad virtual': ['Virtual World', 'Video Games', 'Augmented Reality', 'Cyberpunk'],
    'identidad': ['Philosophy', 'Memory Manipulation', 'Dissociative Identities', 'Primarily Adult Cast'],
    'alien': ['Aliens', 'Cosmic Horror', 'Space', 'Supernatural'],
    'extraterrestre': ['Aliens', 'Cosmic Horror', 'Space', 'Supernatural'],
    'portal': ['Isekai', 'Alternate Universe', 'Dimensional Travel', 'Magic'],
    'multiverso': ['Alternate Universe', 'Time Manipulation', 'Sci-Fi'],
    'multiverse': ['Alternate Universe', 'Time Manipulation', 'Sci-Fi'],

    # Crimen, Mafia, Drogas y Cárteles (ej: Breaking Bad, Narcos, Peaky Blinders, The Wire)
    'investigación': ['Detective', 'Crime', 'Noir', 'Conspiracy', 'Police'],
    'investigation': ['Detective', 'Crime', 'Noir', 'Conspiracy', 'Police'],
    'detective': ['Detective', 'Crime', 'Noir', 'Police', 'Episodic'],
    'crimen': ['Crime', 'Mafia', 'Gangs', 'Noir', 'Assassins', 'Anti-Hero'],
    'crime': ['Crime', 'Mafia', 'Gangs', 'Noir', 'Assassins', 'Anti-Hero'],
    'mafia': ['Mafia', 'Gangs', 'Crime', 'Noir', 'Underworld', 'Anti-Hero'],
    'cartel': ['Crime', 'Mafia', 'Drugs', 'Anti-Hero', 'Gangs', 'Tragedy'],
    'cártel': ['Crime', 'Mafia', 'Drugs', 'Anti-Hero', 'Gangs', 'Tragedy'],
    'droga': ['Drugs', 'Crime', 'Anti-Hero', 'Tragedy', 'Noir'],
    'drug': ['Drugs', 'Crime', 'Anti-Hero', 'Tragedy', 'Noir'],
    'meth': ['Drugs', 'Crime', 'Anti-Hero', 'Tragedy'],
    'metanfetamina': ['Drugs', 'Crime', 'Anti-Hero', 'Tragedy'],
    'gang': ['Gangs', 'Delinquents', 'Crime', 'Mafia', 'Action'],
    'pandilla': ['Gangs', 'Delinquents', 'Crime', 'Mafia', 'Action'],
    'corrupción': ['Politics', 'Crime', 'Conspiracy', 'Noir'],
    'corruption': ['Politics', 'Crime', 'Conspiracy', 'Noir'],
    'police': ['Police', 'Detective', 'Crime', 'Noir'],
    'policía': ['Police', 'Detective', 'Crime', 'Noir'],
    'serial killer': ['Serial Killer', 'Psychological', 'Detective', 'Noir', 'Tragedy'],
    'asesino en serie': ['Serial Killer', 'Psychological', 'Detective', 'Noir', 'Tragedy'],
    'venganza': ['Revenge', 'Anti-Hero', 'Tragedy', 'Assassins'],
    'revenge': ['Revenge', 'Anti-Hero', 'Tragedy', 'Assassins'],
    'conspiración': ['Conspiracy', 'Politics', 'Espionage', 'Thriller'],
    'conspiracy': ['Conspiracy', 'Politics', 'Espionage', 'Thriller'],
    'espionaje': ['Espionage', 'Conspiracy', 'Politics', 'Assassins'],
    'espionage': ['Espionage', 'Conspiracy', 'Politics', 'Assassins'],

    # Fantasía Épica, Alta Fantasía Medieval, Reinos, Dinastías y Política (ej: LOTR, Game of Thrones, Vikings, The Witcher)
    'lord of the rings': ['Medieval', 'Magic', 'Swordplay', 'Elf', 'Dark Fantasy', 'War', 'Travel', 'Royalty'],
    'señor de los anillos': ['Medieval', 'Magic', 'Swordplay', 'Elf', 'Dark Fantasy', 'War', 'Travel', 'Royalty'],
    'middle-earth': ['Medieval', 'Magic', 'Swordplay', 'Elf', 'Dark Fantasy', 'War', 'Travel'],
    'hobbit': ['Medieval', 'Magic', 'Swordplay', 'Elf', 'Dragons', 'Travel'],
    'sword and sorcery': ['Medieval', 'Magic', 'Swordplay', 'Dark Fantasy', 'Elf', 'War'],
    'orcs': ['Medieval', 'Elf', 'Magic', 'Dark Fantasy', 'Swordplay', 'War'],
    'orc': ['Medieval', 'Elf', 'Magic', 'Dark Fantasy', 'Swordplay', 'War'],
    'elves': ['Medieval', 'Elf', 'Magic', 'Dark Fantasy', 'Swordplay'],
    'elf': ['Medieval', 'Elf', 'Magic', 'Dark Fantasy', 'Swordplay'],
    'dwarf': ['Medieval', 'Elf', 'Magic', 'Swordplay', 'Travel'],
    'dwarves': ['Medieval', 'Elf', 'Magic', 'Swordplay', 'Travel'],
    'troll': ['Medieval', 'Magic', 'Monsters', 'Dark Fantasy'],
    'goblin': ['Medieval', 'Goblin', 'Dark Fantasy', 'Magic', 'Swordplay'],
    'quest': ['Travel', 'Medieval', 'Magic', 'Swordplay'],
    'throne': ['Royalty', 'Politics', 'War', 'Dark Fantasy', 'Medieval', 'Tragedy'],
    'trono': ['Royalty', 'Politics', 'War', 'Dark Fantasy', 'Medieval', 'Tragedy'],
    'kingdom': ['Medieval', 'Royalty', 'War', 'Politics', 'Swordplay', 'Fantasy'],
    'reino': ['Medieval', 'Royalty', 'War', 'Politics', 'Swordplay', 'Fantasy'],
    'medieval': ['Medieval', 'Swordplay', 'War', 'Dark Fantasy'],
    'dragon': ['Dragons', 'Dark Fantasy', 'Magic', 'Swordplay', 'Medieval'],
    'dragón': ['Dragons', 'Dark Fantasy', 'Magic', 'Swordplay', 'Medieval'],
    'viking': ['Vikings', 'Historical', 'Revenge', 'War', 'Swordplay', 'Primarily Adult Cast'],
    'vikingo': ['Vikings', 'Historical', 'Revenge', 'War', 'Swordplay', 'Primarily Adult Cast'],
    'empire': ['Politics', 'War', 'Military', 'Historical', 'Royalty'],
    'imperio': ['Politics', 'War', 'Military', 'Historical', 'Royalty'],
    'dynasty': ['Historical', 'Politics', 'Royalty', 'Family Life'],
    'dinastía': ['Historical', 'Politics', 'Royalty', 'Family Life'],
    'guerra': ['War', 'Military', 'Politics', 'Tragedy', 'Historical'],
    'war': ['War', 'Military', 'Politics', 'Tragedy', 'Historical'],
    'gladiator': ['Historical', 'Swordplay', 'War', 'Slavery', 'Revenge', 'Tournament', 'Primarily Adult Cast'],
    'gladiador': ['Historical', 'Swordplay', 'War', 'Slavery', 'Revenge', 'Tournament', 'Primarily Adult Cast'],
    'roman': ['Historical', 'War', 'Military', 'Politics', 'Swordplay', 'Tragedy'],
    'romano': ['Historical', 'War', 'Military', 'Politics', 'Swordplay', 'Tragedy'],
    'rome': ['Historical', 'War', 'Military', 'Politics', 'Swordplay'],
    'roma': ['Historical', 'War', 'Military', 'Politics', 'Swordplay'],
    'colosseum': ['Tournament', 'Martial Arts', 'Swordplay', 'Survival', 'Historical'],
    'coliseo': ['Tournament', 'Martial Arts', 'Swordplay', 'Survival', 'Historical'],
    'arena': ['Tournament', 'Martial Arts', 'Swordplay', 'Survival', 'Battle Royale'],
    'emperor': ['Politics', 'Royalty', 'Historical', 'Conspiracy', 'War'],
    'emperador': ['Politics', 'Royalty', 'Historical', 'Conspiracy', 'War'],
    'senate': ['Politics', 'Historical', 'Conspiracy', 'Royalty'],
    'senado': ['Politics', 'Historical', 'Conspiracy', 'Royalty'],
    'slave': ['Slavery', 'Revenge', 'Tragedy', 'Historical', 'Survival'],
    'esclavo': ['Slavery', 'Revenge', 'Tragedy', 'Historical', 'Survival'],
    'slavery': ['Slavery', 'Revenge', 'Tragedy', 'Historical'],
    'esclavitud': ['Slavery', 'Revenge', 'Tragedy', 'Historical'],
    'sword': ['Swordplay'],
    'espada': ['Swordplay'],
    'legion': ['Military', 'War', 'Historical'],
    'legión': ['Military', 'War', 'Historical'],
    'soldier': ['Military', 'War', 'Tragedy'],
    'soldado': ['Military', 'War', 'Tragedy'],
    'army': ['Military', 'War', 'Politics'],
    'ejército': ['Military', 'War', 'Politics'],
    'spartan': ['War', 'Historical', 'Military', 'Swordplay', 'Tragedy'],
    'espartano': ['War', 'Historical', 'Military', 'Swordplay', 'Tragedy'],
    'samurai': ['Samurai', 'Swordplay', 'Historical', 'War', 'Revenge'],
    'shogun': ['Samurai', 'Swordplay', 'Historical', 'Politics', 'War'],
    'feudal': ['Historical', 'Swordplay', 'War', 'Politics', 'Samurai'],
    'betrayal': ['Revenge', 'Tragedy', 'Politics'],
    'traición': ['Revenge', 'Tragedy', 'Politics'],
    'boarding school': ['Boarding School', 'School', 'Coming of Age'],
    'school of witchcraft': ['Boarding School', 'School', 'Magic', 'Fantasy', 'Witch'],
    'magic school': ['Boarding School', 'School', 'Magic', 'Fantasy'],
    'hogwarts': ['Boarding School', 'School', 'Magic', 'Fantasy', 'Witch'],
    'harry potter': ['Boarding School', 'School', 'Magic', 'Fantasy', 'Witch', 'Mystery'],
    'godfather': ['Mafia', 'Crime', 'Gangs', 'Noir', 'Primarily Adult Cast'],
    'padrino': ['Mafia', 'Crime', 'Gangs', 'Noir', 'Primarily Adult Cast'],
    'organized crime': ['Mafia', 'Crime', 'Gangs', 'Noir', 'Primarily Adult Cast'],
    'mobster': ['Mafia', 'Crime', 'Gangs', 'Noir', 'Primarily Adult Cast'],
    'gangster': ['Mafia', 'Crime', 'Gangs', 'Noir', 'Primarily Adult Cast'],
    'swashbuckler': ['Pirates', 'Ships', 'Swordplay', 'Travel', 'Adventure'],
    'caribbean': ['Pirates', 'Ships', 'Travel', 'Adventure'],
    'magic': ['Magic', 'Fantasy', 'Witch', 'Supernatural'],
    'magia': ['Magic', 'Fantasy', 'Witch', 'Supernatural'],
    'witch': ['Witch', 'Magic', 'Dark Fantasy', 'Supernatural'],
    'bruja': ['Witch', 'Magic', 'Dark Fantasy', 'Supernatural'],

    # Misterio, Sobrenatural, Desapariciones y Horror Cósmico (ej: Dark, Stranger Things, Lost)
    'missing': ['Mystery', 'Plot Twist', 'Cosmic Horror', 'Rural', 'Family Life'],
    'desaparecido': ['Mystery', 'Plot Twist', 'Cosmic Horror', 'Rural', 'Family Life'],
    'supernatural': ['Supernatural', 'Urban Fantasy', 'Cosmic Horror', 'Demons'],
    'sobrenatural': ['Supernatural', 'Urban Fantasy', 'Cosmic Horror', 'Demons'],
    'monster': ['Monsters', 'Body Horror', 'Dark Fantasy', 'Survival'],
    'monstruo': ['Monsters', 'Body Horror', 'Dark Fantasy', 'Survival'],
    'curse': ['Curse', 'Supernatural', 'Dark Fantasy', 'Tragedy'],
    'maldición': ['Curse', 'Supernatural', 'Dark Fantasy', 'Tragedy'],

    # Supervivencia, Apocalipsis y Zombis (ej: The Walking Dead, The Last of Us)
    'supervivencia': ['Survival', 'Post-Apocalyptic', 'Battle Royale', 'Death Game'],
    'survival': ['Survival', 'Post-Apocalyptic', 'Battle Royale', 'Death Game'],
    'zombie': ['Zombie', 'Post-Apocalyptic', 'Survival', 'Horror', 'Gore'],
    'zombi': ['Zombie', 'Post-Apocalyptic', 'Survival', 'Horror', 'Gore'],
    'apocalypse': ['Post-Apocalyptic', 'Dystopian', 'Survival', 'Tragedy'],
    'apocalipsis': ['Post-Apocalyptic', 'Dystopian', 'Survival', 'Tragedy'],
    'virus': ['Post-Apocalyptic', 'Survival', 'Tragedy', 'Body Horror'],

    # Superhéroes, Cómics y Vigilantes (ej: Spider-Man, Batman, Superman, Iron Man, The Boys, Avengers)
    'superhero': ['Superhero', 'Super Power', 'Urban Fantasy', 'Urban'],
    'superhéroe': ['Superhero', 'Super Power', 'Urban Fantasy', 'Urban'],
    'superheroes': ['Superhero', 'Super Power', 'Urban Fantasy', 'Urban'],
    'superhéroes': ['Superhero', 'Super Power', 'Urban Fantasy', 'Urban'],
    'spiderman': ['Superhero', 'Super Power', 'School', 'Urban Fantasy', 'Urban', 'Male Protagonist'],
    'spider-man': ['Superhero', 'Super Power', 'School', 'Urban Fantasy', 'Urban', 'Male Protagonist'],
    'spider': ['Superhero', 'Super Power', 'Urban Fantasy', 'Urban'],
    'peter parker': ['Superhero', 'Super Power', 'School', 'Male Protagonist'],
    'batman': ['Superhero', 'Vigilante', 'Detective', 'Noir', 'Crime', 'Primarily Adult Cast'],
    'superman': ['Superhero', 'Super Power', 'Aliens', 'Male Protagonist'],
    'iron man': ['Superhero', 'Super Power', 'Cyborg', 'Robots'],
    'avengers': ['Superhero', 'Super Power', 'Ensemble Cast', 'Urban Fantasy'],
    'vengadores': ['Superhero', 'Super Power', 'Ensemble Cast', 'Urban Fantasy'],
    'marvel': ['Superhero', 'Super Power', 'Urban Fantasy', 'Action'],
    'dc comics': ['Superhero', 'Super Power', 'Urban Fantasy', 'Action'],
    'superpower': ['Super Power', 'Superhero', 'Urban Fantasy'],
    'superpoder': ['Super Power', 'Superhero', 'Urban Fantasy'],
    'superpoderes': ['Super Power', 'Superhero', 'Urban Fantasy'],
    'vigilante': ['Anti-Hero', 'Crime', 'Noir', 'Revenge', 'Police', 'Vigilante'],
    'tokusatsu': ['Tokusatsu', 'Henshin', 'Superhero'],
    'kamen rider': ['Tokusatsu', 'Henshin', 'Superhero'],

    # Psicológico, Nihilismo y Juegos Mentales
    'psicológico': ['Psychological', 'Philosophy', 'Tragedy', 'Denpa', 'Plot Twist'],
    'psychological': ['Psychological', 'Philosophy', 'Tragedy', 'Denpa', 'Plot Twist'],
    'nihilismo': ['Philosophy', 'Anti-Hero', 'Tragedy', 'Noir'],
    'mind game': ['Philosophy', 'Psychological', 'Plot Twist', 'Gambling'],
    'juegos mentales': ['Philosophy', 'Psychological', 'Plot Twist', 'Gambling'],
    # Espacio, Sci-Fi y Relatividad (ej: Interstellar, The Martian, Dune, Star Wars, Arrival)
    'espacial': ['Space', 'Space Opera', 'Sci-Fi', 'Survival', 'Philosophy'],
    'espaciales': ['Space', 'Space Opera', 'Sci-Fi', 'Survival', 'Philosophy'],
    'agujero de gusano': ['Space', 'Time Manipulation', 'Sci-Fi', 'Philosophy', 'Space Opera'],
    'wormhole': ['Space', 'Time Manipulation', 'Sci-Fi', 'Philosophy', 'Space Opera'],
    'agujero negro': ['Space', 'Time Manipulation', 'Sci-Fi', 'Philosophy'],
    'black hole': ['Space', 'Time Manipulation', 'Sci-Fi', 'Philosophy'],
    'interestelar': ['Space', 'Space Opera', 'Time Manipulation', 'Sci-Fi', 'Philosophy'],
    'interstellar': ['Space', 'Space Opera', 'Time Manipulation', 'Sci-Fi', 'Philosophy'],
    'spacecraft': ['Space', 'Space Opera', 'Sci-Fi', 'Survival'],
    'spaceship': ['Space', 'Space Opera', 'Sci-Fi'],
    'space travel': ['Space', 'Space Opera', 'Sci-Fi', 'Travel'],
    'space station': ['Space', 'Space Opera', 'Sci-Fi'],
    'astronaut': ['Space', 'Sci-Fi', 'Survival', 'Work'],
    'astronauta': ['Space', 'Sci-Fi', 'Survival', 'Work'],
    'cosmos': ['Space', 'Space Opera', 'Philosophy', 'Sci-Fi'],
    'universo': ['Space', 'Space Opera', 'Sci-Fi', 'Philosophy'],
    'time paradox': ['Time Manipulation', 'Sci-Fi', 'Psychological', 'Plot Twist'],
    'time warp': ['Time Manipulation', 'Sci-Fi', 'Space'],
    'time-manipulation': ['Time Manipulation', 'Sci-Fi', 'Psychological'],
    'gravedad': ['Space', 'Sci-Fi', 'Survival'],
    'gravity': ['Space', 'Sci-Fi', 'Survival'],
    'ciencia ficción': ['Sci-Fi', 'Space', 'Philosophy'],
    'estrategia': ['Military', 'Politics', 'Philosophy', 'War'],
    'strategy': ['Military', 'Politics', 'Philosophy', 'War'],

    # Música, Baile y Artes Escénicas (ej: La La Land, Bohemian Rhapsody, Whiplash, Coco)
    'music': ['Music', 'Band', 'Musical', 'Performing Arts'],
    'música': ['Music', 'Band', 'Musical', 'Performing Arts'],
    'musician': ['Music', 'Band', 'Performing Arts'],
    'músico': ['Music', 'Band', 'Performing Arts'],
    'musical': ['Musical', 'Music', 'Performing Arts'],
    'jazz': ['Music', 'Band', 'Performing Arts'],
    'singer': ['Music', 'Idol', 'Performing Arts'],
    'cantante': ['Music', 'Idol', 'Performing Arts'],
    'concert': ['Music', 'Band', 'Idol', 'Performing Arts'],
    'concierto': ['Music', 'Band', 'Idol', 'Performing Arts'],
    'dance': ['Dancing', 'Music', 'Performing Arts'],
    'dancing': ['Dancing', 'Music', 'Performing Arts'],
    'baile': ['Dancing', 'Music', 'Performing Arts'],
    'piano': ['Music', 'Classical Music', 'Performing Arts'],
    'orchestra': ['Music', 'Classical Music', 'Performing Arts'],
    'rock band': ['Band', 'Music', 'Rock Music'],
    'rock music': ['Rock Music', 'Band', 'Music'],

    # Deportes y Competencia (ej: Rocky, Rush, Creed, Karate Kid, Ford v Ferrari)
    'boxing': ['Boxing', 'Sports', 'Martial Arts', 'Tournament'],
    'boxer': ['Boxing', 'Sports', 'Martial Arts'],
    'boxeo': ['Boxing', 'Sports', 'Martial Arts', 'Tournament'],
    'basketball': ['Basketball', 'Sports', 'School Club', 'Tournament'],
    'baloncesto': ['Basketball', 'Sports', 'School Club', 'Tournament'],
    'football': ['Football', 'Sports', 'Tournament'],
    'soccer': ['Football', 'Sports', 'School Club', 'Tournament'],
    'fútbol': ['Football', 'Sports', 'School Club', 'Tournament'],
    'baseball': ['Baseball', 'Sports', 'School Club', 'Tournament'],
    'béisbol': ['Baseball', 'Sports', 'School Club', 'Tournament'],
    'tennis': ['Tennis', 'Sports', 'School Club', 'Tournament'],
    'racing': ['Cars', 'Motorcycles', 'Sports', 'Tournament'],
    'carreras': ['Cars', 'Motorcycles', 'Sports', 'Tournament'],
    'martial arts': ['Martial Arts', 'Tournament', 'Action'],
    'artes marciales': ['Martial Arts', 'Tournament', 'Action'],
    'karate': ['Martial Arts', 'Sports', 'Tournament'],
    'kung fu': ['Martial Arts', 'Action', 'Historical'],
    'wrestling': ['Wrestling', 'Sports', 'Martial Arts'],
    'athlete': ['Sports', 'Athletics', 'Tournament'],
    'sport': ['Sports', 'Tournament'],
    'deporte': ['Sports', 'Tournament'],

    # Naturaleza, Animales, Dinosaurios, Islas y Piratas (ej: Jurassic World, The Lion King, Pirates of the Caribbean)
    'dinosaur': ['Dinosaurs', 'Survival', 'Animals', 'Outdoor'],
    'dinosaurio': ['Dinosaurs', 'Survival', 'Animals', 'Outdoor'],
    'velociraptor': ['Dinosaurs', 'Survival', 'Animals'],
    'jurassic': ['Dinosaurs', 'Survival', 'Animals', 'Science Fiction'],
    'island': ['Survival', 'Outdoor', 'Travel', 'Lost Civilization'],
    'isla': ['Survival', 'Outdoor', 'Travel', 'Lost Civilization'],
    'jungle': ['Outdoor', 'Survival', 'Animals', 'Travel'],
    'selva': ['Outdoor', 'Survival', 'Animals', 'Travel'],
    'animal': ['Animals', 'Anthropomorphism', 'Outdoor'],
    'lion': ['Animals', 'Royalty', 'Coming of Age', 'Tragedy'],
    'león': ['Animals', 'Royalty', 'Coming of Age', 'Tragedy'],
    'wolf': ['Animals', 'Outdoor', 'Mythology'],
    'lobo': ['Animals', 'Outdoor', 'Mythology'],
    'dog': ['Animals', 'Family Life', 'Iyashikei'],
    'perro': ['Animals', 'Family Life', 'Iyashikei'],
    'pirate': ['Pirates', 'Ships', 'Travel', 'Adventure'],
    'pirata': ['Pirates', 'Ships', 'Travel', 'Adventure'],
    'treasure': ['Travel', 'Lost Civilization', 'Adventure'],
    'tesoro': ['Travel', 'Lost Civilization', 'Adventure'],
    'ocean': ['Ships', 'Travel', 'Outdoor'],
    'océano': ['Ships', 'Travel', 'Outdoor'],

    # Drama Humano, Amistad, Coming of Age, Escuela, Prisión y Trabajo (ej: Forrest Gump, Intouchables, Shawshank)
    'friendship': ['Coming of Age', 'Iyashikei'],
    'amistad': ['Coming of Age', 'Iyashikei'],
    'coming of age': ['Coming of Age', 'School', 'Drama'],
    'adolescence': ['Coming of Age', 'School'],
    'high school': ['School', 'Coming of Age', 'School Club'],
    'secundaria': ['School', 'Coming of Age', 'School Club'],
    'college': ['College', 'Coming of Age', 'Primarily Adult Cast'],
    'university': ['College', 'Coming of Age', 'Primarily Adult Cast'],
    'universidad': ['College', 'Coming of Age', 'Primarily Adult Cast'],
    'teacher': ['Teacher', 'School', 'Coming of Age'],
    'profesor': ['Teacher', 'School', 'Coming of Age'],
    'orphan': ['Orphan', 'Coming of Age', 'Tragedy', 'Family Life'],
    'huérfano': ['Orphan', 'Coming of Age', 'Tragedy', 'Family Life'],
    'loss of loved one': ['Tragedy', 'Coming of Age', 'Drama'],
    'grief': ['Tragedy', 'Drama', 'Philosophy'],
    'duelo': ['Tragedy', 'Drama', 'Philosophy'],
    'prison': ['Prison', 'Crime', 'Survival', 'Primarily Adult Cast'],
    'prisión': ['Prison', 'Crime', 'Survival', 'Primarily Adult Cast'],
    'escape': ['Survival', 'Prison', 'Crime', 'Fugitive'],
    'fuga': ['Survival', 'Prison', 'Crime', 'Fugitive'],
    'lawyer': ['Work', 'Crime', 'Politics', 'Primarily Adult Cast'],
    'abogado': ['Work', 'Crime', 'Politics', 'Primarily Adult Cast'],
    'journalist': ['Work', 'Conspiracy', 'Mystery', 'Primarily Adult Cast'],
    'periodista': ['Work', 'Conspiracy', 'Mystery', 'Primarily Adult Cast'],
    'workplace': ['Work', 'Office', 'Primarily Adult Cast'],
    'office': ['Office', 'Work', 'Primarily Adult Cast'],
    'oficina': ['Office', 'Work', 'Primarily Adult Cast'],
    'based on true story': ['Biographical', 'Historical', 'Drama'],
    'biography': ['Biographical', 'Historical', 'Drama'],
    'biopic': ['Biographical', 'Historical', 'Drama'],

    # Gastronomía y Medicina (ej: Ratatouille, The Bear, House M.D., Grey's Anatomy)
    'chef': ['Food', 'Work', 'Primarily Adult Cast'],
    'cooking': ['Food', 'Work', 'Iyashikei'],
    'cocina': ['Food', 'Work', 'Iyashikei'],
    'restaurant': ['Food', 'Work', 'Iyashikei'],
    'restaurante': ['Food', 'Work', 'Iyashikei'],
    'doctor': ['Medicine', 'Work', 'Primarily Adult Cast'],
    'médico': ['Medicine', 'Work', 'Primarily Adult Cast'],
    'hospital': ['Medicine', 'Work', 'Drama'],
    'surgeon': ['Medicine', 'Work', 'Drama'],
    'medicine': ['Medicine', 'Work'],
    'medicina': ['Medicine', 'Work'],

    # Psíquicos, IA, Vampiros, Fantasmas, Atracos, Western y Espías (ej: Lucy, John Wick, Ocean's 11, Twilight)
    'telepathy': ['Esper', 'Super Power', 'Psychological'],
    'telepatía': ['Esper', 'Super Power', 'Psychological'],
    'telekinesis': ['Esper', 'Super Power', 'Action'],
    'psychic': ['Esper', 'Super Power', 'Psychological', 'Supernatural'],
    'psíquico': ['Esper', 'Super Power', 'Psychological', 'Supernatural'],
    'artificial intelligence': ['Artificial Intelligence', 'Cyberpunk', 'Philosophy', 'Robots'],
    'inteligencia artificial': ['Artificial Intelligence', 'Cyberpunk', 'Philosophy', 'Robots'],
    'dna': ['Sci-Fi', 'Medicine', 'Survival', 'Body Horror'],
    'vampire': ['Vampire', 'Supernatural', 'Dark Fantasy', 'Gore'],
    'vampiro': ['Vampire', 'Supernatural', 'Dark Fantasy', 'Gore'],
    'ghost': ['Ghost', 'Supernatural'],
    'fantasma': ['Ghost', 'Supernatural'],
    'haunted': ['Ghost', 'Horror', 'Supernatural', 'Mystery'],
    'heist': ['Crime', 'Conspiracy', 'Noir', 'Guns'],
    'atraco': ['Crime', 'Conspiracy', 'Noir', 'Guns'],
    'robbery': ['Crime', 'Guns', 'Noir'],
    'thief': ['Crime', 'Fugitive', 'Action'],
    'ladrón': ['Crime', 'Fugitive', 'Action'],
    'assassin': ['Assassins', 'Crime', 'Guns', 'Action'],
    'asesino': ['Assassins', 'Crime', 'Guns', 'Action'],
    'hitman': ['Assassins', 'Crime', 'Guns', 'Noir'],
    'spy': ['Espionage', 'Conspiracy', 'Guns', 'Action'],
    'espía': ['Espionage', 'Conspiracy', 'Guns', 'Action'],
    'secret agent': ['Espionage', 'Conspiracy', 'Guns', 'Action'],
    'western': ['Guns', 'Historical', 'Travel', 'Outlaw'],
    'cowboy': ['Guns', 'Historical', 'Travel'],
    'bounty hunter': ['Guns', 'Crime', 'Travel', 'Primarily Adult Cast'],
    'kidnapping': ['Crime', 'Thriller', 'Suspense'],
    'secuestro': ['Crime', 'Thriller', 'Suspense'],
    'cult': ['Cult', 'Conspiracy', 'Psychological', 'Horror'],
    'secta': ['Cult', 'Conspiracy', 'Psychological', 'Horror'],
    'wizard': ['Magic', 'Fantasy', 'Mythology'],
    'mago': ['Magic', 'Fantasy', 'Mythology'],

    # Romance, Familia, Cuentos, Parodia y Viajes (ej: Toy Story, Shrek, Titanic, About Time)
    'romantic comedy': ['Romance', 'Heterosexual', 'Slapstick', 'Comedy'],
    'love triangle': ['Love Triangle', 'Romance', 'Drama'],
    'first love': ['Romance', 'Coming of Age', 'School'],
    'primer amor': ['Romance', 'Coming of Age', 'School'],
    'marriage': ['Family Life', 'Romance', 'Primarily Adult Cast'],
    'matrimonio': ['Family Life', 'Romance', 'Primarily Adult Cast'],
    'fairy tale': ['Fairy Tale', 'Magic', 'Fantasy', 'Mythology'],
    'cuento de hadas': ['Fairy Tale', 'Magic', 'Fantasy', 'Mythology'],
    'princess': ['Royalty', 'Fairy Tale', 'Fantasy'],
    'princesa': ['Royalty', 'Fairy Tale', 'Fantasy'],
    'toy': ['Kids', 'Anthropomorphism', 'Coming of Age'],
    'juguete': ['Kids', 'Anthropomorphism', 'Coming of Age'],
    'satire': ['Satire', 'Parody', 'Comedy', 'Politics'],
    'sátira': ['Satire', 'Parody', 'Comedy', 'Politics'],
    'parody': ['Parody', 'Satire', 'Slapstick', 'Meta'],
    'parodia': ['Parody', 'Satire', 'Slapstick', 'Meta'],
    'road trip': ['Travel', 'Coming of Age', 'Outdoor'],
    'viaje': ['Travel', 'Coming of Age', 'Outdoor'],
}

_OFFICIAL_ANILIST_TAGS_CACHE: Optional[Dict[str, str]] = None


def _get_official_anilist_tags_map() -> Dict[str, str]:
    """Construye y cachea el diccionario de tags oficiales de AniList presentes en la BD."""
    global _OFFICIAL_ANILIST_TAGS_CACHE
    if _OFFICIAL_ANILIST_TAGS_CACHE is not None:
        return _OFFICIAL_ANILIST_TAGS_CACHE

    tag_map: Dict[str, str] = {}
    try:
        for tags_list in Anime.objects.exclude(tags_data=[]).values_list('tags_data', flat=True).iterator(chunk_size=1500):
            if not isinstance(tags_list, list):
                continue
            for t in tags_list:
                if not isinstance(t, dict) or t.get('spoiler'):
                    continue
                name = str(t.get('name') or '').strip()
                nl = name.lower()
                if len(nl) >= 4 and nl not in tag_map:
                    tag_map[nl] = name
    except Exception as exc:
        logger.warning('No se pudo indexar tags oficiales de AniList: %s', exc)
    _OFFICIAL_ANILIST_TAGS_CACHE = tag_map
    return tag_map


GENERIC_REFERENCE_TAGS: Set[str] = {
    'action',
    'adventure',
    'drama',
    'comedy',
    'fantasy',
    'anti-hero',
    'male protagonist',
    'female protagonist',
    'primarily male cast',
    'primarily teen cast',
    'ensemble cast',
    'shounen',
    'seinen',
    'tragedy',
    'family life',
}


def _resolve_external_reference(raw_title: str, tmdb_id: Any = None) -> Optional[ExternalReferenceMedia]:
    """Resuelve ExternalReferenceMedia manejando títulos con paréntesis/años (ej: 'Gladiador (Gladiator)')."""
    if tmdb_id is not None:
        try:
            obj = ExternalReferenceMedia.objects.filter(tmdb_id=int(tmdb_id)).first()
            if obj:
                return obj
        except (ValueError, TypeError):
            pass

    title_str = (raw_title or '').strip()
    if not title_str:
        return None

    # Extraer variantes: completo, contenido entre paréntesis (si no es año), parte previa a paréntesis
    variants: List[str] = [title_str]
    paren_matches = re.findall(r'\(([^)]+)\)', title_str)
    for pm in paren_matches:
        pm_clean = pm.strip()
        if pm_clean and not re.fullmatch(r'\d{4}', pm_clean) and pm_clean not in variants:
            variants.append(pm_clean)
    base_no_paren = re.sub(r'\s*\([^)]*\)\s*', ' ', title_str).strip()
    if base_no_paren and base_no_paren not in variants:
        variants.append(base_no_paren)

    # 1. Coincidencia exacta ordenada por popularidad (vote_count desc para preferir Gladiator 2000 sobre 1992)
    for v in variants:
        obj = (
            ExternalReferenceMedia.objects.filter(Q(title__iexact=v) | Q(original_title__iexact=v))
            .order_by('-vote_count')
            .first()
        )
        if obj:
            return obj

    # 2. Coincidencia parcial tolerante
    for v in variants:
        if len(v) < 3:
            continue
        obj = (
            ExternalReferenceMedia.objects.filter(
                Q(title__icontains=v) | Q(original_title__icontains=v) | Q(title__icontains=v.replace('-', ' '))
            )
            .order_by('-vote_count')
            .first()
        )
        if obj:
            return obj

    # 3. Normalización alfanumérica (ej: 'spiderman' -> 'Spider-Man')
    norm_clean = re.sub(r'[^a-zA-Z0-9]', '', variants[-1].lower())
    if len(norm_clean) >= 4:
        for top_m in ExternalReferenceMedia.objects.filter(title__icontains=variants[-1][:4]).order_by('-vote_count')[:40]:
            top_clean = re.sub(r'[^a-zA-Z0-9]', '', (top_m.title or '').lower())
            if norm_clean in top_clean or top_clean in norm_clean:
                return top_m
    return None


STRICT_REF_GENRE_MAP: Dict[str, List[str]] = {
    'Action': ['Action'],
    'Acción': ['Action'],
    'Adventure': ['Adventure'],
    'Aventura': ['Adventure'],
    'Drama': ['Drama'],
    'Comedy': ['Comedy'],
    'Comedia': ['Comedy'],
    'Science Fiction': ['Sci-Fi'],
    'Ciencia ficción': ['Sci-Fi'],
    'Sci-Fi & Fantasy': ['Sci-Fi', 'Fantasy'],
    'Fantasy': ['Fantasy'],
    'Fantasía': ['Fantasy'],
    'Horror': ['Horror'],
    'Terror': ['Horror'],
    'Mystery': ['Mystery'],
    'Misterio': ['Mystery'],
    'Romance': ['Romance'],
    'Thriller': ['Thriller', 'Suspense'],
    'Suspense': ['Suspense', 'Thriller'],
    'Crime': ['Crime'],
    'Crimen': ['Crime'],
    'Animation': [],
    'Animación': [],
    'Family': ['Slice of Life'],
    'Familia': ['Slice of Life'],
    'History': ['Historical'],
    'Historia': ['Historical'],
    'War': ['War'],
    'Bélica': ['War'],
    'War & Politics': ['War', 'Politics'],
    'Music': ['Music'],
    'Música': ['Music'],
    'Western': ['Action', 'Adventure'],
}


def _extract_reference_profile(
    ref_item: Dict[str, Any],
    seen_ids: Set[int],
    seen_title_prefixes: List[str],
) -> Optional[Dict[str, Any]]:
    """Extrae la huella semántica completa (géneros, tags específicos/genéricos, co-recs, estudio) de una obra referencia."""
    if not isinstance(ref_item, dict):
        return None
    ref_title = str(ref_item.get('title') or ref_item.get('original_title') or ref_item.get('originalTitle') or '').strip()
    if not ref_title and not ref_item.get('mal_id'):
        return None

    ref_kind = str(ref_item.get('kind', 'movie')).lower()
    ref_genres: Set[str] = set()
    ref_tags: Dict[str, str] = {}
    ref_co_recs: Dict[int, int] = {}
    ref_studio: str = ''

    if ref_kind == 'anime' and ref_item.get('mal_id'):
        try:
            ref_mal_id = int(ref_item['mal_id'])
            seen_ids.add(ref_mal_id)
            ref_anime_obj = Anime.objects.filter(mal_id=ref_mal_id).only(
                'mal_id', 'title', 'studio', 'genres', 'tags_data'
            ).first()
            if ref_anime_obj:
                ref_title = ref_anime_obj.title or ref_title
                if len(ref_title) >= 5:
                    seen_title_prefixes.append(ref_title.lower().strip())
                if ref_anime_obj.studio:
                    ref_studio = ref_anime_obj.studio
                if isinstance(ref_anime_obj.genres, list):
                    for g in ref_anime_obj.genres:
                        ref_genres.add(g)
                if isinstance(ref_anime_obj.tags_data, list):
                    for t in ref_anime_obj.tags_data:
                        if not t.get('spoiler') and t.get('name'):
                            ref_tags[t['name'].lower()] = t['name']
                for cr in AnimeRecommendation.objects.filter(source_id=ref_mal_id).values('target_id', 'strength'):
                    tid = cr['target_id']
                    if tid not in seen_ids:
                        ref_co_recs[tid] = ref_co_recs.get(tid, 0) + cr['strength']
        except (ValueError, TypeError):
            pass
    else:
        ext_obj = _resolve_external_reference(ref_title, ref_item.get('tmdb_id') or ref_item.get('id'))
        genres_pool = list(ref_item.get('genres', []) or [])
        if ext_obj and ext_obj.genres:
            for g in ext_obj.genres:
                if g not in genres_pool:
                    genres_pool.append(g)

        for mg in genres_pool:
            mapped_gs = STRICT_REF_GENRE_MAP.get(mg)
            if mapped_gs is None:
                mapped_gs = TMDB_TO_ANIME_GENRES.get(mg, [mg])
            for ag in mapped_gs:
                if ag:
                    ref_genres.add(ag)

        overview_text = str(ref_item.get('overview') or '')
        if ext_obj and ext_obj.overview:
            overview_text = f"{overview_text} {ext_obj.overview}".strip()

        raw_kws = list(ref_item.get('keywords', []) or [])
        if ext_obj and ext_obj.keywords:
            raw_kws.extend(ext_obj.keywords)

        title_lower = f"{ref_title} {getattr(ext_obj, 'original_title', '') if ext_obj else ''}".lower()
        kws_lower_list = [str(k).lower().strip() for k in raw_kws if str(k).strip()]
        ref_ov = f"{overview_text} {title_lower}".lower()

        # Identificar Tags Ancla (núcleo temático de la obra desde el título o keywords definitorias)
        anchor_tags: Dict[str, str] = {}
        ANCHOR_TAG_SET: Set[str] = {
            'mafia', 'yakuza', 'gangs', 'crime',
            'pirates', 'ships',
            'cyberpunk', 'artificial intelligence', 'robots', 'mecha',
            'space', 'space opera',
            'medieval', 'elf', 'dragons', 'dark fantasy',
            'magic', 'boarding school',
            'superhero', 'super power',
            'vampire', 'zombie', 'samurai', 'ninja',
            'boxing', 'basketball', 'football', 'baseball', 'tennis', 'cars', 'wrestling', 'martial arts',
            'dinosaurs', 'music', 'band', 'dancing', 'food', 'medicine', 'prison', 'detective', 'espionage', 'gambling',
            'time manipulation', 'vikings', 'slavery',
        }

        # Pre-check si la obra es claramente Mafia/Piratas para evitar que 'empire' / 'british empire' contamine con War/Military
        has_mafia_or_pirate_signal = any(
            sig in title_lower or any(sig in kl for kl in kws_lower_list)
            for sig in ('mafia', 'godfather', 'padrino', 'organized crime', 'gangster', 'mobster', 'pirate', 'pirata', 'swashbuckler', 'caribbean')
        )
        has_music_genre = 'Music' in ref_genres

        for kw_key, mapped_tags in TMDB_KEYWORD_TO_ANILIST_TAGS.items():
            # Evitar fuga de 'empire'/'imperio' en obras de Mafia o Piratas sin género bélico
            if kw_key in ('empire', 'imperio') and has_mafia_or_pirate_signal and 'War' not in ref_genres:
                continue

            matched_in_title = (
                bool(re.search(r'\b' + re.escape(kw_key) + r'\b', title_lower))
                if len(kw_key) <= 5
                else (kw_key in title_lower)
            )
            matched_in_kw = False
            if kws_lower_list:
                for kl in kws_lower_list:
                    if kw_key == 'musical' and 'play or musical' in kl:
                        continue
                    if kw_key == kl:
                        matched_in_kw = True
                        break
                    if len(kw_key) > 5 and re.search(r'\b' + re.escape(kw_key) + r'\b', kl):
                        matched_in_kw = True
                        break
                    if kw_key in ('crime', 'crimen') and 'war crime' in kl:
                        continue
                    if len(kw_key) == 5 and re.search(r'\b' + re.escape(kw_key) + r'\b', kl):
                        matched_in_kw = True
                        break

            matched_in_ov = False
            if not matched_in_title and not matched_in_kw:
                if len(kw_key) <= 5:
                    if re.search(r'\b' + re.escape(kw_key) + r'\b', ref_ov):
                        matched_in_ov = True
                else:
                    if kw_key in ref_ov:
                        matched_in_ov = True

            if matched_in_title or matched_in_kw or matched_in_ov:
                for mt in mapped_tags:
                    mtl = mt.lower()
                    # No inyectar tags musicales por accidente si no hay género Music ni keyword musical explícita
                    if mtl in ('band', 'music', 'musical', 'rock music', 'performing arts') and not has_music_genre and kw_key not in ('musician', 'músico', 'singer', 'cantante', 'concert', 'concierto', 'jazz', 'musical', 'piano', 'orchestra', 'rock band', 'rock music'):
                        continue
                    ref_tags[mtl] = mt
                    # Los primeros 2 tags de una coincidencia en título o keyword definitoria se promueven a Tags Ancla
                    if (matched_in_title or matched_in_kw) and mtl in ANCHOR_TAG_SET:
                        anchor_tags[mtl] = mt

        # Cruce automático directo: si una keyword de TMDb coincide con un tag oficial de AniList, agregarlo
        if kws_lower_list:
            official_tags = _get_official_anilist_tags_map()
            for kl in kws_lower_list:
                candidates_k = [kl]
                if kl.endswith('s') and len(kl) > 4:
                    candidates_k.append(kl[:-1])
                elif len(kl) > 4:
                    candidates_k.append(kl + 's')
                for ck in candidates_k:
                    if ck in official_tags:
                        ref_tags[ck] = official_tags[ck]
                        if ck in ANCHOR_TAG_SET:
                            anchor_tags[ck] = official_tags[ck]
                        break

        # Reglas de limpieza de ruido y coherencia de subgénero (anti_tags)
        anti_tags: Set[str] = set()
        if 'mafia' in anchor_tags:
            for noisy in ('war', 'military', 'royalty', 'historical'):
                if 'War' not in ref_genres and 'Historical' not in ref_genres:
                    ref_tags.pop(noisy, None)
            anchor_tags = {k: v for k, v in anchor_tags.items() if k in ('mafia', 'crime', 'gangs', 'yakuza', 'noir')}

        if 'pirates' in anchor_tags:
            for noisy in ('politics', 'war', 'military', 'royalty'):
                ref_tags.pop(noisy, None)
            anchor_tags = {k: v for k, v in anchor_tags.items() if k in ('pirates', 'ships')}

        if 'medieval' in anchor_tags or 'elf' in anchor_tags:
            if not any(k in title_lower or any(k in kl for kl in kws_lower_list) for k in ('china', 'chinese', 'wuxia', 'cultivation', 'kung fu', 'samurai', 'japan')):
                anti_tags.update({'cultivation', 'wuxia', 'xianxia'})

        if ('boarding school' in ref_tags or 'magic' in anchor_tags) and ('school' in ref_tags or 'wizard' in ref_ov or 'hogwarts' in ref_ov or 'harry potter' in title_lower):
            if 'mahou shoujo' not in ref_tags and 'magical girl' not in ref_ov:
                anti_tags.update({'mahou shoujo', 'henshin'})

        if any(sig in title_lower or any(sig in kl for kl in kws_lower_list) for sig in ('gladiator', 'gladiador', 'roman empire', 'spartan')):
            for k_a, v_a in (('historical', 'Historical'), ('war', 'War'), ('swordplay', 'Swordplay')):
                if k_a in ref_tags:
                    anchor_tags[k_a] = v_a
            anchor_tags.pop('martial arts', None)

        if ('cyberpunk' in anchor_tags or 'dystopian' in ref_tags or 'mafia' in anchor_tags) and not has_music_genre:
            anti_tags.update({'band', 'idol', 'musical', 'music'})

        if 'Horror' not in ref_genres and 'horror' in ref_tags and 'zombie' not in anchor_tags and 'vampire' not in anchor_tags:
            ref_tags.pop('horror', None)

        # Guardia de Macro-Género (Cross-Genre Sanity Gate):
        # Impide que keywords secundarias inyecten tags de un macro-género inexistente en la película.
        has_scifi = 'Sci-Fi' in ref_genres
        has_fantasy = 'Fantasy' in ref_genres
        has_horror = 'Horror' in ref_genres
        has_war_or_action = bool(ref_genres.intersection({'War', 'Action', 'Historical', 'Adventure'}))
        has_romance = 'Romance' in ref_genres

        if not has_scifi:
            for scifi_t in ('cyberpunk', 'robots', 'real robot', 'super robot', 'artificial intelligence', 'cyborg', 'augmented reality', 'space', 'space opera', 'aliens', 'mecha'):
                ref_tags.pop(scifi_t, None)
                anchor_tags.pop(scifi_t, None)

        if not has_fantasy and not has_horror:
            for fant_t in ('magic', 'dark fantasy', 'elf', 'dragons', 'witch', 'goblin', 'demons', 'supernatural', 'cosmic horror', 'monsters'):
                ref_tags.pop(fant_t, None)
                anchor_tags.pop(fant_t, None)

        if not has_war_or_action:
            for war_t in ('war', 'military', 'swordplay', 'guns', 'assassins', 'battle royale'):
                ref_tags.pop(war_t, None)
                anchor_tags.pop(war_t, None)

        if 'War' not in ref_genres and 'Historical' not in ref_genres and 'Action' not in ref_genres:
            for war_t in ('war', 'military'):
                ref_tags.pop(war_t, None)
                anchor_tags.pop(war_t, None)

        if 'Crime' not in ref_genres and 'mafia' in anchor_tags and 'War' in ref_genres:
            for cr_t in ('mafia', 'gangs', 'crime'):
                ref_tags.pop(cr_t, None)
                anchor_tags.pop(cr_t, None)

        # Promover Tags Ancla coherentes con el género principal (Horror, Sci-Fi Horror, Romance puro, Drama realista)
        if has_horror:
            ref_tags['horror'] = 'Horror'
            anchor_tags['horror'] = 'Horror'
            if has_scifi:
                ref_tags['survival'] = 'Survival'
                ref_tags['body horror'] = 'Body Horror'
                anchor_tags['survival'] = 'Survival'
                anchor_tags['body horror'] = 'Body Horror'
                for non_h in ('space opera', 'robots', 'real robot', 'super robot'):
                    anchor_tags.pop(non_h, None)
            elif 'psychological' in ref_tags or 'mystery' in ref_tags:
                anchor_tags['psychological'] = 'Psychological'

        if has_romance and not has_war_or_action and not has_scifi and not has_horror:
            ref_tags['romance'] = 'Romance'
            anchor_tags['romance'] = 'Romance'
            anti_tags.update({'war', 'military', 'mecha', 'swordplay'})

        if 'Drama' in ref_genres and not has_scifi and not has_fantasy and not has_war_or_action:
            anti_tags.update({'mecha', 'super power', 'magic', 'isekai', 'cyberpunk', 'robots'})

        if 'War' in ref_genres and not has_music_genre:
            for m_t in ('band', 'music', 'musical'):
                anchor_tags.pop(m_t, None)
            ref_tags.pop('band', None)

        if 'Western' in genres_pool:
            ref_tags['guns'] = 'Guns'
            ref_tags['travel'] = 'Travel'
            ref_tags['historical'] = 'Historical'
            anchor_tags['guns'] = 'Guns'

    if ref_kind == 'anime':
        anchor_tags = {}
        anti_tags = set()

    specific_tags = {k: v for k, v in ref_tags.items() if k not in GENERIC_REFERENCE_TAGS}
    generic_tags = {k: v for k, v in ref_tags.items() if k in GENERIC_REFERENCE_TAGS}

    return {
        'title': ref_title,
        'kind': ref_kind,
        'genres': ref_genres,
        'tags': ref_tags,
        'anchor_tags': anchor_tags,
        'anti_tags': anti_tags,
        'specific_tags': specific_tags,
        'generic_tags': generic_tags,
        'co_recs': ref_co_recs,
        'studio': ref_studio,
    }


def is_sequel_anime(anime: Anime) -> bool:
    """
    Determina de forma estricta si un anime es una secuela, temporada 2+ o parte posterior.
    Combina el marcador relacional oficial de AniList ('|_is_sequel_|') con análisis regex de títulos.
    """
    if anime.tags_cache and '|_is_sequel_|' in anime.tags_cache:
        return True
    if anime.title and SEQUEL_TITLE_REGEX.search(anime.title):
        return True
    if anime.title_english and SEQUEL_TITLE_REGEX.search(anime.title_english):
        return True
    return False


def calibrate_and_recommend(
    user=None,
    tmdb_movies: Optional[List[Dict[str, Any]]] = None,
    liked_anime_ids: Optional[List[int]] = None,
    favorite_genres: Optional[List[str]] = None,
    disliked_genres: Optional[List[str]] = None,
    tropes: Optional[List[str]] = None,
    pacing: str = '',
    preferred_format: str = '',
    preferred_genre: str = '',
    preferred_year_min: Optional[int] = None,
    preferred_year_max: Optional[int] = None,
    popularity_level: int = 50,
    exclude_sequels_and_spinoffs: bool = True,
    japanese_only: bool = False,
    reference_work: Optional[Dict[str, Any]] = None,
    reference_works: Optional[List[Dict[str, Any]]] = None,
    netflix_mode: bool = False,
    exclude_ids: Optional[List[int]] = None,
    limit: int = 5,
) -> List[Dict[str, Any]]:
    """
    Motor Recomendador Híbrido (Contenido + Tags Ponderados AniList + Proyección TMDb).
    Garantiza:
    - Exclusión estricta de animes ya vistos o en la lista del usuario.
    - Exclusión estricta de secuelas (temporadas 2+, partes 2+, preludios requeridos).
    - Soporte de filtros dinámicos ('sorprendeme', formato específico o género/tag específico).
    - Retorno exacto de Top-N alternativas con explicabilidad detallada.
    """
    tmdb_movies = list(tmdb_movies or [])
    liked_anime_ids = [int(x) for x in (liked_anime_ids or []) if str(x).isdigit()]
    favorite_genres = set(favorite_genres or [])
    disliked_genres = set(disliked_genres or [])
    tropes = list(tropes or [])
    extra_exclude = {int(x) for x in (exclude_ids or []) if str(x).isdigit()}

    # 1. Si el usuario está autenticado, enriquecer con sus preferencias persistidas y su lista real (notas, favoritos, dropeados)
    seen_ids: Set[int] = set(liked_anime_ids) | extra_exclude
    positive_weight_by_id: Dict[int, float] = {mid: 1.2 for mid in liked_anime_ids}
    negative_weight_by_id: Dict[int, float] = {}

    if user and getattr(user, 'is_authenticated', False):
        try:
            from users.models import UserAnimeEntry, UserPreferences
            user_entries = list(
                UserAnimeEntry.objects.filter(user=user).values('anime_id', 'score', 'is_favorite', 'status')
            )
            for ue in user_entries:
                aid = ue['anime_id']
                seen_ids.add(aid)
                sc = ue['score']
                is_fav = bool(ue['is_favorite'])
                st = str(ue['status'] or '').lower()

                if is_fav or (sc is not None and sc >= 10):
                    w_entry = 2.0
                    positive_weight_by_id[aid] = max(positive_weight_by_id.get(aid, 0.0), w_entry)
                    if aid not in liked_anime_ids:
                        liked_anime_ids.append(aid)
                elif sc is not None and sc == 9:
                    positive_weight_by_id[aid] = max(positive_weight_by_id.get(aid, 0.0), 1.45)
                    if aid not in liked_anime_ids:
                        liked_anime_ids.append(aid)
                elif sc is not None and sc == 8:
                    positive_weight_by_id[aid] = max(positive_weight_by_id.get(aid, 0.0), 1.0)
                    if aid not in liked_anime_ids:
                        liked_anime_ids.append(aid)
                elif st == 'dropeado' or (sc is not None and sc <= 5):
                    neg_w = 1.4 if (st == 'dropeado' or (sc is not None and sc <= 4)) else 0.9
                    negative_weight_by_id[aid] = max(negative_weight_by_id.get(aid, 0.0), neg_w)

            # Si el usuario tiene pocos animes con nota >= 8, incluir también sus notas 7 con peso moderado
            if len(liked_anime_ids) < 8:
                for ue in user_entries:
                    aid = ue['anime_id']
                    if ue['score'] == 7 and aid not in positive_weight_by_id:
                        positive_weight_by_id[aid] = 0.45
                        liked_anime_ids.append(aid)

            # Cargar preferencias guardadas si el payload viene vacío
            if hasattr(user, 'profile'):
                pref = UserPreferences.objects.filter(profile=user.profile).first()
                if pref:
                    if not favorite_genres and pref.favorite_genres:
                        favorite_genres.update(pref.favorite_genres)
                    if not disliked_genres and pref.disliked_genres:
                        disliked_genres.update(pref.disliked_genres)
                    if not pacing and pref.preferred_duration:
                        pacing = pref.preferred_duration
                    p_meta = pref.privacy_settings or {}
                    if not tmdb_movies and p_meta.get('tmdb_movies'):
                        tmdb_movies = p_meta['tmdb_movies']
                    if not tropes and p_meta.get('tropes'):
                        tropes = p_meta['tropes']
                    for saved_id in p_meta.get('liked_anime_ids', []):
                        try:
                            sid = int(saved_id)
                            seen_ids.add(sid)
                            positive_weight_by_id.setdefault(sid, 1.1)
                            if sid not in liked_anime_ids:
                                liked_anime_ids.append(sid)
                        except (ValueError, TypeError):
                            pass
        except Exception as e:
            logger.warning(f"Error cargando datos de usuario en recomendador: {e}")

    # 2. Construir el vector NORMALIZADO de pesos de Tags, Géneros y Estudios del usuario
    liked_animes = list(
        Anime.objects.filter(mal_id__in=liked_anime_ids).only(
            'mal_id', 'title', 'studio', 'season_year', 'genres', 'tags_data'
        )
    )
    disliked_animes = list(
        Anime.objects.filter(mal_id__in=list(negative_weight_by_id.keys())).only(
            'mal_id', 'genres', 'tags_data'
        )
    ) if negative_weight_by_id else []

    # Conteo ponderado por estudio: evitar que 1 solo anime de un mega-estudio (ej. Toei) sesgue todo
    studio_weight_map: Dict[str, float] = {}
    studio_count_map: Dict[str, int] = {}
    for a in liked_animes:
        if a.studio:
            w_a = positive_weight_by_id.get(a.mal_id, 1.0)
            studio_weight_map[a.studio] = studio_weight_map.get(a.studio, 0.0) + w_a
            studio_count_map[a.studio] = studio_count_map.get(a.studio, 0) + 1
    liked_studios = {
        st for st, cnt in studio_count_map.items()
        if cnt >= 2 and studio_weight_map.get(st, 0.0) >= 2.2
    }

    liked_years = [a.season_year for a in liked_animes if a.season_year]
    # Incluir títulos de TODA la lista del usuario (seen_ids) para evitar recomendar recaps/películas de franquicias ya vistas
    seen_title_prefixes = [
        t.lower().strip()
        for t in Anime.objects.filter(mal_id__in=seen_ids).values_list('title', flat=True)
        if t and len(t.strip()) >= 5
    ] if seen_ids else []

    # Tags estructurales ultra-genéricos: se atenúan para que no saturen la afinidad temática
    LOW_SIGNAL_PROFILE_TAGS: Set[str] = {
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
        'full cgi',
        'cgi',
    }

    # Tags fuertemente identitarios de nicho/demografía: si el candidato los tiene muy altos (>=75%)
    # y el usuario prácticamente no los tiene en su perfil, penalizar para evitar recomendaciones fuera de lugar (ej. Precure)
    DISTINCTIVE_IDENTITY_TAGS: Set[str] = {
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

    # Mapa de afinidad por género (ponderado por nota del usuario)
    genre_weights: Dict[str, float] = {g: 6.0 for g in favorite_genres}
    # Mapa de afinidad por Tag de AniList (nombre_lower -> peso acumulado ponderado)
    user_tag_weights: Dict[str, float] = {}
    user_tag_display: Dict[str, str] = {}

    for a in liked_animes:
        w_a = positive_weight_by_id.get(a.mal_id, 1.0)
        if isinstance(a.genres, list):
            for g in a.genres:
                genre_weights[g] = genre_weights.get(g, 0.0) + (3.0 * w_a)
        if isinstance(a.tags_data, list):
            for t in a.tags_data:
                if t.get('spoiler'):
                    continue
                t_name = t.get('name', '').strip()
                t_rank = float(t.get('rank') or 60)
                if t_name and t_rank >= 45:
                    tl = t_name.lower()
                    user_tag_display[tl] = t_name
                    sig_mult = 0.25 if tl in LOW_SIGNAL_PROFILE_TAGS else 1.0
                    user_tag_weights[tl] = user_tag_weights.get(tl, 0.0) + ((t_rank / 100.0) * w_a * sig_mult)

    # Perfil negativo aprendido de animes dropeados o con nota <= 5 en la lista del usuario
    disliked_tag_weights: Dict[str, float] = {}
    disliked_genre_weights: Dict[str, float] = {}
    for a in disliked_animes:
        w_neg = negative_weight_by_id.get(a.mal_id, 1.0)
        if isinstance(a.genres, list):
            for g in a.genres:
                disliked_genre_weights[g] = disliked_genre_weights.get(g, 0.0) + w_neg
        if isinstance(a.tags_data, list):
            for t in a.tags_data:
                if t.get('spoiler'):
                    continue
                t_name = t.get('name', '').strip()
                t_rank = float(t.get('rank') or 60)
                if t_name and t_rank >= 65:
                    tl = t_name.lower()
                    if tl not in LOW_SIGNAL_PROFILE_TAGS:
                        disliked_tag_weights[tl] = disliked_tag_weights.get(tl, 0.0) + ((t_rank / 100.0) * w_neg)

    # Añadir tags derivados de los tropos elegidos en el cuestionario
    trope_unit = max(1.5, (max(user_tag_weights.values()) * 0.35) if user_tag_weights else 2.5)
    for tr in tropes:
        for mapped_tag in TROPE_TO_ANILIST_TAGS.get(tr, []):
            tl = mapped_tag.lower()
            user_tag_display[tl] = mapped_tag
            user_tag_weights[tl] = user_tag_weights.get(tl, 0.0) + trope_unit

    # 3. Mapear películas y series Live-Action (TMDb) a géneros y tags granulares de AniList
    tmdb_movie_titles: List[str] = []
    tmdb_target_tags: Set[str] = set()
    tmdb_target_genres: Set[str] = set()

    for m in tmdb_movies:
        title = m.get('title') or m.get('original_title') or m.get('originalTitle') or ''
        if title:
            tmdb_movie_titles.append(title)

        genres_pool = list(m.get('genres', []))
        overview_text = str(m.get('overview') or '')
        raw_kws = list(m.get('keywords', []))

        # Autohidratar desde ExternalReferenceMedia si faltan datos en el payload
        if (not genres_pool or len(overview_text) < 20) and title:
            ext_m = ExternalReferenceMedia.objects.filter(
                Q(title__iexact=title) | Q(original_title__iexact=title)
            ).first()
            if ext_m:
                if not genres_pool and ext_m.genres:
                    genres_pool = ext_m.genres
                if len(overview_text) < 20 and ext_m.overview:
                    overview_text = ext_m.overview
                if not raw_kws and ext_m.keywords:
                    raw_kws = ext_m.keywords

        for mg in genres_pool:
            for ag in TMDB_TO_ANIME_GENRES.get(mg, []):
                tmdb_target_genres.add(ag)
                genre_weights[ag] = genre_weights.get(ag, 0.0) + 5.0

        search_blob = f"{overview_text} {title}".lower()
        for kw_key, mapped_tags in TMDB_KEYWORD_TO_ANILIST_TAGS.items():
            is_matched = False
            if len(kw_key) <= 5:
                if re.search(r'\b' + re.escape(kw_key) + r'\b', search_blob):
                    is_matched = True
            else:
                if kw_key in search_blob:
                    is_matched = True

            if not is_matched and raw_kws:
                for k in raw_kws:
                    kl = str(k).lower()
                    if kw_key == kl or (len(kw_key) > 5 and kw_key in kl):
                        is_matched = True
                        break

            if is_matched:
                tmdb_unit = max(1.2, (max(user_tag_weights.values()) * 0.25) if user_tag_weights else 2.0)
                for mt in mapped_tags:
                    mtl = mt.lower()
                    tmdb_target_tags.add(mtl)
                    user_tag_display[mtl] = mt
                    w_boost = (tmdb_unit * 1.5) if mtl == 'superhero' else tmdb_unit
                    user_tag_weights[mtl] = user_tag_weights.get(mtl, 0.0) + w_boost

    # Normalizar vectores del perfil del usuario a [0.0, 1.0] (evita saturación en usuarios con listas grandes)
    max_user_tag_w = max(user_tag_weights.values()) if user_tag_weights else 1.0
    norm_user_tags: Dict[str, float] = {
        k: min(1.0, v / max_user_tag_w) for k, v in user_tag_weights.items() if v > 0
    }
    max_user_genre_w = max(genre_weights.values()) if genre_weights else 1.0
    norm_user_genres: Dict[str, float] = {
        k: min(1.0, v / max_user_genre_w) for k, v in genre_weights.items() if v > 0
    }
    max_disliked_tag_w = max(disliked_tag_weights.values()) if disliked_tag_weights else 1.0
    norm_disliked_tags: Dict[str, float] = {
        k: min(1.0, v / max_disliked_tag_w)
        for k, v in disliked_tag_weights.items()
        if v > 0 and norm_user_tags.get(k, 0.0) < 0.25
    }
    has_rich_user_profile = len(liked_animes) >= 3 or len(norm_user_tags) >= 6

    # 4. Grafo de co-recomendaciones comunitarias
    co_rec_scores: Dict[int, int] = {}
    if liked_anime_ids:
        co_recs = AnimeRecommendation.objects.filter(
            source_id__in=liked_anime_ids
        ).values('target_id', 'strength')
        for cr in co_recs:
            tid = cr['target_id']
            if tid not in seen_ids:
                co_rec_scores[tid] = co_rec_scores.get(tid, 0) + cr['strength']

    # 4B. Procesar Referencia(s) Puntuales ingresadas por el usuario (soporta 1 o múltiples referencias)
    raw_refs: List[Dict[str, Any]] = []
    if isinstance(reference_work, dict) and (reference_work.get('title') or reference_work.get('mal_id')):
        raw_refs.append(reference_work)
    if isinstance(reference_works, list):
        for rw in reference_works:
            if isinstance(rw, dict) and (rw.get('title') or rw.get('mal_id')):
                raw_refs.append(rw)

    active_refs: List[Dict[str, Any]] = []
    seen_ref_titles: Set[str] = set()
    for rw in raw_refs:
        prof = _extract_reference_profile(rw, seen_ids, seen_title_prefixes)
        if prof:
            t_key = prof['title'].lower().strip()
            if t_key not in seen_ref_titles:
                seen_ref_titles.add(t_key)
                active_refs.append(prof)

    # 5. Filtrado de Universo de Candidatos en Base de Datos
    try:
        pop_level = max(0, min(100, int(popularity_level)))
    except (ValueError, TypeError):
        pop_level = 50
    pop_bias = (pop_level - 50.0) / 50.0  # -1.0 (muy de nicho) .. 0.0 (equilibrado) .. +1.0 (muy popular)

    min_scored_floor = 250 if pop_level < 40 else 500
    candidates_qs = (
        Anime.objects.filter(score__isnull=False, score__gte=6.8, scored_by__gte=min_scored_floor)
        .exclude(mal_id__in=seen_ids)
    )
    if exclude_sequels_and_spinoffs:
        candidates_qs = candidates_qs.exclude(tags_cache__contains='|_is_sequel_|')
    if japanese_only:
        candidates_qs = candidates_qs.filter(is_japanese_origin=True)

    # Aplicar filtro de Formato si no es 'sorprendeme'
    fmt_clean = (preferred_format or '').strip()
    if fmt_clean and fmt_clean.lower() not in ('sorprendeme', 'sorpréndeme', 'todos', 'all', ''):
        format_map = {
            'movie': 'Movie',
            'pelicula': 'Movie',
            'película': 'Movie',
            'tv': 'TV',
            'serie': 'TV',
            'ova': 'OVA',
            'ona': 'ONA',
            'special': 'Special',
            'especial': 'Special',
        }
        mapped_fmt = format_map.get(fmt_clean.lower(), fmt_clean)
        candidates_qs = candidates_qs.filter(type__iexact=mapped_fmt)
    elif pacing == 'movies':
        pass

    # Aplicar filtro de Género / Preferencia específica si no es 'sorprendeme'
    genre_clean = (preferred_genre or '').strip()
    if genre_clean and genre_clean.lower() not in ('sorprendeme', 'sorpréndeme', 'todos', 'all', ''):
        candidates_qs = candidates_qs.filter(
            Q(genres__icontains=genre_clean) |
            Q(tags_cache__icontains=f"|{genre_clean.lower()}|")
        )

    # Aplicar filtro de Rango de Años (desde / hasta)
    if preferred_year_min is not None:
        try:
            y_min = int(preferred_year_min)
            if y_min >= 1900:
                candidates_qs = candidates_qs.filter(season_year__gte=y_min)
        except (ValueError, TypeError):
            pass

    if preferred_year_max is not None:
        try:
            y_max = int(preferred_year_max)
            if y_max >= 1900:
                candidates_qs = candidates_qs.filter(season_year__lte=y_max)
        except (ValueError, TypeError):
            pass

    # Ajuste suave del pool por barra de popularidad (con respaldo automático si hay pocos candidatos)
    if pop_level <= 35:
        max_members_cap = 75000 if pop_level <= 15 else 180000
        niche_qs = candidates_qs.filter(scored_by__lte=max_members_cap)
        if niche_qs.count() >= max(20, limit * 4):
            candidates_qs = niche_qs
    elif pop_level >= 65:
        min_members_cap = 180000 if pop_level >= 85 else 60000
        pop_qs = candidates_qs.filter(scored_by__gte=min_members_cap)
        if pop_qs.count() >= max(20, limit * 4):
            candidates_qs = pop_qs

    pool_ordering = (
        (F('score').desc(nulls_last=True), 'scored_by')
        if pop_level < 40
        else (('-scored_by', F('score').desc(nulls_last=True)) if pop_level > 60 else (F('score').desc(nulls_last=True), '-scored_by'))
    )

    # ETAPA 1 (Pool de candidatos orientado a Referencias cuando existen):
    # Prioridad: 1A) Tags Ancla + Co-recs, 1B) Tags específicos, 1C) Respaldo amplio.
    pool_limit = 650 if exclude_sequels_and_spinoffs else 450
    if active_refs:
        union_anchor_tags: List[str] = []
        union_specific_tags: List[str] = []
        union_all_tags: List[str] = []
        union_genres: List[str] = []
        union_corec_ids: List[int] = []

        for rp in active_refs:
            for anc in rp.get('anchor_tags', {}).keys():
                if anc not in union_anchor_tags:
                    union_anchor_tags.append(anc)
            for st in rp['specific_tags'].keys():
                if st not in union_specific_tags:
                    union_specific_tags.append(st)
            for at in rp['tags'].keys():
                if at not in union_all_tags:
                    union_all_tags.append(at)
            for rg in rp['genres']:
                if rg not in union_genres:
                    union_genres.append(rg)
            for cid in sorted(rp['co_recs'].keys(), key=lambda x: rp['co_recs'][x], reverse=True)[:40]:
                if cid not in union_corec_ids:
                    union_corec_ids.append(cid)

        candidates_map: Dict[int, Anime] = {}

        # 1A. Prioridad máxima: Tags Ancla (ej: |mafia|, |pirates|, |medieval|, |cyberpunk|, |space|, |romance|, |horror|) + co-recs
        if union_anchor_tags or union_corec_ids:
            anchor_q = Q()
            if union_corec_ids:
                anchor_q |= Q(mal_id__in=union_corec_ids[:80])
            for anc in union_anchor_tags[:12]:
                anchor_q |= Q(tags_cache__icontains=f"|{anc}|") | Q(genres__icontains=anc)
            for a in candidates_qs.filter(anchor_q).order_by(F('score').desc(nulls_last=True), '-scored_by')[:550]:
                candidates_map[a.mal_id] = a

        # 1B. Complementar con tags específicos si hay pocos candidatos ancla
        if len(candidates_map) < 200 and union_specific_tags:
            strict_q = Q()
            for st in union_specific_tags[:16]:
                strict_q |= Q(tags_cache__icontains=f"|{st}|")
            for a in candidates_qs.filter(strict_q).order_by(F('score').desc(nulls_last=True), '-scored_by')[:450]:
                if a.mal_id not in candidates_map:
                    candidates_map[a.mal_id] = a

        # 1C. Respaldo si el pool estricto es pequeño: todos los tags o géneros de referencia
        if len(candidates_map) < 80:
            broad_q = Q()
            for at in union_all_tags[:12]:
                broad_q |= Q(tags_cache__icontains=f"|{at}|")
            for rg in union_genres[:4]:
                broad_q |= Q(genres__icontains=rg)
            if broad_q:
                for a in candidates_qs.filter(broad_q).order_by(F('score').desc(nulls_last=True), '-scored_by')[:350]:
                    if a.mal_id not in candidates_map:
                        candidates_map[a.mal_id] = a

        candidates_list = list(candidates_map.values()) if candidates_map else list(
            candidates_qs.order_by(*pool_ordering)[:pool_limit]
        )
    else:
        candidates_list = list(
            candidates_qs.order_by(*pool_ordering)[:pool_limit]
        )

    w = get_recommender_weights()
    w_tags = w['tags_max_weight']
    w_genres = w['genres_max_weight']
    w_corec = w['corec_max_weight']
    w_studio = w['studio_bonus']
    w_score = w['score_max_weight']
    w_pop = w['popularity_max_weight']
    w_pacing = w['pacing_bonus']
    w_year = w['year_proximity_bonus']
    w_ref_mult = w['reference_boost_multiplier']
    w_ref_min_sim = w['reference_min_similarity']
    w_ref_user_blend = w['reference_user_blend']
    w_ref_spec = w['reference_specificity_bonus']

    base_max_theoretical = (
        w_tags
        + w_genres
        + w_corec
        + w_studio
        + w_score
        + w_pop
        + (w_pacing if pacing else 0.0)
        + (w_year if liked_years else 0.0)
    )
    ref_max_points_per_item = 100.0 * w_ref_mult
    if active_refs:
        max_theoretical = max(1.0, ref_max_points_per_item + base_max_theoretical * w_ref_user_blend)
    else:
        max_theoretical = max(1.0, base_max_theoretical)

    scored_candidates = []

    allow_special_or_ova = fmt_clean.lower() in ('ova', 'special', 'especial')

    for anime in candidates_list:
        # Filtro estricto anti-secuelas y anti-spin-offs (si la opción está marcada)
        if exclude_sequels_and_spinoffs:
            if is_sequel_anime(anime) or is_spinoff_or_derivative_anime(
                anime,
                seen_ids=seen_ids,
                allow_special_or_ova=allow_special_or_ova,
            ):
                continue

            # Evitar spin-offs o películas de una franquicia que el usuario ya vio
            cand_title_lower = (anime.title or '').lower().strip()
            if any(cand_title_lower.startswith(pref + ':') or cand_title_lower.startswith(pref + ' ') for pref in seen_title_prefixes):
                continue

        anime_genres = set(anime.genres) if isinstance(anime.genres, list) else set()

        # Descarte estricto de géneros vetados (salvo que el usuario haya pedido explícitamente ese género en el selector)
        if disliked_genres.intersection(anime_genres):
            if not genre_clean or genre_clean not in disliked_genres:
                continue

        reasons: List[str] = []
        matched_tags_for_card: List[Dict[str, Any]] = []
        anime_tag_ranks: Dict[str, tuple[str, float]] = {
            g.lower(): (g, 0.90) for g in anime_genres if isinstance(g, str) and g.strip()
        }

        # A) Extraer tags del candidato y calcular afinidad NORMALIZADA con el perfil del usuario
        matched_tag_contributions: List[tuple[float, str]] = []
        tmdb_matched_tag_names: List[str] = []
        cand_total_tag_weight = 0.0
        cand_matched_tag_weight = 0.0
        niche_mismatch_count = 0
        disliked_tag_penalty = 0.0

        if isinstance(anime.tags_data, list):
            for t in anime.tags_data:
                if t.get('spoiler'):
                    continue
                t_name = t.get('name', '').strip()
                tl = t_name.lower()
                t_rank_raw = int(t.get('rank') or 60)
                t_rank = float(t_rank_raw) / 100.0  # 0.45 a 1.0
                if tl:
                    anime_tag_ranks[tl] = (t_name, t_rank)

                if len(matched_tags_for_card) < 5:
                    matched_tags_for_card.append({
                        'name': t_name,
                        'category': t.get('category', 'Theme'),
                        'rank': t_rank_raw,
                    })

                if not tl:
                    continue

                is_low_sig = tl in LOW_SIGNAL_PROFILE_TAGS
                cand_w = t_rank * (0.25 if is_low_sig else 1.0)
                if t_rank_raw >= 55:
                    cand_total_tag_weight += cand_w

                u_norm = norm_user_tags.get(tl, 0.0)
                if u_norm > 0.0:
                    contrib = u_norm * cand_w
                    cand_matched_tag_weight += contrib
                    if not is_low_sig and u_norm >= 0.14 and t_rank_raw >= 55:
                        matched_tag_contributions.append((contrib, t_name))
                    if tl in tmdb_target_tags and len(tmdb_matched_tag_names) < 2:
                        tmdb_matched_tag_names.append(t_name)

                # Penalizar tags rechazados explícitamente en la lista (dropeados / nota <= 5)
                d_norm = norm_disliked_tags.get(tl, 0.0)
                if d_norm > 0.25 and t_rank_raw >= 65:
                    disliked_tag_penalty += d_norm * t_rank * 4.5

                # Compuerta de identidad de nicho: evitar recomendar Mahou Shoujo / Crossover / Kids / Idol
                # a un usuario que no tiene ese nicho en su lista (salvo si lo pidió explícitamente)
                if (
                    has_rich_user_profile
                    and not active_refs
                    and tl in DISTINCTIVE_IDENTITY_TAGS
                    and t_rank_raw >= 75
                    and u_norm < 0.12
                    and (not genre_clean or genre_clean.lower() != tl)
                ):
                    niche_mismatch_count += 1

        matched_tag_contributions.sort(key=lambda x: x[0], reverse=True)
        top_matched_tag_names = [name for _, name in matched_tag_contributions[:3]]
        top_tag_strength = sum(val for val, _ in matched_tag_contributions[:5]) / 3.2
        tag_precision = (
            cand_matched_tag_weight / max(1.2, cand_total_tag_weight)
            if cand_total_tag_weight > 0
            else 0.0
        )
        # Combinación balanceada: precisión sobre lo que ES el candidato + fuerza de sus top tags coincidentes
        tag_affinity_ratio = min(1.0, (0.58 * tag_precision * 1.65) + (0.42 * min(1.0, top_tag_strength)))

        # Evaluar similitud directa contra cada referencia dada (Etapa 1: Gate de Referencia)
        best_ref_sim = 0.0
        best_ref_pts = 0.0
        best_ref_idx = -1
        best_ref_title = ''
        best_ref_features: List[str] = []

        if active_refs:
            for r_idx, rp in enumerate(active_refs):
                anchor_map = rp.get('anchor_tags') or {}
                anti_set = rp.get('anti_tags') or set()

                anchor_hits_pts = 0.0
                spec_hits_pts = 0.0
                gen_hits_pts = 0.0
                anchor_matched_names: List[str] = []
                spec_matched_names: List[str] = []
                gen_matched_names: List[str] = []

                for stl, st_disp in rp['specific_tags'].items():
                    if stl in anime_tag_ranks:
                        disp_name, t_rank = anime_tag_ranks[stl]
                        is_anchor = stl in anchor_map
                        if is_anchor:
                            weight_unit = 28.0 if stl == 'superhero' else 24.0 * w_ref_spec
                            anchor_hits_pts += weight_unit * t_rank
                            anchor_matched_names.append(disp_name or st_disp)
                        else:
                            weight_unit = 18.0 if stl == 'super power' else 13.0 * w_ref_spec
                            spec_hits_pts += weight_unit * t_rank
                            spec_matched_names.append(disp_name or st_disp)

                for gtl, gt_disp in rp['generic_tags'].items():
                    if gtl in anime_tag_ranks:
                        disp_name, t_rank = anime_tag_ranks[gtl]
                        gen_hits_pts += 6.0 * t_rank
                        gen_matched_names.append(disp_name or gt_disp)

                # Normalizar similitud de tags ancla y secundarios
                if anchor_map:
                    anchor_denom = max(1.0, min(2.0, float(len(anchor_map))) * 20.0 * w_ref_spec)
                    anchor_ratio = min(1.0, anchor_hits_pts / anchor_denom)
                else:
                    anchor_ratio = 0.0

                non_anchor_spec_count = max(0, len(rp['specific_tags']) - len(anchor_map))
                spec_denom = max(1.0, min(3.0, float(max(1, non_anchor_spec_count))) * 12.0 * w_ref_spec)
                spec_ratio = min(1.0, spec_hits_pts / spec_denom) if non_anchor_spec_count > 0 else 0.0
                gen_ratio = min(1.0, gen_hits_pts / 16.0) if rp['generic_tags'] else 0.0

                shared_ref_g = list(rp['genres'].intersection(anime_genres))
                genre_ratio = (len(shared_ref_g) / max(1, min(3, len(rp['genres'])))) if rp['genres'] else 0.0

                corec_strength = rp['co_recs'].get(anime.mal_id, 0)
                corec_ratio = min(1.0, math.log2(corec_strength + 1) / 4.0) if corec_strength > 0 else 0.0
                studio_hit = 1.0 if (rp['studio'] and anime.studio == rp['studio']) else 0.0

                if anchor_map:
                    ref_sim = (
                        0.48 * anchor_ratio
                        + 0.22 * spec_ratio
                        + 0.10 * gen_ratio
                        + 0.12 * genre_ratio
                        + 0.08 * max(corec_ratio, studio_hit * 0.7)
                    )
                    # Compuerta de Ancla: si la referencia tiene Tags Ancla y el anime NO tiene ninguno, penalizar fuerte
                    if not anchor_matched_names and corec_strength == 0:
                        ref_sim *= 0.42
                elif rp['specific_tags']:
                    ref_sim = (
                        0.62 * spec_ratio
                        + 0.14 * gen_ratio
                        + 0.12 * genre_ratio
                        + 0.12 * max(corec_ratio, studio_hit * 0.7)
                    )
                    if not spec_matched_names and corec_strength == 0:
                        ref_sim *= 0.40
                else:
                    ref_sim = 0.45 * genre_ratio + 0.35 * gen_ratio + 0.20 * max(corec_ratio, studio_hit)

                # Coherencia de subgénero (penalizar falsos vecinos como Mahou Shoujo en Harry Potter, Band/Music en Blade Runner, Cultivation en LOTR)
                if anti_set and any(at in anime_tag_ranks for at in anti_set):
                    ref_sim *= 0.50

                ref_sim = min(1.0, max(0.0, ref_sim))
                ref_pts = ref_sim * 100.0

                if ref_sim > best_ref_sim:
                    best_ref_sim = ref_sim
                    best_ref_pts = ref_pts
                    best_ref_idx = r_idx
                    best_ref_title = rp['title']
                    ordered_feats = (
                        anchor_matched_names[:3]
                        + [x for x in spec_matched_names if x not in anchor_matched_names][:2]
                        + [x for x in gen_matched_names if x not in anchor_matched_names and x not in spec_matched_names][:1]
                    )
                    if len(ordered_feats) < 3:
                        for sg in shared_ref_g:
                            if sg not in ordered_feats:
                                ordered_feats.append(sg)
                    best_ref_features = ordered_feats[:3]

            if best_ref_title:
                feat_txt = ', '.join(best_ref_features[:3]) if best_ref_features else 'temática y narrativa'
                reasons.append(f"Parecido a '{best_ref_title}' ({feat_txt})")

        # ETAPA 2: Calcular puntaje del perfil del usuario (normalizado, sin saturación ni sesgo por estudio)
        user_profile_pts = 0.0

        tag_pts = w_tags * tag_affinity_ratio
        user_profile_pts += tag_pts

        # B) Similitud normalizada por Géneros y Preferencia Activa (hasta w_genres pts)
        if anime_genres and norm_user_genres:
            g_sum = sum(norm_user_genres.get(g, 0.0) for g in anime_genres)
            genre_affinity_ratio = min(1.0, g_sum / max(1.5, min(3.0, float(len(anime_genres)))))
        else:
            genre_affinity_ratio = 0.0
        genre_pts = w_genres * genre_affinity_ratio
        if genre_clean and genre_clean.lower() not in ('sorprendeme', 'sorpréndeme', ''):
            genre_pts = min(w_genres, genre_pts + 6.0)
        user_profile_pts += genre_pts

        # Afinidad temática real del candidato (0.0 .. 1.0)
        content_affinity = (0.68 * tag_affinity_ratio) + (0.32 * genre_affinity_ratio)

        # C) Co-recomendaciones comunitarias y Estudio (subordinados a afinidad temática real)
        if anime.mal_id in co_rec_scores and co_rec_scores[anime.mal_id] > 0:
            corec_scale = (w_corec / 14.0) if w_corec > 0 else 0.0
            # Atenuar co-recomendaciones si el anime no encaja con los tags/géneros del usuario
            corec_gate = 1.0 if (not has_rich_user_profile or content_affinity >= 0.28) else 0.35
            co_pts = min(w_corec, math.log2(co_rec_scores[anime.mal_id] + 1) * 3.6 * corec_scale) * corec_gate
            user_profile_pts += co_pts
            if not netflix_mode and corec_gate >= 0.9:
                reasons.append("Co-recomendado por quienes vieron tus favoritos")

        if anime.studio and anime.studio in liked_studios and (not has_rich_user_profile or content_affinity >= 0.32):
            studio_bonus_capped = min(w_studio, 4.5)
            user_profile_pts += studio_bonus_capped
            if not netflix_mode and len(reasons) < 2 and top_matched_tag_names:
                reasons.append(f"Estudio {anime.studio}")

        # D) Explicación priorizando gustos reales de la lista (tags específicos + películas TMDb)
        if netflix_mode and tmdb_movie_titles and not active_refs:
            chosen_movie = tmdb_movie_titles[anime.mal_id % len(tmdb_movie_titles)]
            shared_movie_feats = tmdb_matched_tag_names + list(tmdb_target_genres.intersection(anime_genres))
            feat_str = ', '.join(shared_movie_feats[:3]) if shared_movie_feats else 'su atmósfera y ritmo'
            reasons.insert(0, f"Porque te gustó '{chosen_movie}': comparte {feat_str}")
        elif top_matched_tag_names and not active_refs:
            reasons.insert(
                0,
                f"Afín a tus gustos en {', '.join(top_matched_tag_names[:3])}"
            )
        elif tmdb_matched_tag_names and tmdb_movie_titles and not active_refs:
            chosen_movie = tmdb_movie_titles[anime.mal_id % len(tmdb_movie_titles)]
            reasons.insert(
                0,
                f"Conecta con tu gusto por '{chosen_movie}' a través de {', '.join(tmdb_matched_tag_names)}"
            )

        # Penalización por rechazo aprendido (dropeados / notas bajas) y desajuste fuerte de nicho
        if disliked_tag_penalty > 0:
            user_profile_pts = max(0.0, user_profile_pts - min(14.0, disliked_tag_penalty))
        if niche_mismatch_count > 0:
            user_profile_pts *= (0.50 ** min(2, niche_mismatch_count))

        # E) Ritmo / Duración (Pacing)
        if pacing and w_pacing > 0:
            if pacing == 'fast_12' and anime.episodes and 1 <= anime.episodes <= 13:
                user_profile_pts += w_pacing
            elif pacing in ('deep_24', 'standard_24') and anime.episodes and 14 <= anime.episodes <= 30:
                user_profile_pts += w_pacing
            elif pacing == 'movies' and (anime.type or '').lower() == 'movie':
                user_profile_pts += w_pacing

        # F) Calidad objetiva y Popularidad dinámica según la barra del usuario (0 = Nicho .. 100 = Muy popular)
        score_val = float(anime.score) if anime.score else 7.2
        score_scale = (w_score / 14.0) if w_score > 0 else 0.0
        pop_scale = (w_pop / 6.0) if w_pop > 0 else 0.0
        score_pts = max(0.0, min(w_score, (score_val - 6.5) * 5.2 * score_scale))
        if abs(pop_bias) < 0.05:
            members_pts = min(w_pop, math.log10(max(10, anime.scored_by)) * 1.1 * pop_scale)
        else:
            # norm_pop: ~300 votos -> 0.0 (muy nicho), ~20k -> 0.5, ~1M+ -> 1.0 (mainstream)
            norm_pop = max(0.0, min(1.0, (math.log10(max(100, anime.scored_by)) - 2.5) / 3.5))
            if pop_bias > 0:
                members_pts = (14.0 * pop_bias * norm_pop) - (6.0 * pop_bias * (1.0 - norm_pop))
            else:
                niche_strength = abs(pop_bias)
                members_pts = (14.0 * niche_strength * (1.0 - norm_pop)) - (8.0 * niche_strength * norm_pop)
        user_profile_pts += score_pts + members_pts

        # Proximidad temporal suave
        if liked_years and anime.season_year and w_year > 0:
            min_dist = min(abs(anime.season_year - y) for y in liked_years)
            if min_dist <= 3:
                user_profile_pts += w_year

        if active_refs:
            total_affinity = best_ref_pts * w_ref_mult + user_profile_pts * w_ref_user_blend
        else:
            total_affinity = user_profile_pts

        # Escalar a porcentaje de afinidad realista con curva suave sobre techo teórico (52% a 98%)
        ratio = max(0.0, min(1.0, total_affinity / max_theoretical))
        final_percentage = int(min(98, max(52, round(50 + 48 * (ratio ** 1.45)))))

        if not reasons:
            g_list = list(anime_genres)[:2]
            g_str = ', '.join(g_list) if g_list else 'su género'
            reasons.append(f"Obra sobresaliente en {g_str} con ★ {score_val:.2f} de consenso")

        scored_candidates.append({
            'anime_id': anime.mal_id,
            'anime_title': anime.title,
            'anime_title_english': anime.title_english,
            'synopsis': getattr(anime, 'synopsis_es', None) or anime.synopsis,
            'anime_poster': anime.image_url,
            'anime_banner': anime.banner_url,
            'anime_score': round(score_val, 2),
            'anime_scored_by': anime.scored_by,
            'anime_studio': anime.studio or 'Estudio reconocido',
            'season_year': anime.season_year,
            'episodes': anime.episodes,
            'type': anime.type or 'TV',
            'genres': anime.genres[:4] if isinstance(anime.genres, list) else [],
            'tags': matched_tags_for_card,
            'affinity_score': final_percentage,
            'match_reason': ' · '.join(reasons[:2]),
            '_ref_sim': best_ref_sim,
            '_ref_idx': best_ref_idx,
            '_raw_score': (round(total_affinity, 3), round(best_ref_sim, 4), score_val),
        })

    # Aplicar Compuerta de Referencia (Etapa 1) + Balance Multireferencia (si hay varias referencias)
    if active_refs:
        gated = [c for c in scored_candidates if c['_ref_sim'] >= w_ref_min_sim]
        if len(gated) >= limit:
            pool_to_rank = gated
        else:
            # Fallback suave si el umbral es muy estricto: priorizar los más cercanos a la referencia
            pool_to_rank = sorted(
                scored_candidates,
                key=lambda x: (round(x['_ref_sim'], 3), x['_raw_score']),
                reverse=True,
            )[:max(limit * 3, 15)]

        pool_to_rank.sort(key=lambda x: x['_raw_score'], reverse=True)

        if len(active_refs) > 1:
            # Selección equilibrada round-robin entre referencias, variando según perfil del usuario
            buckets: Dict[int, List[Dict[str, Any]]] = {i: [] for i in range(len(active_refs))}
            for item in pool_to_rank:
                r_i = item['_ref_idx'] if item['_ref_idx'] in buckets else 0
                buckets[r_i].append(item)

            selected: List[Dict[str, Any]] = []
            selected_ids: Set[int] = set()
            while len(selected) < limit:
                progressed = False
                for r_i in range(len(active_refs)):
                    while buckets[r_i] and buckets[r_i][0]['anime_id'] in selected_ids:
                        buckets[r_i].pop(0)
                    if buckets[r_i]:
                        chosen = buckets[r_i].pop(0)
                        selected.append(chosen)
                        selected_ids.add(chosen['anime_id'])
                        progressed = True
                        if len(selected) >= limit:
                            break
                if not progressed:
                    break
            chosen_list = selected
        else:
            chosen_list = pool_to_rank[:limit]
    else:
        scored_candidates.sort(key=lambda x: x['_raw_score'], reverse=True)
        chosen_list = scored_candidates[:limit]

    # Limpiar campos internos y entregar exactamente `limit` (por defecto 5)
    final_results = []
    for item in chosen_list:
        item.pop('_raw_score', None)
        item.pop('_ref_sim', None)
        item.pop('_ref_idx', None)
        final_results.append(item)

    return final_results


def build_user_taste_analytics(
    user=None,
    liked_anime_ids: Optional[List[int]] = None,
    favorite_genres: Optional[List[str]] = None,
    tropes: Optional[List[str]] = None,
    tmdb_movies: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Construye el Perfil Analítico y Matriz/Grafo de Co-ocurrencia de Gustos del Usuario.
    Retorna:
    - nodes: Nodos ponderados (Géneros y Tags granulares) para el Grafo de Red.
    - links: Aristas de co-ocurrencia entre tags/géneros con los animes que los conectan.
    - top_combinations: Pares de tags/géneros más recurrentes para el Heatmap/Tarjetas.
    - archetype: Arquetipo personalizado del usuario.
    """
    liked_ids: List[int] = [int(x) for x in (liked_anime_ids or []) if str(x).isdigit()]
    fav_genres: List[str] = list(favorite_genres or [])
    user_tropes: List[str] = list(tropes or [])
    movies: List[Dict[str, Any]] = list(tmdb_movies or [])

    user_scores_by_mal: Dict[int, float] = {}
    if user and getattr(user, 'is_authenticated', False):
        try:
            from users.models import UserAnimeEntry, UserPreferences
            # EXCLUSIÓN ESTRICTA: Solo animes que como mínimo hayan sido 'vistos' (o 'viendo' con episodios vistos)
            # Los animes en estado 'pendiente' o 'dropeado' no deben ser tomados en cuenta en el perfil analítico
            watched_entries = UserAnimeEntry.objects.filter(
                user=user,
                status__in=['visto', 'viendo']
            ).exclude(
                status='viendo', episodes_watched=0
            ).select_related('anime')

            for entry_obj in watched_entries:
                aid = entry_obj.anime_id
                if entry_obj.score is not None and entry_obj.score > 0:
                    user_scores_by_mal[aid] = float(entry_obj.score)
                elif entry_obj.is_favorite:
                    user_scores_by_mal[aid] = 9.0
                elif entry_obj.anime and entry_obj.anime.score:
                    user_scores_by_mal[aid] = float(entry_obj.anime.score)

                if aid not in liked_ids:
                    liked_ids.append(aid)

            # Excluir explícitamente cualquier anime que esté en 'pendiente', 'dropeado' o 'esperando'
            pending_or_dropped_ids = set(
                UserAnimeEntry.objects.filter(
                    user=user,
                    status__in=['pendiente', 'dropeado', 'esperando']
                ).values_list('anime_id', flat=True)
            )
            liked_ids = [aid for aid in liked_ids if aid not in pending_or_dropped_ids]

            if hasattr(user, 'profile'):
                pref = UserPreferences.objects.filter(profile=user.profile).first()
                if pref:
                    if not fav_genres and pref.favorite_genres:
                        fav_genres = list(pref.favorite_genres)
                    p_meta = pref.privacy_settings or {}
                    if not user_tropes and p_meta.get('tropes'):
                        user_tropes = list(p_meta.get('tropes', []))
                    if not movies and p_meta.get('tmdb_movies'):
                        movies = list(p_meta.get('tmdb_movies', []))
                    for sid in p_meta.get('liked_anime_ids', []):
                        try:
                            sid_int = int(sid)
                            if sid_int not in liked_ids and sid_int not in pending_or_dropped_ids:
                                liked_ids.append(sid_int)
                        except (ValueError, TypeError):
                            pass
        except Exception as e:
            logger.warning(f"Error en build_user_taste_analytics: {e}")

    animes = list(
        Anime.objects.filter(mal_id__in=liked_ids).only('mal_id', 'title', 'score', 'genres', 'tags_data')
    )

    # Contabilizar frecuencia, relevancia (rank) y nota media de cada etiqueta y de cada par
    node_stats: Dict[str, Dict[str, Any]] = {}
    pair_counts: Dict[tuple, Dict[str, Any]] = {}

    def register_token(
        name: str,
        category: str,
        weight_add: float,
        anime_title: str = '',
        score_val: float = 8.2,
        tag_rank: float = 80.0,
    ):
        key = name.strip()
        if not key:
            return
        if key not in node_stats:
            node_stats[key] = {
                'id': key,
                'label': key,
                'category': category,
                'weight': 0.0,
                'count': 0,
                'scores': [],
                'ranks': [],
                'sample_animes': [],
            }
        node_stats[key]['weight'] += weight_add
        node_stats[key]['count'] += 1
        if score_val and score_val > 0:
            node_stats[key]['scores'].append(float(score_val))
        if tag_rank and tag_rank > 0:
            node_stats[key]['ranks'].append(float(tag_rank))
        if anime_title and anime_title not in node_stats[key]['sample_animes'] and len(node_stats[key]['sample_animes']) < 5:
            node_stats[key]['sample_animes'].append(anime_title)

    # 1. Procesar animes vistos/favoritos del usuario priorizando Media Tags de AniList
    for anime in animes:
        tokens_in_anime: List[str] = []
        a_score = user_scores_by_mal.get(
            anime.mal_id,
            float(anime.score) if anime.score else 8.2
        )

        if isinstance(anime.tags_data, list):
            for t in anime.tags_data[:10]:
                if t.get('spoiler'):
                    continue
                t_name = t.get('name', '').strip()
                t_rank = float(t.get('rank') or 70)
                t_cat = (t.get('category') or 'Theme').split('-')[0]
                if t_name and t_name not in tokens_in_anime:
                    register_token(t_name, t_cat, t_rank * 0.18, anime.title, a_score, t_rank)
                    tokens_in_anime.append(t_name)

        if isinstance(anime.genres, list):
            for g in anime.genres[:3]:
                if g not in tokens_in_anime:
                    register_token(g, 'Genre', 12.0, anime.title, a_score, 85.0)
                    tokens_in_anime.append(g)

        # Registrar co-ocurrencia entre pares del mismo anime junto con la nota dada
        unique_tokens = sorted(set(tokens_in_anime))
        for i in range(len(unique_tokens)):
            for j in range(i + 1, len(unique_tokens)):
                pair = (unique_tokens[i], unique_tokens[j])
                if pair not in pair_counts:
                    pair_counts[pair] = {'weight': 0, 'scores': [], 'shared_animes': []}
                pair_counts[pair]['weight'] += 1
                if a_score and a_score > 0:
                    pair_counts[pair]['scores'].append(float(a_score))
                if anime.title not in pair_counts[pair]['shared_animes'] and len(pair_counts[pair]['shared_animes']) < 4:
                    pair_counts[pair]['shared_animes'].append(anime.title)

    # 2. Reforzar con géneros y tropos declarados en el test (resuelve Cold Start)
    declared_tokens: List[str] = []
    for g in fav_genres:
        register_token(g, 'Genre', 16.0, 'Calibrador de Gustos', 8.8, 88.0)
        declared_tokens.append(g)

    for tr in user_tropes:
        for mt in TROPE_TO_ANILIST_TAGS.get(tr, [])[:3]:
            register_token(mt, 'Theme', 15.0, 'Calibrador de Gustos', 8.8, 86.0)
            declared_tokens.append(mt)

    for m in movies:
        m_title = m.get('title') or 'Película favorita'
        m_vote = float(m.get('voteAverage') or m.get('vote_average') or 8.5)
        movie_tokens: List[str] = []
        for mg in m.get('genres', [])[:3]:
            for ag in TMDB_TO_ANIME_GENRES.get(mg, [])[:2]:
                register_token(ag, 'Genre', 10.0, f"TMDb: {m_title}", m_vote, 82.0)
                declared_tokens.append(ag)
                movie_tokens.append(ag)
        m_text = f"{m_title} {m.get('overview', '')} {' '.join(m.get('keywords', []) or [])}".lower()
        for kw, mapped_tags in TMDB_KEYWORD_TO_ANILIST_TAGS.items():
            if kw in m_text:
                for mt in mapped_tags[:3]:
                    register_token(mt, 'Theme', 13.0, f"TMDb: {m_title}", m_vote, 85.0)
                    declared_tokens.append(mt)
                    movie_tokens.append(mt)
        unique_m_tokens = sorted(set(movie_tokens))
        for i in range(len(unique_m_tokens)):
            for j in range(i + 1, len(unique_m_tokens)):
                pair = (unique_m_tokens[i], unique_m_tokens[j])
                if pair not in pair_counts:
                    pair_counts[pair] = {'weight': 0, 'scores': [], 'shared_animes': []}
                pair_counts[pair]['weight'] += 1
                pair_counts[pair]['scores'].append(m_vote)
                ref_label = f"TMDb: {m_title}"
                if ref_label not in pair_counts[pair]['shared_animes'] and len(pair_counts[pair]['shared_animes']) < 4:
                    pair_counts[pair]['shared_animes'].append(ref_label)

    unique_decl = sorted(set(declared_tokens))
    for i in range(len(unique_decl)):
        for j in range(i + 1, len(unique_decl)):
            pair = (unique_decl[i], unique_decl[j])
            if pair not in pair_counts:
                pair_counts[pair] = {'weight': 0, 'scores': [8.6], 'shared_animes': ['Preferencia de Perfil']}
            pair_counts[pair]['weight'] += 1
            if not pair_counts[pair]['scores']:
                pair_counts[pair]['scores'].append(8.6)

    # Calcular mean_score, avg_rank e is_main_tag en cada nodo
    for n in node_stats.values():
        sc_list = n.pop('scores', [])
        rk_list = n.pop('ranks', [])
        n['mean_score'] = round(sum(sc_list) / len(sc_list), 2) if sc_list else 8.2
        n['avg_rank'] = int(round(sum(rk_list) / len(rk_list))) if rk_list else 78
        n['is_main_tag'] = bool(n['avg_rank'] >= 75 or n['category'] == 'Genre')

    # Seleccionar hasta 22 nodos diversos (priorizando Media Tags de AniList + Géneros)
    all_sorted_nodes = sorted(
        node_stats.values(),
        key=lambda x: (x['category'] != 'Genre', x['weight'] * (x['mean_score'] / 8.0)),
        reverse=True,
    )
    top_nodes = all_sorted_nodes[:20]
    allowed_ids = {n['id'] for n in top_nodes}

    # Normalizar pesos de 35 a 100
    max_w = max((n['weight'] for n in top_nodes), default=1.0)
    for n in top_nodes:
        n['normalized_weight'] = int(round(35 + (n['weight'] / max_w) * 65))
        n['weight'] = round(n['weight'], 1)

    # Filtrar aristas entre los nodos seleccionados incluyendo mean_score de la combinación
    links = []
    for (src, tgt), info in sorted(
        pair_counts.items(),
        key=lambda item: (item[1]['weight'], sum(item[1]['scores']) / max(1, len(item[1]['scores']))),
        reverse=True,
    ):
        if src in allowed_ids and tgt in allowed_ids:
            sc_list = info.get('scores', [])
            pair_mean = round(sum(sc_list) / len(sc_list), 2) if sc_list else 8.2
            links.append({
                'source': src,
                'target': tgt,
                'strength': info['weight'],
                'mean_score': pair_mean,
                'shared_animes': info['shared_animes'],
            })

    links = links[:55]

    # Top 8 combinaciones recurrentes con sinergia de Nota Media + Cantidad
    top_combinations = []
    for lk in links[:8]:
        pair_mean = lk.get('mean_score', 8.2)
        affinity_pct = min(99, int(round((pair_mean / 10.0) * 78 + min(21, lk['strength'] * 5))))
        top_combinations.append({
            'pair': f"{lk['source']} + {lk['target']}",
            'source': lk['source'],
            'target': lk['target'],
            'count': lk['strength'],
            'mean_score': pair_mean,
            'affinity_pct': affinity_pct,
            'examples': lk['shared_animes'],
        })

    # Determinar Arquetipo del usuario según sus 3 nodos principales
    top_3_labels = [n['label'] for n in top_nodes[:3]]
    if top_3_labels:
        archetype_title = f"Explorador de {' & '.join(top_3_labels[:2])}"
        archetype_desc = (
            f"Tus patrones de consumo convergen hacia historias con fuerte presencia de "
            f"{', '.join(top_3_labels)}, priorizando narrativas con identidad propia y alta cohesión temática."
        )
    else:
        archetype_title = "Explorador Multidimensional"
        archetype_desc = "Completa o amplía tu test de calibración para descubrir las correlaciones de tu ADN de anime."

    return {
        'nodes': top_nodes,
        'links': links,
        'top_combinations': top_combinations,
        'archetype': {
            'title': archetype_title,
            'description': archetype_desc,
            'dominant_tags': top_3_labels,
            'analyzed_works_count': len(animes),
        },
    }
