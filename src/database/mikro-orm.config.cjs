// Load the bot's TypeScript config when the migration CLI starts in plain Node.
require('ts-node/register');
module.exports = require('./mikro-orm.config.ts').default;
