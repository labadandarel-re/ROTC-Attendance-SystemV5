import { checkDatabase } from './db.js';

export async function healthHandler(_req, res) {
  try {
    const connected = await checkDatabase();
    res.status(200).json({
      success: true,
      service: 'adssu-rotc-api',
      database: connected ? 'connected' : 'unavailable',
    });
  } catch {
    res.status(503).json({
      success: false,
      service: 'adssu-rotc-api',
      database: 'unavailable',
    });
  }
}
