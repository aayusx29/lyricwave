<div align="center">

# ♪ LyricWave

**Animated, time-synced song lyrics that float across your screen on YouTube — colored and styled to match the video.**

![Manifest V3](https://img.shields.io/badge/Manifest-V3-8b7bff)
![Works in](https://img.shields.io/badge/Brave%20%7C%20Chrome%20%7C%20Edge-Chromium-ff5fa2)
![License](https://img.shields.io/badge/license-MIT-43d17a)

<img src="docs/screenshots/style-neon.png" alt="LyricWave showing glowing neon lyrics over a synthwave music video" width="860">

<sub>Demo footage and original placeholder lyrics, used so the screenshots contain no copyrighted material.</sub>

</div>

---

## Features

- **Lyrics all over the screen.** Each line appears at a fresh spot, and every word lights up as it is sung (karaoke style).
- **Matches the video.** The extension samples the video's colors several times a second. Text glow follows the dominant hues, and it picks a style automatically: Neon, Pop, Dreamy or Cinematic. Sudden changes in the picture make the current line pulse.
- **Time-synced.** Lyrics come from [LRCLIB](https://lrclib.net), a free, open lyrics database. Songs that only have plain lyrics get approximate timing.
- **Careful matching.** Strict title, artist and duration checks mean you get no lyrics rather than the wrong song's lyrics. Non-music videos (podcasts, tutorials, long mixes, and so on) are skipped.
- **Your colors.** Keep the automatic video-matched colors, or pick any text color.
- **YouTube only.** The content script runs on `youtube.com` and nowhere else, and it hides itself during ads.
- **Controls you'd expect.** On/off switch, whole-screen or video-only mode, text size, a ±0.5 s timing nudge, manual search, and the `Alt+Shift+L` shortcut.

## Screenshots

### Auto styles

The default **Auto** mode chooses a style from the video's brightness, color and motion. You can also force one in the popup.

| Neon | Pop |
|:---:|:---:|
| <img src="docs/screenshots/style-neon.png" alt="Neon style" width="420"> | <img src="docs/screenshots/style-pop.png" alt="Pop style" width="420"> |
| Dark, colorful videos | Bright, colorful or fast videos |

| Dreamy | Cinematic |
|:---:|:---:|
| <img src="docs/screenshots/style-dreamy.png" alt="Dreamy style" width="420"> | <img src="docs/screenshots/style-cinematic.png" alt="Cinematic style" width="420"> |
| Soft, bright videos | Dark, muted, moody videos |

### Custom text color and popup

| Custom color (yellow, Pop style) | Popup |
|:---:|:---:|
| <img src="docs/screenshots/custom-color.png" alt="Custom yellow text color" width="560"> | <img src="docs/screenshots/popup.png" alt="LyricWave popup with style, color, size and timing controls" width="230"> |

## Installation

LyricWave is not on a store yet, so you load it as an unpacked extension. This works in **Brave, Chrome, Edge** and other Chromium browsers (a recent version is needed, as the styling uses `color-mix()`).

1. **Get the code.** Download this repository as a ZIP and unzip it, or run:
   ```bash
   git clone https://github.com/<your-username>/LyricWave.git
   ```
2. Open the extensions page:
   - Brave: `brave://extensions`
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder that **directly contains `manifest.json`**.
5. Open any song on YouTube. If the tab was already open, refresh it once.

> **Tip:** Keep the folder where it is. Browsers load unpacked extensions from that location, so deleting or moving it disables the extension.

To update, pull or re-download the code and press the reload icon on the extension's card.

## Usage

Open the popup from the toolbar icon (pin it from the puzzle-piece menu).

| Control | What it does |
|---|---|
| **On/off switch** | Shows or hides lyrics. Same as `Alt+Shift+L`. |
| **Show lyrics** | *All over the screen* covers the whole browser window. *Only on the video* keeps lyrics inside the player. |
| **Style** | *Auto* follows the video. Or force Neon, Pop, Dreamy or Cinematic. |
| **Text color** | *Auto* follows the video. *Custom* uses the color box or one of the quick swatches. |
| **Text size** | Scales the lyrics from 0.6× to 1.8×. |
| **Timing** | Shifts lyrics ±0.5 s per click if they run early or late. It resets on each new video. |
| **Search manually** | Type `Artist - Song title` to look up lyrics yourself when the automatic match is wrong or missing. |

You can change the shortcut at `chrome://extensions/shortcuts` (or `brave://extensions/shortcuts`).

## How it works

1. **Detect the song.** The content script reads the video title and channel and cleans the title by removing things like "(Official Video)", "Lyrics", "ft. …" and hashtags.
2. **Find lyrics.** The background service worker queries the LRCLIB search API with several variations of artist and title, then scores every result:
   - at least 80% of the result's title words must appear in the video title,
   - the artist must match, unless the title is an exact, distinctive match,
   - the lyrics' duration must be within 30 s of the video's length, and
   - lyrics without timing are accepted only with a tight duration match.

   If nothing passes, no lyrics are shown.
3. **Animate.** Each line is placed at a random, non-overlapping position and kept fully on screen. Words light up across the line's duration.
4. **Match the theme.** A small off-screen canvas samples the playing video to get the dominant hue, a second accent hue, brightness, saturation and motion. These drive the CSS variables that color the text and choose the style.

## Privacy

- LyricWave sends **only a search query** (the cleaned song title and artist guessed from the video) to `lrclib.net`. It does not send your browsing history, account information or the page URL.
- It has no analytics, no tracking and no remote code.
- Your settings are stored with `chrome.storage.sync` (your browser may sync them across your own devices).
- Permissions: `storage` (settings), `activeTab` and the `youtube.com` content script (to show lyrics and talk to the popup), and host access to `lrclib.net` (to fetch lyrics).

## Limitations

- Lyrics are only shown if LRCLIB has the song. New, regional or remixed tracks may be missing. Use manual search as a fallback.
- Matching is deliberately strict. Rarely, a correct song is skipped because its video title looks very different from the database entry.
- Videos that aren't songs, and anything over 14 minutes or under 45 seconds, are skipped.
- *All over the screen* mode draws over the whole page, not only the player.
- YouTube Shorts support is experimental.
- Colors are sampled from the video frame. If the browser blocks canvas access for a particular stream, the default palette is used.

## Project structure

```
LyricWave/
├── manifest.json     # Manifest V3 configuration
├── background.js     # Service worker: LRCLIB search and match scoring
├── content.js        # YouTube page logic: song detection, lyrics, theme sampling, animation
├── content.css       # Overlay styles and the four visual styles
├── popup.html        # Toolbar popup
├── popup.css
├── popup.js
├── icons/            # 16, 32, 48 and 128 px icons
└── docs/screenshots/ # Images used in this README
```

## Development

There is no build step, because it is plain JavaScript, HTML and CSS.

1. Edit the files.
2. Go to your browser's extensions page and click the reload icon on LyricWave.
3. Refresh the YouTube tab.

To publish to the Chrome Web Store later, zip the **contents** of the folder (leave out `docs/`, `README.md` and `.git`) so that `manifest.json` is at the top level of the zip.

## Contributing

Issues and pull requests are welcome. Good first ideas: better title cleaning for more languages, additional lyric sources as a fallback, more styles, and Shorts improvements.

## Credits

- Lyrics data: [LRCLIB](https://lrclib.net), a free and open lyrics API. Please be considerate with request volume.
- Demo screenshots use an original synthwave scene and placeholder lyrics.

## Disclaimer

LyricWave is an independent project and is not affiliated with or endorsed by YouTube, Google or LRCLIB. Lyrics belong to their respective rights holders and are provided by third parties through LRCLIB.

## License

[MIT](LICENSE)
