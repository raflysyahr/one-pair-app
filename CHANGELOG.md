- Await Trystero's asynchronous peer negotiation when upgrading an active audio call to video, and roll back the new camera track if negotiation fails.
- Retry call media-element playback when Android returns from the background or a new remote track becomes available.

- Fix Android camera foreground-service promotion before requesting camera access when upgrading an active audio call to video; restore microphone-only service if camera upgrade fails.
- Add a compact top-of-screen partner-disconnected banner with a manual Reconnect action that bypasses automatic retry backoff.

# Changelog

- Queue incoming-call notification Answer/Decline actions briefly when the app is reconnecting, then apply them once the matching incoming-call state is available. Expire stale actions after 20 seconds.
- Bind incoming-call notification Answer/Decline actions to the originating pair ID across Android intents and the reconnect queue, preventing an action from being applied to another pair's incoming call.
All notable changes to OnePair are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).
Each `## [x.y.z]` section becomes the GitHub Release notes for tag `vx.y.z`.

## [Unreleased]

### Security
- Validate profile names, emoji, and avatar sources at local identity load, peer-profile access, and UI rendering; reject unsafe avatar schemes and oversized values before they reach image elements.
- Exclude the unused `WAKE_LOCK` permission from the merged APK; scheduled notifications continue using `AlarmManager` wake-up alarms, with wake-lock handling managed by Android.
- Remove the direct battery-optimization exemption permission and open Android battery settings for manual user configuration instead; background reachability status remains available without requesting the special exemption.

### Fixed
- Require a valid per-call ID in incoming FCM payloads; record receipt and notification posting, and distinguish Android full-screen-intent launches from notification taps.
- Keep Android PiP ready during outgoing video-call ringing, so the caller can leave OnePair before the other person answers and the existing floating window switches to the remote video when it arrives.
- Prepare incoming-call Activity lock-screen visibility before the WebView's first draw, handle the full-screen notification's pair-bound `show` intent, and update CallStyle by promoting it through the already-running foreground service.
- Diagnose Android notification/full-screen-intent/channel restrictions and provide a direct settings shortcut when incoming-call pop-ups are blocked.
- Add native Android Picture-in-Picture for active calls, keeping the existing remote WebRTC video element in the floating Activity; audio-only calls show the partner avatar until remote video arrives.
- Prepare PiP geometry from the remote video/avatar element, use automatic PiP on Android 12+ and the Home/app-switch callback on Android 8–11, and restore the normal call layout when returning to OnePair.
- Handle Trystero track-level events during active calls so video added to an existing audio stream refreshes remote call state.
- Rebind call media elements when switching between audio and video elements, ensuring the existing stream is attached to the new element.
- Keep microphone/camera foreground-service types active during outgoing ringing when reachability settings or identity synchronization runs; only clear them after the call ends.
- Await the native foreground-service promotion result before treating startup as successful; reject failed or timed-out microphone/camera activation and show a call warning while preserving the basic reachability fallback when available. Retain the promotion error in native diagnostics, and preserve active call media types when the app's reachability sync runs.
- Start the microphone/camera foreground-service types as soon as an outgoing call acquires media, before the user can background the app while waiting for the peer to answer; restore the normal reachability service when that outgoing call ends. Upgrade the service when an active audio call enables video.
- Hide the floating bottom tab navigation while Chat is open, add a direct Back to Home control in the chat header, and keep the message composer above Android gesture-navigation insets.
- Publish an initial GPS/network location fix before enabling live sharing, then continue tracking with watch-position updates and retry location acquisition after watcher errors so the partner receives an immediate map pin and distance can be calculated.
- Retry one-time location sharing with a network-friendly, lower-accuracy request when high-accuracy GPS times out; request location permission when needed and do not retry permission denials.
- Keep the chat composer clear of Android gesture-navigation areas, including devices where the safe-area inset is not reported, while preserving compact keyboard spacing.
- Constrain pairing fingerprint emojis to a responsive single row so they cannot widen the screen or introduce horizontal scrolling.
- Prevent the guest pairing session from resetting when the host leaves the rendezvous room after sending `welcome`, allowing the guest to finish decrypting and persisting the pair.
- Refit the live-location map when the set of sharing participants changes, so a newly visible second pin is brought into view without repeatedly moving the map on GPS updates.

