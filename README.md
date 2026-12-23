# Streamdeck IPTV

Streamdeck is a static, browser-based IPTV playlist player designed for GitHub Pages. It automatically loads the default M3U library, builds a worker-parsed searchable channel directory, and attempts playback with native HTML5 video or hls.js.

## Default playlist

The first load always attempts:

`https://iptv-org.github.io/iptv/index.m3u`

Use the URL field to load another `.m3u` or `.m3u8` playlist. **Reset** restores the default, and **Reload** refetches the current URL. You can also use **Open file** to load a playlist downloaded to your device; this is the browser-safe route when a remote playlist does not allow CORS. The player saves favourites per playlist in localStorage. Recent channels and the theme reset on refresh.

For a direct-link variant, append an encoded playlist URL to the Pages URL:

`https://<username>.github.io/<repository>/?playlist=https%3A%2F%2Fexample.com%2Fchannels.m3u`

The hard-coded default remains unchanged when no valid `playlist` parameter is present.

## Run locally

Because browsers restrict some `file://` behavior, serve the folder with any static server:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. The site has no build step and no runtime backend.

## Deploy to GitHub Pages

1. Create a repository and copy the contents of this folder into its root.
2. Push the files to the default branch.
3. In **Settings → Pages**, choose **Deploy from a branch**, select the default branch and `/ (root)`, then save.
4. Open `https://<username>.github.io/<repository>/`.

All application asset references are relative, so the site works from a repository subdirectory. `.nojekyll` is included to avoid unnecessary Jekyll processing. A GitHub Actions workflow is also included if you prefer Actions-based Pages deployment.

## Browser limitations

- HLS plays natively in Safari and some other browsers. In browsers without native HLS, hls.js is loaded from jsDelivr only when an HLS channel is selected and uses Media Source Extensions when available.
- MP4 and WebM playback depends on the browser's codecs.
- RTMP, RTSP, UDP, MPEG-TS, proprietary protocols, and unsupported codecs cannot be made browser-compatible by this static application.
- VLC supports substantially more protocols and codecs than a normal browser. A stream that plays in VLC may fail here.
- GitHub Pages is HTTPS. HTTP streams may be blocked as mixed content.
- Playlist fetching and media playback must satisfy the external provider's CORS policy. GitHub Pages does not proxy or bypass CORS. The local-file route avoids playlist-fetch CORS because the browser reads the file selected by the user; individual stream URLs still need browser access.
- Autoplay with sound may be blocked. Use the native player controls when prompted.

The app classifies common failures (playlist fetch errors, timeouts, HTTP errors, mixed content, unsupported protocols/codecs, HLS errors, and likely CORS/network failures) without taking down the rest of the directory.

## Supported input and playback routes

1. **Remote playlist URL:** fetches an HTTP(S) M3U/M3U8 playlist with a timeout and CORS-aware error handling.
2. **Local playlist file:** reads `.m3u`, `.m3u8`, or text files in the browser without uploading them anywhere.
3. **Worker parsing:** playlist parsing happens off the main UI thread so typing, scrolling, and player controls stay responsive for large lists.
4. **Indexed search:** channel search metadata is normalized once and multi-word searches match name, group, country, language, category, and TVG ID.
5. **Native HLS:** used when `video.canPlayType()` reports support.
6. **Stable hls.js HLS:** loaded only when needed, with bounded back-buffer, larger live buffer targets, retry controls, and manifest-gated playback.
7. **Progressive media:** native HTML5 playback for MP4, WebM, OGV, and similar browser-supported files.
8. **Unsupported protocols:** RTSP, RTMP, UDP, MPEG-TS-only, and proprietary URLs stay visible in the directory but receive an honest compatibility message.

Relative stream URLs are resolved against the remote playlist URL. `#EXTGRP`, common `EXTINF` attributes, missing logos, duplicate names, and malformed individual entries are handled without stopping the remaining catalogue.

Local storage holds favourite identifiers and optional phone pairing details. The player does not save raw playlist or stream URLs in these records.

## Test suite

The pure parser, filtering, URL validation, and stream classification tests can be run with Node 18+:

```bash
npm test
```

The browser matrix still depends on the browser and external stream providers. The test suite intentionally does not claim that a live third-party channel is permanently online. Native HLS, hls.js, progressive media, autoplay, CORS, mixed-content, codec, offline, and rapid-switching paths are implemented defensively, but live-provider behavior must still be checked in the target browser.

## TV controls and optional remote

