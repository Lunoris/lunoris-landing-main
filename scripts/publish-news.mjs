#!/usr/bin/env node
/**
 * Lunoris News Publisher CLI (HMAC-SHA256 v2)
 *
 * Supports:
 * 1) Publishing a news JSON file (with optional local image/video upload or remote media URLs):
 *    node scripts/publish-news.mjs --file ./my-article.json --image ./cover.png --video ./teaser.mp4
 *
 * 2) Uploading a standalone media file (JPG, PNG, WEBP, AVIF, MP4, WEBM):
 *    node scripts/publish-news.mjs --upload ./cover.png
 *
 * 3) Mirroring an external media URL onto the server's /uploads/news/:
 *    node scripts/publish-news.mjs --mirror-url https://example.com/artwork.jpg
 *
 * 4) Deleting an article by slug:
 *    node scripts/publish-news.mjs --delete my-article-slug
 *
 * Vercel rejects request bodies over 4.5 MB, so larger files go straight to Vercel Blob
 * with a one-file token from the API. Servers without Blob take the usual upload.
 */

import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { put } from "@vercel/blob/client";

const MAX_REQUEST_MEDIA_BYTES = 4 * 1024 * 1024;
const MEDIA_TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

async function loadEnvLocal() {
  try {
    const envPath = path.join(process.cwd(), ".env.local");
    const raw = await fs.readFile(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore if .env.local does not exist
  }
}

function buildAuthHeaders(method, pathname, bodyBytes = Buffer.alloc(0)) {
  const apiKey = process.env.LUNORIS_NEWS_API_KEY || "";
  const hmacSecret = process.env.LUNORIS_NEWS_HMAC_SECRET || apiKey;
  if (!apiKey && !hmacSecret) {
    throw new Error(
      "Missing LUNORIS_NEWS_API_KEY or LUNORIS_NEWS_HMAC_SECRET in environment or .env.local"
    );
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const headers = {};

  if (hmacSecret) {
    const bodySha256 = crypto
      .createHash("sha256")
      .update(bodyBytes)
      .digest("hex");
    const canonical = `v2.${timestamp}.${method.toUpperCase()}.${pathname}.${bodySha256}`;
    const sig = crypto
      .createHmac("sha256", hmacSecret)
      .update(canonical, "utf8")
      .digest("hex");
    headers["X-Lunoris-Timestamp"] = timestamp;
    headers["X-Lunoris-Signature"] = `v2=${sig}`;
  }
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }

  return headers;
}

async function sendMultipartSigned(targetUrl, method, form) {
  const parsedUrl = new URL(targetUrl);
  const serialized = new Request(targetUrl, { method, body: form });
  const contentType = serialized.headers.get("content-type");
  const rawBuffer = Buffer.from(await serialized.arrayBuffer());

  return fetch(targetUrl, {
    method,
    headers: {
      ...(contentType ? { "Content-Type": contentType } : {}),
      ...buildAuthHeaders(method, parsedUrl.pathname, rawBuffer),
    },
    body: rawBuffer,
  });
}

async function postJsonSigned(targetUrl, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  return fetch(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeaders("POST", new URL(targetUrl).pathname, body),
    },
    body,
  });
}

