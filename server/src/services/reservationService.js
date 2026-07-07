import { prisma } from '../lib/prisma.js';
import { logger } from '../config/logger.js';
import { pubsub, TOPICS } from '../graphql/pubsub/index.js';

export class ReservationService {
  async getShow(showId) {
    const show = await prisma.show.findUnique({
      where: { id: showId },
      include: { seats: { orderBy: [{ row: 'asc' }, { number: 'asc' }] } },
    });
    return show;
  }

  async getSeats(showId) {
    const seats = await prisma.seat.findMany({
      where: { showId },
      orderBy: [{ row: 'asc' }, { number: 'asc' }],
    });
    return seats;
  }

  async reserveSeats(showId, seatIds, userId) {
    const errors = [];

    if (!seatIds || seatIds.length === 0) {
      return { success: false, reservation: null, errors: ['No seat IDs provided'] };
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        // 1. Atomically claim available seats — only updates rows where status is AVAILABLE
        const updateResult = await tx.seat.updateMany({
          where: { id: { in: seatIds }, showId, status: 'AVAILABLE' },
          data: {
            status: 'RESERVED',
            version: { increment: 1 },
          },
        });

        if (updateResult.count !== seatIds.length) {
          const unavailableCount = seatIds.length - updateResult.count;
          throw new Error(
            `${unavailableCount} seat(s) already reserved`,
          );
        }

        // 2. Get the claimed seats for the response
        const seats = await tx.seat.findMany({
          where: { id: { in: seatIds } },
          orderBy: [{ row: 'asc' }, { number: 'asc' }],
        });

        // 3. Create reservation
        const expiresInMinutes = parseInt(process.env.RESERVATION_EXPIRY_MINUTES || '5', 10);
        const reservation = await tx.reservation.create({
          data: {
            showId,
            userId,
            status: 'CONFIRMED',
            expiresAt: new Date(Date.now() + expiresInMinutes * 60 * 1000),
            seats: {
              create: seats.map((s) => ({
                seatId: s.id,
              })),
            },
          },
          include: {
            seats: {
              include: {
                seat: true,
              },
            },
          },
        });

        return reservation;
      }, {
        maxWait: 10000,
        timeout: 15000,
      });

      // 5. Publish real-time update
      await this.publishSeatUpdates(showId);

      return { success: true, reservation: result, errors: [] };
    } catch (error) {
      logger.error(`Reservation failed: ${error.message}`);
      return { success: false, reservation: null, errors: [error.message] };
    }
  }

  async cancelReservation(reservationId, userId) {
    const reservation = await prisma.reservation.findUnique({
      where: { id: reservationId },
      include: { seats: true },
    });

    if (!reservation) {
      return { success: false, errors: ['Reservation not found'] };
    }

    if (reservation.userId !== userId) {
      return { success: false, errors: ['Not authorized to cancel this reservation'] };
    }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.seatReservation.deleteMany({
          where: { reservationId },
        });

        await tx.seat.updateMany({
          where: {
            id: { in: reservation.seats.map((s) => s.seatId) },
          },
          data: {
            status: 'AVAILABLE',
            version: { increment: 1 },
          },
        });

        await tx.reservation.update({
          where: { id: reservationId },
          data: { status: 'CANCELLED' },
        });
      });

      await this.publishSeatUpdates(reservation.showId);

      return { success: true, errors: [] };
    } catch (error) {
      logger.error(`Cancellation failed: ${error.message}`);
      return { success: false, errors: [error.message] };
    }
  }

  async releaseExpiredReservations() {
    const cutoff = new Date();
    const expired = await prisma.reservation.findMany({
      where: { status: 'CONFIRMED', expiresAt: { lte: cutoff } },
      include: { seats: true },
    });

    if (expired.length === 0) return { released: 0 };

    const showIds = [...new Set(expired.map((r) => r.showId))];

    for (const reservation of expired) {
      try {
        await prisma.$transaction(async (tx) => {
          await tx.seatReservation.deleteMany({
            where: { reservationId: reservation.id },
          });
          await tx.seat.updateMany({
            where: { id: { in: reservation.seats.map((s) => s.seatId) } },
            data: { status: 'AVAILABLE', version: { increment: 1 } },
          });
          await tx.reservation.update({
            where: { id: reservation.id },
            data: { status: 'EXPIRED' },
          });
        });
      } catch (error) {
        logger.error(`Failed to expire reservation ${reservation.id}: ${error.message}`);
      }
    }

    for (const showId of showIds) {
      await this.publishSeatUpdates(showId);
    }

    logger.info(`Released ${expired.length} expired reservations`);
    return { released: expired.length };
  }

  async publishSeatUpdates(showId) {
    const seats = await this.getSeats(showId);
    pubsub.publish(TOPICS.SEAT_UPDATES, {
      seatUpdates: {
        showId,
        seats,
        timestamp: new Date().toISOString(),
      },
    });
  }

  async resetShow(showId) {
    const reservations = await prisma.reservation.findMany({
      where: { showId, status: 'CONFIRMED' },
      include: { seats: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.seatReservation.deleteMany({
        where: { reservation: { showId } },
      });

      await tx.reservation.updateMany({
        where: { showId, status: 'CONFIRMED' },
        data: { status: 'CANCELLED' },
      });

      await tx.seat.updateMany({
        where: { showId },
        data: {
          status: 'AVAILABLE',
          version: { increment: 1 },
        },
      });
    });

    await this.publishSeatUpdates(showId);

    return {
      seatsReset: await prisma.seat.count({ where: { showId } }),
      reservationsCancelled: reservations.length,
    };
  }

  async seedShow() {
    const existingShow = await prisma.show.findFirst();
    if (existingShow) return existingShow;

    const rows = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
    const seatsPerRow = 5;

    const show = await prisma.show.create({
      data: {
        movieTitle: 'Inception',
        startTime: new Date('2026-07-07T19:00:00Z'),
        seats: {
          create: rows.flatMap((row) =>
            Array.from({ length: seatsPerRow }, (_, i) => ({
              row,
              number: i + 1,
            })),
          ),
        },
      },
      include: { seats: true },
    });

    logger.info(`Seeded show ${show.id} with ${show.seats.length} seats`);
    return show;
  }
}

export const reservationService = new ReservationService();
