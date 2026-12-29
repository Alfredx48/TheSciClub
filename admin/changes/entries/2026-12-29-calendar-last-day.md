---
title: A repeating event from a calendar ends on its last day, and its text has no web code
surface: Events
type: fix
---
A calendar’s repeating event now stops on its last day in its own time zone, and a description written as a web page is read as words, with its links.
Before, a series that was changed partway could show one session twice, and some descriptions showed web code.

## Prompts

> Can you look up how we are scraping the events. I want you to first brainstorm and help me figure out how to avoid some problems. One is that some of the sites we're scraping from are actually collections from other websites. So [an organization] events, for example, are showing up in [a directory] events, because [a directory] also scrapes [an organization] in some way. And [a directory]’s way of scraping [an organization] isn't accurate and up to date. So we've had an issue where one of the events location is wrong in [a directory], but correct in the source, which is at [an organization]. So I want to split out these sub-organizations slowly, one by one, from the main from the collections. Like, I want to take [an organization] out from [a directory]. So some considerations. we want to make sure we don't show duplicate events because we want to still scrape events from [a directory]. So we got to somehow deduplicate it from actual [an organization]. Maybe that's already tagged in [a directory]. I can just remove those. Secondly, somewhat unrelated, is we want to make sure that we can handle updates or deletion of old events. Not like past events, but old events is events we scraped previously. So perhaps we still need to re-scrape those events. But we want to do that thoughtfully without re-scraping everything every day. So we got to figure out the best way to do that. I also want to update the process in which we ingest events. So I think right now we just have automated scrapers do it, but I want to incorporate an AI agent to do the scraping. I think there's a spectrum of ways we can do that. One end of the spectrum, we could just have an AI agent review the scraper events, but on the other end of the spectrum, we can get rid of the scrapers completely and just rely on agents to look at the pages and navigate them and gather the information. Help me design a nice in-between. I think the trade-offs is if we have agents do everything, we are more prone to prompt injections as well as using up a lot of tokens. So, but then if we only have regular static code scrapers do it, then those scrapers might stop working if the page updates and not be able to recover. So having an agent in the loop, also being able to update the scrapers in some way, as well as verify the information, will be important. summarize. Do some research into the database, or not database, sorry, into the code base, and then take into consideration what I've said, split my considerations into multiple larger features, and create a very short, succinct web page for each of the features, and make those web page descriptions as visual as possible, so showing flowcharts or diagrams of how the processes might change. Use as little text as possible. Stick to only facts in the text. No flowery words. Doesn't need to be full sentences. Start with the least amount of information, as compact as possible, and then I will ask you later to expand as needed. So just start with the basic diagram proposals of what I'm trying to talk about. If there are multiple options, propose the multiple options. I recommend the one that you think is best. Ask me if you have any priorities you're not sure about.

> Check all the scrapers.

> Check the first assumption by comparing sites to their data on main db. Can u see the events on the main db? I dont think those rows need login. Answer that first

> Cache the page data somewhere in case we need to iterate, reduces hits to their server

> For the list of problems earlier, they are caused by code scrapers right? And they havent been caufht until you checked it just now. So perhaps thats good reason to have an agent ingest the data for the events

> Does this parallel how we are adding [an organization] calendar to get more accurate info, and then dedupe from hub?

> Dont start coding the plan yet, i just wanred u to explore [an organization] data
>
> Well the hub data events were from a small subsple query, not allthe events we have i think

> I see.
> Ok lets go back to [an organization] and [a second organization]. I thonk we should do both. because [an organization] blocks us, we need to handle it as a special case. J think for [an organization] we need to query from [an organization] calendar, but also rely on [the directory] for missing fields, [a second organization] data can come from them directly. 
>
> Start implementing the plan for every step on the tests side, no changes on live. Start with checking access permissions like network.

> Is [a second organization] data from a ical ics file or from a website
