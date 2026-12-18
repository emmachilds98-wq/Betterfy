/* ---------- your data: every key this page writes, and why (BUILD-6 F7) ----------
 * The one list of what Betterfy keeps on this device and in Firestore. The
 * Settings sheet's "Your data" section is drawn from it, "Wipe this device"
 * clears what it names, and test/datakeys.test.mjs scans web/ and core/ for
 * storage writes and fails on any key that is not listed here. So a new key
 * means a new row below, with a reason a listener can read.
 *
 *   where   'local'      localStorage (and sessionStorage for bf_verifier)
 *           'idb'        a key in the IndexedDB database "betterfy", store "kv"
 *           'idb-db'     a whole IndexedDB database (and its object stores)
 *           'firestore'  a Firestore document path; {x} is any one segment
 *   key     the exact key, or with `prefix: true` the start of a family of keys
 *   name    what Settings › Your data calls it: a few plain words; the key is the small print
 *   keep    survives "Wipe this device" (only the theme does)
 *   readOnly  read but never written by the page (a flag set by hand); still wiped
 *
 * Plain data, no logic: tests load this file on its own. */
const DATA_KEYS = [
  // --- signing in to Spotify ---
  { where:'local', key:'bf_tok', name:'Your Spotify sign-in', group:'Signing in', why:'Your Spotify sign-in (an access token and the refresh token that renews it), so you stay signed in on this device.' },
  { where:'local', key:'bf_verifier', name:'Sign-in code (a few seconds)', group:'Signing in', why:'A one-time code used for a few seconds while Spotify sends you back after signing in. Also held in sessionStorage.' },
  { where:'local', key:'bf_code_used', name:'Last sign-in code used', group:'Signing in', why:'The last sign-in code already exchanged, so a reload of the return page does not try to use it twice.' },
  { where:'local', key:'bf_autoconnect', name:'Reconnect without a tap', group:'Signing in', why:'Remembers that you signed in here, so the next visit reconnects without a tap.' },
  { where:'local', key:'bf_client_id', name:'Your own Spotify app', group:'Signing in', why:'Your own Spotify app\'s client ID, only if you set one up under "use your own Spotify app".' },
  { where:'local', key:'bf_setup', name:'"Own Spotify app" panel open', group:'Signing in', why:'Keeps the "use your own Spotify app" panel open once you have opened it.' },
  { where:'local', key:'bf_calls', name:'Spotify requests today', group:'Signing in', why:'A count of the requests this device sent to Spotify today, by kind, shown in Settings so the shared request budget is visible. Starts again each day.' },
  { where:'local', key:'bf_gap', name:'Request pace', group:'Signing in', why:'How far apart to space requests to Spotify, learned from its rate limits, so the next visit starts at a safe pace.' },
  { where:'local', key:'bf_ratelimit_streak', name:'Rate-limit count', group:'Signing in', why:'How many visits in a row hit Spotify\'s rate limit, to know when to suggest your own Spotify app.' },
  { where:'local', key:'__bf_probe', name:'Storage check', group:'Signing in', why:'A test write made and removed at once on load, to find out whether this browser allows storage at all.' },

  // --- your library and what you did with it ---
  { where:'idb', key:'library', name:'Your library copy', group:'Your library', why:'A copy of your playlists and liked songs as read from Spotify (track ids, names, artists, ISRCs, cover links, dates added), so the app opens without re-reading everything.' },
  { where:'idb', key:'part:', prefix:true, name:'Unfinished library read', group:'Your library', why:'Pieces of a library read that was interrupted, so the next try resumes instead of starting again. Dropped once a read completes, or after a day.' },
  { where:'idb', key:'actions', name:'History', group:'Your library', why:'History: every change Betterfy made to your Spotify playlists, with what is needed to undo it.' },
  { where:'idb', key:'offline_queue', name:'Waiting to send (offline)', group:'Your library', why:'Decisions you made with no connection (filings, removals, unlikes), kept until the page is next open and online and then sent to Spotify once each. Empty the rest of the time. The page itself is kept for offline use in the browser\'s cache under "betterfy-shell-<build>".' },
  { where:'idb', key:'feedback', name:'Skips and turn-downs', group:'Your library', why:'Tracks you skipped or turned down for a playlist, and filings you accepted, so the same suggestion is not made again.' },
  { where:'idb', key:'spc:', prefix:true, name:'Kept Spotify searches', group:'Your library', why:'Answers to Spotify searches Discover made to find its picks (track names, artists, covers), kept for two weeks so the same search is not asked again.' },
  { where:'idb', key:'spc_index', name:'Kept searches: when', group:'Your library', why:'When each kept Spotify search was made, so old ones are asked again and the oldest are dropped past 400.' },
  { where:'idb', key:'top_tracks', name:'Your top songs', group:'Your library', why:'Your top tracks from Spotify for the last 4 weeks, 6 months and year, for Top songs, kept for four hours.' },
  { where:'idb', key:'podcast_log', name:'Your podcast listening', group:'Your library', why:'The shows you follow, how far you got in their episodes, and the minutes you listened each day (worked out from how far you got, read about once a day), for Top podcasts.' },
  { where:'idb', key:'streams', name:'Your Spotify data download', group:'Your library', why:'Song and podcast plays (names, times and lengths only) from the data download you picked on Top songs, for exact play counts and minutes. Never sent anywhere.' },
  { where:'local', key:'bf_lfm_user', name:'Your Last.fm user name', group:'Your library', why:'Your Last.fm user name, if you added one on Top songs, to show play counts. Sent only to Last.fm.' },
  { where:'idb', key:'listening_raw', name:'What you play (top artists, recent)', group:'Your library', why:'Your top artists and recently played tracks from Spotify, used to put what you actually play first.' },
  { where:'idb', key:'followed_tracks', name:'Playlists you follow', group:'Your library', why:'The artists in up to 25 playlists you follow but do not own (read once a day, never written to), so Discover knows a little more about your taste.' },
  { where:'idb', key:'listening_diary', name:'Listening diary', group:'Your library', why:'Every play Spotify listed as recently played while the app was open, with its time, so play counts build up over weeks (Spotify itself only keeps your last 50). Kept here and never sent.' },
  { where:'local', key:'bf_axes', name:'Playlist types', group:'Your library', why:'What kind of playlist each one is (genre, mood, occasion...), as you set it.' },
  { where:'local', key:'bf_allsongs', name:'All Songs playlist', group:'Your library', why:'The id of the "all songs" playlist Betterfy keeps for you, so it updates that one instead of making another.' },
  { where:'local', key:'bf_shuf_', prefix:true, name:'Where each shuffle was written', group:'Your library', why:'Per source playlist: which playlist its spaced shuffle was written to, so re-shuffling replaces it rather than adding a second.' },
  { where:'local', key:'bf_mix_', prefix:true, name:'Where each DJ-order mix was written', group:'Your library', why:'Per source playlist: which playlist its DJ-order mix was written to, for the same reason.' },
  { where:'local', key:'bf_shuf_mode', name:'Shuffle mode', group:'Your library', why:'The shuffle mode you last picked.' },
  { where:'local', key:'bf_shuf_flow', name:'Shuffle: keep neighbours alike', group:'Your library', why:'Whether shuffle should follow sound flow, as you last set it.' },
  { where:'local', key:'bf_shuf_redisc', name:'Shuffle: rediscover', group:'Your library', why:'Whether shuffle should mix in rediscoveries, as you last set it.' },
  { where:'local', key:'bf_disc_mem', name:'Discover\'s memory', group:'Your library', why:'Discover\'s memory: artist names you passed on (never offered again) and ones you liked or added from it (extra seeds).' },
  { where:'local', key:'bf_disc_auto', name:'Discover\'s daily look', group:'Your library', why:'When Discover last looked for new music by itself, so it does that at most once a day.' },
  { where:'idb', key:'disc:picks', name:'Discover\'s last picks', group:'Your library', why:'Discover\'s last picks (track names, artists, cover links and where each would fit), so it opens on them after a reload. Replaced by each new look.' },
  { where:'local', key:'bf_analysed', name:'First analysis done', group:'Your library', why:'That this account\'s first analysis has run (it starts by itself on the first load).' },
  { where:'local', key:'bf_digest_seen', name:'"Since you last opened" card', group:'Your library', why:'What File\'s "since you last opened" card saw last time (when, which misfits, new genres, each playlist\'s version), so it can say what is new.' },
  { where:'local', key:'bf_digest_measure', name:'"Since you last opened" counts', group:'Your library', why:'How often that card was shown, expanded or dismissed. Counts only, kept here and never sent.' },
  { where:'local', key:'bf_engscore', name:'Last score', group:'Your library', why:'The headline of the last Score run (right first time, top three, how many tracks), for Library\'s "How well it knows you" card.' },
  { where:'local', key:'bf_fill', name:'"Fill this playlist" check', group:'Your library', why:'This account\'s own "Fill this playlist" score from the last Score run, which decides whether Fill is shown.' },
  { where:'local', key:'bf_teach', name:'"Help it learn" check', group:'Your library', why:'This account\'s own teach-queue measurement from the last Score run (the engine\'s score on your filed tracks before and after 20 simulated answers), which decides whether File shows the teach questions.' },
  { where:'local', key:'bf_tidy_sprint', name:'Tidy sprints', group:'Your library', why:'Your last 20 Tidy sprints: how many tracks you decided, how fast, and how many moves you kept. Counts only, kept here and never sent.' },
  { where:'local', key:'bf_hidden_auto', name:'Hard to find\'s background check', group:'Your library', why:'When Tidy last checked a batch of your songs against Spotify search by itself, so it does that at most once a day.' },
  { where:'local', key:'bf_name_skip', name:'Name suggestions set aside', group:'Your library', why:'Playlists whose "Names that could say more" suggestion you tapped Not now on, with the name they had then, so it is not offered again until that name changes. Kept here and never sent.' },
  { where:'local', key:'bf_mergesplit', name:'Merge and split offers', group:'Your library', why:'Which merge and split offers (twin playlists, playlists that are two genres) were shown, dismissed or made, and when. Counts only, kept here and never sent.' },
  { where:'local', key:'bf_onb_done', name:'First steps done', group:'Your library', why:'That you have finished the first-run steps on File.' },

  { where:'idb', key:'vinyl', name:'On vinyl: prices', group:'Your library', why:'For each album you checked on On vinyl: whether Discogs has it on vinyl, the cheapest asking price and how many are for sale, kept for three days.' },

  // --- release radar (Discover) ---
  { where:'idb', key:'radar:artist:', prefix:true, name:'Radar: per artist', group:'Release radar', why:'Per artist in your library: when the radar last asked Spotify about their releases and the date of their newest, so it only asks again when one is due.' },
  { where:'idb', key:'radar:release:', prefix:true, name:'Radar: releases found', group:'Release radar', why:'Each release the radar found by an artist in your library (name, date, cover link, track list where it was read), with whether you own it and whether it is a reissue.' },
  { where:'local', key:'bf_radar', name:'Radar stopped', group:'Release radar', why:'"off" once you pressed Stop on the radar, so it does not start by itself again on this device until you press Start.' },
  { where:'idb', key:'radar:index', name:'Radar: how far it got', group:'Release radar', why:'How far the radar\'s last read got, so a stopped read picks up where it stopped.' },
  { where:'idb', key:'radar:dismissed', name:'Radar: dismissed releases', group:'Release radar', why:'Releases you dismissed or filed from the radar, so they stay out of it.' },
  { where:'idb', key:'radar:probe', name:'Radar: account check', group:'Release radar', why:'The answer to the radar\'s own check of what Spotify shares with this account (which reads answered, for which account and build, and when), so it runs once per account per update and Settings can show it.' },

  // --- genre data ---
  { where:'idb', key:'tags_extra', name:'Fetched genre tags', group:'Genre data', why:'Genre tags fetched for artists in your library that the shipped table does not cover (Last.fm, Wikidata, Discogs).' },
  { where:'idb', key:'tag_corrections', name:'Your tag corrections', group:'Genre data', why:'Tags you corrected by hand for an artist.' },
  { where:'idb', key:'bridge-raw', name:'Similar artists', group:'Genre data', why:'Similar-artist lists fetched from Deezer, ListenBrainz and Wikidata for the artists in your library.' },
  { where:'local', key:'bf_wd_base', name:'Wikidata coverage before', group:'Genre data', why:'How many of your artists Wikidata knew the first time Betterfy asked, so Settings can show how much the later lookups added.' },
  { where:'local', key:'bf_lfm', name:'Your Last.fm key', group:'Genre data', why:'Your own Last.fm API key, if you added one.' },
  { where:'local', key:'bf_discogs', name:'Your Discogs token', group:'Genre data', why:'Your Discogs personal access token, if you added one.' },
  { where:'local', key:'bf_bridge_off', name:'Similar artists off', group:'Genre data', why:'Set when you turn similar-artist bridges off in How it picks.' },
  { where:'local', key:'bf_bridge_gate', name:'Similar artists verdict', group:'Genre data', why:'What your last Score run said about similar artists, so File uses them only if they helped your picks.' },

  // --- the engine ---
  { where:'idb', key:'engine-space-g', name:'Map of your library', group:'How it picks', why:'The engine\'s map of your library (how near each track sits to each playlist), so it does not rebuild on every visit.' },
  { where:'idb', key:'engine-calibration', name:'How sure picks are', group:'How it picks', why:'How sure the engine\'s picks turned out to be on your own playlists, used for the confidence words.' },
  { where:'idb', key:'engine-blend', name:'Tags and sound blend', group:'How it picks', why:'How File blends tag picks with the engine, from your Score run.' },
  { where:'idb', key:'engine-weights', name:'Fitted weights', group:'How it picks', why:'The engine weights fitted to your library by a Score run.' },
  { where:'idb', key:'engine-tune', name:'Saved tuning', group:'How it picks', why:'Tuning you saved from How it picks › Tune.' },
  { where:'local', key:'bf_weak', name:'Playlists it understands least', group:'How it picks', why:'Which of your genre playlists your last Score run found it understands least, why, and what would help, for Library\'s advice and so listening hears those first.' },
  { where:'local', key:'bf_run_history', name:'Run history', group:'How it picks', why:'Your last Score runs (each one\'s full report, the text Copy results gives) and how each listening run ended, first ear and Deep listen, so the Engine screen\'s Past runs can copy any of them later.' },
  { where:'local', key:'bf_autoscore', name:'Last automatic Score', group:'How it picks', why:'When Score + Tune last ran (by itself or by hand), how many tracks listening had heard then, and whether it finished, so it runs again by itself after listening or in a week.' },

  // --- listening to your music ---
  { where:'idb-db', key:'betterfy-audio', name:'What Listening heard', stores:['audio_v1'], group:'Listening', why:'What Listening heard: one record per track (a sound fingerprint, tempo, key). Never the audio itself or the preview link.' },
  { where:'idb', key:'cluster_names', name:'Names for sound groups', group:'Listening', why:'Names you gave to groups of tracks that sound alike.' },
  { where:'idb', key:'labelchecks', name:'Your label checks', group:'Listening', why:'Your answers when checking mood, voice and energy labels.' },
  { where:'local', key:'bf_audio', name:'Listening settings', group:'Listening', why:'Listening settings: on or off, and which tracks to listen to.' },
  { where:'local', key:'bf_listen_timing', name:'Listening speed', group:'Listening', why:'How long the last few tracks took to hear on this device, per step (looking up, downloading, decoding, listening), so Settings can say how fast listening is here. Numbers only, never sent.' },
  { where:'local', key:'bf_audio_deep', name:'Deep listen settings', group:'Listening', why:'Deep listen settings.' },
  { where:'local', key:'bf_audio_wifi_ok', name:'OK to listen off Wi-Fi', group:'Listening', why:'That you said yes to listening on a metered connection.' },
  { where:'local', key:'bf_sound_nudge', name:'Listen suggestion dismissed', group:'Listening', why:'That you dismissed the "listen to my music" suggestion on File.' },
  { where:'local', key:'bf_label_ask', name:'Sound-label question asked', group:'Listening', why:'Held in sessionStorage for this tab only: File has asked its one sound-label question this session, so it does not ask again until the tab is closed.' },
  { where:'local', key:'bf_audio_labels', name:'Show mood labels (testing)', readOnly:true, group:'Listening', why:'Whether mood, voice and energy labels are shown (read only; set by hand for testing).' },
  { where:'local', key:'bf_audio_dsp', name:'Show tempo and key (testing)', readOnly:true, group:'Listening', why:'Whether tempo and key readings are shown (read only; set by hand for testing).' },

  // --- the database itself ---
  { where:'idb-db', key:'betterfy', name:'The app\'s database', stores:['kv'], group:'Your library', why:'The database that holds every "betterfy" key above.' },

  // --- sync between your devices (only once you link a device) ---
  { where:'local', key:'bf_sync_auth', name:'Device sign-in for sync', group:'Sync', why:'An anonymous Firebase sign-in for this device (no email, no name, nothing tied to your Spotify account), only once you link devices.' },
  { where:'local', key:'bf_sync_group', name:'Your sync group', group:'Sync', why:'A random id for your group of linked devices, only once you link devices.' },
  { where:'firestore', key:'syncGroups/{group}/members/{device}', name:'This device in your group', group:'Sync', why:'An empty document saying this device belongs to your sync group.' },
  { where:'firestore', key:'syncGroups/{group}/state/{doc}', name:'Synced choices', group:'Sync', why:'Your skips and rejections (feedback), tag corrections (corrections), playlist types (axes) and sound-group names (clusterNames), so your linked devices agree. Readable only by devices in the group.' },
  { where:'firestore', key:'linkCodes/{code}', name:'Link code', group:'Sync', why:'A six-digit code you asked for to link another device. Expires after ten minutes and is deleted when used.' },

  // --- the shared tag table ---
  { where:'local', key:'bf_tagshare_secret', name:'Shared-tags secret', group:'Shared tags', why:'A random number made on this device and never sent. Each tag you share carries a code worked out from it and the artist, so the shared table can count two different listeners agreeing, without those codes linking your shares to each other or to you.' },
  { where:'firestore', key:'tagContributions/{artistAndCode}', name:'Tags you shared', group:'Shared tags', why:'When a Last.fm fetch finds tags for an artist the shipped table lacks: that artist\'s Spotify id, a code that is different for every artist (see bf_tagshare_secret), and up to ten tags. No account, playlist or listening data, nothing that says who sent it. A tag joins the shared table only once two listeners have sent it.' },

  // --- the look ---
  { where:'local', key:'betterfy-theme', name:'Your look', keep:true, group:'Look', why:'Your colour, density and filter settings. Kept by "Wipe this device".' },
];

