import { userResolvers } from './user/index.js';
import { baseResolvers } from './base/index.js';
import { cinemaResolvers } from './cinema/index.js';
import typeResolvers from './typeResolvers.js';

/**
 * Combined GraphQL Resolvers
 * Organized by domain/model for better maintainability
 */
const resolvers = {
    // Merge type resolvers (DateTime, custom scalars, etc.)
    ...typeResolvers,

    // Root resolver types - combine all domain resolvers
    Query: {
        // ... previous queries
        // Base/Common queries
        hello: baseResolvers.hello,
        _: baseResolvers._,

        // User domain queries
        me: userResolvers.me,
        user: userResolvers.user,
        users: userResolvers.users,

        // Cinema domain queries
        shows: cinemaResolvers.shows,
        show: cinemaResolvers.show,
        seats: cinemaResolvers.seats,
        myReservations: cinemaResolvers.myReservations,
    },

    Mutation: {
        // Base/Common mutations
        triggerTestSubscription: baseResolvers.triggerTestSubscription,
        _: baseResolvers._,

        // User domain mutations
        register: userResolvers.register,
        login: userResolvers.login,
        logout: userResolvers.logout,
        updateUser: userResolvers.updateUser,
        deleteUser: userResolvers.deleteUser,

        // Cinema domain mutations
        reserveSeats: cinemaResolvers.reserveSeats,
        cancelReservation: cinemaResolvers.cancelReservation,
        thirdPartyReserveSeats: cinemaResolvers.thirdPartyReserveSeats,
        runConcurrencySimulation: cinemaResolvers.runConcurrencySimulation,
        resetShow: cinemaResolvers.resetShow,
    },

    Subscription: {
        // Base/Common subscriptions
        testSubscription: baseResolvers.testSubscription,
        _: baseResolvers._,

        // Cinema domain subscriptions
        seatUpdates: cinemaResolvers.seatUpdates,
    },
};

export default resolvers;