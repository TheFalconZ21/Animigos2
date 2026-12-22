"""
Servicio de Efemérides, Trivia Histórica y Noticias Relevantes por Año/Temporada.
Combina:
1. Hitos y trivia curados del mundo del anime/manga almacenados en BD.
2. Noticias reales relevantes de la temporada (2007+) desde Anmo Sugoi y Ramen Para Dos
   filtradas por relevancia de anime/manga y títulos top de esa temporada, cacheadas
   permanentemente en SeasonHistoricalNote.
"""
import hashlib
import html
import json
import re
import urllib.parse
import urllib.request

from .models import Anime, SeasonHistoricalNote

SEASON_DATE_RANGES = {
    'WINTER': ('01-01T00:00:00', '03-31T23:59:59'),
    'SPRING': ('04-01T00:00:00', '06-30T23:59:59'),
    'SUMMER': ('07-01T00:00:00', '09-30T23:59:59'),
    'FALL': ('10-01T00:00:00', '12-31T23:59:59'),
}

BROWSER_UA = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
    'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
)

# Palabras clave positivas de relevancia para anime/manga
RELEVANCE_KEYWORDS = [
    'anime', 'manga', 'temporada', 'película', 'pelicula', 'estreno', 'estudio',
    'adaptación', 'adaptacion', 'shonen jump', 'shōnen jump', 'crunchyroll',
    'madhouse', 'mappa', 'ufotable', 'wit studio', 'kyoto animation', 'ghibli',
    'toei', 'bones', 'trigger', 'cloverworks', 'a-1 pictures', 'seiyuu',
    'mangaka', 'novela ligera', 'tráiler', 'trailer', 'opening', 'taquilla',
    'récord', 'record', 'premio', 'finaliza', 'anuncia', 'oficial', 'secuela',
]

# Ruido irrelevante a penalizar (eventos locales menores, videojuegos no anime, etc.)
NOISE_KEYWORDS = [
    'sorteo', 'sorteamos', 'concurso', 'ganadores', 'entradas dobles', 'entradas gratis',
    'salón del manga', 'salon del manga', 'salón manga', 'salon manga', 'expomanga',
    'cosplay', 'playstation', 'xbox', 'nintendo switch', 'figura nendoroid',
    'merchandising', 'funko', 'bolsos', 'camiseta', 'taza', 'calendario de lanzamientos',
    'resumen semanal', 'podcast', 'radio ramen',
]

