<img src="build/icon.png" width="96" align="right" alt="qlauncher logo">

# qlauncher

> [!WARNING]
> **qlauncher is in beta and still a work in progress.** Expect bugs and missing features, and
> things may change between versions. Back up worlds you care about. Report problems in
> [Issues](https://github.com/Adrian1337afk/qlauncher/issues).

**A Minecraft launcher for PvP players: instances like Prism, client mods like Feather.**

qlauncher keeps every Minecraft setup in its own instance, installs mods and modpacks from
Modrinth and CurseForge, and ships [qtiers](https://github.com/Adrian1337afk/qtiers) ready to
play. Your tiers from seven tier lists are on the home screen before you even start the game.

**Platform:** Windows 10/11, 64-bit. **Minecraft:** any version from Mojang's manifest, vanilla or
with Fabric, Quilt, Forge or NeoForge.

![Home screen](docs/screenshots/home.png)

## Features

### Instances
Each instance has its own folder, Minecraft version, loader, memory, Java, JVM arguments and
window size. Sort them into groups, give them a picture, duplicate them, or move them to the
recycle bin.

![Instances sorted into groups](docs/screenshots/instances.png)

An instance page has tabs for **Mods**, **Worlds** (zip backups, datapacks), **Resource packs**
and **Shaders** (switch them on or off), **Screenshots**, the game's **Servers** list,
**Settings** and the **Log**.

<p>
  <img src="docs/screenshots/mods-tab.png" width="49%" alt="Mods tab of an instance">
  <img src="docs/screenshots/instance-settings.png" width="49%" alt="Instance settings">
</p>

- **Rejoin**: an instance remembers the last server you joined.
- **Play time**: total time and a chart of the last 14 days.
- **Mod check**: before every start qlauncher warns about duplicate mods, mods for another loader
  and missing dependencies.
- **Crash helper**: after a crash the log names the mod the crash report points at.
- **World backup** before each start (off by default).

### qtiers built in
Switch qtiers on for a Fabric instance and qlauncher keeps it, Fabric API and Mod Menu in the
mods folder. While qlauncher is open it checks GitHub every 10 minutes and updates qtiers in every
instance, also when a modpack brought it or you added the jar yourself. The qtiers options can be changed in the launcher before you start the game.

**PvP setup** turns on qtiers and installs the performance mods in one click.

qclient is work in progress and switched off for now.

### Mods
Browse **Modrinth** or **CurseForge** for mods, resource packs, shaders and datapacks. Required
dependencies are installed with them. **Check updates** finds newer files for everything you
installed, and **Performance mods** adds Sodium, Lithium, FerriteCore, Entity Culling,
ImmediatelyFast and Dynamic FPS for the instance's version.

![Browsing Modrinth](docs/screenshots/mods.png)

### Modpacks
Search Modrinth or CurseForge and install a pack as a new instance. Packs update in place: your
worlds and settings stay, and so do the mods you added (Modrinth packs installed with 0.5.0 or
later).

- Import a Modrinth `.mrpack` or a CurseForge `.zip`.
- Copy instances from the **Modrinth App**, **Prism Launcher**, **MultiMC** and the
  **CurseForge app**.
- Export any instance as `.mrpack`.

![Modpacks page](docs/screenshots/modpacks.png)

### Tiers
Look up any player on **MCTiers**, **PvPTiers**, **SubTiers**, **MCPVP**, **PVPHQ**,
**TierMC** and **Minemen Club** at once, with the same colors as the qtiers mod. Add players to the **watchlist** to
see when their best tier changes.

![Tier lookup for qdran](docs/screenshots/tiers.png)

### Skins
Change the skin and cape of a Microsoft account and see them as a 3D model. The library keeps
PNG files, your current skin or any player's skin, each as Classic or Slim.

![Skin library](docs/screenshots/skins.png)

### And also
| Area | What qlauncher does |
|---|---|
| Servers | Save servers on Home, see players and ping, join with one click |
| Accounts | Microsoft sign-in in a built-in window, and offline accounts. Tokens are encrypted with Electron safeStorage |
| Java | Picks the Java each Minecraft version needs; downloads Eclipse Temurin when it is missing |
| Logs | Per-instance console with a filter; open `latest.log` or a crash report; share it through mclo.gs |
| Discord | Rich Presence (needs a Discord application ID in Settings) |
| Updates | Asks in a window to update when a new release is on GitHub |

![Settings](docs/screenshots/settings.png)

## Install
Download from the [latest release](https://github.com/Adrian1337afk/qlauncher/releases/latest):

| File | What it is |
|---|---|
| `qlauncher-<version>-setup.exe` | Installer. Updates itself. |
| `qlauncher-<version>-portable.exe` | Runs from anywhere. Tells you when a new version is out. |

The exe is not code-signed, so Windows SmartScreen shows "Unknown publisher" on first start:
choose **More info**, then **Run anyway**.

Data lives in `%APPDATA%\qlauncher`. Set `QLAUNCHER_HOME` to move it.

## Microsoft sign-in
Accounts > Sign in with Microsoft opens Microsoft's own sign-in page in a window. You type your
password there; qlauncher only stores the refresh token, encrypted with Electron safeStorage. It
uses the public client ID of the official Minecraft launcher, like many open-source launchers,
so no Azure setup is needed. If you have your own Azure app with Minecraft API access, put its
client ID in Settings to get the device code sign-in as well.

## CurseForge
CurseForge only answers launchers that send an API key. Get a free one at
[console.curseforge.com](https://console.curseforge.com/) and paste it in Settings > CurseForge.
Some authors do not allow downloads outside the CurseForge site; qlauncher lists those files with
a link so you can download them by hand.

## Build
```
npm install
npm start
```
`npm run dist` copies the newest qclient and qtiers builds from `../qclient` and `../qtiers` into
the exe, then writes an installer and a portable exe to `dist/`. Build both mods first so the exe
ships current jars.

Which client mod jar a launch uses: the override jar in Settings wins. Otherwise it is the newest
mod version among the builds in `<source>/versions/<mc>/build/libs`, the builds inside the exe
and the downloaded GitHub releases (qclient's come from the `qclient-builds` release on the qtiers
repo). The Minecraft range in each jar's `fabric.mod.json` decides which versions it covers.

## Support
If you like qlauncher, you can support its development on [GoFundMe](https://gofund.me/a3efe3c0c).

## Credits
- **Mods and packs:** the [Modrinth](https://docs.modrinth.com) and [CurseForge](https://docs.curseforge.com) APIs.
- **Tier data:** the same sources as [qtiers](https://github.com/Adrian1337afk/qtiers).
- **Ideas:** instance handling from [Prism Launcher](https://prismlauncher.org), client mods and
  quick join from Feather and NoRisk Client. qlauncher uses no code from them.

## License
MIT.
