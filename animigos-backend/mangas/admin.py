from django.contrib import admin
from .models import Manga


@admin.register(Manga)
class MangaAdmin(admin.ModelAdmin):
    list_display = (
        'id',
        'anilist_id',
        'mal_id',
        'mangaupdates_id',
        'title',
        'format',
        'country_of_origin',
        'is_adult',
        'status',
        'score',
        'latest_chapter',
        'popularity',
        'is_detail_synced',
    )
    list_filter = ('format', 'country_of_origin', 'is_adult', 'content_rating', 'status', 'is_detail_synced')
    search_fields = ('title', 'title_english', 'title_native', 'anilist_id', 'mal_id', 'mangadex_id', 'mangaupdates_id')
    ordering = ('-popularity', '-score')
