import { pubsub, TOPICS } from '../../pubsub/index.js';
import { logger } from '../../../config/logger.js';

export const cinemaSubscriptions = {
  seatUpdates: {
    subscribe: async function* (parent, { showId }, context) {
      logger.info(`Starting seatUpdates subscription for show: ${showId}`);

      const asyncIterator = pubsub.asyncIterator(TOPICS.SEAT_UPDATES);

      try {
        for await (const event of asyncIterator) {
          yield event;
        }
      } finally {
        logger.info(`seatUpdates subscription closed for show: ${showId}`);
      }
    },
  },
};
