# qlauncher

A Minecraft launcher. It manages instances like Prism Launcher and ships qclient
and qtiers ready to play like NoRisk Client.

## Features

- **Instances**: one folder per instance (`instances/<id>/minecraft`), any vanilla
  version from Mojang's manifest, with Fabric, Quilt, Forge or NeoForge (any build). Per-instance
  memory, Java, JVM arguments and window size. Duplicate, open folders, move to
  the recycle bin.
- **qclient and qtiers**: qclient is work in progress and switched off for now.
  Switch qtiers on for a Fabric instance and qlauncher
  keeps it, Fabric API and Mod Menu in the mods folder before every launch. Each
  launch downloads the latest GitHub release (qclient's jars come from the
  `qclient-builds` release on the qtiers repo). The override jar in Settings
  wins; otherwise the newest mod version among the builds in
  `<source>/versions/<mc>/build/libs`, the builds shipped inside the exe and the
  downloaded releases is used. The Minecraft range in each jar's `fabric.mod.json`
  decides which versions it is used for (the qtiers 26.1 build covers 26.1 to
  26.1.2, for example).
- **Tiers page**: look up any player on MCTiers, PvPTiers, SubTiers, MCPVP,
  PVPHQ and TierMC at once, with the same parsing and colors as the qtiers mod.
  Home shows your own best tier on each list.
- **Mods**: list, enable/disable (`.jar.disabled`, same as Prism), remove, add
  local jars, and browse Modrinth or CurseForge (mods, resource packs, shaders)
  with required dependencies installed automatically.
- **Modpacks**: search Modrinth or CurseForge and install a pack as a new
  instance, import a Modrinth `.mrpack` or CurseForge `.zip` file, copy an
  instance from the Modrinth App, Prism Launcher, MultiMC or the CurseForge app,
  or export an instance as `.mrpack`.
- **Skins and capes**: change the skin and cape of a Microsoft account, and
  keep a library of skins (PNG files, your current skin, or any player's skin).
- **Java**: picks the major version each Minecraft version asks for, uses an
  installed one if present, otherwise downloads Eclipse Temurin.
- **Accounts**: Microsoft sign-in (built in) and offline accounts.
  Tokens are encrypted with Electron safeStorage.
- **Log console** with per-instance output, play time and last played tracking.

## Run

```bash
npm install
```

```bash
npm start
```

Data lives in `%APPDATA%\qlauncher` (set `QLAUNCHER_HOME` to move it).

## Microsoft login

Accounts > Sign in with Microsoft opens Microsoft's own sign-in page in a window.
You type your password there; qlauncher only stores the refresh token, encrypted
with Electron safeStorage. It uses the public client ID of the official Minecraft
launcher, like many open-source launchers, so no Azure setup is needed. If you
have your own Azure app with Minecraft API access, put its client ID in Settings
to get the device code sign-in as well.

## CurseForge

CurseForge only answers launchers that send an API key. Get a free one at
console.curseforge.com and paste it in Settings > CurseForge. Some authors do
not allow downloads outside the CurseForge site; qlauncher lists those files
with a link so you can download them by hand.

## Building the exe

`npm run dist` copies the newest qclient and qtiers builds from `../qclient` and
`../qtiers` into the exe, then writes an installer and a portable exe to `dist/`.
Build both mods first so the exe ships current jars.
