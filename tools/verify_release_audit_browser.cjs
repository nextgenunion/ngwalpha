'use strict';
// Isolated application on localhost; no real user data or production analytics.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const prefix = '/ngwalpha/';
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml','.mp3':'audio/mpeg','.webp':'image/webp'};
let offline = false, refreshed = false;
const server = http.createServer((req,res) => {
  if(offline){req.socket.destroy();return;}
  const url = new URL(req.url,'http://localhost');
  if(url.pathname === prefix+'index.html'){res.writeHead(302,{location:prefix});return res.end();}
  if(!url.pathname.startsWith(prefix)){res.writeHead(404);return res.end();}
  const file=path.resolve(root, decodeURIComponent(url.pathname.slice(prefix.length)) || 'index.html');
  if(!file.startsWith(root+path.sep)){res.writeHead(404);return res.end();}
  // Do not let a published announcement interrupt the test.
  if(url.pathname===prefix+'announcements.json'){res.writeHead(200,{'content-type':'application/json'});return res.end('[]');}
  fs.readFile(file,(err,data)=>{
    if(err){res.writeHead(404);return res.end();}
    if(refreshed && req.headers['x-force-refresh']==='1' && url.pathname===prefix+'data/mongolian/database.json'){
      const payload=JSON.parse(data);payload.songs[0].title='Synthetic refresh proof';data=Buffer.from(JSON.stringify(payload));
    }
    res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream','cache-control':'no-store'});res.end(data);
  });
});
let browser;
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+prefix;
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  const ctx=await browser.newContext({viewport:{width:390,height:844}});
  const page=await ctx.newPage();const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(url);
  await page.waitForFunction(()=>typeof state!=='undefined'&&state.sources.official.loaded&&state.sources.user.loaded&&navigator.serviceWorker.controller, null,{timeout:90000});
  await page.evaluate(async()=>{await Promise.all([loadUserSongs(),loadPlaylists(),loadPersonalLabels()]);});
  await page.evaluate(async()=>{
    await checkForAppUpdate();
    if(appUpdateStatus!=='appUpdateCurrent')throw Error('Worker version mismatch: '+appUpdateStatus);
    await loadSongDataFor('english');
    const song=findSongByRef('english','en0a907169c63395df');
    if(!song||splitLyricSectionLabel(song.lyrics[37])!==null)throw Error('Lyric regression');
    if(!stripSongFormattingForSearch(song.lyrics).includes(song.lyrics[37]))throw Error('Lyric is not searchable');
    const available=state.sources.official.songs.slice(0,2);
    state.playlists.byId.pl_audit={id:'pl_audit',name:'Synthetic test',isFavorites:false,songs:[{sourceKey:'official',songId:available[0].id},{sourceKey:'user',songId:'unavailable_fixture'},{sourceKey:'official',songId:available[1].id}]};
    state.playlists.order.push('pl_audit');await PlaylistStorage.save(state.playlists);openPlaylist('pl_audit');
  });
  await page.waitForFunction(()=>document.querySelectorAll('#playlist-song-list .song-row').length===3);
  assert.equal(await page.locator('#playlist-song-list .song-row').nth(1).isDisabled(),true);
  await page.locator('#playlist-song-list .song-row').first().click();
  await page.locator('#sv-menu-btn').click();
  await page.locator('#sv-kebab-dropdown #sv-kebab-display-mode').click();
  await page.waitForFunction(()=>document.getElementById('back-btn').inert===true);
  await page.locator('#sv-menu-btn').click();
  await page.locator('#sv-kebab-dropdown #sv-kebab-display-mode').click();
  await page.waitForFunction(()=>document.getElementById('back-btn').inert===false);
  const getIndex=()=>page.evaluate(()=>history.state.index);
  const before=await getIndex();
  page.once('dialog',dialog=>dialog.dismiss());
  await page.locator('#sv-menu-btn').click();
  await page.locator('#sv-kebab-dropdown #sv-kebab-presentation').click();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(()=>window.SongPresentation.isOpen()),false);
  assert.equal(await getIndex(),before);
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#sv-menu-btn').click();
  await page.locator('#sv-kebab-dropdown #sv-kebab-presentation').click();
  await page.waitForSelector('#presentation-overlay');
  assert.equal(await page.evaluate(()=>SongPresentation.snapshot().queue.length),2);
  assert.equal(await getIndex(),before+1);
  await page.evaluate(()=>history.back());
  await page.waitForFunction(()=>!SongPresentation.isOpen()&&history.state.index>=0&&!history.state.presentation);
  page.once('dialog',dialog=>dialog.accept());
  await page.evaluate(()=>history.forward());
  await page.waitForSelector('#presentation-overlay');
  assert.equal(await getIndex(),before+1);
  await page.evaluate(()=>history.back());
  await page.waitForFunction(()=>!SongPresentation.isOpen()&&!history.state.presentation);
  assert.equal(await getIndex(),before);
  await page.evaluate(()=>{ document.documentElement.setAttribute('data-hide-setting-desc',''); showPage('presentation-settings'); });
  await page.locator('.pres-tabs [data-value="background"]').click();
  await page.locator('#pres-background-file').setInputFiles({name:'invalid.txt',mimeType:'text/plain',buffer:Buffer.from('invalid')});
  await page.locator('#pres-media-status').waitFor({state:'visible'});
  assert.ok((await page.locator('#pres-media-status').innerText()).trim().length);
  console.log('PASS playlist placeholders, incomplete queue confirmation, Reading Mode, presentation Back/Forward and actual lyric line');
  refreshed=true;
  const first=await page.evaluate(async()=>{const songs=await loadSongDataFor('official',{forceRefresh:true});return songs[0].title;});
  assert.equal(first,'Synthetic refresh proof');
  offline=true;await ctx.setOffline(true);await page.reload();
  await page.waitForFunction(()=>typeof state!=='undefined'&&state.sources.official.loaded&&state.sources.user.loaded);
  assert.equal(await page.evaluate(()=>state.sources.official.songs[0].title),'Synthetic refresh proof');
  assert.equal(await page.evaluate(()=>state.sources.official.songs.length),360);
  await page.evaluate(async()=>{await loadPlaylists();openPlaylist('pl_audit');});
  assert.equal(await page.locator('#playlist-song-list .song-row').count(),3);
  await page.evaluate(()=>checkForAppUpdate());
  assert.equal(await page.evaluate(()=>appUpdateStatus),'appUpdateOffline');
  assert.deepEqual(errors,[]);
  console.log('PASS actual worker offline reload, saved database refresh, playlist reference persistence and offline update feedback');
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();server.closeAllConnections();server.close();});
