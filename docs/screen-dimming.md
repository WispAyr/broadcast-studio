# Screen dimming (Main Wall and Main Studio Middle)

A black layer over the whole player page, driven from Crosspoint. It is for lowering the studio light level from the intranet's Studio 1 page (sliders next to the lights). It is software dimming only: the picture goes darker, the screen's backlight is not touched.

- **Source:** the Crosspoint channel `studio1.screens.brightness` (PR WispAyr/crosspoint#220), mapped by the `bs-vars` adapter to the variables `xp:screens.dim.mainwall` and `xp:screens.dim.middle` (numbers, 100 = not dimmed). They arrive over the screen's socket like every other `xp:*` value. Nothing here talks to Crosspoint directly.
- **Which screen follows which:** `screen.config.dimKey` (`mainwall` or `middle`) if set, otherwise the screen's name ("Main Wall" -> mainwall, "Middle" -> middle). Anything with "Display 1" or "Display 2" in its name follows nothing: the Studio Display Kiosk app dims those, so they are never dimmed twice.
- **Layer:** `components/ScreenDimLayer.jsx`, a fixed black div on `document.body` (outside the page's own transform and filter), above everything, `pointer-events: none`, 300 ms opacity fade in CSS. It stays mounted for the life of the page, so scene and layout switches never reload or remount it.
- **Floor and drops:** levels are held between 30 and 100. `null` (channel not live, adapter down) is ignored, so the last level stays. The last level is kept in `localStorage` (`bs:screen-dim:<key>`) so a page reload comes back at the same brightness with no bright flash.
- **Previews and the Middle snapshot:** a page with no socket snapshot (`?preview=1`) reads the same variable through the existing `/api/xp-vars` fallback.

Tests: `node --test client/src/lib/screenDim.test.mjs`.

To turn it on: deploy Crosspoint #220, enable the two `bs-vars` mappings from `adapters/bs-vars/deploy/config.example.json`, then deploy this build. The Middle screen is only dimmed if its picture comes from this player page.
