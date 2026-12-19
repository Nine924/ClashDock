const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

function buildIco(pngBuffers, sizes) {
  const header = Buffer.alloc(6 + pngBuffers.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngBuffers.length, 4);
  let offset = header.length;
  pngBuffers.forEach((buf, i) => {
    const sz = sizes[i] >= 256 ? 0 : sizes[i];
    const p = 6 + i * 16;
    header.writeUInt8(sz, p);
    header.writeUInt8(sz, p + 1);
    header.writeUInt16LE(1, p + 4);
    header.writeUInt16LE(32, p + 6);
    header.writeUInt32LE(buf.length, p + 8);
    header.writeUInt32LE(offset, p + 12);
    offset += buf.length;
  });
  return Buffer.concat([header, ...pngBuffers]);
}

app.whenReady().then(async () => {
  const svgPath = path.resolve('assets/icon.svg');
  const pngPath = path.resolve('assets/icon.png');
  const dataUrl = fs.existsSync(svgPath)
    ? 'data:image/svg+xml;base64,' + fs.readFileSync(svgPath).toString('base64')
    : 'data:image/png;base64,' + fs.readFileSync(pngPath).toString('base64');
  const win = new BrowserWindow({ width: 256, height: 256, show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<body style="margin:0;background:transparent"><canvas id="c"></canvas></body>');
  const sizes = [16, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const s of sizes) {
    const b64 = await win.webContents.executeJavaScript(`new Promise(r=>{const img=new Image();img.onload=()=>{const c=document.getElementById('c');c.width=${s};c.height=${s};const x=c.getContext('2d');x.clearRect(0,0,${s},${s});x.drawImage(img,0,0,${s},${s});r(c.toDataURL('image/png').split(',')[1])};img.src='${dataUrl}'})`);
    pngs.push(Buffer.from(b64, 'base64'));
  }
  fs.writeFileSync(path.resolve('assets/icon.png'), pngs[pngs.length - 1]);
  fs.writeFileSync(path.resolve('assets/icon.ico'), buildIco(pngs, sizes));
  console.log('Generated ClashDock icon.png and icon.ico');
  app.quit();
});
