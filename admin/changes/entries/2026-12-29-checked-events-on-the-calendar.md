---
title: Checked events from organizers’ calendars go on the events calendar
surface: Admin
type: new
ux: small
---
Once the agent has checked an event it read from an organizer’s calendar, the event goes on the club’s calendar and is kept current there: a new time is taken over, a cancelled one is marked and whoever answered is told. What an administrator changed or deleted stays that way. A copy is not added, nor a date the directory lists and the organizer’s own calendar does not. Each source is switched on by itself; until then nothing members see changes. On Admin › New events a card links to the event, the organizer’s program page and the sign-up page, and says when the event is not on the calendar.
Before, checked events stopped at the review list, and a card had one link, to the sign-up page.

![Before: New events](shots/2026-12-29-checked-events-on-the-calendar-before.jpg)
![After: New events](shots/2026-12-29-checked-events-on-the-calendar-after.jpg)

## Prompts

> Can you look up how we are scraping the events. I want you to first brainstorm and help me figure out how to avoid some problems. One is that some of the sites we're scraping from are actually collections from other websites. So [an organization] events, for example, are showing up in [a directory] events, because [a directory] also scrapes [an organization] in some way. And [a directory]’s way of scraping [an organization] isn't accurate and up to date. So we've had an issue where one of the events location is wrong in [a directory], but correct in the source, which is at [an organization]. So I want to split out these sub-organizations slowly, one by one, from the main from the collections. Like, I want to take [an organization] out from [a directory]. So some considerations. we want to make sure we don't show duplicate events because we want to still scrape events from [a directory]. So we got to somehow deduplicate it from actual [an organization]. Maybe that's already tagged in [a directory]. I can just remove those. Secondly, somewhat unrelated, is we want to make sure that we can handle updates or deletion of old events. Not like past events, but old events is events we scraped previously. So perhaps we still need to re-scrape those events. But we want to do that thoughtfully without re-scraping everything every day. So we got to figure out the best way to do that. I also want to update the process in which we ingest events. So I think right now we just have automated scrapers do it, but I want to incorporate an AI agent to do the scraping. I think there's a spectrum of ways we can do that. One end of the spectrum, we could just have an AI agent review the scraper events, but on the other end of the spectrum, we can get rid of the scrapers completely and just rely on agents to look at the pages and navigate them and gather the information. Help me design a nice in-between. I think the trade-offs is if we have agents do everything, we are more prone to prompt injections as well as using up a lot of tokens. So, but then if we only have regular static code scrapers do it, then those scrapers might stop working if the page updates and not be able to recover. So having an agent in the loop, also being able to update the scrapers in some way, as well as verify the information, will be important. summarize. Do some research into the database, or not database, sorry, into the code base, and then take into consideration what I've said, split my considerations into multiple larger features, and create a very short, succinct web page for each of the features, and make those web page descriptions as visual as possible, so showing flowcharts or diagrams of how the processes might change. Use as little text as possible. Stick to only facts in the text. No flowery words. Doesn't need to be full sentences. Start with the least amount of information, as compact as possible, and then I will ask you later to expand as needed. So just start with the basic diagram proposals of what I'm trying to talk about. If there are multiple options, propose the multiple options. I recommend the one that you think is best. Ask me if you have any priorities you're not sure about.

> I'm not sure that the actual events are being stored in the test database or not.
>
> It seems like the events in the test database do show some real script events, such as the one from [an event] for [an organization], but the link in there goes to [a directory]. So that's an example where a [an organization] event is pulled from [a directory]. Wait, show me where your sweater is.

Claude: asked which organization comes next, what may be spent, and whether the agent’s fixes need approval.

