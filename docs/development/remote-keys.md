# Remote keys

<!-- Made by scripts/gen-remote-keys-doc.js from server/lib/remotekeys.js; edit those, not this page. -->

Developer reference for the keys on the Remote tab: where each key is available, and how it maps through LG's layers on the TV.

## Key availability

The **Remotes** column lists entries in the [remote catalogue](remotes.md) known to have each key; "–" means it has not been recorded on a listed remote yet, not that it does not exist.

| Remote tab key | webOS 4–10 | webOS 11 | Home Assistant | Remotes |
| :------------- | :--------- | :------- | :------------- | :------ |
| Netflix | yes | yes | yes | MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Prime Video | yes | yes | yes | MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Disney+ | yes | yes | yes | MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N |
| LG Channels | yes | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23 |
| TV (LG Channels) | yes | yes | – | – |
| Rakuten TV | yes | yes | yes | MR26GADE, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N |
| Movies | yes | yes | yes | MR20, MR19 |
| Hulu | yes | yes | – | – |
| BBC iPlayer | yes | yes | – | – |
| Freeview Play | yes | yes | – | – |
| Sling TV | yes | yes | yes | MR25GA |
| Globoplay | yes | yes | – | MR26GABR |
| Shahid | yes | yes | – | – |
| Ivi | yes | yes | – | MR26GA |
| Okko | yes | yes | – | MR26GA |
| Kinopoisk | yes | yes | – | – |
| LG Shop | yes | yes | – | MR26GA |
| Stan | – | yes | – | MR26GC |
| YouTube | – | yes | – | MR26GABR, MR26GADE, MR26GC, MR26GCPL |
| VK Video | – | yes | – | MR26GA |
| Premier | – | yes | – | MR26GA |
| Alexa | yes | yes | yes | MR25GA, MR24N, MR23, MR22N, MR21N |
| Google Assistant | yes | yes | yes | MR22N, MR21N |
| Yandex Alice | yes | yes | – | – |
| Microphone | yes | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Apps | yes | yes | – | – |
| Home Hub | yes (key table checked) | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA |
| ? button | yes | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA |
| 123 button | yes (incl. webOS 4) | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Text | yes (incl. webOS 4) | yes | – | MR18 |
| T.Opt | yes (incl. webOS 4) | yes | – | MR18 |
| Live Zoom | yes (incl. webOS 4) | yes | – | MR18 |
| STB Power | MR18 on webOS 4 without a set-top box | – | – | MR18 |
| AD | yes (incl. webOS 4) | yes | – | – |
| List / Guide | yes (incl. webOS 4) | yes | – | MR18 |
| Minus / List | yes (incl. webOS 4) | yes | – | – |
| 1 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 2 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 3 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 4 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 5 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 6 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 7 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 8 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 9 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| 0 | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Channel up | yes (incl. webOS 4) | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Channel down | yes (incl. webOS 4) | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Previous channel | yes (incl. webOS 4) | yes | – | – |
| Recent | yes | – | – | – |
| Guide | yes | yes | yes | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Input | yes | yes | – | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Settings | yes | yes | – | MR26GA, MR26GABR, MR26GADE, MR26GC, MR26GCPL, MR25GA, MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| TV | yes | yes | – | – |
| Search | yes | yes | – | – |
| Info | yes | yes | – | – |
| Help | yes | yes | – | – |
| Red | yes | yes | yes | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Green | yes | yes | yes | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Yellow | yes | yes | yes | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| Blue | yes | yes | yes | MR24N, MR23, MR22N, MR21N, MR20, MR19, MR18 |
| F1 | yes | yes | – | – |
| F2 | yes | yes | – | – |
| F3 | yes | yes | – | – |
| F4 | yes | yes | – | – |
| F5 | yes | yes | – | – |
| F6 | yes | yes | – | – |
| F7 | yes | yes | – | – |
| F8 | yes | yes | – | – |
| F9 | yes | yes | – | – |
| F10 | yes | yes | – | – |
| F11 | yes | yes | – | – |
| F12 | yes | yes | – | – |

## Technical reference

### The layers

1. **The button** on the remote.
2. **Linux input**: the code a reader of `/dev/input/event*` sees. It is LG's code minus 8.
3. **LG's key table**, `/usr/share/X11/xkb/keycodes/lg`: the button's name, LG's code and the Qt key it becomes.
   The same Qt key can stand for different buttons on different firmware; keys marked `keyTable` in `server/lib/remotekeys.js` are only offered where the key table agrees.
