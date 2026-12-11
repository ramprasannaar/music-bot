# Discord Music Bot

A small Discord bot with slash commands and a per-server song queue. It plays audio from YouTube video links and searches YouTube for plain text queries.

When a track starts, the bot posts a now-playing embed with the current and next queued track, plus buttons for previous, pause/resume, next track, and leave. These buttons can be used by members in the bot's voice channel. Previous replays the most recently finished track from the current bot session.

Use `/247` during a music session to toggle continuous autoplay. Once the human-added queue is empty, the bot searches YouTube for a different song based on the last track and continues playback. Autoplay stays enabled until `/247` is run again, `/stop` is used, or the bot leaves. The bot process must remain online for playback to continue.

## Requirements

- Node.js 20 or newer
- A Discord application and bot
- A server where you can invite the bot

## Setup

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application and add a bot user. Copy the bot token and application ID.
2. Enable **Message Content Intent** only if needed for other features; this bot uses slash commands and does not need it.
3. Invite the bot with the `bot` and `applications.commands` scopes. Grant **View Channels**, **Send Messages**, **Connect**, and **Speak** permissions.
4. Copy `.env.example` to `.env`, then fill in `DISCORD_TOKEN` and `CLIENT_ID`. For immediate command registration in a development server, set `GUILD_ID` to that server's ID.
5. Install dependencies and register slash commands:

   ```sh
   npm install
   npm run register
   npm start
   ```

Keep `.env` private. If a token is exposed, reset it in the Developer Portal.

## Commands

- `/play query:<link or search terms>` — add a YouTube track and join your voice channel
- `/247` — toggle continuous autoplay after the queue runs out
- `/volume level:<0–200>` — set playback volume as a percentage; the setting applies to the current and later tracks in this session
- `/queue` — show the current track and up to ten queued tracks
- `/nowplaying` — show the current track
- `/skip` — start or join a vote to skip the current track. The vote needs one fewer yes vote than the number of human members in the bot's voice channel. Bots do not count; if just one human is connected, the track skips immediately. Each human can vote once per track.
- `/setdjrole role:<role>` — set the server's DJ role (administrator only).
- `/forceskip` — immediately skip the current song (configured DJ role required).
- `/stop` — stop playback and clear the queue
- `/leave` — stop and leave voice

The process must stay running for the bot to remain online. YouTube can change its page and streaming behavior, so playback or search may occasionally need dependency updates.
