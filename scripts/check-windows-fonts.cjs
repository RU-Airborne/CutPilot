const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
app.setPath('userData', require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'cutpilot-font-check-')));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  try {
    await win.loadFile(path.join(root, 'dist/index.html'));
    // This check runs in a fresh profile, including any first-launch screens.
    const ready = await win.webContents.executeJavaScript(`(async()=>{
      for(let i=0;i<200;i++){
        const settings=document.querySelector('[data-page="settings"]');
        if(settings){
          settings.click();
          document.querySelector('[aria-label="Pin sidebar open"]')?.click();
          return true;
        }
        document.querySelector('.themepick .setup-primary, .launch-skip')?.click();
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      return false;
    })()`);
    assert.ok(ready, 'CutPilot did not reach the sidebar during first launch');
    await pause(300);
    // This window loads the production bundle used by the Windows installer.
    assert.equal(
      await win.webContents.executeJavaScript(
        "!!document.querySelector('.settingspage') && !document.querySelector('.devsection, .splashrow')"
      ),
      true,
      'Release Settings must open without the Debug preview menu'
    );
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('DOM.enable');
    await win.webContents.debugger.sendCommand('CSS.enable');
    const { root: documentNode } = await win.webContents.debugger.sendCommand('DOM.getDocument');
    const report = { platform: process.platform, fonts: [] };
    for (const selector of [
      '.railwordmark',
      '.railitem.active .raillabel',
      '.settingsname h2',
      '.setupsection h3',
      '.accountname',
      '.settingfilter button',
    ]) {
      const { nodeId } = await win.webContents.debugger.sendCommand('DOM.querySelector', {
        nodeId: documentNode.nodeId,
        selector,
      });
      assert.ok(nodeId, `Missing ${selector}`);
      const { fonts } = await win.webContents.debugger.sendCommand('CSS.getPlatformFontsForNode', { nodeId });
      const style = await win.webContents.executeJavaScript(
        `(()=>{const s=getComputedStyle(document.querySelector(${JSON.stringify(selector)}));return {family:s.fontFamily,size:s.fontSize,weight:s.fontWeight};})()`
      );
      const rendered = fonts.filter((font) => font.glyphCount > 0).map((font) => font.familyName);
      assert.ok(rendered.length, `No rendered text in ${selector}`);
      // DirectWrite reports the semibold face as a separate family name.
      if (process.platform === 'win32')
        assert.ok(
          rendered.every((name) => ['Segoe UI', 'Segoe UI Semibold', 'Segoe UI Bold'].includes(name)),
          `${selector} rendered with ${rendered.join(', ')}`
        );
      report.fonts.push({ selector, ...style, rendered });
    }
    await fs.mkdir(path.join(root, 'release'), { recursive: true });
    await fs.writeFile(path.join(root, 'release/windows-ui-fonts.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    win.destroy();
    app.exit(process.exitCode || 0);
  }
});
