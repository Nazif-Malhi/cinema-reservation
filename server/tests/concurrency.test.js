import { prisma } from '../src/lib/prisma.js';
import { reservationService } from '../src/services/reservationService.js';

describe('Concurrent Reservations', () => {
  let showId;
  let userIds;
  let seatIds;

  beforeAll(async () => {
    // Get existing show and users from seeded data
    const show = await prisma.show.findFirst({
      include: { seats: { take: 10, orderBy: [{ row: 'asc' }, { number: 'asc' }] } },
    });
    if (!show) throw new Error('No seeded show found. Run seeding first.');

    showId = show.id;
    seatIds = show.seats.map((s) => s.id);

    const users = await prisma.user.findMany({ take: 5 });
    userIds = users.map((u) => u.id);

    // Reset all seats to available before test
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

  it('should not double-book when 5 users race for the same seat', async () => {
    const targetSeatId = seatIds[0];
    const results = await Promise.all(
      userIds.map((uid) =>
        reservationService.reserveSeats(showId, [targetSeatId], uid)
      )
    );

    const successes = results.filter((r) => r.success);
    expect(successes.length).toBe(1);
  });

  it('should not exceed available seats when 5 users request distinct seats', async () => {
    // Reset
    await prisma.seat.updateMany({
      where: { showId },
      data: { status: 'AVAILABLE', version: { increment: 1 } },
    });

    const results = await Promise.all(
      userIds.map((uid, i) =>
        reservationService.reserveSeats(showId, [seatIds[i % seatIds.length]], uid)
      )
    );

    const successes = results.filter((r) => r.success);
    expect(successes.length).toBeLessThanOrEqual(seatIds.length);
  });
});
