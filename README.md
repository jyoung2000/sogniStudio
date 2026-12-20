# Takechain Studio 0.4

 
<img alt="Takechain Studio create screen" src="docs/create.png" width="290">

Run locally with Docker Compose using `docker compose up -d --build`. Open http://127.0.0.1:8080. For Android builds, run `npm ci` and `bash bundle.sh` before following the build instructions below.
Personal preview for Android 10+ and Docker. Each runs independently using a Sogni developer key. This is an independent client. The two installations have separate queues and galleries. Use the APK for automatic saving to your phone.

## Create, Queue, History and Gallery

Tap API key at the top, enter a developer key and select Use this key. A green indicator means a key has been entered. It does not verify the key.

- **Sequence** selects an H3 reference-to-video model, 30 or 60 seconds, orientation and optional frame guidance. Use Add to queue and then Run batch.
- **Single** filters by workflow type and model name. Set image dimensions or video duration where available. Advanced options accept model-specific SDK fields.
- **Cloud** lets you choose a hosted tool or load your saved Sogni templates. Generate Image and Generate Video have dedicated model selectors. Some other tools select their own model or require settings in Workflow steps and inputs. Existing template inputs may need to be provided again.
- **History** lists completed local jobs, including those retained from 0.3. Select Sync Sogni history to query the current account. The SDK recent-project method returns at most 100 renders from the past seven days, grouped by project. Workflow history has separate paging. Use project ID lookup to try retrieving another known project. Only the account's available project records can be retrieved. Cloud records stay in memory for the current session. Local records belong to this installation and remain visible across account changes.
- **Reuse settings** loads an editable draft. Nothing runs until you queue and start it. New Android jobs retain original attached assets as well as final media, consuming additional local storage. Old 0.3 records and Docker results may require reattaching files. Account records restore the fields that Sogni returns, which can omit the prompt, recipe or files. Review all settings and estimates, particularly when using a paid model. Signed links can expire and remote videos can become unavailable.
- **Gallery** is the playback and download area. Local clips can also be joined here. Removing a completed job from the Queue erases the app's copy and its History entry.

## Android

Install the signed APK over 0.3 without uninstalling. The package ID, signing key and IndexedDB database are unchanged. Finish any active queue first. Version 0.2 uses a separate application ID and does not migrate. Keep Android System WebView current.

1. Allow notifications so you can see job progress. Enter your developer key. It stays in memory for the current session.
2. Pick reference images or videos. Set the roles and type @ in a shot to select an asset. In H3 sequence mode all listed visual references go into every shot. Use separate character roles for different people. Use the same role for alternate views of one person. Up to nine images and three MP4s are supported. Each reference video must be at least two seconds, with a combined maximum of 15 seconds.
3. Choose 30 or 60 seconds. Write a first shot and optionally extend it with Sogni Intelligence. Review the draft. Choose the number of copies, tap Add to batch, then Run batch. Wait for the foreground service notification before leaving the app. Tapping that notification returns to the queue.
4. Completed MP4 and WebM jobs publish to the system video library under Movies/Takechain. Local joins also save automatically. Gallery apps may take a moment to index them. The in-app gallery keeps a second copy until you use Forget local copy. That does not erase the shared gallery file.

Home, Back and ordinary task dismissal are intended to leave the job running. A foreground service keeps the process active with a notification and a limited CPU wake lock. The rendering engine is a retained Android WebView. Android, battery management and network restrictions can still suspend it. If necessary set Takechain Studio battery usage to Unrestricted in phone Settings. Force-stop, system termination, reboot, or removing app storage are different. A new process requires your key and Resume batch. Android does not restart the service at boot. Force-stop does not cancel an accepted remote render.

The private WebView database stores queued input copies, roles, prompt text, completed shots, job IDs when available, and exports. Only queued jobs persist. Keep storage available. Clearing app data or uninstalling removes this queue. Check Sogni before retrying a stopped or interrupted item, because a submitted shot may have completed without being downloaded. Previous locally checkpointed shots are reused. No automatic retry of an uncertain paid submission.

## Docker

Use the Linux x86-64 image or build the source on another architecture. Stop the previous container if port 8080 is occupied.

    docker load -i Takechain-0.4-docker.tar.gz
    docker run -d --name takechain-studio --restart unless-stopped -p 127.0.0.1:8080:8080 -v takechain-data:/data takechain:0.4

