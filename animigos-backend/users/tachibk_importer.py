import gzip
import json
import math
import struct
from typing import Any

from django.db.models import Q

from mangas.models import Manga
from .models import UserMangaEntry, UserMangaFolder

MAX_REMOTE_LOOKUPS = 20

# IDs de sincronización conocidos en Mihon / Tachiyomi / Komikku
SYNC_ID_MAL = 1
SYNC_ID_ANILIST = 2


# ---------------------------------------------------------------------------
# Decodificador Protobuf mínimo (stdlib) para archivos .tachibk / .proto.gz
# ---------------------------------------------------------------------------

def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    n = len(buf)
    while pos < n:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not (b & 0x80):
            return result, pos
        shift += 7
        if shift > 70:
            raise ValueError('Varint protobuf inválido.')
    raise ValueError('Buffer protobuf truncado.')


def _iter_proto_fields(buf: bytes):
    """Itera (field_number, wire_type, value) sin requerir librerías externas."""
    pos = 0
    n = len(buf)
    while pos < n:
        tag, pos = _read_varint(buf, pos)
        field_num = tag >> 3
        wire_type = tag & 0x07
        if field_num == 0:
            break
        if wire_type == 0:  # varint
            val, pos = _read_varint(buf, pos)
            yield field_num, wire_type, val
        elif wire_type == 1:  # 64-bit
            if pos + 8 > n:
                break
            yield field_num, wire_type, buf[pos:pos + 8]
            pos += 8
        elif wire_type == 2:  # length-delimited
            length, pos = _read_varint(buf, pos)
            if pos + length > n:
                break
            yield field_num, wire_type, buf[pos:pos + length]
            pos += length
        elif wire_type == 5:  # 32-bit
            if pos + 4 > n:
                break
            yield field_num, wire_type, buf[pos:pos + 4]
            pos += 4
        else:
            # Wire type no soportado (3/4 grupos deprecados)
            break


def _decode_utf8(raw: bytes) -> str:
    return raw.decode('utf-8', errors='replace').strip()


def _decode_float32(raw: bytes) -> float:
    if len(raw) != 4:
        return 0.0
    return float(struct.unpack('<f', raw)[0])


def _decode_packed_varints(raw: bytes) -> list[int]:
    out: list[int] = []
    pos = 0
    n = len(raw)
    while pos < n:
        v, pos = _read_varint(raw, pos)
        out.append(v)
    return out


def _parse_backup_category(buf: bytes) -> tuple[str, int]:
    name = ''
    order = 0
    for fnum, wtype, val in _iter_proto_fields(buf):
        if fnum == 1 and wtype == 2:
            name = _decode_utf8(val)
        elif fnum == 2 and wtype == 0:
            order = int(val)
    return name, order


def _parse_backup_chapter(buf: bytes) -> tuple[bool, float]:
    is_read = False
    chapter_num = -1.0
    for fnum, wtype, val in _iter_proto_fields(buf):
        if fnum == 4 and wtype == 0:
            is_read = bool(val)
        elif fnum == 8 and wtype == 5:
            chapter_num = _decode_float32(val)
    return is_read, chapter_num


def _parse_backup_tracking(buf: bytes) -> dict[str, Any]:
    data: dict[str, Any] = {}
    for fnum, wtype, val in _iter_proto_fields(buf):
        if fnum == 1 and wtype == 0:
            data['sync_id'] = int(val)
        elif fnum == 3 and wtype == 0:
            data['media_id'] = int(val)
        elif fnum == 5 and wtype == 5:
            data['last_chapter_read'] = _decode_float32(val)
        elif fnum == 6 and wtype == 0:
            data['total_chapters'] = int(val)
        elif fnum == 7 and wtype == 5:
            data['score'] = _decode_float32(val)
        elif fnum == 8 and wtype == 0:
            data['status'] = int(val)
    return data


