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
    const schema = process.env.DATABASE_SCHEMA || 'dev';

    try {
      const result = await prisma.$transaction(async (tx) => {
        // 1. Lock seat rows with FOR UPDATE to prevent concurrent reservations
        const idList = seatIds.map((id) => `'${id}'::uuid`).join(', ');
        const seats = await tx.$queryRawUnsafe(
          `SELECT id, version, status, "row", number FROM "${schema}"."seats"
           WHERE "showId" = $1 AND id IN (${idList})
           ORDER BY "row", number
           FOR UPDATE`,
          showId,
        );

        if (!seats || seats.length === 0) {
          throw new Error('No seats found');
        }

        // 2. Check for already reserved seats
        const unavailableSeats = seats.filter(
          (s) => s.status !== 'AVAILABLE',
        );
        if (unavailableSeats.length > 0) {
          throw new Error(
            `Seats already reserved: ${unavailableSeats.map((s) => `${s.row}${s.number}`).join(', ')}`,
          );
        }

        // 3. Create reservation
        const reservation = await tx.reservation.create({
          data: {
            showId,
            userId,
            status: 'CONFIRMED',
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

        // 4. Update seat statuses
        await tx.seat.updateMany({
          where: { id: { in: seatIds } },
          data: {
            status: 'RESERVED',
            version: { increment: 1 },
          },
        });

        return reservation;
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
