from django.contrib import admin
from .models import Manga


@admin.register(Manga)
class MangaAdmin(admin.ModelAdmin):
    list_display = (
        'anilist_id',
        'mal_id',
        'title',
        'format',
        'country_of_origin',
        'status',
        'score',
        'chapters',
        'volumes',
        'popularity',
        'is_detail_synced',
    )
    list_filter = ('format', 'country_of_origin', 'status', 'is_detail_synced')
    search_fields = ('title', 'title_english', 'title_native', 'anilist_id', 'mal_id')
    ordering = ('-popularity', '-score')