### Security
- Remove the unused Android FileProvider declaration and broad external-storage path configuration; photo selection continues through the WebView picker and backup export through the system document picker.
- Schedule gentle nudge reminders as inexact alarms and exclude the Local Notifications plugin's exact-alarm declaration from the merged Android manifest; reminder delivery is best-effort and does not require special exact-alarm access.

### Security
- Propagate pair-retirement tombstones through same-origin storage events so other tabs immediately tear down stale active spaces and release their database connections; tombstone removal alone never reopens a pair.

### Security
- Persist per-pair retirement tombstones before unpairing, prevent stale tabs from reopening deleted pair databases, and restore availability if deletion fails. Explicit re-pairing clears the tombstone; unavailable retirement state fails closed.

### Security
- Serialize pair IndexedDB database opening and deletion across same-origin tabs with Web Locks where supported; retain IndexedDB's blocked-delete failure behavior as a safe fallback.

### Security
- Drain queued Yjs media-reference index writes before deleting a pair database, so a just-observed reference cannot race with the subsequent safe pin-release step.

### Security
- Release a pair's historical media-reference pins only after its persisted Yjs database is successfully deleted. Keep shared media blobs intact and fail safely if index maintenance fails; garbage collection remains disabled while unloaded-pair references cannot be ruled out.

### Security
- Add an origin-wide, append-only IndexedDB media reference index. Local and remote Yjs updates pin newly observed references through serialized readwrite transactions, so concurrent tabs and pair spaces merge references without releasing historical pins. Automatic garbage collection remains disabled; the index is conservative and non-destructive.

### Security
- Prevent media loss across tabs and unloaded pair databases: remove automatic orphan deletion and unpair-time blob deletion until references can be verified globally; retain candidate auditing as non-destructive.

### Security
- Audit expired orphan-media candidates without deleting them; automatic cleanup is disabled until a cross-tab, cross-space reference index can prove a media blob is unused.

### Security
- Enforce an atomic 512 MiB and 5,000-item cap for persisted media; account for replacements correctly, reject unreadable existing records, and abort writes cleanly when the local storage budget is exhausted.

### Security
- Cancel all admitted media jobs when their owning peer session leaves or disconnects; clear stale progress/retry state and make late release callbacks unable to release a newer session's reservation.

### Security
- Rate-limit inbound P2P media progress callbacks independently before registering transfer metadata, preventing progress-only floods from exhausting the bounded media transfer registry.
- Recheck the originating P2P session immediately before committing an inbound media write to IndexedDB; stale transfers waiting for database startup are discarded.
- Reject duplicate in-flight media jobs per direction and cap concurrent inbound/outbound media operations before asynchronous storage or buffer work begins.
- Bound concurrent inbound and outbound P2P media allocations to two active transfers and 256 MiB of reserved memory per Space instance; acquire reservations before Blob/ArrayBuffer allocation and release them on every completion or failure path.

### Security
- Reject negative, fractional, non-finite, and backward-moving clock values in P2P traffic budgets; clock rollback can no longer reset per-channel rate limits before their original windows expire.
- Validate every outbound P2P channel payload before sending, enforce media/control-message bounds, and require the current admitted online peer session for outbound actions.
- Enforce strict allowlisted fields for P2P handshake, media metadata, presence, and location payloads; reject duplicate media requests and malformed object shapes before protocol processing.
### Fixed
- Avoid TypeScript stale-phase narrowing errors after asynchronous pairing fingerprint calculations.
- Apply the Google-hosted Maven Central mirror to Android plugin buildscript repositories as well as root project repositories, reducing CI failures caused by Maven Central HTTP 429 responses.

