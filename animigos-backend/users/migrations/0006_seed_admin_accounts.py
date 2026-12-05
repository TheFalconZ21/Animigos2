from django.db import migrations


def seed_admins(apps, schema_editor):
    # Por seguridad, las cuentas administradoras ya no se siembran con contraseñas
    # hardcodeadas en migraciones. Usa `python manage.py createsuperuser` o
    # `ANIMIGOS_ADMIN_PASSWORD=... python scripts/create_admins.py`.
    pass


def unseed_admins(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('users', '0005_alter_useranimeentry_status'),
    ]

    operations = [
        migrations.RunPython(seed_admins, reverse_code=unseed_admins),
    ]
