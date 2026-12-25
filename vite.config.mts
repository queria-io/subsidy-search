import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// 募集回の索引 (pnpm build:data が置く public/data/) は、Vite の publicDir (既定の public/) として静的アセットに入る
export default defineConfig({
  plugins: [cloudflare()],
  server: {
    port: 8787,
    // src/data.ts は ASSETS を https://assets.local/ の URL で読む。開発では ASSETS を Vite の開発サーバーが返すので、この Host を通す
    allowedHosts: ["assets.local"],
  },
});