def _parse_backup_manga(buf: bytes, categories_by_order: dict[int, str], categories_seq: list[str]) -> dict[str, Any] | None:
    title = ''
    cat_orders: list[int] = []
    read_count = 0
    max_read_num = 0.0
    total_chapters = 0
    anilist_id: int | None = None
    mal_id: int | None = None
    score: int | None = None
    track_status: int | None = None

    for fnum, wtype, val in _iter_proto_fields(buf):
        if fnum == 3 and wtype == 2:
            title = _decode_utf8(val)
        elif fnum == 16 and wtype == 2:
            total_chapters += 1
            is_read, ch_num = _parse_backup_chapter(val)
            if is_read:
                read_count += 1
                if ch_num > max_read_num and math.isfinite(ch_num):
                    max_read_num = ch_num
        elif fnum == 17:
            if wtype == 0:
                cat_orders.append(int(val))
            elif wtype == 2:
                cat_orders.extend(_decode_packed_varints(val))
        elif fnum == 18 and wtype == 2:
            tr = _parse_backup_tracking(val)
            sid = tr.get('sync_id')
            mid = tr.get('media_id')
            if sid == SYNC_ID_ANILIST and mid:
                anilist_id = int(mid)
            elif sid == SYNC_ID_MAL and mid:
                mal_id = int(mid)
            last_ch = tr.get('last_chapter_read') or 0.0
            if math.isfinite(last_ch) and last_ch > max_read_num:
                max_read_num = float(last_ch)
            if tr.get('score') and math.isfinite(tr['score']):
                s = float(tr['score'])
                if s > 10:
                    s = s / 10.0
                if s >= 1:
                    score = max(1, min(10, int(round(s))))
            if tr.get('status') is not None:
                track_status = int(tr['status'])
            if tr.get('total_chapters') and tr['total_chapters'] > total_chapters:
                total_chapters = int(tr['total_chapters'])

    if not title and not anilist_id and not mal_id:
        return None

    # Determinar carpeta/categoría principal
    folder_name = ''
    for order in cat_orders:
        if order in categories_by_order:
            folder_name = categories_by_order[order]
            break
        if 0 <= order < len(categories_seq):
            folder_name = categories_seq[order]
            break

    chapters_read = max(read_count, int(math.floor(max_read_num)))
    if track_status == 2:  # COMPLETED en MAL/AniList
        inferred_status = 'leido'
    elif track_status == 4:  # DROPPED
        inferred_status = 'dropeado'
    elif track_status == 6:  # PLAN_TO_READ
        inferred_status = 'pendiente'
    elif chapters_read > 0 and total_chapters > 0 and chapters_read >= total_chapters:
        inferred_status = 'leido'
    elif chapters_read > 0:
        inferred_status = 'leyendo'
    else:
        inferred_status = 'pendiente'

    return {
        'title': title,
        'anilist_id': anilist_id,
        'mal_id': mal_id,
        'chapters_read': max(0, chapters_read),
        'total_chapters': max(0, total_chapters),
        'score': score,
        'status': inferred_status,
        'folder_name': folder_name[:120],
    }


def decode_tachibk_bytes(raw_bytes: bytes) -> list[dict[str, Any]]:
    """Decodifica un archivo .tachibk / .proto.gz (gzip + protobuf) o JSON exportado."""
    if not raw_bytes:
        return []

    # Intentar descompresión gzip (magic 1f 8b)
    if len(raw_bytes) >= 2 and raw_bytes[0] == 0x1F and raw_bytes[1] == 0x8B:
        try:
            payload = gzip.decompress(raw_bytes)
        except OSError as exc:
            raise ValueError(f'El archivo comprimido .tachibk/.proto.gz no es válido: {exc}')
    else:
        payload = raw_bytes

    # Si es JSON (exportaciones de Suwayomi / backups JSON legados)
    stripped = payload.lstrip()
    if stripped.startswith(b'{') or stripped.startswith(b'['):
        try:
            parsed = json.loads(payload.decode('utf-8'))
            return normalize_yomi_json(parsed)
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError(f'JSON de biblioteca inválido: {exc}')

    # Decodificar protobuf Backup: primero categorías (field 2), luego mangas (field 1)
    categories_by_order: dict[int, str] = {}
    categories_seq: list[str] = []
    raw_mangas: list[bytes] = []

    for fnum, wtype, val in _iter_proto_fields(payload):
        if fnum == 2 and wtype == 2:
            name, order = _parse_backup_category(val)
            if name:
                categories_seq.append(name)
                categories_by_order[order] = name
        elif fnum == 1 and wtype == 2:
            raw_mangas.append(val)

    items: list[dict[str, Any]] = []
    for mbuf in raw_mangas:
        item = _parse_backup_manga(mbuf, categories_by_order, categories_seq)
        if item:
            items.append(item)
    return items