# Base curada de trivia e hitos históricos reales del anime y manga (1960–2026)
CURATED_HISTORY: list[dict] = [
    {
        'year': 1960, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Toei Animation estrena Saiyūki (Alakazam the Great) con Osamu Tezuka',
        'summary': 'Basada en el manga de Osamu Tezuka y estrenada en agosto de 1960, fue uno de los primeros largometrajes de anime en llegar a cines de Estados Unidos y marcó el primer gran paso de Tezuka en la animación.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1960-08',
    },
    {
        'year': 1961, 'season': '', 'kind': 'hito', 'relevance_score': 95,
        'title': 'Osamu Tezuka funda Mushi Production',
        'summary': 'En 1961, Osamu Tezuka creó su propio estudio de animación, Mushi Production, sentando las bases técnicas y comerciales de toda la industria televisiva del anime moderno.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1961-06',
    },
    {
        'year': 1962, 'season': '', 'kind': 'trivia', 'relevance_score': 94,
        'title': 'Estreno de Tales of a Street Corner, el experimental debut de Mushi Production',
        'summary': 'Antes de revolucionar la televisión con Astro Boy, Osamu Tezuka produjo este cortometraje sin diálogos que ganó el Premio Noburō Ōfuji y demostró el potencial artístico del nuevo estudio.',
        'source_name': 'Trivia Histórica', 'published_date': '1962-11',
    },
    {
        'year': 1963, 'season': 'WINTER', 'kind': 'hito', 'relevance_score': 99,
        'title': 'Astro Boy (Tetsuwan Atom) inaugura la era del anime semanal en televisión',
        'summary': 'Estrenado el 1 de enero de 1963, Astro Boy fue la primera serie semanal de anime de 30 minutos en Japón, estableciendo técnicas de animación limitada que definieron la industria durante décadas.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1963-01',
    },
    {
        'year': 1964, 'season': '', 'kind': 'trivia', 'relevance_score': 94,
        'title': 'Osamu Tezuka y el auge de la ciencia ficción en la TV japonesa',
        'summary': 'Tras el éxito arrollador de Astro Boy y Tetsujin 28-go (Gigantor), 1964 consolidó la animación televisiva japonesa en horario estelar y las primeras exportaciones masivas a América Latina y EE. UU.',
        'source_name': 'Trivia Histórica', 'published_date': '1964-04',
    },
    {
        'year': 1965, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Kimba, el León Blanco se convierte en el primer anime a color en TV',
        'summary': 'Estrenada en octubre de 1965 por Mushi Production y basada en la obra de Osamu Tezuka, Jungle Taitei (Kimba) marcó la llegada del color a las series televisivas japonesas.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1965-10',
    },
    {
        'year': 1966, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Sally, la Brujita (Mahōtsukai Sally) da origen al género Magical Girl',
        'summary': 'Inspirada en la serie estadounidense Hechizada, Toei Animation estrenó en diciembre de 1966 Sally the Witch, creando las bases del género mahō shōjo que décadas después popularizaría Sailor Moon.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1966-12',
    },
    {
        'year': 1967, 'season': 'SPRING', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Estreno de Meteoro (Speed Racer / Mach GoGoGo) de Tatsunoko Production',
        'summary': 'Estrenada en abril de 1967, Mach GoGoGo se convirtió en uno de los primeros grandes éxitos internacionales del anime, conquistando la televisión de América y Europa como Speed Racer / Meteoro.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1967-04',
    },
    {
        'year': 1968, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 98,
        'title': 'Nace Weekly Shōnen Jump y debutan Isao Takahata y Hayao Miyazaki en Horus',
        'summary': 'En julio de 1968 se publicó el primer número de Shōnen Jump y ese mismo mes se estrenó Horus: El Príncipe del Sol, debut directorial de Isao Takahata con Hayao Miyazaki como animador clave.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1968-07',
    },
    {
        'year': 1968, 'season': 'WINTER', 'kind': 'trivia', 'relevance_score': 95,
        'title': 'GeGeGe no Kitarō y Kyojin no Hoshi definen el terror folclórico y el spokon',
        'summary': 'En 1968 se estrenaron dos pilares del anime clásico: GeGeGe no Kitarō (que popularizó a los yōkai) y Kyojin no Hoshi, el primer gran fenómeno del anime deportivo dramático (spokon).',
        'source_name': 'Trivia Histórica', 'published_date': '1968-01',
    },
    {
        'year': 1969, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Sazae-san comienza su emisión: el anime más longevo de la historia',
        'summary': 'Estrenado en octubre de 1969 por Eiken, Sazae-san sigue emitiéndose semanalmente en Japón más de medio siglo después, ostentando el Récord Guinness a la serie animada más larga del mundo.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1969-10',
    },
    {
        'year': 1970, 'season': 'SPRING', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Ashita no Joe conmueve a todo Japón y eleva el drama deportivo',
        'summary': 'Estrenada en abril de 1970 por Mushi Production, Ashita no Joe se convirtió en un símbolo cultural tan grande que en Japón se llegó a celebrar un funeral real por uno de sus personajes.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1970-04',
    },
    {
        'year': 1971, 'season': 'FALL', 'kind': 'trivia', 'relevance_score': 95,
        'title': 'Lupin III debuta en TV dirigido en su segunda mitad por Miyazaki y Takahata',
        'summary': 'El primer anime de Lupin III (octubre de 1971) apostó por un público adulto y contó con Hayao Miyazaki e Isao Takahata al mando creativo tras los primeros episodios.',
        'source_name': 'Trivia Histórica', 'published_date': '1971-10',
    },
    {
        'year': 1972, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Mazinger Z revoluciona el género mecha con el primer robot pilotado desde dentro',
        'summary': 'Creado por Go Nagai y estrenado en diciembre de 1972, Mazinger Z introdujo el concepto del super robot tripulado desde una cabina en la cabeza, inspirando a generaciones enteras.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1972-12',
    },
    {
        'year': 1974, 'season': 'WINTER', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Heidi y Space Battleship Yamato marcan el año clave de los 70',
        'summary': 'En 1974 coincidieron Heidi (obra maestra del costumbrismo de Takahata y Miyazaki) y Space Battleship Yamato, la ópera espacial que creó el primer gran fandom adolescente del anime.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1974-01',
    },
    {
        'year': 1978, 'season': 'WINTER', 'kind': 'trivia', 'relevance_score': 95,
        'title': 'Akira Toriyama renuncia a su trabajo de oficina y entra a Shōnen Jump',
        'summary': 'Tras cansarse de llegar tarde a su trabajo en una agencia de publicidad en Nagoya, Akira Toriyama renunció a los 23 años y envió sus primeros one-shots a Weekly Shōnen Jump, donde el editor Kazuhiko Torishima vio su potencial.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1978-02',
    },
    {
        'year': 1979, 'season': 'SPRING', 'kind': 'hito', 'relevance_score': 98,
        'title': 'Mobile Suit Gundam inventa el subgénero "Real Robot" y debuta Miyazaki en cine',
        'summary': 'En 1979 Yoshiyuki Tomino estrenó Mobile Suit Gundam (transformando los mechas en armas militares realistas) y Hayao Miyazaki dirigió su primer largometraje: El Castillo de Cagliostro.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1979-04',
    },
    {
        'year': 1980, 'season': 'WINTER', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Debut de Dr. Slump: el fenómeno que lanzó a Akira Toriyama al estrellato',
        'summary': 'En enero de 1980 comenzó la serialización de Dr. Slump en Weekly Shōnen Jump. Arale se convirtió en un fenómeno cultural en Japón y dio a Toriyama la libertad creativa para crear Dragon Ball años después.',
        'source_name': 'Archivo Histórico Manga', 'published_date': '1980-01',
    },
    {
        'year': 1984, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 98,
        'title': 'Nace Dragon Ball en Weekly Shōnen Jump',
        'summary': 'El 20 de noviembre de 1984 se publicó el primer capítulo de Dragon Ball. Aunque al inicio tuvo una recepción moderada como comedia de aventuras, el giro hacia los torneos de artes marciales redefinió el shōnen moderno.',
        'source_name': 'Archivo Histórico Manga', 'published_date': '1984-11',
    },
    {
        'year': 1985, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 98,
        'title': 'Fundación de Studio Ghibli en Tokio',
        'summary': 'Tras el éxito de Nausicaä del Valle del Viento, Hayao Miyazaki, Isao Takahata y Toshio Suzuki fundaron Studio Ghibli el 15 de junio de 1985, marcando el inicio de la edad de oro de la animación cinematográfica japonesa.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1985-06',
    },
    {
        'year': 1988, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Estreno de Akira: la película que abrió el anime a Occidente',
        'summary': 'Dirigida por Katsuhiro Otomo con un presupuesto récord para la época y más de 160.000 fotogramas dibujados a mano, Akira demostró mundialmente que la animación japonesa podía ser cine adulto de ciencia ficción.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1988-07',
    },
    {
        'year': 1995, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 98,
        'title': 'Neon Genesis Evangelion sacude la televisión japonesa',
        'summary': 'Hideaki Anno y Gainax estrenaron Evangelion en octubre de 1995. Su deconstrucción psicológica del género mecha revitalizó la industria del anime nocturno y cambió para siempre la narrativa televisiva japonesa.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1995-10',
    },
    {
        'year': 1997, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Eiichiro Oda publica el primer capítulo de One Piece',
        'summary': 'El 22 de julio de 1997 debutó One Piece en Weekly Shōnen Jump. Oda había trabajado previamente como asistente de Nobuhiro Watsuki en Rurouni Kenshin y planeaba originalmente que la serie durara solo 5 años.',
        'source_name': 'Archivo Histórico Manga', 'published_date': '1997-07',
    },
    {
        'year': 1998, 'season': 'SPRING', 'kind': 'trivia', 'relevance_score': 95,
        'title': 'Cowboy Bebop se emite censurado en TV Tokyo antes de brillar en WOWOW',
        'summary': 'Debido a controversias televisivas de la época, TV Tokyo solo emitió 12 episodios seleccionados de Cowboy Bebop en primavera de 1998; la serie completa de 26 episodios recién pudo verse meses después por el canal satelital WOWOW.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1998-04',
    },
    {
        'year': 1999, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Estreno simultáneo del anime de One Piece y el manga de Naruto',
        'summary': 'En otoño de 1999 coincidieron dos hitos históricos: Masashi Kishimoto debutó Naruto en Weekly Shōnen Jump (septiembre) y Toei Animation estrenó el anime de One Piece (octubre), cimentando la era del "Big Three".',
        'source_name': 'Archivo Histórico Anime', 'published_date': '1999-10',
    },
    {
        'year': 2001, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 98,
        'title': 'El Viaje de Chihiro rompe el récord histórico de taquilla en Japón',
        'summary': 'Estrenada en julio de 2001, la obra maestra de Hayao Miyazaki superó a Titanic en la taquilla japonesa y mantuvo el récord durante 19 años consecutivos.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2001-07',
    },
    {
        'year': 2003, 'season': 'WINTER', 'kind': 'hito', 'relevance_score': 97,
        'title': 'El Viaje de Chihiro gana el Óscar a Mejor Película Animada',
        'summary': 'En marzo de 2003 se convirtió en la primera (y durante dos décadas única) película de animación dibujada a mano en idioma distinto al inglés en ganar el Premio de la Academia.',
        'source_name': 'Premios de la Industria', 'published_date': '2003-03',
    },
    {
        'year': 2006, 'season': 'SPRING', 'kind': 'trivia', 'relevance_score': 94,
        'title': 'Suzumiya Haruhi revoluciona internet con su orden no cronológico y el baile "Hare Hare Yukai"',
        'summary': 'Kyoto Animation emitió los episodios de Haruhi desordenados intencionadamente y convirtió su ending en uno de los primeros fenómenos virales globales de YouTube y Nico Nico Douga.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2006-04',
    },
    {
        'year': 2006, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Death Note y Code Geass dominan el otoño más recordado de los 2000',
        'summary': 'En octubre de 2006 coincidieron los estrenos de Death Note (Madhouse) y Code Geass (Sunrise), consolidando el thriller psicológico de antihéroes como puerta de entrada de toda una generación al anime.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2006-10',
    },
    {
        'year': 2009, 'season': 'SPRING', 'kind': 'hito', 'relevance_score': 96,
        'title': 'Fullmetal Alchemist: Brotherhood inicia su adaptación fiel al manga',
        'summary': 'Estudio Bones estrenó en abril de 2009 Brotherhood, coordinado con el tramo final del manga de Hiromu Arakawa. Durante más de una década se mantuvo en el #1 histórico de MyAnimeList.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2009-04',
    },
    {
        'year': 2009, 'season': 'SUMMER', 'kind': 'trivia', 'relevance_score': 95,
        'title': 'El infame "Agosto Infinito" de Haruhi y el debut de Bakemonogatari',
        'summary': 'En verano de 2009, Kyoto Animation emitió 8 semanas seguidas variaciones del mismo episodio ("Endless Eight") causando revuelo mundial, mientras Shaft sorprendía con el estilo vanguardista de Bakemonogatari.',
        'source_name': 'Trivia de la Temporada', 'published_date': '2009-07',
    },
    {
        'year': 2009, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 93,
        'title': 'Hajime Isayama comienza a publicar Shingeki no Kyojin',
        'summary': 'En septiembre de 2009 debutó el manga de Attack on Titan en el número inaugural de Bessatsu Shōnen Magazine, tras haber sido rechazado previamente por Weekly Shōnen Jump por su estilo de dibujo.',
        'source_name': 'Trivia Manga', 'published_date': '2009-09',
    },
    {
        'year': 2011, 'season': 'WINTER', 'kind': 'trivia', 'relevance_score': 95,
        'title': 'Madoka Magica da el giro del episodio 3 y redefine el género Magical Girl',
        'summary': 'Escrita por Gen Urobuchi y ocultando su verdadero tono oscuro en toda la publicidad previa, Puella Magi Madoka Magica sorprendió a la audiencia en enero de 2011 y batió récords de ventas en Blu-ray.',
        'source_name': 'Trivia de la Temporada', 'published_date': '2011-01',
    },
    {
        'year': 2011, 'season': 'SPRING', 'kind': 'hito', 'relevance_score': 95,
        'title': 'Steins;Gate conquista a la crítica como referente de viajes en el tiempo',
        'summary': 'Adaptada de la novela visual de 5pb. y Nitroplus por White Fox, Steins;Gate pasó de ser una serie de nicho a convertirse en uno de los thrillers de ciencia ficción mejor valorados de la historia.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2011-04',
    },
    {
        'year': 2012, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 94,
        'title': 'Sword Art Online dispara el boom mundial del género Isekai',
        'summary': 'El estreno de Sword Art Online en julio de 2012 convirtió a las novelas web de "atrapados en mundos de fantasía/videojuegos" en la tendencia dominante de la industria durante la siguiente década.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2012-07',
    },
    {
        'year': 2013, 'season': 'SPRING', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Shingeki no Kyojin se convierte en fenómeno global mainstream',
        'summary': 'El estreno producido por Wit Studio en abril de 2013 rompió la barrera del público otaku tradicional, impulsando las ventas del manga en millones de copias y popularizando el simulcast global.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2013-04',
    },
    {
        'year': 2015, 'season': 'FALL', 'kind': 'trivia', 'relevance_score': 95,
        'title': 'One Punch Man reúne a un "dream team" de animadores freelance en Madhouse',
        'summary': 'Contra el mito de que tuvo un presupuesto gigantesco, el director Shingo Natsume logró la legendaria animación de One Punch Man en otoño de 2015 gracias a sus contactos personales con animadores clave de la industria.',
        'source_name': 'Trivia de la Temporada', 'published_date': '2015-10',
    },
    {
        'year': 2016, 'season': 'SUMMER', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Your Name (Kimi no Na wa.) arrasa en cines de todo el mundo',
        'summary': 'Estrenada en agosto de 2016, la película de Makoto Shinkai se convirtió en un fenómeno cultural sin precedentes fuera de Studio Ghibli, superando los 350 millones de dólares a nivel mundial.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2016-08',
    },
    {
        'year': 2019, 'season': 'SUMMER', 'kind': 'trivia', 'relevance_score': 96,
        'title': 'El episodio 19 de Kimetsu no Yaiba ("Hinokami") se vuelve viral en todo el planeta',
        'summary': 'Emitido en agosto de 2019, el despliegue visual de ufotable en el episodio 19 multiplicó las ventas del manga de Koyoharu Gotouge hasta convertirlo en el más vendido del año en Japón.',
        'source_name': 'Trivia de la Temporada', 'published_date': '2019-08',
    },
    {
        'year': 2020, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 98,
        'title': 'Kimetsu no Yaiba: Mugen Train supera a Chihiro y hace historia en taquilla',
        'summary': 'Estrenada en octubre de 2020 en plena reactivación de los cines, Mugen Train recaudó más de 40.000 millones de yenes y se convirtió en la película más taquillera de la historia de Japón.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2020-10',
    },
    {
        'year': 2022, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 95,
        'title': 'Otoño 2022: Chainsaw Man, Bleach TYBW, Bocchi the Rock! y Mob Psycho III',
        'summary': 'Considerada una de las temporadas más cargadas de la historia reciente, combinó el regreso de Bleach tras 10 años, el debut de Chainsaw Man y el fenómeno sorpresa de Bocchi the Rock!.',
        'source_name': 'Hito de la Temporada', 'published_date': '2022-10',
    },
    {
        'year': 2023, 'season': 'FALL', 'kind': 'hito', 'relevance_score': 97,
        'title': 'Sousou no Frieren estrena especial de 2 horas y alcanza el #1 histórico en MAL',
        'summary': 'Madhouse estrenó Frieren en septiembre de 2023 con cuatro episodios consecutivos en horario estelar de televisión, conquistando a crítica y público hasta destronar a Fullmetal Alchemist: Brotherhood en MyAnimeList.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2023-09',
    },
    {
        'year': 2024, 'season': 'WINTER', 'kind': 'hito', 'relevance_score': 96,
        'title': 'El mundo del manga despide a Akira Toriyama y El Niño y la Garza gana el Óscar',
        'summary': 'En marzo de 2024 la industria despidió al creador de Dragon Ball y Dr. Slump, generando homenajes globales, días antes de que Hayao Miyazaki ganara su segundo Óscar con The Boy and the Heron.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2024-03',
    },
    {
        'year': 2025, 'season': 'WINTER', 'kind': 'hito', 'relevance_score': 94,
        'title': 'Solo Leveling Temporada 2 rompe récords de audiencia en streaming global',
        'summary': 'La segunda temporada de Solo Leveling se convirtió en la serie más vista en la historia de Crunchyroll durante invierno de 2025, consolidando el auge de las adaptaciones de manhwa coreano.',
        'source_name': 'Archivo Histórico Anime', 'published_date': '2025-01',
    },
]


