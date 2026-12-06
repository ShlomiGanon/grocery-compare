#!/usr/bin/env node
/**
 * Frame-rate check of the Phase 6 animations on a mid-range phone emulation: 390×844 touch viewport with the CPU slowed 4× through
 * the DevTools protocol (Lighthouse's "mid-tier mobile" factor). Each scenario records every animation frame with
 * requestAnimationFrame while the animation runs, and reports frames per second, the share of frames over 20 ms (a missed 60 Hz
 * frame) and the longest frame.
 *
 *   node apps/e2e/scripts/fps.mjs [--web http://localhost:3000] [--cpu 4] [--runs 3] [--gpu] [--json out.json]
 *
 * --gpu runs Chromium's full headless mode with GPU rasterisation (closer to a phone); without it, the headless shell rasterises
 * on the throttled CPU, which overstates the cost of painting.
 *
 * Starts its own demo API on a throw-away database (DATABASE_PATH=:memory:) unless --api URL is given (demo-api.mjs);
 * needs a production web build, as for measure.mjs.
 */
import { writeFileSync } from 'node:fs';
import { demoApi } from './demo-api.mjs';
import { arg, buildState, launch, newContext } from './ui-setup.mjs';

const WEB = arg('web', 'http://localhost:3000').replace(/\/$/, '');
await demoApi({ web: WEB });
const CPU = Number(arg('cpu', '4'));
const RUNS = Number(arg('runs', '3'));
const JSON_OUT = arg('json', null);

/** starts recording frames in the page; stop() resolves with the frame intervals in ms */
const startRecording = (page) =>
  page.evaluate(() => {
    window.__frames = [];
    window.__rec = true;
    let last = performance.now();
    const tick = (t) => {
      if (!window.__rec) return;
      window.__frames.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame((t) => {
      last = t;
      requestAnimationFrame(tick);
    });
  });
const stopRecording = (page) =>
  page.evaluate(() => {
    window.__rec = false;
    return window.__frames;
  });

const SCENARIOS = {
  'results list entry (fade + 8 px slide, 30 ms stagger)': async (page) => {
    await page.goto(WEB + '/location');
    await page.waitForLoadState('load');
    await startRecording(page);
    await page.getByRole('link', { name: /^(תוצאות|השוואה)$/ }).click();
    await page.waitForSelector('[data-testid=option-card]');
    await page.waitForTimeout(900);
  },
  'ranking switch (spring reorder + count-up)': async (page) => {
    await page.goto(WEB + '/results');
    await page.waitForSelector('[data-testid=option-card]');
    await page.waitForTimeout(800);
    const current = await page.locator('[role=radio][aria-checked=true]').getAttribute('data-mode');
    const next = current === 'nearest' ? 'cheapest' : 'nearest';
    await startRecording(page);
    await page.locator(`[role=radio][data-mode=${next}]`).click();
    await page.waitForSelector('[data-testid=results]');
    await page.waitForTimeout(900);
  },
  'sheet open, drag and close': async (page) => {
    await page.goto(WEB + '/results');
    await page.waitForSelector('[data-testid=option-card]');
    await page.waitForTimeout(800);
    await startRecording(page);
    await page.getByTestId('open-location-sheet').click();
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(500);
    const g = await page.locator('dialog[open] .sheet-grabber').boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + i * 8);
    await page.mouse.up(); // 80 px: springs back
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  },
  'scroll the results (sticky bar, large title)': async (page) => {
    await page.goto(WEB + '/results');
    await page.waitForSelector('[data-testid=option-card]');
    await page.waitForTimeout(800);
    await startRecording(page);
    for (let i = 0; i < 20; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(300);
  },
};

const summary = (frames) => {
  const f = frames.slice(1); // the first interval includes the start of recording
  const total = f.reduce((a, b) => a + b, 0);
  return {
    frames: f.length,
    fps: Math.round((f.length / total) * 1000 * 10) / 10,
    over20ms: Math.round((f.filter((x) => x > 20).length / f.length) * 1000) / 10,
    longestMs: Math.round(Math.max(...f)),
  };
};

const GPU = process.argv.includes('--gpu');
const browser = await launch({ gpu: GPU });
const ctx = await newContext(browser, { size: 'mobile', scheme: 'light' });
const page = await ctx.newPage();
await buildState(page, WEB);
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });

const out = {};
for (const [name, run] of Object.entries(SCENARIOS)) {
  const all = [];
  try {
    for (let i = 0; i < RUNS; i++) {
      await run(page);
      all.push(...(await stopRecording(page)).slice(1));
    }
    out[name] = summary([0, ...all]);
  } catch {
    out[name] = null; // the build under test has no such element (e.g. no sheet before v0.6.0)
    await page.evaluate(() => (window.__rec = false)).catch(() => {});
  }
}
await browser.close();

console.log(`CPU slowed ${CPU}×, 390×844 touch viewport, ${GPU ? 'GPU rasterisation (full headless)' : 'software rasterisation (headless shell)'}, ${RUNS} runs per scenario.\n`);
console.log('| Scenario | Frames | Frames per second | Frames over 20 ms | Longest frame |\n|---|---|---|---|---|');
for (const [k, v] of Object.entries(out)) console.log(v ? `| ${k} | ${v.frames} | ${v.fps} | ${v.over20ms} % | ${v.longestMs} ms |` : `| ${k} | n/a | | | |`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ cpu: CPU, gpu: GPU, runs: RUNS, results: out }, null, 2));
