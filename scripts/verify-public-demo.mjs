import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {assertAccessibility} from './browser-accessibility.mjs';
// Browser tooling is a development dependency; it is not bundled into the app.
import { launchBrowser, nextLinkKey } from "./browser-launch.mjs";
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:4195/';
const shots = process.env.BROWSER_SCREENSHOTS;
if (shots) await mkdir(shots, {recursive: true});
// Allow the same cold-start window as the account and staff suites on CI.
const browser = await launchBrowser();
try {
  for (const [width, height] of [[1440,900],[390,844],[320,700]]) {
    const context = await browser.newContext({viewport:{width,height},isMobile:width<500 && browser.browserType().name() !== "firefox",hasTouch:width<500});
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const pageErrors=[];
    page.on('pageerror', error => pageErrors.push(error.message));
    const requestRoutes=[];
    page.on('request', req => requestRoutes.push(new URL(req.url()).pathname));
    const response = await page.goto(base,{waitUntil:'domcontentloaded',timeout:15000});
    assert.equal(response.status(),200);
    await page.getByText('PUBLIC DEMO',{exact:true}).waitFor();
    const choose = page.getByRole('group',{name:'Choose an experience'});
    assert.equal(await choose.getByRole('button').count(),3);
    async function assertFits() {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    }
    await assertFits();
    await assertAccessibility(page, `public home ${width}px`);
    if (shots) await page.screenshot({path:`${shots}/home-${width}.png`,animations:'disabled',timeout:9000});
    if (width===1440) {
      await page.keyboard.press(nextLinkKey(browser));
      assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'Skip to content');
    }
    await choose.getByRole('button',{name:/Make Me Laugh/}).click();
    const styles=page.getByRole('group',{name:'Conversation style'});
    assert.equal(await styles.getByRole('button').count(),3);
    const surprise=styles.getByRole('button',{name:/Surprise Me/});
    await surprise.click();
    assert.equal(await surprise.getAttribute('aria-pressed'),'true');
    assert.doesNotMatch(await page.locator('.style-suggestion').innerText(), /Make Me Laugh/i);
    await assertFits();
    if (shots) await page.screenshot({path:`${shots}/style-${width}.png`,animations:'disabled',timeout:9000});
    await page.getByRole('button',{name:/Choose my time/}).click();
    await page.getByRole('button',{name:/Match Me Now/}).click();
    const dialog=page.getByRole('dialog',{name:'Before your first moment'});
    await dialog.getByRole('checkbox').nth(0).check();
    await dialog.getByRole('checkbox').nth(1).check();
    await dialog.getByRole('button',{name:/Find my fictional match/}).click();
    await page.getByRole('button',{name:/Simulate host acceptance/}).click();
    await page.getByRole('button',{name:/Confirm .* demo checkout/}).click();
    await page.getByRole('button',{name:/Enter simulated room/}).click();
    await page.getByRole('button',{name:/Finish demo session/}).waitFor();
    await assertFits();
    await page.getByRole('button',{name:/Finish demo session/}).click();
    await page.getByRole('button',{name:'5 stars for Conversation Quality',exact:true}).click();
    await page.getByRole('button',{name:'5 stars for Comfort & Respect',exact:true}).click();
    await page.getByRole('button',{name:'Save demo review',exact:true}).click();
    await page.getByRole('button',{name:'Update demo review',exact:true}).waitFor();
    await page.getByRole('group',{name:'Optional demo tip'}).getByRole('button',{name:'$5',exact:true}).click();
    await page.getByRole('button',{name:'Confirm $5 demo tip',exact:true}).click();
    await page.getByText('$5 demo tip confirmed. No real payment.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Receipt & refunds',exact:true}).click();
    const receipt=page.getByRole('dialog',{name:'Your session details',exact:true});
    await receipt.getByRole('button',{name:'Try the seven-day demo refund',exact:true}).click();
    await receipt.getByRole('button',{name:'Share refund feedback',exact:true}).waitFor();
    assert.equal(await receipt.locator('div').filter({has:page.locator('dt').filter({hasText:/^Final demo net$/})}).last().locator('dd').textContent(),'$0');
    assert.equal(await receipt.locator('div').filter({has:page.locator('dt').filter({hasText:/^Tip refund$/})}).last().locator('dd').textContent(),'−$5');
    await assertFits();
    if (shots) await page.screenshot({path:`${shots}/refund-${width}.png`,animations:'disabled'});
    await assertAccessibility(page, `refund dialog ${width}px`);
    await page.keyboard.press('Escape');
    await receipt.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'Receipt & refunds');
    const openTools=()=>page.getByRole('button',{name:width<500?'Open menu':'Demo tools',exact:true}).click();
    await openTools();
    await page.getByRole('button',{name:'Host studio preview',exact:true}).click();
    await page.getByRole('heading',{name:'Share stories, games, and conversation.',exact:true}).waitFor();
    await assertFits();
    await openTools();
    await page.getByRole('button',{name:'Operations preview',exact:true}).click();
    await page.getByRole('heading',{name:'Care behind every conversation.',exact:true}).waitFor();
    await page.getByRole('group',{name:'Operations sections'}).getByRole('button',{name:'Refunds',exact:true}).click();
    await page.getByRole('heading',{name:'Refund reviews',exact:true}).waitFor();
    await assertFits();
    assert.equal(requestRoutes.some(path=>path.startsWith('/api/')||path==='/signin-with-chatgpt'),false);
    assert.deepEqual(pageErrors,[]);
    console.log(`${width}×${height}: anonymous launch, 3 styles, Surprise Me, matching, checkout, room, review, tip, full refund, host and operations previews; no overflow, API calls or page errors`);
    await context.close();
  }
} finally {await browser.close();}
