# Anyone TV

**Unofficial One TV player for LG webOS TVs.**

If you have a One TV subscription (One Magyarország, Hungary), Anyone TV lets you watch your channels
directly on your LG TV, without a set-top box or phone. It is a hobby project, not affiliated with
One Magyarország Zrt. Please read the [Disclaimer](DISCLAIMER.md) before using it.

*Magyarul: [LEIRAS.md](LEIRAS.md)*

![Channel list](docs/images/channels.png)

## Features

- Live TV on all channels of your subscription, with channel logos and programme information (now / next, description)
- TV guide, 7 days back and 10 days ahead: starts a running programme live, or a past one from the beginning
- Optional: opens the last watched channel full screen at start (Settings, off by default)
- Catch-up and seeking where One TV allows it (about 7 days back), with the timeline or the ⏪ / ⏩ keys
- If One TV briefly refuses new streams after many channel changes, the app says why, counts down and tries again by itself
- Favourites, category filter, profile selection ("Who's watching?") and a PIN-protected Kids profile
- Channel switching with CH+ / CH−, number keys or a side channel list (◀); small preview while browsing
- Hungarian subtitles on/off, adjustable subtitle size and background
- Gear menu in the player: quality for the current channel (Automatic, or one of its real resolutions), subtitles and audio track
- Video is always pre-buffered, so short network dips do not stall playback
- Hungarian and English user interface
- LG Magic Remote support (pointer, scroll wheel)
- Automatic reconnect when the stream or the network drops

| Player | Side channel list | Settings |
|---|---|---|
| ![Player](docs/images/player.png) | ![Side list](docs/images/side-list.png) | ![Settings](docs/images/settings.png) |

*The video area is black or grey in the screenshots on purpose: the streams are DRM-protected, so they do not appear in screen captures.*

## Requirements

- LG TV (webOS 22 or newer)
- Your own valid One TV subscription (e-mail address and password)
- A computer (Windows, macOS or Linux) on the same network as the TV, for the installation

## Installation

The app is not in the LG Content Store, so it is installed as a developer app from an `.ipk` file.

### 1. Enable Developer Mode on the TV

*Skip this step if your TV is rooted and has the Homebrew Channel.*