/** Uploads a file straight to Vercel Blob. Returns null if the server has no Blob storage. */
async function uploadDirect(baseUrl, filePath, buffer) {
  const contentType = MEDIA_TYPES[path.extname(filePath).toLowerCase()];
  if (!contentType) {
    throw new Error(`Unsupported media file: ${filePath}`);
  }
  const endpoint = `${baseUrl}/api/news/upload`;

  const grantRes = await postJsonSigned(endpoint, {
    action: "direct-upload",
    contentType,
    size: buffer.length,
  });
  if (grantRes.status === 501) return null;
  const grant = await grantRes.json();
  if (!grantRes.ok) throw new Error(`Upload refused: ${grant.error}`);

  const blob = await put(grant.pathname, buffer, {
    access: "public",
    token: grant.clientToken,
    contentType,
  });

  const confirmRes = await postJsonSigned(endpoint, {
    action: "confirm-upload",
    url: blob.url,
  });
  const confirmed = await confirmRes.json();
  if (!confirmRes.ok) throw new Error(`Upload rejected: ${confirmed.error}`);
  return confirmed;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

async function main() {
  await loadEnvLocal();
  const args = parseArgs(process.argv);
  const baseUrl = (
    args.url ||
    process.env.LUNORIS_SITE_URL ||
    "http://localhost:3001"
  ).replace(/\/+$/, "");

  // 1. Delete article by slug
  if (typeof args.delete === "string") {
    const targetUrl = `${baseUrl}/api/news/${encodeURIComponent(args.delete)}`;
    const parsedUrl = new URL(targetUrl);
    const res = await fetch(targetUrl, {
      method: "DELETE",
      headers: buildAuthHeaders("DELETE", parsedUrl.pathname, ""),
    });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  // 2. Upload standalone media file
  if (typeof args.upload === "string") {
    const fileBuf = await fs.readFile(args.upload);
    if (fileBuf.length > MAX_REQUEST_MEDIA_BYTES) {
      const direct = await uploadDirect(baseUrl, args.upload, fileBuf);
      if (direct) {
        console.log(JSON.stringify(direct, null, 2));
        process.exit(0);
      }
    }
    const form = new FormData();
    form.append("file", new Blob([fileBuf]), path.basename(args.upload));
    const res = await sendMultipartSigned(
      `${baseUrl}/api/news/upload`,
      "POST",
      form
    );
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  // 3. Mirror external media URL
  if (typeof args["mirror-url"] === "string") {
    const targetUrl = `${baseUrl}/api/news/upload`;
    const parsedUrl = new URL(targetUrl);
    const rawBody = JSON.stringify({ url: args["mirror-url"] });
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildAuthHeaders("POST", parsedUrl.pathname, Buffer.from(rawBody, "utf8")),
      },
      body: rawBody,
    });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  // 4. Publish article (JSON or multipart with files)
  if (typeof args.file === "string") {
    const rawJson = await fs.readFile(args.file, "utf8");
    const parsed = JSON.parse(rawJson);
    const targetUrl = `${baseUrl}/api/news`;

    let image =
      typeof args.image === "string" ? await fs.readFile(args.image) : null;
    let video =
      typeof args.video === "string" ? await fs.readFile(args.video) : null;
    if ((image?.length ?? 0) + (video?.length ?? 0) > MAX_REQUEST_MEDIA_BYTES) {
      const directVideo = video && (await uploadDirect(baseUrl, args.video, video));
      if (directVideo) {
        parsed.videoSrc = directVideo.url;
        parsed.isVideo = true;
        video = null;
      }
      if (image && image.length + (video?.length ?? 0) > MAX_REQUEST_MEDIA_BYTES) {
        const directImage = await uploadDirect(baseUrl, args.image, image);
        if (directImage) {
          parsed.image = directImage.url;
          image = null;
        }
      }
    }

    if (image || video) {
      const form = new FormData();
      form.append("payload", JSON.stringify(parsed));

      if (image) {
        form.append("imageFile", new Blob([image]), path.basename(args.image));
      }
      if (video) {
        form.append("videoFile", new Blob([video]), path.basename(args.video));
      }

      const res = await sendMultipartSigned(targetUrl, "POST", form);
      const data = await res.json();
      console.log(JSON.stringify(data, null, 2));
      process.exit(res.ok ? 0 : 1);
    } else {
      const parsedUrl = new URL(targetUrl);
      const bodyStr = JSON.stringify(parsed);
      const res = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildAuthHeaders("POST", parsedUrl.pathname, Buffer.from(bodyStr, "utf8")),
        },
        body: bodyStr,
      });
      const data = await res.json();
      console.log(JSON.stringify(data, null, 2));
      process.exit(res.ok ? 0 : 1);
    }
  }

  console.log(`Usage:
  node scripts/publish-news.mjs --file <article.json> [--image <cover.png>] [--video <clip.mp4>]
  node scripts/publish-news.mjs --upload <media-file>
  node scripts/publish-news.mjs --mirror-url <https://...>
  node scripts/publish-news.mjs --delete <slug>`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
