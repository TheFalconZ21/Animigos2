from django.urls import path
from . import admin_views, admin_action_history_views

urlpatterns = [
    path('overview/', admin_views.overview_analytics, name='admin-overview'),
    path('rooms/', admin_views.rooms_analytics, name='admin-rooms'),
    path('rooms/create/', admin_views.admin_create_room, name='admin-room-create'),
    path('rooms/<uuid:pk>/ping/', admin_views.ping_room, name='admin-room-ping'),
    path('rooms/<uuid:room_id>/moderate/', admin_views.admin_moderate_room, name='admin-room-moderate'),
    path('rooms/cleanup-policy/', admin_views.admin_rooms_cleanup_policy, name='admin-rooms-cleanup-policy'),
    path('rooms/cleanup-run/', admin_views.admin_rooms_cleanup_run, name='admin-rooms-cleanup-run'),
    path('algorithm/', admin_views.algorithm_analytics, name='admin-algorithm'),
    path('algorithm/simulate/', admin_views.simulate_algorithm, name='admin-algorithm-simulate'),
    path('algorithm/calibrate/', admin_views.calibrate_algorithm, name='admin-algorithm-calibrate'),
    path('recommender/weights/', admin_views.recommender_weights_view, name='admin-recommender-weights'),
    path('growth/', admin_views.growth_analytics, name='admin-growth'),
    path('users/', admin_views.admin_users_list, name='admin-users-list'),
    path('users/create/', admin_views.admin_create_user, name='admin-user-create'),
    path('users/<str:user_id>/', admin_views.admin_user_detail_or_delete, name='admin-user-detail-delete'),
    path('users/<str:user_id>/moderate/', admin_views.admin_moderate_user, name='admin-user-moderate'),
    path('user-actions/', admin_action_history_views.admin_user_actions_list, name='admin-user-actions-list'),
    path('user-actions/revert/', admin_action_history_views.admin_revert_user_action, name='admin-user-actions-revert'),
    path('user-actions/edit-content/', admin_action_history_views.admin_edit_action_content, name='admin-user-actions-edit-content'),
    path('animes/', admin_views.admin_create_anime, name='admin-anime-create'),
    path('animes/<int:mal_id>/', admin_views.admin_update_anime, name='admin-anime-update'),
]