1. On your computer, create a free account on the [LG webOS TV Developer site](https://webostv.developer.lge.com/)
   (**Sign in → Create account**) and confirm your e-mail.
2. On the TV, open the LG Content Store, search for **Developer Mode** and install it.
3. Start the **Developer Mode** app, sign in with your developer account and switch **Dev Mode Status** on.
   The TV restarts.
4. Open the Developer Mode app again and switch the **Key Server** on. Note the TV's **IP address** and the
   6-character **passphrase** shown on the screen.

### 2. Install webOS Dev Manager on your computer

Download it from the [webOS Dev Manager releases page](https://github.com/webosbrew/dev-manager-desktop/releases)
and install it.

### 3. Connect to the TV

1. In Dev Manager, click **Add device**.
2. Enter the TV's IP address, choose **Developer Mode** (or **Rooted** for a rooted TV)
   and type the passphrase from the Developer Mode app.
3. The TV appears in the device list.

### 4. Install the app

1. Download the `AnyoneTV_<version>.ipk` file.
2. In Dev Manager, open the **Apps** tab and click **Install** (or drag the `.ipk` file onto the window).
3. Anyone TV now appears among the apps on your TV.

### 5. First start

Start **Anyone TV** on the TV, choose your language with the flags at the bottom, and sign in with your
One TV e-mail address and password. Your login details are stored only on your TV.

![Login](docs/images/login.png)

### Keeping Developer Mode active

In Developer Mode the TV keeps developer apps only for a limited time. Open the Developer Mode app now and then
and press **Extend** next to *Remain Session*, otherwise the app is removed when the session expires.
The Key Server switches off after every restart; you only need it to install or update the app.
Rooted TVs (Homebrew Channel) have no such limit.

## Using the app

| Key | Channel list | While watching |
|---|---|---|
| ▲ / ▼ | Select channel | Show controls |
| OK | Watch | Show controls |
| ◀ | Favourite on/off (♡) | Side channel list |
| ▶ | Programme details | Show controls |
| 0–9 | Jump to channel number | Jump to channel number |
| ▶❚❚ | – | Pause / play |
| ⏪ / ⏩ | – | Seek back / forward |
| CH+ / CH− | – | Next / previous channel |
| Back | Up to the tabs, then the Exit button (OK there closes the app) | Back to the list |
| Yellow | All channels / favourites | |

In the controls, press ▲ to reach the timeline, then ◀ / ▶ to seek (on channels with catch-up); ⏪ / ⏩ do the same
directly. Within the last minute the jump is instant, further back the programme is loaded from the start.
**LIVE ▸▸** jumps back to the live broadcast.

The **TV guide** opens from the tab row, or with the Guide or green key of the remote; pressing Guide again closes it:

| Key | TV guide |
|---|---|
| ◀ / ▶ | Previous / next programme |
| ▲ / ▼, CH+ / CH− | Channel, or a page of channels |
| OK | Running: watch live · replayable (↺): from the start · later: description |
| ⏪ / ⏩ | Previous / next day |
| 0–9 | Jump to channel number |
| Green / yellow | Back to now / favourites only |
| Back | Up to the days, then close; while watching, back to the guide |

![TV guide](docs/images/guide.png)

At the right end of the tab row:

- the **profile button** (picture and name of the active profile) opens the "Who's watching?" screen: choose a profile
  with ◀ / ▶ and press OK to switch; ▼ reaches **Sign out**, under it you see which account is signed in;
  Back returns to the list
- the **gear** opens the **Settings** (language, quality for all channels: Automatic / Best / Good / Low, subtitle size
  and background, full screen at start, Kids profile PIN)
- the **Exit** button (red when selected) closes the app

![Who's watching?](docs/images/profiles.png)

## Kids profile

The profile picker ("Who's watching?") has a **Kids** profile that exists only on your TV; your One TV account
is not changed. The first time you open it, you choose a 4-digit PIN.

- One simple list with only the channels of One TV's *Gyerekműsorok* (children's programmes) category: no
  category selector and no favourites. Number keys, CH+ / CH− and the side list reach only these channels.
- Programmes rated 12+ are blocked: they cannot be started or watched back, and if one begins, playback stops
  and the app returns to the channel list. Programmes without an age rating are allowed.
- Leaving the profile (profile switch, sign out) asks for the PIN. If the app is closed in the Kids profile,
  it starts there again.
- Forgot the PIN? Press ▲ on the PIN screen and enter your One TV password. The PIN is cleared and you choose
  a new one the next time. From any other profile you can also reset it in **Settings → Kids profile PIN**.
- A profile marked as a child profile in your One TV account works the same way.

![Kids profile](docs/images/kids.png)

## Building from source

Requirements: Node.js 18+ and the webOS CLI (`npm install -g @webos-tools/cli`).

    bash scripts/build-tv.sh --package     # dist/AnyoneTV_<version>.ipk (shareable, no personal data)
    bash scripts/build-tv.sh <device>      # build, install and start on a TV added with ares-setup-device

`--my` additionally puts the device ID from `.onetv-session.json` into the package (`AnyoneTV_<version>_my.ipk`),
so your own TV does not take a new device slot on your One TV account. Never share such a package.

The CDN sends an incomplete certificate chain; the missing public intermediate certificate is in `certs/`
(refresh it with `bash scripts/fetch-intermediate.sh <host>` if needed).

Project layout:

- `webos/app/` – the TV app (UI; Shaka Player 5.3.8, Apache-2.0, in `lib/`; translations in `i18n.js`)
- `webos/service/` – webOS JS service; runs `core.cjs` (One TV API, programme guide, Widevine licensing,
  media proxy) on 127.0.0.1:47800 on the TV
- `webos/brand/anyone/` – logos
- `scripts/` – build scripts

## Disclaimer

Unofficial, non-commercial hobby project, not affiliated with One Magyarország Zrt., LG or any broadcaster.
It only works with your own valid subscription, does not circumvent DRM and does not record or redistribute
content. See [DISCLAIMER.md](DISCLAIMER.md).

## License

[MIT](LICENSE). Shaka Player (`webos/app/lib`) is under the Apache License 2.0.