def _clean_html(raw: str) -> str:
    text = html.unescape(re.sub(r'<[^>]+>', ' ', raw or ''))
    return re.sub(r'\s+', ' ', text).strip()


def _make_key(year: int, season: str, kind: str, title: str) -> str:
    slug = hashlib.sha1(f'{year}:{season}:{kind}:{title.lower().strip()}'.encode('utf-8')).hexdigest()[:16]
    return f'{year}-{season or "ALL"}-{kind}-{slug}'


def seed_curated_history() -> tuple[int, int]:
    created = 0
    updated = 0
    for item in CURATED_HISTORY:
        key = _make_key(item['year'], item.get('season', ''), item['kind'], item['title'])
        _, was_created = SeasonHistoricalNote.objects.update_or_create(
            external_key=key,
            defaults={
                'year': item['year'],
                'season': item.get('season', ''),
                'kind': item['kind'],
                'title': item['title'][:260],
                'summary': item.get('summary', ''),
                'source_name': item.get('source_name', ''),
                'source_url': item.get('source_url', ''),
                'image_url': item.get('image_url', ''),
                'published_date': item.get('published_date', ''),
                'relevance_score': item.get('relevance_score', 90),
            },
        )
        if was_created:
            created += 1
        else:
            updated += 1
    return created, updated


