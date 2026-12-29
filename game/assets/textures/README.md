# Painted fantasy environment textures

Generated on 2026-11-29 with the built-in imagegen tool (not the CLI). Original artwork inspired by classic painted fantasy MMORPG environments; no extracted game assets.

Runtime assets: five 512×512 WebP albedo maps (`*-v1.webp`). Source PNGs are in `../../art-source/textures/`; originals are not shipped to the VPS.

| Map | Usage | World tile size |
| --- | --- | --- |
| grass | Village and meadow ground | 8 units |
| dirt | Main road | 6 units |
| stone | Foundations, chimney, well and portal masonry | 4 units |
| wood | Doors, beams, trunks and lantern posts | 3 units |
| roof | House and well roof slopes | 4 units |

Ground maps use mirrored repetition to avoid a visible boundary. Geometry UVs use local dimensions so long roads and tall pillars keep their material scale. Textures are loaded once, use sRGB and mipmaps, and fall back to solid materials if a file cannot load. Terrain instancing and static shadow caching remain enabled.

To regenerate, use one built-in imagegen call per prompt below, copy the generated PNG into the source directory, then run:

```powershell
ffmpeg -i game/art-source/textures/grass.png -vf scale=512:512:flags=lanczos -c:v libwebp -quality 84 -compression_level 6 game/assets/textures/grass-v1.webp
```

Bump the filename version and the client/server/package allowlists after changing deployed pixels.

## grass

Create a production game-ready seamless square albedo texture for a stylized hand-painted fantasy MMORPG, inspired by the painterly environmental art direction of classic World of Warcraft. Original artwork only. Straight orthographic surface scan, edge-to-edge material, no perspective, no objects standing above the surface, no text, no UI, no border, no watermark. Clearly painted broad forms, soft brush strokes, charming exaggerated shapes, restrained fine detail and readable at a distance. Even diffuse neutral lighting, no cast shadows, no baked directional light, no vignette. Perfectly tileable on all four sides, colors and shapes must continue across opposite edges. This is a color/albedo map, not a rendered scene. Square 1024x1024 composition. Lush stylized meadow grass ground: moss green and muted olive base, soft interlocking patches of broad grass blades, occasional small dry golden blades. Dense continuous short grass with a few tiny dark soil gaps. Medium-scale painterly pattern with subtle variation; avoid large isolated tufts or flowers. Palette moss #6b8241, sage #81914e, olive #526b35, soft yellow green #9ca35e.

## dirt

Create a production game-ready seamless square albedo texture for a stylized hand-painted fantasy MMORPG, inspired by the painterly environmental art direction of classic World of Warcraft. Original artwork only. Straight orthographic surface scan, edge-to-edge material, no perspective, no objects standing above the surface, no text, no UI, no border, no watermark. Clearly painted broad forms, soft brush strokes, charming exaggerated shapes, restrained fine detail and readable at a distance. Even diffuse neutral lighting, no cast shadows, no baked directional light, no vignette. Perfectly tileable on all four sides, colors and shapes must continue across opposite edges. This is a color/albedo map, not a rendered scene. Square 1024x1024 composition. Warm packed earth footpath: ochre tan and dusty brown soil, scattered small irregular flat pebbles, subtle scuffs and tiny soft cracks. Mostly earth, sparse stones, no grass, no repeating large landmarks. Warm desaturated earthy palette #967048, #b39361, #71593f.

## stone

Create a production game-ready seamless square albedo texture for a stylized hand-painted fantasy MMORPG, inspired by the painterly environmental art direction of classic World of Warcraft. Original artwork only. Straight orthographic surface scan, edge-to-edge material, no perspective, no objects standing above the surface, no text, no UI, no border, no watermark. Clearly painted broad forms, soft brush strokes, charming exaggerated shapes, restrained fine detail and readable at a distance. Even diffuse neutral lighting, no cast shadows, no baked directional light, no vignette. Perfectly tileable on all four sides, colors and shapes must continue across opposite edges. This is a color/albedo map, not a rendered scene. Square 1024x1024 composition. Grey fantasy stone masonry: chunky irregular cut stones fitted in staggered rows, broad beveled weathered corners, narrow recessed charcoal mortar. Moss grey slate stones, subtle cool and warm variation with a few muted green lichen marks. Stone blocks 4 to 5 per row, about 5 rows per tile. Avoid bright outlines and dramatic lighting.

## wood

Create a production game-ready seamless square albedo texture for a stylized hand-painted fantasy MMORPG, inspired by the painterly environmental art direction of classic World of Warcraft. Original artwork only. Straight orthographic surface scan, edge-to-edge material, no perspective, no objects standing above the surface, no text, no UI, no border, no watermark. Clearly painted broad forms, soft brush strokes, charming exaggerated shapes, restrained fine detail and readable at a distance. Even diffuse neutral lighting, no cast shadows, no baked directional light, no vignette. Perfectly tileable on all four sides, colors and shapes must continue across opposite edges. This is a color/albedo map, not a rendered scene. Square 1024x1024 composition. Warm aged oak wooden planks for a fantasy village: vertical broad planks running top to bottom, painted long wood grain and a few stylized knots, hand hewn uneven edges, narrow dark seams. Approximately six planks across tile width. Honey umber, muted chestnut, warm grey highlights; no nails, iron parts or cracks extending into holes.

## roof

Create a production game-ready seamless square albedo texture for a stylized hand-painted fantasy MMORPG, inspired by the painterly environmental art direction of classic World of Warcraft. Original artwork only. Straight orthographic surface scan, edge-to-edge material, no perspective, no objects standing above the surface, no text, no UI, no border, no watermark. Clearly painted broad forms, soft brush strokes, charming exaggerated shapes, restrained fine detail and readable at a distance. Even diffuse neutral lighting, no cast shadows, no baked directional light, no vignette. Perfectly tileable on all four sides, colors and shapes must continue across opposite edges. This is a color/albedo map, not a rendered scene. Square 1024x1024 composition. Blue teal slate roof shingles for a cozy fantasy village: overlapping rows of broad chunky slightly uneven rectangular slate tiles, about five tiles per row and six rows. Muted storm blue, dusty teal and deep slate palette, softly painted edges and subtle weathering. Uniform repeated roofing material, no ridge, no roof silhouette, no sky.