Open http://127.0.0.1:8080 on the host. Keep the port private. The server accepts local hosts only and has no separate user login. Private files, prompts and outputs are stored in the Docker volume. The server handles the API key in memory. Enter the key, queue your jobs and press Run batch. Once the running status appears, close the browser. The machine and container must remain awake and connected.

Reopen the page to view results. Video and image jobs are stored in /data/gallery. To copy all outputs onto the host run

    docker cp takechain-studio:/data/gallery ./Takechain-gallery

The server cannot write into an unrelated phone's Gallery. To survive replacement containers, always mount the same volume. The queue survives a restart, but the key is intentionally not persisted. Check any outstanding submissions before resuming. If running the source, use docker compose up -d --build from the extracted source directory. The supplied compose file uses the same data volume.

## Model and workflow coverage

The bundled public model catalog was fetched December 19, 2026. It has 532 entries. Use Model catalog and Refresh to retrieve changes. Discovery does not ensure support. Network, provider terms, account permissions, model-specific inputs and SDK support vary.

- H3 sequence is the guided long-video mode. It uses a compatible H3 reference model, 362 frames at 24 fps per shot, optional second-frame guidance and a local 15-second trim per shot. The original H3 audio track is required. Continuity can drift.
- Model catalog runs one result per entry. Use the first shot for the prompt. Set SDK options as JSON. For example a first-frame video may need {"referenceImage":"@image1","duration":5}. Image editing may need {"startingImage":"@image1"}. For advanced models check the parameters at https://docs.sogni.ai/api-reference/model-discovery/ and https://sdk-docs.sogni.ai/. Only exact tag strings in the options object attach files in catalog mode. The app does not infer model-specific options from arbitrary prompts. Model-specific controls are not replicated from Sogni Web.
- Cloud workflows uses the 34 hosted tool names in SDK 5.110.0, account templates, or an inline JSON plan. Edit the arguments to match the chosen tool. Template inputs and hosted media references need appropriate provider-accessible URLs. Local tags are for sequence and catalog jobs. See https://docs.sogni.ai/api-reference/workflows/. Workflow status is polled through Sogni. The app selects the last video artifact when possible, otherwise the last file or returned record. Keep the workflow ID for other outputs and interactive approval steps in Sogni. The workflow polling loop pauses between jobs. Some interactive flows, specialized editors and provider-only features require Sogni itself.
- Subscription billing is the default. H3 sequence and the AI assistant request subscription billing. Catalog jobs tagged premium require explicit confirmation to use tokens. External vendors can charge Premium Spark even if subscription billing was requested. Starting a cloud workflow authorizes the selected steps. Review rates and tool arguments before running. Do not queue third-party tools if you want to avoid paid usage.

## Build and tests

Build the web assets and Node worker before packaging. Use Node 22+, npm ci, then bash bundle.sh. The APK script expects Java, Android SDK build tools 35, android.jar, Eclipse ECJ 3.39.0, Java-WebSocket 1.5.7, SLF4J API 1.7.36 and your own signing key. Set BUILD_TOOLS, ANDROID_JAR, ECJ, WS, LOG, KEYSTORE and KPASS before running bash build.sh. No signing key or API key is included.

Run bash tests/check.sh with FFmpeg, Python Playwright and Chromium on a free port 8080. This uses synthetic media and simulated Sogni responses and Android bridge calls. It covers browser closure, queue restoration, batch rendering, prompts, pause and resume, and gallery calls. tests/archive.py checks both distribution packages in the parent directory. The packaged server was run directly. Run tests/history.py with the server running to simulate Sogni history and workflow responses with the real SDK. No Docker daemon, physical Android installation or live paid generation was tested.

Components include Sogni JS SDK 5.110.0 (ISC), Java-WebSocket (MIT), SLF4J (MIT), Node.js 22.22.0, @ffmpeg/core 0.12.10, and the Linux x64 build from @ffmpeg-installer/linux-x64 4.1.0. See notices, https://github.com/ffmpegwasm/ffmpeg.wasm, https://johnvansickle.com/ffmpeg/ and https://github.com/FFmpeg/FFmpeg for component sources and build information.