def _score_article_relevance(title: str, summary: str, top_titles: list[str]) -> int:
    blob = f'{title} {summary}'.lower()
    score = 40

    # Bonus fuerte si menciona alguno de los animes top de esa misma temporada
    for t in top_titles:
        clean_t = t.lower().strip()
        if len(clean_t) >= 4 and clean_t in blob:
            score += 35
            break

    for kw in RELEVANCE_KEYWORDS:
        if kw in blob:
            score += 6

    for bad in NOISE_KEYWORDS:
        if bad in blob:
            score -= 22

    return max(5, min(92, score))


def _fetch_wp_posts(base_url: str, source_name: str, after_iso: str, before_iso: str, per_page: int = 18) -> list[dict]:
    params = urllib.parse.urlencode({
        'after': after_iso,
        'before': before_iso,
        'per_page': per_page,
        'orderby': 'date',
        'order': 'desc',
        '_fields': 'id,date,link,title,excerpt',
    })
    url = f'{base_url}?{params}'
    req = urllib.request.Request(url, headers={'User-Agent': BROWSER_UA})
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            if resp.status != 200:
                return []
            raw_list = json.loads(resp.read().decode('utf-8', errors='replace'))
            if not isinstance(raw_list, list):
                return []
            out = []
            for p in raw_list:
                title = _clean_html((p.get('title') or {}).get('rendered', ''))
                summary = _clean_html((p.get('excerpt') or {}).get('rendered', ''))
                if not title:
                    continue
                out.append({
                    'title': title[:260],
                    'summary': summary[:340],
                    'source_name': source_name,
                    'source_url': str(p.get('link') or '').strip(),
                    'published_date': str(p.get('date') or '')[:10],
                })
            return out
    except Exception:
        return []