4. **The key filters**: on webOS 10 and earlier, surface-manager's JavaScript filters match the Qt key (or the WebOS plugin symbol for channel keys on webOS 4). Glasshouse's
   filter sits first in the chain, so a key set on the Remote tab never reaches LG's.
5. **webOS 11**: Weston's native key filter plugin (`com.webos.surfacemanager.keyFiltersCpp`, `lib/nativekeyfilter`, `bin/libglasshouse-keys.so`).
6. **lginput2's log**: the `button_type` of each press in `/var/log/messages` (`NL_BUTTON_CLICK`).
7. **The dashboard**: the key id in `KEYS` (`server/lib/remotekeys.js`).
8. **Home Assistant**: a Remote Button event for each press, where supported.

LG's codes and Qt keys below are as read on an OLED48C56LB (webOS 10.3.0). "–" is not known, or does not apply.

| Key id | LG button | LG code (Linux) | Qt key | Logged as | webOS 11 mechanism |
| :----- | :-------- | --------------: | :----- | :-------- | :----------------- |
| `netflix` | `IR_KEY_NETFLIX` | 1045 (1037) | `Key_webOS_Netflix` | `KEY_NETFLIX` | native key filter (`lib/nativekeyfilter`, code 1037) |
| `amazon` | `IR_KEY_AMAZON` | 1046 (1038) | `Key_webOS_Amazon` | `KEY_AMAZON` | native key filter (`lib/nativekeyfilter`, code 1038) |
| `disneyplus` | `IR_KEY_DISNEYPLUS` | 1050 (1042) | `Key_webOS_Disneyplus` | `KEY_DISNEY` | native key filter (`lib/nativekeyfilter`, code 1042) |
| `lgchannels` | `IR_KEY_LGCHANNELS` | 1051 (1043) | `Key_webOS_LGChannels` | `KEY_LGCHANNELS` | native key filter (`lib/nativekeyfilter`, code 1043) |
| `new` | `IR_KEY_NEW` | 1124 (1116) | `Key_webOS_New` | – | native key filter (`lib/nativekeyfilter`, code 1116) |
| `rakutentv` | `IR_KEY_RAKUTENTV` | 1052 (1044) | `Key_webOS_RakutenTV` | `KEY_RAKUTEN` | native key filter (`lib/nativekeyfilter`, code 1044) |
| `movies` | `IR_KEY_USP` | 1091 (1083) | `Key_webOS_USP` | – | native key filter (`lib/nativekeyfilter`, code 1083) |
| `hulu` | `IR_KEY_HULU` | 1103 (1095) | `Key_webOS_Hulu` | – | native key filter (`lib/nativekeyfilter`, code 1095) |
| `iplayer` | `IR_KEY_IPLAYER` | 1138 (1130) | `Key_webOS_IPlayer` | – | native key filter (`lib/nativekeyfilter`, code 1130) |
| `freeviewplay` | `IR_KEY_FREEVIEWPLAY` | 1107 (1099) | `Key_webOS_FreeviewPlay` | – | native key filter (`lib/nativekeyfilter`, code 1099) |
| `slingtv` | `IR_KEY_SLINGTV` | 1115 (1107) | `Key_webOS_SlingTV` | – | native key filter (`lib/nativekeyfilter`, code 1107) |
| `globoplay` | `IR_KEY_GLOBOPLAY` | 1053 (1045) | `Key_webOS_Globoplay` | – | native key filter (`lib/nativekeyfilter`, code 1045) |
| `shahid` | `IR_KEY_SHAHID` | 1100 (1092) | `Key_webOS_Shahid` | – | native key filter (`lib/nativekeyfilter`, code 1092) |
| `ivi` | `IR_KEY_IVI` | 1047 (1039) | `Key_webOS_IVI` | – | native key filter (`lib/nativekeyfilter`, code 1039) |
| `okko` | `IR_KEY_OKKO` | 1055 (1047) | `Key_webOS_Okko` | – | native key filter (`lib/nativekeyfilter`, code 1047) |
| `kinopoisk` | `IR_KEY_KINOPOISK` | 1096 (1088) | `Key_webOS_Kinopoisk` | – | native key filter (`lib/nativekeyfilter`, code 1088) |
| `shop` | `IR_KEY_SHOP` | 1120 (1112) | `Key_webOS_Shop` | – | native key filter (`lib/nativekeyfilter`, code 1112) |
| `stan` | – | – | – | – | native key filter (`lib/nativekeyfilter`, code 1111) |
| `youtube` | – | – | – | `KEY_YOUTUBE` | native key filter (`lib/nativekeyfilter`, code 1137) |
| `vkvideo` | – | – | – | – | native key filter (`lib/nativekeyfilter`, code 1125) |
| `premier` | – | – | – | – | native key filter (`lib/nativekeyfilter`, code 1126) |
| `alexa` | `IR_KEY_ALEXA` | 1094 (1086) | `Key_webOS_ALEXA` | `KEY_ALEXAVOICE` | native key filter (`lib/nativekeyfilter`, code 1086) |
| `googleassistant` | `IR_KEY_GOOGLEVOICE` | 1125 (1117) | `Key_webOS_GoogleVoice` | – | native key filter (`lib/nativekeyfilter`, code 1117) |
| `yandex` | `IR_KEY_YANDEX` | 1122 (1114) | `Key_webOS_Yandex` | – | native key filter (`lib/nativekeyfilter`, code 1114) |
| `voice` | `RF_KEY_VOICE` | 436 (428) | `Key_webOS_Voice` | `KEY_VOICE` | native key filter (`lib/nativekeyfilter`, code 428) |
| `apps` | `IR_KEY_APPS` | 1106 (1098) | `Key_webOS_Apps` | – | native key filter (`lib/nativekeyfilter`, code 1098) |
| `homehub` | `IR_KEY_INPUT_HUB` | 1031 (1023) | `Key_Video` | `KEY_HOMEDASHBOARD` | native key filter (`lib/nativekeyfilter`, code 1023) |
| `multikey` | `IR_KEY_MULTIKEY` | 1132 (1124) | `Key_webOS_Multikey` | `KEY_MULTIKEY` | native key filter (`lib/nativekeyfilter`, code 1124) |
| `screenremote` | `IR_KEY_SCREEN_REMOTE` | 1002 (994) | `Key_webOS_ScreenRemote` | `KEY_SCREEN_REMOTE` | native key filter (`lib/nativekeyfilter`, code 994) |
| `teletext` | `IR_KEY_TELETEXT` | 787 (779) | `Key_webOS_Teletext` | – | native key filter (`lib/nativekeyfilter`, code 779) |
| `textoption` | `IR_KEY_TEXTOPTION` | 788 (780) | `Key_webOS_TextOption` | – | native key filter (`lib/nativekeyfilter`, code 780) |
| `livezoom` | `IR_KEY_LIVE_ZOOM` | 1035 (1027) | `Key_webOS_LiveZoom` | – | native key filter (`lib/nativekeyfilter`, code 1027) |
| `stb` | – | – | – | `KEY_STB_POWER` | – |
| `ad` | `IR_KEY_AD` | 837 (829) | `Key_webOS_AudioDescription` | – | native key filter (`lib/nativekeyfilter`, code 829) |
| `programlist` | `IR_KEY_PRLIST` | 795 (787) | `Key_webOS_ProgramList` | – | native key filter (`lib/nativekeyfilter`, code 787) |
| `dash` | `IR_KEY_DASH` | 779 (771) | `Key_webOS_ChannelDash` | – | native key filter (`lib/nativekeyfilter`, code 771) |
| `num1` | – | – | `Key_1` | – | native key filter (`lib/nativekeyfilter`, code 2) |
| `num2` | – | – | `Key_2` | – | native key filter (`lib/nativekeyfilter`, code 3) |
| `num3` | – | – | `Key_3` | – | native key filter (`lib/nativekeyfilter`, code 4) |
| `num4` | – | – | `Key_4` | – | native key filter (`lib/nativekeyfilter`, code 5) |
| `num5` | – | – | `Key_5` | – | native key filter (`lib/nativekeyfilter`, code 6) |
| `num6` | – | – | `Key_6` | – | native key filter (`lib/nativekeyfilter`, code 7) |
| `num7` | – | – | `Key_7` | – | native key filter (`lib/nativekeyfilter`, code 8) |
| `num8` | – | – | `Key_8` | – | native key filter (`lib/nativekeyfilter`, code 9) |
| `num9` | – | – | `Key_9` | – | native key filter (`lib/nativekeyfilter`, code 10) |
| `num0` | – | – | `Key_0` | – | native key filter (`lib/nativekeyfilter`, code 11) |
| `channelup` | `IR_KEY_CH_UP` | 410 (402) | `Key_webOS_ChannelUp` | `KEY_CHANNELUP` | native key filter (`lib/nativekeyfilter`, code 402) |
| `channeldown` | `IR_KEY_CH_DOWN` | 411 (403) | `Key_webOS_ChannelDown` | `KEY_CHANNELDOWN` | native key filter (`lib/nativekeyfilter`, code 403) |
| `previouschannel` | `IR_KEY_FLASHBACK` | 780 (772) | `Key_webOS_ChannelBack` | – | native key filter (`lib/nativekeyfilter`, code 772) |
| `recent` | – | – | `Key_webOS_Recent` | – | – |
| `guide` | `IR_KEY_GUIDE` | 370 (362) | `Key_webOS_TVGuide` | `KEY_GUIDE` | native key filter (`lib/nativekeyfilter`, code 362) |
| `input` | `IR_KEY_TV_VIDEO` | 249 (241) | `Key_webOS_InputSource` | – | native key filter (`lib/nativekeyfilter`, code 241) |
| `settings` | `IR_KEY_MENU` | 147 (139) | `Key_webOS_Settings` | – | native key filter (`lib/nativekeyfilter`, code 139) |
| `livetv` | `IR_KEY_TV` | 385 (377) | `Key_webOS_InputTV` | – | native key filter (`lib/nativekeyfilter`, code 377) |
| `search` | `IR_KEY_SEARCH` | 225 (217) | `Key_Search` | – | native key filter (`lib/nativekeyfilter`, code 217) |
| `info` | `IR_KEY_INFO` | 366 (358) | `Key_webOS_Info` | – | native key filter (`lib/nativekeyfilter`, code 358) |
| `help` | `IR_KEY_EMANUAL` | 942 (934) | `Key_Help` | – | native key filter (`lib/nativekeyfilter`, code 934) |
| `red` | `IR_KEY_RED` | 406 (398) | `Key_webOS_Red` | – | native key filter (`lib/nativekeyfilter`, code 398) |
| `green` | `IR_KEY_GREEN` | 407 (399) | `Key_webOS_Green` | – | native key filter (`lib/nativekeyfilter`, code 399) |
| `yellow` | `IR_KEY_YELLOW` | 408 (400) | `Key_webOS_Yellow` | – | native key filter (`lib/nativekeyfilter`, code 400) |
| `blue` | `IR_KEY_BLUE` | 409 (401) | `Key_webOS_Blue` | – | native key filter (`lib/nativekeyfilter`, code 401) |
| `kbdF1` | – | – | `Key_F1` | – | native key filter (`lib/nativekeyfilter`, code 59) |
| `kbdF2` | – | – | `Key_F2` | – | native key filter (`lib/nativekeyfilter`, code 60) |
| `kbdF3` | – | – | `Key_F3` | – | native key filter (`lib/nativekeyfilter`, code 61) |
| `kbdF4` | – | – | `Key_F4` | – | native key filter (`lib/nativekeyfilter`, code 62) |
| `kbdF5` | – | – | `Key_F5` | – | native key filter (`lib/nativekeyfilter`, code 63) |
| `kbdF6` | – | – | `Key_F6` | – | native key filter (`lib/nativekeyfilter`, code 64) |
| `kbdF7` | – | – | `Key_F7` | – | native key filter (`lib/nativekeyfilter`, code 65) |
| `kbdF8` | – | – | `Key_F8` | – | native key filter (`lib/nativekeyfilter`, code 66) |
| `kbdF9` | – | – | `Key_F9` | – | native key filter (`lib/nativekeyfilter`, code 67) |
| `kbdF10` | – | – | `Key_F10` | – | native key filter (`lib/nativekeyfilter`, code 68) |
| `kbdF11` | – | – | `Key_F11` | – | native key filter (`lib/nativekeyfilter`, code 87) |
| `kbdF12` | – | – | `Key_F12` | – | native key filter (`lib/nativekeyfilter`, code 88) |

## Reading keys on a rooted TV

To add a key to `KEYS` in `server/lib/remotekeys.js` or fill in an entry in `server/lib/remotes.json`:

* **Key table (`lg`):** `grep '<IR_KEY_NETFLIX>' /usr/share/X11/xkb/keycodes/lg` (the test checks each `lg` entry against the key table fixture, so a key table from another firmware goes in `test/fixtures/`).
* **Button presses (`log` and `remote_type`):** `ssh` into the TV, run `tail -f /var/log/messages`, press each button, and read `remote_type` and `button_type` on the `NL_BUTTON_CLICK` lines. See [TV-RESEARCH.md](TV-RESEARCH.md) for worked examples.
* **Regenerate this page:** run `node scripts/gen-remote-keys-doc.js` after updating `KEYS` in `server/lib/remotekeys.js`.
