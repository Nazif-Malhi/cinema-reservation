import { reservationService } from '../../../services/reservationService.js';
import { apiResponse } from '../../../utils/response.js';
import { prisma } from '../../../lib/prisma.js';
import { logger } from '../../../config/logger.js';

export const cinemaMutations = {
  reserveSeats: async (_, { showId, seatIds }, { user }) => {
    const result = await reservationService.reserveSeats(showId, seatIds, user.id);
    if (!result.success) {
      return apiResponse.error(result.errors[0]);
    }
    return apiResponse.success('Seats reserved successfully', result.reservation);
  },

  cancelReservation: async (_, { id }, { user }) => {
    const result = await reservationService.cancelReservation(id, user.id);
    if (!result.success) {
      return apiResponse.error(result.errors[0]);
    }
    return apiResponse.success('Reservation cancelled successfully');
  },

  thirdPartyReserveSeats: async (_, { showId, seatIds, apiKey }) => {
    if (apiKey !== process.env.THIRD_PARTY_API_KEY) {
      return apiResponse.error('Invalid API key');
    }

    const systemUser = await prisma.user.findFirst();

    if (!systemUser) {
      return apiResponse.error('No users in the system');
    }

    const result = await reservationService.reserveSeats(showId, seatIds, systemUser.id);
    if (!result.success) {
      return apiResponse.error(result.errors[0]);
    }
    return apiResponse.success('Third-party seats reserved successfully', result.reservation);
  },

  runConcurrencySimulation: async (_, { input }, { user }) => {
    const userCount = input?.userCount || 100;
    const seatsPerRequest = input?.seatsPerRequest || 2;
    const useThirdParty = input?.requestsFromThirdParty || false;

    if (useThirdParty) {
      const apiKey = process.env.THIRD_PARTY_API_KEY;
      if (!apiKey) {
        return apiResponse.error('THIRD_PARTY_API_KEY not configured');
      }
    }

    const show = await prisma.show.findFirst({
      include: { seats: { where: { status: 'AVAILABLE' } } },
    });

    if (!show || show.seats.length === 0) {
      return apiResponse.error('No show or available seats found. Run seeding first.');
    }

    const users = useThirdParty
      ? [await prisma.user.findFirst()]  // all requests go through the same user
      : await prisma.user.findMany({ take: userCount });

    if (!users || users.length === 0 || (useThirdParty && !users[0])) {
      return apiResponse.error('No users found to run simulation');
    }

    const availableSeatIds = show.seats.map((s) => s.id);
    let successful = 0;
    let failed = 0;
    let totalSeatsReserved = 0;
    const startTime = Date.now();

    const runRequest = async (userId) => {
      const shuffled = [...availableSeatIds].sort(() => Math.random() - 0.5);
      const requested = shuffled.slice(0, Math.min(seatsPerRequest, shuffled.length));

      try {
        const result = await reservationService.reserveSeats(show.id, requested, userId);
        if (result.success) {
          successful++;
          totalSeatsReserved += requested.length;
        } else {
          failed++;
        }
        return result;
      } catch {
        failed++;
        return null;
      }
    };

    // For third-party: fire userCount concurrent requests all using the system user
    // For regular: fire one request per real user
    const userIds = useThirdParty
      ? Array.from({ length: userCount }, () => users[0].id)
      : users.map((u) => u.id);

    await Promise.all(userIds.map((uid) => runRequest(uid)));

    const duration = `${Date.now() - startTime}ms`;

    // Verify no double bookings: count unique reserved seats
    const uniqueReservedSeats = await prisma.seat.count({
      where: { showId: show.id, status: 'RESERVED' },
    });

    const doubleBookings = uniqueReservedSeats < totalSeatsReserved
      ? totalSeatsReserved - uniqueReservedSeats
      : 0;

    logger.info(
      `Simulation: ${userCount} req, ${successful} ok, ${failed} fail, ${totalSeatsReserved} seats, ${doubleBookings} double-bookings, ${duration}`
    );

    return {
      status: true,
      message: 'Simulation completed',
      data: {
        totalRequests: userCount,
        successful,
        failed,
        doubleBookings,
        duration,
      },
    };
  },

  resetShow: async (_, { showId }, { user }) => {
    try {
      const result = await reservationService.resetShow(showId);
      return apiResponse.success(
        `Reset complete: ${result.reservationsCancelled} reservations cancelled, ${result.seatsReset} seats available`,
        result,
      );
    } catch (error) {
      logger.error(`Reset show failed: ${error.message}`);
      return apiResponse.error('Failed to reset show');
    }
  },
};
