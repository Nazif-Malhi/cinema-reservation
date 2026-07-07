import { cinemaQueries } from './queries.js';
import { cinemaMutations } from './mutations.js';
import { cinemaSubscriptions } from './subscriptions.js';

export const cinemaResolvers = {
  ...cinemaQueries,
  ...cinemaMutations,
  ...cinemaSubscriptions,
};
