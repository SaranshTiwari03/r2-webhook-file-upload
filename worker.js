import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25MB

function createS3Client(env) {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    }
  });
}

function extractIdsFromUrl(url) {
  const urlParts = url.split('/');
  const index = urlParts.indexOf('webhook');

  if (index === -1 || index + 2 >= urlParts.length) {
    throw new Error('Invalid webhook URL format. Expected: .../webhook/{userId}/{workflowId}/...');
  }

  return {
    userId: urlParts[index + 1],
    workflowId: urlParts[index + 2]
  };
}

async function uploadToR2AndGetUrl(fileBuffer, fileName, contentType, env, userId, workflowId) {
  if (fileBuffer.byteLength > MAX_FILE_SIZE) {
    throw new Error(`File size exceeds maximum limit of 25MB`);
  }

  const s3Client = createS3Client(env);
  const timestamp = new Date().getTime();
  const key = `${userId}/${workflowId}/${timestamp}-${fileName}`;

  await s3Client.send(new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: key,
    Body: fileBuffer,
    ContentType: contentType,
    Metadata: {
      'user-id': userId,
      'workflow-id': workflowId
    }
  }));

  return await getSignedUrl(
    s3Client,
    new GetObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }),
    { expiresIn: 604800 }
  );
}

export default {
  async fetch(request, env) {
    const webhookUrl = request.url;

    if (request.method !== 'POST') {
      return new Response('Only POST requests are allowed', { status: 405 });
    }

    let userId, workflowId;
    try {
      ({ userId, workflowId } = extractIdsFromUrl(webhookUrl));
    } catch (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const contentType = request.headers.get('Content-Type') || '';

    try {
      if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const payload = {};
        const fileUrls = [];
        const errors = [];

        for (const [key, value] of formData.entries()) {
          if (value instanceof File) {
            try {
              const buffer = await value.arrayBuffer();
              if (buffer.byteLength > MAX_FILE_SIZE) {
                errors.push(`File ${value.name} exceeds 25MB limit`);
                continue;
              }
              const url = await uploadToR2AndGetUrl(buffer, value.name, value.type, env, userId, workflowId);
              fileUrls.push(url);
            } catch (err) {
              errors.push(`Error uploading ${value.name}: ${err.message}`);
            }
          } else {
            payload[key] = value;
          }
        }

        if (fileUrls.length > 0) payload.file_urls = fileUrls;
        if (errors.length > 0) payload.upload_errors = errors;

        const response = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        return new Response(await response.text(), {
          status: response.status,
          headers: response.headers
        });

      } else if (
        contentType.includes('application/octet-stream') ||
        contentType.includes('image/') ||
        contentType.includes('video/') ||
        contentType.includes('audio/')
      ) {
        const contentDisposition = request.headers.get('Content-Disposition') || '';
        const fileNameMatch = contentDisposition.match(/filename="?([^"]+)"?/);
        const fileName = fileNameMatch ? fileNameMatch[1] : 'file';

        const fileBuffer = await request.arrayBuffer();
        if (fileBuffer.byteLength > MAX_FILE_SIZE) {
          return new Response(JSON.stringify({ error: 'File size exceeds 25MB limit' }), {
            status: 413,
            headers: { 'Content-Type': 'application/json' }
          });
        }

        const fileUrl = await uploadToR2AndGetUrl(fileBuffer, fileName, contentType, env, userId, workflowId);

        const response = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_urls: [fileUrl] })
        });

        return new Response(await response.text(), {
          status: response.status,
          headers: response.headers
        });

      } else {
        const response = await fetch(webhookUrl, {
          method: 'POST',
          headers: request.headers,
          body: request.body
        });

        return new Response(await response.text(), {
          status: response.status,
          headers: response.headers
        });
      }

    } catch (error) {
      return new Response(JSON.stringify({ error: 'Error processing request', details: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }
};
