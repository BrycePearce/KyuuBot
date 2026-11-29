import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import got from 'got';
import { test, TestContext } from 'node:test';
import {
  ChannelType,
  Collection,
  DiscordjsErrorCodes,
  Message,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  type MessageCreateOptions,
} from 'discord.js';
import command from './command';
import * as seerr from './seerr';

test('the Seerr client authenticates, searches and posts the selected media ID and seasons', async (t) => {
  const calls: { url: string; key: string | string[]; body: string }[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ url: req.url, key: req.headers['x-api-key'], body });
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify(
        req.method === 'POST'
          ? { id: 9 }
          : {
              results: [
                { mediaType: 'person', id: 1, name: 'Someone' },
                { mediaType: 'tv', id: 42, name: 'A & B', firstAirDate: '2026-01-01' },
              ],
            }
      )
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const extend = got.extend.bind(got);
  const { port } = server.address() as AddressInfo;
  t.mock.method(got, 'extend', (options) => extend({ ...options, prefixUrl: `http://127.0.0.1:${port}/api/v1/` }));
  const api = seerr.seerrClient('test-key');
  const titles = await api.search("A & B's (100%+!)");
  assert.deepEqual(titles, [{ id: 42, mediaType: 'tv', label: 'A & B (2026)' }]);
  await api.submit(titles[0], [2, 3]);
  assert.equal(calls[0].url, '/api/v1/search?query=A%20%26%20B%27s%20%28100%25%2B%21%29');
  assert.equal(calls[1].url, '/api/v1/request');
  assert.equal(calls[1].key, 'test-key');
  assert.deepEqual(JSON.parse(calls[1].body), { mediaType: 'tv', mediaId: 42, seasons: [2, 3] });
});

interface PickerMessage {
  content: string;
  components: ActionRowBuilder<StringSelectMenuBuilder>[];
}
function scenario(t: TestContext, mediaType: 'movie' | 'tv', details = {}, picks: string[][] = [['0']]) {
  for (const [key, value] of Object.entries({
    SEERR_API_KEY: 'test',
    notificationServerId: 'test-server',
    notificationChannelName: 'test-updates',
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const title = { id: 42, mediaType, label: 'Test (2026)' };
  const submit = t.mock.fn(async () => {});
  const api = { search: async () => [title], details: async () => details, submit, link: () => 'https://example.com' };
  t.mock.method(seerr, 'seerrClient', () => api);
  const edits: PickerMessage[] = [];
  const prompt = {
    edit: async (options: PickerMessage) => {
      edits.push(options);
    },
    awaitMessageComponent: async ({ filter }) => {
      const menu = edits[edits.length - 1].components[0].components[0].toJSON();
      const click = { customId: menu.custom_id, user: { id: 'someone else' }, reply: async () => {} };
      assert.equal(await filter(click), false);
      assert.equal(await filter({ ...click, user: { id: 'owner' } }), true);
      const values = picks.shift();
      if (!values) throw Object.assign(new Error(), { code: DiscordjsErrorCodes.InteractionCollectorError });
      for (const value of values) assert.ok(menu.options.some((option) => option.value === value));
      return { values, deferUpdate: async () => {} };
    },
  };
  const send = t.mock.fn(async (_options: MessageCreateOptions) => {});
  const channels = new Collection([
    ['updates', { name: 'test-updates', type: ChannelType.GuildText, isSendable: () => true, send }],
  ]);
  const message = {
    author: { id: 'owner' },
    client: {
      guilds: {
        fetch: async (id: string) => {
          assert.equal(id, 'test-server');
          return { channels: { fetch: async () => channels } };
        },
      },
    },
    reply: async (options: PickerMessage) => {
      edits.push(options);
      return prompt;
    },
  };
  return { run: () => command.execute(message as unknown as Message, ['test']), submit, title, edits, send };
}

test('selecting a movie submits it and replaces the picker with a link', async (t) => {
  const s = scenario(t, 'movie');
  await s.run();
  assert.deepEqual(
    s.submit.mock.calls.map((c) => c.arguments),
    [[s.title, undefined]]
  );
  assert.match(s.edits[s.edits.length - 1].content, /Requested Test.*View in Seerr/);
  assert.equal(s.send.mock.callCount(), 1);
  const [notice] = s.send.mock.calls[0].arguments;
  assert.match(notice.content, /<@owner> requested Test \(2026\)/);
  assert.deepEqual(notice.allowedMentions.parse, []);
  assert.deepEqual(s.edits[s.edits.length - 1].components, []);
});

test('an available movie is reported without a submission', async (t) => {
  const s = scenario(t, 'movie', { mediaInfo: { status: 5 } });
  await s.run();
  assert.equal(s.submit.mock.callCount(), 0);
  assert.match(s.edits[s.edits.length - 1].content, /already available/);
  assert.equal(s.send.mock.callCount(), 0);
});

test('long shows offer season ranges and submit only the selected seasons', async (t) => {
  const seasons = Array.from({ length: 30 }, (_, seasonNumber) => ({ seasonNumber }));
  const s = scenario(t, 'tv', { seasons }, [['0'], ['1'], ['26', '29']]);
  await s.run();
  assert.deepEqual(
    s.submit.mock.calls.map((c) => c.arguments),
    [[s.title, [26, 29]]]
  );
  assert.match(s.send.mock.calls[0].arguments[0].content, /seasons 26, 29/);
});

test('an announcement failure preserves the confirmed request', async (t) => {
  const s = scenario(t, 'movie');
  s.send.mock.mockImplementation(async () => {
    throw new Error('Missing Permissions');
  });
  await s.run();
  assert.equal(s.submit.mock.callCount(), 1);
  assert.match(s.edits[s.edits.length - 1].content, /Requested Test.*could not post the update/);
});

test('requests still succeed when announcements are disabled', async (t) => {
  const s = scenario(t, 'movie');
  delete process.env.notificationServerId;
  delete process.env.notificationChannelName;
  await s.run();
  assert.equal(s.submit.mock.callCount(), 1);
  assert.equal(s.send.mock.callCount(), 0);
  assert.match(s.edits[s.edits.length - 1].content, /^Requested Test \(2026\)\. · /);
});

test('season choices exclude specials, available seasons and active standard requests', () => {
  const seasons = [0, 1, 2, 3, 4].map((seasonNumber) => ({ seasonNumber }));
  assert.deepEqual(
    seerr.requestableSeasons({
      seasons,
      mediaInfo: {
        status: 4,
        seasons: [{ seasonNumber: 1, status: 5 }],
        requests: [
          { is4k: false, status: 1, seasons: [seasons[2]] },
          { is4k: true, status: 2, seasons: [seasons[3]] },
          { is4k: false, status: 3, seasons: [seasons[4]] },
        ],
      },
    }),
    [3, 4]
  );
});

test('an expired menu closes without submitting', async (t) => {
  const s = scenario(t, 'movie', {}, []);
  await s.run();
  assert.equal(s.submit.mock.callCount(), 0);
  assert.match(s.edits[s.edits.length - 1].content, /expired/);
  assert.deepEqual(s.edits[s.edits.length - 1].components, []);
});
