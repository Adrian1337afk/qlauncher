# Changelog

## 0.5.4 (2026-12-12)

### Changed
- **qclient is back.** Its switch works again, and PvP setup turns it on. Instances that had it on before 0.5.2 get it back at
  the next start.

### Removed
- **CurseForge, for now.** Search, installs, `.zip` packs and the API key setting are gone until qlauncher
  has its own CurseForge key. Mods you already installed stay. Copying instances from the CurseForge
  app still works.

### Fixed
- **Minemen tiers.** The overall ELO tier was also shown as the tier of the last gamemode on the
  player's page, such as SMP LT4 for someone without ranked SMP games.

## 0.5.3 (2026-12-12)

### Added
- **qtiers and qclient update everywhere.** While qlauncher is open it checks GitHub every 10 minutes
  and replaces older qtiers and qclient jars in every instance, modpacks and hand-added jars included.
  Running games are skipped. The jar keeps its file name.
- **Minemen Club** on the Tiers page and Home, as in the qtiers mod.

### Changed
- **New update window** for the launcher, mods and modpacks. The launcher update shows the release
  notes and download progress; for mods you pick which ones to update.

### Fixed
- **Resource pack icons** show in an instance's Resource packs tab.
- A `qclient.jar` you added yourself is no longer removed before a start.

## 0.5.2 (2026-12-10)

### Changed
- **qclient is work in progress.** Its switch is greyed out and marked WIP. Instances that still had
  it on start without it: qlauncher takes `qclient.jar` out of the mods folder.
- **Update window.** At start and every 6 hours qlauncher checks GitHub for a newer release and asks
  in a window whether to update. The installed launcher downloads it and restarts; the portable exe
  opens the release page.

### Notes
- Not tested: the download and install of an update. The check only works while the qlauncher
  repository on GitHub is public.

## 0.5.1 (2026-11-23)

### Changed
- **qclient and qtiers update themselves.** Every launch fetches the latest release and uses the
  newest build for the instance's Minecraft version. Before, the builds inside the exe were used
  even when a newer release existed. Offline, the last downloaded build is used.

### Security
- **Rejoin.** A chat message that looked like the game's "Connecting to" line could set the
  server the Rejoin button joins. Chat lines are now ignored.

## 0.5.0 (2026-11-16)

### Added
- **3D skin.** The Skins page shows your skin and cape as a model you can turn.
- **Screenshot viewer.** Click a screenshot for the full picture; copy it or show it in its folder.
- **Rejoin.** An instance remembers the last server you joined and offers a Rejoin button.
- **Play time chart.** Instance settings show play time per day for the last 14 days.
- **Resource pack and shader switches.** Turn packs on or off from the launcher (shaders through Iris).
- **Edit the game's server list.** Add, rename and remove servers in the instance's Servers tab.
- **Tiers watchlist.** Watch players on the Tiers page and see when their best tier changes.
- **PvP setup.** One button turns on qclient and qtiers and installs the performance mods.
- **Copy settings** (options, key binds, server list, qclient and qtiers settings) from another instance.
- **World backup before each start** (Settings, off by default). Keeps the newest 5 per world; worlds over 300 MB are skipped.
- **Crash helper.** After a crash the log names the mod the crash report points at.
- **Mod check.** Before each start, and on request, qlauncher warns about duplicate mods, mods for
  another loader and missing dependencies.
- **Datapacks** from Modrinth (Mods > Datapacks), copied into a world from the Worlds tab.
- **Forge mod names, versions and icons** in the Mods tab.
- **Update notice in the portable exe.**

### Changed
- **Pack updates happen in place.** Worlds, screenshots, options, the server list, the instance settings
  and mods you added are kept; the old files go to the recycle bin. Added mods are only carried over
  for Modrinth packs installed with this version or later.

### Notes
- Not tested: a full pack update, the portable update notice, world backup and crash helper during a real game.

## 0.4.1 (2026-11-15)

### Security
- **Servers tab.** A crafted `servers.dat` (for example inside a downloaded modpack) could make
  the launcher hang when the instance's Servers tab was opened. Lengths in the file are now checked.

## 0.4.0 (2026-11-15)

### Added
- **Servers on Home.** Save server addresses, see players and ping, and join with one click: the
  selected instance starts straight into the server.