Numbers start at 1 in playlist order. They stay fixed through filtering and may change if the provider reorders the playlist. Each digit appears immediately on the player and phone. The player tunes four seconds after the last digit. Backspace edits the number and Clear cancels it. A physical Enter key tunes immediately. Up/down step through the active mode and wrap around. Left/right or −/+ adjust volume in 5% steps. M mutes and F toggles fullscreen.

Boost adds 25 percentage points above normal maximum up to 200% gain. Start with low speaker volume. Boost resets on channel changes and requires Web Audio with same-origin media or a compatible MediaSource stream such as hls.js. External native streams may only support standard volume. Some devices reserve volume for hardware buttons.

1. Start a channel on the player. Choose **Pair phone + fullscreen** and scan the private QR with the phone camera within two minutes.
2. Keep both pages open. Either device can change channels and volume. **Fullscreen** covers the display without stretching the video. Edges may be cropped. Pairing requests native fullscreen on the computer. Use **Fullscreen** and **Directory** on the phone to switch views while tabs and the address bar stay hidden. Esc restores the browser. If you exit fullscreen or the browser declines the request, click the player’s full screen button locally to restore it.
3. Bookmark the phone page **after** connecting. The pairing is saved in both browsers. Reopen the same player and remote in the same browser profiles to reconnect automatically. The phone retries at increasing intervals up to 15 seconds. Keep one tab open per device. Screen lock, background suspension or a change of Wi-Fi can pause control. The optional Keep screen awake setting uses more battery.
4. **Forget phone** or **Forget player** removes the pairing and tells the other device when connected. If offline, forget it separately on both devices. Clearing browser data or ending a private session can also remove pairing. Scan a new code to pair again. Only pair trusted devices. Browser storage is shared across pages under the same origin, including other projects under this GitHub Pages hostname.

Pairing uses the public PeerJS signaling service and Google STUN. The pairing secret is in the QR fragment and is removed from the address bar on load. Devices use challenge responses to recognize one another. Control commands and display state travel over a WebRTC data channel. Video and playlist URLs stay on the player. A direct route is required, so try the same Wi-Fi without client isolation. No TURN relay is configured. The local controls work without pairing services.

The player workflow runs the unit suite and a two-page Chrome test with generated media, a QR decoder and simulated signaling. It does not depend on live broadcasters.

### Browse on the phone

Tap **Channels** next to Fullscreen. Search by channel name, exact number, or group. Use the star beside each channel to add or remove it without switching playback. Tap a row to switch immediately or **Close** to go back. The current channel is highlighted. Previous and Next move through 24 results at a time. Phone searches stay on the phone. Changing mode resets filters on both screens. The four-second delay still applies to the numeric keypad.


### Local and Favourite modes

The player starts in **Local mode** for each playlist load. Tap the mode button on either device to alternate between all channels and **Favourite mode**. The All and Favourites tabs also change the mode. A reconnecting phone follows the player.

Star the playing channel on either device or tap a star beside any channel in the directory. Favourites stay in the player browser after you disconnect or refresh. Clearing site data removes them. The phone receives channel details and star status through the paired connection. It cannot read arbitrary browser storage.

Switching modes or removing the current star leaves playback running. CH + and CH − follow playlist order within the selected mode, even during a search. If the current channel is outside the list, CH + starts at the first favourite and CH − at the last. Numbers stay unchanged. In Favourite mode, direct tuning and Jump only select favourites. Switch to Local mode to browse other channels.

## TV, PC, phone and parked displays

Use **TV** in the header to turn on larger labels and directional navigation. Recognised TV browsers enable it automatically. Use arrows to move focus and OK or Enter to select. **Channels** moves to the channel list. Use **Player** to return. Compatible remotes can send channel and playback keys. Switch TV mode off for desktop arrow shortcuts. Expand **Playlist** to load a URL or file.

Use video on vehicle displays only while parked and where permitted. The app respects platform restrictions. Screen size alone cannot determine whether a vehicle is stationary.

**PiP** on the player requests native picture-in-picture for a loaded video where the browser permits it. Safari's presentation mode is also supported. When native PiP is unavailable, or when you request PiP from the phone remote, the video floats within the player page. Use **Move** to change corners, **Pop out** to request a separate window when available, and **Exit PiP** to return. The in-page player requires the tab to remain visible. Browser playback permissions, supported codecs and device restrictions still apply.

## Audio Assistance

Select Audio Assistance on the player or connected remote. Choose a name and English accent, then start listening. Once saved in this browser, tap Audio Assistance to start again. Use the gear to edit the settings. Starting the other microphone stops the first one. Stop mic, “Raju stop listening”, leaving the page or losing the remote connection releases the corresponding microphone.