### Security
- Enforce legal P2P peer protocol transitions from authentication through admission and online state; reject out-of-order, duplicate, stale-generation, and post-leave transitions before processing messages.
- Bind incoming media transfer IDs to immutable MIME/name metadata, keep progress monotonic, reject delayed progress after completion, and fail closed when the bounded per-session transfer registry is full.
- Bind each authorized P2P message channel to the admitted peer and connection generation; invalidate session tokens on peer departure and stop delayed media requests when their originating session changes.
- Keep incoming call replay IDs for their full retention window; reject new invitations when the bounded replay cache is full instead of evicting live IDs, and reject clock rollback.
- Add capped exponential reconnect throttling and clean up delayed media retry timers when P2P sessions disconnect.
- Serialize connect/disconnect/reconnect operations, invalidate callbacks from stale P2P connection generations, and cancel delayed media/synchronization work after a session changes.
- Validate inbound Yjs updates in an isolated document before applying them; cap decoded struct and delete-range complexity, validate state vectors, and bound generated sync responses.
- Apply per-peer inbound message and byte budgets to Yjs updates, state vectors, media transfers, media requests, presence, typing and call signals to limit resource-exhaustion abuse by an admitted peer.
- Validate AES-GCM keys and ciphertext envelopes before WebCrypto operations; enforce canonical Base64, IV/tag minimums, and bounded ciphertext sizes while preserving the existing encrypted-data format.
- Validate HKDF/PBKDF2 parameters and ECDH public-key encoding before deriving cryptographic material.
- Add rendezvous, peer-response, and pairing-confirmation timeouts; invalidate stale asynchronous pairing work after peer departure or session closure, and detach room/action callbacks when leaving.
- Bind the pairing ECDH key derivation and welcome payload to a canonical transcript containing both ephemeral public keys and device IDs; expand the visual short-authentication string to 48 bits.
- Reject unexpected pairing message/payload fields, bind welcome messages to the expected host and guest identities, and prevent concurrent host acceptance or racing pairing requests.
- Bind every P2P action and incoming media stream to the single peer admitted by the authenticated handshake; reject concurrent/extra peer connections and messages from non-active peer IDs.
- Enforce exact call-signal schemas, including 12-character call IDs, mandatory video flags for ring messages, and rejection of unexpected fields.
- Guard asynchronous GPS watcher creation with per-pair lifecycle generations; late permission/watch completions are immediately cleared and cannot publish stale live locations.
- Stop camera and microphone streams that resolve after a call is cancelled or ended; invalidate pending camera flips and video upgrades, and clean up voice-note recording streams on cancel, completion, or chat unmount.
- Validate peer-admission challenge and HMAC proof fields before using them during the P2P handshake.
- Validate pairing rendezvous messages and encrypted welcome payloads before processing them.
- Encrypt Android identity records (including pair secrets) with a non-exportable AES-256-GCM key held by Android Keystore; migrate legacy plaintext records only after encryption succeeds.
- Authenticate encrypted identity records before loading them and preserve the stored ciphertext if decryption fails.
- Validate backup format, cryptographic envelope, pair identity, profile and Yjs document before changing live restore state; reject oversized backup files.
- Validate media identifiers, MIME types, file names and binary sizes before local IndexedDB storage; ignore malformed stored media records.

## [1.2.2] - 2026-10-17

### Fixed
- **Backup export now saves a file on Android.** Export opens the system "Save as" picker so you choose where the backup goes, and confirms with "Backup saved". Before, nothing was written on Android.
- Saving chat files and attachments works on Android too, through the same picker.

### Changed
- The **Support OnePair** card moved from Settings to the **More** page (it stays on About too). PayPal now opens a regular PayPal payment instead of PayPal Donate, which isn't available in every country.

## [1.2.1] - 2026-10-17

### Added
- **Support OnePair:** a donate card in Settings and About with PayPal (ssuvamm@gmail.com) and UPI (ssuvamm@oksbi). Tap to open PayPal or your UPI app, or copy the ID.

## [1.2.0] - 2026-10-14

### Added
- **Choose the start page:** Home, Chat, Moments or Play. You pick it during onboarding and can change it in Settings → "Open OnePair on". After pairing and on every launch the app opens there, and the Android back button returns to it from other pages before exiting.
- **Notifications open the right place:**
  - A message notification opens that pair's chat, scrolls to the message (loading older history if needed) and briefly highlights it.
  - A missed call opens the chat.
  - Nudges open their screen with the item highlighted: the daily question with the answer box focused, photo of the day, the specific countdown in Moments, the letter, the game, or the touch/mood card.
  - In-app toasts and nudge cards behave the same way.
- Opening the chat clears that chat's notifications from the shade.

### Changed
- **Chat is a normal tab** with the tab bar visible, so it's always clear how to reach the other pages. The tab bar steps aside while the keyboard is open.
- The keyboard stays open after you send a message.
- The Chat tab no longer shows an unread badge while you're on it.

