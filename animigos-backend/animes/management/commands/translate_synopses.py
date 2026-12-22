import os
import time
import json
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import List, Dict, Any
from django.core.management.base import BaseCommand
from animes.models import Anime
from mangas.models import Manga
from core.services.fuentes_externas import traducir_sinopsis_es

logger = logging.getLogger(__name__)

TRANSLATION_PROMPT = """Eres un traductor y editor literario experto en anime, manga y cultura japonesa.
Tu misión es traducir con alta calidad al español neutro las siguientes sinopsis que están en inglés.

Reglas estrictas de traducción:
1. Conserva intactos los nombres propios de personajes, ciudades, organizaciones y títulos.
2. Mantén la terminología canónica de anime/manga cuando corresponda (Shinigami, Hokage, Sensei, Isekai, Nakama, Senpai, Mecha).
3. Adapta modismos en inglés a un español neutro, natural y fluido.
4. Responde ÚNICAMENTE con un arreglo JSON válido con el formato exacto:
[
  {"id": <id_numerico>, "synopsis_es": "Texto traducido al español..."}
]

Lista de obras a traducir:
"""


class Command(BaseCommand):
    help = "Traduce sinopsis del Top N animes y/o mangas al español (GoogleTranslator gratis o Gemini)."

    def add_arguments(self, parser):
        parser.add_argument(
            '--top',
            type=int,
            default=2000,
            help='Cantidad de obras del ranking superior por popularidad a traducir (por defecto 2000)',
        )
        parser.add_argument(
            '--media',
            type=str,
            choices=['anime', 'manga', 'both'],
            default='anime',
            help='Tipo de catálogo a traducir: anime, manga o both (por defecto anime)',
        )
        parser.add_argument(
            '--workers',
            type=int,
            default=6,
            help='Cantidad de hilos concurrentes en modo gratuito (por defecto 6)',
        )
        parser.add_argument(
            '--batch-size',
            type=int,
            default=10,
            help='Tamaño de lote para modo Gemini (por defecto 10)',
        )
        parser.add_argument(
            '--api-key',
            type=str,
            default='',
            help='Gemini API Key (opcional; si no se entrega, usa GoogleTranslator gratis)',
        )
        parser.add_argument(
            '--delay',
            type=float,
            default=0.15,
            help='Pausa en segundos entre traducciones por worker (por defecto 0.15s)',
        )
        parser.add_argument(
            '--free',
            action='store_true',
            help='Usar GoogleTranslator gratuito sin API key',
        )

    def _translate_free_queryset(self, items: list[tuple[int, str, str]], model_cls, pk_field: str, workers: int, delay: float, label: str):
        total = len(items)
        if total == 0:
            self.stdout.write(self.style.SUCCESS(f"[{label}] Todos los títulos del Top ya están traducidos."))
            return 0, 0

        success = 0
        failed = 0
        pending_updates: list[tuple[int, str]] = []

        def _worker(entry: tuple[int, str, str]) -> tuple[int, str, str]:
            pk, title, syn = entry
            tr = traducir_sinopsis_es(syn)
            if delay > 0:
                time.sleep(delay)
            return pk, title, tr

        with ThreadPoolExecutor(max_workers=max(1, min(workers, 12))) as executor:
            futures = [executor.submit(_worker, item) for item in items]
            for idx, fut in enumerate(as_completed(futures), 1):
                try:
                    pk, title, tr = fut.result()
                    if tr:
                        pending_updates.append((pk, tr))
                        success += 1
                    else:
                        failed += 1
                except Exception:
                    failed += 1

                # Guardar en BD cada 25 traducciones para no saturar SQLite/Postgres
                if len(pending_updates) >= 25 or idx == total:
                    for up_pk, up_tr in pending_updates:
                        model_cls.objects.filter(**{pk_field: up_pk}).update(synopsis_es=up_tr)
                    pending_updates.clear()

                if idx % 100 == 0 or idx == total:
                    pct = (idx / total) * 100
                    self.stdout.write(
                        f"[{label}] {idx}/{total} ({pct:.1f}%) · OK: {success} · Fallidos: {failed}"
                    )
                    self.stdout.flush()

        return success, failed

    def handle(self, *args, **options):
        top_limit = options['top']
        media = options['media']
        workers = options['workers']
        delay = options['delay']
        api_key = options['api_key'] or ('' if options['free'] else (os.environ.get('GEMINI_API_KEY') or ''))
        use_free = options['free'] or not api_key

        if not use_free:
            # Modo Gemini opcional si se entrega API key explícita
            try:
                import google.generativeai as genai
                genai.configure(api_key=api_key)
                model = genai.GenerativeModel(
                    model_name='gemini-2.5-flash-lite',
                    generation_config={
                        "response_mime_type": "application/json",
                        "temperature": 0.3,
                    }
                )
            except Exception as e:
                self.stderr.write(self.style.WARNING(f"Gemini no disponible ({e}), usando GoogleTranslator gratis."))
                use_free = True
                model = None
        else:
            model = None

        targets = ['anime', 'manga'] if media == 'both' else [media]

        for target in targets:
            if target == 'anime':
                top_ids = list(
                    Anime.objects.exclude(synopsis='')
                    .order_by('-scored_by', '-score')
                    .values_list('mal_id', flat=True)[:top_limit]
                )
                pending_qs = (
                    Anime.objects.filter(mal_id__in=top_ids, synopsis_es='')
                    .only('mal_id', 'title', 'synopsis')
                    .order_by('-scored_by')
                )
                items = [(a.mal_id, a.title, a.synopsis) for a in pending_qs]
                self.stdout.write(self.style.NOTICE(
                    f"=== [ANIME] Top {top_limit}: {len(top_ids) - len(items)} ya traducidos | {len(items)} pendientes ==="
                ))
                if use_free or not model:
                    ok, fail = self._translate_free_queryset(items, Anime, 'mal_id', workers, delay, 'ANIME')
                else:
                    ok, fail = self._translate_gemini(items, Anime, 'mal_id', model, options['batch_size'], 'ANIME')
                self.stdout.write(self.style.SUCCESS(
                    f"[ANIME] Finalizado · Nuevas: {ok} · Fallidas: {fail} · Total en español: {Anime.objects.exclude(synopsis_es='').count()}"
                ))
            else:
                top_ids = list(
                    Manga.objects.exclude(synopsis='')
                    .order_by('-popularity', '-score')
                    .values_list('id', flat=True)[:top_limit]
                )
                pending_qs = (
                    Manga.objects.filter(id__in=top_ids, synopsis_es='')
                    .only('id', 'title', 'synopsis')
                    .order_by('-popularity')
                )
                items = [(m.id, m.title, m.synopsis) for m in pending_qs]
                self.stdout.write(self.style.NOTICE(
                    f"=== [MANGA] Top {top_limit}: {len(top_ids) - len(items)} ya traducidos | {len(items)} pendientes ==="
                ))
                if use_free or not model:
                    ok, fail = self._translate_free_queryset(items, Manga, 'id', workers, delay, 'MANGA')
                else:
                    ok, fail = self._translate_gemini(items, Manga, 'id', model, options['batch_size'], 'MANGA')
                self.stdout.write(self.style.SUCCESS(
                    f"[MANGA] Finalizado · Nuevas: {ok} · Fallidas: {fail} · Total en español: {Manga.objects.exclude(synopsis_es='').count()}"
                ))

    def _translate_gemini(self, items: list[tuple[int, str, str]], model_cls, pk_field: str, model, batch_size: int, label: str):
        total = len(items)
        ok = 0
        fail = 0
        for i in range(0, total, batch_size):
            batch = items[i : i + batch_size]
            payload = [{"id": pk, "title": title, "synopsis": syn[:1500]} for pk, title, syn in batch]
            prompt = TRANSLATION_PROMPT + json.dumps(payload, ensure_ascii=False, indent=2)
            translated_data: List[Dict[str, Any]] = []
            for attempt in range(1, 4):
                try:
                    resp = model.generate_content(prompt)
                    raw = resp.text.strip()
                    if raw.startswith('```'):
                        raw = raw.split('\n', 1)[1].rsplit('```', 1)[0].strip()
                    translated_data = json.loads(raw)
                    if isinstance(translated_data, list):
                        break
                except Exception as e:
                    self.stderr.write(self.style.WARNING(f"[{label}] Reintento {attempt}/3: {e}"))
                    time.sleep(attempt * 4)
            trans_map = {
                it['id']: str(it['synopsis_es']).strip()
                for it in translated_data
                if isinstance(it, dict) and it.get('id') and it.get('synopsis_es')
            }
            for pk, _, _ in batch:
                tr = trans_map.get(pk)
                if tr:
                    model_cls.objects.filter(**{pk_field: pk}).update(synopsis_es=tr)
                    ok += 1
                else:
                    fail += 1
            time.sleep(2.0)
        return ok, fail