- **Instance tabs.** Worlds (with zip backup), Resource packs, Shaders, Screenshots and Servers
  (the game's own server list, with ping and Join).
- **Mod updates.** Mods > Check updates lists newer files on Modrinth and CurseForge and installs them.
- **Pack updates.** Instance settings > Check pack update installs the newest pack version as a
  new instance and copies worlds, screenshots, options and the server list over.
- **Performance mods.** One button installs Sodium, Lithium, FerriteCore, Entity Culling,
  ImmediatelyFast and Dynamic FPS for the instance's version.
- **Forge, NeoForge and Quilt.** Instances for all three, their mods from Modrinth and CurseForge,
  and their modpacks. Forge and NeoForge are set up on the first start (about a minute).
- **Import from Prism Launcher, MultiMC and the CurseForge app**, next to the Modrinth App. Found
  in their usual folders, or pick an instance folder.
- **Groups and icons.** Give an instance a group (the list is split by group) and a picture.
- **qclient and qtiers options** in the instance settings: switch modules and options on or off
  before you start the game.
- **Log tools.** Filter the log, load `latest.log` or a crash report into it, and share it through mclo.gs.
- **Discord Rich Presence.** Needs a Discord application ID in Settings.
- **Auto-update.** The installed launcher updates itself from GitHub releases. The portable exe does not.

### Notes
- Forge 1.20.1 was started for real; NeoForge 1.21.1 and Forge 1.8.9 were installed but not started.
- Not tested: Discord presence with a real application ID, the auto-update download, a full pack update.

## 0.3.2 (2026-11-15)

### Added
- **Import from the Modrinth App.** Modpacks > From Modrinth App lists the app's instances and
  copies one (mods, worlds, settings) into a new qlauncher instance. Fabric and vanilla only.
- **Export as .mrpack.** Instance settings > Export .mrpack saves the instance as a Modrinth pack.
  Files Modrinth hosts are listed as downloads; other mods, resource packs and shaders, plus
  `config`, `options.txt` and `servers.dat`, are bundled. Worlds and disabled mods are left out.

## 0.3.1 (2026-11-15)

### Security
- **Modpack downloads.** Every download link of every file in a Modrinth pack must now be `https`
  on a host the format allows. Before, only the first link of each file was checked, so a malicious
  pack could download from any server through a second link. Every file must also carry a checksum.
- **File names from mod sites.** File names sent by CurseForge and Modrinth are cut down to their
  last part before use, so a name with `..` in it cannot write or delete a file outside the
  instance's folder.

Update from 0.3.0 if you install modpacks from files you did not make yourself.

## 0.3.0 (2026-11-15)

### Added
- **Skins page.** Change the skin and cape of a Microsoft account, or reset to the default skin.
  A skin library keeps PNG files, your current skin, or any player's skin, each as Classic or Slim.
- **Modpacks page.** Search Modrinth or CurseForge and install a pack as a new instance, with a
  version picker. "Import file" takes a Modrinth `.mrpack` or a CurseForge `.zip`. Fabric and
  vanilla packs only.
- **CurseForge as a mod source.** The Mods page switches between Modrinth and CurseForge for mods,
  resource packs and shaders. CurseForge needs a free API key in Settings. Files whose authors block
  third-party downloads are listed with a link for manual download.
- The qclient tile on Home shows the qclient logo.

### Notes
- Skin and cape changes on a real account and live CurseForge calls were not tested before release.

## 0.2.0 (2026-11-15)

### Added
- **qtiers built in.** Fabric instances can switch on qtiers next to qclient. qlauncher keeps the mod,
  Fabric API and Mod Menu in the mods folder before every launch.
- **Tiers page.** Look up any player on MCTiers, PvPTiers, SubTiers, MCPVP, PVPHQ and TierMC at once,
  with the same parsing and colors as the qtiers mod. Home shows your own best tier on each list.
- **Built-in Microsoft sign-in.** Microsoft's own login page opens in a window and uses the public
  client ID of the official Minecraft launcher, so no Azure app is needed. Each sign-in uses a fresh
  in-memory session. The device code sign-in still works when you set your own Azure client ID.
- **Client mods ship inside the exe.** The 0.1.0 exe shipped no mod jars. `npm run dist` now copies the newest qclient and qtiers builds into
  the exe, so a fresh install works offline.

### Changed
- qclient and qtiers share one "client mods" system. The jar is chosen in this order: the override jar
  in Settings, the newest local build in the source folder, the builds inside the exe, the latest
  GitHub release.
- A jar is matched to Minecraft versions by the range in its `fabric.mod.json`, so one build can cover
  several versions (for example qtiers 26.1 covers 26.1 to 26.1.2).
- Settings has a section for each client mod, with its own source folder and override jar.
- The client mod switches are disabled, with a reason, when no build covers the instance's version.

### Bundled
- qtiers 1.6.1 for 1.21.4, 1.21.8, 1.21.11, 26.1, 26.2 and 26.3.
- qclient 0.4.2 for 1.21.11 and 0.4.1 for 26.3.

## 0.1.0 (2026-11-14)

First release.

- **Instances**: one folder per instance. Any vanilla version from Mojang's manifest, or Fabric with any
  loader build. Per-instance memory, Java, JVM arguments and window size. Duplicate, open folders,
  move to the recycle bin.
- **Mods**: list, enable/disable (`.jar.disabled`), remove, add local jars, and browse Modrinth (mods,
  resource packs, shaders) with required dependencies installed automatically.
- **qclient**: switch it on for a Fabric instance and qlauncher keeps qclient, Fabric API and Mod Menu
  in the mods folder.
- **Java**: picks the major version each Minecraft version needs, uses an installed one if present,
  otherwise downloads Eclipse Temurin.
- **Accounts**: offline accounts and Microsoft sign-in by device code (needs your own Azure client ID).
  Tokens are encrypted with Electron safeStorage.
- **Log console** with per-instance output, play time and last played tracking.
