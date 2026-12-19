# EQUUS — Meet Juniper

An interactive 3D horse in a golden-hour meadow, built with three.js. Juniper is a
rigged, procedurally animated warmblood you can walk, trot, canter, gallop, steer,
jump, pet and feed carrots — while changing her coat, the camera and the time of day.

**Live:** https://dipanshuambilkar03.github.io/equus-juniper/
**Source:** https://github.com/DipanshuAmbilkar03/equus-juniper

Open **`index.html`** in a modern browser, or share the live link above. The site is
plain static files hosted on GitHub Pages; it also runs fully offline straight from
this folder with no build step, no server and no network requests.

---

## Controls

### Desktop

| Action | Keys / input |
| --- | --- |
| Change gait | `W` / `S`, `↑` / `↓`, or click the dock (also `1`–`5`: stand, walk, trot, canter, gallop) |
| Steer | `A` / `D` or `←` / `→` (camera-relative; she steers herself gently along the fence if you let her run) |
| Jump | `Space` (or the jump button) |
| Pet | Click Juniper, press `P`, or the heart button |
| Offer a carrot | `F` or the carrot button (she stretches for it, takes it, chews, and bond grows) |
| Orbit / zoom | Drag the scene / mouse wheel (pinch on touch) |
| Cycle camera view | `C` or the Camera chips (Portrait · Profile · Close-up · Pasture) |
| Cycle time of day | `T` or the Light chips (Golden Hour · Morning Mist · High Noon · Dusk) |
| Sound on / off | `M` or the speaker button |
| Hide / show interface | `H` (also the eye button; restore from the pill top-right or `H` again) |
| Help | `/` or the `?` button; `Esc` closes it |
| Start over | `R` (back to the gate; bond and settings are kept) |

Click a coat swatch in the **Customise** panel to switch between Chestnut, Bay,
Black, Dapple Grey and Palomino. Drag slightly while pressing on Juniper to orbit
instead of petting; a still click pets her.

### Touch / small screens (≤ 860 px)

The studio panel becomes a bottom sheet: tap the floating **Customise** button to
open it and the `×` (or tap the meadow) to close it. The bottom bar holds steer
left/right, pet, carrot and jump; gaits sit in the dock above it. Drag or pinch
the scene to orbit and zoom; tap Juniper to pet her.

Juniper blinks, swishes her tail, snorts, looks at you while you pet her, and
lowers her head to graze if you leave her standing for a while. Bond grows through
five levels (Curious → Friendly → Trusting → Devoted → Kindred), shown by the
hearts in the panel. Sound is fully synthesised in the browser (wind, birds,
crickets, hooves, snorts, munching, UI chimes) and starts on your first gesture.

Add `?post=0` to force direct rendering, `?post=1` to force the bloom composer even
on software WebGL, or `?dpr=1` / `?dpr=2` to pin the pixel ratio.

---

## What is in the box

```
index.html              page shell and interface markup
three.min.js            three.js r180 (classic global build, includes post-processing passes)
src/
  style.css             editorial glass UI, responsive rules, reduced-motion support
  app.js                boot, renderer/composer, camera rig, input, bond logic, UI wiring
  world.js              moods, sky shader, terrain, mountains, trees, grass, props, particles, baked haze
  horse.js              rig, analytic IK, gait engine, behaviour, coats, hair, eyelids, carrot, hearts
  audio.js              Web Audio synth soundscape
  extract_blend.py      Blender (bpy) script that pulled raw geometry/normals/UVs from the CC0 source .blend
  build_assets.py       builds the rig, skin weights, hair cards/strands, textures → assets/horse-data.js
assets/
  horse-data.js         embedded runtime asset (geometry, skeleton, weights, data-URL textures, ~3.4 MB)
  og.jpg                1200×630 social share card (Open Graph / Twitter)
  fonts/                Fraunces (roman + italic) and Manrope, WOFF2
  horse_raw.npz         intermediate raw mesh extracted from the source .blend
  horse_built.npz       intermediate debug dump of the built rig/weights
  source-textures/      optimised source textures used by build_assets.py
```

### Rendering & visual design

- **Renderer**: WebGL2 via three.js r180, ACES filmic tone mapping, sRGB output,
  soft PCF shadow map (2048², tight 48 m frustum around the paddock). Pixel ratio
  is capped at 2 and dropped to 1 automatically if the first seconds average
  under ~23 fps.