> To answer some of the questions you said earlier, which host comes after [an organization]? Currently, let's just do [an organization]. I think the rollout plan is to just find one sub-organization at a time. I think [a directory] is national, but we might want to focus more, look geographically out from where our member base currently is in, [places]. So we'll make a to-do list of organizations to split out and prioritize the local ones first. We'll leave the other ones in touch for now. [account details, not kept] Agent fixes to single events does not need admin approval. It should go in automatically. And then the agent should determine, maybe based on a ledger of past corrections or not, whether or not this needs to be a changed fix in the scraper itself. The problem is, if we have the agent look at the site anyways to double check the information that the scraper gave, isn't that the same amount of work as just having the agent scrape it directly by looking at the site instead of running code? And finally, I think if the agent realizes the scrapers have deviated too much from the actual site, they should automatically make pull requests and push to tests and give a notification somewhere in like a group chat or something. And it's in my to-do list to set up that API separately. So don't think about it, just pretend that that API will exist in the future to notify a group message.

> No, I don't want to be permanent just for this session, this Claude session. You keep asking me for permissions to make every single SQL query, so no need for that. At least the read ones. On a separate note, I gave it some more thought about how we should do the agent checking. Perhaps the goal is that all new data that goes in the database will be checked by agents, and I think the amount of new events that gets added should be within the limits of what our agents can do. But we use traditional code to be the filter to check if information is new or changed. So maybe the workflow should be, assuming that we have a database of updated events already and scrapers, the scrapers will re-scrape all the sites to regather all the events, only new events though, as in like events whose dates are after this current day or maybe this current week. Old events we won't re-scrape. But yeah, we'll scrape all of them, visit them with the code scrapers. And then if the code scraper scraped data differs from what is in the database already, or if the code scrapes a new event that's not currently in the database, then we'll have the agent take a look at that event for all of these new ones or changed ones and generate and get the data into the database. And then it will update the scrapers if needed, so that the next time it does a scrape, the results come out to be the same, and so it won't be marked as changed. I want it to be set up so that the sites are only visited once. So when the traditional code scraper looks at it, the website, and determines that the newly scraped data differs from what's in the database, then the agent will look exactly at the data that was already scraped instead of revisiting the site.

> Again, this is just brainstorming. Don't make any changes yet.
>
> I think this new system we should roll out per organization, so we can start with [an organization], for example, and then still have the traditional scripper run for everything else.

> If the agents can't run for one night, we just hold back the events. And then the next time the agent can run, it can take care of this backlog of changes. For aggregators, well, the goal is that we're trying to split it out and pull directly from the sources and not from the aggregators. So like for [an organization], we're going to pull it directly from the [an organization] website and not look at aggregators. But yeah, we do need a way to deduplicate it from the aggregator, which might be using the traditional scraper. I think the current aggregator we're using for at least [a directory], they name the organization that owns the event, so hopefully deduplicating is easier.

> All right, for this event system overhaul, I think another feature that needs to be designed is a skill. Once we figure out how to create scrapers and the whole agent workflow loop,
> I want there to be a skill to be able to easily add a new source of information. And for an agent to kind of set up that workflow, for that new uh, website. Or if the workflow itself is no, actually, I take that back. Yeah, whenever we get a new source of information, we'll probably need new scrapers and whatnot. So we'll probably need to set up a skill to do that.

> Sure. Okay. I think another thing to think about is whether the code for the scrapers should live as data or as code in the GitHub. I think parts of it should live as data because, for example, let me just give an example. This might not be the final or the best implementation. But the example is we visit a site, we have some JavaScript scraper code that's able to query different parts of the DOM.
> Or something like that.
> To be able to extract uh, where the description is and where the field for the time slot is, but then the AI might look at the description and um, pull the timing for the event out of the description sometimes, and in those cases for those events it'll save um, the time information scraper as like a special scraper field, override that will look at the um, event description and run a regex against it to pull out the time.

> That way, then next time the scraper runs, there'll be some code that runs, but the code will check for this specific event maybe it's matched by URL event ID or whatever, it runs some additional custom scrapers for that single event

