require('dotenv').config();
const { Client, GatewayIntentBits, Events, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus,
  VoiceConnectionStatus, entersState, NoSubscriberBehavior } = require('@discordjs/voice');
const ytdl = require('@distube/ytdl-core');
const commands = require('./commands');
const djRoles = new Map();

if (!process.env.DISCORD_TOKEN) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and add your bot token.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const queues = new Map();

function makeQueue(guildId) {
  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
  const queue = { guildId, connection: null, player, tracks: [], current: null, resource: null, volume: 75, starting: false, skipVote: null, controlMessage: null, previousTracks: [] };
  player.on(AudioPlayerStatus.Idle, () => {
    if (queue.current && !queue.advancing) {
      queue.previousTracks.push(queue.current);
      if (queue.previousTracks.length > 25) queue.previousTracks.shift();
    }
    queue.advancing = false;
    if (queue.current) queue.lastFinished = queue.current;
    queue.current = null;
    queue.resource = null;
    queue.skipVote = null;
    void refreshNowPlaying(queue);
    void playNext(queue);
  });
  player.on('error', error => {
    console.error(`[${guildId}] Audio playback error:`, error.message);
    queue.current = null;
    queue.resource = null;
    queue.skipVote = null;
    queue.advancing = false;
    void refreshNowPlaying(queue);
    void playNext(queue);
  });
  queues.set(guildId, queue);
  return queue;
}

async function playNext(queue) {
  if (queue.starting || queue.player.state.status !== AudioPlayerStatus.Idle) return;
  const track = queue.tracks.shift();
  if (!track) {
    if (queue.autoPlay && queue.lastFinished && !queue.autoGenerating) void queueAutoTrack(queue);
    return;
  }
  queue.starting = true;
  queue.current = track;
  try {
    const stream = ytdl(track.url, { filter: 'audioonly', quality: 'highestaudio', highWaterMark: 1 << 25 });
    const resource = createAudioResource(stream, { inlineVolume: true });
    resource.volume.setVolume(queue.volume / 100);
    queue.resource = resource;
    queue.player.play(resource);
    await publishNowPlaying(queue, track.textChannel);
  } catch (error) {
    console.error('Could not play track:', error.message);
    await track.textChannel.send(`I couldn't play **${track.title}**. Skipping to the next song.`).catch(() => {});
    queue.current = null;
    queue.starting = false;
    void playNext(queue);
    return;
  }
  queue.starting = false;
}

function playerIsPaused(queue) {
  return queue.player.state.status === AudioPlayerStatus.Paused;
}

function controlComponents(queue) {
  const paused = playerIsPaused(queue);
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('music:previous').setLabel('Previous').setEmoji('⏮️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music:toggle').setLabel(paused ? 'Resume' : 'Pause').setEmoji(paused ? '▶️' : '⏸️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('music:next').setLabel('Next track').setEmoji('⏭️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music:leave').setLabel('Leave').setEmoji('👋').setStyle(ButtonStyle.Danger),
  )];
}

function nowPlayingEmbed(queue) {
  const track = queue.current;
  const next = queue.tracks[0];
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🎶 Now Playing')
    .setDescription(track ? `**[${track.title}](${track.url})**` : 'Nothing is playing right now.')
    .addFields(
      { name: 'Status', value: playerIsPaused(queue) ? 'Paused' : track ? 'Playing' : 'Idle', inline: true },
      { name: 'Up Next', value: next ? `[${next.title}](${next.url})` : 'Nothing queued', inline: true },
      { name: 'Autoplay', value: queue.autoPlay ? 'On' : 'Off', inline: true },
      { name: 'Volume', value: `${queue.volume}%`, inline: true },
    )
    .setFooter({ text: 'Use the buttons to control playback' });
}

async function publishNowPlaying(queue, channel) {
  const payload = { embeds: [nowPlayingEmbed(queue)], components: controlComponents(queue) };
  if (queue.controlMessage) {
    try {
      await queue.controlMessage.edit(payload);
      return;
    } catch {
      queue.controlMessage = null;
    }
  }
  queue.controlMessage = await channel.send(payload);
}

async function refreshNowPlaying(queue) {
  if (!queue.controlMessage) return;
  await queue.controlMessage.edit({ embeds: [nowPlayingEmbed(queue)], components: controlComponents(queue) }).catch(() => {
    queue.controlMessage = null;
  });
}