## [1.1.0] - 2026-10-14

### Added
- **Choose Friends or Couple during onboarding.** It pre-selects the mode when you share your code, and you can switch any time in **Settings → Your space**. The change syncs to both phones, along with the "since" date.
- **Calls ring when the app isn't open.** A low-priority background service keeps OnePair reachable, so Android no longer freezes it. Incoming calls show a proper ringing call notification with **Answer / Decline**, play your ringtone, and open full-screen on the lock screen where allowed. Missed calls leave a notification.
- **Unrestricted battery prompt** (Home card and Settings → Connection → Reachability) so calls still ring with the screen off.
- **Calls continue in the background.** The microphone and camera keep working if you switch apps mid-call.
- A "OnePair was closed" notice if the app is swiped away from recents, since it can't receive calls until reopened.
- Calling a partner who is offline sends an ntfy wake-up ping, if enabled.

### Changed
- **The app lock has three options: Off, PIN, Biometric.** Biometric always has your PIN as fallback. The separate "Biometric + PIN" mode is removed, and existing users are migrated to Biometric.
- Calls can be answered while the app is locked; the lock comes back after the call.

### Fixed
- Answered calls were hung up about 47 seconds after they started ringing.
- The biometric lock re-prompted in a loop and never reached the app. The prompt briefly backgrounds the app, and that was mistaken for "user left". Photo/camera pickers and permission dialogs no longer trigger auto-lock either.
- Switching to the back camera during a video call failed on phones that can't open two cameras at once.
- The mood cards and the Call/Video/Location buttons on Home had uneven heights; grid cards are now always the same height.

## [1.0.0] - 2026-10-13

### Added
- **Serverless pairing**: share your code (or show it as a **QR code**) or enter / **scan** theirs. ECDH key exchange with emoji verification on both screens, and no accounts or sign-up.
- **Peer-to-peer core**: WebRTC over public Nostr signaling (encrypted), configurable STUN/TURN, HMAC-authenticated private rooms.
- **Two-device sync**: CRDT (Yjs) document stored on both phones. It works offline and merges automatically when you reconnect. Re-pairing a reinstalled phone restores the full history from the other device.
- **Friends and Couple modes**, plus support for multiple pairs.
- **Chat**: text, emoji, stickers, replies, reactions (double-tap ❤️), delete for both, read receipts, typing indicator, link cards, photos, videos, files, voice notes, locations.
- **Voice and video calls**: ringing, mute, camera on/off, camera flip, upgrade from audio to video, call log.
- **Home dashboard**: days-together counter, live online status, battery, partner's local time, distance, mood check-ins and status.
- **"Thinking of you" touches** with haptic patterns and floating-emoji animations.
- **Moments**: anniversaries, birthdays, countdowns, auto milestones, memories timeline with photos, "On this day".
- **Play**: daily question (answer to reveal), photo of the day (blurred until you share yours), tic-tac-toe, Would You Rather, This or That, Truth or Dare, shared doodle canvas, date and hangout idea spinner.
- **Together**: shared lists (bucket, watch, ideas, places, wishlist), love jar, open-when letters, time capsules, shared gallery, links collection.
- **Location**: live location sharing on an OpenStreetMap map, distance apart, one-off location messages.
- **Psychology-informed nudges**: rhythm-aware, quiet hours, daily caps, no guilt or streak pressure.
- **Security**: PIN, biometrics, or biometrics + PIN, auto-lock, app-switcher privacy blur, PIN back-off, no cloud backup of secrets.
- **Themes**: Material, Glass, Soft UI (neumorphism), AMOLED, Paper and Aurora, each with light and dark modes, accent colours, gradient, daily, custom or shared wallpapers, dim and blur.
- **Optional ntfy wake-up pings** for when your pair is offline (they contain no message content).
- **Encrypted backup** export and import, including **restore on a fresh install** from the welcome screen.
- **Instant Android notifications** for messages, touches and incoming calls while the app is in the background, using separate "Messages & calls" and "Gentle nudges" channels.
- **CI and release automation**: GitHub Actions build the APK and PWA, publish a Release with these notes, and deploy to GitHub Pages.

[Unreleased]: https://github.com/OWNER/REPO/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/OWNER/REPO/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/OWNER/REPO/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/OWNER/REPO/releases/tag/v1.0.0
