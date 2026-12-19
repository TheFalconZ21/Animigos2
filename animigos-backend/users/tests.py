import gzip
import json
import struct
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from animes.models import Anime
from mangas.models import Manga
from .models import (
    Friendship,
    SocialPost,
    UserAnimeEntry,
    UserAnimeFolder,
    UserMangaEntry,
    UserMangaFolder,
)


def _encode_varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            break
    return bytes(out)


def _pb_varint(field_num: int, val: int) -> bytes:
    return _encode_varint((field_num << 3) | 0) + _encode_varint(val)


def _pb_bytes(field_num: int, data: bytes) -> bytes:
    return _encode_varint((field_num << 3) | 2) + _encode_varint(len(data)) + data


def _pb_str(field_num: int, text: str) -> bytes:
    return _pb_bytes(field_num, text.encode('utf-8'))


def _pb_float(field_num: int, val: float) -> bytes:
    return _encode_varint((field_num << 3) | 5) + struct.pack('<f', val)


def _build_synthetic_tachibk(title: str, category_name: str, read_chapters: int, anilist_id: int) -> bytes:
    cat_msg = _pb_str(1, category_name) + _pb_varint(2, 1)
    ch_msgs = b''.join(
        _pb_bytes(16, _pb_varint(4, 1) + _pb_float(8, float(i + 1)))
        for i in range(read_chapters)
    )
    track_msg = _pb_varint(1, 2) + _pb_varint(3, anilist_id) + _pb_float(5, float(read_chapters))
    manga_msg = (
        _pb_str(3, title)
        + ch_msgs
        + _pb_varint(17, 1)
        + _pb_bytes(18, track_msg)
    )
    backup_msg = _pb_bytes(1, manga_msg) + _pb_bytes(2, cat_msg)
    return gzip.compress(backup_msg)


class SocialAndYomiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.alice = User.objects.create_user(username='alice', password='pw')
        self.bob = User.objects.create_user(username='bob', password='pw')
        self.charlie = User.objects.create_user(username='charlie', password='pw')

        # Amistad entre Alice y Bob (no con Charlie)
        Friendship.objects.create(user=self.alice, friend=self.bob)

        self.anime = Anime.objects.create(
            mal_id=52991,
            title='Sousou no Frieren',
            image_url='https://example.com/frieren.jpg',
            episodes=28,
        )
        self.manhwa = Manga.objects.create(
            anilist_id=105398,
            mal_id=121496,
            title='Na Honjaman Level Up',
            title_english='Solo Leveling',
            format='MANGA',
            country_of_origin='KR',
            chapters=200,
            image_url='https://example.com/sl.jpg',
        )
        self.novel = Manga.objects.create(
            anilist_id=999001,
            title='Tensei Shitara Slime Datta Ken',
            title_english='That Time I Got Reincarnated as a Slime',
            format='NOVEL',
            country_of_origin='JP',
            chapters=250,
            image_url='https://example.com/slime.jpg',
        )

    def test_feed_scope_friends_vs_all(self):
        SocialPost.objects.create(
            id='p-bob',
            author=self.bob,
            post_type='busco_manga',
            payload={'busqueda': {'pedido': 'Un manhwa de fantasía'}},
        )
        SocialPost.objects.create(
            id='p-charlie',
            author=self.charlie,
            post_type='busco_anime',
            payload={'busqueda': {'pedido': 'Anime de mechas'}},
        )
        SocialPost.objects.create(
            id='p-alice',
            author=self.alice,
            post_type='recomendacion_general',
            payload={'recomendacion': {'nota': 'Muy bueno', 'anime': {'malId': 52991, 'titulo': 'Frieren'}}},
        )

        self.client.force_authenticate(user=self.alice)
        res_friends = self.client.get('/api/users/feed/')
        self.assertEqual(res_friends.status_code, 200)
        ids_friends = {p['id'] for p in res_friends.data['results']}
        self.assertEqual(ids_friends, {'p-bob', 'p-alice'})

        res_all = self.client.get('/api/users/feed/?scope=all')
        self.assertEqual(res_all.status_code, 200)
        ids_all = {p['id'] for p in res_all.data['results']}
        self.assertEqual(ids_all, {'p-bob', 'p-charlie', 'p-alice'})

    def test_friends_currently_active_uses_english_title_for_kr(self):
        UserAnimeEntry.objects.create(user=self.bob, anime=self.anime, status='viendo', episodes_watched=10)
        UserMangaEntry.objects.create(user=self.bob, manga=self.manhwa, status='leyendo', chapters_read=42)
        UserMangaEntry.objects.create(user=self.charlie, manga=self.novel, status='leyendo', chapters_read=5)

        self.client.force_authenticate(user=self.alice)
        res = self.client.get('/api/users/feed/friends-watching/')
        self.assertEqual(res.status_code, 200)
        items = res.data['items']
        self.assertEqual(len(items), 2)

        by_kind = {it['mediaKind']: it for it in items}
        self.assertIn('anime', by_kind)
        self.assertIn('manga', by_kind)
        self.assertEqual(by_kind['manga']['title'], 'Solo Leveling')
        self.assertEqual(by_kind['manga']['progress'], 42)
        self.assertEqual(by_kind['anime']['progress'], 10)

    def test_collection_post_and_import(self):
        self.client.force_authenticate(user=self.bob)
        create_res = self.client.post('/api/users/feed/', {
            'tipo': 'coleccion',
            'coleccion': {
                'titulo': 'Top Fantasía KR',
                'descripcion': 'Imprescindibles para empezar',
                'mediaKind': 'manga',
                'items': [
                    {'anilistId': self.manhwa.anilist_id, 'titulo': 'Solo Leveling'},
                ],
            },
        }, format='json')
        self.assertEqual(create_res.status_code, 201)
        post_id = create_res.data['id']

        self.client.force_authenticate(user=self.alice)
        imp_res = self.client.post(f'/api/users/feed/{post_id}/import-collection/')
        self.assertEqual(imp_res.status_code, 200)
        self.assertEqual(imp_res.data['importedCount'], 1)
        self.assertEqual(imp_res.data['folderName'], 'Top Fantasía KR')
        self.assertTrue(UserMangaFolder.objects.filter(user=self.alice, name='Top Fantasía KR').exists())
        self.assertTrue(UserMangaEntry.objects.filter(user=self.alice, manga=self.manhwa).exists())
        self.assertTrue(imp_res.data['post']['coleccion']['importadoPorMi'])

    def test_meta_amigos_join_and_progress(self):
        self.client.force_authenticate(user=self.bob)
        create_res = self.client.post('/api/users/feed/', {
            'tipo': 'meta_amigos',
            'meta': {
                'titulo': 'Leer Solo Leveling antes del domingo',
                'mediaKind': 'manga',
                'mediaId': self.manhwa.anilist_id,
                'meta': 20,
                'unidad': 'cap',
                'progresoInicial': 3,
            },
        }, format='json')
        self.assertEqual(create_res.status_code, 201)
        post_id = create_res.data['id']

        self.client.force_authenticate(user=self.alice)
        prog_res = self.client.post(f'/api/users/feed/{post_id}/goal-progress/', {'delta': 5}, format='json')
        self.assertEqual(prog_res.status_code, 200)
        self.assertTrue(prog_res.data['meta']['unidoPorMi'])
        self.assertEqual(prog_res.data['meta']['miProgreso'], 5)
        self.assertEqual(len(prog_res.data['meta']['participantes']), 2)

    def test_import_yomi_tachibk_and_json(self):
        self.client.force_authenticate(user=self.alice)

        # 1) Archivo sintético .tachibk (gzip + protobuf)
        tachibk_bytes = _build_synthetic_tachibk(
            title='Solo Leveling',
            category_name='Favoritos Mihon',
            read_chapters=15,
            anilist_id=self.manhwa.anilist_id,
        )
        upload = SimpleUploadedFile('backup.tachibk', tachibk_bytes, content_type='application/octet-stream')
        res_file = self.client.post('/api/users/my-manga-list/import-yomi/', {
            'file': upload,
            'allow_remote_lookup': 'false',
        }, format='multipart')
        self.assertEqual(res_file.status_code, 200)
        self.assertEqual(res_file.data['created'], 1)
        self.assertEqual(res_file.data['folders_created'], 1)

        entry = UserMangaEntry.objects.get(user=self.alice, manga=self.manhwa)
        self.assertEqual(entry.chapters_read, 15)
        self.assertEqual(entry.folder.name, 'Favoritos Mihon')

        # 2) Lote JSON tipo Suwayomi (actualiza progreso sin bajar el existente y agrega novela)
        res_json = self.client.post('/api/users/my-manga-list/import-yomi/', {
            'allow_remote_lookup': False,
            'items': [
                {'title': 'Solo Leveling', 'anilist_id': self.manhwa.anilist_id, 'chapters_read': 50, 'category': 'Favoritos Mihon'},
                {'title': 'That Time I Got Reincarnated as a Slime', 'chapters_read': 8, 'total_chapters': 250, 'category': 'Novelas'},
            ],
        }, format='json')
        self.assertEqual(res_json.status_code, 200)
        self.assertEqual(res_json.data['created'], 1)
        self.assertEqual(res_json.data['updated'], 1)

        entry.refresh_from_db()
        self.assertEqual(entry.chapters_read, 50)
        self.assertTrue(UserMangaEntry.objects.filter(user=self.alice, manga=self.novel).exists())
