# Universe Explorer

A local Windows astronomy app, built around visual exploration of released observations. Open **Launch.cmd**, or visit **http://127.0.0.1:8765** while the app is running. Use **Stop.cmd** to stop this app's own background process. It listens only on 127.0.0.1.

## Install on your Windows PC

1. Install **64-bit Python 3.11** from [python.org](https://www.python.org/downloads/windows/), including its Python launcher. A modern browser with WebGL is needed for the sky map.
2. Download this repository using **Code → Download ZIP** and extract it, or clone it with Git. Open the extracted project folder.
3. Run **Setup.cmd**. It creates an isolated `.venv`, installs pinned Python dependencies, downloads the small local enhancement model, and installs the official Aladin Lite and Aladin Desktop distributions plus portable Java. The first setup needs internet access and may take several minutes.
4. Open **Launch.cmd**, then choose **Updates → Update Hubble/Webb catalogs** to build your own Hubble, Webb and NASA gallery indexes. You can explore the all-sky map while the indexes populate. The initial archive update can take some time.
5. Use **Stop.cmd** when finished. Optionally run **Create-DesktopShortcut.ps1** to add a launcher to your desktop.

For Python in a custom location, run `Setup.cmd -Python "C:\path\to\python.exe"`. To install the browser workbench first and add the full desktop Aladin package later, use `Setup.cmd -SkipDesktop`; rerun without that option when ready. Running `powershell -NoProfile -ExecutionPolicy Bypass -File .\Setup-UniverseExplorer.ps1 -CheckOnly` checks Python without installing anything.

**No API key or GPU is needed for basic exploration or the legacy CPU upscaler.** For the stronger local NVIDIA Image Lab models, run **Setup-GPU.cmd** once after Setup.cmd. It installs a separate `.venv-gpu`, CUDA-enabled PyTorch, and two verified model downloads (about 3 GB total). A current NVIDIA driver is required; setup executes a real CUDA kernel before reporting success. Optional cloud enhancement requires your own provider account and incurs its charges. Each installation has its own notebooks, routes, downloaded images, caches and credentials; those personal files are excluded from Git.

This repository distributes the application for people to run on their own PCs. It is not a hosted, multi-user website. To update an installation, stop the app, update the source files, rerun Setup.cmd, then launch again. Preserve and back up your `data/` folder. See [third-party notices](THIRD_PARTY.md) for downloaded components and image credits.

## Workspace, saved work, and updates

The sidebar groups the app into **Explore**, **Tours**, **Library**, **Image lab**, and **Research**. The active group exposes its related tools. **Library** searches saved images, researched objects and recordings, and Notebook entries, with pagination, favorites, tags, and story/audio filters. Image Lab keeps a short recent-image shelf with a link to search the full collection.

Use **Panels → Explore / Listen / Research** for a layout preset, then customize individual panels. **↑ Destinations** restores a minimized shortcut strip. Hiding labels and markers keeps the selected card and narration. **Display adjustments** opens the existing Pixel mapping controls. **Loading preference** combines the former priority/preload switches: sharpen the current view first, prefetch while flying, or load only the current view.

**Updates** separates catalog refreshes from map-source checks. **Source & freshness** shows the selected survey's published metadata, observation dates when supplied, and the local retrieval date. Checking a source does not turn historical exposures into new observations or automatically install a separately published survey. Normal cached tiles refresh in the background when revisited online.

Object cards, Notebook, destinations, and tours reuse checked object identities and saved research. **Edit story**, **Update facts**, and **Earlier versions** preserve previous versions and their audio. A tour keeps its approved script until you explicitly adopt an updated story. Saving a Notebook field performs catalog identification and reuses an existing biography; use **Create researched story** for new OpenAI prose, or write your own narration. Catalog notes alone are not marked ready for narration.

**Tours → Prepare tour** checks missing stories, recordings, and snapshots before offering an explicit paid preparation action. **Export tour package** includes the route, frozen scripts, citations, available snapshots, and existing recordings; import creates a new copy. It does not include sky-map tiles or API credentials. Downloaded map views and the tile cache remain separate.

**Image lab → Jobs** tracks persistent cloud, local GPU, 3D, and tour-preparation work. CUDA enhancement and TRELLIS share a queue, and live map enhancement pauses while that GPU queue is busy. Topaz's **Check existing result** polls the existing request without submitting a second upscale. Image metadata updates are serialized and written atomically, with recovery backups.

## Quest: the full app on a large VR screen

Use the **Universe Explorer VR** desktop shortcut or **Launch-VR.cmd**. It opens the normal app, with the same live sky map, sidebar, cards, tours, narration, and videos. No destination is required. **Explore → VR big screen** opens setup help without changing your current field or pausing playback. Old `/vr` links now open this full-app setup too.

The launcher uses your usual browser and attempts to open SteamVR Desktop automatically. It leaves the selected OpenXR runtime unchanged. If the headset or desktop is not ready yet, use the steps below.

With Quest Link connected and SteamVR running:

1. Press the left controller's **Menu** button to open the SteamVR dashboard.
2. Select **Desktop**, then the Universe Explorer browser window.
3. Choose **Theater Screen** below the dashboard view. Click the screen to reveal its controls, then enlarge and position it. Resize/curvature controls may be under **Additional Options**.
4. Point and press the trigger to click. Hold the trigger and drag to pan the sky. Point at the map and use the thumbstick to scroll/zoom; press the thumbstick for right-click actions.

The guide's **Fullscreen whole app** button enlarges the whole browser app while retaining its sidebar and cards. SteamVR controls the virtual screen's physical size and position. These last headset actions require the wearer. The app does not recreate the interface, request an immersive WebXR session, or open a network listener for this viewing mode.

This workflow uses the existing SteamVR Desktop/Theater screen, documented by [Valve](https://steamcommunity.com/games/250820/announcements/detail/3814047346171316603). Headset clarity depends on desktop resolution, browser zoom, the virtual screen size, and Link streaming quality. Use the normal map's survey and display settings.

The separate **Image Lab → Create 3D → Enter VR** feature still displays saved 3D models, using the verified XRWebGLLayer compatibility option. It is optional and does not replace the normal app on the virtual screen.

## Telescope Live map

Open **Telescope Live map** in the sidebar to browse the same continuous sky surveys used by [Space Telescope Live](https://spacetelescopelive.org/user-guide): **2MASS near-infrared color** for Webb and **DSS2 visible color** for Hubble. Both apps use Aladin Lite; this app bundles version 3.9.3 locally. These are ground-based survey images around telescope pointings, not freshly captured Hubble or Webb exposures.

Choose **Latest observation** or step through **Previous/Next observation**. Expand **Find an observation** to select a **Schedule date & time (UTC)** or paste an official Webb or Hubble observation link. Date lookup follows the official schedule; reported execution times may differ. Observation and feed-retrieval times are shown in UTC. The target marker, program, times and source link come from the official feed. Its latest record is not always an observation confirmed to be executing at this instant.

**Open in Explorer**, beside **Latest observation**, opens the currently viewed coordinates, zoom, projection, rotation, and mission survey in **Explore the sky**. It includes your manual panning and zooming; use **Center target** first if you want the reported observation position. Following stops when transferring the view. The header's **Sky explorer** button performs the same transfer.

Drag and zoom across the sky, use **Center target** to restore the observation's 0.5-degree field, or select **All sky**. **Follow updates** checks the feed once per minute while this page is visible; refreshes preserve your view until the target changes. The original **Explore the sky** workspace keeps its separate position and layers. The image wall is no longer in the navigation; existing cached images and saved layouts are preserved.

Open **Pixel mapping** to adjust the survey display. Drag the three triangles for black point, midtone gamma, and white point; arrow keys and numeric inputs provide precise changes. Unlike Aladin Desktop's two-segment midpoint curve, the middle handle uses Aladin Lite's native gamma correction. The histogram samples up to 640 unadjusted RGB pixels across the visible field; its brightness scale is 0–255 and bar heights use logarithmic counts. Unavailable or transparent samples are excluded; valid black pixels are included. **Refresh histogram** resamples the view; **Auto levels** uses its 1st and 99.5th percentile brightness to choose cut levels. Sampling is an approximate display aid, not photometry or calibrated detector intensity.

Choose linear, asinh, logarithmic, square-root or squared stretch; survey colors, grayscale or a scientific color map; inversion; or a quick look. Expand **Fine adjustment** for brightness, contrast and saturation. **Show original** temporarily shows the untouched survey display; **Show adjustments** restores your edits, and **Reset display** clears this survey's adjustments. Settings save separately for Webb/2MASS and Hubble/DSS2 in this browser. These controls affect the Telescope Live map and never alter source files or the original explorer's layers. Cut levels, stretch, color maps and gamma use CDS Aladin; additional color grading uses GPU filters on the image canvas to avoid a negative-color gamma issue in Aladin 3.8.2. Catalog markers remain unchanged.

Checks: `.venv\Scripts\python.exe -m pytest tests/test_live_feed.py -q` and `node --test tests/test_telescope_live.cjs tests/test_pixel_mapping_math.cjs tests/test_pixel_mapping.cjs`.

**Color intensity** adjusts the red, green and blue channels directly, including dim survey pixels. Yellow adjusts red and green together. Zero is neutral; −100% removes the selected channel and +100% doubles it before display clipping. Yellow multiplies the individual red and green adjustments. The live preview and saved PNG use the same gains; each survey remembers its own settings. Additional palettes include red, yellow, green, blue, inferno, plasma and rainbow. Yellow uses a custom black-to-yellow Aladin color map. These are display adjustments, not measurements of chemical abundance.

**Save PNG** exports the visible Telescope Live map with its current levels, palette and color adjustments. Catalog markers keep their original colors. A source-credit strip is added below the map, and survey URLs, coordinates and full display settings are embedded in the PNG. **Settings JSON** saves that information separately. **Show original** also applies to exports; neither action changes the source imagery.

**Open in Image Lab** sends that same adjusted map to your local image library. It keeps the map area free of a footer while embedding its survey credit, coordinates and display settings in the PNG and provenance. The Lab starts its color controls at zero because the imported pixels already include your Telescope Live adjustments.

**Explore the sky → Pixel mapping** opens the same levels, color maps, stretch, contrast, brightness and red/yellow/green/blue controls beside the main sky map. Settings are saved independently for each lens, including SDSS, and separately from Telescope Live. Closing the panel keeps your adjustments; **Show original** temporarily bypasses them and **Reset display** restores neutral controls. The sidebar's **Display adjustments** opens this same panel. **Save PNG** and **Open in Image Lab** include the displayed adjustments and the selected survey's source credit. FITS survey levels are mapped to their native intensity range; these remain display controls rather than calibrated measurements.

Image Lab has **Red, Yellow, Green and Blue** intensity sliders for either the original preview or the selected enhanced result, with independent settings for each image. **Show unadjusted** and **Reset colors** let you compare or start over. **Download adjusted PNG** and **Save adjusted copy** use the full-resolution source, including a native-size rendered FITS display. Original FITS measurements remain unchanged. **Image to process** explicitly selects the original, current color adjustments, or a saved enhancement version, and shows input/output dimensions. Adjustments are applied to a separate saved display copy before processing. Provider-specific limits, including the CPU and OpenAI preview limits, remain visible.

## Start exploring

1. The app opens to a **360° all-sky overview** in the visible-light survey. Drag to pan and scroll to zoom into any region; no destination is required. **All sky** returns to this overview at any time. The destination cards are optional shortcuts, and the search accepts object names or decimal `RA, Dec`.
2. Use **Visible**, **Near-IR**, or the wavelength selector to switch survey datasets. Hydrogen, nitrogen, molecular-hydrogen-band, and dust views have different resolutions and coverage. Released Hubble/Webb photo composites and the sparse O III/S II layers are excluded from map lenses. Their image and archive tools remain available, including SDSS MaNGA measurements.
3. The **Telescope Live** panel refreshes every minute while the app tab is visible. Click a target to travel to its reported pointing; the supplied Webb observation is pinned below the panel. Start/end times and execution status come from the feed. Its current record is not always an observation confirmed to be executing at this instant.
4. Choose **Explore observations** to search public MAST images around the current coordinates. Filter by telescope or band, then open data products. Calibrated image products are ordered ahead of raw files where metadata permits. Previews are representations; the original FITS is the scientific input.
5. **Open this view in image lab** captures the current sky visualization. **Local GPU** offers full-resolution Real-ESRNet and Real-ESRGAN enhancement. The legacy CPU model and optional cloud providers remain available. Comparisons and exported PNGs are labeled. Open your own FITS, PNG, JPEG, TIFF, or WebP files as well.
6. Save fields and images to the **Discovery notebook**. Recent images and their AI outputs remain in the image lab after reopening the app. Export notes and analyses as JSON.

## Narrated DSS2 and SDSS destinations

The **Optional Destination Shortcuts** strip includes 100 catalog-verified locations: nebulae, stellar remnants, open and globular clusters, nearby and interacting galaxies, bright-star fields, and the TRAPPIST-1 host-star field. The original six favorites remain represented. **Current survey** keeps navigation in the selected map and offers its applicable landmarks or published fields, including Rubin's sparse releases. **All destinations** explicitly opens DSS2 landmarks. Name/coordinate search also preserves the selected survey. Coordinates and canonical identifiers come from SIMBAD; the bundled catalog records its verification date and source links. Some nebula fields are anchored on their associated star cluster. Small details and exoplanets are not resolved by these surveys.

Scroll sideways using the mouse wheel, trackpad, scrollbar, or previous/next arrows. Search by name or catalog number and filter by category. Keyboard focus supports left/right arrows and Home/End. The strip remains available while the object story is open and can still be minimized with the other map panels.

With **Narrate visits** enabled (the default), a click flies to the destination, asks OpenAI for a source-backed story, saves it, then creates and plays ElevenLabs narration using the exact saved text. Generation happens on the first visit, not for all 100 at startup; new research and voice requests use the connected API accounts. Return visits load the saved story and MP3 locally. The same story remains available in the object card and can be added to a tour. Switching destinations or taking over the map prevents the old request from starting narration; completed research and audio remain saved. A browser that blocks autoplay offers **Listen to narration**. Unfinished provider requests require explicit retry in the card rather than automatic repeat billing.

Turn **Narrate visits** off to browse positions and existing research without automatic research or narration. This preference is saved in this browser.

Select **SDSS · galaxy color** in the sky survey menu to switch the same scrollable shortcut strip to **26 galaxy destinations**. Examples include Whirlpool, Pinwheel, Sombrero, the Leo Triplet, and Andromeda's central region. Clicking a shortcut stays in the SDSS DR9 g/r/i color map. Return to **Visible sky · DSS2** for the original 100 destinations. Search, scrolling, the object story card, videos, and **Narrate visits** work in both views.

SDSS shortcuts use exactly the same catalog identities as DSS2. An existing object biography and ElevenLabs MP3 are reused without another generation charge; a new story and recording are saved once in the shared object library. Switching surveys during a visit prevents its unfinished research from starting speech afterward. The 26 fields were checked against the [CDS SDSS DR9 footprint](https://alasky.cds.unistra.fr/SDSS/DR9/color/Moc.fits) at their centers and 25 field samples, with decoded map tiles confirming image availability. Coverage evidence and framing are in `resources/sdss-destinations.json`; these checks do not guarantee every pixel of a wider viewport. No science cutout overlays are loaded.

For an uncluttered view while listening, turn **Object map** off. This hides all object markers and labels while keeping the selected story card, pending research, and narration active. Turning it back on also preserves the card and playback position. Destination shortcuts respect this saved overlay preference. To hide only text labels and keep the dots, uncheck **Labels** instead.

### Destination videos

Each of the 100 destination cards has a **Watch & explore** shelf with two or three curated YouTube videos (198 distinct videos across the collection). Scroll the list and click a title to watch inside the card, or choose **Larger view** for fullscreen. Publisher names appear alongside the titles. Selections favor NASA, ESA/Hubble, ESO, STScI, Chandra, and astronomy educators, with observing and imaging demonstrations where useful. Titles and publisher metadata were checked through YouTube; the catalog is bundled locally in `resources/destination-videos.json`.

The original direct telescope videos remain available in the featured cards. Starting either kind of video pauses narration; **Listen to narration** pauses video playback and resumes the saved story. Hiding object markers leaves the player alone. Changing objects, leaving the explorer, or minimizing the card stops its video. Only the selected YouTube player loads, and it uses YouTube's privacy-enhanced embed. Playback needs internet and remains subject to the publisher's embedding settings; **Watch on YouTube** is always available if a video cannot play in the card. Opening the video shelf does not generate new research or audio.

## Research an object from its sky card

In **Explore the sky**, click an object marker or object-list entry, then **Research Object** in its card. OpenAI writes a source-backed object story in complete paragraphs, shown in place of the generic catalog summary. Sparse object-specific evidence is identified as such; general stellar or galaxy science is distinguished from measurements of that individual object. This biography is independent of the selected sky survey.

Research is saved immediately in `data/object-research/`, whether or not you create narration, save a notebook entry, or make a tour. Returning to the same catalog object reloads it without an API call. Closing the card while research finishes does not cancel the saved result. The folder has no automatic expiry; include the app's data folder in your backups.

A research error does not necessarily mean the object has no published information. The card now distinguishes incomplete responses, unusable formatting, and citations that do not match retrieved sources. When OpenAI appends verified source links to otherwise complete paragraphs, the app separates those links from the speech without rewriting the prose. Reopening an unfinished card first tries to recover its saved response locally, without a new OpenAI or ElevenLabs request. Successful stories and their recordings remain unchanged. An explicit paid retry preserves the earlier response and diagnostics in `data/tour-stories/response-history/`.

**Create narration** separately sends the exact saved paragraphs to ElevenLabs. Citations stay clickable in the card and are excluded from speech. The selected ElevenLabs voice is retained with the story (default `BNgbHR0DNeZixGQVzloa`). **Listen to narration** plays the saved MP3 locally, without another generation charge. **Add to tour** lets you create a tour or append to an existing waypoint tour before or after creating audio. Tours retain a portable copy of the story, sources, and voice, and reuse the same cached recording. Research never automatically starts narration.

## Glide through telescope imagery

Open **Enhance** in the map toolbar to enable local GPU processing. **Auto** applies fast sharpening during flight, then runs the bundled FSRCNN model to reconstruct a 2× view after the camera settles. **Fast** keeps only sharpening; **AI 2×** starts refinement after a shorter pause; **Off** releases the enhancement GPU cache. **Show original** temporarily bypasses enhancement. Close the panel with **×** while leaving enhancement enabled. Your mode is remembered in this browser; new installations start with enhancement off.

This feature needs hardware-accelerated WebGPU in current Chrome or Edge. It uses the browser's selected GPU (shown in the panel), including RTX GPUs; it is app-level WebGPU processing, not NVIDIA RTX Video or DLSS. No cloud upload, API key, extra neural runtime, or new model download is required. Refined views use a bounded 256 MiB GPU cache; tiled processing cancels when the camera changes. Processing pauses outside Explore and when the tab is hidden. If GPU processing is unavailable, the original map remains usable.

AI refinement can alter apparent stars and structures. It does not add observed detail or speed up survey downloads. Use original imagery and calibrated data for discovery. Pixel-mapping PNG exports and Image Lab transfers record the processing and model checksum; AI outputs carry a visible label. Object markers, coordinates, and source data remain separate from enhancement.

The map has a **− minimize button** on its panels. Use **Panels** at the top right to show individual panels again, or **Hide sidebar** for more map space. **Clear view** (keyboard **H**, outside text fields) hides the map panels and sidebar together; **Restore layout** brings back your previous arrangement. Your choices survive a browser reload. A compact Stop/Exit bar stays available when flight controls are minimized, and tours keep their Pause/Resume and End controls. Minimizing information panels does not turn off imagery or catalog markers.

Click **Fly** beside **All sky** to enter the flight cockpit at your current coordinates. From the full-sky overview it narrows to a 70-degree perspective view; you can start anywhere. Select Visible, Near-IR, SDSS or a wavelength lens as you explore. The wide visible survey provides context where individual telescope datasets have no coverage.

- **Arrow keys:** look left, right, up and down. **A / D** also steer left/right.
- **W / S:** move closer or farther by smoothly changing magnification. The mouse wheel still works.
- **Q / E:** roll the view. **North up** levels it again.
- **Shift:** temporarily boost speed. **Steering pace** selects Slow, Normal or Fast.
- **Cruise:** continuously sweep to the right. **Space**, **Escape**, or **Stop** immediately stops motion.
- Hold the on-screen buttons, or click them for a small movement. Dragging the sky takes over from cruise.
- **Show panels** restores the information panels; image-location and object-map switches remain available. Image locations refresh while you glide. Nearby SIMBAD entries refresh after you stop moving.
- **Images in view** opens actual Hubble and Webb observations around your current field, ready to inspect or project onto the sky.
- **Save waypoint** opens a notebook entry for the current position and zoom. **Exit flight** returns to the normal map at the current field; **All sky** returns to the overview.

Flight pauses when a dialog opens, you focus a text field, the window loses focus, or the tab becomes hidden. Switching workspaces exits flight. Selecting a destination now follows a smooth path across the celestial sphere and eases the zoom into the target; dragging or scrolling cancels that travel. Reduced-motion preferences disable destination animations and inertial easing.

This is navigation through actual projected imagery: forward/back changes magnification, and steering changes viewing direction. It does not reconstruct distances or reveal the unobserved back of an object. Image originals and scientific measurements are unchanged.

Developer flight checks: `node --test tests/test_flight.cjs tests/test_flight_controls.cjs`.

## Guided tours, saved routes, and nearby images

**CEFCA: Virgo Cluster** is available at the top of **Tours & routes**. Start its 23-stop itinerary or customize it. Stop positions and order follow CEFCA's [original Spanish guide](https://www.cefca.es/divulgacion/tour_cumulo_virgo), while the map uses your chosen full-sky survey. Original English stories explain each stop, with primary references under **Story sources** and **About this stop**. The scripts and links live in `tour_content/`; reopening a saved route picks up the latest story while preserving your stops and notes. CEFCA is credited for the itinerary; the current survey's image credit appears on the map.

Choose **Sky survey for all tours** or **Tour sky** in the player: Visible sky (DSS2), 2MASS near-infrared, H-alpha, or WISE 12-micron dust. Visible sky is the initial default; your selection is remembered for the whole journey, including travel between stops, resumed tours, imported routes, and recorded paths. H-alpha is a coarse diffuse-emission map and WISE dust removes compact sources; use Visible or 2MASS to see stars and galaxies. Full-sky surveys can still contain masked or missing measurements. The original CEFCA mosaic remains available for manual exploration outside tours.

**Voice narration** is enabled by default and uses ElevenLabs, including for older saved tours. The default voice is **David – Deep and Engaging Storyteller** (`BNgbHR0DNeZixGQVzloa`), using `eleven_multilingual_v2`. Open **Voice options → ElevenLabs connection & cache** or the connection button in the Notebook tour builder to verify your voice and save your API key encrypted for your Windows account. This repository contains no API key. New narration sends the guide text to ElevenLabs and uses your API credits once; completed MP3s and their metadata are saved in `data/narration-elevenlabs/`, excluded from Git. Identical text, voice, model and voice settings reuse that audio across tours and app restarts without contacting ElevenLabs, even if the key is later removed. Changing a script or voice needs a new generation. Back up this folder to keep your paid audio; it has no automatic expiry and is separate from the map tile cache. Duplicate requests share one generation. Interrupted requests with an uncertain billing outcome are blocked from automatically generating again; check your ElevenLabs history first.

Archive, gallery, featured-object and manual waypoint stops without an authored narration now use **OpenAI researched stories** before speech begins. The app checks the target name against catalog coordinates where available, then uses `gpt-5.4-mini` with web search restricted to primary astronomy publishers to write connected, spoken paragraphs. For example, an M16 stop with the archive title “JWST Cycle 1 Outreach Campaign” becomes a story about the Eagle Nebula, with its astronomical context and useful facts. Program labels, coordinate strings, filter codes, Markdown and source URLs are not used as narration. Clickable citations accompany the displayed paragraphs and stay separate from the spoken script. OpenAI writes the story; your selected ElevenLabs voice reads it. **Voice options → OpenAI story connection** uses the existing encrypted OpenAI connection and verifies access to the text model separately from image or voice access.

Completed research is stored in `data/tour-stories/`, excluded from Git, and reused for the same field and survey across routes and restarts without another research call. The first research request uses OpenAI API credits; the first recording of its new script uses ElevenLabs credits. A changed field or wavelength view can need a new story, which is then cached too. Duplicate requests share the same work, and leaving a stop does not discard completed research. If research fails, the tour pauses instead of reading archive metadata; **Replay narration** explicitly retries research. Existing Notebook scripts and authored CEFCA stories remain intact. The model receives survey context and catalog data, not image pixels, and must distinguish the displayed survey from published Hubble/Webb images. Source checks reduce unsupported claims but do not guarantee every AI-written fact is correct; review the linked sources when accuracy matters.

Speech is labeled as AI-generated. Pause, resume and stop navigation control the audio, and the tour waits for narration before advancing. **Replay narration** reuses the saved clip. Windows local voice, browser speech, and OpenAI's Cedar, Marin or Coral voice remain explicit alternatives under **Voice options**; your narrator preference applies to all tours. OpenAI uses `gpt-4o-mini-tts`, the app's separate encrypted OpenAI connection, and its own local `data/narration/` cache. No paid requests are retried automatically.

Open **Tours** for sky landmarks, stellar nurseries, Webb galaxy targets, star-forming regions, located NASA releases, and recent public Hubble and Webb fields. Publisher and archive records supply target positions, narration and source links. Tour availability depends on the local indexes. **Updates → Update Hubble/Webb catalogs** refreshes those indexes; reopening Tours rebuilds the suggested itineraries. Starting a tour saves a local copy you can customize.

Tours display the continuous survey map with text, narration, coordinates, and source links. Tour cards and stop panels do not load publisher photos, JPEG previews or source videos. **About this stop** opens the text and research links. Starting a tour clears existing science images, research mosaics and SDSS overlays; delayed image requests cannot add them back during the tour. Science cutouts are permanently removed. Other manually projected research images remain blocked while the tour guide is open.

These limits apply only to the tour view. **SDSS galaxies**, all main telescope/wavelength choices, and the other image workspaces remain available. Opening another workspace, visiting another destination, or choosing a main survey leaves the tour view and releases its map layers. Returning to Explore does not restart the tour. Explicitly resuming restores the tour's selected survey and any compatible downloaded views.

Playback follows great-circle paths with smooth zoom and rotation. **Tour imagery → Saved survey at each stop** respects each saved view, including DESI and Rubin. A continuous-survey option overrides the display without changing the original stops; an existing continuous-survey preference is retained. Use **Pause**, **Previous/Next**, the position slider, and playback speed controls. Changing tour imagery keeps the same position without rewriting saved camera paths or personal notes. Survey-specific generated stories retain their context; authored scripts stay unchanged. **Take controls** switches to manual flight. Space pauses/resumes outside editable fields; Escape pauses. Steering, opening a dialog, changing workspace, or losing window focus pauses playback. A stop waits for outstanding survey requests, stable rendering, and narration before advancing, and explains prolonged tile-loading failures.

**Customize**, **+ New route**, **+ Current view**, and **+ Route** on nearby images build your itinerary. Edit stop titles, notes, coordinates, field size, survey, travel time, and exploration time; reorder or remove stops. Routes allow up to 100 stops. **Order nearby stops** uses a greedy angular nearest-neighbor heuristic, not a guaranteed shortest route. The overview plots RA and Dec, not physical distances. Timing and text edits autosave after 1.5 seconds; **Save route** saves immediately. Revision checks prevent another window's changes being overwritten. If a save fails, **Export route** still preserves the current edits in a recovery file. **Reload saved version** restores the database version after confirmation when edits are pending.

Routes, source references, and paused playback positions are stored in `data/flight-routes.sqlite3`. After reopening a saved route, **Resume saved position** returns to its last saved timeline position and original starting view. Editing a route invalidates old playback progress. Export creates a portable `.universe-route.json` file; import validates it and creates an independent copy. These files contain camera paths and source references, not the telescope images. Missing sources are labeled unavailable while saved coordinates remain intact.

For your own flight, choose **Record a flight** or **Fly → Record flight**. It samples RA, Dec, zoom, rotation, projection, and survey twice per second, for up to 30 minutes or 3,600 samples. Recording pauses while the window is unfocused, another workspace/dialog is open, or the recording pause control is selected. Steering can be stopped while recording continues to capture a stationary view. Autosave runs approximately every five recorded seconds; **Stop & save** flushes the final samples and opens the saved route. **Backup** exports the in-memory recording if saving fails. A sudden browser/process crash can lose samples since the last successful autosave. Replay interpolates the recorded camera positions using your selected full-sky tour survey; it does not store a video or cache all image tiles.

Toggle **Nearby images** to get suggestions as you explore, without choosing a destination first. Choose Hubble, Webb, or both, and a radius that follows zoom or spans the entire sky. Suggestions prioritize supported archive footprints containing the view center, then angular distance. Distinct-region suggestions are separated by at least 0.012 degrees. The spatial index searches every supported footprint for containment, including footprints whose pointing center is outside the selected radius, then ranks nearby regions across the full local coordinate index. During a rebuild, the interface explicitly identifies the temporary nearest-pointing fallback. Moving-target observations are excluded. ICRS circle and supported small polygon footprints are tested on the celestial sphere, including the RA seam and poles. Unsupported footprints remain nearby pointings rather than claims of containment. A footprint boundary does not guarantee usable detector pixels, depth, image quality, or a HiPS mosaic. NASA releases are separately labeled **Published target location**. **Tour these observations** saves and plays the current archive suggestions.

Navigation checks: `.venv\Scripts\python.exe -m pytest -q` and `node --test tests/test_flight.cjs tests/test_flight_controls.cjs tests/test_route_timeline.cjs tests/test_route_player.cjs`. With the server running, `.venv\Scripts\python.exe verify_navigation.py` checks source/coordinate correspondence, live Hubble and Webb preview decoding, footprint filtering, revision conflicts, playback persistence, and export/import equality. It deletes only the disposable routes it creates and writes evidence to `data/verification/navigation-api.json`.

## Continuous sky imagery

Science cutouts are removed from the application. The explorer never schedules, downloads, refines, or overlays them, including during tours. The former auto-load checkbox, manual **Load here** action, telescope selector, opacity slider, and refinement option are gone. Legacy cutout requests return HTTP 410, and previously cached cutout files cannot be served. Existing files are preserved on disk. The map uses the selected continuous survey with its normal progressive HD tiles and local cache.

## Compare wavelength lenses

Open **Compare lenses** to see two independently rendered survey layers at the same ICRS position, field size and rotation. Drag the map or use the zoom buttons to steer both views. Choose **Swipe divider**, drag its handle or move its keyboard-accessible slider; choose **Blend layers** to adjust the right layer's opacity. **Use explorer position** copies your latest sky field, and **Explore this field** returns there with the left lens selected.

All telescope and wavelength lenses, including the SDSS color and g/r/i layers, are available on either side. Each has a source description and loading status. The canvases have opaque backgrounds so absent coverage cannot masquerade as the other telescope's image. Angular alignment does not equal matched resolution, observing epoch, intensity calibration or gas abundance. The interface preserves these distinctions.

## DESI Legacy Surveys DR11

For deep, wide-area galaxy exploration, choose **DESI Legacy Surveys · DR11 color** in **Telescope views**. This continuous CDS HiPS map combines DR11 southern imaging (g/r/i/z) with DR9 northern imaging (g/r/z), covering approximately 76% of the sky. It uses the existing local tile cache, pan/zoom controls and comparison tools; no science cutouts are loaded. Coverage and observation dates vary by field. [DR11 data description](https://www.legacysurvey.org/dr11/description/), [CDS map provenance](https://alasky.cds.unistra.fr/DESI-legacy-surveys/DR11/CDS_P_DESI-Legacy-Surveys_DR11_color/properties).

## Gaia DR4 full-colour sky

**Explore → Gaia DR4 · full image** opens ESA's December 2, 2026 release in a dedicated original-image viewer. The unchanged PNG is **16,000 × 8,000 pixels (128 megapixels), 202,718,634 bytes**. Drag to pan, scroll to zoom, choose **Fit image**, or use **1:1 native pixels**. Zoom reuses the loaded original. This viewer is separate from Image Lab's import-size limits and provides the original download and publisher credit.

The **Gaia · DR4 full-colour sky (2026)** telescope view appears when its local map has been prepared. It uses lossless PNG HiPS tiles generated by the installed CDS Aladin engine, with Galactic coordinates from the image's embedded AVM metadata. The source is Cartesian, covers the full sky, and has 81 arcseconds per native pixel at the equator. The local order-3 tiles sample more finely to preserve the reprojection; this adds no astronomical detail. It is a locally derived display of ESA's release, not an official ESA HiPS service or the DR4 measurement catalogue. No science cutouts are enabled.

On another installation, run `.\.venv\Scripts\python.exe prepare_gaia_dr4.py` after normal setup, then refresh the app. The command downloads the original if missing, verifies its pinned size, checksum and embedded calibration, generates the map with the bundled Aladin package, and publishes it only after validation. Existing source files and completed maps are verified instead of overwritten. Original data and derived tiles remain in `data/`, excluded from Git. The original-image viewer also works through ESA's original URL when no local copy exists. [ESA image release](https://www.esa.int/media/about-us/directorates/science/gaia/the-milky-way-in-full-colour-from-gaia-s-data-release-4), [ESA image methodology and highest-resolution source](https://www.cosmos.esa.int/web/gaia/dr4-milky-way).

## Rubin Observatory

Choose **Rubin Observatory · COSMOS & Ocean of Stars** in **Telescope views** for the 2026 releases, served directly by the official Rubin Skyviewer tile service. The **COSMOS · distant galaxies** and **Ocean of Stars · Lupus** buttons take you into the published fields. The native WebP pyramid supports order 11 at 512 pixels per tile (about 0.20 arcseconds per pixel); the app preserves that detail and caches tiles locally. The **Seagull Nebula · October release** link opens the official October 22, 2026 release and full-size downloads; it is a separate published image, not an added coordinate-map layer. [COSMOS](https://rubinobservatory.org/gallery/image-releases/rubins-cosmos), [Ocean of Stars](https://rubinobservatory.org/gallery/image-releases/ocean-of-stars), [Seagull Nebula](https://rubinobservatory.org/gallery/collections/news-images/noirlab2625a), [official map properties](https://images.rubinobservatory.org/hips/oceancosmosm18/color_gri/properties).

Choose **Rubin Observatory · First Look** in **Telescope views**, then use **Explore observed fields** beneath the survey description to visit **Lagoon & Trifid nebulae** or **Virgo · Cosmic Treasure Chest**. These are the public color mosaics released on June 23, 2025, served as zoomable HiPS tiles by CDS. The layer has imagery only in these two fields; it does not replace missing coverage with another survey. Tiles use the existing local cache, and no science cutouts, research generation or narration charges are triggered by the field buttons.

This public First Look layer is separate from the later DP2 science data and Rubin's live alerts. DP2 HiPS access through the Rubin Science Platform requires an access token with `read:image`; it is not included in this connection. [Rubin releases](https://rubinobservatory.org/for-scientists/data-products/recent-data-releases), [Rubin API access](https://data.lsst.cloud/api-aspect), [CDS First Look provenance](https://alasky.cds.unistra.fr/Rubin/CDS_P_Rubin_FirstLook/properties).

**Source & freshness** reports the provider's native pixel sampling, maximum tile order, tile size and formats. The COSMOS/Ocean map matches official Rubin Skyviewer at order 11; CDS First Look supports order 12. Tile bytes are retained without resizing. Original-download buttons beneath the survey description link to the largest verified NOIRLab TIFFs, separate from the streamed map:

| Original release | Dimensions | Download size (decimal GB) |
| --- | --- | --- |
| COSMOS | 55,536 × 30,291 | 10.09 |
| Ocean of Stars | 56,428 × 29,949 | 10.14 |
| Virgo / Cosmic Treasure Chest | 97,943 × 51,536 | 15.14 |
| Lagoon & Trifid | 84,000 × 51,500 | 25.96 |

These TIFFs are optional direct downloads, not automatically transferred or passed through Image Lab's 100 MB importer. Native map detail remains available by zooming without downloading each entire TIFF.

## SDSS galaxies and MaNGA spectral maps

Open **SDSS galaxies** for a 2048 × 2048 optical color image from the SkyServer DR20 service. Use a showcase, enter ICRS coordinates, or copy the current map position. Brightness, contrast and saturation controls create a display edit; **Save styled PNG** labels the exported pixels. Download the untouched JPEG or send it to **Image Lab** for the existing local and optional cloud enhancement workflows. The source URL, retrieval date and original SHA-256 are retained. The native SDSS camera sampling is about 0.396 arcseconds per pixel; larger output sizes do not add resolved detail. Very dark fields may be outside survey coverage.

For continuous flight, select **SDSS · galaxy color**, or its individual **g**, **r** and **i** bands, in the map lenses. These are **DR9** HiPS mosaics from CDS, with the existing disk cache, saved routes and comparison tools. The image studio uses the **DR20 interface to legacy imaging**; it does not label these as new DR20 exposures.

The **MaNGA gas & motion** tab searches for the nearest 25 observations within one degree or accepts a plate-IFU identifier. It retrieves **DR17** maps through the public Marvin API, with HYB10 / MILESHC-MASTARSSP processing. Available views are H-alpha, [O III], [S II] 6718, H-alpha gas velocity, stellar velocity and an assigned-color S/H/O composite. Emission-line channel names use the SDSS vacuum-wavelength convention.

Flagged samples, nonfinite measurements and nonpositive inverse variance are excluded. Gas maps also require positive flux and the selected signal-to-noise threshold; gas velocity uses the corresponding H-alpha flux quality. Stellar velocities keep both signs and zero. All three gas channels must pass for the composite, whose channels are stretched independently. Colors show flux or line-of-sight velocity, not gas abundance. MaNGA spatial resolution is much coarser than the color photographs; display scaling retains the native grid.

Hover over a map to inspect its measured value. Download the map PNG with embedded provenance, or the source measurements, inverse variance, masks and WCS as JSON. **Show measured map on sky** registers it using the supplied celestial WCS; **Remove MaNGA overlay** turns it off. Map visualizations sent to Image Lab remain display images and cannot enter source detection. The full observation, flags and additional spectral tools remain accessible through **Marvin**.

SDSS requests run only when this workspace is used. Retrieved data shares the configured atlas disk budget and remains reusable in cached-only mode. Existing map-detail priority remains unchanged. No SDSS login or extra Python package is required. Scientific context and software links are included in the workspace: [SDSS science](https://www.sdss4.org/science/), [MaNGA](https://www.sdss4.org/surveys/manga/), [DR20 software](https://www.sdss.org/dr20/software/).

Slow connections and temporary service errors are retried automatically with bounded backoff. The status shows the current source, attempt and elapsed time. SDSS has a separate persistent connection pool from map tiles, and simultaneous requests for the same MaNGA data share one download. Cached images are reused without a network request.

For optical images, an initial SkyServer timeout switches to the **SDSS DR9 color mosaic through CDS HiPS2FITS**, at the requested coordinates, field width and output size. Both independent CDS endpoints are available; if they are unavailable too, the app retries SkyServer. Backup images have distinct cache keys, source labels, filenames and export credits. **Try SkyServer image** requests the primary image explicitly. This backup is a reprojected DR9 mosaic, not the identical SkyServer rendering or a substitute for measured MaNGA maps. A complete service outage can still prevent uncached downloads. [CDS service documentation](https://alasky.cds.unistra.fr/hips-image-services/hips2fits)

With the app running, `.venv\Scripts\python.exe verify_sdss.py` checks a real 2048-pixel color image, its hash, a nearby catalog search, all six MaNGA views, quality-mask transparency and celestial WCS round trips. It writes `data/verification/sdss-live.json` and retains the fetched public data in the atlas cache.

`.venv\Scripts\python.exe verify_sdss_recovery.py` checks automatic image delivery, an explicit CDS image, source attribution and cached reuse through the running app. It saves timings in `data/verification/sdss-recovery-live.json`. The Python regression suite separately injects timeouts, transport failures and complete outages to verify automatic recovery without depending on a live outage.

## Flight preloading and downloaded tours

**Loading preference → Sharpen current view first** is the default and is remembered in your browser. It pauses the offscreen flight preview and waits for visible tiles before requesting upcoming tour previews. Downloaded tour views can still be played. This gives the imagery you are looking at first access to download slots without lowering its resolution. Readiness follows image, fetch, and XHR tile transfers as well as renderer activity, rather than relying on a single Aladin rendering flag.

**Prefetch while flying** requests rendered views for the next two waypoint stops and warms survey tiles about one second ahead of flight velocity, at most once every two seconds. **Load current view only** disables this prefetch. Preloading pauses in cached-only mode. Transfers still depend on archive and CDS response times.

Open **Library → Downloads & cache**, select a saved waypoint tour and either its saved surveys or a continuous-survey override, then choose **Download tour views**. Each supported stop saves a registered 768 by 768 rendering, captions and the route revision; publisher photos are not downloaded. Unsupported download sources, including sparse Rubin layers without the required rendering service, are reported rather than replaced by DSS2. Packs for different imagery choices are kept separately. **Play downloaded tour** uses the saved camera path and current tour imagery. A saved rendering is shown only when it matches that stop's survey. Partial downloads remain visible; cancelling skips remaining views after the current bounded transfer. Removing a download releases cache protection and leaves the route intact.

The atlas cache defaults to an **8 GiB disk budget**, adjustable from 1 to 64 GiB in **Downloads & cache → Map cache on disk**. The limit persists across restarts and grows into use as you explore; it does not allocate GPU memory. Saved pack files are protected; older unprotected tiles and display cutouts are evicted when space is needed. A smaller limit is refused if it would require removing existing files. **Cached-only atlas** prevents new requests by the atlas download/cache service. Downloaded fields and previously visited tiles can be explored locally. It does not disable separate live feeds or catalogs. Unvisited sky areas, higher detail, videos, new catalog searches and cloud AI require internet. Continuous recorded flights use the visited-tile cache; downloadable packs currently support waypoint tours. A saved survey view can be blank where that survey has no coverage.

Map tile downloads share persistent HTTP connections, and simultaneous requests for the same tile share one transfer. Cached tiles display immediately; after 24 hours, a bounded background refresh checks for updated copies without delaying the cached response. Original retrieval timestamps remain available in response headers. Larger disk caches help revisits, while first visits still depend on the survey server and network. A powerful GPU helps render the map but cannot supply imagery that has not arrived or detail beyond the source survey's resolution.

For **Visible sky / DSS2**, **2MASS near-infrared**, and all four **SDSS optical lenses**, a temporary connection failure or server error automatically tries the same tile on a verified alternate CDS server. The app briefly prefers the responding server so subsequent detail tiles do not repeat the same timeout. Shorter connection attempts apply only to these surveys with verified mirrors; other lenses retain their original connection and transfer timeouts. The canonical survey source stays unchanged, and the actual retrieval URL is recorded in cache metadata and the `X-Atlas-Retrieval-URL` response header. Missing-coverage responses are preserved. SDSS covers part of the sky; M51 is a covered field for checking its lenses. If a view was already stuck with blurry tiles before a connection recovered, reload the page to request its detail again. [CDS HiPS server registry](https://aladin.cds.unistra.fr/java/nph-aladin.pl?frame=aladinHpxList)

Aladin Lite 3.9.3, its embedded WebAssembly and license files are bundled under `static/vendor/`; the viewer itself no longer depends on loading a remote script at startup. Survey source metadata and timestamps remain in the local cache. `setup_atlas.py` installs the pinned official 3.9.3 UMD release and verifies its archive checksum. Viewer releases and image releases are independent: adding a newer viewer does not change the observing dates or add missing coverage to a survey.

## Object mapping, summaries, and videos

Turn on **Object map** at the upper left of the sky. Click a dot or an object in the right-hand list to read its summary, coordinates, and source links. **Labels** hides or shows the names while retaining clickable dots. Turning **Object map** off hides both markers and the information panel and pauses its video. Your map preference is remembered in this browser.

The six featured destinations include sourced descriptions and embedded videos from ESA/Webb, ESA/Hubble, or ESO. Each video identifies whether it is an image tour, a scientific visualization, or an artist's impression. Playback is manual; the publisher page contains full credits and a fallback player. The catalog entries beyond these featured destinations have factual classification summaries and SIMBAD reference links, but no invented object-specific videos.

The overview shows featured guide markers. Once you zoom to a field of five degrees or smaller, the map queries SIMBAD as you pan and zoom. It loads up to 120 nearby entries within a radius capped at one degree, prioritizing the nearest entries. At most 18 ordinary labels are shown to reduce overlap. Use the list or its name/type filter to find loaded entries. This is a partial catalog overlay, not a complete identification of every point in an image. Coordinate epochs, proper motion, and source extent can produce offsets. Retrieval time and unavailable/stale states are shown. Featured objects remain available when SIMBAD cannot be reached.

## Recent Hubble and Webb images

**Updates → Update Hubble/Webb catalogs** refreshes both the MAST index and the NASA Webb Flickr collections. The MAST index covers all public, science-purpose Hubble and Webb image observation records at calibration levels 2 and 3, observed from January 1, 2022 through the refresh time. Every API page is checked against the reported record count. A failed refresh retains the previous complete index. Newly released older observations within this date range are picked up too. Private data, spectra and observations before 2022 are outside this index.

Open **Image journeys → Recent Hubble + Webb data** to browse actual MAST previews by telescope, target or current field. Each record shows its observation date, filter, instrument and coordinates. **Travel to footprint** draws the recorded exposure boundary. **Project FITS on sky** downloads the original FITS and places it using its celestial WCS; **Clear projected FITS** removes that display layer. **Original files / image lab** opens the full product list. A record can represent several files; the indexed record count is not a count of downloaded FITS files. The first verified complete index contained 174,411 records: 72,787 Webb and 101,624 Hubble.

**Image locations** toggles the coordinate overlay. Gold marks Webb, teal marks Hubble and pink marks NASA published-image targets. At wide zoom, numbered groups account for all indexed positions; click to zoom in and separate them. Files and previews download when opened, so the refresh does not download an entire telescope archive to your PC. Space Telescope Live continues to provide the observing schedule; MAST provides the released science data. Aladin renders the map.

## NASA Webb image journeys

The gallery includes the supplied **2026**, **2025**, and **Galaxies + Webb** albums and NASA Webb's full public photostream. Open an image to zoom and pan, read its publisher caption and credits, visit its original source, or send it to the image lab for local/cloud enhancement. The verified album counts were 79, 97 and 266. Images shared between collections are stored once.

The initial photostream traversal found **4,401 distinct accessible items** across all 45 public pages. Flickr inconsistently reported 4,435 on earlier pages and 4,401 on the last page. The app retains an explicit incomplete-count warning instead of claiming that the extra 34 items were retrieved. Refresh checks every public page again. This collection also includes mission photographs, graphics and illustrations, which are labeled separately from observations where the publisher text identifies them.

Sky positions are resolved from identifiable astronomical target names, with provenance shown. The initial import located 225 published items. Unlocated items remain fully browsable; Earth-based Flickr geotags are never treated as celestial coordinates. A resolved target center is not pixel registration for a published JPEG. Use WCS-bearing FITS for accurate image projection. Gallery dates are publication dates, not exposure dates.

## VizieR photometry

Open **Photometry & Aladin**, enter a name or coordinates and a radius in arcseconds (default 5, range 0.1–30), then choose **Get photometry**. This uses the requested CDS service, `https://vizier.cds.unistra.fr/viz-bin/sed`, with an official VizieR mirror fallback if needed. Queries preserve the original VOTable and cache results for 24 hours; **Refresh saved measurements** forces a new query. Retrieval time, mirror, stale results and service truncation are explicit.

The interactive plot displays frequency in GHz or wavelength in micrometers against flux density in **Jy**, with supplied error bars. Scroll to zoom, drag to pan, filter by catalog and click a point to inspect its table row. Export CSV or the original VOTable. Nonpositive values remain in the table even though logarithmic axes cannot display them. The live HD100 query returned 321 measurements from 55 catalog tables.

These are catalog measurements within a sky cone. They can include different sources, observing epochs, apertures and calibrations; they do not automatically form a single object's uncontaminated spectrum. No extinction correction or gas-identification inference is applied. The original catalog links and identifiers are retained.

## Full Aladin Desktop

The complete official **CDS Aladin Desktop 12.060** distribution is installed in `vendor/aladin`, alongside the browser's Aladin Lite renderer. Choose **Photometry & Aladin → Open full Aladin Desktop**, or run **Open-Aladin.cmd**. Aladin opens its own native desktop window with its full tools: FITS extensions and cubes, catalog overlays, cross-matching, image arithmetic, mosaics, MOCs, HiPS creation, scripts and plugin support. Its datasets and optional external services load as needed; the package does not include copies of all remote astronomical archives.

Use **Send current sky position** to point Aladin at the explorer's current field, **Send table to Aladin** to load VizieR measurements, and **Image lab → Open original in Aladin** to load the saved original. These use SAMP locally and address the Aladin application. All FITS HDUs remain in the original handoff. For some multi-extension FITS files, Aladin omits a completion acknowledgement; the bridge checks its actual loaded image planes and never automatically resends the file after a timeout.

The official application JAR, original source archive, GPLv3 license, download provenance and checksums are retained. A private Eclipse Temurin Java 21 runtime is included and its download checksum was verified against the Adoptium API. No global Java or PATH changes are needed. **Stop.cmd** stops the explorer server; close Aladin separately when finished. On a fresh installation, **Setup.cmd** also installs this desktop package.

## Optional Topaz upscaling

In **Image Lab**, choose **Topaz cloud · upscale**, connect your Topaz API key with **Topaz connection**, and select **2×** or **4×**. **Upscale with Topaz** explicitly sends the saved image to Topaz and uses your API credits. To include the Lab's color adjustments, first choose **Save adjusted copy**. Local enhancement remains the default, and connecting a key never uploads an image.

Choose **Standard 2**, **High Fidelity 2**, or **High Fidelity 3** for precision upscaling; **Bloom 2**, **Wonder 3.5**, and **Recover 3** provide creative or generative alternatives. Each model shows only its supported controls. Bloom includes creativity, color preservation, an optional prompt and grain; Wonder offers enhancement strength and grain; Recover offers recovery strength, creativity, texture and a prompt. Precision models offer sharpening and denoising with automatic settings, and High Fidelity 3 adds recovery strength and enhancement opacity. Creative models can invent structures, so their results remain labeled visualizations and never enter scientific source detection. [Topaz model documentation](https://developer.topazlabs.com/llms.txt)

The app sends the full raster original or a stretched FITS display image, with a 25-million-pixel output limit. Results retain the selected model and settings in provenance and join the comparison picker. Original files remain unchanged. Failed submissions are not automatically retried; a saved pending job is resumed only with the same model and settings. Keys can be kept in backend memory or encrypted for your Windows account using DPAPI; `TOPAZ_API_KEY` is also supported. Keys are never returned to the browser or committed to Git.

## From sky discoveries to narrated tours

In **Explore the sky**, right-click a point and choose **Add to discovery notebook**. Name the entry and save it. The app keeps the clicked ICRS coordinates, the original view center, zoom and rotation, a PNG snapshot with display settings and credits, and your notes. Right-click outside the sky projection does not create a position. **Shift + right-click** retains Aladin's own actions.

Saving a location starts background catalog identification automatically. The notebook shows nearby SIMBAD entries, angular separations, source links, and the lookup time. A previously saved object biography is reused; otherwise the catalog notes remain separate from tour-ready prose. **Create researched story** explicitly requests a source-backed OpenAI story. For a closely coincident known extended target, its published field guide can be preferred over individual nucleus components. **Review nearby catalog matches** lets you choose another returned entry. Positional matches are associations; unresolved identities and unavailable services remain explicit. No paid API is required for the initial catalog lookup. Existing entries can use **Research this location**.

Research also queries the wider field used by **Object map**, even when mapping or labels are hidden. Right-clicking a catalog label saves its actual anchor and name. A wider-field match is marked as field context, with its separation from your saved point; it never silently moves your bookmark. Queries use the label layer's one-degree radius limit and nearest-120 cap, with up to 120 matches offered for review. A familiar galaxy guide can be preferred over nearer subcomponents when its cataloged extent reaches the saved point. Wider all-sky views use a local search instead. **Research again** upgrades older unresolved notes.

Named objects are looked up for available SIMBAD morphology, spectral type, published distance measurements and angular extent; constellation names come from IAU boundaries via Astropy. Distance estimates retain their literature reference, year and redshift method when applicable. Missing measurements stay absent. For example, NGC 1635 currently has a SIMBAD-listed 2007 redshift distance of 44.62 Mpc (about 146 million light-years), rather than an uncited fixed distance. Research drafts contain plain spoken paragraphs; links and bibliography are stored separately and never read as part of the narration. Manual scripts and existing saved tour copies remain intact.

Use **Edit narration** to write your own script. It is stored separately from the researched draft and survives **Research again**. Research failures preserve the image, notes and any earlier story; interrupted jobs can be retried after restarting the app. The app makes a local database backup before upgrading an older notebook.

In **Tours → Build a tour from Notebook**, select story-ready entries, reorder the stops, choose a narrator, and use **Create & play narrated tour** or save it for later. **ElevenLabs** is the default; the same saved story reuses its local MP3 even when added to another tour. Your current narrator preference applies to older saved tours without changing their scripts. **Windows voice** uses an installed Windows speech voice, renders a reusable WAV on this PC, and needs no cloud account or browser speech support. Browser speech and OpenAI voice are also available. Playback enables narration automatically, follows the tour imagery controls, and waits for narration before advancing. Saved snapshots remain available in Notebook and portable tour packages; they do not overlay the tour map.

Each tour stores a copy of its stories, citations, note revisions and image references. Later notebook edits or deletion do not rewrite existing tours. Route export/import retains the scripts and citations; PNG files remain in the local image library and are not embedded in a route JSON. If an image is missing on another PC, the story still plays. Notebook snapshots are rendered visualizations, not calibrated science data.

## Local NVIDIA enhancement in Image Lab

Select **Local GPU · Real-ESRNet / Real-ESRGAN** after running **Setup-GPU.cmd**. **Gentle restoration** uses RealESRNet x4plus; **Strong detail** uses RealESRGAN x4plus. These are 16.7-million-parameter restoration networks running on CUDA, tested on an RTX 5090. They read the full-resolution original raster, or the selected FITS display stretch at full resolution; they do not upscale the small library thumbnail. Display processing uses RGB, not calibrated detector values.

Choose **2×** or **4×**, adjust **AI blend** (a blend with a Lanczos-resized original), and optionally choose FP16/FP32 precision and a 128/256/512 input tile size. Both models reconstruct internally at 4×; 2× uses downsampling. Tiles include 32 input pixels of context. Output is capped at 64 megapixels; oversized jobs are rejected without silently shrinking the image. **Save PNG** downloads the complete output. Color-adjusted-copy imports and 3D inputs retain their 25-megapixel limit; use 2× or a cropped original for those workflows.

Progress and **Cancel enhancement** are available while the local worker runs. **Refresh GPU status** reconnects to an active job after a reload or connection interruption; it never starts an upscale. One GPU enhancement runs at a time. The process exits after each job, releasing its GPU memory. Each result is a separate PNG in **Compare with**, with a visible AI label, input/model checksums, GPU identity, precision, scale, blend, and runtime metadata. Original files and FITS detection arrays remain unchanged. No image upload or cloud account is involved.

These general restoration models can alter stars, noise, and apparent structures. More GPU power does not make reconstructed detail an observation. The **Local CPU · legacy FSRCNN** option remains available without CUDA.

## Optional OpenAI enhancement

In **Image lab**, open an image and select **OpenAI · cloud image editing**. Use **Cloud connection** to enter an OpenAI API key privately in the app, then choose **Verify & connect**. This checks account access to `gpt-image-2.5-sunburst`. The key stays in backend memory for the session unless you enable **Remember on this Windows account**, which stores it encrypted using Windows DPAPI. Keys are never returned by the status endpoint or stored in browser storage. `OPENAI_API_KEY` is also supported when supplied to the server environment.

Choose quality and optional visual preferences, then click **Enhance with OpenAI**. This sends the current display preview (up to 1,600 pixels on the long edge) and the enhancement prompt to OpenAI. API usage is billed separately through the connected API account. No image is uploaded merely by changing the provider or connecting a key. There is one cloud edit at a time and no automatic retry after a failed or timed-out request. Check your API dashboard before retrying a timeout, since the provider may have processed it.

Cloud outputs are saved separately, watermarked, and carry input hashes, provider, model, prompt, and request ID when returned. **Compare with** switches between the local result and saved cloud/imported versions. Both local and cloud modes preserve original measurement data; source detection never reads AI pixels. Generative editing is not scientific reconstruction and can alter sources despite preservation instructions. The cloud request path has automated coverage with simulated OpenAI responses; a paid end-to-end request requires your own connected key.

If you prefer image enhancement in ChatGPT, select **ChatGPT · export & bring back**. Download the ZIP, extract it, attach `astronomy-preview.png` to your conversation, and use `prompt.txt`. Download the returned image and choose **Import returned enhancement** in the same image lab entry. This is a manual handoff, not an automatic call into a ChatGPT subscription. Imported results are explicitly labeled as externally supplied, with unverified provider/model details.

## Investigation tools

- **FITS source candidates:** Open a 2D FITS image, expand *Investigate source candidates*, and choose a background threshold. The detector analyzes original image values, never AI pixels. Coordinates use the original HDU's celestial WCS when interpretable. Results are capped at 200 unclassified peaks and are not confirmed new stars. The aperture sums are exploratory, not calibrated photometry; PSF fitting, DQ masks, full variance models, deblending, and multi-epoch confirmation are not implemented.
- **Gaia DR3 check:** Search within 3 arcseconds of a candidate. Absence from one catalog does not establish novelty. Extinction, faintness, epoch, proper motion, WCS uncertainty, and catalog incompleteness matter.
- **Known exoplanets:** Query confirmed systems from the NASA Exoplanet Archive near your sky position. TRAPPIST-1 is a convenient starting field. Its planets are not resolved in the sky map.
- **Transit lab:** Upload TESS/Kepler light-curve FITS with TIME and PDCSAP_FLUX/SAP_FLUX, or a CSV headed `time,flux`. Time must be in days; flux must be positive. Quality flags are applied when provided in FITS. An approximately one-day running median detrend precedes a 3,500-period logarithmic BLS grid. The highest peak is a preliminary fit, not a detection probability. Use one reasonably continuous segment; inspect gaps, detrending effects, aliases, eclipsing binaries, contamination, and repeat sectors. Spectroscopic analysis and automated discovery confirmation are not implemented.

## Image Lab: Create 3D

Open any saved image in **Image Lab → Create 3D**. **Astronomy scene** creates a local image-textured relief with source-derived star layers, adjustable depth and gentle orbit. **TRELLIS.2** generates an AI mesh with inferred unseen surfaces when its optional local GPU runtime is ready. Both preserve the original, save a self-contained GLB for Blender or other glTF viewers, and export a provenance JSON with source hashes and settings. Original FITS inputs use the selected display stretch; enhanced inputs use the newest saved GPU or cloud result, otherwise the legacy local enhancement. Save pixel-mapping adjustments as a new image first to include them.

The 3D workspace supports orbit, zoom, pan, reset, automatic rotation, cancellation and reopening saved models. All geometry is an interpretation; brightness does not measure distance. Astronomy scenes retain the source's front view and restrict orbit because a single exposure cannot supply the hidden side. TRELLIS can work poorly on diffuse nebulae and crowded star fields, since these are not isolated solid objects.

Models, input snapshots and provenance are saved in `data/image-3d/`. The viewer uses locally installed [Three.js](https://github.com/mrdoob/three.js) 0.180.0 (MIT); `setup_three.py` verifies pinned checksums. The optional [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) runtime runs in a separate WSL environment and reads `data/trellis-runtime.json`. It requires model downloads and approved access to [DINOv3](https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m). The app enables TRELLIS only after a real GPU-generated GLB has passed validation. Images stay on this PC during 3D generation.

Install the optional GPU runtime with `powershell -ExecutionPolicy Bypass -File scripts/setup-trellis.ps1`. It uses Ubuntu 22.04 under WSL, a separate Python environment and CUDA 12.8; see the script's prerequisites. If DINOv3 access is pending, run `powershell -ExecutionPolicy Bypass -File scripts/setup-trellis.ps1 -VerifyOnly` after approval to finish the model download and generate a real verification GLB. Refresh the 3D studio to update its readiness indicator. Pending approval alone does not enable generation.

## Data and scientific limits

The explorer is a **2D angular sky atlas**, not a reconstructed three-dimensional universe. Many regions lack high-resolution Hubble/Webb coverage. Tile loading can briefly leave gaps; wait for the loading indicator to settle before capturing. Separate released images may meet at visible mosaic boundaries.

Space Telescope Live supplies **observation metadata**, not real-time camera frames. Public science data comes from MAST. Outreach mosaics and filter mosaics have their own update cadence and do not necessarily include the latest released exposure. Network failures are shown explicitly; saved API responses are labeled stale when refresh fails.

The gas lenses are real wavelength datasets, not colored copies of one image. Narrowband views include continuum and sometimes neighboring lines; gas isolation requires continuum subtraction and appropriate calibration. They are not abundance measurements or automatic gas identification.

The legacy **FSRCNN x2** CPU model processes the default display preview at a maximum 1,200 pixels on the long edge. The new **Local GPU** models instead process full-resolution inputs and honor the selected FITS display stretch. All are general image models, not validated scientific astronomy reconstruction. New imports preserve original bytes separately from display previews with SHA-256 provenance; AI outputs are separate, labeled visualizations. Local processing does not send images to a cloud provider.

Browser image-lab imports are limited to **100 MB and 25 million image pixels**. The browser selects the first suitable SCI 2D HDU, otherwise the first 2D image HDU. Use the full **Aladin Desktop** window for cubes, other extensions and larger files. Light-curve FITS belongs in the transit lab.

## Files and setup

- `data/images/`: original files, preview images, AI PNGs, metadata, and candidate exports. AI artifacts contain provenance in PNG metadata and a visible label.
- `data/notebook.sqlite3`: local notebook. Back up the entire `data` folder, or use notebook export for a readable copy.
- `data/flight-routes.sqlite3`: saved tours, recorded camera paths, route revisions and playback progress. Export individual routes from Tours & routes; stop the app before making a raw database backup.
- `data/cache/`: public API response cache with retrieval timestamps.
- `data/coverage-index.sqlite3`: derived full-archive spatial index; rebuilt when the completed archive generation changes.
- `data/atlas-cache/`: bounded survey tile / FITS display cache and protected downloaded tour views.
- `static/vendor/`: pinned Aladin Lite viewer, LGPL/GPL notices and download checksum manifest.
- `data/recent-archive.sqlite3` and `data/webb-gallery.sqlite3`: refreshable MAST and NASA image indexes.
- `data/photometry/`: original VizieR VOTables and parsed measurements.
- `vendor/aladin/`: full desktop application, original source, license, portable Java runtime and download manifests.
- `models/FSRCNN_x2.pb`: installed local model, validated against a pinned SHA-256 hash before use.
- `logs/`: server logs and the PID used by the app's stop launcher.
- `data/verification/`: live integration evidence from this installation.

Run `Setup.cmd` for a fresh installation. It detects 64-bit Python 3.11 through the Python launcher or PATH, creates this project's own `.venv`, installs `requirements-lock.txt`, verifies/downloads the 39 KB model, and installs both Aladin packages. New map tiles load through the local cache from CDS, and optional fonts load from Google Fonts. Internet access is needed for new imagery, catalogs, public archives, videos, and optional cloud editing. Local enhancement and scientific analysis run on this PC. Keep the server bound to 127.0.0.1; this personal app has no multi-user authentication. Exclude `data/openai-key.dpapi` from shared backups; a saved key is tied to this Windows account.

Developer checks: `.venv\Scripts\python.exe -m pytest -q` and `node --check static/app.js`. `verify_live.py` exercises live feeds, MAST, name resolution, Gaia, and the exoplanet archive. `verify_product.py` imports/verifies a real Hubble NICMOS product and runs original-FITS source detection. Test-injected stars and transit signals are confined to automated tests; they are never displayed as real discoveries.

Run `.venv\Scripts\python.exe -m pytest -q` and `node --test tests/test_atlas_ui.cjs tests/test_flight.cjs tests/test_flight_controls.cjs tests/test_map_panels.cjs tests/test_route_timeline.cjs tests/test_route_player.cjs tests/spatial-math.test.js tests/test_sdss_ui.cjs`. These include shared tile transfers, background cache refreshes, persistent cache quotas, visible-map priority, SDSS source preservation, MaNGA masks and registration, and flight behavior. With the app running, `.venv\Scripts\python.exe verify_atlas.py` verifies that science cutouts stay blocked, plus saved survey views, the spatial index and cached-only behavior. Results are in `data/verification/atlas-api.json` and `atlas-ui.json`.

## Sources and attribution

- [NASA: what Space Telescope Live shows](https://science.nasa.gov/missions/hubble/what-are-hubble-and-webb-observing-right-now-nasa-tool-has-the-answer/)
- [The supplied Webb observation](https://spacetelescopelive.org/webb?obsId=01M0T4XYBKBP63HYG18QQ1QT8S)
- [MAST API services and public product access](https://mast.stsci.edu/api/v0/_services.html)
- [CDS Aladin Lite](https://aladin.cds.unistra.fr/AladinLite/doc/) and [HiPS registry](https://aladin.cds.unistra.fr/hips/)
- [CDS HiPS2FITS](https://alasky.cds.unistra.fr/hips-image-services/hips2fits) supplies explicitly projected saved survey views. [Astropy remote FITS sections](https://docs.astropy.org/en/stable/io/fits/usage/cloud.html) describe partial science-image access; this app uses a bounded HTTP range reader.
- [Complete Aladin Desktop package](https://aladin.cds.unistra.fr/java/nph-aladin.pl?frame=downloading), [desktop documentation](https://aladin.cds.unistra.fr/AladinDesktop/) and [SAMP interoperability](https://aladin.cds.unistra.fr/java/FAQ.htx).
- [VizieR photometry service documentation](https://vizier.cds.unistra.fr/vizier/sed/doc/).
- NASA Webb Flickr: [2026 album](https://www.flickr.com/photos/nasawebbtelescope/albums/72177720331299130/), [2025 album](https://www.flickr.com/photos/nasawebbtelescope/albums/72177720323168468/), [Galaxies + Webb](https://www.flickr.com/photos/nasawebbtelescope/albums/72177720332131144/), and [photostream](https://www.flickr.com/photos/nasawebbtelescope/).
- [Pillars of Creation coordinates and credits](https://esawebb.org/images/weic2216a/)
- [Hubble F673N / S II filter](https://hst-docs.stsci.edu/wfc3ihb/appendix-a-wfc3-filter-throughputs/a-2-throughputs-and-signal-to-noise-ratio-data/uvis-f673n)
- [NASA Exoplanet Archive TAP service](https://exoplanetarchive.ipac.caltech.edu/docs/TAP/usingTAP.html)
- [Astropy box least squares](https://docs.astropy.org/en/stable/timeseries/bls.html)
- [FSRCNN model source](https://github.com/Saafke/FSRCNN_Tensorflow); its license is included in `models/LICENSE-FSRCNN.txt`.
- [OpenAI image editing API](https://developers.openai.com/api/docs/guides/image-generation) and [GPT Image 2.5 Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst).
- [SIMBAD astronomical database](https://simbad.cds.unistra.fr/simbad/) supplies known-object positions and classifications. Featured video source links and full credits are included in each object's panel.

Telescope images belong to their credited observing teams and institutions, including NASA, ESA, CSA, and STScI; CDS supplies sky projections. Retain the original product's full credit line for publication. The opening Pillars image credit is NASA, ESA, CSA, STScI; J. DePasquale, A. Koekemoer, A. Pagan (STScI). The Aladin logo and source link remain visible in the app and sky captures.

## Research desk upgrade

See [RESEARCH-DESK.md](RESEARCH-DESK.md) for all-date history, aligned epochs, original-data mosaics, source fits with detector masks and uncertainties, automatic TESS retrieval, measured Gaia 3D flight, a persistent watchlist and the source-linked field guide. Open **Research desk** in the sidebar. Gamepad and autopilot controls are integrated into sky flight. Science cutouts are disabled throughout the explorer.
