import { reservationService } from './reservationService.js';
import { logger } from '../config/logger.js';

const CHECK_INTERVAL_MS = 30_000;
let intervalHandle = null;

export function startExpirationService() {
  logger.info('Starting reservation expiration service (check every 30s)');
  intervalHandle = setInterval(async () => {
    try {
      const result = await reservationService.releaseExpiredReservations();
      if (result.released > 0) {
        logger.info(`Expiration service released ${result.released} reservations`);
      }
    } catch (error) {
      logger.error(`Expiration service error: ${error.message}`);
    }
  }, CHECK_INTERVAL_MS);

  intervalHandle.unref();
}

export function stopExpirationService() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    logger.info('Stopped reservation expiration service');
  }
}
