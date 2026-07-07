import express from 'express';
import { reservationService } from '../../services/reservationService.js';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../config/logger.js';

const router = express.Router();

router.post('/reserve', async (req, res) => {
  try {
    const { showId, seatIds, apiKey } = req.body;

    if (!showId || !seatIds || !Array.isArray(seatIds) || seatIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'showId and seatIds (non-empty array) are required',
      });
    }

    if (apiKey !== process.env.THIRD_PARTY_API_KEY) {
      return res.status(401).json({
        success: false,
        message: 'Invalid API key',
      });
    }

    const systemUser = await prisma.user.findFirst({
      where: { role: 'SYSADMIN' },
    });

    if (!systemUser) {
      return res.status(500).json({
        success: false,
        message: 'System user not configured for third-party booking',
      });
    }

    const result = await reservationService.reserveSeats(showId, seatIds, systemUser.id);

    if (!result.success) {
      return res.status(409).json({
        success: false,
        message: result.errors[0],
      });
    }

    return res.json({
      success: true,
      message: 'Seats reserved successfully',
      data: result.reservation,
    });
  } catch (error) {
    logger.error(`Third-party booking error: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
});

router.get('/seats/:showId', async (req, res) => {
  try {
    const seats = await reservationService.getSeats(req.params.showId);
    return res.json({
      success: true,
      data: seats,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

export default router;
