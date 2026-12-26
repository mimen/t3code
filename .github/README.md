<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/sprout/logo-dark.svg">
  <img alt="SproutCode" width="275" src="../assets/sprout/logo-light.svg">
</picture>

An unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code) built around the idea of working with a personal team of AI agents. <!-- features: branding -->

[Download for Apple silicon](https://github.com/mimen/sproutcode/releases) · [Installation and documentation](#installation-and-documentation)

_T3 Tools, Inc. has no affiliation with SproutCode and does not maintain, endorse or sponsor it._

I'm [Milad](https://github.com/mimen). I used to think anyone running more than a handful of AI agents with dedicated roles was LARPing.

Today I run 71 of them.

As models have gotten better and tools like T3 Code have made it possible to run dozens of agents concurrently, I've found myself delegating an increasingly large portion of my life to them. I use agents just as much to run my companies and manage my personal life as I do to design websites and build software.

One of my agents manages my music library. It reconciles tracks I discover on Spotify and SoundCloud, helps me acquire them through Beatport and Bandcamp, and automatically imports my purchases into rekordbox, organized by their metadata. When I sit down with my library, I get to spend my time listening to music and curating it.

Another manages the computers all of these agents run on. Another manages the AI subscriptions that power them.

At some point, I started actively looking for areas of my life that didn't have an agent responsible for them.

That's where things got interesting.

The more work I delegated, the more time I found myself spending coordinating agents, relaying information between them, catching up on conversations and figuring out which ones actually needed my attention.

I wanted to be able to spend an entire afternoon building something in one thread without spending the evening catching up on the other 70.

That's why I built SproutCode.

<details>
<summary>Contents</summary>

## Contents

| Section                                                                                       | What it covers                                                           |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [An Inbox for your agents](#an-inbox-for-your-agents)                                         | Answer requests across projects or in the original thread.               |
| [Bots are ordinary threads, but built to last.](#bots-are-ordinary-threads-but-built-to-last) | Give a thread a standing role and a schedule.                            |
| [The right information, in the right hands](#the-right-information-in-the-right-hands)        | Route information from everyday conversations to the bots that need it.  |
| [Bring the work into the conversation](#bring-the-work-into-the-conversation)                 | Review work in an interface built for the task.                          |
| [A day with SproutCode](#a-day-with-sproutcode)                                               | See what needs your attention today.                                     |
| [Inside a 71-bot setup](#inside-a-71-bot-setup)                                               | Explore the roles and handoffs in a working system.                      |
| [Building on T3 Code](#building-on-t3-code)                                                   | Follow upstream updates and try individual patches.                      |
| [Installation and documentation](#installation-and-documentation)                             | Find downloads, setup instructions, the feature reference and licensing. |

</details>

## An Inbox for your agents

Imagine you're working with an agent on a new feature for your ticketing platform.

Meanwhile, another agent has been reconciling ticket sales for an upcoming event. It's discovered that the venue has included twelve complimentary staff passes in its paid attendance figures. It's checked both reports, identified the discrepancy and prepared a recommendation.

There's really only one thing left for you to do.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-inbox-dark.png">
  <img alt="The Ticketing bot flags 12 staff passes counted as paid tickets and proposes a correction to the venue report." src="readme/sprout-inbox.png">
</picture>

_The screenshots use sample data for Sundial, a fictional event._

The **Inbox** brings together everything your agents need from you, with enough context to make a decision on the spot.

Answer a question, compare options, review a message before sending it, review and merge a pull request, complete a physical task or find time for a meeting.

SproutCode introduces a shared [asynchronous question tool](../apps/server/src/mcp/toolkits/thread/forkInbox.ts) across its supported agent harnesses, inspired by [Codex's question picker](https://github.com/openai/codex/blob/main/codex-rs/core/src/tools/handlers/request_user_input_spec.rs). Agents can continue working independently while awaiting a response.

Every request also lives in its original thread. If you're already working with that agent, answer it there. If you need more context, open the conversation and pick up exactly where the agent left off.

<details>
<summary>See the ticket count discrepancy in its original thread</summary>

The venue reported 854 paid tickets. The ticketing export shows 842 paid tickets and 12 staff passes. Review the discrepancy in the original thread or answer the same question in the Inbox.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-thread-dark.png">
  <img alt="The ticketing thread offers to separate staff passes in the draft or flag the discrepancy for the venue." src="readme/sprout-thread.png">
</picture>

</details>

## Bots are ordinary threads, but built to last.

Some conversations have a natural conclusion. Others become increasingly valuable over time.

An agent that has spent weeks working on your infrastructure has accumulated a useful understanding of your machines, their dependencies, the problems you've encountered and how you prefer to resolve them. There's a good chance you'll need that expertise again.

SproutCode calls these long-running agents **bots**.

Give a bot a standing responsibility, a brief and a schedule. Read its history, inspect its tool calls and steer it like any other project thread. Turn an existing conversation into a bot when its responsibilities extend beyond the original task.

Bots can delegate work to one another and exchange information without immediately starting a new run. Routine updates accumulate until the next scheduled wake-up. Urgent messages can wake a bot immediately.

In a well-configured system, you might go weeks without opening a particular bot's thread. Its work continues, and anything that requires your attention finds its way to the Inbox.

## The right information, in the right hands

An agent responsible for an event is only as useful as its understanding of what's happening with that event.

A venue changes its production schedule over email. A teammate makes a commitment during a meeting. A vendor confirms a delivery over text. Each of those conversations changes what the agent needs to know.

**Inflow bots** are responsible for turning those streams of information into context for the rest of the organization.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-routing-dark.png">
  <img alt="A Bots map showing Email routing a venue confirmation to Production, a revised export to Ticketing and an invoice to Finance." src="readme/sprout-routing.png">
</picture>

Almost anything can be a useful source of information. Messages, emails, meeting transcripts, photos, bookmarks and content saved across social platforms.

Sometimes the most valuable piece of context is why you saved something in the first place.

Save a video of a nightclub and an agent might ask what caught your attention. Was it the lighting installation? The venue itself? The typography on the promotional campaign?

Each answer sends that reference somewhere different, where an agent can make use of it in future work.

Even doomscrolling gets a little more productive.

## Bring the work into the conversation

Once agents understand their responsibilities, they can anticipate what comes next.

When a graphic designer delivers artwork for an event and the artwork is approved, the next step is already known. The website, ticketing platforms and social channels each require their own dimensions.

The agent prepares those files automatically.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-campaign-dark.png">
  <img alt="After approval, the agent previews three sizes of the designer's artwork and asks whether to save them to the campaign folder." src="readme/sprout-campaign.png">
</picture>

This is where **generative UI** becomes particularly useful.

Using [T3 Code's inline HTML renderer](../apps/server/src/mcp/toolkits/html/tools.ts), agents can build custom interfaces around the work they're doing. Compare artwork at its intended dimensions, explore financial projections, inspect a deployment or review a proposed schedule.

Pair that interface with an asynchronous request and the entire review process can happen inside SproutCode.

The agent chooses how best to present the work. You decide what happens next.

## A day with SproutCode

With enough agents working in the background, even an Inbox can become overwhelming.

**Today** brings together your calendar, outstanding decisions, project priorities and the people waiting on you in a single daily briefing.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-today-dark.png">
  <img alt="Today links priorities to Inbox requests and shows three appointments on a timeline, with a gap from 12:30 to 3:30 PM." src="readme/sprout-today.png">
</picture>

Each recommendation links directly to the underlying requests. As you work through them, the briefing updates to reflect what's been resolved.

## Inside a 71-bot setup

Who needs to know when a venue moves load-in by two hours?

The bot that reads the email knows what changed. The bot responsible for the event knows which teams it affects. The production bot knows whether the crew can make the new call time. If everyone can, the schedule gets updated. If the crew is already booked, you get a decision in your Inbox.

That division of responsibility is what makes a large team of bots practical. Here are a few of the roles in this setup and how they work together.

<details>
<summary><strong>Event production</strong> · Coordinate production, ticketing and finance</summary>

Each event has its own project and a bot responsible for it. That bot keeps track of the timeline and makes sure changes reach everyone they affect. When Ticketing corrects the paid attendance figure, Finance gets the revised count before it settles with the venue.

</details>

<details>
<summary><strong>Scheduling</strong> · Turn a plan to meet into a booking</summary>

When a meeting ends with "let's catch up next week," the bot that processes the notes passes the commitment to Scheduling. Scheduling checks your calendar and prepares a personal Cal.com booking link to share.

If someone asks for a few specific times, you can offer openings directly. Here, the venue manager wants a 30-minute walkthrough. Adjust either window, then choose **Draft message** to review the reply. Both times stay open until a meeting is booked.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-walkthrough-dark.png">
  <img alt="Two open half hours on the calendar and a Draft message button for replying to the venue manager." src="readme/sprout-walkthrough.png">
</picture>

</details>

<details>
<summary><strong>Infrastructure and AI subscriptions</strong> · Keep the fleet running</summary>

When work slows down, the infrastructure bot checks connectivity between machines, traces memory and CPU spikes to individual processes and flags signs of failure.

A separate bot tracks usage limits and reset dates across AI subscriptions. It looks for capacity going unused on one plan while another is hitting its limit, and keeps track of which models providers are introducing or retiring.

</details>

<details>
<summary><strong>Design and engineering</strong> · Carry what you learn into the next project</summary>

Remember the nightclub video? If the typography caught your eye, the Lead Designer can keep it as a reference alongside your feedback. When a preference comes up across projects, the designer writes it into your personal `design.md` so the next project starts with that guidance.

The Principal Engineer does the same for engineering decisions. It maintains shared instructions, reviews low-risk pull requests from teammates and agents, and flags changes that need a closer look.

</details>

<details>
<summary><strong>Personal and business finances</strong> · Catch changes in recurring expenses</summary>

A bot compares recurring charges across personal and business accounts. If a subscription gets more expensive, it can bring the previous rate, the new rate and the relevant charges to the Inbox. It also checks for services you're paying for twice.

</details>

<details>
<summary><strong>Health</strong> · Prepare for appointments</summary>

Health bots keep track of appointments, routines and supplements. Before a visit, they can pull together what changed since the last appointment and help you prepare questions for your clinician.

</details>

<details>
<summary><strong>Home automation</strong> · Follow a repair through to completion</summary>

Home Assistant reports a low battery. The smart home bot identifies the sensor, tells you where to find it and checks which battery it takes. Replace it and choose **Mark done**. You can leave a note if needed. The bot can then verify that the sensor reconnects.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-sensor-dark.png">
  <img alt="A battery replacement task lists the sensor location and battery type. Notes are optional." src="readme/sprout-sensor.png">
</picture>

</details>

To build a team of your own, start with a job you keep doing by hand. Write down what the bot owns, where it gets its information and when it should involve you. Review its work regularly. If you keep forwarding the same update between two bots, teach them to make that handoff themselves.

## Building on T3 Code

T3 Code is one of the best pieces of software I've ever used. I want to contribute to the project, so I maintain SproutCode with two goals in mind. It should be easy to bring T3 Code's improvements into SproutCode, and just as easy for its maintainers to pick up an idea from here.

Most features live in files owned by the fork. Small hooks connect them to T3 Code, and [FORK.md](../FORK.md) records why each upstream file changed. A nightly job merges upstream releases in order on a separate branch and runs the [fork checks](../scripts/fork/check.sh) before updating `main`. [How updates work](UPGRADES.md) walks through a real merge.

Going the other way, [`/settle`](UPSTREAM.md#settle-from-the-composer) is a good place to start. It calls T3 Code's existing Settle action from the composer. Maintainers can cherry-pick the change in one commit without taking on the bot or Inbox code.

<details>
<summary>Finish the project thread with /settle</summary>

Once the resized files are in the campaign folder, type `/settle` to close out the thread without sending another message.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme/sprout-settle-dark.png">
  <img alt="After exporting the artwork, typing /settle offers to settle the thread without sending a message." src="readme/sprout-settle.png">
</picture>

</details>

The [feature log](UPSTREAM.md) links each candidate to its source, identifies changes that depend on the rest of the fork and records which patches have been tested against which upstream revisions.

## Installation and documentation

For a new install on an Apple silicon Mac, choose the **arm64 disk image** in the [newest release](https://github.com/mimen/sproutcode/releases).

If you already have SproutCode, the desktop updater installs the latest release when you quit. Existing threads, settings and paired devices carry over from the earlier fork. If you're using the iPhone build, update it through TestFlight.

The [contributor checks](../scripts/fork/rules.ts) protect the fork’s hooks. The [desktop identity](../apps/desktop/src/app/DesktopAppIdentity.ts) keeps the fork separate from upstream. <!-- features: fork-rules identity -->

**For T3 Code maintainers** · Start with [`/settle`](UPSTREAM.md#settle-from-the-composer). It calls the existing Settle action and can be cherry-picked independently. The [feature log](UPSTREAM.md) lists isolated patches, test commands and upstream revisions.

To run SproutCode from source, clone [this fork](https://github.com/mimen/sproutcode) and follow the [development guide](../docs/operations/00_development.md#first-checkout).

### Set up your first bot

When a project thread has context worth keeping, choose **Bots → Make this thread a bot…**. This runs `/make-bot`, a separately installed skill that turns the thread's history into a reusable brief. Give it a schedule and connect the services it needs. The roles and integrations described above are examples you can configure in your own setup.

### Feature reference

<details>
<summary><strong>Bots and Inbox</strong> · Collaborators, handoffs, drafts and notifications</summary>

#### Bots

A bot's brief lives in a folder you choose. Find bots in the sidebar on desktop and web or in the Bots tab on mobile. Open **All bots** beside the sidebar to search by name or browse a group. Each team has its own heading, even when its lead reports to another bot. <!-- features: bots bot-rails bots-tab -->

- Group bots under a parent and open the map to see which bots hand work to each other.
- Open **Bots** in a thread's menu to choose collaborators. Collaborators share a thread. Each gets one note about new activity on its next run. <!-- features: owner-item collab -->
- An agent can leave a bot a message without waking it. A bot that hits a subscription limit can move to another subscription.

#### Today

A bot writes a short briefing around your schedule. See what needs a decision, who's waiting, which projects it affects and what is falling behind. Open a recommendation to review the original Inbox items together. Today crosses it off when you answer the last one. <!-- features: today -->

#### Inbox

With SproutCode's Model Context Protocol (MCP) tools enabled, agents use [`t3_ask_user`](../apps/server/src/mcp/toolkits/thread/forkInbox.ts) to ask a question. The tool returns a request ID immediately. Answer in the Inbox or in the conversation on desktop, web or mobile. The answer arrives as a message in the original thread. <!-- features: inbox -->

- Switch to **Quick** for short decisions. Snooze an item (including natural-language times on desktop and web), revisit it in History or undo an answer. <!-- features: natural-snooze -->
- Rate a bot's reports to help it decide what to send next.
- When a bot links a question to Messages or Slack, replying there prompts it to check what you settled. An unclear reply leaves the question open.
- Most questions stay out of phone notifications. On a bot's thread, a question left unanswered for an hour stops holding up its other work. <!-- features: urgent-picker-push stale-picker -->

| When an agent needs | You can                                                      |
| ------------------- | ------------------------------------------------------------ |
| A decision          | Pick one or more options, compare previews or write a reply. |
| A meeting time      | Edit your availability and draft a reply for review.         |
| A message reviewed  | Review, edit and send a draft with the Comma integration.    |
| A physical task     | Mark it done, with an optional note.                         |
| Access to a service | Complete the sign-in and let the agent resume.               |
| A code review       | Inspect a pull request and merge it from the item or chat.   |

#### Message drafts

With the Comma messaging integration, agents can prepare drafts for review. Edit, send or discard a draft directly in the thread. Only you can send it. <!-- features: comma-drafts -->

</details>

<details>
<summary><strong>Threads and appearance</strong> · Shortcuts, playback, tabs and the pixel forest</summary>

#### Threads

- Pick `/settle` from the slash menu or send it as the whole message. Settled threads appear as individual rows. Unsettle one to return it to its group. <!-- features: settle-command flat-settled -->
- A one-shot thread stays open if it's pinned, still busy or waiting for an answer. <!-- features: one-shot -->
- Use `/q` for open questions and the droplet (`/squeeze`) to look for unfinished work. Codex receives `$q` and `$squeeze` automatically. Nitro offers **Squeeze thread** under **+**. These shortcuts require the corresponding skills to be installed separately. <!-- features: questions-button -->
- Start a thread on a machine you choose and move it into a project later. <!-- features: scratch-machine thread-project-move -->
- Thread rows can show a separate pin, display status as an icon and omit the project label when there's no project. <!-- features: pin-chip compact-status no-project-label -->
- Seek through an audio attachment in chat. Playing another preview pauses the first and keeps its place. <!-- features: audio-seek single-audio -->
- Set an ordered fallback list for thread titles and other generated text under **Settings → Threads → Text generation** (defaulting to Gemini Helium → Claude Sonnet 5.6 → GPT-6.2 Sol) so a rate-limited or unavailable provider automatically falls through to the next model. <!-- features: text-generation-fallbacks -->

#### Sidebar header

The pixel forest follows your local clock on desktop and web. The sun comes up at 6 AM and the moon at 6 PM. Choose **Automatic**, **Day** or **Night** in **Settings → Appearance → Advanced → Sidebar header**. The SproutCode name uses the same type size as the project in the breadcrumb. <!-- features: branding -->

An underline marks the active view in groups of tabs, including **Queue** and **History** in the Inbox. <!-- features: flat-tabs -->

</details>

<details>
<summary><strong>Tools for agents</strong> · Search, scheduling and work across projects</summary>

#### Tools for agents

- **Thread search** also covers archived threads, messages from other agents and the answers you gave to questions. <!-- features: fleet-search -->
- **Delegation** can target another project on the same machine. <!-- features: cross-project-delegate -->
- **Scheduled tasks** can each name their model and an optional gate script that skips runs unless it exits 0. <!-- features: scheduled-task-model scheduled-task-gate-script -->
- **New thread notices** can go to one thread you pick. <!-- features: new-thread-notify -->
- **Sender device.** Agents can tell which of your devices a message came from. <!-- features: device-sender -->
- **`t3 thread send --mode`** chooses how a message is delivered to a busy thread. <!-- features: cli-send-mode -->
- **Safer tools.** Thread tools reject unknown fields so a typo can't direct work to the wrong thread. <!-- features: strict-thread-target -->

If an agent process crashes mid-task, the server can resume it up to three times. A deliberate stop stays stopped. The resumed agent is told which actions may already have happened. <!-- features: crash-resume server -->

</details>

### License and support

SproutCode is an independent fork without a support channel. For the original app, see [T3 Code downloads](https://t3.codes/download) and the [upstream README](../README.md).

The source code is [MIT licensed](../LICENSE), like the original. The T3 Code name and logos belong to T3 Tools, Inc. See their [trademark policy](../TRADEMARK.md).

<!--
Internal changes, not features. scripts/fork/readme-check.sh reads this list too.
features: live-turn-guard auto-update env-name upstream-catalogs mobile-channel apple-speech-skip pairing-hash mock-allowlist antigravity-env-strip fork-default-origin test-harness-provider-safety
-->
