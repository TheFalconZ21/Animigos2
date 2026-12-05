from decimal import Decimal
from unittest.mock import MagicMock, patch
from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIClient

from animes.models import Anime
from core.services.fuentes_externas import obtener_relaciones_anime
from mangas.models import Manga
from .models import UserAnimeEntry, UserMangaEntry, UserMangaFolder
from .sync_services import pull_anilist_manga_list, pull_mal_manga_list, _get_or_create_prefs, _save_sync_state


class UserMangaListAndUnificationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(username='mangalover', password='password123')
        self.client.force_authenticate(user=self.user)

        # Opt-in para Ranking Otaku
        prefs = _get_or_create_prefs(self.user)
        prefs.privacy_settings = {'participateInRanking': True, 'privacy': {'participateInRanking': True, 'isListPublic': True, 'showStats': True}}
        prefs.save(update_fields=['privacy_settings'])

        self.manga = Manga.objects.create(
            anilist_id=30002,
            mal_id=2,
            title='Berserk',
            title_english='Berserk',
            score=Decimal('9.32'),
            format='MANGA',
            country_of_origin='JP',
            status='RELEASING',
            chapters=380,
            volumes=42,
            start_year=1989,
            genres=['Action', 'Drama', 'Fantasy'],
            authors_data=[{'id': 96868, 'name': 'Kentarou Miura', 'role_display': 'Historia y Arte'}],
        )
        self.novel = Manga.objects.create(
            anilist_id=85470,
            mal_id=70399,
            title='Re:Zero kara Hajimeru Isekai Seikatsu',
            score=Decimal('8.75'),
            format='NOVEL',
            country_of_origin='JP',
            status='FINISHED',
            chapters=120,
            volumes=36,
            start_year=2014,
            genres=['Drama', 'Fantasy', 'Thriller'],
        )
        self.anime = Anime.objects.create(
            mal_id=31240,
            title='Re:Zero - Starting Life in Another World',
            episodes=25,
            duration=24,
            status='FINISHED',
        )

    def test_manga_list_crud_and_folders(self):
        # 1. Crear carpeta
        folder_res = self.client.post('/api/users/my-manga-list/folders/', {'name': 'Obras Maestras Seinen'}, format='json')
        self.assertEqual(folder_res.status_code, 201)
        folder_id = folder_res.json()['id']

        # 2. Agregar manga con capítulos, tomos, tags y carpeta
        add_res = self.client.post(
            '/api/users/my-manga-list/',
            {
                'anilist_id': 30002,
                'status': 'leyendo',
                'chapters_read': 150,
                'volumes_read': 18,
                'score': 10,
                'is_favorite': True,
                'folder_id': folder_id,
                'tags': ['seinen', 'arte-increible'],
                'notes': 'El Eclipse es inolvidable.',
            },
            format='json',
        )
        self.assertEqual(add_res.status_code, 201)
        entry_id = add_res.json()['id']
        self.assertEqual(add_res.json()['chapters_read'], 150)
        self.assertEqual(add_res.json()['volumes_read'], 18)
        self.assertEqual(add_res.json()['folder_name'], 'Obras Maestras Seinen')

        # 3. Actualizar a 'leido' autocompleta capítulos/tomos si estaban en 0 para otra obra
        novel_res = self.client.post(
            '/api/users/my-manga-list/',
            {'anilist_id': 85470, 'status': 'leido', 'score': 9},
            format='json',
        )
        self.assertEqual(novel_res.status_code, 201)
        self.assertEqual(novel_res.json()['chapters_read'], 120)
        self.assertEqual(novel_res.json()['volumes_read'], 36)

        # 4. PATCH de progreso (+1 cap)
        patch_res = self.client.patch(
            f'/api/users/my-manga-list/{entry_id}/',
            {'chapters_read': 151},
            format='json',
        )
        self.assertEqual(patch_res.status_code, 200)
        self.assertEqual(patch_res.json()['chapters_read'], 151)

        # 5. GET listado completo y estadísticas
        list_res = self.client.get('/api/users/my-manga-list/')
        self.assertEqual(list_res.status_code, 200)
        body = list_res.json()
        self.assertEqual(body['stats']['total'], 2)
        self.assertEqual(body['stats']['leyendo'], 1)
        self.assertEqual(body['stats']['leido'], 1)
        self.assertEqual(body['stats']['chapters_read'], 151 + 120)
        self.assertEqual(body['stats']['volumes_read'], 18 + 36)

        # 6. DELETE entrada
        del_res = self.client.delete(f'/api/users/my-manga-list/{entry_id}/')
        self.assertEqual(del_res.status_code, 200)
        self.assertEqual(UserMangaEntry.objects.filter(user=self.user).count(), 1)

    def test_ranking_counts_chapters_and_volumes(self):
        UserAnimeEntry.objects.create(
            user=self.user,
            anime=self.anime,
            status='visto',
            episodes_watched=25,
        )
        UserMangaEntry.objects.create(
            user=self.user,
            manga=self.manga,
            status='leyendo',
            chapters_read=210,
            volumes_read=24,
        )
        UserMangaEntry.objects.create(
            user=self.user,
            manga=self.novel,
            status='leido',
            chapters_read=0,
            volumes_read=0,
        )

        res = self.client.get('/api/users/ranking/?scope=all')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        me = data['current_user']
        self.assertIsNotNone(me)
        self.assertEqual(me['total_episodes'], 25)
        self.assertEqual(me['chapters_read'], 210 + 120)
        self.assertEqual(me['volumes_read'], 24 + 36)
        self.assertEqual(me['mangas_completed'], 1)

    @patch('core.services.fuentes_externas._post_json')
    def test_anime_relations_bridge_includes_manga_and_novels(self, mock_post):
        mock_post.return_value = {
            'data': {
                'Media': {
                    'id': 21355,
                    'relations': {
                        'edges': [
                            {
                                'relationType': 'SOURCE',
                                'node': {
                                    'id': 85470,
                                    'idMal': 70399,
                                    'type': 'MANGA',
                                    'format': 'NOVEL',
                                    'countryOfOrigin': 'JP',
                                    'status': 'RELEASING',
                                    'chapters': None,
                                    'volumes': 38,
                                    'averageScore': 87,
                                    'startDate': {'year': 2014},
                                    'title': {'romaji': 'Re:Zero', 'english': 'Re:ZERO', 'native': 'Re:ゼロ'},
                                    'coverImage': {'large': 'https://example.com/rezero_ln.jpg'},
                                },
                            },
                            {
                                'relationType': 'SEQUEL',
                                'node': {
                                    'id': 108632,
                                    'idMal': 39587,
                                    'type': 'ANIME',
                                    'format': 'TV',
                                    'countryOfOrigin': 'JP',
                                    'status': 'FINISHED',
                                    'seasonYear': 2020,
                                    'averageScore': 84,
                                    'title': {'romaji': 'Re:Zero Season 2', 'english': 'Re:ZERO Season 2'},
                                    'coverImage': {'large': 'https://example.com/rezero_s2.jpg'},
                                },
                            },
                        ]
                    },
                }
            }
        }
        rels = obtener_relaciones_anime(31240)
        self.assertEqual(len(rels), 2)
        # SOURCE (Novela Ligera) tiene prioridad 0 y aparece primero
        self.assertEqual(rels[0]['media_type'], 'MANGA')
        self.assertEqual(rels[0]['anilist_id'], 85470)
        self.assertEqual(rels[0]['format_display'], 'Novela Ligera')
        self.assertEqual(rels[1]['media_type'], 'ANIME')
        self.assertEqual(rels[1]['mal_id'], 39587)

    @patch('mangas.services._post_json', side_effect=RuntimeError('Offline'))
    def test_staff_search_endpoint_local_fallback(self, _mock_post):
        res = self.client.get('/api/mangas/staff/?q=Miura')
        self.assertEqual(res.status_code, 200)
        results = res.json()['results']
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['name'], 'Kentarou Miura')

    @patch('users.sync_services.requests.post')
    @patch('users.sync_services.requests.get')
    def test_anilist_and_mal_manga_pull(self, mock_get, mock_post):
        prefs = _get_or_create_prefs(self.user)
        _save_sync_state(
            prefs,
            {
                'mal': {'connected': True, 'access_token': 'fake_mal_token', 'auto_push': True},
                'anilist': {'connected': True, 'username': 'otaku', 'access_token': 'fake_al_token', 'auto_push': True},
            },
        )

        # Mock AniList MANGA GraphQL
        al_resp = MagicMock()
        al_resp.status_code = 200
        al_resp.json.return_value = {
            'data': {
                'MediaListCollection': {
                    'user': {'id': 1, 'name': 'otaku'},
                    'lists': [
                        {
                            'entries': [
                                {
                                    'status': 'CURRENT',
                                    'score': 9,
                                    'progress': 88,
                                    'progressVolumes': 10,
                                    'notes': 'Leyendo semanalmente',
                                    'media': {
                                        'id': 30002,
                                        'idMal': 2,
                                        'format': 'MANGA',
                                        'countryOfOrigin': 'JP',
                                        'status': 'RELEASING',
                                        'title': {'romaji': 'Berserk'},
                                        'coverImage': {'large': ''},
                                    },
                                }
                            ]
                        }
                    ],
                }
            }
        }
        mock_post.return_value = al_resp
        al_res = pull_anilist_manga_list(self.user)
        self.assertEqual(al_res['created'], 1)
        entry = UserMangaEntry.objects.get(user=self.user, manga=self.manga)
        self.assertEqual(entry.status, 'leyendo')
        self.assertEqual(entry.chapters_read, 88)
        self.assertEqual(entry.volumes_read, 10)

        # Mock MAL /v2/users/@me/mangalist
        mal_resp = MagicMock()
        mal_resp.status_code = 200
        mal_resp.json.return_value = {
            'data': [
                {
                    'node': {'id': 70399, 'title': 'Re:Zero', 'media_type': 'light_novel'},
                    'list_status': {
                        'status': 'on_hold',
                        'score': 8,
                        'num_chapters_read': 45,
                        'num_volumes_read': 12,
                    },
                }
            ],
            'paging': {},
        }
        mock_get.return_value = mal_resp
        mal_res = pull_mal_manga_list(self.user)
        self.assertEqual(mal_res['created'], 1)
        novel_entry = UserMangaEntry.objects.get(user=self.user, manga=self.novel)
        self.assertEqual(novel_entry.status, 'pausado')
        self.assertEqual(novel_entry.chapters_read, 45)
        self.assertEqual(novel_entry.volumes_read, 12)