async function queueAutoTrack(queue) {
  queue.autoGenerating = true;
  const seed = queue.lastFinished;
  try {
    const query = `songs similar to ${seed.title}`;
    const track = await resolveTrack(query, new Set([seed.url, ...(queue.autoSeen || [])]));
    if (!queue.autoPlay) return;
    queue.autoSeen ||= new Set();
    queue.autoSeen.add(track.url);
    if (queue.autoSeen.size > 50) queue.autoSeen.delete(queue.autoSeen.values().next().value);
    queue.tracks.push({ ...track, textChannel: seed.textChannel, autoGenerated: true });
    await refreshNowPlaying(queue);
    void playNext(queue);
  } catch (error) {
    console.error(`[${queue.guildId}] Autoplay recommendation failed:`, error.message);
    await seed.textChannel.send('I could not find a similar song for autoplay. I will try again shortly while `/247` is enabled.').catch(() => {});
    if (queue.autoPlay) {
      queue.autoRetryTimer = setTimeout(() => {
        queue.autoRetryTimer = null;
        queue.autoGenerating = false;
        if (queue.autoPlay && queue.player.state.status === AudioPlayerStatus.Idle && queue.tracks.length === 0) void queueAutoTrack(queue);
      }, 30_000);
    }
  } finally {
    if (!queue.autoRetryTimer) queue.autoGenerating = false;
  }
}

async function handleMusicButton(interaction) {
  const queue = queues.get(interaction.guildId);
  if (!queue) return interaction.reply({ content: 'There is no active music session.', ephemeral: true });
  const botChannelId = queue.connection?.joinConfig.channelId;
  if (interaction.member.voice?.channelId !== botChannelId) {
    return interaction.reply({ content: 'Join my voice channel to use these controls.', ephemeral: true });
  }

  switch (interaction.customId) {
    case 'music:toggle':
      if (queue.player.state.status === AudioPlayerStatus.Paused) {
        queue.player.unpause();
        await interaction.update({ embeds: [nowPlayingEmbed(queue)], components: controlComponents(queue) });
      } else if (queue.player.state.status === AudioPlayerStatus.Playing) {
        queue.player.pause();
        await interaction.update({ embeds: [nowPlayingEmbed(queue)], components: controlComponents(queue) });
      } else {
        await interaction.reply({ content: 'There is no track to pause or resume.', ephemeral: true });
      }
      return;
    case 'music:next':
      if (!queue.current) return interaction.reply({ content: 'There is no track to skip.', ephemeral: true });
      queue.advancing = true;
      queue.skipVote = null;
      queue.player.stop(true);
      await interaction.deferUpdate();
      return;
    case 'music:previous': {
      if (!queue.previousTracks.length) return interaction.reply({ content: 'There is no previous track in this session.', ephemeral: true });
      const previous = queue.previousTracks.pop();
      if (queue.current) queue.tracks.unshift(queue.current);
      queue.tracks.unshift(previous);
      queue.advancing = true;
      queue.skipVote = null;
      if (queue.player.state.status === AudioPlayerStatus.Idle) void playNext(queue);
      else queue.player.stop(true);
      await interaction.deferUpdate();
      return;
    }
    case 'music:leave':
      queue.autoPlay = false;
      if (queue.autoRetryTimer) clearTimeout(queue.autoRetryTimer);
      queue.autoRetryTimer = null;
      queue.tracks.length = 0;
      queue.skipVote = null;
      queue.advancing = true;
      queue.player.stop(true);
      queue.connection?.destroy();
      queues.delete(interaction.guildId);
      await interaction.update({ embeds: [new EmbedBuilder().setColor(0x5865f2).setDescription('👋 Left the voice channel.')], components: [] });
      return;
  }
}

async function resolveTrack(query, excludeUrls = new Set()) {
  if (ytdl.validateURL(query)) {
    const info = await ytdl.getInfo(query);
    return { title: info.videoDetails.title, url: info.videoDetails.video_url };
  }
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!response.ok) throw new Error('YouTube search is unavailable right now.');
  const html = await response.text();
  const results = [...html.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]*?"title":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/g)];
  const match = results.find(result => !excludeUrls.has(`https://www.youtube.com/watch?v=${result[1]}`));
  if (!match) throw new Error('No new matching YouTube video was found.');
  return { url: `https://www.youtube.com/watch?v=${match[1]}`, title: JSON.parse(`"${match[2]}"`) };
}