Say the name with each command. You can also pause up to four seconds after the name. A partial command can extend the window in 1.2 second increments up to eight seconds. Numbers settle for 650 ms after a final recognition result. Keypad digits still use the four-second timer. Listening leaves the programme volume unchanged, including when a phone microphone is active.

- “Raju, channel number thirty two”, “next channel”, “previous channel”, “jump back”, “play”, “pause”, “retry channel”
- “Raju, local mode”, “favourite mode”, “add channel 32 to favourites”, “remove this channel from favourites”, “search for sports”, “open BBC News”
- “Raju, volume up”, “decrease volume by ten”, “volume 50”, “mute”, “unmute”, “boost 125”, “remove boost”
- “Raju, full screen”, “exit full screen”, “PiP mode”, “move PiP”, “exit PiP”, “TV mode”, “exit TV mode”

Use HTTPS or localhost and keep the listening page in the foreground. Native fullscreen, pop-out video and playback may require a tap on the player. On TVs without microphone support use the paired phone. Browsers can suspend microphone access during sleep or background use.

Automatic recognition tries an installed on-device language pack, then local Vosk and Whisper from the same origin at /Assistance/ (DNG0101/Assistance Pages deployment). These optional models require a download. Self-hosters must also serve that deployment at /Assistance/ for these engines. Online browser speech is opt-in and can send audio to the browser vendor. The app saves the name and local preferences only, never recordings or transcripts. The paired link carries controls, search terms, wake status and the configured player name. The wake name is not authentication. Anyone in earshot and TV dialogue may activate it.

### Check your voice before watching

Open the gear beside Audio Assistance. Enter your preferred name, choose the language and press **Test my voice**. Say the name followed by “next channel”. The test shows the recognized phrase without sending a playback command. It stops after 30 seconds of listening. If the same name is repeatedly heard another way, enter that alternate spelling and test again. Choose a distinctive phrase, avoiding common words and channel names. Select **Start listening** to save the settings. The alias is a text preference. No biometric profile is created.

**Local Vosk** processes each microphone packet twice. One recognizer listens for the chosen wake name and TV vocabulary. The other uses general speech to preserve searches and channel names. The player reconciles results using audio timing and cancels conflicting actions. Indian English uses the India model for free speech and the English model for TV commands (roughly 80 MB of model downloads combined). US and UK English share a single English model (roughly 41 MB). If a device struggles with both models, try US English or an installed browser language pack. Local Whisper is also available, though it can take longer to process a command.

Try “sound off” and “sound on” for mute and unmute, or “picture in picture” for PiP. If there is loud dialogue, use the remote microphone closer to you. A browser may suspend capture when the page is hidden.

### Channel sound on TV speakers

The player keeps the original audio path for normal playback. When a surround soundtrack and a standard stereo version are both advertised for the same language, it prefers stereo unless an accessible or special track is selected. Use the audio list beside Boost to choose another available mix. The list only appears when the browser or HLS player exposes multiple tracks.

If dialogue is clear but music or surround effects seem faint, try **TV stereo**. It mixes the channels into two speaker outputs. Boost shares that same output. **Original audio** restarts the channel without processing. Changing channels removes the previous processing graph. Some external providers only allow native audio. No player can recreate a missing music track that was omitted upstream.

### Username and password URL

On a signed-in TV, open **Settings → Copy remote link**. New setups offer **Remember password for one-tap copying**. Older accounts can paste their previous username/password link or enter the password once to enable it. A key link cannot supply the original password. Use **Forget saved password** to delete the local copy without changing sign-in or invalidating previous links. This creates a link in the form `remote.html#user=YOUR_ID&password=YOUR_PASSWORD`. Use the generator for passwords containing special characters. Each phone that opens the URL discovers TVs with that exact username and connects to matching credentials. Successful sign-in replaces the saved remote selection on that browser. The app clears the fragment from the address bar and saves device credentials for subsequent visits.

**Anyone with the original URL can read the password.** Copies may remain in messages, clipboards or browser history. Use a long, unique StreamDeck password. The setup form defaults to a minimum of eight characters. The short password option allows six or seven for compatibility and is less secure. **Revoke key link** only revokes key-based links. Remove and re-create the ID with a new password on each matching TV to invalidate password links and remove remembered phones.

### Revocable key link