- **Post-processing**: on real GPUs the scene renders through an MSAA half-float
  `EffectComposer` → `RenderPass` → `UnrealBloomPass` → `OutputPass`. On software
  rasterisers (no hardware GPU) the app skips bloom by default and renders
  directly, with the UI reporting which path is active via `EQUUS.app.usePost`.
  `?post=1` forces bloom for testing.
- **Baked aerial perspective (no `scene.fog`)**: three.js applies built-in fog
  after tone mapping when drawing to the screen, but before tone mapping when
  drawing into a render target, so fog + bloom looked very different from the
  direct path. Instead, `EquusWorld._applyHaze()` mirrors the renderer's
  `ACESFilmicToneMapping` + sRGB transfer in JavaScript and pre-mixes distance
  haze (per mood: fog colour, density, exposure) into terrain vertex colours,
  mountain vertex colours and tree-canopy instance colours. Both render paths
  then match closely; only the bloom glow differs.
- **Sky**: a procedural dome shader per mood — horizon/mid/zenith gradient, sun
  disc and glow, animated projected fBm clouds with fake self-shadowing, a moon
  disc and halo, and a twinkling star field. The same shader (clouds, stars and
  moon disabled) feeds a per-mood PMREM environment map for physically based
  highlights on the coat, eyes and metal/glass UI-free scene materials.
- **Moods**: *Golden Hour*, *Morning Mist*, *High Noon* and *Dusk* each carry
  their own sun direction/colour, hemisphere, ambient/fill light, sky palette,
  cloud amount, fog/haze, exposure, bloom settings, grass tint, wind, pollen,
  vignette, stars, moon, fireflies and lantern levels.
- **Meadow**: 150×150-segment terrain with procedural colour patchwork and cloud
  texture; two rings of low-poly mountain ridges; a 20 m-radius post-and-rail
  paddock with a gate, lantern posts and warm point lights; six hero trees and
  36 meadow-edge trees built from canopy blobs and tapered trunks; a distant
  treeline of ~320 blobs; ~24 000 instanced grass tufts with wind motion and
  colour variation; 1 700 wildflowers; a trough, hay bales, rocks and an
  “EQUUS · Willow Meadow” signpost; drifting pollen, dusk fireflies, a pooled
  dust-puff system for hoof strikes and landings, and pooled heart sprites.

### The horse

