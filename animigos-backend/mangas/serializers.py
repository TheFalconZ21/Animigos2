from rest_framework import serializers
from .models import Manga
from .services import (
    MANGA_FORMAT_LABELS,
    MANGA_STATUS_LABELS,
    is_primary_manga_author,
    resolve_manga_primary_title,
)


class MangaListSerializer(serializers.ModelSerializer):
    title = serializers.SerializerMethodField()
    title_romaji = serializers.SerializerMethodField()
    subtype = serializers.SerializerMethodField()
    subtype_display = serializers.SerializerMethodField()
    status_display = serializers.SerializerMethodField()
    synopsis_display = serializers.SerializerMethodField()
    is_pornhwa = serializers.SerializerMethodField()
    authors_data = serializers.SerializerMethodField()

    class Meta:
        model = Manga
        fields = [
            'id',
            'anilist_id',
            'mal_id',
            'mangadex_id',
            'mangaupdates_id',
            'title',
            'title_romaji',
            'title_english',
            'title_native',
            'synopsis',
            'synopsis_es',
            'synopsis_display',
            'image_url',
            'banner_url',
            'cover_color',
            'score',
            'rank',
            'rank_score',
            'popularity',
            'favourites',
            'trending',
            'format',
            'country_of_origin',
            'subtype',
            'subtype_display',
            'is_adult',
            'is_pornhwa',
            'content_rating',
            'status',
            'status_display',
            'chapters',
            'volumes',
            'latest_chapter',
            'latest_chapter_num',
            'latest_chapter_at',
            'release_weekday',
            'start_year',
            'end_year',
            'genres',
            'tags_data',
            'authors_data',
            'related_anime_mal_ids',
        ]

    def get_title(self, obj: Manga) -> str:
        return resolve_manga_primary_title(
            obj.title,
            obj.title_english,
            obj.title_native,
            obj.country_of_origin,
            getattr(obj, 'synonyms', None),
        )

    def get_title_romaji(self, obj: Manga) -> str:
        return (obj.title or '').strip()

    def get_subtype(self, obj: Manga) -> str:
        return obj.media_subtype

    def get_subtype_display(self, obj: Manga) -> str:
        if obj.is_pornhwa:
            return MANGA_FORMAT_LABELS['PORNHWA']
        return MANGA_FORMAT_LABELS.get(obj.media_subtype, obj.format or 'Manga')

    def get_status_display(self, obj: Manga) -> str:
        return MANGA_STATUS_LABELS.get(obj.status or '', obj.status or 'Desconocido')

    def get_synopsis_display(self, obj: Manga) -> str:
        return obj.synopsis_es or obj.synopsis or ''

    def get_authors_data(self, obj: Manga) -> list[dict]:
        raw = obj.authors_data if isinstance(obj.authors_data, list) else []
        creators = [a for a in raw if is_primary_manga_author(a)]
        return creators

    def get_is_pornhwa(self, obj: Manga) -> bool:
        return obj.is_pornhwa


class MangaDetailSerializer(MangaListSerializer):
    class Meta(MangaListSerializer.Meta):
        fields = MangaListSerializer.Meta.fields + [
            'synonyms',
            'start_date',
            'end_date',
            'characters_data',
            'relations_data',
            'external_links',
            'is_detail_synced',
            'last_synced_at',
        ]
