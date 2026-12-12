'use strict';
/**
 * Built-in keep-alive self-ping: periodically calls the public `/health` URL
 * so the service stays awake without requiring UptimeRobot while running.
 *
 * Active automatically when RENDER_EXTERNAL_URL, PUBLIC_URL, or SELF_PING_URL is set.
 * Disable anytime with SELF_PING_ENABLED=false.
 */

const log = require('./log');

const DEFAULT_INTERVAL_MS = 4 * 60 * 1000; // 4 minutes (Render sleeps after 15 min idle)
const TIMEOUT_MS = 15000;

function resolvePingUrl(env = process.env) {
  if (String(env.SELF_PING_ENABLED || '').toLowerCase() === 'false') return null;
  const raw = String(env.SELF_PING_URL || env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  return raw.endsWith('/health') ? raw : `${raw}/health`;
}

function startSelfPing({
  url = resolvePingUrl(),
  intervalMs = Number(process.env.SELF_PING_INTERVAL_MS || DEFAULT_INTERVAL_MS),
  fetchImpl = fetch,
} = {}) {
  if (!url) return null;
  const safeInterval = Number.isFinite(intervalMs) && intervalMs >= 5000 ? intervalMs : DEFAULT_INTERVAL_MS;

  async function pingOnce() {
    try {
      const res = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) log.warn(`Self-ping ${url} returned HTTP ${res.status}`);
      return res.ok;
    } catch (err) {
      log.warn(`Self-ping ${url} failed: ${err.message}`);
      return false;
    }
  }

  const timer = setInterval(() => {
    void pingOnce();
  }, safeInterval);
  timer.unref?.();
  log.info(`Self-ping enabled: ${url} every ${Math.round(safeInterval / 1000)}s`);

  return {
    url,
    intervalMs: safeInterval,
    pingOnce,
    stop: () => clearInterval(timer),
  };
}

module.exports = { resolvePingUrl, startSelfPing, DEFAULT_INTERVAL_MS };