> Okay, you're detracting from the conversation. I think
> important part right now I'm trying to focus on.
> Is the part about this database versus code-based scrapers. Maybe it's all data, I'm not sure. But definitely some of it I think needs to be data per event maybe.
> So I think I want to break it down a little further. There is the scraper that needs to run to pull out um, what events there are, maybe like an ID or a web page or whatever. And separately, there needs to be a scraper um, part of the run is scraping the individual events. And I want to separate those two out. Because I believe that the scraper for gathering all the events um, should be pretty static. Like that should just keep working.
> And yeah, maybe we can have an AI just run for that part too.

Claude: asked who decides whether a missing event was really taken down.

> I think I'll leave that to an AI decision.

> Also, back to the events, sorry, like not the per event scraping, but like the stage one of scraping that scrapes for all the events.
> That part, I think I want to have the AI maybe double check the scraper logic. But I think the main thing is whether or not that's going to be traditional code or an AI in the loop, I want to make sure we access the least amount of pages possible for that part.

> Right. And then another detail to mention is that the requirements for that first stage of gathering the list of event pages to visit, um, we want to make sure we don't care about, we don't visit all the old ones if possible. So if the website has like a way to query um, all of them, but maybe a way to also query a subset like pagination or filter by date, or it's a directory listed by dates, we want to make use of that so that we don't re-query all events in all history, but we only query the new ones if possible.

> Check all the scrapers.

> For this redesign, i want to deploy it alongside current events scrapers, in parallel, so we can check the accuracy against it. I also want to make sure we develop it without querying the source websites too many times. Minimum possible queries (like cache the page source and reuse across multiple iterations)
>
> Also i want to make sure the new event scraping can run in test environments, in a test mode that only pulls a few events.
>
> I want to start with [an organization] and hub. And a way to deduplicare between [an organization] events and the hub events. While still keeping original hub scraping. To be clear, we want:
> Existing hub scraping 
> New hub scraping w/out duplicate 
> New [an organization] scraping
>
> I want to a new admin tab for validating the new events manually as a human, able to look any new/changed event data, link to the source page, mark it as approved, 
>
>
> Give me a plan with details at the feature level (short descriptions) and use diagrams to show buildout steps

> Donwe already have a [an organization] scraper? Is it running?

> Are current scrapers using a combination of code and rules? Which parts need code and are not able to be dom xpath or regex searched?

> Double check, does it make sense to have rules in addition to code? Are there really cases where an event page would change that can be handled a rule change

> Explain "If the page's text for that event changes, the agent checks it again." What do we have to store in db to do this

> Ok so u recommend no rules vs code split

> Any other parts of the design that could be simplified? Feel free to cast doubts on any assumptions i made

> Check the first assumption by comparing sites to their data on main db. Can u see the events on the main db? I dont think those rows need login. Answer that first

> Cache the page data somewhere in case we need to iterate, reduces hits to their server

Claude: compared saved pages with the club’s own copy of each event and found wrong dates in the directory’s.

> Explain how u would fix the date problem
>
> Also gice me links to the pages with problems, as well as what our source says

> What is the list? Likk

> build the hub date fix and put it on tests

> Does this parallel how we are adding [an organization] calendar to get more accurate info, and then dedupe from hub?

> Try [an organization], i prefer [an organization] first, or both, but not [a second organization] first

> Dont start coding the plan yet, i just wanred u to explore [an organization] data
>
> Well the hub data events were from a small subsple query, not allthe events we have i think

> For the list of problems earlier, they are caused by code scrapers right? And they havent been caufht until you checked it just now. So perhaps thats good reason to have an agent ingest the data for the events

Claude: asked whether checking only some of the events would be enough.

> We have enough credits to check every new/changed event

> Ok with those 3
>
> Repeat what suggestions you had earlier about simplifying. Remove suggestions that we discusseed already

Claude: listed seven ways to make the plan simpler.

> What did we decide about rules vs code?

