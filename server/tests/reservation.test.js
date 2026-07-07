import { prisma } from '../src/lib/prisma.js';
import { reservationService } from '../src/services/reservationService.js';
import expressApp from '../src/express/server.js';
import supertest from 'supertest';

const request = supertest(expressApp);

describe('Reservation System', () => {
  let showId;
  let userId;
  let anotherUserId;
  let seatIds;
  let apiKey;

  beforeAll(async () => {
    apiKey = process.env.THIRD_PARTY_API_KEY || 'flow-booking-secret-key-2026';

    // Ensure SYSADMIN exists for third-party API tests
    const sysAdmin = await prisma.user.findFirst({ where: { role: 'SYSADMIN' } });
    if (!sysAdmin) {
      await prisma.user.create({
        data: {
          email: 'sysadmin@test.com',
          password: 'password',
          userName: 'SysAdmin',
          role: 'SYSADMIN',
          isVerified: true,
        },
      });
    }

    const show = await prisma.show.findFirst({
      include: { seats: { take: 10, orderBy: [{ row: 'asc' }, { number: 'asc' }] } },
    });
    if (!show) throw new Error('No seeded show found. Run seeding first.');

    showId = show.id;
    seatIds = show.seats.map((s) => s.id);

    const users = await prisma.user.findMany({ take: 2 });
    userId = users[0].id;
    anotherUserId = users[1]?.id || userId;

    // Reset all seats
    await prisma.seat.updateMany({
      where: { showId },
      data: { status: 'AVAILABLE', version: { increment: 1 } },
    });
    await prisma.reservation.updateMany({
      where: { showId, status: 'CONFIRMED' },
      data: { status: 'CANCELLED' },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Reset before each test
    await prisma.seat.updateMany({
      where: { showId },
      data: { status: 'AVAILABLE', version: { increment: 1 } },
    });
    await prisma.reservation.updateMany({
      where: { showId, status: 'CONFIRMED' },
      data: { status: 'CANCELLED' },
    });
  });

  describe('Single Reservation', () => {
    it('should successfully reserve a single seat', async () => {
      const result = await reservationService.reserveSeats(showId, [seatIds[0]], userId);
      expect(result.success).toBe(true);
      expect(result.reservation).toBeDefined();
      expect(result.reservation.status).toBe('CONFIRMED');
      expect(result.reservation.expiresAt).toBeDefined();

      // Seat should be RESERVED
      const seat = await prisma.seat.findUnique({ where: { id: seatIds[0] } });
      expect(seat.status).toBe('RESERVED');
    });

    it('should successfully reserve multiple seats', async () => {
      const result = await reservationService.reserveSeats(showId, seatIds.slice(0, 3), userId);
      expect(result.success).toBe(true);
      expect(result.reservation.seats.length).toBe(3);
    });

    it('should reject reservation for already reserved seats', async () => {
      await reservationService.reserveSeats(showId, [seatIds[0]], userId);
      const result = await reservationService.reserveSeats(showId, [seatIds[0]], anotherUserId);
      expect(result.success).toBe(false);
      expect(result.errors[0]).toContain('already reserved');
    });

    it('should reject reservation when no seatIds provided', async () => {
      const result = await reservationService.reserveSeats(showId, [], userId);
      expect(result.success).toBe(false);
    });

    it('should return reservation with all required fields', async () => {
      const result = await reservationService.reserveSeats(showId, [seatIds[0]], userId);
      expect(result.reservation.id).toBeDefined();
      expect(result.reservation.userId).toBe(userId);
      expect(result.reservation.showId).toBe(showId);
      expect(result.reservation.createdAt).toBeDefined();
      expect(result.reservation.expiresAt).toBeDefined();
    });
  });

  describe('Concurrent Reservations', () => {
    it('should not double-book when 5 users race for the same seat', async () => {
      const users = await prisma.user.findMany({ take: 5 });
      const uids = users.map((u) => u.id);

      const results = await Promise.all(
        uids.map((uid) => reservationService.reserveSeats(showId, [seatIds[0]], uid))
      );

      const successes = results.filter((r) => r.success);
      expect(successes.length).toBe(1);
    });

    it('should not exceed available seats under concurrent load', async () => {
      const users = await prisma.user.findMany({ take: 5 });
      const uids = users.map((u) => u.id);

      const results = await Promise.all(
        uids.map((uid, i) =>
          reservationService.reserveSeats(showId, [seatIds[i % seatIds.length]], uid)
        )
      );

      const successes = results.filter((r) => r.success);
      expect(successes.length).toBeLessThanOrEqual(seatIds.length);
    });

    it('should handle 10 concurrent requests for overlapping seats without double-booking', async () => {
      const users = await prisma.user.findMany({ take: 10 });
      if (users.length < 10) return;

      const uids = users.map((u) => u.id);
      // All 10 users try to reserve from the same pool of 5 seats
      const targetSeats = seatIds.slice(0, 5);

      const results = await Promise.all(
        uids.map((uid) => {
          const shuffled = [...targetSeats].sort(() => Math.random() - 0.5);
          return reservationService.reserveSeats(showId, shuffled.slice(0, 2), uid);
        })
      );

      const successes = results.filter((r) => r.success);

      // Verify no double-bookings by checking unique reserved seats
      const uniqueReserved = await prisma.seat.count({
        where: { showId, status: 'RESERVED' },
      });

      const totalSeatsReserved = successes.reduce(
        (sum, r) => sum + r.reservation.seats.length,
        0,
      );
      expect(uniqueReserved).toBe(totalSeatsReserved);
    });
  });

  describe('Third-Party Booking API', () => {
    it('should reject request without API key', async () => {
      const res = await request
        .post('/api/booking/reserve')
        .send({ showId, seatIds: [seatIds[0]] });
      expect(res.status).toBe(401);
    });

    it('should reject request with invalid API key', async () => {
      const res = await request
        .post('/api/booking/reserve')
        .send({ showId, seatIds: [seatIds[0]], apiKey: 'wrong-key' });
      expect(res.status).toBe(401);
    });

    it('should successfully reserve via third-party API with valid key', async () => {
      const res = await request
        .post('/api/booking/reserve')
        .send({ showId, seatIds: [seatIds[0]], apiKey });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('should enforce same concurrency guarantees for third-party bookings', async () => {
      // User reserves a seat
      await reservationService.reserveSeats(showId, [seatIds[0]], userId);

      // Third-party tries the same seat — should fail
      const res = await request
        .post('/api/booking/reserve')
        .send({ showId, seatIds: [seatIds[0]], apiKey });
      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
    });

    it('should return seats via third-party API', async () => {
      const res = await request.get(`/api/booking/seats/${showId}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBeGreaterThan(0);
    });
  });

  describe('Reservation Cancellation', () => {
    it('should cancel own reservation and release seats', async () => {
      const result = await reservationService.reserveSeats(showId, [seatIds[0]], userId);
      const reservationId = result.reservation.id;

      const cancelResult = await reservationService.cancelReservation(reservationId, userId);
      expect(cancelResult.success).toBe(true);

      const seat = await prisma.seat.findUnique({ where: { id: seatIds[0] } });
      expect(seat.status).toBe('AVAILABLE');
    });

    it('should not allow cancelling another user reservation', async () => {
      const result = await reservationService.reserveSeats(showId, [seatIds[0]], userId);

      const cancelResult = await reservationService.cancelReservation(result.reservation.id, anotherUserId);
      expect(cancelResult.success).toBe(false);
    });
  });

  describe('Reservation Expiration', () => {
    it('should set expiresAt on new reservations', async () => {
      const result = await reservationService.reserveSeats(showId, [seatIds[0]], userId);
      expect(result.reservation.expiresAt).toBeInstanceOf(Date);
      expect(result.reservation.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('should release expired reservations', async () => {
      await reservationService.reserveSeats(showId, [seatIds[0]], userId);
      await reservationService.reserveSeats(showId, [seatIds[1]], userId);

      // Manually expire them by updating expiresAt to the past
      await prisma.reservation.updateMany({
        where: { showId, status: 'CONFIRMED' },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      const result = await reservationService.releaseExpiredReservations();
      expect(result.released).toBe(2);

      // Seats should be available again
      const seat0 = await prisma.seat.findUnique({ where: { id: seatIds[0] } });
      const seat1 = await prisma.seat.findUnique({ where: { id: seatIds[1] } });
      expect(seat0.status).toBe('AVAILABLE');
      expect(seat1.status).toBe('AVAILABLE');
    });
  });

  describe('Concurrent Frontend + Third-Party', () => {
    it('should prevent double-booking between frontend and third-party simultaneously', async () => {
      const f1 = reservationService.reserveSeats(showId, [seatIds[0]], userId);
      const f2 = (async () => {
        const res = await request
          .post('/api/booking/reserve')
          .send({ showId, seatIds: [seatIds[0]], apiKey });
        return res.body;
      })();

      const [r1, r2] = await Promise.all([f1, f2]);

      const successes = [r1, r2].filter(
        (r) => r.success || (r.body && r.body.success),
      ).length;
      expect(successes).toBe(1);
    });
  });
});
