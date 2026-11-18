import { formatDistanceToNow, formatDuration, intervalToDuration } from 'date-fns';
import { AttachmentBuilder, Message } from 'discord.js';
import { client } from '../..';
import {
  addReminder,
  claimDueReminders,
  getUserReminders,
  markReminderDelivered,
  releaseReminderLock,
  startReminderLoop,
  stopReminderLoop,
} from '../../database/api/reminderApi';
import { Command } from '../../types/Command';
import { findOrCreateUser } from '../../database/api/userApi';
import { parseReminder, ParsedReminder, ReminderInputError } from './parser';
import { resolveReminderTimezone } from './timezone';

async function processDueReminders() {
  const dueReminders = await claimDueReminders();

  for (const reminder of dueReminders) {
    const channel = client.channels.cache.get(reminder.channelId);

    try {
      if (!channel?.isSendable()) {
        await releaseReminderLock(reminder.id);
        continue;
      }

      const user =
        client.users.cache.get(reminder.user.id) ?? (await client.users.fetch(reminder.user.id, { force: true }));

      const messageContent = `${user.toString()}, here's your reminder:\n> ${reminder.message}`;
      const files = reminder.attachments?.length ? reminder.attachments.map((url) => new AttachmentBuilder(url)) : [];

      await channel.send({
        content: messageContent,
        files,
      });

      await markReminderDelivered(reminder.id);
    } catch (err) {
      await releaseReminderLock(reminder.id);
      console.error(`Failed to send reminder ${reminder.id} in channel ${reminder.channelId}:`, err);
    }
  }
}

const command: Command = {
  name: 'Reminder',
  description: 'Reminds you',
  invocations: ['reminder', 'reminders', 'remindme', 'remind'],
  args: true,
  enabled: true,
  usage: '[invocation] <duration or date> <message> | list',

  async onload() {
    if (this.enabled) {
      startReminderLoop(processDueReminders);
    }
  },
  unload() {
    stopReminderLoop();
  },
  async execute(message, args) {
    if (args[0] === 'list') {
      await listReminders(message);
    } else {
      await createReminder(message, args);
    }
  },
};

export async function createReminder(message: Message, args: string[]) {
  const channel = message.channel;
  if (!channel.isSendable()) return;

  const now = new Date();
  const user = await findOrCreateUser(message.author.id);
  let parsed: ParsedReminder;
  try {
    parsed = parseReminder(args.join(' '), now, resolveReminderTimezone(user.latlng));
  } catch (error) {
    if (!(error instanceof ReminderInputError)) throw error;
    await channel.send(`**Invalid reminder.** ${error.message}`);
    return;
  }
  const { remindAt, message: reminderText } = parsed;

  const reminder = await addReminder(message.author.id, {
    message: reminderText,
    remindAt,
    channelId: channel.id,
    attachments: message.attachments.map((a) => a.url),
  });

  if (parsed.kind === 'calendar') {
    await channel.send(
      `${message.author} I'll remind you <t:${Math.floor(remindAt.getTime() / 1000)}:f>: ${reminderText}`
    );
    return;
  }

  const duration = intervalToDuration({
    start: now,
    end: reminder.remindAt,
  });

  const formatted = formatDuration(duration, {
    format: ['years', 'months', 'days', 'hours', 'minutes', 'seconds'],
    zero: false,
  });

  const human = formatted || 'a moment';
  await channel.send(`${message.author} you will be reminded in ${human}: ${reminderText}`);
}

export async function listReminders(message: Message) {
  const channel = message.channel;
  if (!channel.isSendable()) return;

  const reminders = await getUserReminders(message.author.id);

  if (!reminders.length) {
    await channel.send(`🙀 ${message.author.toString()} You have no reminders 🙀`);
    return;
  }

  const reminderStrings = reminders.map((reminder, index) => {
    return `${index + 1}) \`${reminder.message}\` **${formatDistanceToNow(reminder.remindAt, {
      addSuffix: true,
    })}**`;
  });

  await channel.send(`${message.author.toString()} Reminders:\n\n${reminderStrings.join('\n')}`);
}

export default command;
