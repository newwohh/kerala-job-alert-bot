import fs from 'node:fs';
import path from 'node:path';

const apiBase = () => `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
const subscribersFile = path.resolve('data/subscribers.json');

function loadSubscribers() {
  const defaults = (process.env.TELEGRAM_CHAT_ID || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const set = new Set(defaults);
  try {
    if (fs.existsSync(subscribersFile)) {
      const data = JSON.parse(fs.readFileSync(subscribersFile, 'utf8'));
      if (Array.isArray(data)) {
        for (const id of data) if (id) set.add(String(id));
      }
    }
  } catch (e) {}
  return set;
}

const activeChats = loadSubscribers();

export function addSubscriber(chatId) {
  if (!chatId) return;
  const strId = String(chatId);
  if (!activeChats.has(strId)) {
    activeChats.add(strId);
    try {
      fs.mkdirSync(path.dirname(subscribersFile), { recursive: true });
      fs.writeFileSync(subscribersFile, JSON.stringify([...activeChats], null, 2));
      console.log(`Registered new Telegram subscriber: ${strId}`);
    } catch (e) {
      console.warn('Could not persist subscriber:', e.message);
    }
  }
}

export function getAllowedChats() {
  return [...activeChats];
}

export async function telegramCall(method, payload) {
  if (!process.env.TELEGRAM_BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN is missing');
  const response = await fetch(`${apiBase()}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!data.ok) throw new Error(data.description || `Telegram API error: ${method}`);
  return data.result;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendJobAlert(job, recipientEmail) {
  const chats = getAllowedChats();
  if (!chats.length) throw new Error('TELEGRAM_CHAT_ID is missing');

  const text = [
    '🎯 <b>NEW JOB MATCH</b>',
    `<b>${escapeHtml(job.title)}</b>`,
    `🏢 ${escapeHtml(job.company)} · 📍 ${escapeHtml(job.location)}`,
    recipientEmail
      ? `✉️ <b>Contact:</b> <code>${escapeHtml(recipientEmail)}</code>`
      : 'Apply through the job posting.'
  ].join('\n');
  const buttons = job.jobUrl ? [[{ text: '🔗 View Job Posting', url: job.jobUrl }]] : [];

  for (const chatId of chats) {
    try {
      await telegramCall('sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: buttons }
      });
    } catch (err) {
      console.warn(`Failed to send job alert to chat ${chatId}:`, err.message);
    }
  }
}
