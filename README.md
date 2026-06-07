# R2 Webhook File Upload Worker

A Cloudflare Worker that intercepts webhook requests containing file uploads, stores the files in Cloudflare R2, and forwards the webhook with signed URLs replacing the raw file data.

Supports multipart/form-data (multiple files), binary uploads (octet-stream, image/*, video/*, audio/*), and passes non-file requests through unchanged.

## How It Works

1. Webhook sender posts to this worker's URL (which must contain `/webhook/{userId}/{workflowId}/`)
2. Worker extracts files from the request
3. Files are uploaded to R2 under `{userId}/{workflowId}/{timestamp}-{filename}`
4. Worker forwards the webhook to the same URL with `file_urls` array (signed 7-day URLs) replacing raw file data

## Setup

```bash
npm install -g wrangler
wrangler deploy
wrangler secret put CLOUDFLARE_ACCOUNT_ID
wrangler secret put R2_ACCESS_KEY_ID
wrangler secret put R2_SECRET_ACCESS_KEY
```

Update `wrangler.toml` with your actual R2 bucket name.

## URL Format

The worker URL must include the user and workflow identifiers:

```
https://r2-webhook-file-upload.your-subdomain.workers.dev/webhook/{userId}/{workflowId}/
```

## Supported Content Types

| Type | Behaviour |
|------|-----------|
| `multipart/form-data` | Extracts all files, uploads to R2, forwards JSON with `file_urls` |
| `application/octet-stream`, `image/*`, `video/*`, `audio/*` | Uploads binary body to R2, forwards JSON with `file_urls` |
| Everything else | Forwarded to the same URL unchanged |

## Limits

- Max file size: **25MB** per file
- Signed URL expiry: **7 days**

## R2 Storage Structure

```
{userId}/{workflowId}/{timestamp}-{filename}
```
