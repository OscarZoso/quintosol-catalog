# Catálogo de juegos · Quinto Sol Studio

Este repositorio es el **panel de control** de la promoción cruzada. Todos los juegos leen `catalog.json` desde GitHub Pages. Para promocionar un juego nuevo, o apagar uno, solo se edita este archivo.

```
quintosol-catalog/
├── catalog.json          ← la lista de juegos (lo único que editas normalmente)
├── img/
│   ├── icons/            ← íconos 256×256 .webp  (nombre = id del juego)
│   └── banners/          ← banners 1024×500 .webp (opcional)
├── sdk/QuintoSolCrossPromo.js ← copia del módulo que va dentro de cada juego (los juegos NO lo cargan de aquí)
├── .nojekyll             ← para que GitHub Pages sirva todo tal cual
└── README.md
```

URL pública: `https://oscarzoso.github.io/quintosol-catalog/catalog.json`

## Campos de cada juego

| Campo | Qué es | Reglas |
|---|---|---|
| `id` | Identificador corto | minúsculas, números, `-` o `_` (ej. `itza`) |
| `name` | Nombre visible | máx. 40 caracteres |
| `android` | Paquete de Android | ej. `mx.itza.app` |
| `ios` | Bundle de iOS (futuro) | vacío si no hay |
| `description` | Frase gancho `es` / `en` / `pt` | máx. 160 caracteres cada una |
| `icon` | Ícono | `img/icons/<id>.webp` |
| `banner` | Banner (opcional) | `img/banners/<id>.webp` o vacío |
| `color` | Color del juego | `#rrggbb` |
| `googlePlay` | Link de Play | `https://play.google.com/store/apps/details?id=<paquete>` (sin nada más) |
| `appStore` | Link de App Store (futuro) | `https://apps.apple.com/mx/app/<nombre>/id123456789` o vacío |
| `priority` | Qué tanto sale en el cameo | 0 a 100. **0 = no sale**. 10 sale 10 veces más que 1 |
| `active` | Encendido | `true` / `false` |
| `featured` | Destacado | `true` = sale primero en "Más juegos" y pesa el doble en el cameo |

## Reglas del cameo

```json
"cameo": { "enabled": true, "firstAfter": 3, "everyHours": 24, "restAfterCloses": 3, "restHours": 72 }
```
Primera vez en el 3er momento feliz, luego máximo 1 cada 24 h; si lo cierran 3 veces seguidas, descansa 72 h. `"enabled": false` lo apaga en todos los juegos.

## Recetas

**Publicar un juego nuevo**
1. Sube su ícono a `img/icons/<id>.webp` (256×256).
2. Copia un bloque en `catalog.json`, cambia los datos y pon `"active": true`.
3. Cambia `"updated"` a la fecha de hoy y haz commit.
4. En máximo 6 horas (o al abrir el juego de nuevo pasado ese tiempo) aparece en todos tus juegos.

**Apagar un juego**: `"active": false`.
**Empujar un lanzamiento**: `"featured": true` y `"priority": 20`.

## Reglas de seguridad (las aplican los juegos)

- Si el JSON tiene un error, los juegos lo ignoran y siguen con la última versión buena.
- Un juego con un link que no sea de Play/App Store, o con imagen fuera de este repo, se descarta.
- Los juegos nunca ejecutan nada de aquí: solo leen datos.

Antes de hacer commit, puedes revisar que el JSON esté bien en https://jsonlint.com
