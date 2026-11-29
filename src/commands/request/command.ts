import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ComponentType,
  DiscordjsErrorCodes,
  Message,
  MessageFlags,
  StringSelectMenuBuilder,
} from 'discord.js';
import { Command } from '../../types/Command';
import { existingStatus, requestableSeasons, seerrClient } from './seerr';

const noMentions = { parse: [], repliedUser: false };

async function announceRequest(message: Message, confirmation: string, link: string) {
  const { notificationServerId, notificationChannelName } = process.env;
  if (!notificationServerId && !notificationChannelName) return;
  if (!notificationServerId || !notificationChannelName) throw new Error('Incomplete notification channel settings');
  const guild = await message.client.guilds.fetch(notificationServerId);
  const channels = await guild.channels.fetch();
  const matches = channels.filter(
    (channel) =>
      channel?.name === notificationChannelName &&
      (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
  );
  const channel = matches.first();
  if (matches.size !== 1 || !channel?.isSendable()) throw new Error('Could not identify the notification channel');
  await channel.send({
    content: `${confirmation} · ${link}`,
    flags: MessageFlags.SuppressEmbeds,
    allowedMentions: noMentions,
  });
}

function picker(id: string, options: { label: string; value: string; description?: string }[], multiple = false) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(id)
    .setOptions(options)
    .setMaxValues(multiple ? options.length : 1);
  const cancel = new ButtonBuilder().setCustomId(`${id}-cancel`).setLabel('Cancel').setStyle(ButtonStyle.Secondary);
  return [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu),
    new ActionRowBuilder<ButtonBuilder>().addComponents(cancel),
  ];
}

async function selection(prompt: Message, id: string, author: string) {
  const interaction = await prompt.awaitMessageComponent<ComponentType.Button | ComponentType.StringSelect>({
    time: 120000,
    filter: async (click) => {
      if (click.customId !== (click.isButton() ? `${id}-cancel` : id)) return false;
      if (click.user.id === author) return true;
      await click
        .reply({
          content: 'Only the person who started this request can use this menu.',
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});
      return false;
    },
  });
  if (interaction.isButton()) {
    await interaction.update({ content: 'Request cancelled.', components: [] });
    return null;
  }
  await interaction.update({ components: [] });
  return interaction.values;
}

const command: Command = {
  name: 'request',
  description: 'Request a movie or TV season from Seerr',
  usage: '[invocation] <movie or show title>',
  enabled: true,
  async execute(message, args) {
    let prompt: Message;
    let submitting = false;
    let operation = 'start';
    let link = '';
    try {
      const { SEERR_API_KEY } = process.env;
      if (!SEERR_API_KEY) {
        await message.reply('Media requests haven’t been configured yet.');
        return;
      }
      const query = args.join(' ').trim();
      if (!query) {
        await message.reply(
          `Enter a movie or show title, for example \`${process.env.defaultPrefix ?? '.'}request Dune\`.`
        );
        return;
      }
      const api = seerrClient(SEERR_API_KEY);
      operation = 'search Seerr';
      const titles = await api.search(query);
      operation = 'show title picker';
      if (!titles.length) {
        await message.reply('No matching movies or shows found. Try another title.');
        return;
      }
      prompt = await message.reply({
        content: 'Which title would you like to request?',
        allowedMentions: noMentions,
        components: picker(
          'title',
          titles.map((t, i) => ({
            label: t.label.slice(0, 100),
            value: String(i),
            description: t.mediaType === 'movie' ? 'Movie' : 'TV show',
          }))
        ),
      });
      const choose = (id: string) => selection(prompt, id, message.author.id);
      const selectedTitle = await choose('title');
      if (!selectedTitle) return;
      const title = titles[Number(selectedTitle[0])];
      link = `[View in Seerr](${api.link(title)})`;
      const finish = (text: string) =>
        prompt.edit({
          content: `${text} · ${link}`,
          components: [],
          allowedMentions: noMentions,
          flags: MessageFlags.SuppressEmbeds,
        });
      operation = 'load title details';
      const details = await api.details(title);
      const status = existingStatus(details.mediaInfo?.status);
      if (status && !(title.mediaType === 'tv' && status === 'already requested')) {
        await finish(`${title.label} is ${status}.`);
        return;
      }
      let seasons: number[] | undefined;
      if (title.mediaType === 'tv') {
        operation = 'select seasons';
        let choices = requestableSeasons(details);
        if (!choices.length) {
          await finish(`No seasons of ${title.label} are available to request.`);
          return;
        }
        // Discord allows at most 25 options per menu. Narrow longer shows by season range first.
        while (choices.length > 25) {
          const size = Math.max(25, Math.ceil(choices.length / 25));
          const ranges: number[][] = [];
          for (let i = 0; i < choices.length; i += size) ranges.push(choices.slice(i, i + size));
          await prompt.edit({
            content: `Which season range of ${title.label}?`,
            allowedMentions: noMentions,
            components: picker(
              'range',
              ranges.map((r, i) => ({
                label: `Seasons ${r[0]}–${r[r.length - 1]}`,
                value: String(i),
              }))
            ),
          });
          const selectedRange = await choose('range');
          if (!selectedRange) return;
          choices = ranges[Number(selectedRange[0])];
        }
        await prompt.edit({
          content: `Which seasons of ${title.label} would you like to request?`,
          allowedMentions: noMentions,
          components: picker(
            'seasons',
            choices.map((n) => ({ label: `Season ${n}`, value: String(n) })),
            true
          ),
        });
        const selectedSeasons = await choose('seasons');
        if (!selectedSeasons) return;
        seasons = selectedSeasons.map(Number);
        operation = 'refresh season availability';
        const current = await api.details(title);
        const remaining = requestableSeasons(current);
        if (
          ['already available', 'blocked in Seerr'].includes(existingStatus(current.mediaInfo?.status)) ||
          !seasons.every((n) => choices.includes(n) && remaining.includes(n))
        ) {
          await finish('Availability changed. Search again to see the current seasons.');
          return;
        }
      }
      submitting = true;
      operation = 'submit request';
      await api.submit(title, seasons);
      const requested = title.label + (seasons ? ` (seasons ${seasons.join(', ')})` : '');
      let confirmation = `<@${message.author.id}> requested ${requested}.`;
      try {
        await announceRequest(message, confirmation, link);
      } catch (error) {
        console.warn('Could not announce a confirmed media request.', error instanceof Error ? error.message : '');
        confirmation += ' KyuuBot could not post the update in the notification channel.';
      }
      await finish(confirmation).catch(() => console.warn('Could not update the confirmed media request picker.'));
    } catch (error) {
      const expired =
        error instanceof Error && 'code' in error && error.code === DiscordjsErrorCodes.InteractionCollectorError;
      if (!expired) {
        const failure = error as { name?: string; code?: string | number; response?: { statusCode?: number } };
        console.warn('[.request] Failed to ' + operation, {
          name: failure?.name,
          code: failure?.code,
          httpStatus: failure?.response?.statusCode,
        });
      }
      const text = expired
        ? 'This menu expired. Run the request command again to start over.'
        : submitting
          ? `Couldn’t confirm the request. Check its status before trying again. ${link}`
          : 'Couldn’t load those media choices. Please try again later.';
      if (prompt)
        await prompt
          .edit({ content: text, components: [], allowedMentions: noMentions, flags: MessageFlags.SuppressEmbeds })
          .catch(() => {});
      else await message.reply(text).catch(() => {});
    }
  },
};

export default command;