/** Who outside this device hears from the page, and what they are sent. */
const DATA_SERVICES = [
  { name:'Spotify', what:'Your sign-in. The page reads your profile, playlists, liked songs, top artists, recently played and playback; it writes to your playlists and liked songs only when you tap (every write is in History).' },
  { name:'Last.fm', what:'Artist names, to fetch their genre tags and similar artists, with the shared key or your own. Your Last.fm user name too, only if you added it on Top songs for play counts.' },
  { name:'Wikidata', what:'Spotify artist ids, in batches, to find genres and MusicBrainz ids. No key.' },
  { name:'ListenBrainz', what:'MusicBrainz artist ids, for similar artists. No key.' },
  { name:'Deezer', what:'Track ISRCs, to find related artists and, when Listening is on, the 30-second previews it listens to on this device. No key.' },
  { name:'Discogs', what:'Artist names and your token, only if you saved a Discogs token. Album names too, when you check prices on On vinyl.' },
  { name:'Firestore (shared tags)', what:'An artist\'s Spotify id and tags, when you fetched tags the shipped table lacks. Nothing about you.' },
  { name:'Firestore (sync)', what:'Only if you link devices: your feedback, tag corrections, playlist types and sound-group names, under a random group id.' },
  { name:'Google reCAPTCHA', what:'Only when the shared tag table has App Check switched on: the reCAPTCHA check that proves a tag contribution comes from this page.' },
  { name:'jsDelivr', what:'Nothing about you: the page downloads the listening runtime from it when Listening is on.' },
  { name:'MusicBrainz', what:'Nothing from this page. Only the command-line tools (npm run enrich) call it.' },
];
