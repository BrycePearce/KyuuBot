import 'reflect-metadata';
import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { Migrator } from '@mikro-orm/migrations';
import { defineConfig } from '@mikro-orm/sqlite';
import path from 'path';
import { BaseEntity } from './entities/BaseEntity';
import { Reminder } from './entities/Reminder';
import { TriviaStats } from './entities/TriviaStats';
import { User } from './entities/User';

export default defineConfig({
  dbName: './config/kyuu.db',
  entities: [TriviaStats, User, Reminder, BaseEntity],
  metadataProvider: ReflectMetadataProvider,
  extensions: [Migrator],
  debug: false,
  migrations: {
    path: path.join(process.cwd(), 'src/database/migrations'),
  },
});