def fetch_and_cache_season_news(year: int, season: str, limit: int = 5) -> int:
    """
    Obtiene noticias relevantes de anime/manga para (year, season) desde Anmo Sugoi (2018+)
    y Ramen Para Dos (2007+), las puntúa por relevancia contra los top animes de esa temporada
    y guarda hasta `limit` registros en SeasonHistoricalNote.
    """
    season_up = (season or '').upper().strip()
    if season_up not in SEASON_DATE_RANGES or year < 2007:
        return 0

    start_suffix, end_suffix = SEASON_DATE_RANGES[season_up]
    after_iso = f'{year}-{start_suffix}'
    before_iso = f'{year}-{end_suffix}'

    # Títulos top de esa temporada en nuestra BD para priorizar noticias realmente relevantes
    top_animes = list(
        Anime.objects.filter(season_year=year, season__iexact=season_up)
        .order_by('-scored_by', '-score')
        .values_list('title', 'title_english')[:15]
    )
    top_titles: list[str] = []
    for t1, t2 in top_animes:
        if t1:
            top_titles.append(t1.split(':')[0].strip())
        if t2:
            top_titles.append(t2.split(':')[0].strip())

    candidates: list[dict] = []
    if year >= 2018:
        candidates.extend(
            _fetch_wp_posts('https://www.anmosugoi.com/wp-json/wp/v2/posts', 'Anmo Sugoi', after_iso, before_iso, 18)
        )
    if len(candidates) < limit * 2:
        candidates.extend(
            _fetch_wp_posts('https://ramenparados.com/wp-json/wp/v2/posts', 'Ramen Para Dos', after_iso, before_iso, 18)
        )

    if not candidates:
        return 0

    # Puntuar por relevancia y deduplicar por título normalizado
    seen_titles: set[str] = set()
    scored: list[dict] = []
    for art in candidates:
        norm = art['title'].lower()[:60]
        if norm in seen_titles:
            continue
        seen_titles.add(norm)
        rel = _score_article_relevance(art['title'], art['summary'], top_titles)
        if rel < 25:
            continue
        art['relevance_score'] = rel
        scored.append(art)

    scored.sort(key=lambda x: (-x['relevance_score'], x['published_date']))
    picked = scored[:limit]

    saved = 0
    for art in picked:
        key = _make_key(year, season_up, 'noticia', art['title'])
        _, created = SeasonHistoricalNote.objects.update_or_create(
            external_key=key,
            defaults={
                'year': year,
                'season': season_up,
                'kind': 'noticia',
                'title': art['title'],
                'summary': art['summary'],
                'source_name': art['source_name'],
                'source_url': art['source_url'],
                'published_date': art['published_date'],
                'relevance_score': art['relevance_score'],
            },
        )
        if created:
            saved += 1
    return saved


