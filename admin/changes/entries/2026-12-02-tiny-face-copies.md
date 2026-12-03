---
title: A face beside a name is drawn from a tiny copy of the photograph
surface: Behind the scenes
type: improved
---
A new photograph is stored with a third, tiny copy (160 pixels on its long side), and the face tiles beside names in lists, posts and conversations draw that one. A photograph without a tiny copy yet is drawn from its small copy, as before.
Before, every face tile, down to 24 pixels across, downloaded the 400-pixel copy, about five times the bytes. Photographs already in the club get their tiny copy from `pnpm reprocess-photos --tiny`, run once after the release.

## Prompts

> Can we keep all the badge photos stored as tiny images in the database instead of downloading the full image and shrinking it?

> Yes, do that and then push the staging
