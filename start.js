#!/usr/bin/env node

/* eslint-disable no-console,@typescript-eslint/no-var-requires */
const crypto = require('crypto');
const http = require('http');
const path = require('path');

// 若未显式配置 CRON_SECRET，自动生成进程内随机密钥供内部定时调度与 /api/cron 鉴权共用
if (!process.env.CRON_SECRET) {
  process.env.CRON_SECRET = crypto.randomBytes(32).toString('hex');
}

// 调用 generate-manifest.js 生成 manifest.json
function generateManifest() {
  console.log('Generating manifest.json for Docker deployment...');

  try {
    const generateManifestScript = path.join(
      __dirname,
      'scripts',
      'generate-manifest.js',
    );
    require(generateManifestScript);
  } catch (error) {
    console.error('❌ Error calling generate-manifest.js:', error);
    throw error;
  }
}

generateManifest();

// 直接在当前进程中启动 standalone Server（`server.js`）
require('./server.js');

// 容器内 HOSTNAME 默认为 0.0.0.0（或 ::），本地回环探测与 cron 请求统一发往 127.0.0.1
const rawHostname = process.env.HOSTNAME;
const LOCAL_HOST =
  !rawHostname || rawHostname === '0.0.0.0' || rawHostname === '::'
    ? '127.0.0.1'
    : rawHostname;
const LOCAL_PORT = process.env.PORT || 3000;
const BASE_URL = `http://${LOCAL_HOST}:${LOCAL_PORT}`;
const TARGET_URL = `${BASE_URL}/login`;

const MAX_POLL_ATTEMPTS = 120;
const CRON_INTERVAL_MS = process.env.NODE_ID ? 10 * 60 * 1000 : 60 * 60 * 1000;
const MAX_CRON_LOG_BYTES = 8 * 1024;

let pollAttempts = 0;
let pollInFlight = false;
let cronInFlight = false;
let serverReady = false;
let shuttingDown = false;
let initialCronTimer = null;
let cronIntervalTimer = null;
let activePollReq = null;
let activeCronReq = null;

function cleanupTimers() {
  shuttingDown = true;
  clearInterval(readyPollTimer);
  if (initialCronTimer) {
    clearTimeout(initialCronTimer);
    initialCronTimer = null;
  }
  if (cronIntervalTimer) {
    clearInterval(cronIntervalTimer);
    cronIntervalTimer = null;
  }
  if (activePollReq) {
    activePollReq.destroy();
    activePollReq = null;
  }
  if (activeCronReq) {
    activeCronReq.destroy();
    activeCronReq = null;
  }
}

process.on('SIGTERM', cleanupTimers);
process.on('SIGINT', cleanupTimers);

// 每 1 秒轮询一次，直到服务返回 2xx 或达到上限
const readyPollTimer = setInterval(() => {
  if (process.env.SERVER_MODE === 'lite') {
    clearInterval(readyPollTimer);
    return;
  }
  if (shuttingDown || serverReady || pollInFlight) {
    return;
  }

  pollAttempts += 1;
  if (pollAttempts > MAX_POLL_ATTEMPTS) {
    console.error(
      `Server readiness polling exceeded ${MAX_POLL_ATTEMPTS}s, stopping cron bootstrap.`,
    );
    clearInterval(readyPollTimer);
    return;
  }

  pollInFlight = true;
  if (pollAttempts === 1 || pollAttempts % 10 === 0) {
    console.log(`Waiting for server (${pollAttempts}s): ${TARGET_URL}`);
  }

  const req = http.get(TARGET_URL, (res) => {
    res.resume();
    pollInFlight = false;
    activePollReq = null;

    if (
      !serverReady &&
      !shuttingDown &&
      res.statusCode &&
      res.statusCode >= 200 &&
      res.statusCode < 300
    ) {
      serverReady = true;
      console.log('Server is up, stop polling.');
      clearInterval(readyPollTimer);

      initialCronTimer = setTimeout(() => {
        initialCronTimer = null;
        if (!shuttingDown) {
          executeCronJob();
        }
      }, 3000);
      initialCronTimer.unref();

      cronIntervalTimer = setInterval(() => {
        if (!shuttingDown) {
          executeCronJob();
        }
      }, CRON_INTERVAL_MS);
      cronIntervalTimer.unref();
    }
  });

  activePollReq = req;
  req.on('error', () => {
    pollInFlight = false;
    activePollReq = null;
    // 服务尚未就绪时的 ECONNREFUSED 属于正常轮询阶段，等待下一次重试
  });

  req.on('close', () => {
    pollInFlight = false;
    if (activePollReq === req) {
      activePollReq = null;
    }
  });

  req.setTimeout(2000, () => {
    req.destroy();
  });
}, 1000);
readyPollTimer.unref();

// 执行 cron 任务的函数
function executeCronJob() {
  if (cronInFlight || shuttingDown) {
    return;
  }
  cronInFlight = true;
  const cronUrl = `${BASE_URL}/api/cron`;

  console.log(`Executing cron job: ${cronUrl}`);

  // /api/cron 已启用鉴权：配置了 CRON_SECRET 时必须携带
  const headers = {};
  if (process.env.CRON_SECRET) {
    headers['Authorization'] = `Bearer ${process.env.CRON_SECRET}`;
  }

  const req = http.get(cronUrl, { headers }, (res) => {
    let data = '';
    let truncated = false;

    res.on('data', (chunk) => {
      if (data.length < MAX_CRON_LOG_BYTES) {
        data += chunk
          .toString('utf8')
          .slice(0, MAX_CRON_LOG_BYTES - data.length);
      } else {
        truncated = true;
      }
    });

    res.on('end', () => {
      cronInFlight = false;
      if (activeCronReq === req) {
        activeCronReq = null;
      }
      const suffix = truncated ? '...(truncated)' : '';
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        console.log('Cron job executed successfully:', data + suffix);
      } else {
        console.error('Cron job failed:', res.statusCode, data + suffix);
      }
    });
  });

  activeCronReq = req;

  req.on('error', (err) => {
    cronInFlight = false;
    if (activeCronReq === req) {
      activeCronReq = null;
    }
    if (!shuttingDown) {
      console.error('Error executing cron job:', err);
    }
  });

  req.on('close', () => {
    cronInFlight = false;
    if (activeCronReq === req) {
      activeCronReq = null;
    }
  });

  req.setTimeout(100000, () => {
    console.error('Cron job timeout');
    req.destroy();
  });
}