def fetch_and_cache_wikipedia_year_notes(year: int) -> int:
    """
    Para años anteriores a 2007 (desde 1960), consulta la introducción / hitos de
    Wikipedia (`{year}_in_anime`) y los guarda en SeasonHistoricalNote.
    """
    if year < 1960 or year >= 2007:
        return 0

    url = (
        'https://en.wikipedia.org/w/api.php?'
        + urllib.parse.urlencode({
            'action': 'query',
            'titles': f'{year}_in_anime',
            'prop': 'extracts',
            'exintro': '1',
            'explaintext': '1',
            'format': 'json',
        })
    )
    req = urllib.request.Request(url, headers={'User-Agent': BROWSER_UA})
    try:
        with urllib.request.urlopen(req, timeout=7) as resp:
            if resp.status != 200:
                return 0
            data = json.loads(resp.read().decode('utf-8', errors='replace'))
            pages = (data.get('query') or {}).get('pages') or {}
            extract = ''
            for p in pages.values():
                if isinstance(p, dict) and p.get('extract'):
                    extract = str(p['extract']).strip()
                    break
            if not extract or len(extract) < 40:
                return 0
            # Limpiar primera frase genérica si solo dice "The events of YYYY in anime."
            sentences = [s.strip() for s in re.split(r'(?<=[.!?])\s+', extract) if len(s.strip()) > 25]
            useful = [s for s in sentences if 'events of' not in s.lower() and 'following is a list' not in s.lower()]
            if not useful:
                return 0
            summary_text = ' '.join(useful[:2])[:340]
            title_text = f'Panorama del anime en {year}'
            key = _make_key(year, '', 'hito', title_text)
            _, created = SeasonHistoricalNote.objects.update_or_create(
                external_key=key,
                defaults={
                    'year': year,
                    'season': '',
                    'kind': 'hito',
                    'title': title_text,
                    'summary': summary_text,
                    'source_name': 'Wikipedia',
                    'source_url': f'https://en.wikipedia.org/wiki/{year}_in_anime',
                    'published_date': str(year),
                    'relevance_score': 70,
                },
            )
            return 1 if created else 0
    except Exception:
        return 0


