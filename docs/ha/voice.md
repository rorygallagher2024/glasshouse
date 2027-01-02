# Home Assistant voice

Hold the remote's microphone button, ask, and let go. Home Assistant's [Assist](https://www.home-assistant.io/voice_control/) answers at the top of the screen. LG's voice assistant isn't used.

=== "Listening"

    ![The voice capsule at the top of the TV screen, listening, with a microphone badge and a level meter](../screenshots/ha-voice-listening.jpg)

=== "Thinking"

    ![The capsule thinking, with "Is the back door locked?" heard below it](../screenshots/ha-voice-thinking.jpg)

=== "Answer"

    ![The answer under a tick: the back door is locked, and the garage door is open](../screenshots/ha-voice-done.jpg)

## Set it up

1. [Connect to Home Assistant](../HOME-ASSISTANT.md#configuring-the-home-assistant-api), and have Assist working there with speech-to-text.
2. On the **Home Assistant** tab, under **Voice**, switch on **Voice on the microphone button**.

![The Voice section on the Home Assistant tab: the switch for the microphone button, the Assist pipeline picker, and a link to the Remote tab](../screenshots/ha-voice-settings.png)

| Setting | What it does |
| :-- | :-- |
| **Assist pipeline** | Chooses which of your voice assistants answers |
| **Speak replies on** | Reads the answer aloud, on a speaker or **This TV** |
| **Dismiss card quickly** | Hides the answer sooner while a speaker reads it |

To use another button, set it to **Home Assistant voice** on the [Remote tab](../dashboard/remote.md#available-actions).

## Good to know

* You can speak for about 12 seconds.
* If it asks something back, such as "Which lamp?", hold the button again within a minute and reply.
* For "turn on the lights" to know which room, set the TV's area in Home Assistant, under **Settings → Devices & services → MQTT**. This needs [MQTT](../HOME-ASSISTANT.md#setting-it-up-from-the-dashboard).
* If you change Home Assistant's address, the TV asks once, at the next press, whether voice may go there. Choose **Allow** with the remote, then ask again.
* **This TV** reads answers aloud over whatever is on, at the TV's volume. Pressing the button again stops it.
* Alexa Media Player speakers can't read replies aloud.

??? note "Which TVs have it"

    It has been tried on a B8 (webOS 4.4.3), a C2 (webOS 9.2.2) and a C6 (webOS 11.1). It is hidden on a TV where Glasshouse can't read the remote's microphone.

    On webOS 11, only the microphone button works, marked **AI** on newer remotes. If LG's assistant opens as well, set the **AI** button to **Nothing** on the Remote tab.