- **Source mesh**: the CC0 “Realtime Rancher's 3D Model Pack” horse by Lyndon
  Daniels, extracted from the `.blend` with `src/extract_blend.py` (per-corner
  normals, UVs and hair flow preserved). `src/build_assets.py` scales it to
  metres (≈16.1 hh at the ears, hooves at y = 0, facing +Z), authors the 27-bone
  skeleton and smooth skin weights, splits the coat into body/eyes/hair, adds
  secondary mane cards, mirrored mane layer, tail and 3D strand tubes, and packs
  all textures as data URLs into `assets/horse-data.js`.
  Rebuild with `python3 src/build_assets.py` (needs `numpy`; `extract_blend.py`
  needs Blender's `bpy` and the original `.blend`, which is not redistributed here).
- **Skinning**: all deformation runs in JavaScript — a compact 4-weight linear
  blend skinning pass updates body, eyes, hair cards and strands each frame, with
  wind and inertia displacement applied to hair in the same pass.
- **Legs**: analytic two-bone sagittal IK per leg with a stretch cap; hooves stay
  planted on the ground during stance, lift with gait-specific trajectories, flex
  at the fetlock and emit footfall events that drive hoof sounds, dust and body
  bob. Jumping lifts the whole body on a parabola with tucked legs and landing
  dust.
- **Gaits**: stand, walk (4-beat lateral), trot (diagonal pairs), canter (3-beat)
  and gallop (4-beat transverse), each with its own stride period, duty factor,
  stride amplitude, lift, body bob/pitch/roll, neck/head nod, tail lift/swing,
  ear position and hoof-flex profile. Gaits cross-fade smoothly. `EQUUS.pose(gait, phase)`
  freezes any gait at any phase for inspection.
- **Behaviour**: idle breathing and weight shift, random blinks with spherical-cap
  eyelids, tail swishes, occasional snorts, camera-aware head look while being
  petted or offered a carrot, carrot prop that follows the muzzle and disappears
  as she takes it, a chewing cycle with synth munching, and auto-grazing after
  roughly six seconds of standing still. Steering is camera-relative with gentle
  fence-following assistance and a hard safety boundary.
- **Coats**: Chestnut (flaxen mane), Bay, Black, Dapple Grey and Palomino. Each
  recolours the coat texture (preserving socks, blaze and markings), the hair
  cards and strand vertex colours, and adjusts sheen, roughness, lid colour and
  eye wetness.

### Interface

Editorial natural-luxury layout: brand, “No. 07 — The Horse / Juniper” editorial
block with stats, a right-hand glass studio panel (Bond, Coat, Light, Camera),
bottom gait dock with live speed readout, action cluster, keyboard hints, toasts,
tooltips, a help modal, and a “Show interface” pill when the UI is hidden. On
small screens the editorial block and floating action cluster hide, the studio
becomes a bottom sheet, and touch controls appear. Respects
`prefers-reduced-motion`. Fonts are local WOFF2 files (no CDN).

### Audio

`src/audio.js` synthesises everything with Web Audio: filtered-noise wind and
grain rustle, sparse bird chirps by day and crickets at dusk, hoof thuds scaled by
gait and stride, snorts, nickers (a filtered sawtooth glide), crunchy carrot
bites, a jump whoosh/landing thump, and soft chime/click UI feedback. The context
is created on the first user gesture (click, key, touch) and can be muted with
`M` or the speaker button.

### Debug API

When the page is ready, `window.EQUUS` exposes:

```js
EQUUS.ready                 // true once the scene is built
EQUUS.pause(); EQUUS.resume()
EQUUS.step(n, dt)           // advance the simulation deterministically (pauses the loop)
EQUUS.render()
EQUUS.setGait('gallop')     // stand | walk | trot | canter | gallop
EQUUS.pose('trot', 0.25)    // freeze a gait at a cycle phase
EQUUS.setCoat('grey')       // chestnut | bay | black | grey | palomino
EQUUS.setMood('dusk')       // golden | morning | noon | dusk
EQUUS.setCam('closeup', true) // portrait | profile | closeup | pasture
EQUUS.bond(14)              // add bond points
EQUUS.reset()
EQUUS.app, EQUUS.horse, EQUUS.world, EQUUS.audio, EQUUS.camera, EQUUS.renderer, EQUUS.scene
```

---

## Verification

Tested headlessly (Chromium + SwiftShader) by driving the real page over `file://`:

- **Load**: zero console errors or warnings, zero external requests, ready in
  software WebGL; 11 requests total (document, CSS, three.min.js, asset bundle,
  4 scripts, 3 fonts — all local).
- **Interactions**: gait buttons and `W`/`S`/`1`–`5`, `A`/`D` steering, jump
  (apex height, dust, landing), treat flow (carrot visible → taken → chewed →
  toast + bond), click-to-pet (vs. drag-to-orbit), bond levels and hearts, coat
  and mood switching, all four camera presets, `C`/`T`/`H`/`M`/`R`/`/`/`Esc`
  keys, help modal, tooltips, sound toggle and every synth effect, reset.
- **Rendering paths**: `?post=0` vs `?post=1` compared side by side for golden
  hour and dusk (bloom on lanterns, sky glow, stars), plus the software fallback.
- **Responsive**: 1440×900, 1280×800, 1024×768, 900×700 and 390×844 (mobile
  sheet, touch steering, tap-to-pet, pinch zoom, touch orbit, help modal fits),
  window resizing without overflow.
- **Performance** (real GPU expected): ~640k triangles, ~50 draw calls, 12 textures.

## Deployment

Hosted on GitHub Pages straight from the `main` branch (`.nojekyll`, no build step):
**https://dipanshuambilkar03.github.io/equus-juniper/**. Pushing to `main` redeploys
automatically. `index.html` carries canonical, Open Graph and Twitter card tags
pointing at `assets/og.jpg` (the 1200×630 share card).

The deployed URL was re-verified headlessly over HTTPS: 11 same-origin requests,
zero console errors/warnings, zero failed requests; desktop and mobile layouts,
gait keys and buttons, jump, click-to-pet vs. drag-to-orbit, carrot flow,
coat/mood/camera switching, keyboard shortcuts, reset and the mobile sheet.

## Credits & licences

- **Horse model**: “Realtime Rancher's 3D Model Pack” (horse) by **Lyndon
  Daniels**, released **CC0** via OpenGameArt. Re-rigged, re-textured and
  re-animated in code here; source textures derive from the same pack.
- **three.js** r180 — MIT licence (`three.min.js`).
- **Fonts**: Fraunces (Undercase Type) and Manrope (Mikhail Sharanda) — SIL Open
  Font License 1.1.
- Sky, terrain, mountains, trees, grass, flowers, fence, props, particles, coat
  recolouring, UI and audio are original and generated procedurally in code.