def normalize_yomi_json(data: Any) -> list[dict[str, Any]]:
    """Normaliza una lista JSON de items tipo Suwayomi o backup Yomi."""
    if isinstance(data, dict):
        raw_list = (
            data.get('items')
            or data.get('backupManga')
            or data.get('mangas')
            or data.get('library')
            or []
        )
        raw_cats = data.get('backupCategories') or data.get('categories') or []
    elif isinstance(data, list):
        raw_list = data
        raw_cats = []
    else:
        return []

    cat_map: dict[int, str] = {}
    for idx, c in enumerate(raw_cats):
        if isinstance(c, dict) and c.get('name'):
            order = int(c.get('order', idx))
            cat_map[order] = str(c['name']).strip()[:120]

    items: list[dict[str, Any]] = []
    for entry in raw_list:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get('title') or entry.get('name') or '').strip()
        anilist_id = entry.get('anilist_id') or entry.get('anilistId')
        mal_id = entry.get('mal_id') or entry.get('malId')
        try:
            anilist_id = int(anilist_id) if anilist_id else None
        except (TypeError, ValueError):
            anilist_id = None
        try:
            mal_id = int(mal_id) if mal_id else None
        except (TypeError, ValueError):
            mal_id = None

        # Extraer tracking si viene como lista de Tachiyomi JSON
        tracking = entry.get('tracking')
        if isinstance(tracking, list):
            for tr in tracking:
                if not isinstance(tr, dict):
                    continue
                if tr.get('syncId') == SYNC_ID_ANILIST and tr.get('mediaId'):
                    anilist_id = int(tr['mediaId'])
                elif tr.get('syncId') == SYNC_ID_MAL and tr.get('mediaId'):
                    mal_id = int(tr['mediaId'])

        if not title and not anilist_id and not mal_id:
            continue

        ch_raw = (
            entry.get('chapters_read')
            if entry.get('chapters_read') is not None
            else entry.get('readCount', entry.get('chaptersRead', 0))
        )
        try:
            chapters_read = max(0, int(float(ch_raw or 0)))
        except (TypeError, ValueError):
            chapters_read = 0

        tot_raw = entry.get('total_chapters') or entry.get('chapterCount') or entry.get('totalChapters') or 0
        try:
            total_chapters = max(0, int(float(tot_raw or 0)))
        except (TypeError, ValueError):
            total_chapters = 0

        folder_name = str(entry.get('folder_name') or entry.get('category') or '').strip()[:120]
        if not folder_name and isinstance(entry.get('categories'), list) and entry['categories']:
            first_cat = entry['categories'][0]
            if isinstance(first_cat, dict) and first_cat.get('name'):
                folder_name = str(first_cat['name']).strip()[:120]
            elif isinstance(first_cat, int) and first_cat in cat_map:
                folder_name = cat_map[first_cat]
            elif isinstance(first_cat, str):
                folder_name = first_cat.strip()[:120]

        score_val = None
        if entry.get('score') not in (None, '', 0):
            try:
                s = float(entry['score'])
                if s > 10:
                    s = s / 10.0
                if s >= 1:
                    score_val = max(1, min(10, int(round(s))))
            except (TypeError, ValueError):
                score_val = None

        raw_status = str(entry.get('status') or '').strip().lower()
        valid_statuses = {c[0] for c in UserMangaEntry.STATUS_CHOICES}
        if raw_status in valid_statuses:
            inferred_status = raw_status
        elif chapters_read > 0 and total_chapters > 0 and chapters_read >= total_chapters:
            inferred_status = 'leido'
        elif chapters_read > 0:
            inferred_status = 'leyendo'
        else:
            inferred_status = 'pendiente'

        items.append({
            'title': title,
            'anilist_id': anilist_id,
            'mal_id': mal_id,
            'chapters_read': chapters_read,
            'total_chapters': total_chapters,
            'score': score_val,
            'status': inferred_status,
            'folder_name': folder_name,
        })
    return items


