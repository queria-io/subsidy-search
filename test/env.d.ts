// cloudflare:test / cloudflare:workers の型に、この Worker のバインディングと export を与える
declare namespace Cloudflare {
  interface Env {
    ASSETS: Fetcher;
  }
  interface GlobalProps {
    mainModule: typeof import("../src/index");
  }
}
