import { getDbContext } from '..';
import { TriviaStats } from '../entities';
import { findOrCreateUser } from './userApi';

export async function addPoints(guildId: string, authorId: string, pointsEarned: number) {
  const { em, triviaStatsRepository } = getDbContext();
  const user = await findOrCreateUser(authorId);
  const trivia = await triviaStatsRepository.findOne({ guildId, user }, { populate: ['user'] });
  if (!trivia) {
    const userTriviaPoints = new TriviaStats();
    userTriviaPoints.guildId = guildId;
    userTriviaPoints.user = user;
    userTriviaPoints.points = pointsEarned;
    await em.persist(userTriviaPoints).flush();
  } else {
    trivia.points += pointsEarned;
    await em.persist(trivia).flush();
  }
}

export async function setPoints(guildId: string, userId: string, points: number) {
  const { em, triviaStatsRepository } = getDbContext();
  const user = await findOrCreateUser(userId);
  const trivia = await triviaStatsRepository.findOne(
    {
      guildId,
      user,
    },
    { populate: ['user'] }
  );

  if (!trivia) {
    const newStats = new TriviaStats();
    newStats.guildId = guildId;
    newStats.user = user;
    newStats.points = points;

    await em.persist(newStats).flush();
  } else {
    trivia.points = points;

    await em.persist(trivia).flush();
  }
}

export async function getPointsForUser(guildId: string, winnerId: string) {
  const user = await findOrCreateUser(winnerId);
  const { triviaStatsRepository } = getDbContext();
  const trivia = await triviaStatsRepository.findOne({ guildId, user }, { populate: ['user'] });
  return trivia ? trivia.points : 0;
}
