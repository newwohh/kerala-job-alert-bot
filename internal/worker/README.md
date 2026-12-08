# Background Service Worker

Searches for jobs via SerpAPI, saves new listings to MongoDB, and sends Telegram alerts with the posting link and a contact email when available. Set `REQUIRE_EMAIL=false` to include listings without an email address.
