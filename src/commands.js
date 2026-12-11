const { SlashCommandBuilder } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a YouTube link or search phrase')
    .addStringOption(option => option.setName('query').setDescription('Song link or search phrase').setRequired(true)),
  new SlashCommandBuilder().setName('247').setDescription('Toggle continuous autoplay after the queue runs out'),
  new SlashCommandBuilder()
    .setName('volume')
    .setDescription('Set music volume from 0 to 200 percent')
    .addIntegerOption(option => option.setName('level').setDescription('Volume percentage (0–200)').setMinValue(0).setMaxValue(200).setRequired(true)),
  new SlashCommandBuilder().setName('skip').setDescription('Skip the current song'),
  new SlashCommandBuilder().setName('forceskip').setDescription('Instantly skip the current song (DJ role required)'),
  new SlashCommandBuilder()
    .setName('setdjrole')
    .setDescription('Set the role allowed to use /forceskip (administrator only)')
    .addRoleOption(option => option.setName('role').setDescription('The DJ role').setRequired(true))
    .setDefaultMemberPermissions('0'),
  new SlashCommandBuilder().setName('stop').setDescription('Stop playback and clear the queue'),
  new SlashCommandBuilder().setName('queue').setDescription('Show the current song queue'),
  new SlashCommandBuilder().setName('nowplaying').setDescription('Show the current song'),
  new SlashCommandBuilder().setName('leave').setDescription('Leave the voice channel'),
].map(command => command.toJSON());

module.exports = commands;
