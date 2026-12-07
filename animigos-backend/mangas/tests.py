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
        self.assertEqual(body['cached_count'], 2)
