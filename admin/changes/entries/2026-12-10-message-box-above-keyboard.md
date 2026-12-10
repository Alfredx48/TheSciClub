---
title: A long message scrolls in the regular box too
surface: Chat
type: fix
ux: small
---
The message box at the foot of a conversation now grows only as tall as the room above the keyboard, so a long message scrolls to its last line and Send stays in sight.
Before, in the app it grew as if the keyboard were not there: it pushed the conversation away, and its last lines and Send went under the keyboard.

![Before: Conversation, keyboard down](shots/2026-12-10-message-box-above-keyboard-before-keyboard-down.jpg)
![After: Conversation, keyboard down](shots/2026-12-10-message-box-above-keyboard-after-keyboard-down.jpg)
![Before: Conversation, keyboard up](shots/2026-12-10-message-box-above-keyboard-before-keyboard-up.jpg)
![After: Conversation, keyboard up](shots/2026-12-10-message-box-above-keyboard-after-keyboard-up.jpg)

## Prompts

> Can you add the ability to scroll the message you are typing so you can see the bottom of it in a longer message?

Claude: made the full-screen box end at the keyboard, so a long message scrolls there.

> Can you make it scrollable regular non full screen mode
