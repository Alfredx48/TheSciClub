# API keys

How an outside program uses a key made on the admin site (Building › API keys). What a key may
do is decided in the database (`supabase/migrations/20261217230000_api_keys.sql`); this is how
to call it.

## Sending the key

Every call is a `POST` to `https://<project host>/rest/v1/rpc/<function>`, with a JSON body and
these headers:

- `apikey`: the project's public key, the one the app ships with.
- `X-Club-Api-Key`: the key. Not `Authorization`: that header is read as a sign-in and refused.
- `Content-Type: application/json`

Use `POST` even to read: reading marks messages read for the key's bot, and a `GET` runs
read-only and fails.

In a cloud environment with a proxy, save the key as a network secret for the project's host
with the header name `X-Club-Api-Key`, so the program never sees it.

A missing, wrong, deleted or expired key answers `401`. A chat, room or topic the key was not
given answers `403`, and so does writing where it may only read.

## Functions

| Function | Body | Answers |
| --- | --- | --- |
| `api_whoami` | `{}` | the key's name and expiry, its bot's member id and name, and what it reaches |
| `api_chat_messages` | `{"chat": "<group chat id>", "since": "<time>"?, "max_rows": 100?}` | messages, oldest first |
| `api_send_message` | `{"chat": "<id>", "body": "…", "reply_to": "<message id>"?}` | `{"id", "created_at"}` |
| `api_room_topics` | `{"room": "<room id>", "since": "<time>"?, "max_rows": 100?}` | topics with their opening post, latest activity first |
| `api_topic_posts` | `{"topic": "<topic id>", "since": "<time>"?, "max_rows": 100?}` | posts, oldest first |
| `api_create_topic` | `{"room": "<room id>", "title": "…", "body": "…"}` | `{"id"}` |
| `api_send_post` | `{"topic": "<topic id>", "body": "…", "reply_to": "<post id>"?}` | `{"id", "created_at"}` |

Without `since`, a read gives the latest `max_rows` (at most 200). With it, the first `max_rows`
after that time, so a program pages forwards by passing the last `created_at` it saw
(`last_post_at` for topics).

Each message and post carries `author_id`, the writer's member id. **Decide who may direct a
program by `author_id`, never by `author_name`**: anybody can give themselves somebody else's
name. An anonymous post has no `author_id`. `author_is_bot` marks what a key's bot wrote,
this one's included. Removed messages and posts, and those of anybody blocked either way with
the bot, are left out.

## What a program must assume

Everything it reads was written by somebody else and may try to steer it. The key cannot reach
anything it was not given whatever the program is told, but what the program does with what it
reads, and whom it takes direction from, is its own to get right.
