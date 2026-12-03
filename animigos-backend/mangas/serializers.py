from rest_framework import serializers
from .models import Manga
from .services import MANGA_FORMAT_LABELS, MANGA_STATUS_LABELS


class MangaListSerializer(serializers.ModelSerializer):
    subtype = serializers.SerializerMethodField()
    subtype_display = serializers.SerializerMethodField()
    status_display = serializers.SerializerMethodField()
    synopsis_display = serializers.SerializerMethodField()

    class Meta:
        model = Manga
        fields = [
            'anilist_id',
            'mal_id',
            'title',
            'title_english',
            'title_native',
            'synopsis',
            'synopsis_es',
            'synopsis_display',
            'image_url',
            'banner_url',
            'cover_color',
            'score',
            'popularity',
            'favourites',
            'trending',
            'format',
            'country_of_origin',
            'subtype',
            'subtype_display',
            'status',
            'status_display',
            'chapters',
            'volumes',
            'start_year',
            'end_year',
            'genres',
            'tags_data',
            'authors_data',
        ]

    def get_subtype(self, obj: Manga) -> str:
        return obj.media_subtype

    def get_subtype_display(self, obj: Manga) -> str:
        return MANGA_FORMAT_LABELS.get(obj.media_subtype, obj.format or 'Manga')

    def get_status_display(self, obj: Manga) -> str:
        return MANGA_STATUS_LABELS.get(obj.status or '', obj.status or 'Desconocido')

    def get_synopsis_display(self, obj: Manga) -> str:
        return obj.synopsis_es or obj.synopsis or ''


class MangaDetailSerializer(MangaListSerializer):
    class Meta(MangaListSerializer.Meta):
        fields = MangaListSerializer.Meta.fields + [
            'start_date',
            'end_date',
            'characters_data',
            'relations_data',
            'external_links',
            'is_detail_synced',
            'last_synced_at',
        ]