def build_db_trivia_for_period(year: int, season: str = '') -> list[dict]:
    """
    Genera trivia factual instantánea desde nuestra propia tabla Anime para cualquier año/temporada
    (desde 1960 en adelante), garantizando que ningún año quede vacío.
    """
    season_up = (season or '').upper().strip()
    season_es_map = {
        'WINTER': 'Invierno',
        'SPRING': 'Primavera',
        'SUMMER': 'Verano',
        'FALL': 'Otoño',
    }
    period_label = f'{season_es_map[season_up]} {year}' if season_up in season_es_map else str(year)

    qs = Anime.objects.filter(season_year=year)
    if season_up in season_es_map:
        qs = qs.filter(season__iexact=season_up)

    total = qs.count()
    if total == 0:
        return []

    facts: list[dict] = []

    top_rated = qs.filter(score__isnull=False).order_by('-score', '-scored_by').first()
    if top_rated and top_rated.score:
        studio_txt = f' producido por {top_rated.studio}' if top_rated.studio else ''
        facts.append({
            'id': -10000 - year,
            'year': year,
            'season': season_up,
            'kind': 'trivia',
            'title': f'{top_rated.title} fue el estreno mejor valorado de {period_label} con ★ {float(top_rated.score):.2f}',
            'summary': f'Entre los {total} títulos registrados en {period_label}, {top_rated.title}{studio_txt} lidera el ranking de la comunidad.',
            'source_name': '',
            'source_url': '',
            'published_date': str(year),
            'relevance_score': 65,
        })

    most_pop = qs.filter(scored_by__gt=0).order_by('-scored_by').first()
    if most_pop and (not top_rated or most_pop.mal_id != top_rated.mal_id):
        facts.append({
            'id': -20000 - year,
            'year': year,
            'season': season_up,
            'kind': 'trivia',
            'title': f'{most_pop.title} fue el fenómeno más popular de {period_label}',
            'summary': f'Acumula más de {int(most_pop.scored_by):,} calificaciones de fans, siendo la obra más vista de esa etapa.'.replace(',', '.'),
            'source_name': '',
            'source_url': '',
            'published_date': str(year),
            'relevance_score': 60,
        })

    # Estudio con más estrenos en ese periodo
    from django.db.models import Count
    top_studio = (
        qs.exclude(studio='')
        .values('studio')
        .annotate(c=Count('mal_id'))
        .order_by('-c')
        .first()
    )
    if top_studio and top_studio['c'] >= 2:
        facts.append({
            'id': -30000 - year,
            'year': year,
            'season': season_up,
            'kind': 'trivia',
            'title': f'{top_studio["studio"]} fue el estudio más activo de {period_label}',
            'summary': f'Estrenó {top_studio["c"]} producciones en {period_label} dentro de un total de {total} animes lanzados.',
            'source_name': '',
            'source_url': '',
            'published_date': str(year),
            'relevance_score': 55,
        })

    return facts