async function ensureVoice(interaction, queue) {
  const memberChannel = interaction.member.voice?.channel;
  if (!memberChannel) throw new Error('Join a voice channel first.');
  const existingChannel = queue.connection?.joinConfig.channelId;
  if (existingChannel && existingChannel !== memberChannel.id) {
    throw new Error('I am already playing in another voice channel.');
  }
  if (!queue.connection) {
    queue.connection = joinVoiceChannel({
      channelId: memberChannel.id,
      guildId: interaction.guildId,
      adapterCreator: interaction.guild.voiceAdapterCreator,
      selfDeaf: true,
    });
    queue.connection.subscribe(queue.player);
    queue.connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(queue.connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(queue.connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        queue.connection.destroy();
        queues.delete(queue.guildId);
      }
    });
  }
  await entersState(queue.connection, VoiceConnectionStatus.Ready, 20_000);
}

client.once(Events.ClientReady, readyClient => {
  console.log(`Ready as ${readyClient.user.tag}`);
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const name = interaction.commandName;
  try {
    if (name === 'play') {
      await interaction.deferReply();
      const queue = queues.get(interaction.guildId) || makeQueue(interaction.guildId);
      await ensureVoice(interaction, queue);
      const track = await resolveTrack(interaction.options.getString('query', true));
      queue.tracks.push({ ...track, textChannel: interaction.channel });
      const position = queue.tracks.length + (queue.current ? 1 : 0);
      await interaction.editReply(`Added **${track.title}** to the queue${position > 1 ? ` at position ${position}` : ''}.`);
      await refreshNowPlaying(queue);
      void playNext(queue);
      return;
    }

    const queue = queues.get(interaction.guildId);
    if (name === '247') {
      if (!queue) return interaction.reply({ content: 'Start playback with `/play` first, then use `/247` to keep music going after the queue ends.', ephemeral: true });
      queue.autoPlay = !queue.autoPlay;
      if (!queue.autoPlay && queue.autoRetryTimer) {
        clearTimeout(queue.autoRetryTimer);
        queue.autoRetryTimer = null;
        queue.autoGenerating = false;
      }
      if (queue.autoPlay && !queue.current && queue.player.state.status === AudioPlayerStatus.Idle) void playNext(queue);
      await refreshNowPlaying(queue);
      return interaction.reply(queue.autoPlay
        ? '🔁 Autoplay is on. When the queue runs out, I will search for a song similar to the last track and keep playing.'
        : '⏹️ Autoplay is off. I will stop when the queue runs out.');
    }
    if (name === 'volume') {
      if (!queue) return interaction.reply({ content: 'Start a music session with `/play` first.', ephemeral: true });
      queue.volume = interaction.options.getInteger('level', true);
      if (queue.resource?.volume) queue.resource.volume.setVolume(queue.volume / 100);
      await refreshNowPlaying(queue);
      return interaction.reply(`🔊 Music volume set to **${queue.volume}%**.`);
    }
    if (name === 'queue') {
      if (!queue || (!queue.current && queue.tracks.length === 0)) return interaction.reply('The queue is empty. Use `/play` to add a song.');
      const lines = queue.tracks.slice(0, 10).map((track, index) => `${index + 1}. [${track.title}](${track.url})`);
      const current = queue.current ? `**Now playing:** [${queue.current.title}](${queue.current.url})` : '**Nothing is playing right now.**';
      return interaction.reply(`${current}${lines.length ? `\n\n**Up next:**\n${lines.join('\n')}` : ''}${queue.tracks.length > 10 ? `\n…and ${queue.tracks.length - 10} more.` : ''}`);
    }
    if (name === 'nowplaying') {
      if (!queue?.current) return interaction.reply('Nothing is playing right now.');
      return interaction.reply(`🎶 Now playing: **[${queue.current.title}](${queue.current.url})**`);
    }
    if (name === 'skip') {
      if (!queue?.current) return interaction.reply('There is no song to skip.');
      const voiceChannelId = queue.connection?.joinConfig.channelId;
      const voiceChannel = voiceChannelId && interaction.guild.channels.cache.get(voiceChannelId);
      if (!voiceChannel?.isVoiceBased()) return interaction.reply('I could not find the voice channel playing this song.');

      // Only humans in the bot's current voice channel count toward the vote.
      const listeners = voiceChannel.members.filter(member => !member.user.bot);
      if (!listeners.has(interaction.user.id)) {
        return interaction.reply({ content: 'Join my voice channel to vote to skip.', ephemeral: true });
      }

      const needed = Math.max(1, listeners.size - 1);
      if (needed === 1) {
        const title = queue.current.title;
        queue.skipVote = null;
        queue.advancing = true;
        queue.player.stop(true);
        return interaction.reply(`⏭️ Skipped **${title}**. Only one human listener is connected, so no vote was needed.`);
      }

      // Start a fresh vote for each track. If the listener count changes, update
      // the threshold and discard votes from members who left the channel.
      let vote = queue.skipVote;
      if (!vote || vote.track !== queue.current) {
        vote = { track: queue.current, channelId: voiceChannel.id, voters: new Set() };
        queue.skipVote = vote;
      }
      vote.channelId = voiceChannel.id;
      for (const voterId of vote.voters) {
        if (!listeners.has(voterId)) vote.voters.delete(voterId);
      }
      vote.voters.add(interaction.user.id);

      if (vote.voters.size >= needed) {
        const title = queue.current.title;
        queue.skipVote = null;
        queue.advancing = true;
        queue.player.stop(true);
        return interaction.reply(`⏭️ Skip vote passed (${needed}/${listeners.size} votes). Skipped **${title}**.`);
      }
      return interaction.reply(`🗳️ Skip vote: **${vote.voters.size}/${needed}** votes. ${needed - vote.voters.size} more needed to skip.`);
    }
    if (name === 'setdjrole') {
      if (!interaction.memberPermissions?.has('Administrator')) {
        return interaction.reply({ content: 'Only a server administrator can set the DJ role.', ephemeral: true });
      }
      const role = interaction.options.getRole('role', true);
      djRoles.set(interaction.guildId, role.id);
      return interaction.reply(`🎧 ${role} is now the DJ role. Members with this role can use /forceskip.`);
    }
    if (name === 'forceskip') {
      const roleId = djRoles.get(interaction.guildId);
      if (!roleId) return interaction.reply({ content: 'A DJ role has not been set. Ask a server administrator to run /setdjrole.', ephemeral: true });
      if (!interaction.member.roles?.cache?.has(roleId)) {
        return interaction.reply({ content: 'You need the configured DJ role to use /forceskip.', ephemeral: true });
      }
      if (!queue?.current) return interaction.reply('There is no song to skip.');
      const title = queue.current.title;
      queue.skipVote = null;
      queue.advancing = true;
      queue.player.stop(true);
      return interaction.reply(`⏭️ **${title}** was force skipped by ${interaction.user}.`);
    }
    if (name === 'stop') {
      if (!queue) return interaction.reply('Nothing is playing right now.');
      queue.autoPlay = false;
      if (queue.autoRetryTimer) clearTimeout(queue.autoRetryTimer);
      queue.autoRetryTimer = null;
      queue.autoGenerating = false;
      queue.tracks.length = 0;
      queue.advancing = true;
      queue.player.stop(true);
      await refreshNowPlaying(queue);
      return interaction.reply('⏹️ Playback stopped and the queue was cleared.');
    }
    if (name === 'leave') {
      if (!queue) return interaction.reply('I am not in a voice channel.');
      queue.autoPlay = false;
      if (queue.autoRetryTimer) clearTimeout(queue.autoRetryTimer);
      queue.autoRetryTimer = null;
      queue.tracks.length = 0;
      queue.advancing = true;
      queue.player.stop(true);
      queue.connection?.destroy();
      queues.delete(interaction.guildId);
      if (queue.controlMessage) await queue.controlMessage.edit({ embeds: [new EmbedBuilder().setColor(0x5865f2).setDescription('👋 Left the voice channel.')], components: [] }).catch(() => {});
      return interaction.reply('👋 Left the voice channel.');
    }
    if (commands.some(command => command.name === name)) return interaction.reply('That command is not available.');
  } catch (error) {
    console.error(`/${name} failed:`, error);
    const message = `⚠️ ${error.message || 'Something went wrong.'}`;
    if (interaction.deferred || interaction.replied) await interaction.followUp({ content: message, ephemeral: true }).catch(() => {});
    else await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
  }
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isButton() || !interaction.customId.startsWith('music:')) return;
  try {
    await handleMusicButton(interaction);
  } catch (error) {
    console.error('Music control button failed:', error);
    const message = { content: `⚠️ ${error.message || 'Something went wrong.'}`, ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(message).catch(() => {});
    else await interaction.reply(message).catch(() => {});
  }
});

client.login(process.env.DISCORD_TOKEN);
