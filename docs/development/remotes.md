# Remotes

<!-- Made by scripts/gen-remotes-doc.py from server/lib/remotes.json: edit that file, then run the script. -->

The LG remotes Glasshouse knows, with the Remote tab keys each is known to have. A remote not listed here, or a list with a button missing, is fine to add: see [Adding a remote](#adding-a-remote).

| Remote | Year | Reported by the TV as | Keys known | List complete |
| :----- | :--- | :-------------------- | ---------: | :------------ |
| [Magic Remote MR26GA (Russia)](#mr26ga) | not known | `LGE MR26GA` | 15 | yes |
| [Magic Remote MR26GA (Brazil)](#mr26gabr) | not known | `LGE MR26GA` | 15 | yes |
| [Magic Remote MR26GA (Germany/EU)](#mr26gade) | not known | `LGE MR26GA` | 15 | yes |
| [Magic Remote MR26GA (Czechia)](#mr26gacz) | not known | `LGE MR26GA` | 15 | yes |
| [Magic Remote MR26GC](#mr26gc) | not known | `LGE MR26GC` | 15 | yes |
| [Magic Remote MR25GA](#mr25ga) | not known | `LGE MR25GA` | 16 | yes |
| [Magic Remote MR24N](#mr24n) | not known | `LGE MR24N` | 17 | yes |
| [Magic Remote MR23](#mr23) | not known | `LGE MR23` | 17 | yes |
| [Magic Remote MR22N](#mr22n) | not known | `LGE MR22N` | 16 | yes |
| [Magic Remote MR21N](#mr21n) | not known | `LGE MR21N` | 16 | yes |
| [Magic Remote MR20](#mr20) | not known | `LGE MR20` | 13 | yes |
| [Magic Remote MR19](#mr19) | not known | `LGE MR19` | 13 | yes |
| [Magic Remote MR18](#mr18) | not known | `LGE MR18` | 17 | yes |

How sure each fact is:

* **Measured:** seen on a TV: a press read from the remote, or a filter that received it.
* **Documented:** stated in LG's manual or in this project's docs.
* **Assumed:** expected, not confirmed.

## Magic Remote MR26GA (Russia)

<a id="mr26ga"></a>

Reported by the TV as `LGE MR26GA` (measured). This entry is for TVs set to `ru`, `by`, `kz`; the TV's country picks between remotes reported under the same name. Has no number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Ivi (`ivi`) | measured |
| Okko (`okko`) | measured |
| LG Shop (`shop`) | measured |
| LG Channels (`lgchannels`) | measured |
| Premier (`premier`), printed as Премьеры | measured |
| VK Video (`vkvideo`), printed as Видео | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| Microphone (`voice`), printed as AI | measured |
| Home Hub (`homehub`) | measured |
| ? button (`multikey`), printed as ♥ button | measured |
| 123 button (`screenremote`) | measured |
| AI (`ai`) | documented |
| ? button, held (`multikeyhold`), printed as ♥ button, held | measured |

Every button on the remote was pressed, and the owner confirmed on 29 November 2026 that it has no buttons beyond those in the photos.

Where this comes from:

* OLED55C6RLA (Russia), webOS 11.2.0, firmware 43.21.69, 29 November 2026: the remote, labelled MR26GA (AKB30086810), reported by the TV as LGE MR26GA on the Metrics tab and in every lginput2 press; each button pressed and read from lginput2's NL_BUTTON_CLICK lines in /var/log/messages: the heart (KEY_MULTIKEY), Guide (KEY_GUIDE), 123 (KEY_SCREEN_REMOTE), the AI key (KEY_VOICE), the house in a circle (KEY_HOMEDASHBOARD), ivi (KEY_IVI), Okko (KEY_OKKO), Shop (KEY_SHOP), LG Channels (KEY_LGCHANNELS), Премьеры (KEY_PREMIER) and Видео (KEY_VKVIDEO); CH+ and CH- (KEY_CHANNELUP, KEY_CHANNELDOWN) from NL_NON_LIST_BUTTON_CLICK; also Home, Settings, OK, Back, the arrows, the wheel and volume, which the Remote tab does not offer
* The same TV's other.mapping_info lists ivi, okko, shop, lgchannels, premier (tntwebapp) and vkvideo (vkvideo) as active, which is what offers those keys on webOS 11
* The key table in /usr/share/X11/xkb/keycodes/lg names IR_KEY_IVI (1047), IR_KEY_OKKO (1055), IR_KEY_LGCHANNELS (1051), IR_KEY_SHOP (1120), IR_KEY_MULTIKEY (1132), IR_KEY_VKVIDEO (1133) and IR_KEY_PREMIER (1134)
* No number keys, no red, green, yellow or blue keys, no microphone key and no side buttons
* OLED55C6RLA, webOS 11.2.0, 29 November 2026: holding the heart logs KEY_MULTIKEY, the same as a press; with the hold (multikeyhold) set to open ivi and the press left as LG has it, a hold opened ivi and a press opened LG's own choice for it (HDMI 1)
* As for the MR25GA: the AI key arrives as the AI key (ai) on webOS 11's native mapping, which does not depend on the remote's model, rather than the microphone key (voice) that lginput2 logs

## Magic Remote MR26GA (Brazil)

<a id="mr26gabr"></a>

Reported by the TV as `LGE MR26GA` (measured). This entry is for TVs set to `br`; the TV's country picks between remotes reported under the same name. Has no number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Disney+ (`disneyplus`) | measured |
| Globoplay (`globoplay`) | measured |
| LG Channels (`lgchannels`) | measured |
| YouTube (`youtube`) | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| Microphone (`voice`) | measured |
| Home Hub (`homehub`) | measured |
| ? button (`multikey`) | measured |
| 123 button (`screenremote`) | measured |
| AI (`ai`) | documented |
| ? button, held (`multikeyhold`) | assumed |

Every button in the owner's photo of the remote was pressed on 19 December 2026. The TV reports it under the same name as the Russian MR26GA, so the TV's country tells the two apart.

Where this comes from:

* OLED55C6PSA.AWZQLJZ (Brazil), webOS 11.2.0, firmware 43.21.63, 19 December 2026 (#2279): the TV reports the remote as LGE MR26GA, the name of the Russian remote with other buttons; each button pressed and read from lginput2's NL_BUTTON_CLICK lines in /var/log/messages: Netflix (KEY_NETFLIX), Prime Video (KEY_AMAZON), Disney+ (KEY_DISNEY), Globoplay (KEY_GLOBOPLAY), LG Channels (KEY_LGCHANNELS), YouTube (KEY_YOUTUBE), 123 (KEY_SCREEN_REMOTE), the microphone (KEY_VOICE), Guide (KEY_GUIDE), the house in a circle (KEY_HOMEDASHBOARD) and the multi key (KEY_MULTIKEY); CH+ and CH- (KEY_CHANNELUP, KEY_CHANNELDOWN) from NL_NON_LIST_BUTTON_CLICK; also Home, Settings, OK, Back, the arrows and volume, which the Remote tab does not offer
* The same TV's other.mapping_info names globoplay (globoplaywebos), lgchannels, youtube (youtube.leanback.v4) and LG's other hotkeys
* No number keys, no red, green, yellow or blue keys; holding the multi key (multikeyhold) was not tried, and is assumed as on the MR25GA, whose multi key sends the same code held
* As for the MR25GA: the microphone arrives as the AI key (ai) on webOS 11's native mapping, which does not depend on the remote's model, rather than the microphone key (voice) that lginput2 logs

## Magic Remote MR26GA (Germany/EU)

<a id="mr26gade"></a>

Reported by the TV as `LGE MR26GA` (measured). This entry is for TVs set to `de`; the TV's country picks between remotes reported under the same name. Has no number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | assumed |
| Prime Video (`amazon`) | assumed |
| Disney+ (`disneyplus`) | assumed |
| YouTube (`youtube`) | measured |
| LG Channels (`lgchannels`) | assumed |
| Rakuten TV (`rakutentv`) | assumed |
| Channel up (`channelup`) | assumed |
| Channel down (`channeldown`) | assumed |
| Guide (`guide`) | measured |
| Microphone (`voice`), printed as AI | measured |
| Home Hub (`homehub`) | measured |
| ? button (`multikey`), printed as ♥ button | assumed |
| 123 button (`screenremote`) | measured |
| AI (`ai`) | documented |
| ? button, held (`multikeyhold`), printed as ♥ button, held | assumed |

Reported by the TV under the same name as the Russian and Brazilian MR26GA remotes; country de selects this profile.

Where this comes from:

* OLED65G61LW.DEUQLJP (Germany), webOS 11.2.0, firmware 43.22.38 (#3100): the TV reports the remote as LGE MR26GA, the same name as the Russian and Brazilian MR26GA remotes, so the TV's country tells them apart; pressed and read from lginput2's NL_BUTTON_CLICK lines in /var/log/messages: 123 (KEY_SCREEN_REMOTE), Guide (KEY_GUIDE), the microphone / AI key (KEY_VOICE), the house in a circle (KEY_HOMEDASHBOARD) and YouTube (KEY_YOUTUBE)
* The same TV's other.mapping_info lists youtube (youtube.leanback.v4) as active; YouTube sends Linux evdev code 1137 (uinput_code=1137) with no entry in /usr/share/X11/xkb/keycodes/lg
* No number keys, no red, green, yellow or blue keys; Netflix, Prime Video, Disney+, LG Channels, Rakuten TV, CH+, CH-, the ♥ button and its hold are assumed from the EU cluster and sibling MR26GA layouts until pressed individually
* As for the MR25GA: the AI key arrives as the AI key (ai) on webOS 11's native mapping, which does not depend on the remote's model, rather than the microphone key (voice) that lginput2 logs

## Magic Remote MR26GA (Czechia)

<a id="mr26gacz"></a>

Reported by the TV as `LGE MR26GA` (measured). This entry is for TVs set to `cz`; the TV's country picks between remotes reported under the same name. Has no number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Disney+ (`disneyplus`) | measured |
| Rakuten TV (`rakutentv`) | measured |
| LG Channels (`lgchannels`) | measured |
| YouTube (`youtube`) | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| Microphone (`voice`), printed as AI | measured |
| Home Hub (`homehub`) | measured |
| ? button (`multikey`), printed as ♥ button | measured |
| 123 button (`screenremote`) | measured |
| AI (`ai`) | documented |
| ? button, held (`multikeyhold`), printed as ♥ button, held | measured |

The bottom two rows are Disney+ and Rakuten TV, then LG Channels and YouTube. Both a tap and a hold of the heart opened LG's setup prompt.

Where this comes from:

* On an OLED55B65LA in Czechia, webOS 11.2.0, firmware 43.21.88, the paired name was LGE MR26GA and the LG services country was CZ. The owner's photo shows a heart and three rows of shortcuts, with no number pad or colour buttons.
* On 31 December 2026 the owner pressed the buttons in turn. The TV's Magic Remote input device reported the following Linux evdev codes. Names in parentheses came from lginput2 for LGE MR26GA.
* Netflix 1037 (KEY_NETFLIX), Prime Video 1038 (KEY_AMAZON), Disney+ 1042 (KEY_DISNEY), Rakuten TV 1044 (KEY_RAKUTEN), LG Channels 1043 (KEY_LGCHANNELS) and YouTube 1137 (KEY_YOUTUBE).
* Heart 1124 (KEY_MULTIKEY) for both a tap and a 3.98 s hold. The owner saw the heart setup menu. Guide 362 (KEY_GUIDE) for a tap and a 2.05 s hold. No separate List code appeared.
* Home Hub 1023 (KEY_HOMEDASHBOARD), 123 994 (KEY_SCREEN_REMOTE), channel up 402 and down 403. AI sent 428 (KEY_VOICE). The separate ai entry describes the webOS 11 native mapping documented for the MR26GA. That mapping was not exercised here.

## Magic Remote MR26GC

<a id="mr26gc"></a>

Reported by the TV as `LGE MR26GC` (measured). Has no number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Disney+ (`disneyplus`) | measured |
| Stan (`stan`) | measured |
| LG Channels (`lgchannels`) | measured |
| YouTube (`youtube`) | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| Microphone (`voice`) | measured |
| Home Hub (`homehub`) | measured |
| ? button (`multikey`) | measured |
| 123 button (`screenremote`) | measured |
| AI (`ai`) | documented |
| ? button, held (`multikeyhold`) | assumed |

Every button in the owner's photos of the remote was pressed, and the owner confirmed on 27 November 2026 that the photos show every button it has.

Where this comes from:

* OLED48C6PSA (Australia), webOS 11.2.0, firmware 43.21.68, 27 November 2026 (#1738): the remote, labelled MR26GC (MODEL: LGMR1), reported by the TV as LGE MR26GC on the Metrics tab and in every lginput2 press; each button pressed once and read from lginput2's NL_BUTTON_CLICK lines in /var/log/messages: ? (KEY_MULTIKEY), the house in a circle (KEY_HOMEDASHBOARD), Guide (KEY_GUIDE), the microphone (KEY_VOICE), 123 (KEY_SCREEN_REMOTE), Netflix (KEY_NETFLIX), Prime Video (KEY_AMAZON), Disney+ (KEY_DISNEY), Stan (KEY_STAN), LG Channels (KEY_LGCHANNELS) and YouTube (KEY_YOUTUBE); CH+ and CH- (KEY_CHANNELUP, KEY_CHANNELDOWN) from NL_NON_LIST_BUTTON_CLICK; also Home, Settings, OK, Back, the arrows and volume, which the Remote tab does not offer
* The same TV's other.mapping_info lists stan (stan.webos2) and youtube (youtube.leanback.v4) as active, which is what offers those two keys on webOS 11
* Stan is IR_KEY_STAN (1119) in /usr/share/X11/xkb/keycodes/lg; the key table there has no YouTube key, though the button logs KEY_YOUTUBE
* No number keys, no red, green, yellow or blue keys, and no side buttons; holding ? (multikeyhold) was not tried, and is assumed as on the MR25GA, whose ? sends the same code held
* As for the MR25GA: the microphone arrives as the AI key (ai) on webOS 11's native mapping, which does not depend on the remote's model, rather than the microphone key (voice) that lginput2 logs

## Magic Remote MR25GA

<a id="mr25ga"></a>

Reported by the TV as `LGE MR25GA` (measured). Has no number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Disney+ (`disneyplus`) | measured |
| LG Channels (`lgchannels`) | measured |
| Rakuten TV (`rakutentv`) | measured |
| Sling TV (`slingtv`) | measured |
| Alexa (`alexa`) | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| Microphone (`voice`), printed as AI | measured |
| AI (`ai`) | documented |
| Home Hub (`homehub`) | measured |
| ? button (`multikey`) | measured |
| ? button, held (`multikeyhold`) | measured |
| 123 button (`screenremote`) | measured |

Every button on the remote was pressed except Power, and the owner confirmed on 22 November 2026 that the list is every button it has.

Where this comes from:

* OLED48C56LB, webOS 10.3.0, 17 November 2026: CH+ and CH- received by the key filter
* OLED48C56LB, webOS 10.3.0, 21 November 2026: every key but Power pressed and read from the remote's input device (LGE M-RCU - Builtin [0]): Netflix, Prime Video, Disney+, LG Channels, Alexa, the key in Sling TV's place (sent as IR_KEY_RAKUTENTV), CH+ and CH-, Guide, the house in a circle (IR_KEY_INPUT_HUB), ? (IR_KEY_MULTIKEY, held as the same code), 123 (IR_KEY_SCREEN_REMOTE), and the AI key (RF_KEY_VOICE, the microphone's code); also Home, Back, Settings, the arrows, the wheel and volume, which the Remote tab does not offer
* OLED48C56LB, webOS 10.3.0, 22 November 2026: the TV reports the remote as LGE MR25GA in its Bluetooth device list, its pairing file and lginput2's press log; the remote's label says MR25GA
* OLED77C5AUA (US), 26 December 2026: the remote, reported by lginput2 as LGE MR25GA, logs the bottom-left pill button as KEY_SLINGTV (slingtv), alongside KEY_NETFLIX, KEY_AMAZON, KEY_DISNEY, KEY_LGCHANNELS, KEY_ALEXAVOICE, KEY_VOICE, KEY_GUIDE, KEY_HOMEDASHBOARD, KEY_MULTIKEY, KEY_SCREEN_REMOTE and KEY_SETTINGS
* The AI key as its own key (ai) is from webOS 11's native mapping; on webOS 10 it arrives as the microphone key (voice), so the Remote tab names that key AI for this remote
* No number keys, no red, green, yellow or blue keys, and no Info or Input key
* 123 (screenremote) was pressed on 21 November 2026 above but left out until the Remote tab offered it (#1709)

## Magic Remote MR24N

<a id="mr24n"></a>

Reported by the TV as `LGE MR24N` (measured). Has number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Disney+ (`disneyplus`) | measured |
| LG Channels (`lgchannels`) | measured |
| Rakuten TV (`rakutentv`) | measured |
| Alexa (`alexa`) | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| Microphone (`voice`) | measured |
| AI (`ai`) | documented |
| Input (`input`) | measured |
| 123 button (`screenremote`), printed as … | measured |
| Red (`red`) | measured |
| Green (`green`) | measured |
| Yellow (`yellow`) | measured |
| Blue (`blue`) | measured |

Every Remote tab key on the remote was pressed and read from the log on 25 December 2026.

Where this comes from:

* OLED65C45LA (Poland), webOS 11.2.0, firmware 43.21.96, 25 December 2026: the remote, labelled MR24GN (remote firmware 23.52(H).04.1.0.192.7.1.0.62.1), reported by the TV as LGE MR24N in mrcu1.info, mrcu_info and every lginput2 press; each button pressed and read from lginput2's NL_BUTTON_CLICK and NL_NON_LIST_BUTTON_CLICK lines in /var/log/messages: a number key (KEY_5), Guide (KEY_GUIDE, pressed and held; LIST printed under it), the … button under which AD/SAP is printed (KEY_SCREEN_REMOTE), Input (KEY_INPUT), channel up and down (KEY_CHANNELUP, KEY_CHANNELDOWN), the microphone (KEY_VOICE), Netflix (KEY_NETFLIX), Prime Video (KEY_AMAZON), Disney+ (KEY_DISNEY), Rakuten TV (KEY_RAKUTEN), LG Channels (KEY_LGCHANNELS), Alexa (KEY_ALEXAVOICE), and Red, Green, Yellow and Blue (KEY_RED, KEY_GREEN, KEY_YELLOW, KEY_BLUE); also Home (KEY_HOME), Back (KEY_PREVIOUS), Settings (KEY_SETTINGS), OK (KEY_OK) and the arrows, which the Remote tab does not offer
* The owner confirmed on 25 December 2026 that the remote also has Power, the number keys 0 to 9 (Quick Access printed under 0), volume, mute and the Magic Remote wheel, and no Home Hub, ? button, Apps, Movies or Info key
* The same TV's other.mapping_info lists netflix, amazon, disneyplus, lgchannels and rakutentv as active
* As for the MR25GA: the microphone arrives as the AI key (ai) on webOS 11's native mapping, which does not depend on the remote's model, rather than the microphone key (voice) that lginput2 logs

## Magic Remote MR23

<a id="mr23"></a>

Reported by the TV as `LGE MR23` (measured). Has number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Disney+ (`disneyplus`) | measured |
| LG Channels (`lgchannels`) | measured |
| Rakuten TV (`rakutentv`) | measured |
| Alexa (`alexa`) | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| Microphone (`voice`) | measured |
| AI (`ai`) | documented |
| Input (`input`) | measured |
| 123 button (`screenremote`), printed as … | measured |
| Red (`red`) | measured |
| Green (`green`) | assumed |
| Yellow (`yellow`) | assumed |
| Blue (`blue`) | assumed |

Every Remote tab key the owner could identify was pressed and read from the log; green, yellow and blue were not pressed individually, assumed from Red and the owner's own account of the remote's layout.

Where this comes from:

* OLED48C31LA, webOS 11.2.0, 25 November 2026: the remote paired with the TV, reported by the TV as LGE MR23, read from lginput2's NL_BUTTON_CLICK and NL_NON_LIST_BUTTON_CLICK lines in /var/log/messages, pressed one at a time: Netflix (KEY_NETFLIX), Prime Video (KEY_AMAZON), Disney+ (KEY_DISNEY), LG Channels (KEY_LGCHANNELS), Rakuten TV (KEY_RAKUTEN), Alexa (KEY_ALEXAVOICE), channel up and down (KEY_CHANNELUP, KEY_CHANNELDOWN), Guide (KEY_GUIDE), the microphone (KEY_VOICE), Input (KEY_INPUT), the … button under which AD/SAP is printed (KEY_SCREEN_REMOTE), a number key (KEY_5) and Red (KEY_RED); also Home (KEY_HOME, not Home Hub), Back (KEY_PREVIOUS) and OK, which the Remote tab does not offer
* The owner confirmed on 25 November 2026 that the remote has no Home Hub (house in a circle) button, no ? button, no Apps, Movies or Info key, and that green, yellow and blue are printed beside the measured Red key
* As for the MR25GA: the microphone arrives as the AI key (ai) on webOS 11's native mapping, which does not depend on the remote's model, rather than the microphone key (voice) that lginput2 logs

## Magic Remote MR22N

<a id="mr22n"></a>

Reported by the TV as `LGE MR22N` (measured). Has number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Disney+ (`disneyplus`) | measured |
| Rakuten TV (`rakutentv`) | measured |
| Google Assistant (`googleassistant`) | measured |
| Alexa (`alexa`) | measured |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`) | measured |
| 123 button (`screenremote`), printed as … | measured |
| Microphone (`voice`) | documented |
| Input (`input`) | documented |
| Red (`red`) | measured |
| Green (`green`) | measured |
| Yellow (`yellow`) | measured |
| Blue (`blue`) | measured |

Every button was pressed and read except Power, Home, Input, the microphone and OK; Input and the microphone are listed from the owner's account.

Where this comes from:

* OLED42C24LA, webOS 9.2.2, 27 November 2026: the remote paired with the TV, reported by the TV as LGE MR22N, every button but Power pressed one at a time by the owner and read both as Linux key codes from the TV's input devices and from lginput2's button_type lines in /var/log/messages: the number keys 1 to 9 and 0 (KEY_1 to KEY_0), Guide (KEY_GUIDE, Linux 362), the … button (KEY_SCREEN_REMOTE, 994), volume up and down and mute, channel up and down (KEY_CHANNELUP, KEY_CHANNELDOWN), the arrows, Back (KEY_PREVIOUS), Settings (KEY_SETTINGS), Red, Green, Yellow and Blue, Netflix (KEY_NETFLIX), Prime Video (KEY_AMAZON), Disney+ (KEY_DISNEY), Rakuten TV (KEY_RAKUTEN), Google Assistant (KEY_GOOGLEVOICE) and Alexa (KEY_ALEXAVOICE)
* The owner confirmed the remote also has Home, Input, the microphone and OK on the wheel, which were not read; Home, Back, Settings and OK are not keys the Remote tab offers

## Magic Remote MR21N

<a id="mr21n"></a>

Reported by the TV as `LGE MR21N` (measured). Has number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | documented |
| Prime Video (`amazon`) | documented |
| Disney+ (`disneyplus`) | documented |
| Rakuten TV (`rakutentv`) | measured |
| Google Assistant (`googleassistant`) | documented |
| Alexa (`alexa`) | documented |
| Channel up (`channelup`) | measured |
| Channel down (`channeldown`) | measured |
| Guide (`guide`), printed as List / Guide | measured |
| 123 button (`screenremote`), printed as … | measured |
| Microphone (`voice`) | documented |
| Input (`input`) | measured |
| Red (`red`) | documented |
| Green (`green`) | documented |
| Yellow (`yellow`) | documented |
| Blue (`blue`) | documented |

Sends press and hold the other way round for: Guide (`guide`).

List is printed on the button, with Guide in grey beside it: pressed it sends List and held it sends Guide, the other way round from the MR22N. The buttons marked documented are listed from the photo, not from a press.

Where this comes from:

* OLED65C17LB, webOS 6.5.3, 23 December 2026: the remote paired with the TV, reported by the TV as LGE MR21N in mrcu1.info and as remote_type, read from lginput2's button_type lines in /var/log/messages: List / Guide pressed (KEY_LIST) and held (KEY_GUIDE), Input (KEY_INPUT), Settings (KEY_SETTINGS), Home (KEY_HOME), channel up and down (KEY_CHANNELUP, KEY_CHANNELDOWN), Rakuten TV (KEY_RAKUTEN) and KEY_SCREEN_REMOTE
* A photo of the same remote from its owner, 23 December 2026, shows every button: Power, the number keys, List with Guide beside it, the … button with AD/SAP beside it, volume, mute, channel up and down, Home, the microphone, Input, the wheel with OK, Back, Settings, the four colour keys, Netflix, Prime Video, Disney+, Rakuten TV, Google Assistant and Alexa

## Magic Remote MR20

<a id="mr20"></a>

Reported by the TV as `LGE MR20` (measured). Has number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Movies (`movies`) | measured |
| Microphone (`voice`) | measured |
| Guide (`guide`) | measured |
| Input (`input`) | measured |
| 123 button (`screenremote`), printed as … | measured |
| Channel up (`channelup`) | documented |
| Channel down (`channeldown`) | documented |
| Red (`red`) | assumed |
| Green (`green`) | assumed |
| Yellow (`yellow`) | assumed |
| Blue (`blue`) | assumed |

Every Remote tab key the owner could identify was pressed and read from the log, except channel up and down (confirmed by what they do instead) and the colour keys (assumed, universal on LG remotes).

Where this comes from:

* OLED48CX8LC, webOS 5.6.2, 25 November 2026: the remote already paired with the TV, reported by the TV as LGE MR20, read from lginput2's NL_BUTTON_CLICK lines in /var/log/messages, pressed one at a time: Netflix (KEY_NETFLIX), Prime Video (KEY_AMAZON), Movies (KEY_MOVIES), the microphone (KEY_VOICE), Guide (KEY_GUIDE), Input (KEY_INPUT), a number key (KEY_1); also Home and the dash-marked key that opens LG's own Live Menu (KEY_DASH, which the Remote tab does not offer), which the Remote tab does not offer
* The … button opened com.webos.app.screenremote, the Remote tab's 123 button key, though its own NL_BUTTON_CLICK line was not caught
* Channel up and down were not read from the log on this webOS version, but the owner confirmed they move the Guide's screens
* The owner confirmed the remote has no Disney+, LG Channels, Rakuten TV, Alexa, Home Hub (house in a circle), ? button, Apps or Info key, has colour keys (not pressed individually, assumed from LG's usual four), and has Play, Pause and a List key, which the Remote tab does not offer

## Magic Remote MR19

<a id="mr19"></a>

Reported by the TV as `LGE MR19` (measured). Has number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | documented |
| Prime Video (`amazon`) | documented |
| Movies (`movies`) | measured |
| Microphone (`voice`) | documented |
| Guide (`guide`) | documented |
| Input (`input`) | documented |
| 123 button (`screenremote`) | documented |
| Channel up (`channelup`) | documented |
| Channel down (`channeldown`) | documented |
| Red (`red`) | documented |
| Green (`green`) | documented |
| Yellow (`yellow`) | documented |
| Blue (`blue`) | documented |

Movies was read from the log. The other keys are taken from the photo and were not pressed one at a time.

Where this comes from:

* 65UM7660PLA, webOS 4.5, 27 December 2026 (#2889): an AN-MR19BA, reported by the TV as LGE MR19, its three bottom buttons read from lginput2's NL_BUTTON_CLICK lines in /var/log/messages, from left to right: Movies (KEY_MOVIES), Play (KEY_PLAY) and Pause (KEY_PAUSE). The Remote tab does not offer Play and Pause
* The owner's photo of the remote beside an MR18: the same body, with number keys, List, the … button, the microphone, Settings, Guide, Netflix, Input, Prime Video and the four colour keys, and no Text, T.Opt, Live Zoom, Disney+, LG Channels, Rakuten TV, Alexa, Home Hub, ? button, Apps or Info key
* The owner reports that the white button at the bottom left opens Rakuten TV as LG has it, and follows the Remote tab's Movies key rather than its Rakuten TV key

## Magic Remote MR18

<a id="mr18"></a>

Reported by the TV as `LGE MR18` (measured). Has number keys. The list of keys below is every button the remote has.

| Remote tab key | Evidence |
| :------------- | :------- |
| Netflix (`netflix`) | measured |
| Prime Video (`amazon`) | measured |
| Guide (`guide`) | measured |
| Input (`input`) | measured |
| Microphone (`voice`) | measured |
| Channel up (`channelup`) | documented |
| Channel down (`channeldown`) | documented |
| Red (`red`) | assumed |
| Green (`green`) | assumed |
| Yellow (`yellow`) | assumed |
| Blue (`blue`) | assumed |
| 123 button (`screenremote`) | measured |
| Text (`teletext`) | measured |
| T.Opt (`textoption`) | measured |
| List / Guide (`programlist`), printed as List | measured |
| STB Power (`stb`) | measured |
| Live Zoom (`livezoom`) | measured |

Netflix, Prime Video and the microphone were read as button_type lines; Guide, Input and the number keys were confirmed by what they opened instead, since webOS 4.4.3 does not log them as streaming-button clicks. Channel up and down were confirmed by the owner rather than read. Colour keys are assumed present and already configurable on this webOS version regardless of the remote's catalogue entry.

Where this comes from:

* OLED65B8SLC, webOS 4.4.3, 29 December 2026: the MR18 logged STB Power as KEY_STB_POWER and List as KEY_LIST.
* 49SK8500PLA, webOS 4.4.3, 26 November 2026: the remote already paired with the TV, reported by the TV as LGE MR18, read from lginput2's NL_BUTTON_CLICK lines in /var/log/messages, pressed one at a time: Netflix (KEY_NETFLIX), Prime Video (KEY_AMAZON) and the microphone (KEY_VOICE)
* Guide opened Glasshouse Home's guide and Input opened com.tvweb.inputbar, read from the SAM launch lines, not a button_type line; a number key opened LG's own remoteUserList (Quick Access) overlay, read the same way
* The owner confirmed channel up and down are handled; not read from the log, since this TV has no tuned channels and Live TV opens LG Channels instead
* The owner confirmed the remote has List, Guide, AD, Netflix, Prime Video, Text, T.Opt, Live Zoom, colour keys, Input and a microphone, and that it has no Home Hub (house in a circle), ? button, Movies, Info or Apps key; List, AD, Text, T.Opt and Live Zoom are not keys the Remote tab offers
* Colour keys are offered on this webOS version through the existing filter-based Remote tab mechanism (action 'lg' by default), independent of this entry; not pressed individually
* OLED65B8SLC (webOS 4.4.3), 27 November 2026: the owner pressed, by faded labels, the two buttons at the bottom (LG answered each with 'This function is not available'), AD and Live Zoom, read as Linux key codes from the TV's input devices: 779 and 780 (IR_KEY_TELETEXT and IR_KEY_TEXTOPTION in LG's key table, Text and T.Opt), 994 (IR_KEY_SCREEN_REMOTE), pressed as AD, and 1027 (IR_KEY_LIVE_ZOOM). Whether AD sends 994 or another button was pressed is not settled, so AD is not listed. On the MR23 the … button, which sends the same key, has AD/SAP printed under it, so the MR18's AD button may well be that key

## Adding a remote

The catalogue is [`server/lib/remotes.json`](https://github.com/rorygallagher2024/glasshouse/blob/main/server/lib/remotes.json). To add a remote, or a button to one, add or edit its entry there and run `scripts/gen-remotes-doc.py`, which rewrites this page; `scripts/check-all.sh` fails while the two disagree.

* `id`, `title`, `names` (what the TV reports: the paired remote's name on the Metrics tab, or `remote_type` in `/var/log/messages`), `year` and `numberKeys` (`null` where not known).
* `keys`: the Remote tab key ids (the `KEYS` list in `server/lib/remotekeys.js`) with how sure the fact is.
* `labels` (optional): the name printed on the remote for a key, where it differs from the Remote tab's, such as `{"voice": "AI"}`. The Remote tab then shows the key under that name while the remote is selected.
* `swappedHolds` (optional): the buttons that send their own key when held and the other when pressed, such as `["guide"]` for a remote whose button sends List pressed and Guide held. Only for keys with a `heldSymbol` in `KEYS`.
* `complete`: `true` only when the list is every button the remote has. Only a complete list lets the Remote tab treat a key as not on that remote.
* `sources`: which TV and webOS version each fact came from.
* `image`: the file name of a small picture under `server/assets/remotes/`, about 160 px wide, a PNG with a transparent background, under 20 KB, original artwork or a picture you may share. A remote without one shows the generic outline. The file also goes in `FILES` in `server/deploy.sh`.

To read a remote's reported name and button presses over SSH on a rooted TV, see [Remote keys](remote-keys.md#reading-keys-on-a-rooted-tv).
