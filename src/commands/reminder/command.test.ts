import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message } from 'discord.js';

// Load the real command with only external boundaries stubbed: no bot login or live database.
const saved: Array<{ userId: string; data: any }> = [];
let latlng: string | undefined;
let listed: any[] = [];
const stubs = {
  '../..': { client: {} },
  '../../database/api/userApi': { findOrCreateUser: async () => ({ latlng }) },
  '../../database/api/reminderApi': {
    addReminder: async (userId: string, data: any) => {
      saved.push({ userId, data });
      return { id: 'reminder-1', ...data };
    },
    getUserReminders: async () => listed,
  },
};
const originals = new Map<string, NodeModule | undefined>();
for (const [path, stubExports] of Object.entries(stubs)) {
  const id = require.resolve(path);
  originals.set(id, require.cache[id]);
  require.cache[id] = { id, filename: id, loaded: true, exports: stubExports } as NodeModule;
}
const { default: command } = require('./command') as typeof import('./command');
for (const [id, original] of originals) {
  if (original) require.cache[id] = original;
  else delete require.cache[id];
}

function fixture() {
  saved.length = 0;
  listed = [];
  latlng = undefined;
  const sent: string[] = [];
  const message = {
    author: { id: 'user-1', toString: () => '<@user-1>' },
    channel: { id: 'channel-1', isSendable: () => true, send: async (text: string) => sent.push(text) },
    attachments: [{ url: 'https://example.test/photo.png' }],
  } as unknown as Message;
  return { message, sent };
}

test('duration command preserves message, attachments, channel, and confirmation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-18T20:00:00Z') });
  const { message, sent } = fixture();
  const args = ['1h30m', 'Take', 'out', 'the', 'trash'];
  await command.execute(message, args);
  assert.deepEqual(args, ['1h30m', 'Take', 'out', 'the', 'trash']);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0], {
    userId: 'user-1',
    data: {
      message: 'Take out the trash',
      remindAt: new Date('2026-11-18T21:30:00Z'),
      channelId: 'channel-1',
      attachments: ['https://example.test/photo.png'],
    },
  });
  assert.equal(sent[0], '<@user-1> you will be reminded in 1 hour 30 minutes: Take out the trash');
});

test('calendar command uses saved coordinates and confirms the exact timestamp', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-18T20:00:00Z') });
  const { message, sent } = fixture();
  latlng = '34.0522,-118.2437';
  await command.execute(message, ['november', '24', '2:00pm', 'Take', 'out', 'the', 'trash']);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].data.remindAt.toISOString(), '2026-11-24T22:00:00.000Z');
  assert.equal(saved[0].data.message, 'Take out the trash');
  assert.equal(
    sent[0],
    `<@user-1> I'll remind you <t:${Date.parse('2026-11-24T22:00:00Z') / 1000}:f>: Take out the trash`
  );
  assert.doesNotMatch(sent[0], /34\.0522/);
});

test('calendar command defaults to Eastern and 9am without a location', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-18T20:00:00Z') });
  const { message, sent } = fixture();
  await command.execute(message, ['Nov.24', 'Hello']);
  assert.equal(saved[0].data.remindAt.toISOString(), '2026-11-24T14:00:00.000Z');
  assert.match(sent[0], /I'll remind you <t:\d+:f>: Hello/);
});

test('invalid input gives useful feedback without saving', async () => {
  const { message, sent } = fixture();
  await command.execute(message, ['nov', '24', '25:00', 'Hello']);
  assert.equal(saved.length, 0);
  assert.match(sent[0], /Invalid reminder/);
});

test('list still shows reminders and does not create one', async () => {
  const { message, sent } = fixture();
  listed = [{ message: 'Existing reminder', remindAt: new Date(Date.now() + 3600000) }];
  await command.execute(message, ['list']);
  assert.equal(saved.length, 0);
  assert.match(sent[0], /Existing reminder/);
});

test('list still handles an empty list', async () => {
  const { message, sent } = fixture();
  await command.execute(message, ['list']);
  assert.match(sent[0], /You have no reminders/);
});