1. On a TV with a saved user ID, open **Settings → Revocable key link → Copy key link**. If clipboard access is unavailable, copy the selected URL. Keep the TV page open.
2. Send the link privately to a trusted phone. Opening it connects directly to that TV. The link includes the public ID, TV identifier and a separate random access key in the URL fragment. The phone removes the fragment from its address bar and saves a device credential after authentication. It replaces the previous remote pairing or group on that phone. Other app settings and favourites are preserved.
3. For later use, open the ordinary remote page in the same browser. You can reuse the original link on other phones. Anyone who obtains a copy can control this TV. Avoid sharing it publicly or pasting it into a shared document.
4. **Revoke key link** invalidates the link and removes all phones paired through it. Password and QR connections are independent. **Forget all phones** also revokes the link. Copy again after revocation to issue a new one. A phone offline during revocation may need to forget the old pairing locally.

For grouped TV control, sign in through the active list. For a single-use invitation, choose QR pairing.

### Connect a phone without scanning

1. On the player, open the gear in the top bar. Choose a public nickname (3–32 letters, digits, hyphens, dots or underscores) and a unique password of at least eight characters. Select **Enable remote sign-in**.
2. Keep the player open. On the phone, visit [the remote](https://dng0101.github.io/-STREAMDECK/remote.html), select the ID under **Active players** and enter the password. By default each TV has its own 12-character suffix. To group TVs before sign-in, turn on **Use a shared public suffix** in Settings on each TV. Exact matches for the user ID and password then share a single entry and TV count across reloads. A different password produces a different group in normal use. Match the suffix to **Public TV ID** in Settings. Each independently checks the password. Only successful matches receive commands. A private 12-character group label appears on the remote and in newly configured TV settings.
3. Reopen the same pages in the same browsers to reconnect automatically. For a single phone, **Forget phone** revokes the current pairing and keeps the ID. **Remove ID** in Settings revokes the phone and removes the login. To change the password, remove the ID and set it up again. QR pairing remains available.

**Privacy**. The shared suffix is derived from the private group label. It is public and allows offline password guessing, even if you turn off sharing later. Use a long randomly generated password unique to StreamDeck. If you previously shared a weak or reused password, change it. For individual TV IDs, leave the switch off. Older profiles without a private group label require re-creating the ID to opt in. Refresh older TV and remote tabs so the discovery host understands shared suffixes.

**Add TVs** looks for more players with this ID. Select the ID and enter the same password to include new TVs. Previously remembered TVs retry independently. Phones paired before group support can use **Forget player** and sign in again to enable grouping. **Forget group** clears saved connections on the phone and notifies reachable TVs. Revoke an offline pairing on the TV itself.

The phone shows the guide and feedback from one connected TV and switches sources if it drops. Commands are sent once to each connected member. Next, previous, volume steps and jump operate relative to each TV. Use the same playlists and favourites for consistent results, or enter a channel number to align players. Commands sent during disconnection are never replayed. Browser restrictions still apply to native fullscreen and picture-in-picture.

IDs are public display names, not globally reserved accounts. An online player hosts a temporary discovery directory. Browsers exchange IDs and routing addresses there, separate from the private control connection. A new player takes over discovery if that host leaves. A blocked WebRTC path can prevent discovery or pairing. Existing saved phones connect to the player directly without waiting for discovery. Up to 10 phones can be connected and 25 remembered per player. These are configured limits. Performance depends on the device and network.

Authentication uses the bundled MIT-licensed @serenity-kit/opaque 1.1.0. The player keeps a local OPAQUE setup and registration record. The phone stores the ID and a device credential after mutual authentication. For one-tap copying the TV stores a recoverable encrypted copy and a non-exportable key in IndexedDB. Anyone with browser access or scripts running on this origin can use that copy. Disable this on untrusted or shared browsers. If storage is unavailable, the password must be provided when copying. Use trusted browsers only. Local storage belongs to the origin, so other scripts served on the same GitHub Pages origin can access it. Clearing site data removes saved credentials. No central password recovery is available.


### Manage multiple remotes

Sign in from each phone independently. For QR pairing, choose **Settings → Add phone by QR** for each additional phone. Each code can be used once within two minutes. A replacement pairing is needed if you clear site data. Legacy single-phone pairings migrate on the TV at startup.

The TV settings list shows a short phone ID and connection status. Compare it with the code on the phone for the TV providing feedback. Rename phones to make them easy to recognize. **Disconnect** pauses that pairing until **Resume**. **Forget** deletes one credential. **Forget all phones** removes all pairings. A phone that was offline during removal may still retry until you forget the player on the phone. Someone who knows the password can sign in again. Remove and recreate the ID with a new password to change access.

Every TV processes commands in arrival order. A separate four-second timer runs for each phone. The TV previews the most recent pending number and each phone displays its own entry. Switching microphones stops the previous assistant. Remote playback state updates go to every connected phone, while channel searches stay private to the requester. Different network delays can cause conflicting commands to arrive in a different order on different TVs.
