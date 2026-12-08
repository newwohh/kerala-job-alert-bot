import 'dotenv/config';
import express from 'express';
import cron from 'node-cron';
import { PrismaClient } from '@prisma/client';
import { processNextJob } from './processor.js';
import { telegramCall, addSubscriber } from './telegram.js';

const prisma = new PrismaClient();
const app = express();
app.use(express.json({ limit: '2mb' }));
const port = Number(process.env.PORT || 3000);

function requireAdmin(req, res, next) {
  const expected = process.env.ADMIN_API_KEY;
  if (!expected || req.header('x-admin-key') !== expected) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

app.get('/health', (_req, res) => res.json({ ok: true, status: 'healthy', worker: 'active' }));

app.post('/jobs/search', requireAdmin, async (req, res) => {
  try {
    const maxJobs = req.body?.maxJobs ? Number(req.body.maxJobs) : undefined;
    const result = await processNextJob({ maxJobs });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/jobs', requireAdmin, async (_req, res) => {
  const jobs = await prisma.job.findMany({ orderBy: { discoveredAt: 'desc' }, take: 100 });
  res.json(jobs);
});
async function handleMessage(update) {
  const msg = update.message;
  if (!msg || !msg.text) return;
  const fromChat = String(msg.chat?.id ?? '');
  if (fromChat) addSubscriber(fromChat);

  const text = msg.text.trim().toLowerCase();
  if (text.startsWith('/get-one') || text.startsWith('/get_one') || text === '/get') {
    await telegramCall('sendMessage', {
      chat_id: fromChat,
      text: `🔍 Searching online for a new job now...`
    });

    try {
      const result = await processNextJob({ maxJobs: 1 });
      if (result.added === 0) {
        if (result.discovered > 0) {
          await telegramCall('sendMessage', {
            chat_id: fromChat,
            text: `ℹ️ Discovered ${result.discovered} listings, but they have already been saved. Will check again at 7:00 PM!`
          });
        } else {
          await telegramCall('sendMessage', {
            chat_id: fromChat,
            text: 'ℹ️ No new jobs found online at this moment. Will check again at 7:00 PM!'
          });
        }
      }
    } catch (err) {
      console.error('Manual /get-one search error:', err.message);
      await telegramCall('sendMessage', {
        chat_id: fromChat,
        text: `⚠️ Search error: ${err.message}`
      });
    }
  } else if (text === '/start') {
    await telegramCall('sendMessage', {
      chat_id: fromChat,
      text: `👋 Hello! I am your Job Assistant.\n\n⏰ I automatically search and send 5 new jobs every day at 7:00 PM UAE time.\n\n⚡️ You can also trigger an immediate job search anytime by sending: /get-one`
    });
  }
}

async function telegramPoller() {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
    console.warn('Telegram is not configured; skipping bot polling.');
    return;
  }

  // Register command in menu
  try {
    await telegramCall('setMyCommands', {
      commands: [
        { command: 'get_one', description: 'Fetch and process 1 new job now' },
        { command: 'start', description: 'Bot status and overview' }
      ]
    });
  } catch (e) {
    console.warn('Could not register bot commands menu:', e.message);
  }

  let offset = 0;
  while (true) {
    try {
      const updates = await telegramCall('getUpdates', {
        offset,
        timeout: 25,
        allowed_updates: ['message']
      });
      for (const update of updates) {
        offset = update.update_id + 1;
        try {
          if (update.message) {
            await handleMessage(update);
          }
        } catch (e) {
          console.error('Telegram update handler failed:', e.message);
        }
      }
    } catch (e) {
      console.error('Telegram polling error:', e.message);
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}

// Schedule daily job search (defaults to 15:00 UTC = 7:00 PM UAE Time every day)
const cronSchedule = process.env.DAILY_CRON || '0 15 * * *';
const maxJobsDaily = Math.max(1, Number(process.env.MAX_JOBS_PER_RUN || 5));
cron.schedule(cronSchedule, async () => {
  console.log(`⏰ Running daily job search (${maxJobsDaily} jobs per day at 7:00 PM UAE)...`);
  try {
    const result = await processNextJob({ maxJobs: maxJobsDaily });
    console.log(`Daily run finished: Discovered ${result.discovered}, Added ${result.added}, Skipped ${result.skippedDuplicates}`);
  } catch (err) {
    console.error('Scheduled daily job search error:', err.message);
  }
});

app.listen(port, () => {
  console.log(`Worker listening on http://localhost:${port}`);
  console.log(`Daily cron active: "${cronSchedule}" (15:00 UTC / 7:00 PM UAE)`);
});
telegramPoller().catch(e => console.error('Telegram poller stopped:', e));

process.on('SIGINT', async () => { await prisma.$disconnect(); process.exit(0); });
process.on('SIGTERM', async () => { await prisma.$disconnect(); process.exit(0); });
