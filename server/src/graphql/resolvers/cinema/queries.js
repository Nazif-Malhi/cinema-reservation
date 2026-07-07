import { prisma } from '../../../lib/prisma.js';
import { reservationService } from '../../../services/reservationService.js';
import { apiResponse } from '../../../utils/response.js';

export const cinemaQueries = {
  shows: async () => {
    const shows = await prisma.show.findMany({
      include: { seats: true },
    });
    return apiResponse.success('Shows fetched successfully', shows);
  },

  show: async (_, { id }) => {
    const show = await reservationService.getShow(id);
    if (!show) return apiResponse.error('Show not found');
    return apiResponse.success('Show fetched successfully', show);
  },

  seats: async (_, { showId }) => {
    const seats = await reservationService.getSeats(showId);
    return apiResponse.success('Seats fetched successfully', seats);
  },

  myReservations: async (_, __, { user }) => {
    const reservations = await prisma.reservation.findMany({
      where: { userId: user.id },
      include: {
        seats: {
          include: { seat: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return apiResponse.success('Reservations fetched successfully', reservations);
  },
};
