import assert from "node:assert/strict";
import test from "node:test";
import { siteOrigin } from "./site-origin";

test("a production build without PUBLIC_BASE_URL uses the production domain, never localhost", () => {
  assert.equal(siteOrigin({ NODE_ENV: "production" } as NodeJS.ProcessEnv), "https://priceai.io");
  assert.equal(siteOrigin({ NODE_ENV: "development" } as NodeJS.ProcessEnv), "http://localhost:3000");
});

test("PUBLIC_BASE_URL wins and loses its trailing slash", () => {
  assert.equal(siteOrigin({ NODE_ENV: "production", PUBLIC_BASE_URL: "https://staging.example.com/" } as NodeJS.ProcessEnv), "https://staging.example.com");
  assert.equal(siteOrigin({ NODE_ENV: "production", VERCEL_URL: "x.vercel.app" } as NodeJS.ProcessEnv), "https://x.vercel.app");
});

