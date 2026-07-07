import express from 'express';
import { reservationService } from '../../services/reservationService.js';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../config/logger.js';

const router = express.Router();

router.post('/concurrent-reservations', async (req, res) => {
  const startTime = Date.now();

  try {
    const { userCount = 100, seatsPerRequest = 2, useThirdParty = false } = req.body;

    if (useThirdParty) {
      const apiKey = process.env.THIRD_PARTY_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ success: false, message: 'THIRD_PARTY_API_KEY not configured' });
      }
    }

    const show = await prisma.show.findFirst({
      include: { seats: { where: { status: 'AVAILABLE' } } },
    });

    if (!show || show.seats.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No show or available seats found. Ensure seeding has run.',
      });
    }

    const users = useThirdParty
      ? [await prisma.user.findFirst()]
      : await prisma.user.findMany({ take: userCount });

    if (!users || users.length === 0 || (useThirdParty && !users[0])) {
      return res.status(400).json({
        success: false,
        message: 'No users found. Ensure seeding has run.',
      });
    }

    const availableSeatIds = show.seats.map((s) => s.id);
    let successful = 0;
    let failed = 0;
    let totalSeatsReserved = 0;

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
      } catch {
        failed++;
      }
    };

    const userIds = useThirdParty
      ? Array.from({ length: userCount }, () => users[0].id)
      : users.map((u) => u.id);

    await Promise.all(userIds.map((uid) => runRequest(uid)));

    const uniqueReservedSeats = await prisma.seat.count({
      where: { showId: show.id, status: 'RESERVED' },
    });

    const doubleBookings = uniqueReservedSeats < totalSeatsReserved
      ? totalSeatsReserved - uniqueReservedSeats
      : 0;

    const duration = `${Date.now() - startTime}ms`;

    logger.info(
      `Simulation: ${userCount} req, ${successful} ok, ${failed} fail, ${totalSeatsReserved} seats, ${doubleBookings} double-bookings, ${duration}`
    );

    return res.json({
      success: true,
      message: `Simulation completed in ${duration}`,
      data: {
        totalRequests: userCount,
        successful,
        failed,
        totalSeatsReserved,
        doubleBookings,
        duration,
      },
    });
  } catch (error) {
    logger.error(`Simulation error: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

export default router;
