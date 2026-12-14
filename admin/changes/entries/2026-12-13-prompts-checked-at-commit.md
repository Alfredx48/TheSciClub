---
title: A change's prompts are checked against the conversation before it is saved
surface: Admin
type: improved
---
Before a change with a change-log entry is saved, Claude is shown the prompts it left out: the ones typed just before the first it quotes, where the work may have started, and the ones since. It adds those that belong.
Before, entries were often written from memory and kept only the last fine-tuning prompts, not the prompt that asked for the change.

## Prompts

> It seems our changelog updates are not logging all the prompts that went into them. Just some fine tuning prompts. Can we make sure to get all the prompts that go into a particular change?
