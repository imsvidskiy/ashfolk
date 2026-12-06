import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, chromium, expect, type Page } from "@playwright/test";
import { createChromiumLaunchOptions } from "./chromium.ts";
import { WORLD_RISING_TIMEOUT } from "./launch.ts";
import { type PowerCast, SCENES, type Scene, type WeatherSetup } from "./scenes.ts";

const SYSTEM_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SETTLE_FRAMES = 60;
const SCENE_NAME = /^[a-z0-9-]+$/u;

interface Device {
  readonly name: string;
  readonly options: BrowserContextOptions;
}

const DEVICES: readonly Device[] = [
  { name: "wide", options: { deviceScaleFactor: 2, viewport: { height: 900, width: 1440 } } },
  {
    name: "tablet",
    options: { deviceScaleFactor: 2, hasTouch: true, isMobile: true, viewport: { height: 1024, width: 768 } },
  },
  {
    name: "phone",
    options: { deviceScaleFactor: 3, hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } },
  },
];

function sceneOf(argument: string): Scene {
  const split = argument.indexOf("=");
  const name = split < 0 ? argument : argument.slice(0, split);

  if (!SCENE_NAME.test(name)) {
    throw new Error(`Scene names use lowercase letters, digits and dashes, got "${name}"`);
  }

  if (split >= 0) {
    return { name, query: argument.slice(split + 1) };
  }

  const known = SCENES.find((scene) => {
    return scene.name === name;
  });

  if (known === undefined) {
    throw new Error(
      `Unknown scene "${name}". Known: ${SCENES.map((scene) => {
        return scene.name;
      }).join(", ")}`
    );
  }

  return known;
}

async function waitForFrames(page: Page, count: number): Promise<void> {
  await page.evaluate((frames) => {
    return new Promise<void>((resolve) => {
      let left = frames;

      function tick(): void {
        left -= 1;

        if (left <= 0) {
          resolve();

          return;
        }

        requestAnimationFrame(tick);
      }

      requestAnimationFrame(tick);
    });
  }, count);
}

async function castPower(page: Page, cast: PowerCast, ticks?: number): Promise<void> {
  const start = await page.evaluate((command) => {
    const { session } = Reflect.get(window, "ashfolk");

    session.send({ ...command, type: "usePower" });

    return Number(session.frame.tick);
  }, cast);

  if (ticks === undefined) {
    return;
  }

  await page.evaluate(() => {
    Reflect.get(window, "ashfolk").session.send({ isPaused: false, type: "setPaused" });
  });
  await page.waitForFunction((target) => {
    const { session } = Reflect.get(window, "ashfolk");

    if (session.frame.tick < target) {
      return false;
    }

    session.send({ isPaused: true, type: "setPaused" });

    return true;
  }, start + ticks);
}

async function applyWeather(page: Page, weather: WeatherSetup): Promise<void> {
  await page.evaluate((kind) => {
    const { session } = Reflect.get(window, "ashfolk");

    session.send({ type: "setWeather", weather: kind });
    session.send({ speed: 4, type: "setSpeed" });
    session.send({ isPaused: false, type: "setPaused" });
  }, weather.kind);
  await page.waitForFunction(
    (minimumCover) => {
      const { session } = Reflect.get(window, "ashfolk");

      if (session.frame.weather.cloudCover < minimumCover) {
        return false;
      }

      session.send({ isPaused: true, type: "setPaused" });

      return true;
    },
    weather.minimumCover,
    { timeout: WORLD_RISING_TIMEOUT }
  );
  await waitForFrames(page, SETTLE_FRAMES);
}

async function adapterName(browser: Browser, baseUrl: string): Promise<string> {
  const page = await browser.newPage();

  try {
    await page.goto(baseUrl);

    return await page.evaluate(async () => {
      if (!("gpu" in navigator)) {
        return "no WebGPU";
      }

      const adapter = await navigator.gpu.requestAdapter();

      return adapter === null ? "none" : `${adapter.info.vendor} ${adapter.info.architecture}`;
    });
  } finally {
    await page.close();
  }
}

async function shoot(browser: Browser, address: string, scene: Scene, device: Device, path: string): Promise<void> {
  const context = await browser.newContext(device.options);

  try {
    const page = await context.newPage();

    await page.goto(address);
    await page
      .waitForFunction(
        () => {
          return Reflect.has(window, "ashfolk");
        },
        undefined,
        { timeout: WORLD_RISING_TIMEOUT }
      )
      .catch(() => {
        throw new Error("Shots need a dev server, where the engine is on window.ashfolk");
      });
    await expect(page.getByRole("status")).toBeHidden({ timeout: WORLD_RISING_TIMEOUT });

    await waitForFrames(page, SETTLE_FRAMES);

    if (scene.weather !== undefined) {
      await applyWeather(page, scene.weather);
    }

    if (scene.cast !== undefined) {
      await castPower(page, scene.cast, scene.ticksAfterCast);
    }

    if (scene.seconds !== undefined) {
      await page.waitForTimeout(scene.seconds * 1000);
    }

    await page.screenshot({ path });
  } finally {
    await context.close();
  }
}

async function shootScenes(baseUrl: string, folder: string, scenes: readonly Scene[]): Promise<void> {
  const defaultPath = process.platform === "darwin" ? SYSTEM_CHROME : undefined;
  const browser = await chromium.launch(createChromiumLaunchOptions(defaultPath));

  try {
    await mkdir(folder, { recursive: true });

    console.log(`WebGPU adapter: ${await adapterName(browser, baseUrl)}`);

    for (const scene of scenes) {
      for (const device of DEVICES) {
        const path = join(folder, `${scene.name}-${device.name}.png`);

        // biome-ignore lint/performance/noAwaitInLoops: one GPU browser renders one scene at a time
        await shoot(browser, new URL(`?${scene.query}`, baseUrl).href, scene, device, path);
        console.log(path);
      }
    }
  } finally {
    await browser.close();
  }
}

const [serverUrl, shotsFolder, ...sceneArguments] = process.argv.slice(2);

if (serverUrl === undefined || shotsFolder === undefined) {
  throw new Error("Usage: bun run shots <base-url> <folder> [scene or name=query ...]");
}

await shootScenes(serverUrl, shotsFolder, sceneArguments.length === 0 ? SCENES : sceneArguments.map(sceneOf));