> 1. We want to hook up hub data to the new agent workflow. We can keep existing hub scraper code if it works, but the point is that we should haave hub and [an organization] events plumb through this new workflow we are designing. And the new hub events data should be kept separate from the existing. It matters whether we use the exosting code or make a copy if the agent workflow decides code needs changing
>
> 2 run on live in hidden is important because we want to make sure the github actions, the claude overnight api calls from github actions, and stuff is working on main before we start updating events.
>
> 3. Needed for 2
>
> 4. Only needed if agent needs to pull info from a field thats not saved to db already. 
>
> 5. Not needed as permanent, just for that night run
>
> 6. Ur new suggestion good
>
> 7. Keep existing plan, not much overhead i think, since afent looks at changed pages already? 
>
>
> Also, how does our plan handle calendar sources?my intention in the plan was not to limit data sources to websites, rhe agent should do similar process for ical or what not data source,  like we have for [an organization]

> Sincr [an organization] signup page blocks bots, give me link and let me check a few events against your cal daya

Claude: gave three events to compare with the calendar.

> 3 power soccer has no address on [an organization]
>
> 1 2 looked good

> Dump cal data for those 3 events

> Website has description and registration link

> Note that for whatever skill we make jn the future to decide what sources of data we have, and if sources are blocked from robots, wherher it has details we need, and to escalate to a human to go get permission

> I see.
> Ok lets go back to [an organization] and [a second organization]. I thonk we should do both. because [an organization] blocks us, we need to handle it as a special case. J think for [an organization] we need to query from [an organization] calendar, but also rely on [the directory] for missing fields, [a second organization] data can come from them directly. 
>
> Start implementing the plan for every step on the tests side, no changes on live. Start with checking access permissions like network.

> Does the plan scrape [the directory] as well usingthe new agent flow?
>
> Also i probably need to give u api keys to agent, even for test side of things

> I can add to github repo, tell me what and how

> Is [a second organization] data from a ical ics file or from a website

> Use a Claude Code cloud scheduled task with an API trigger instead of CLAUDE_CODE_OAUTH_TOKEN. Have the GitHub Action POST to it using the secrets ROUTINE_FIRE_URL and ROUTINE_FIRE_TOKEN. The call only returns a session link, so the Action can't wait for Claude's result. Use the Supabase test connector instead of TEST_SUPABASE_* secrets if possible. Give me the full task prompt, including the branch to use. If the Action sends text, the prompt must say how to use the routine-fire-payload block.

> Where r u finding the description in [an organization]s own pages

Claude: put the New events tab on the test site and said how many events each source gave, the directory 10.

> Why did the hub only return 10 events? I'm pretty sure the hub is way more than that.

Claude: it kept only the events two organizations host. Offered to take all of them within 100 miles, with the climbing ones marked as copies of the climbing group’s own page.

> Yes

Claude: said the scheduled run worked: it read every source, checked the events and saved them.

> So the scheduled agent worked?

> Wait that seems wrong. The scheduled agwnt task says only to run the script. The idea was that the agent should read the site and look at new events, extract the data with a script, then the agent should look at the site and validate the script extracted correctly? Wasnt that the plan

Claude: gave the agent the whole pages, and had it say what the import missed. Reported the run’s results.

> OK make the change

> there's a mention of "proram page" but i don't see a link to that. where is it pulling program pages? and it should also link to the event itself, since it should be added right? even though it needs review

Claude: the program pages are the organizer’s own, and had no link. The events are only in the review list, not on the calendar.

> why haven't the been added after review by the agent? isn't that part of the workflow?

Claude: that last step was not built. Offered to add every checked event to the test site’s calendar, unsure ones too, and link each review card to it.

> yes
>
> also i think we want to use the desc from hub rather than program, and only use program if there's no description.
>
> e.g. this is the desc on the sign up page from the [an organization] page you can't see: [one class’s description, pasted]
