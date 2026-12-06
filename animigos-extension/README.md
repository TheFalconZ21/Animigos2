# Animigos Sync — Extensión de Navegador (Manifest V3)

Extensión oficial de **Animigos** con dos funciones integradas:

1. **Auto-Tracking de Episodios:** Marca automáticamente los episodios de anime que ves en **Crunchyroll** y **Netflix** al superar el **85% de reproducción** (y los reenvía a **MyAnimeList** / **AniList** si tienes `auto_push` activo).
2. **Puente Local sin CORS para Suwayomi-Server:** Conecta tu instancia personal de **Suwayomi-Server** (`http://127.0.0.1:4567`, red local o VPS) con el visor web ligero de Animigos (`MangaReaderModal`), resolviendo peticiones GraphQL e imágenes autenticadas sin exponer credenciales en servidores externos.

## Instalación en Chrome / Edge / Brave

1. Abre `chrome://extensions` (o `edge://extensions` / `brave://extensions`).
2. Activa **Modo de desarrollador** (esquina superior derecha).
3. Haz clic en **Cargar descomprimida** (*Load unpacked*).
4. Selecciona la carpeta `animigos-extension/` de este repositorio.

## Instalación en Firefox

1. Abre `about:debugging#/runtime/this-firefox`.
2. Haz clic en **Cargar complemento temporal...** (*Load Temporary Add-on...*).
3. Selecciona el archivo `animigos-extension/manifest.json`.

## Configuración

### Auto-Tracking (Crunchyroll & Netflix)
1. Inicia sesión en Animigos (`https://www.animigos.app`), abre **Perfil → Configuración → Integraciones**.
2. En **Auto-Tracking Crunchyroll & Netflix**, pulsa **Generar Token** y copia el token (`animigos_sync_...`).
3. Pega el token en el popup de **Animigos Sync** y pulsa **Guardar**.

### Biblioteca Personal en Suwayomi-Server
1. Si Suwayomi corre en `http://127.0.0.1:4567` o `http://localhost:4567`, el permiso ya está incluido de serie.
2. Si usas otra IP de red local o dominio propio, abre el popup de **Animigos Sync**, escribe la URL en **Host de Suwayomi** y pulsa **Autorizar host y probar**.
3. En Animigos ve a **Perfil → Configuración → Integraciones → Suwayomi-Server (Biblioteca Personal)**, ajusta tus credenciales locales si usas `BASIC_AUTH` o `SIMPLE_LOGIN` / `UI_LOGIN`, y pulsa **Probar conexión**.
