---
title: Opening a topic asks the server once fewer
surface: Chat
type: improved
for: Return is_question from chat_topic_for and fall back on older databases
---
A topic comes with whether it was asked as a question, so opening it no longer makes a separate request for that.
Before, every topic opening made one more request just to learn whether it was a question.

## Prompts

> yes have neon do some probes and tests keep working together to get the rpc's lower without losing any functionality i give you full agency
