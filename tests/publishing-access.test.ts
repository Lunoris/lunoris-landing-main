import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { getPayloadFromClientToken } from "@vercel/blob/client";
import { NextRequest } from "next/server";
import {
  confirmDirectUpload,
  createDirectUploadGrant,
  MediaValidationError,
} from "@/lib/mediaUpload";
import { readAuthenticatedFormData, verifyNewsWriteAuth } from "@/lib/newsAuth";

const KEY = "lunoris_test_secret_key_with_at_least_32_chars_long!!";

// Each test file runs in its own process, so these do not leak into other tests.
process.env.LUNORIS_NEWS_API_KEY = KEY;
process.env.LUNORIS_NEWS_HMAC_SECRET = KEY;
process.env.VERCEL = "1";
delete process.env.LUNORIS_ALLOWED_IPS;
delete process.env.LUNORIS_TRUST_CF_IP;
delete process.env.LUNORIS_TRUST_PROXY;

function request(ip: string, headers: Record<string, string>, body?: ReadableStream) {
  return new NextRequest("https://lunoris.com/api/news", {
    method: "POST",
    headers: { "x-vercel-forwarded-for": ip, ...headers },
    ...(body ? { body, duplex: "half" } : {}),
  });
}

describe("Login lockout", () => {
  it("locks out an abusive IP without blocking publishers on other IPs", () => {
    for (let i = 1; i <= 30; i++) {
      verifyNewsWriteAuth(request(`198.18.0.${i}`, { authorization: "Bearer wrong" }));
    }
    for (let i = 0; i < 5; i++) {
      verifyNewsWriteAuth(request("198.18.1.1", { authorization: "Bearer wrong" }));
    }

    const locked = verifyNewsWriteAuth(
      request("198.18.1.1", { authorization: `Bearer ${KEY}` })
    );
    assert.equal(locked.ok, false);
    assert.equal(locked.response?.status, 429);

    const publisher = verifyNewsWriteAuth(
      request("198.18.2.1", { authorization: `Bearer ${KEY}` })
    );
    assert.equal(publisher.ok, true);
  });
});

describe("Request body gate", () => {
  function trackedBody() {
    const state = { reads: 0 };
    const stream = new ReadableStream(
      {
        pull(controller) {
          state.reads += 1;
          controller.enqueue(new Uint8Array(1024));
          if (state.reads >= 4) controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    return { state, stream };
  }

  it("rejects a wrong key plus junk HMAC headers without reading the body", async () => {
    const { state, stream } = trackedBody();
    const res = await readAuthenticatedFormData(
      request(
        "198.18.3.1",
        {
          authorization: "Bearer wrong",
          "x-lunoris-timestamp": "1",
          "x-lunoris-signature": "junk",
        },
        stream
      )
    );
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.response.status, 401);
    assert.equal(state.reads, 0);
  });

  it("still reads the body when the API key is valid", async () => {
    const { state, stream } = trackedBody();
    await readAuthenticatedFormData(
      request(
        "198.18.3.2",
        {
          authorization: `Bearer ${KEY}`,
          "x-lunoris-timestamp": "1",
          "x-lunoris-signature": "junk",
        },
        stream
      )
    );
    assert.equal(state.reads, 4);
  });
});

describe("Direct uploads to Vercel Blob", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  const files = new Map<string, { type: string; data: Buffer }>();
  const deleted: string[] = [];
  let origin = "";
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", origin);
    if (url.pathname === "/api/delete") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        deleted.push(...(JSON.parse(raw).urls as string[]));
        res.setHeader("content-type", "application/json");
        res.end("null");
      });
      return;
    }
    if (url.pathname === "/api" || url.pathname === "/api/") {
      const target = url.searchParams.get("url") || "";
      const pathname = target.replace(`${origin}/store/`, "");
      const file = files.get(pathname);
      res.setHeader("content-type", "application/json");
      if (!file) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: "not_found", message: "not found" } }));
        return;
      }
      res.end(
        JSON.stringify({
          url: target,
          downloadUrl: target,
          pathname,
          size: file.data.length,
          contentType: file.type,
          contentDisposition: "inline",
          cacheControl: "public",
          uploadedAt: new Date().toISOString(),
          etag: "x",
        })
      );
      return;
    }
    res.end(files.get(url.pathname.replace("/store/", ""))?.data);
  });

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.VERCEL_BLOB_API_URL = `${origin}/api`;
    process.env.VERCEL_BLOB_RETRIES = "0";
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_teststore_testsecret";
    files.clear();
    deleted.length = 0;
  });

  it("limits the token to one path, type and size", async () => {
    const size = 30 * 1024 * 1024;
    const grant = await createDirectUploadGrant("video/mp4", size);
    const payload = getPayloadFromClientToken(grant.clientToken);
    assert.match(grant.pathname, /^news\/media\/\d+-[0-9a-f]{16}\.mp4$/);
    assert.equal(payload.pathname, grant.pathname);
    assert.deepEqual(payload.allowedContentTypes, ["video/mp4"]);
    assert.equal(payload.maximumSizeInBytes, size);
    assert.ok(Number(payload.validUntil) <= Date.now() + 10 * 60 * 1000);
  });

  it("refuses unsafe types, oversized files and servers without Blob", async () => {
    const status = (code: number) => (err: unknown) =>
      err instanceof MediaValidationError && err.statusCode === code;
    await assert.rejects(createDirectUploadGrant("image/svg+xml", 10), status(400));
    await assert.rejects(createDirectUploadGrant("constructor", 10), status(400));
    await assert.rejects(createDirectUploadGrant("image/png", 16 * 1024 * 1024), status(413));
    await assert.rejects(createDirectUploadGrant("image/png", 0), status(400));
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await assert.rejects(createDirectUploadGrant("image/png", 10), status(501));
  });

  it("confirms a genuine file and deletes a disguised one", async () => {
    const good = "news/media/1-0123456789abcdef.png";
    const bad = "news/media/2-0123456789abcdef.png";
    files.set(good, { type: "image/png", data: PNG });
    files.set(bad, { type: "image/png", data: Buffer.from("<svg onload=alert(1)></svg>") });

    const asset = await confirmDirectUpload(`${origin}/store/${good}`);
    assert.equal(asset.kind, "image");
    assert.equal(asset.size, PNG.length);

    await assert.rejects(confirmDirectUpload(`${origin}/store/${bad}`), MediaValidationError);
    assert.deepEqual(deleted, [`${origin}/store/${bad}`]);
  });

  it("never touches files outside the news media folder", async () => {
    files.set("news/store/articles-1.json", { type: "application/json", data: PNG });
    await assert.rejects(
      confirmDirectUpload(`${origin}/store/news/store/articles-1.json`),
      MediaValidationError
    );
    await assert.rejects(confirmDirectUpload("https://example.com/x.png"), MediaValidationError);
    assert.deepEqual(deleted, []);
  });
});