def _find_manga_local(item: dict[str, Any]) -> Manga | None:
    anilist_id = item.get('anilist_id')
    mal_id = item.get('mal_id')
    title = (item.get('title') or '').strip()

    if anilist_id:
        m = Manga.objects.filter(anilist_id=anilist_id).first()
        if m:
            return m
    if mal_id:
        m = Manga.objects.filter(mal_id=mal_id).first()
        if m:
            return m
    if title:
        # Búsqueda exacta primero (romaji / inglés / nativo)
        m = Manga.objects.filter(
            Q(title__iexact=title)
            | Q(title_english__iexact=title)
            | Q(title_native__iexact=title)
        ).first()
        if m:
            return m
        # Luego sinónimos / contiene si el título tiene longitud suficiente
        if len(title) >= 4:
            m = Manga.objects.filter(
                Q(synonyms__icontains=title)
                | Q(title__icontains=title)
                | Q(title_english__icontains=title)
            ).order_by('-popularity').first()
            if m:
                return m
    return None


def _lookup_manga_remote(item: dict[str, Any]) -> Manga | None:
    """Consulta AniList con tope de seguridad si no hubo coincidencia local."""
    from mangas.services import fetch_and_cache_manga_catalog, get_or_sync_manga_detail

    anilist_id = item.get('anilist_id')
    if anilist_id:
        try:
            m, _ = get_or_sync_manga_detail(int(anilist_id))
            if m:
                return m
        except Exception:
            pass

    title = (item.get('title') or '').strip()
    if title:
        try:
            res = fetch_and_cache_manga_catalog({
                'q': title,
                'include_novels': '1',
                'page': 1,
                'page_size': 3,
                'ordering': 'popularity',
            })
            results = res.get('results') or []
            if results:
                return results[0]
        except Exception:
            pass
    return None


def import_yomi_items_for_user(
    user,
    items: list[dict[str, Any]],
    allow_remote_lookup: bool = True,
) -> dict[str, Any]:
    """
    Importa entradas normalizadas de Mihon/Komikku/Tachiyomi/Suwayomi a UserMangaEntry
    y crea UserMangaFolder según las categorías presentes.
    """
    created = 0
    updated = 0
    not_found: list[str] = []
    folders_created = 0
    remote_lookups_used = 0

    folder_cache: dict[str, UserMangaFolder] = {
        f.name.lower(): f for f in UserMangaFolder.objects.filter(user=user)
    }

    for item in items:
        manga = _find_manga_local(item)
        if not manga and allow_remote_lookup and remote_lookups_used < MAX_REMOTE_LOOKUPS:
            remote_lookups_used += 1
            manga = _lookup_manga_remote(item)

        if not manga:
            label = item.get('title') or f"AniList #{item.get('anilist_id') or item.get('mal_id')}"
            if len(not_found) < 40:
                not_found.append(label)
            continue

        folder_obj = None
        fname = (item.get('folder_name') or '').strip()
        if fname and fname.lower() not in ('default', 'predeterminado', 'sin categoría'):
            key = fname.lower()
            if key in folder_cache:
                folder_obj = folder_cache[key]
            else:
                folder_obj, f_created = UserMangaFolder.objects.get_or_create(user=user, name=fname)
                folder_cache[key] = folder_obj
                if f_created:
                    folders_created += 1

        ch_read = max(0, int(item.get('chapters_read') or 0))
        st = item.get('status') or 'pendiente'
        score_val = item.get('score')

        existing = UserMangaEntry.objects.filter(user=user, manga=manga).first()
        if existing:
            changed = False
            if ch_read > (existing.chapters_read or 0):
                existing.chapters_read = ch_read
                changed = True
            if existing.status == 'pendiente' and st in ('leyendo', 'leido', 'dropeado'):
                existing.status = st
                changed = True
            elif st == 'leido' and existing.status != 'leido':
                existing.status = 'leido'
                changed = True
            if existing.score is None and score_val is not None:
                existing.score = score_val
                changed = True
            if existing.folder_id is None and folder_obj is not None:
                existing.folder = folder_obj
                changed = True
            if changed:
                existing.save()
                updated += 1
        else:
            UserMangaEntry.objects.create(
                user=user,
                manga=manga,
                status=st,
                chapters_read=ch_read,
                score=score_val,
                folder=folder_obj,
            )
            created += 1

    return {
        'total_items': len(items),
        'created': created,
        'updated': updated,
        'folders_created': folders_created,
        'not_found_count': len(not_found),
        'not_found_sample': not_found[:15],
        'remote_lookups_used': remote_lookups_used,
        'message': (
            f'Importación completada: {created} nuevas obras, {updated} actualizadas'
            + (f', {folders_created} carpetas creadas' if folders_created else '')
            + (f' ({len(not_found)} sin coincidencia en el catálogo).' if not_found else '.')
        ),
    }
