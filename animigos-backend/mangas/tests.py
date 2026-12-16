from decimal import Decimal
from unittest.mock import patch
from django.test import TestCase
from rest_framework.test import APIClient

from .models import Manga
from .services import query_local_manga_fallback


class MangaCatalogTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.berserk = Manga.objects.create(
            anilist_id=30002,
            mal_id=2,
            title='Berserk',
            title_english='Berserk',
            title_native='ベルセルク',
            synopsis='Guts, known as the Black Swordsman...',
            synopsis_es='Guts, conocido como el Espadachín Negro...',
            score=Decimal('9.32'),
            popularity=350000,
            favourites=65000,
            format='MANGA',
            country_of_origin='JP',
            status='RELEASING',
            chapters=None,
            volumes=42,
            start_year=1989,
            genres=['Action', 'Adventure', 'Drama', 'Fantasy', 'Horror'],
            authors_data=[{'id': 96868, 'name': 'Kentarou Miura', 'role_display': 'Historia y Arte'}],
            is_detail_synced=True,
        )
        self.solo_leveling = Manga.objects.create(
            anilist_id=105398,
            mal_id=121496,
            title='Na Honjaman Level Up',
            title_english='Solo Leveling',
            title_native='나 혼자만 레벨업',
            score=Decimal('8.62'),
            popularity=420000,
            favourites=52000,
            format='MANGA',
            country_of_origin='KR',
            status='FINISHED',
            chapters=201,
            volumes=14,
            start_year=2018,
            genres=['Action', 'Adventure', 'Fantasy'],
            tags_data=[
                {'name': 'Dungeon', 'category': 'Setting', 'rank': 92, 'spoiler': False},
                {'name': 'Male Protagonist', 'category': 'Cast', 'rank': 88, 'spoiler': False},
            ],
            authors_data=[{'id': 115000, 'name': 'Chugong', 'role_display': 'Historia / Guion'}],
            is_detail_synced=True,
        )
        self.manhua = Manga.objects.create(
            anilist_id=118500,
            title='Guimi Zhi Zhu',
            title_english='Lord of the Mysteries',
            title_native='诡秘之主',
            score=Decimal('9.10'),
            popularity=180000,
            favourites=25000,
            format='MANGA',
            country_of_origin='CN',
            status='FINISHED',
            start_year=2020,
            genres=['Action', 'Fantasy', 'Mystery'],
            tags_data=[{'name': 'Magic', 'category': 'Theme', 'rank': 90, 'spoiler': False}],
            is_detail_synced=True,
        )

    def test_media_subtype_resolution(self):
        self.assertEqual(self.berserk.media_subtype, 'MANGA')
        self.assertEqual(self.solo_leveling.media_subtype, 'MANHWA')

    def test_local_fallback_filtering(self):
        total_kr, res_kr = query_local_manga_fallback({'formato': 'MANHWA'})
        self.assertEqual(total_kr, 1)
        self.assertEqual(res_kr[0].anilist_id, 105398)

        total_jp, res_jp = query_local_manga_fallback({'formato': 'MANGA', 'q': 'Berserk'})
        self.assertEqual(total_jp, 1)
        self.assertEqual(res_jp[0].anilist_id, 30002)

    @patch('mangas.services._post_json', side_effect=RuntimeError('Simulated offline'))
    def test_list_endpoint_uses_local_fallback_when_offline(self, _mock_post):
        response = self.client.get('/api/mangas/?formato=MANGA')
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['source'], 'local_db_fallback')
        self.assertEqual(body['count'], 1)
        self.assertEqual(body['results'][0]['title'], 'Berserk')
        self.assertEqual(body['results'][0]['subtype_display'], 'Manga')

    @patch('mangas.services._post_json', side_effect=RuntimeError('Simulated offline'))
    def test_retrieve_endpoint_returns_cached_detail(self, _mock_post):
        response = self.client.get('/api/mangas/30002/')
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['anilist_id'], 30002)
        self.assertEqual(body['synopsis_display'], 'Guts, conocido como el Espadachín Negro...')

    def test_taxonomies_endpoint(self):
        response = self.client.get('/api/mangas/taxonomies/')
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertIn('Action', body['genres'])
        self.assertEqual(body['cached_count'], 3)
        self.assertTrue(len(body['genres_structured']) > 0)
        self.assertTrue(len(body['tags']) > 0)
        author_names = [a['name'] for a in body['authors']]
        self.assertIn('Kentarou Miura', author_names)
        self.assertIn('Chugong', author_names)

    @patch('mangas.services._post_json', side_effect=RuntimeError('Simulated offline'))
    def test_manhwa_and_manhua_use_english_title_first(self, _mock_post):
        kr_resp = self.client.get('/api/mangas/?formato=MANHWA').json()
        self.assertEqual(kr_resp['results'][0]['title'], 'Solo Leveling')
        self.assertEqual(kr_resp['results'][0]['title_romaji'], 'Na Honjaman Level Up')

        cn_resp = self.client.get('/api/mangas/?formato=MANHUA').json()
        self.assertEqual(cn_resp['results'][0]['title'], 'Lord of the Mysteries')
        self.assertEqual(cn_resp['results'][0]['title_romaji'], 'Guimi Zhi Zhu')

    def test_multi_tag_intersection_and_score_range_filters(self):
        # Intersección AND de género + tag: Action + Dungeon -> Solo Leveling únicamente
        total_and, res_and = query_local_manga_fallback({'tags': 'Action,Dungeon'})
        self.assertEqual(total_and, 1)
        self.assertEqual(res_and[0].anilist_id, 105398)

        # Rango de nota min_score + max_score: 9.0 a 9.2 -> Lord of the Mysteries (9.10)
        total_range, res_range = query_local_manga_fallback({'min_score': '9.0', 'max_score': '9.2'})
        self.assertEqual(total_range, 1)
        self.assertEqual(res_range[0].anilist_id, 118500)

        # Filtro por autor
        total_author, res_author = query_local_manga_fallback({'author': 'Kentarou Miura'})
        self.assertEqual(total_author, 1)
        self.assertEqual(res_author[0].anilist_id, 30002)
