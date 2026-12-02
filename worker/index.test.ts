import { describe, expect, it, vi } from "vitest";
import worker from "./index.ts";

function assetsReturning(body: string) {
  return {
    fetch: vi.fn(() => {
      return Promise.resolve(new Response(body));
    }),
  };
}

describe("worker", () => {
  it("serves the game on its own domain", async () => {
    const assets = assetsReturning("game");

    const response = await worker.fetch(new Request("https://ashfolk.com/?seed=7"), { ASSETS: assets });

    expect(await response.text()).toBe("game");
    expect(assets.fetch).toHaveBeenCalledOnce();
  });

  it.each(["ashfolk.svidskiy.workers.dev", "www.ashfolk.com"])(
    "redirects %s with the path and query kept",
    async (host) => {
      const assets = assetsReturning("game");

      const response = await worker.fetch(new Request(`https://${host}/manifest.webmanifest?seed=7&shape=round`), {
        ASSETS: assets,
      });

      expect(response.status).toBe(301);
      expect(response.headers.get("Location")).toBe("https://ashfolk.com/manifest.webmanifest?seed=7&shape=round");
      expect(assets.fetch).not.toHaveBeenCalled();
    }
  );

  it("serves a part of a film when asked for a range", async () => {
    const assets = assetsReturning("0123456789");

    const response = await worker.fetch(
      new Request("https://ashfolk.com/media/wide.mp4", { headers: { Range: "bytes=2-5" } }),
      { ASSETS: assets }
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 2-5/10");
    expect(response.headers.get("Content-Length")).toBe("4");
    expect(await response.text()).toBe("2345");
  });

  it("offers ranges on a whole film", async () => {
    const response = await worker.fetch(new Request("https://ashfolk.com/media/wide.mp4"), {
      ASSETS: assetsReturning("0123456789"),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(await response.text()).toBe("0123456789");
  });

  it("preserves a film range already served by the asset store", async () => {
    const assets = {
      fetch: () => {
        return Promise.resolve(
          new Response("2345", { headers: { "Content-Length": "4", "Content-Range": "bytes 2-5/10" }, status: 206 })
        );
      },
    };

    const response = await worker.fetch(
      new Request("https://ashfolk.com/media/wide.mp4", { headers: { Range: "bytes=2-5" } }),
      { ASSETS: assets }
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 2-5/10");
    expect(response.headers.get("Content-Length")).toBe("4");
    expect(await response.text()).toBe("2345");
  });

  it("serves the whole film for a range it does not read", async () => {
    const response = await worker.fetch(
      new Request("https://ashfolk.com/media/wide.mp4", { headers: { Range: "bytes=-3" } }),
      { ASSETS: assetsReturning("0123456789") }
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("0123456789");
  });

  it("returns the replacement film when the asset store declines a conditional range", async () => {
    const response = await worker.fetch(
      new Request("https://ashfolk.com/media/wide.mp4", { headers: { "If-Range": '"old-film"', Range: "bytes=2-5" } }),
      { ASSETS: assetsReturning("new film footage") }
    );

    expect(response.status).toBe(200);
    expect(response.headers.has("Content-Range")).toBe(false);
    expect(await response.text()).toBe("new film footage");
  });
});
