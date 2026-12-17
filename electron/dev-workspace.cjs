const path = require('node:path');

// The dev server has a different origin from the built app. Read the old
// workspace without changing it so the first dev launch can keep its counts.
async function developmentWorkspace(BrowserWindow) {
  const reader = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  try {
    await reader.loadFile(path.join(__dirname, 'dev-storage.html'));
    return await reader.webContents.executeJavaScript(`(async()=>{
      const settings={};
      for(const key of ['cutpilot-theme','cutpilot-units','cutpilot-taper-mode','cutpilot-spare-amount','cutpilot-materials','cutpilot-parts-layout','cutpilot-viewer-height','cutpilot-hide-excluded','cutpilot-show-grain','cutpilot-rail-pinned']){
        const value=localStorage.getItem(key);if(value!==null)settings[key]=value;
      }
      const databases=await indexedDB.databases();
      if(!databases.some(db=>db.name==='cutpilot'))return {settings};
      const project=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('cutpilot',1);
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const db=request.result,tx=db.transaction('workspace','readonly'),read=tx.objectStore('workspace').get('project');
          read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);tx.oncomplete=()=>db.close();
        };
      });
      return {project,settings};
    })()`);
  } finally {
    reader.destroy();
  }
}
module.exports = { developmentWorkspace };
