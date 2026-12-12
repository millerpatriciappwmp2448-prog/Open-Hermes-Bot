const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');

async function main({app, bridge, code}) {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, locale: 'en-US'});
    const errors = [];
    page.on('pageerror', failure => errors.push(failure.name));
    page.setDefaultTimeout(15000);
    const back = () => page.getByLabel('Back', {exact: true}).last().click();
    await page.goto(app);
    await page.getByLabel('Settings', {exact: true}).click();
    await page.getByText('Your Hermes server', {exact: true}).click();
    await page.getByPlaceholder('https://host.tailnet.ts.net').fill(bridge);
    await page.getByPlaceholder('ABCD-EFGH').fill(code);
    await page.getByText('Pair this phone', {exact: true}).click();
    await page.getByText('Devices', {exact: true}).first().waitFor();
    await back();
    await page.getByText('Cue / Muse accounts', {exact: true}).click();

    async function create(provider, label) {
      await page.getByText(provider, {exact: true}).click();
      await page.getByLabel('Account label', {exact: true}).fill(label);
      await page.getByText('Create binding', {exact: true}).click();
      await page.getByText('https://connector.example.test/v1/connector/openapi.json', {exact: true}).waitFor();
      await page.getByText('Reveal binding key', {exact: true}).click();
      const token = await page.getByText(/^hlink_[\w-]+$/).innerText();
      const headers = {Authorization: `Bearer ${token}`};
      const response = await page.request.post(`${bridge}/v1/connector/connect`, {headers});
      assert.equal(response.status(), 200);
      const {id} = await response.json();
      await page.getByText('Refresh', {exact: true}).click();
      await page.getByLabel('Message this account', {exact: true}).waitFor();
      return {id, headers};
    }

    const cue = await create('Cue', 'Office');
    const muse = await create('Muse', 'Office');
    const endpoint = `${bridge}/v1/connector`;
    async function send(sender, to, message) {
      const response = await page.request.post(`${endpoint}/send`, {headers: sender.headers, data: {to, message}});
      assert.equal(response.status(), 202);
    }
    async function inbox(account, after = 0) {
      const response = await page.request.get(`${endpoint}/inbox?after=${after}`, {headers: account.headers});
      assert.equal(response.status(), 200);
      return (await response.json()).messages;
    }
    await page.getByLabel('Message this account').fill('From the phone');
    await page.getByText('Send', {exact: true}).click();
    await page.getByText('From the phone', {exact: true}).waitFor();
    assert.equal((await inbox(muse))[0].message, 'From the phone');
    assert.equal((await inbox(cue)).length, 0);
    await send(muse, cue.id, 'To Cue');
    const [received] = await inbox(cue);
    assert.equal(received.sender, muse.id);
    await send(cue, received.sender, 'Back to Muse');
    assert.equal((await inbox(muse)).at(-1).message, 'Back to Muse');
    await send(muse, 'owner', 'Back to the phone');
    await page.getByText('Back to the phone', {exact: true}).waitFor();
    await back();
    await back();
    const roster = page.getByRole('button').filter({hasText: muse.id.slice(-6)});
    await roster.click();
    await page.getByText('Back to the phone', {exact: true}).waitFor();
    await page.getByText('Unlink account', {exact: true}).click();
    await page.getByRole('button', {name: 'Unlink account', exact: true}).click();
    await page.getByLabel('Account label').waitFor();
    const revoked = await page.request.get(`${endpoint}/peers`, {headers: muse.headers});
    assert.equal(revoked.status(), 401);
    assert.deepEqual(errors, []);
    console.log('PASS: mobile pairing, binding keys, same-name routing, two-way mail, roster chat, unlink and revocation. Provider endpoints simulated by HTTP clients.');
  } finally { await browser.close(); }
}

main(JSON.parse(fs.readFileSync(0, 'utf8'))).catch(failure => { console.error(failure.message); process.exitCode = 1; });
