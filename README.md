# <img src="icon.png" alt="" width="56" align="center"> BajTube

See Forsen's Twitch, BTTV and 7TV emotes in YouTube comments, and use them in your own.

Without the script, you see words. With it, you see the emotes.

| Without | With |
| --- | --- |
| ![Comments showing emote names as plain words](screenshots/comments-before.png) | ![The same comments showing emotes](screenshots/comments-after.png) |

Some real comments, seen with BajTube:

| | |
| --- | --- |
| ![A comment that is only an emote, shown larger](screenshots/example-1.png) | ![A comment ending in an emote](screenshots/example-2.png) |
| ![A longer comment ending in an emote](screenshots/example-3.png) | ![Another comment ending in an emote](screenshots/example-4.png) |

## Why I made this

I got tired of watching Forsen VODs and Bugnio's videos, seeing people use his emotes in the comments, and only seeing plain text. I hated not being able to see them, so I got Claude and made this. PagMan

It's for us bajs who are mainly YouTube frogs. The emote picker is there so you use more emotes too. The more bajs who have the script, the more emotes in the comments, and the better it gets for everyone.

So please share it with every baj you know. Let's fill the comments on Forsen videos with emotes.

Live chat isn't supported, because it's cringe and nobody watches YouTube streams.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. **Chrome, Edge, Brave and Opera:** open the browser's extensions page, click **Details** on Tampermonkey and turn on **Allow User Scripts**. If you don't see that option, turn on **Developer mode** on the extensions page instead. Scripts won't run without this.
3. **[Click here to install the script](https://github.com/beemilkz/BajTube/raw/main/BajTube.user.js)**, then press **Install** in the Tampermonkey tab that opens.
4. Refresh YouTube.

Tampermonkey checks for new versions by itself, so you only do this once.

<details>
<summary>The install link doesn't open Tampermonkey</summary>

Open [BajTube.user.js](BajTube.user.js) and copy all of it. In Tampermonkey, choose **Create a new script**, replace everything in the editor with what you copied, and press **Ctrl+S**.

</details>

## What it does

### Shows emotes on YouTube

Emotes appear in comments, replies and Shorts comments, and in the title and description of the video you're watching. Animated emotes are animated, and hovering over one shows its name.

![A video title with emotes](screenshots/title.png)

Punctuation is fine, so `forsenE!` and `(forsenE)` both work. Comments with only emotes show them bigger.

### Emote picker

Click the **forsenE button** next to YouTube's smiley to open it. Search or scroll, then click an emote to add it to your comment.

![Opening the picker, clicking forsenE, searching for gachiBASS and adding it to the favorites](screenshots/picker.gif)

An emote that is in several sets is only listed once, in the first set you have turned on.

**Favorites:** hold **Ctrl** and right-click an emote to pin it to the top of the picker. Do the same again to remove it.

**Recently used:** the emotes you used last come right after your favorites. Right-click one to remove it, or press **Clear** to remove them all.

### Tab autocomplete

Type the start of an emote and press **Tab**.

![Typing forsenL and pressing Tab to go through the matches](screenshots/autocomplete.gif)

| Key | What it does |
| --- | --- |
| Tab | Next match |
| Shift+Tab | Previous match |
| Esc | Go back to what you typed |

### Live preview

Emote names turn purple while you type, and a box underneath shows how the comment will look.

![Emotes turning purple and showing in the preview while typing](screenshots/live-preview.gif)

### Settings

Click the **cog** in the picker to turn features on or off, or to hide emote sets you don't use. Hidden sets leave the picker and autocomplete, but you still see those emotes in other people's comments.

![The settings](screenshots/settings.png)

## Good to know

- **Only people with the script see the emotes.** YouTube comments are plain text, so everyone else sees the word `forsenE`.
- **Capitals matter.** `forsenE` works, `forsene` doesn't.
- **Some emotes are normal words**, like `Clap` or `Stare`. To stop one from showing, add it to `IGNORED_CODES` near the top of the script. An update resets that list.
- **It's tested in Chrome & Brave on desktop.** Other browsers may work, but haven't been tested.

## Something not working?

- **No emotes at all:** check step 2 of the install, then refresh YouTube.
- **Still nothing:** press F12, open **Console** and look for `[BajTube]`. It says how many emotes loaded and which emote site failed, if any.
- **A new emote is missing:** the emote list refreshes once a day.
- **Found a bug?** [Open an issue](https://github.com/beemilkz/BajTube/issues) with a link to the video and your browser.

## Privacy

The script collects nothing and needs no account or API key. It downloads emote lists from 7TV, BTTV and `emotes.adamcy.pl`, and the images from 7TV, BTTV and Twitch. Your settings and recent emotes stay in Tampermonkey.

## Credits

Made with [Claude](https://claude.com/claude-code).

Emotes belong to their creators and come from Twitch, [BetterTTV](https://betterttv.com/users/2cR51FYDWrqpwaWJK/forsen) and [7TV](https://7tv.app/emote-sets/01HQEH68BR0007V5J7WCNKKMMA). This is a fan project, not made or endorsed by Forsen, Twitch, YouTube, BetterTTV or 7TV.
