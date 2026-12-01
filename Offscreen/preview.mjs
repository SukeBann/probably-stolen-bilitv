import {join} from 'node:path';
import {homedir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBrowser} from './chromium.mjs';
import {installMonitor} from './preferences.mjs';
import {monitorMountCode} from './mount-code.mjs';

const localData = process.env.LOCALAPPDATA || join(homedir(),'AppData','Local');
const profileDirectory = join(localData,'DeepSpaceBilibili','Preview','Chrome');
const browser = await startBrowser({visible:true, profileDirectory});
const stop = () => { void browser.close().catch(error => console.error(error.message)); };
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
try {
  const page = await browser.page();
  await installMonitor(page,join(browser.profile,'monitor-settings.json'),await monitorMountCode());
  await page.call('Page.navigate',{url:'https://www.bilibili.com/'});
  let cards=0;
  for (let attempt=0;attempt<80 && !cards;attempt++) {
    await sleep(250);
    cards=await page.evaluate("document.body?.shadowRoot?.querySelectorAll('.card').length || 0");
  }
  console.log(cards ? 'Ready: '+cards+' home recommendations' : 'Home opened; waiting for recommendations');
  await browser.closed;
} finally {
  process.removeListener('SIGINT',stop);
  process.removeListener('SIGTERM',stop);
  await browser.close();
}
