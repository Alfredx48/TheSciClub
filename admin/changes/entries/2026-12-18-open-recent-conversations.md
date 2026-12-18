---
title: Recent conversations open faster
surface: Chat
type: improved
---
On a device you have used before, up to 40 messages from each of your last 10 conversations can appear while the club checks for changes. The device keeps them for up to a day and clears them when you sign out.
Before, you waited for the latest messages to download each time you opened a conversation.

## Prompts

> Based on what you have done so far what is the next architecture we should look into improving?

Claude: The proposed roadmap started with local data and synchronization.

> Continue using this structure
>
> Me (Codex) — Lead engineer, implementation, benchmarking and final decisions.
> Neon — Performance specialist and alternative architecture proposals.
> Claude Opus 5.5 — Senior architecture reviewer, correctness and security.
>
> Go ahead and start with the recommended road map Local-first data and synchronization
> This is where I would borrow more architectural ideas from Discord and WhatsApp.
> When someone opens the app, they should immediately see previously authorized content while the app retrieves changes in the background.
> Store recent conversations and messages locally.
> Cache Home, Events, Directory and profiles.
> Download only changed records whenever possible.
> Synchronize after reconnecting.
> Invalidate cached content when permissions, blocks or membership change.
>
> Target: Returning members see usable content within 100–200 ms, even when the database is slow.
> 2. App startup and rendering
> Our latest testing revealed a substantial opportunity here.
> With 12 simultaneous browsers, even cached Home openings reached 389 ms P95, despite requiring no database response before displaying content.
> Our initial JavaScript bundle is approximately 884 KB before compression.
> I'd investigate:
> Loading only the code required for the current screen.
> Deferring nonessential initialization.
> Reducing unnecessary React renders.
> Moving expensive processing off the main thread.
>
> 3. Shared database computations
> This is potentially our biggest opportunity to increase free-plan capacity.
> Instead of repeatedly calculating similar information for every member, calculate shared information once and reuse it.
> Examples include:
> Home ranking candidates.
> Trending topics.
> Reaction and engagement totals.
> Event attendance counts.
> Directory search indexes.
>
> We've already implemented some of this. We should expand it wherever measurements justify the change, while preserving member-specific visibility rules.
> 4. Background job processing
> Investigate moving nonessential work outside member-facing transactions.
> Push notification distribution.
> Link previews.
> Analytics.
> Wheelie points.
> Activity summaries.
>
> The member's action should complete as soon as its essential data is safely saved.
>
> Experience	Target P95
> Returning app opening	200 ms
> Switching tabs	100 ms
> Opening cached conversations	150 ms
> Message delivery	500 ms
> Fresh Home opening	500 ms
> Searching members	300 ms
>
> Have Neon investigate local-first storage and synchronization, Claude Opus challenge the architecture for privacy and data consistency, and me implement and benchmark the resulting design.
> I start with Home and Chat, then extend the proven approach to Events and Directory.
> Our long-term objective should be to support substantially more active members without proportionally increasing database work or hosting costs.
>
> Keep going, working with Claude and Neon until we hit those targets.
