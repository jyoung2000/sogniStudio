# Takechain Studio 0.40 preview

This branch adds [image and scene remakes](#remake-an-image-or-scene), [prompt corrections](#prompt-learning), [longer local edits](#join-local-clips), [shot handoffs](#make-a-continuous-minute) and [visual style comparison](#match-a-style-from-a-picture). The stable 0.39 downloads predate these changes.

<img alt="Video opens on Reference to video with model coverage visible" src="docs/create.png" width="290"> <img alt="Choose Add to queue or Generate now below the prompt" src="docs/prompt.png" width="290">

On Unraid, use the [0.40 preview installer](#unraid). For local Docker Compose, run `docker compose up -d --build`, [set the Studio password](#docker) and open [localhost](http://127.0.0.1:8080). For Android builds, run `npm ci` and `bash bundle.sh` before following the build instructions below.
Personal preview for Android 10+ and Docker. Each runs independently using a Sogni developer key. This is an independent client. Link the two installations with [Device sync](#link-android-with-one-code) to share your work and render new batches on Docker. Use the APK for automatic saving to your phone.

**Settings → Updates → Download stable release** opens the [latest GitHub release](https://github.com/jyoung2000/sogniStudio/releases/latest) download for your platform. This can be older than your preview. Android downloads the signed Takechain 2 APK. Open it and approve installation. Docker downloads an image archive to the browser, with a separate Android link. Downloads do not restart a container. On Unraid, use the [installer](#unraid) to update the running service after pending jobs finish.

## Studio workspace

Desktop Docker has a left navigation rail, a reference canvas and a separate panel for workflow, model, timing and size. Drop local photos, audio and MP4 files on the canvas or select **Upload**. The canvas shows your actual references after upload. Use the arrows to inspect them. Tablet layouts retain bottom navigation. Resizing the window keeps the same draft and queue.

Choose **Library** on desktop or **More → Library** in the bottom bar. The menu also opens Personas, My prompts and My styles. Gallery still includes the asset library and exported results.

## Settings

On a signed-in Docker instance, choose **Studio account → Change admin password**. Enter the current password, then enter the new password twice. Updating it signs out all Studio browser sessions, invalidates outstanding pairing invitations and revokes the current MCP test grant. Previously paired phones keep their library credentials. Use **Device sync → Replace code** to revoke all phone pairings. The Sogni account and API key are independent.

Open **Settings** or tap the header account indicator. Enter your Sogni developer key. Choose **Test API key** for this session or **Save key** to verify it and reconnect on launch. Testing reads [Sogni account information](https://docs.sogni.ai/api-reference/account-and-usage/) without submitting a generation. A failed verification leaves the previous saved key intact. **Done** returns to the previous tab.

The account card shows your username, subscription tier and status, net Spark balance and Premium Spark credit. The credit is already classified by Sogni and is shown separately. The balance refreshes after each completed render, including each shot in a sequence. Docker checks for new completions when the queue updates. Simultaneous completions can share a refresh. A network error leaves rendering running. Use **Refresh account** to retry.

### Live logs

Open **Settings → Live logs** to see the last 300 events for this installation. **Copy logs** puts plain text on the clipboard for Codex. **Export .txt** saves the same report in Downloads/Takechain on Android or downloads it in your browser. **Clear** removes the local event buffer. The log records UTC timestamps, writing stages, request categories, durations, status codes and queue counts. It excludes raw errors, prompts, file contents, URLs, account details and keys. Review the activity times before sharing.

### Workflow and model defaults

Choose **Settings → Default workflows**. Video starts on **Reference to video** and Image starts on **Text to image**. Choose **Text to video** if you usually create clips from a description alone. Changes apply at launch and when switching between Image and Video. They leave your current draft intact. **Reset** restores the original defaults.

Preferences are local to each Android installation or browser profile. If you have references attached when you return to Video, Takechain can open Reference to video to keep those files usable. Image uses Edit image for an attached persona. An unavailable preference falls back to an available workflow.

Tap the star beside a model in **Create** or **Models** to use it whenever you select that workflow. Tap the filled star again to clear it. A model can have separate defaults for **Text to image** and **Reference to image**. Hosted tools with a model selector also support **Set default**. Switching a default leaves queued jobs and History unchanged. Workflow reset leaves your starred models in place.

### Protect your Spark balance

Open **Settings → Unlimited only**. This switch starts off. Turn it on separately on Android and Docker. The Docker setting applies to every browser using that worker and persists in the data volume. A green shield on Create shows when protection is active.

- Only models marked as included are available. Takechain checks for active Unlimited or Unlimited Pro access before generation. Failed verification, unknown coverage, paid jobs, token overrides and hosted workflows block submission. There is no automatic fallback to paid billing. Sogni still applies capacity and fair-use limits.
- Existing jobs stay in the queue. If one of them would require separate billing, **Run batch** stops before the first job. Remove that job or use **Generate now** for a new eligible draft. Turning protection on leaves a previously selected paid draft visible for review.
- The filter in **Models** only changes the list when protection is off. The Settings switch enforces the spending restriction. Finish active requests before changing it. A change cannot cancel work already submitted to Sogni.

### Saving your key

- **Android** stores an AES-GCM encrypted copy in private, backup-excluded app storage. The encryption key stays in Android Keystore.
- **Docker** stores an encrypted copy in this browser profile, scoped to the exact local address and port. Web Crypto uses a non-extractable AES-GCM key stored in IndexedDB alongside the ciphertext. Use the same trusted browser profile and origin on each visit. The Docker server uses the API key in memory and keeps it out of the data volume. Private browsing or clearing site data can erase saved credentials.
- Save only on a trusted device. Anyone able to use the unlocked app or browser profile, including code running on the same origin, can use the saved account. There is no biometric prompt. Keep the device locked when unattended. Never expose the Docker port or share its origin with another application.
- **Forget key** removes the stored credential on this installation and clears the current account display. This leaves other open sessions, running batches, local jobs, the project index and personas intact. To revoke the key everywhere, revoke it through Sogni. No credentials are bundled.

## Sync your personal libraries

For the Unraid installer, use [one-code pairing](#link-android-with-one-code) on home Wi-Fi or through Cloudflare Tunnel. The following steps cover standalone Docker with a manually published sync port.

<img alt="Android pairing form in Device sync" src="docs/link.png" width="300">

Sync is optional and independent of your Sogni key. It shares saved prompts, style presets, favorites and personas including their photos, character sheets and voice recordings. You can keep using either device offline. Pair only devices you trust with the entire library, including entries from other accounts on that installation.

1. Start the new Docker image with the same data volume and publish TCP port 8787 on your private network. Keep the Studio web port 8080 on loopback. The Compose file and example command below include these mappings. Allow 8787 only on your trusted LAN. Do not forward either port to the Internet.
2. On the computer, open the same browser profile and Studio address you used before. Go to **Settings → Device sync → Enable sync**. Copy the private pairing code. **Manual code** displays it again.
3. Connect the phone to the same network. In the Android app open **Settings → Device sync**. Expand **Pair manually** and enter the computer’s private IPv4 address, for example `192.168.1.25`, with no protocol or port. Paste the code and choose **Pair with Docker**. Confirm the library merge. Use a stable LAN address. If the address changes, unlink the phone and pair again.
4. The app checks on startup, on return to the foreground, after a save or deletion and about every 30 seconds while visible. **Sync now** also requests a check. Keep Docker running. Once the web browser finishes the first sync it can close, and the hub will continue accepting Android changes. Reopen either client to catch up on missed changes. Wait for the last sync before closing a client after edits.

Changes and deletions propagate in both directions. Conflicting offline edits are preserved as separate copies. A suffix distinguishes clashing names and handles. Check your `@mentions` after a merge. Clearing site data does not request a remote deletion. **Unlink phone** removes its stored credentials. **Turn off sync** closes the listener and retains the data. **Replace code** revokes all previous phone pairings.

The pairing code contains a certificate fingerprint and a secret. Android verifies the pinned Docker certificate on the dedicated HTTPS link and stores its pairing credentials separately from the Sogni key using Android Keystore. Synced files are stored in the Docker volume under `/data/library` and in local app/browser storage. These files are not encrypted at rest by Takechain. Protect the volume and its backups. Entries can be up to 200 MiB each. Uploaded assets use the separate [asset library](#uploaded-assets). The shared manual code supports workspace sync. Running a phone batch on Docker requires the one-code LAN or tunnel link below.

## Sensitive content preference

**Screenwriter → Vision & content → NSFW mode** and **Settings → Request filter off** control the same preference. Switch either one on to request the filter off. The update preserves the previous filter state on this device or browser. An old switch set to “on” meant filtering was enabled.

New direct renders, text and Screenwriter requests, Cloud workflows, preview generations and the H3 quote use the preference. Waiting jobs keep their saved setting. Choose **Apply filter off to this job** in Queue to update an untouched job. A manually resumed Cloud workflow uses the current switch. Previously withheld media stays unavailable. [Sogni checks eligibility and provider rules per request](https://docs.sogni.ai/sogni-create/studio/advanced/safe-content-filter/). Changing the filter leaves Unlimited only and billing controls intact.

## Back up Sogni media

1. In **Settings**, use **Save key**. An existing saved key carries over when you update.
2. Turn on **Background backup**. Takechain requests an initial check and checks again about every 15 minutes. **Back up now** runs one check without changing the automatic setting. The same switch covers outputs, prompts, generation settings and reference files. An upgrade with backup already on checks previously seen projects again to recover their inputs. Sync only reads existing media and never submits a generation.
3. Open **Gallery → Saved from Sogni** to browse images and video players inline. They load as you scroll. The video closest to the center plays muted once at least half is visible. Scrolling away or leaving the tab pauses playback. Use the controls to pause or unmute. Android also offers **Open in…** and Docker offers **Download**. Use **Images** or **Videos** to filter the list. **Saved** counts imported results. **Private references** counts unique backed-up input files across this installation. **New**, **Skipped** and **Failed** summarize the current or latest check. Previously saved, withheld and unsupported results count as skipped. A failed transfer can be retried. Existing Studio exports are shown separately.

<img alt="Background backup with separate counts for gallery results and private references" src="docs/backup.png" width="290">

### Reuse after a result expires

**Saved generation settings** counts the render and workflow records collected on this installation. Each delivered render has a separate snapshot, including text-only projects. Backup captures available prompts, negatives, model, seed, dimensions, sampling, timing, supported model options and links to the correct reference slots. It also keeps available Cloud plans. In **History**, choose **Reuse result 2** for the second render of a batch, or **Reuse settings** for the default render. Review the draft before submitting.

Use **Back up now** after upgrading to capture older projects that Sogni still lists. A verified account is needed to load that account’s snapshots. Takechain cannot reconstruct data that expired before capture, hidden provider settings, or lost uploads. A matching seed does not guarantee identical output.

These records contain private prompt text. They live in the Android app database or the Docker volume under `/data/recipes`, separately from the gallery and the project index. They use local storage permissions and are outside saved-key encryption and paired library sync. Keep the volume private. Turning off backup retains existing records.

### Private reference files

Takechain checks the connected Sogni account, including projects made on the Sogni website and in other apps. It uses project and render metadata, typed Cloud inputs, original media slots, and supported embedded metadata to locate reference photos, start and end frames, masks, videos and audio. It asks for fresh download links when possible. A known earlier render can supply a source only when the input identifies that exact render.

An Android job writes reference files to app-private storage. Docker uses `/data/references` in the existing volume. Identical input bytes share one stored file, including when the same photo is used in many generations under different names or URLs. Each reference keeps its own link to its original account, project, render and input position. The private index omits raw prompts, signed links and credentials. The app also retains a small list of backed-up projects with the original model and any available timing information. A project can therefore appear in History even if it dropped out of the recent list before you opened the app.

Open **History → Reuse settings** to restore these files into the draft. New Cloud uploads happen only when you confirm a submission. A workflow still needs its original plan. Missing prompts or instructions cannot always be recovered from a media backup. Private references stay on the installation that saved them and do not sync through library pairing. Deleting app data or the Docker volume removes them. Protect the volume and device like the original files. The saved-key encryption does not encrypt the media archive.

| Installation | Gallery destination | What keeps it running |
| --- | --- | --- |
| Android 10+ | Pictures/Takechain and Movies/Takechain in the phone gallery | Android JobScheduler can run with the app closed and reschedule after reboot. Network availability, power limits and force-stop can delay it. Mobile data may be used. |
| Docker | /data/gallery on the mounted volume | The server keeps checking after the tab closes. Keep the container running. Reopen the same browser after a container restart so its saved key can resume backup. The server stores a salted verifier for this check and keeps the actual key in memory. |

The backup starts off because downloads can be large and appear in shared device storage. Files stay on this installation across account changes. Switching off backup, forgetting a key or replacing it stops future scheduled downloads and keeps earlier files. If Docker was unreachable during a key change, check the switch after reconnecting. Each installation maintains its own duplicate index. A source ID prevents repeat transfers. A SHA-256 check also prevents byte-identical copies from different results or links. Different encodings, individual shots and an assembled movie are separate files. Removing an imported file leaves a record so the next check does not silently restore it. An intentional **Save another copy** still works for local Android MP4 exports.

Takechain checks the latest 100 completed render entries from up to seven days, the outputs of each discovered project and available workflow pages, including partially successful workflows. Sogni can expire media in about two days. Very active accounts can exceed the recent list between checks. Missing, encrypted, withheld and expired media cannot be guaranteed. A private backup accepts up to 32 MiB per image or audio file and 512 MiB per video. Android limits a pass to about seven minutes, 480 requests and a 512 MiB transfer threshold, with a 512 MiB per-file limit. Large collections may take multiple passes. Keep sufficient storage free and review failures while results are still available.

## Create and Models

1. Choose **Video** or **Image**, then select a **Workflow** and model. Video opens on H3 **Reference to video** by default. Supply a visual reference or select **Text to video** for a prompt alone. Tap the model name or **Models** to browse, search or refresh. Workflow categories are suggested from model IDs. Use **All models** for the full media type or **More model types** for audio, 3D and text. Some models need specific SDK options.
2. Set the output size or duration. For a one-minute H3 video, tap **1 min** and choose landscape, portrait or square. **Custom** accepts 5 seconds to 10 minutes in whole seconds. The five bundled H3 text models, H3 Reference and H3 Control support this timeline.
3. Add any **References** or personas. With H3 text selected, adding a reference switches to **Reference to video**. Use the same character photos across the timeline and assign each person a separate letter.
4. Open **Style** to choose a look. **Continue to prompt** collapses the style editor and brings the prompt into view. You can change the style later without losing your text. **More options** contains the batch size and H3 continuity settings.
5. Write your **Prompt**. Use **One prompt** to describe the whole video, or **Per shot** to enter separate actions using the numbered buttons. Blank later shots continue the last action. Switching between modes keeps separate drafts while editing. Saving or queuing captures the active version. Whole-video prompt sync needs version 0.15 or newer on both clients.
6. Optionally open **Screenwriter → Improve prompt**. **Write 4 shot prompts** turns a one-minute brief into an editable timeline. Review the result or tap **Undo**. Screenwriter runs only on request and can use Sparks.
7. Review the copy count, duration and render count. Tap **Generate now** to run this draft, or **Add to queue** to save it for later. Takechain renders up to 15 seconds at a time and joins the results into one video per copy. A minute uses four requests. A 2:01 video uses seven 15-second shots and two 8-second shots. At 10:00 there are 40 requests per copy. Plan limits, GPU availability and charges apply per request.

### Make a continuous minute

1. Select **1 min** and leave **Continuous take** on. H3 generates four clips. With **Text to video**, the first clip uses your chosen H3 text model. Later clips use its matching image-to-video variant with the last visible frame as the opening image. Unlimited only checks both models. Turn the option off to keep text-only generation throughout.
2. For the strongest character anchor, choose **References → Search character images** or upload your own. Choose one or more views of the same person as **Character A** and use **Character B** for a second person. Tap a reference tag to insert it. H3 Reference keeps the photos throughout and uses a keyframe at frame 1 to carry the closing pose. H3 Control follows the original source timeline.
3. Describe the action and where it ends. Under **Screenwriter**, choose **Write 4 shot prompts**. Check that the final pose and camera motion of each scene lead into the next. A line such as `Exit: The left hand holds the red latch at shoulder height. The camera keeps moving right.` sets the next clip’s starting state. Keep speech out of this line. Without it, Takechain uses the last suitable sentence. Later beats inherit sound and score cues until you change them. For manual timing, use one paragraph per clip separated by blank lines, numbered Beat lines, or Per shot.
4. Choose **Preview H3 prompts** to check each time range locally. The preview flags possible repeated actions, crowded dialogue, speaker changes and missing handoffs. Timed images stay on the finished movie’s clock even when Takechain trims a repeated opening frame.
5. In Gallery, open **Review joins** to check the last and first frames. Each clip is generated separately and visual or sound drift can still occur. Already queued videos keep their original settings.

**Screenwriter → Web search** finds Wikipedia articles. Select **Use in script** to include an excerpt in the current writing and storyboard requests. Remove selected sources with ×. The Images option searches Wikipedia and Wikimedia Commons. Open the linked source to check usage rights. Choose **Add reference** to copy approved imagery into the draft. Normal reference storage and vision settings apply. The searches send the entered terms to those providers without your Sogni key or draft. **Search DuckDuckGo** opens a wider web or image search in your browser. Results there require manual selection and upload.

### Test Screenwriter with hosted MCP

On Takechain 2 version 0.28 or newer, open **Settings** on the device or browser profile where you saved your developer key. If you see the saved-key indicator, leave it in place. Enable **Unlimited only**. The in-app test does not read the desktop agent configuration or require a second copy of your key.

- **Check MCP** opens a short-lived session with [Sogni hosted MCP](https://docs.sogni.ai/agents/mcp/). It checks the account and quotes an eight-second FastH3 sample. It does not start writing or rendering.
- **Run H3 test** asks for confirmation. DeepSeek V4 Flash Vision writes and reviews a fixed scene. The app checks an Unlimited quote for the resulting prompt, rechecks the subscription and starts only this job in Queue. It uses the normal Sogni SDK render path for one 1344 × 768 FastH3 text-to-video clip at 24 fps. Check Gallery for the result and **Review against script** for an optional separate visual review. Look for a red marble rolling from left to right, a single bell strike and a final stationary pose. Check the chime manually.
- The test does not upload the current draft, references, or personas. It uses plan capacity and can count toward developer-key spending limits. No automatic token fallback, other queued work, paid approvals or external vendor models are allowed. A failed check stops the test. If submission is interrupted, inspect Queue and History before trying again.
- On Android the native app reads the key from its own installation. Docker uses the key saved in the local browser and relays the request through its local worker. Both send the Bearer header only to the fixed Sogni MCP endpoint for this check. Neither writes the credential to MCP configuration. The app bridge permits discovery, balance and quote calls only. A developer key restricted by IP must allow the hosted gateway as described in Sogni's documentation.

### Screenwriter 2.0

**Create → Screenwriter** shows a progress bar by stage and an elapsed timer. After writing, swipe through the separate prompt cards or use the arrows. Each card shows its time range and has a **Copy** button. Whole-video H3 beats appear separately. Edit your working draft below the cards or use **Undo** to return to the previous text. Tap the small **i** beside a setting to see details.

**Improve prompt**, **Improve shots** and **Write shot prompts** support background writing, including Studio’s second pass.

- Android keeps a foreground service and wake lock active while writing. After the background message appears, you can switch apps, lock the screen or swipe the task away. Force-stopping the app, Android killing its process, or restarting the phone can interrupt a write. Takechain never automatically repeats a potentially billable request.
- Docker prepares references in the browser. Wait until **Running in Docker** appears before closing the tab. Keep the container running. Reopen the same browser profile and address with the same key within an hour of completion. The server holds the result in memory for that hour. Restarting the container discards pending results.
- The latest prompts and timings are saved in this browser or app per key. Docker also caches the original brief and validation data locally during a write. **Dismiss** removes the saved result. On reopening, choose the matching media and duration, then **Use prompts** to restore the text. Reattach any reference files before rendering. Recovery leaves a newer edit untouched.

Choose **Create → Video → Reference to video**, attach a photo or persona, describe the action and open **Screenwriter**. Quick makes one concise rewrite. Cinematic emphasizes blocking, lighting and framing. Precision prioritizes timing, choreography and continuity. Studio makes a second request to review and correct the draft. **Undo** restores the original. Choose the model under **Vision & content**.

**Camera & continuity** controls creative latitude, camera movement, action detail, character consistency, continuity, reference priority and speech. These guide the writing model. Explicit quotes and speaker bindings such as `@Nova (S1) whispers [English] "Wait."` are also checked locally. Use **Elements** to assign each file a specific role. Use **Settings → Prompt learning** to opt in to sharing prior rated examples with the writer.

For a multi-clip H3 draft, Screenwriter uses the actual length of each clip to pace action and leave room for reactions. Choose **Camera & continuity → Dialogue → Write new dialogue** to let it add lines. The default keeps supplied quotes. Review the editable `Exit:` lines before queuing, especially after moving a prop between hands or changing camera direction.

#### Build a storyboard

1. In **Storyboard**, select a clip and a panel count. **Plan with AI** uses your script, neighboring frame descriptions and enabled visual references. **Add frame** inserts a blank card locally.
2. Tap a thumbnail to see the larger frame and edit its description. Drag the slider or enter a clip-local time in seconds. The strip sorts frames on a 24 fps grid. Select **Cut to this frame** for an intentional change of angle or location.
3. Upload a JPEG, PNG or WebP, or choose **Generate still**. Each generation uses one Qwen Image Edit request with up to three reference photos, prioritizing tags named in the card. With video alone it uses one sampled frame. Inspect the result and choose **Use this still** or **Discard**. Regenerating keeps your previous image until you accept the new one.
4. **Improve prompt** receives card times and captions. Sharing the actual stills for writing is opt-in. The writing request supports up to 20 images including reference photos and sampled video frames. **Preview H3 prompts** checks the final text locally. All attached keyframe images are sent when rendering.
5. Queue the draft. The app saves the board with the local job for **History → Reuse settings**. An unqueued board is temporary. Saved text prompts and library sync do not include board images.
6. On a finished sequence, **Gallery → Review against script** requests a visual critique using up to 80 sampled frames. Continuous sequences prioritize the two frames on either side of each join, including all 39 joins in a 40-clip sequence. **Revise in Screenwriter** restores the draft and adds the critique to the direction for review. It does not trigger another render.

The timeline editor supports H3 Reference. The optional previous closing frame uses one of the eight keyframe slots on subsequent clips. Each clip requires distinct intermediate frames within its trimmed duration. Sogni can charge extra beyond two keyframes per clip. Check the [H3 guide](https://docs.sogni.ai/models/minimax-h3/) for availability. Text, stills and review requests can use Sparks. A visual review cannot check spoken words, sound or motion between samples. A timed image guides composition without guaranteeing exact motion.

#### Development tools

Use Node 24.15 or newer in the 24 series. Run `npm ci`, then `npm run setup:writer` from the repository root. This installs the pinned official [Sogni Creative Agent](https://github.com/Sogni-AI/sogni-creative-agent-skill) package, its CLI and plugin files, local MCP server and Promptfoo in tooling. Setup links the project skill under .agents/skills and verifies the composition, quality, asset, persona, media and video manifests. The project link needs symlink support. For shell use, add `$PWD/tooling/node_modules/.bin` to PATH. Run `npm run sogni --prefix tooling -- --help` to inspect the CLI.

The project MCP definitions in .codex/config.toml and .mcp.json launch the same local stdio server. Use the one your host reads, from a trusted checkout. A hosted Sogni alternative is disabled by default. Enable that entry only if needed. Configure a separate, spending-limited SOGNI_API_KEY in the host environment for authenticated calls. Never commit a key. The local plugin files do not change a separate global agent installation. Android and Docker implement these writing and audit steps directly with the app's Sogni key and SDK. They do not launch an MCP process or require Promptfoo.

- `npm test` runs writer, keyframe and SDK request tests. `npm test --prefix tooling` verifies the MCP handshake and runs 100 offline Promptfoo cases. These check request construction, not the quality of a generated movie.
- `npm run test:writer` includes the browser storyboard test. It needs FFmpeg, Python Playwright, Chromium and an unused port 8080. Set CHROMIUM to a browser executable if needed.
- Optional live comparison uses `node tooling/compare.mjs 1` for one synthetic scene on Qwen and DeepSeek. It requires SOGNI_API_KEY and CONFIRM_SOGNI_REQUESTS set to twice the case count. Results are printed as JSON lines. Each call can consume plan capacity or Sparks. It never requests a video.

### References and Screenwriter

<img alt="Saved persona picker and a reference image with the tag and remove button side by side" src="docs/references.png" width="285"> <img alt="Mention menu in the prompt with a matching image and upload shortcuts" src="docs/mentions.png" width="260">

Select **Add a persona** to attach a saved character. Image, video and audio previews sit above a single row with a blue @ tag and a remove button. Tap the tag to insert it into the prompt, or × to remove the file. **Elements** opens the reference assignments for H3 Reference. The 0.26 binaries call this **Roles**. Type `@` in a prompt to pick a reference, search saved characters by name or alias, or upload a new file. Use arrow keys and Enter to choose a match, or Escape to dismiss.

Screenwriter uses the selected workflow, model, framing and shot lengths. When expanding a single brief, it can place dialogue in a later shot while checking quoted text and mentions across the whole sequence. Per-shot editing keeps quoted lines in their original shots.

#### H3 direction

- In **References → Elements**, each new image starts separately. Pick the same character letter only for multiple views of one person. Assign a setting, prop, wardrobe or visual style explicitly. A motion video supplies the subject movement. A camera guide supplies camera travel. Name the intended wearer or speaker in your prompt.
- Choose **Screenwriter → Vision & content** to select DeepSeek V4 Flash Vision (default) or Qwen 4 and control image and video analysis. The writer adapts to the selected workflow. MiniMax H3 and FastH3 receive separate instructions for text, reference, frame, audio and control modes. The app adds the corresponding technical fields and numbered references. [Model guidance](https://docs.sogni.ai/models/minimax-h3/) explains the formats.
- **Improve prompt** on a multi-clip H3 Text or Reference story requests one numbered beat per clip in a single editable box. Each render gets just its beat. Keep the numbers in order. After changing duration, improve the draft again. An ordinary single paragraph still uses the existing full-story timing instructions.
- **Preview H3 prompts** shows the sequence locally before rendering. For exact dialogue, write `@image1 (S1) whispers [English] "Wait."` Keep signs in quotes without a speaker ID. Put `Sound: Rain against the glass.` and `Score: N/A` on separate lines for ambient effects and no score. The renderer adds the [H3 prompt fields](https://docs.sogni.ai/models/minimax-h3/#prompting). A description of a movement guides the model without guaranteeing the exact frame where it occurs.

### Reading the queue

**Add to queue** saves a waiting draft. Tap **Run batch** in Queue to start it. **Generate now** starts only the new copies. Create and Queue show submission, worker availability, reported progress, download and export. A moving bar without a percentage means the service has not provided a measurement yet. The queue bar counts completed shots plus reported progress for the current shot.

**Queue** shows a numbered tile for every shot. Each tile displays its planned duration and waiting or rendering status. Tap a finished shot to play it, even while later shots are still rendering. **Save shot** saves that individual render. Tap a finished image to enlarge it. For older videos whose original clips have been removed, Queue plays the corresponding time ranges from the full export.

**Gallery → Studio exports** shows one full video per copy. **Watch full video** in Queue jumps to that export. Takechain trims each render to its planned length, normalizes it to 24 fps, joins the stereo audio and encodes one AAC track. Continuous takes trim duplicated opening frames when the model supplies spare frames. **More options → Smooth shot transitions** carries the last 40 ms of audio across each join without shortening the film. With Continuous take off, it blends the previous frame into the first four frames of the next clip. For hard cuts, turn both options off and clear **Match the previous closing frame** on reference models.

New multi-shot jobs keep the original render files in private queue storage. Those files can run slightly longer than their planned durations because the model generates fixed frame counts. They use extra storage until you remove the job. Android can fall back to the joined movie for previews if it runs out of space while saving both. The separate **Saved from Sogni** archive still lists individual account results.

If updates stop, the worker checks the same Sogni project for a result or waiting reason. **Resume batch** checks a saved project ID before starting a new submission for that shot. Review History before retrying any interrupted job without an ID. A submission may have reached Sogni before the connection dropped.

### Cancel jobs in Queue

- **Cancel job** stops one job and skips its remaining shots. The next pending job can still run.
- **Cancel batch** stops the unfinished jobs in the active run. If you used **Generate now**, older waiting drafts stay queued.
- **Cancel all queued** is available while idle. To cancel just one set of copies among other drafts, use **Cancel N copies** on the first pending copy.

Check the count before confirming. Jobs already saving to Gallery finish saving. Completed results stay in Gallery. **Canceled** jobs stay in the list until you remove them. Restarting the app or resuming the queue skips them. To continue a video later, choose **Pause after current shot** instead.

Cancellation stops local processing. During an active generation Takechain also requests cancellation from Sogni when a project or workflow ID is available. A request may already have been accepted or billed. Check Sogni History for any result that finishes remotely.

### Reset a draft

Scroll to the top of **Create**. Pull down from the header or Video/Image selector until **Release to reset form** appears. Release to reset, or slide back up to cancel. You can also tap the circular arrow and confirm. The current tab returns to its default workflow and model. This clears the unsaved prompt, references, style and edits. Your key, preferences, saved library, History and queue stay in place.

<img alt="Create shows Release to reset form during a pull gesture" src="docs/reset.png" width="290">

### Video aspect ratio and resolution

<img alt="H3 portrait at 1080p with the delivered 1088 × 1920 dimensions" src="docs/video-size.png" width="290">

In **Create → Video**, choose an **Aspect ratio** with the frame icons, then tap a **Resolution**. Options depend on the model. H3 offers landscape, portrait and square. Some other models also offer 4:3 and 3:4. Upscalers preserve the source shape. Supported single-step Cloud tools show the controls for their selected model. Custom plans and templates keep their own fields.

For H3, the pixels shown are the final output dimensions. For example, a portrait 1080p selection produces a request for a 544 × 960 canvas with a two-stage model and displays 1088 × 1920. If a higher resolution needs a matching included two-stage model, the app asks before switching. See [Sogni H3 sizes](https://docs.sogni.ai/models/minimax-h3/). **Reuse settings** brings the size back with the draft. Restored custom values stay intact until you select a preset.

### Image size and reference photos

<img alt="Reference to image, selected FLUX 3 Klein and portrait preset" src="docs/image.png" width="290">

On **Image**, tap a shape for square, landscape, portrait, widescreen or vertical output. Pick a resolution below it. The exact width × height appears in pixels. **Custom** opens the two number fields. Switching presets preserves other options such as seed and guidance. Some models offer fewer sizes or use the dimensions of their source. The hosted **generate image** tool supports the same size controls. Templates define their own inputs.

Select **Reference to image** and add photos under **References → Images**. Use the tags in your prompt, for example `Keep the coat from @image1 and the garden from @image2`. Photos are numbered in upload order. Selected persona views also count toward the total.

| Model | Reference input |
| --- | --- |
| [FLUX 3 Image Klein](https://docs.sogni.ai/models/flux-3-image-klein/) | Up to 10 photos |
| Qwen Image Edit 2511 | 1–3 photos |
| [Krea 2 Edit](https://docs.sogni.ai/models/krea-2-edit-v2/) | 1–2 photos. For identity edits put the scene first and the person second. |
| Ming Image 02 Design | One photo for an opaque edit |

**Text to image** models such as Z-Image Turbo can use a single guide image. Takechain maps supported guides and edit references into the model’s inputs and checks for missing or unused photos before queueing. Review the model badge separately for billing.

### Sogni Cloud workflows

Open **Workflow** and scroll to **Sogni cloud workflows**. These tools are hidden while **Unlimited only** is on because individual steps can incur separate charges. Choose a model, supply the requested files or HTTPS links, and write the instructions last. Use **Workflow steps and inputs** for specialized options or a dependency graph. **Load my Sogni templates** adds your saved templates to the menu. Select one and complete its required fields.

Files selected in a Cloud upload field go to Sogni immediately. Takechain saves the original upload with the local job and restores it when you reuse settings. For links at least a day old, confirming a new job refreshes the upload or requests another link for that exact source. Reuse alone does not upload anything. Pasted URLs and older jobs may only have a link. [Sogni links expire after 48 hours](https://docs.sogni.ai/api-reference/media/). Review these links and replace expired ones before running a delayed batch. Keep signed URLs private.

If a template pauses for approval, open **Queue → Review and approve**. Check the estimate before confirming. Takechain resumes the same workflow ID and collects its result without running neighboring jobs. **Refresh workflow** checks for updated status or a fresh estimate. Some interactions require a visit to Sogni. Use the existing workflow ID before considering a new submission.

### Generate now or queue for later

- **Generate now** uses your selected model, references, style and batch size. It starts only the new copies and keeps Create open. Older jobs stay in their current state. The same queue stores the new work for progress, history, saving and recovery. Check the status by the buttons and tap **View gallery** when the render finishes. On Android, wait for the service notification before leaving. On Docker, wait for the running status.
- **Add to queue** saves a draft without starting a render. **Queue → Run batch** runs all pending jobs. If a direct run stops, check the queue and your Sogni history before retrying. A batch resume can include earlier jobs.
- Both paths keep paid-model and long-job confirmations. Hosted workflows can require a separate cost approval. Only one batch runs at a time.

### Recreate a longer video

<img alt="H3 Control motion and sound settings" src="docs/control.png" width="300"> <img alt="Source range for a ten-minute output" src="docs/range.png" width="300">

- Choose **Video → Recreate video · H3 Control**. Add one MP4 under **Videos**. The app fits up to 10 minutes of footage. Give it a new look with your prompt or a style. Choose Depth for layout, Body & face for a performance, Soft edges for contours or Straight lines for architecture. Higher strength follows the guide more closely. **Keep original audio** asks Sogni to retain the soundtrack. You can attach one appearance image. When using a persona, select just one view and turn off its voice. Control accepts no separate audio, extra images or closing-frame keyframes.
- Choose **Video → Reference to video** instead to use a long MP4 alongside multiple photos, voices and previous-frame guidance. An MP4 over 15 seconds automatically becomes the timeline. Short references totaling up to 15 seconds remain reusable across all shots.
- Enter **Start at (seconds)** and choose **Fit duration** to use up to the next ten minutes. Use **Custom** above to shorten the excerpt. The selection must fit into the first 24 hours of the source. Inputs must be readable MP4s under 2 GiB on Android or 4 GiB on Docker. Queue additional ranges as separate outputs for longer sources. Each copy uses storage for its own source and results.
- Review the shot and render counts before starting. Takechain seeks to each matching interval and converts it to a short 24 fps MP4 locally. Each request sends only that section and eligible references. The final partial second can be padded. Each generated shot is trimmed to its target duration and joined into one MP4. A new generation can vary in detail, identity, timing and sound, especially at cuts. Try a short section first and allow several GB of working space for longer jobs.
- [H3 Control](https://docs.sogni.ai/models/minimax-h3-control/) uses subscription billing in Takechain. Check Unlimited eligibility and fair use before starting. Long renders can take hours. Keep Docker running or monitor Android battery and service limits. A paid or interrupted request may require inspection in Sogni before resuming.

### Style

<img alt="Bicycle comparison across the 11 built-in looks" src="web/style-bikes.webp" width="360">

In **Create**, select **Image** or **Video** and open **Style** below **References**. Pick one of 11 illustrated presets or use **No preset** and write your own direction. Combine notes with a preset and set the strength to Subtle, Balanced or Bold. Review the preview and tap **Continue to prompt**. **Reset** removes the look.

The app adds the visual direction at render time to each H3 shot, supported single-model image and video prompts, and supported prompt-based visual steps in a hosted workflow. Each job keeps its own choice. **Reuse settings** restores it alongside the original editable text. Style strength changes the prompt wording, so the result depends on the model. This control is separate from Screenwriter and needs no extra AI call.

### Compare and edit bike previews

**My styles → Defaults** lists the 11 built-in looks. Choose **Edit prompt**, adjust the wording and tap **Save default**. **Reset to original** restores the factory text in the editor. Tap **Save default** to keep it. You can also choose a look directly in Create and use its edit button. Custom default wording is local to this installation. Named copies keep their own wording when saved or synced, and existing jobs keep their original direction.

**My styles → Saved** shows the same bicycle for each style. Built-in examples are bundled. Untested custom prompts use an approximate illustration. Tap a thumbnail to compare it with the original. **Test on bike** runs a Sogni edit using the style prompt, including its strength. A result approved in **Match a style** is reused automatically. Changing the wording or strength selects a different preview.

**Generate missing previews** checks all saved styles and asks before starting any edits. Matching directions share a single test. You can stop the remaining edits. A submitted edit may still finish and use plan capacity or Sparks. The most recent 160 tested thumbnails stay on this device. They are separate from synced text. Opening the style library never starts a render.

### Match a style from a picture

1. Choose **Create → Style → Match a style**. Select a JPEG, PNG or WebP up to 32 MB. You can inspect the image and the bundled sample before sending anything.
2. **Analyze & test** asks Screenwriter to describe the look from a reduced copy of your image. Qwen Image Edit 2511 then applies the style text to the same AI-generated sample photograph of a bicycle, using a fixed seed. Qwen receives the sample and style text. Your original stays out of the edit request. Analysis and test renders can consume plan capacity or Sparks. Stopping a request may leave a charge or a result in Sogni history.
3. Tap either image to inspect it and switch between the original sample and your reference for comparison. Edit the style text and tap **Test again**, or describe what to change under **Refine with Screenwriter** and choose **Refine & test**. Choose **Match closer** to compare the test with the reference without writing feedback. Both refinement options send reduced copies of the reference and last test to Screenwriter, followed by one new Qwen test. They can use Sparks. A change needs a fresh preview. Results on other subjects and generation models can vary.
4. Choose **Looks right**, name the style and tap **Save style**. The preset goes into **My styles** and the style text goes into **My prompts** unless you uncheck that option. The current subject prompt stays in place.

### My prompts and My styles

<img alt="Search saved prompts or reuse a single shot from a sequence" src="docs/prompts.png" width="290">

- In **Create → Prompt**, tap **Save prompt** and give it a name. For H3, save a whole-video prompt, one shot or a full sequence with its duration, blank continuation shots and continuity notes. Check **Include style** to keep a copy of the current look with the prompt.
- In **My prompts**, choose **Use** to load a draft or **Append** to add just the text to the current prompt. A saved shot can be used for an image or video. For a sequence, choose a single shot from its dropdown or tap **Use sequence** to open the whole H3 timeline. Hosted tools use the instructions from the first workflow step.
- In **Create → Style**, choose a base look or enter your own direction, select a strength, then tap **Save style → Save & apply**. Open **My styles** to apply that combination to another draft.
- Both libraries support search, starring favorites, adding a new entry, editing, renaming and deleting. You can also save from **History** when the original prompt or style is available. Changes in the library leave existing drafts and queued jobs intact. Loading a preset or prompt never starts a generation.

The libraries keep text on this Android installation or in this browser profile at the same site address. They work without a key, remain visible across account changes and are not encrypted by the saved-key feature. Enable Device sync to share them through Docker. Clearing site or app data or uninstalling the APK erases the local copies. An `@mention` keeps its spelling. Check your attachments and personas before queuing because saved prompts do not include those files.

### Find generations by prompt

Open **Create → My prompts** and tap the generation count on a prompt. Each result shows the model, time, and prompt it used. Preview the output, rate it, or choose **Reuse settings** to open an editable draft. Local jobs keep their original prompt text when you edit a library entry. New jobs also keep the IDs of matching saved prompts, including text inserted from the library and subsequently improved with Screenwriter.

For older generations, Takechain compares text and media type. A saved single shot can match a shot in a video. Whole sequences also check timing and continuity. Matching text alone cannot establish which copy of an identical prompt was used. To include work from other apps, open **History → Refresh history** with the right key, then reopen **My prompts**. Some projects expose only IDs until you use **Save prompt** or rate the result. Missing prompts, unavailable media, or expired projects can limit matches and previews. Browsing the library never requests a render.

### Remake an image or scene

1. In **Create → From media**, choose a still or MP4. Select **Remake image** or **Remake scene**. Pick what to keep and describe the change in **Creative direction**. A second image serves as the visual style, while the source supplies the composition or performance.
2. For a movie, set the start and duration first. Under **Edited frames**, choose a source time or the playhead. **Save source frame** exports a JPEG for external editing. Upload the edited still or confirm a one-frame Qwen edit, which can use Sparks. Compare with the source and choose **Use edited frame**. You can place up to five guides across the scene.
3. **Build draft locally** needs no AI request. **Analyze** sends sampled frames and the selected reference stills to Sogni for a written breakdown. Review the resulting prompts and continuity notes. **Use in Create** attaches the source, optional style reference and approved frames. **Save prompt** keeps the text and timing only.
4. Review the planned shots and storyboard before queuing. A source marker at 13 seconds in a 17-second selection starting at 3 seconds becomes second 1 of shot 2. H3 reserves edge frames for continuity, so the editor shows its nearest usable frame. Generated clips can still vary. Compare the handoffs before exporting.

#### Direct LTX Shot Edit

For a single shot choose **Remake scene → Shot Edit · LTX**. Select 5–10 whole seconds and approve at least one edited still. For a change across the shot, start with the first frame. Keep the source crop and aspect ratio within 1%. The style donor is for the storyboard route. Incorporate the desired look into edited stills for LTX.

Enter a separate LTX API key on a trusted Android installation or Studio server. Takechain trims the selection locally to a 24 fps MP4 up to 1280 × 720 or its portrait equivalent. After confirmation it sends the clip including its audio, approved stills, edit instruction and strength to [LTX Shot Edit](https://docs.ltx.io/api-documentation/api-reference/async-video-generation/submit-video-shot-edit). LTX bills by input duration and resolution. No Sogni key or prompt memory accompanies this request. Unlimited-only mode blocks paid submissions, including on the default Unraid installation.

Save the job ID before closing. To resume, open Shot Edit with a video, enter the ID and key and press **Check job**. A check never starts a new render. If the initial response is lost, keep the same dialog open and retry the original submission with the same LTX account. Closing discards the retry information. Stopping checks does not cancel a billed render. Use **Save MP4** or the private temporary link to download the result. The app keeps the key in memory only during the request and checks.

### Reverse engineer a reference

1. Open **Create → From media** and choose a JPEG, PNG, WebP or MP4. You can also start from a compatible result in **Gallery**. Check the target model. Images can use the current text-to-image model or a Qwen Edit model with the source attached. Videos use H3 Reference or the selected H3 Control model.
2. For MP4, set a whole-second start and length. **Sample frames** looks at three points per planned shot for up to 600 seconds. **Every frame** decodes the selected range locally and requires up to 15 seconds, 480 frames and 4K resolution. At 60 fps, choose at most 8 seconds. A longer source can be analyzed in separate ranges. Shots are planned in 5–15 second units, so very short footage becomes a five-second draft.
3. Review the estimated request count. A still uses two AI requests. Every-frame analysis waits for confirmation after counting and can use up to 31 requests. Requests may consume plan capacity or Sparks. Cancel stops further analysis. Already sent requests may still be billed.
4. Director sends reduced stills to Sogni Intelligence and records visual observations in time order. Screenwriter converts them into editable shot prompts and continuity notes. The analysis sends no original soundtrack or MP4. Review the frame notes with the slider, change direction and try again, or edit the draft. This is a visual approximation. It cannot recover a hidden prompt, exact seed, dialogue, or guarantee identical frames.
5. **Save prompt** stores text and timing. **Use in Create** applies the draft and attaches the source when selected. Check reference roles, aspect ratio, start and duration before queuing. A clip shorter than two seconds requires a replacement reference. Generating the draft uses the attached source media and is a separate action.

To recreate a still, select **Use source as a reference in Create**. The analysis uses the image proportions, dominant colors, contrast and a 3 × 3 grid of average colors to describe the layout. In Qwen Edit, the attached image starts as **Composition**. To change the treatment, add a second image and choose **References → Elements → Visual style** for that image. The edit prompt identifies each photo by its actual input position. Check the dimensions and name the details you want to preserve. Unlike saving a text prompt, generating this edit sends the attached images to the selected model.

### Prompt learning

Use **Screenwriter → Teach Screenwriter** to save a preferred prompt or a correction with an optional reason. Edit the last generated draft before opening the panel to compare the earlier wording with your change. **Preview examples for this draft** shows what the current model can receive. In a remake review, **Learn from my edits** saves changes to individual prompts and continuity notes. These controls make no AI call.

The next matching writing request can include up to two edited examples within the shared 3,000-character budget. Each retains the changed passage and a short explanation. A new correction to the same passage supersedes the old one. Use the current model and media type when teaching. Avoid entering sensitive information in examples.

Tap **Thumbs up** or **Thumbs down** in **Gallery**, **History** or a prompt's results. Rate videos directly below each player. For external image projects, rate each output directly below its image. Tap the same thumb to clear it. Use **Add note** to describe what worked or failed, such as “keep the camera still during the turn.” A vote on an unavailable external prompt can be retained locally even if the model cannot use it.

In **Settings → Prompt learning**, review examples by model, forget individual examples, pause recording or clear learning history. Feedback is personal to this installation or browser profile and separated by API key. With no key, the app uses a separate offline profile. Feedback does not sync with the shared prompt library. Excerpts and notes are stored locally in IndexedDB, separate from encrypted credentials. Clearing learning history leaves saved prompts, queue items and media intact.

New profiles enable **Use my examples in AI requests** by default. Existing profiles keep their saved preferences. Turn this off to keep examples local. Takechain keeps up to 600 rated or annotated examples and 300 other recent examples. These include completed generations, saved prompts, AI drafts and reverse analyses. The app ranks short examples by the target model, media type, relevance and votes. It sends up to two examples per category and at most 3,000 characters in total to Sogni when enhancing a prompt or analyzing a reference. Unrated examples provide context. Opposing votes on the same prompt cancel out, while specific notes can still guide the writer. Personalization changes the context of future requests. It does not train model weights or automatically spend credits on experiments.

## Personas and Screenwriter

- Open **Create → References → Personas**. Add a name and unique handle. Attach JPEG, PNG or WebP photos, a character sheet or both (up to nine images together). Pick a cover, reorder images, write a description, and add aliases, role, wardrobe, personality, backstory, and voice direction. A decodable voice sample up to 15 seconds and 16 MB is converted to mono WAV. Use material you have permission to use.
- Tap a photo or character sheet in the editor or saved profile, or use the expand icon on a library card, to inspect the full image locally. Pinch or double-tap to zoom, drag to pan, and tap **Fit** or the zoom percentage to reset. Swipe when fitted or use the arrows to browse.
- Open **Character sheet → Generate or upload** in the editor. Pick one to three photos of the same character. The first checked photo in profile order anchors the face. Enter a description, wardrobe and optional sheet direction. Leave one of the nine image slots free for the sheet.
- **Generate sheet** sends the checked photos, name, description, wardrobe, role, personality, backstory and sheet direction to Sogni. Takechain requests a landscape turnaround with front, profile, back and close-up views using Qwen Image Edit 2511. Each attempt requests one render with a fresh seed and subscription billing and can consume plan capacity or Spark. Keep the editor open. This action runs separately from the queue.
- Tap **Sheet preview** to zoom in and swipe between the proposal and its source photos. **Regenerate sheet** makes a new attempt. A failed attempt keeps the last preview available. **Discard** removes the proposal from the editor. **Use sheet** places it in the draft. Choose **Save** or **Save and use** to update the persona and sync it if paired. Sogni history and any enabled account backups can still contain discarded renders.
- **Enhance description** can polish written notes or analyze the photos you choose to include. Review, edit, apply, discard or undo the draft. **Save and use** attaches the profile. Reopen the library to search, edit, duplicate or delete profiles.
- Type a handle such as `@Nova` or tap a suggestion. Tap the portrait in Create to check the selected images. Toggle **Include in draft** for each image, then tap **Apply**. Closing the preview cancels those changes. The saved persona stays intact. Tap the view count to select files or omit the voice for this draft. H3 receives selected references across shots and maps them to character and voice labels. H3 guidance cannot guarantee an exact likeness. **Image → Edit image** with a Qwen Image Edit 2511 model uses up to three images including persona references. Other models can have different input requirements.
- **Screenwriter** uses [Sogni Intelligence](https://docs.sogni.ai/sogni-intelligence/chat-completions/) with the selected model, style direction, shot timings, camera, cast and continuity notes. Choose to improve just the current shot, fill gaps, polish written shots or draft the full sequence. It checks the response for missing shots, changed references, truncated replies and changes to quoted text. Review the result and choose **Undo** to restore your previous text.
- Screenwriter analyzes attached images, selected persona views and video samples by default when you request a rewrite, new shots or storyboard planning. Disable either in **Vision & content**. The choices persist locally. The writer receives reduced stills, without the original video or audio. Short clips use early, middle and late samples. Long timelines use labeled midpoint frames. Persona description enhancement keeps its separate photo opt-in.
- Shot prompts show reference handles in blue. Copy, edit and reuse them as plain text. The writer checks balance, limb placement, weight transfer, gaze, grip and prop continuity. Studio makes a second review pass. Visual review can flag likely anatomy errors in sampled output. These checks cannot guarantee perfect motion.
- **Storage** is local by default. Profiles stay visible across API key changes. Optional Device sync copies them to your own Docker installation and paired clients. Existing drafts and jobs keep their own input copies. Both installations keep original references for new queued jobs, including the selected persona views. Check the photos, source range and settings before running.

## History and gallery

- **History** loads automatically when you open the tab with a key. Filter by source, images or videos, or search for a model or project ID. **Refresh history** checks again. Images and videos load inline as you scroll. As in Gallery, one video plays muted at a time. The player streams saved videos directly from the gallery and supports seeking. Use **View** for audio results.
- Select **History → Save automatically** once to start saving available account videos and images. This also enables background backup of project settings and references. With backup already enabled, opening History checks for new media if the last check was over a minute ago. **Back up now** requests a check immediately. **Backup settings** shows progress and errors. Android may defer work. Local Takechain video exports continue to save independently.
- Sogni's [recent project lookup](https://sdk-docs.sogni.ai/interfaces/ListRecentProjectsOptions.html) covers up to 100 completed renders from the last seven days, grouped by project. The lookup includes Sogni Web and other apps. Takechain leaves a minute for network delay. If the server rejects the date range, History and automatic backup each retry once with six days. A rate limit does not trigger an immediate retry. Takechain follows the available [workflow history pages](https://docs.sogni.ai/api-reference/workflows/) separately. There is no guaranteed lifetime list. Try **Find or recover a project → Find by Sogni project ID** for a known project outside the recent window. Sogni [retains generated media for about two days](https://docs.sogni.ai/api-reference/media/). A history record can outlast the file.
- Each installation keeps a separate local project index for each verified account. It stores project IDs, delivered render IDs, model details, media type, source, render count and completion time. It omits prompts, signed links and files. Records seen on an earlier sync can remain visible when they drop out of the recent list. This index is local metadata and is not encrypted by the saved-key feature. Local Takechain jobs and personas remain accessible across account changes.
- **Updating from 0.12**. Open **History**, clear the search and select **All sources** and **All**. Choose **Refresh history**. Previously indexed projects remain visible after account verification even if the recent list fails to refresh. The player can use an exact local backup if the original result link expires. It can also request a fresh link from Sogni while the result is available. Older records without render IDs may need a successful refresh first.

### Join local clips

1. In **Gallery → Join local clips**, select up to 40 MP4s. Each can run from 0.25 seconds to 10 minutes. The total limit is 20 minutes. For a longer film, save two finished sequences and select both files here. A single H3 generation sequence still has a 10-minute limit.
2. Clips start in numeric filename order. Use the arrows to reorder them and × to remove a clip. The first clip sets the canvas. Other sizes are scaled to fit with padding. Check the total before exporting.
3. Choose **Continuous action** for a matched move with a short audio blend, **Direct cut** for a hard transition or **Four-frame dissolve** to blend the outgoing picture into the next shot. Select **Join clips**. Canceling leaves the current order intact.
4. Open **Review joins** under the player. Select a boundary and use **Last frame**, **First frame** or **Play join** to check it. Save the MP4 before leaving the session. Android also tries to save a copy to Movies/Takechain.

Assembly and join playback run on this device without Sogni requests. The encoder converts each clip to 24 fps H.264, supplies silence for missing sound and encodes the final audio as stereo AAC. Re-encoding can change image quality. Long, high-resolution films need extra memory and temporary storage. Keep the page open during a local export.

### Recreate a generation

- Select **History → Reuse settings**. This fills an editable Create draft. Review the prompt, reference chips, advanced model options, costs and any warnings before queuing. Each restore starts at one copy. Reusing settings cannot guarantee an identical output.
- **Seconds** fills in from the original duration or frame timing for supported videos. A saved movie can supply timing if the recipe is incomplete. Leaving Seconds unchanged preserves the exact frame count, even when the displayed value is rounded. Editing Seconds replaces frame timing with your requested duration. Sequences keep custom minutes and seconds. A Cloud workflow with one timed tool has a seconds field. Dynamic and multi-duration plans keep their original parameters.
- Local jobs restore the original shots, continuity notes, style, model or workflow, selected persona files, original standalone references, timing and saved options. A matching Sogni project ID also opens the local job. New jobs record seeds when the worker reports them. Clear **Shot seeds** for fresh sequence variations. Single-render seeds are in **Advanced model options**.
- For work created outside Takechain, the app checks available [Sogni project details](https://docs.sogni.ai/api-reference/project-status/), recent job data, workflow plans, and embedded settings in a matching backup or downloadable result. It imports your selected render or the first available render in the project. An external H3 render uses a single request with editable options to preserve its original prompt and frame count. A hosted workflow keeps its steps, inputs and available media links. Review links that may have expired.
- Takechain searches for missing files automatically. New local jobs record content fingerprints for files up to 32 MiB. This can recover a renamed file from another saved job or persona. Larger files use a saved file ID. For a sequence, Takechain can check every linked shot. It preserves the original input slots and skips short clips when looking for a full timeline. Filenames alone never identify a match.
- For Sogni inputs, Takechain checks the private backup, original upload slot, available signed links and any explicitly linked source project and render. A matching local backup can supply that earlier render. The draft reports how many files were reattached. Review any gaps and reattach unavailable files at their listed tags. When fetching directly during Reuse, Takechain limits external input recovery to 32 MiB per image or audio clip, 128 MiB per video and 192 MiB combined. It checks local backup results up to 96 MiB. Encrypted, withheld, expired or omitted data may be unavailable.
- **Temporary cache**. When no private backup is available, Reuse can keep a separate local copy for later. Its cache is keyed by account, project, render, media type and slot. It stores up to 256 files or 256 MiB combined, removing older copies first. **Settings → Session and storage → Clear temporary references** removes cached files for all accounts on that installation. Forgetting the API key leaves the cache in place. The background archive, local queue inputs and gallery exports are separate.
- If you have the original result, try **History → Find or recover a project → Recover settings from a saved file**. Takechain reads supported metadata in PNG, JPEG, WebP, MP4 and MOV files locally. Re-encoding can strip these fields. A result may include only part of a recipe and generally does not contain the source photos.
- **Storage**. Local jobs keep inputs until you forget the job. This includes full timeline videos and may use substantial space. Docker 0.11 and earlier discarded completed inputs. If the originals cannot be retrieved, check the current library copy or reattach the missing media. **Queue → Forget local copy** removes the job and its references. Files already exported to Android Gallery or Docker’s `/data/gallery` remain there. Gallery also supports joining local video clips.

## Android

**Takechain-0.40-Preview.apk** installs as **Takechain Preview** (`studio.takechain.preview`) alongside the stable **Takechain 2** app. It uses separate storage and a separate certificate. Keep the original installation for its queue and data, enter your own key in Preview and avoid starting the same jobs twice. Keep Android System WebView current.

Build with `TAKECHAIN_PREVIEW=1 APK_OUT=../Takechain-0.40-Preview.apk bash build.sh` using the signing configuration below. `SIDE_BY_SIDE=1` selects the stable Takechain 2 ID. The default source build retains `studio.takechain.queue`. An in-place update needs the matching application ID and certificate.

1. Allow notifications so you can see job progress. Enter your developer key in Settings and choose whether to save it.
2. Attach reference media if needed. For [H3 Reference](https://docs.sogni.ai/models/minimax-h3/), use up to nine images, three MP4 videos and three audio files, with a combined limit of twelve files including persona assets. Reference videos must each be at least two seconds, with a total of at most 15 seconds. Use the same character role for multiple views of one person and different roles for different people.
3. Start the queue and wait for the foreground service notification before leaving the app. Tapping the notification brings you back. Long videos can require substantial free space and processing time. Try one short sequence before a large batch.
4. Completed MP4 and WebM jobs publish to the system video library under Movies/Takechain. Local joins also save automatically. Gallery apps may take a moment to index them. The in-app gallery keeps a second copy until you use Forget local copy. That does not erase the shared gallery file.

### Background rendering

Tap **Generate now** or **Run batch** while the app is open. After the queue starts, you can switch apps, lock the phone or swipe Takechain out of Recents. Android runs a foreground service with a progress notification and a limited CPU wake lock. It can host the rendering engine without a visible screen. An independent FFmpeg worker extracts the frame for the next shot. Tap the notification to return. **Add to queue** saves a draft for later.

Use **Settings → Save key** before starting for recovery if Android reclaims the process. If Android restarts the service or replaces the renderer, the service checks its run ID, the saved account key and the approved job list. It retrieves accepted renders using their Sogni IDs and continues from saved clips. Unrelated waiting jobs stay queued. A pause, missing key, changed account, pending approval or uncertain submission requires review. Check Sogni History before manually retrying a job without an ID.

If Android drops the service without restarting it, opening the app within six hours of the original start on the same boot can recover the active selection. A native timer also checks progress when WebView timers stall. Temporary network failures retry reads against the saved project. For a partial Android batch, use **Queue → Resume remaining** on its first unfinished video. The app skips completed copies and unrelated drafts. Check History first if a submission has no saved project ID.

Android may limit background execution, network access or service time. If needed, allow unrestricted battery use for Takechain in your phone settings. Android’s **Stop** or **Force stop**, a reboot or an OS restriction can interrupt a run. Reopen **Queue** and review **Resume batch**. Stopping the app does not cancel a render already accepted by Sogni. For long unattended sessions, start the batch directly in Docker and leave the container running. Closing the browser tab is safe. Android and Docker have separate queues.

The private WebView database stores queued input copies, roles, prompt text, completed shots, job IDs when available, and exports. Queue storage is separate from the native backup index. Keep storage available. Clearing app data or uninstalling removes this queue. Check Sogni before retrying a stopped or interrupted item, because a submitted shot may have completed without being downloaded. Previous locally checkpointed shots are reused. No automatic retry of an uncertain paid submission.

## Unraid

Back up appdata and let active jobs, uploads and Screenwriter finish. The previous 0.34 installer published the UI on the server's loopback address only. This installer preserves the existing bind mount at `/mnt/user/appdata/takechain-studio`. It checks for a running queue, keeps the prior container stopped and attempts to restore it if startup fails. A stopped container shares the same data and is not a data backup. Do not run both together.

This preview command resolves the branch once and pins the installer and source to the same commit. Run it in the Unraid terminal with curl and jq. Set the IP to the server's actual LAN address.

```bash
rev=$(curl -fsSL 'https://api.github.com/repos/jyoung2000/sogniStudio/git/ref/heads/codex/takechain-continuity' | jq -er '.object.sha') &&
[[ $rev =~ ^[0-9a-f]{40}$ ]] &&
script=$(curl -fsSL "https://raw.githubusercontent.com/jyoung2000/sogniStudio/$rev/install-unraid.sh") &&
  TAKECHAIN_LAN_IP=192.168.8.119 bash -c "$script" -- "$rev"
```

On first install, set a Studio username and a unique password of 14–128 characters at the hidden password prompts. Upgrades reuse the saved login. One owner account protects the whole instance. The password is salted and hashed with scrypt. The private certificate key, login hash and tunnel settings are kept in `/mnt/user/appdata/takechain-access`. Keep both appdata directories private. To replace a forgotten login, rerun the installer with `RESET_LOGIN=1` alongside `TAKECHAIN_LAN_IP`. Signed-in sessions expire after eight hours. Use **Settings → Sign out** on shared workstations and protect your browser profile.

Open [the HTTPS WebGUI](https://192.168.8.119:18443/) or use [the HTTP redirect](http://192.168.8.119:18080/). The LAN certificate is self-signed. Compare its SHA-256 fingerprint with the installer output before accepting it. Do not forward either port to the internet. The new browser address has its own local storage. Save the Sogni key again in Settings on a trusted browser. Server jobs and exports still use the existing data mount. The Unraid profile locks generation to Unlimited, including local requests.

### Link Android with one code

Use the matching 0.40 preview builds on Docker and Android. On an already linked phone, choose **Settings → Device sync → Sync full workspace** to include generations. For a new connection, start on your home network.

1. Sign in to the [desktop WebGUI](https://192.168.8.119:18443/) and choose **Settings → Device sync → Quick copy code**. Confirm sharing when prompted. The desktop creates the code. If copying is blocked, copy the selected text. **Show code** displays a fresh code for two minutes.
2. On Android, open **Settings → Device sync**, paste it into **Pairing code** and tap **Pair with Docker**. Confirm the server address and sharing. The invitation works once within five minutes. A new code replaces any unused one. Android stores the resulting credential using Android Keystore. Docker keeps up to 32 phone links per connection type.
3. Check **Queue**, **Gallery**, **History** and **Library** on both devices. Leave the app open while files transfer. Sync resumes on reopening and checks periodically while visible. **Sync now** requests a check immediately.

**Home Wi-Fi** uses HTTPS on port 18443 and pins the server certificate. A different address or certificate requires pairing again. For access away from home, configure [Cloudflare Tunnel](#cloudflare-tunnel-and-android) before copying a code. **Manage sync → Revoke phone links** disconnects all phones. **Turn off sync** stops access. **Unlink phone** clears the linked file cache and unsent uploads, so let transfers finish first.

### What gets shared

- Saved prompts, styles, favorites, personas and library assets sync in both directions. Library edits and deletes propagate.
- Queue progress, completed generations, individual shots, available job references, generation settings and Gallery backups appear on linked devices. Only the executing device controls a job. A synced queue entry never starts a second render. Large files take time and storage. Previously expired or missing files cannot be recovered by linking.
- Open History on each client with the same verified Sogni account to exchange saved account history. Treat linked devices as trusted with the entire workspace across accounts. Admin credentials, stored keys, private archive inputs, unsaved drafts and device preferences stay local.

### Run Android batches on Docker

**Settings → Device sync → Manage sync → Render new jobs on Docker** is on by default for full links. Use **Generate now** or **Run batch** for new Unlimited jobs. Approving the transfer sends the Sogni key over HTTPS for this run, held in memory on Docker. A shared manual link on port 8787 cannot start renders. Paid models and hosted workflows are excluded.

Wait for **Docker accepted the batch. You can close Takechain.** Keep Docker online. It continues after you close Android or the browser. If the response is lost, reconnect to the same server for a receipt before retrying. A busy server leaves new jobs on the phone. Already started phone jobs must finish or resume on the phone. Restarting Docker loses the in-memory key and can require a manual resume. Review interrupted jobs and History before resubmitting.

### Cloudflare Tunnel and Android

1. Protect your hostname with a Cloudflare Access self-hosted application. Allow only your identity for browser login. Create a **Service Auth** policy for dedicated service tokens for Android and MCP as needed. Use separate tokens and keep the hostname protected on every path. Do not use Bypass. See [Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) and [JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).
2. From the LAN session, open **Settings → Remote testing → Cloudflare Tunnel**. Save the hostname, team slug and application AUD. The worker verifies the application token's signature, issuer, audience and expiry. A browser also needs the Studio login.
3. Attach your existing cloudflared container to the installer network with `docker network connect takechain-private YOUR_CLOUDFLARED_CONTAINER`. In the tunnel's published application route use service type HTTP and origin `http://takechain-studio:8081`. Preserve the original public Host header. Keep the connector on that network when recreating it. Port 8081 is internal. No public port, shell access or Docker socket is needed.
4. In the Docker LAN session, go to **Settings → Device sync**, choose **Cloudflare Tunnel**. Enter a dedicated Access service token client ID and secret for the phone. On a trusted browser, optionally check **Remember this token in this browser**. The browser saves it encrypted for the selected hostname. Anyone with access to that signed-in browser profile could use it. Choose **Forget saved token** to clear it there.
5. Choose **Quick copy code** and follow [one-code pairing](#link-android-with-one-code). The browser packages the service credentials locally. They are included in the code and remain valid after the Studio invitation expires. Clear the clipboard after pairing. Never paste a code into chat, a public QR generator or a support log. If exposed, revoke the service token in Cloudflare and choose **Revoke phone links** in Studio. No Studio admin password or Sogni key is included.

### Uploaded assets

On a linked phone, **More → Library → Import** sends photos, MP4 and audio to Docker. New supported references added on the phone also upload. After the first successful sync with 0.39, the phone can queue files offline and resume when reopened online. Edits to files require a connection. If another device changed the library, refresh and retry the edit. Renames, order and deletions sync both ways. ZIP files and retention settings are managed from Docker. Syncing large videos uses phone storage and network data.

**Create → Asset library** or **Gallery → Asset library** opens your saved references. New supported photo, MP4 and audio uploads to Docker are saved under `/data/assets` across browser sessions, accounts and container updates. Wait for uploads to finish. **Import job references** copies available inputs from earlier jobs on demand, including previously deleted references. A missing original cannot be recovered.

Use **Import** for multiple files or a Takechain ZIP, the arrows to reorder, and **Rename**, **Use**, **Export** or **Delete** for an individual item. **Export ZIP** includes all originals in library order. Import supports up to 4 GiB per file or archive and 2,000 archive entries. For larger libraries, export individual files or split the archive. Identical content is stored once. Keep archives private. A separate profile or queue entry may still own another copy.

Default retention is 30 days from import. Expired assets disappear on access and cleanup runs hourly while the worker is up. Turning **Keep assets forever** off gives current assets a fresh 30 days. Changing the setting does not restore expired files. Deleting an asset leaves independent job inputs, persona photos, exports and backups intact.

### Scoped MCP testing

On the LAN WebGUI choose **Settings → Remote testing → Create 1-hour MCP token**. Connect a Streamable HTTP MCP client to `https://YOUR_HOSTNAME/mcp` using these private headers in its secret store.

| Header | Value |
| --- | --- |
| Authorization | Bearer followed by a space and the temporary Studio grant |
| CF-Access-Client-Id | MCP service token client ID |
| CF-Access-Client-Secret | MCP service token secret |

The client must support custom request headers. The tunnel alone does not connect a chat session. The default tools are `takechain_status` for aggregate counts and `takechain_continuity` for offline request checks over four 15-second segments, with text and reference cases. No file browsing, user prompts, arbitrary command execution or administrative access is provided.

Optional live testing requires a saved key on the LAN browser and explicit approval before creating the token. The worker holds the key in memory. One `takechain_test_h3` attempt allows two subscription Screenwriter calls and one eight-second FastH3 test of a marble rolling into a bell. The worker checks the subscription, model coverage and both quotes. A rejection or an ambiguous quote stops the test. Poll status for progress and inspect the output in the WebGUI. **Revoke remote access**, signing out of the issuing session, a restart or expiry blocks new submissions. A render already submitted can finish. Creating a new grant replaces the previous one.

## Docker

Use the Linux x86-64 image or build the source on another architecture. When upgrading, finish your queue and stop the old container. Rename it if it already uses the name below. Keep the same data volume and browser address.

    docker load -i Takechain-0.40-docker.tar.gz
    docker run -d --name takechain-studio --restart unless-stopped -p 127.0.0.1:8080:8080 -p 8787:8787 -v takechain-data:/data takechain:0.40

Set the username and password before opening the standalone WebGUI. Run the same command to reset it. For Compose, replace the container name with your running service container name.

```bash
read -rs -p 'New Studio password (14–128 characters) ' pass && echo
printf 'admin\n%s\n' "$pass" | docker exec -i takechain-studio /node /credentials.cjs
unset pass
```

The archive uses `/node`. For the Dockerfile image use `node` instead. For Compose use the following command in the project directory.

```bash
read -rs -p 'New Studio password (14–128 characters) ' pass && echo
printf 'admin\n%s\n' "$pass" | docker compose exec -T takechain node /credentials.cjs
unset pass
```

Sign in at [localhost](http://127.0.0.1:8080) as **admin**. Keep that port on loopback and only publish the optional sync port on a trusted LAN. Standalone mode has no tunnel or remote test listener.

Reopen the page to view results. Video and image jobs are stored in /data/gallery. To copy all outputs onto the host run

    docker cp takechain-studio:/data/gallery ./Takechain-gallery

The server cannot write into an unrelated phone's Gallery. To survive replacement containers, always mount the same volume. The queue survives a restart. Reopen the same browser to reconnect a saved key and resume the batch. Check any outstanding submissions before resuming. If running the source, use docker compose up -d --build from the extracted source directory. The supplied compose file uses the same data volume.

## Model and workflow coverage

<img alt="Star models per workflow or filter by plan" src="docs/coverage.png" width="290"> <img alt="Unlimited only switch and default workflows in Settings" src="docs/protection.png" width="290">

Use **Settings → Test API key** or reconnect your saved key to verify the plan. Open **Models** and turn on the plan filter, or use the shortcut on the account card. The filter combines with search, media type and workflow. Choose **All video models** or **All image models** to see every matching workflow for that media type.

| Badge | Meaning |
| --- | --- |
| Included in Unlimited or Unlimited Pro | Your verified subscription is active and the model is listed as covered. Fair-use limits, trial restrictions and worker availability still apply. |
| Unlimited eligible | The catalog lists the model as covered. An active plan has yet to be verified for this key. |
| Premium Spark | This model requires separate billing. |
| Coverage unknown | Takechain lacks enough information to classify the model. It stays out of the included-only results. |

Takechain combines the [catalog](https://www.sogni.ai/models?view=table) with Sogni’s [subscription status](https://docs.sogni.ai/api-reference/account-and-usage/). Catalog tags drive the labels, with exact exceptions for H3 two-stage variants and untagged Core ML models listed as included by Sogni. A badge describes model coverage. It cannot confirm remaining plan capacity, a price for an entire workflow or a specific request. Check Sogni’s [current coverage and limits](https://docs.sogni.ai/pricing/unlimited-plan-details/) before running a large batch.

The bundled public model catalog was fetched December 19, 2026. It has 532 entries. Use Models and Refresh to retrieve changes. Discovery does not ensure support. Network, provider terms, account permissions, model-specific inputs and SDK support vary.

- The H3 planner rounds up each shot to the next supported frame count (124 + 17n at 24 fps) and trims locally. In H3 Reference an optional keyframe near the start of each later shot uses the previous closing pose. The exporter processes one shot at a time, normalizes audio and supplies silence for missing tracks. The 0.4 queue format is still accepted.
- For catalog jobs use the first prompt and advanced SDK options as needed. A first-frame video may need `{"referenceImage":"@image1","duration":5}`. Only exact tag strings in the options attach files outside guided modes. See [model discovery](https://docs.sogni.ai/api-reference/model-discovery/) and the [SDK reference](https://sdk-docs.sogni.ai/).
- Cloud workflows use the 34 hosted tool names in SDK 5.110.0, account templates, or an inline JSON plan. Edit the arguments to match the chosen tool. Template inputs and hosted media references need appropriate provider-accessible URLs. Local tags are for sequence and catalog jobs. See https://docs.sogni.ai/api-reference/workflows/. Workflow status is polled through Sogni. The app selects the last video artifact when possible, otherwise the last file or returned record. Keep the workflow ID for other outputs and interactive approval steps in Sogni. The workflow polling loop pauses between jobs. Some interactive flows, specialized editors and provider-only features require Sogni itself.
- Subscription billing is the default. H3 sequence and the AI assistant request subscription billing. Single-model jobs classified as Premium Spark require explicit confirmation to use tokens. The covered two-stage H3 variants request subscription billing for new jobs. External vendors can charge Premium Spark even if subscription billing was requested. Starting a cloud workflow authorizes the selected steps. Review rates and tool arguments before running. Do not queue third-party tools if you want to avoid paid usage.

## Build and tests

Build the web assets and Node worker before packaging. Use Node 22+, npm ci, then bash bundle.sh. The APK script expects Java, Android SDK build tools 35, android.jar, Eclipse ECJ 3.39.0, Java-WebSocket 1.5.7, SLF4J API 1.7.36 and your own signing key. Set BUILD_TOOLS, ANDROID_JAR, ECJ, WS, LOG, KEYSTORE and KPASS before running bash build.sh. No signing key or API key is included.

Run `bash tests/check.sh` with FFmpeg, ffprobe, Python Playwright and Chromium on a free port 8080. This uses synthetic media and simulated Sogni responses and Android bridge calls. It checks first reuse after link expiry, render-specific private archives, duplicate and changed file contents, account separation, frame timing, touch and desktop reset gestures, per-workflow stars, video and image presets, model switching, output dimensions, missing reference slots, renamed and duplicate files, expired links, account isolation, image upload order, subscription checks, protected batch preflight, hosted reference bindings, template approval and resuming the same remote job. It checks the Create layout on phone and desktop, workflow defaults, account-specific model labels, plan filtering and immediate rendering while older work stays queued. It covers one-minute text sequences, format icons, switching and restoring drafts, Screenwriter expansion and undo, style analysis, preview approval and paired saves, saved prompt results, per-render voting, consent and model isolation, variable-frame-rate decoding against ffprobe, reverse prompt review, source offsets, automatic backup and manual controls, duplicate IDs and content, restart handling, partial or invalid downloads, style selection and render-time prompts, saved sequences and custom styles, multi-tab editing conflicts, browser closure, queue restoration, batch rendering, prompts, pause and resume, and gallery calls. tests/archive.py checks both distribution packages in the parent directory. The packaged server was run directly. The suite also covers key checks on both transports, encrypted browser storage, automatic reconnection, failed key replacement, per-account history, the seven-day history window under network delay, clock skew, preview recovery, rate limits, workflow pagination, stale account responses, automatic Spark updates, Spark precision, persona storage, full-size previews, character sheet requests, retry and explicit acceptance, byte-for-byte reference restoration, external metadata import, file replacement, photo selection through queue submission, optional vision requests, Qwen inputs, remote history with simulated responses, all 596 whole-second lengths and SDK request shapes for H3 Control and all nine bundled H3 Reference variants. Additional tests cover TLS and code revocation, cross-profile library edits and media, offline conflicts, automatic pairing UI, precise long-source cuts, 40-shot vision prompts and 600-second synthetic exports. Use `CHROMIUM` to specify a local executable. No Docker daemon, physical Android installation or live paid generation was tested.

Components include node-forge (BSD-3-Clause), Sogni JS SDK 5.110.0 (ISC), Java-WebSocket (MIT), SLF4J (MIT), Node.js 22.22.0, @ffmpeg/core 0.12.10, and FFmpeg 7.0.2 static for Linux x64 from imageio-ffmpeg 0.6.0. See notices, https://github.com/ffmpegwasm/ffmpeg.wasm, https://johnvansickle.com/ffmpeg/ and https://github.com/FFmpeg/FFmpeg for component sources and build information.
