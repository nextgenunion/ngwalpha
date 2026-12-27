const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const root = require('node:path').join(__dirname, '..') + '/';
const read = (f) => fs.readFileSync(root + f, 'utf8');
function elem() {
  return { children:[], style:{}, dataset:{}, classList:{add(){},remove(){},toggle(){}}, value:'',
    setAttribute(){}, addEventListener(k, fn){this['on'+k] = fn;}, appendChild(el){this.children.push(el);},
    set innerHTML(v){this.children=[];}, querySelectorAll(){return [];}, removeEventListener(){} };
}
const ids = {};
const doc = { getElementById(k){return ids[k] ||= elem();},createElement:elem };
const tick = () => new Promise(resolve => setImmediate(resolve));
const toasts=[];
const ctx=vm.createContext({window:{confirm:()=>true}, URL, setTimeout,clearTimeout,document:doc, console:{warn(){},log(){},error(){}},
  state:{sources:{user:{songs:[],loaded:true}}, personalLabels:{bySongRef:{}}, activePlaylistId:'favorites',currentPage:'settings',trashSongs:[]},
  history:{back(){}}, editorBaseline:null,playlistEditMode:true, crypto: require('node:crypto').webcrypto,
  songSearchCache:new WeakMap(),songbookSongSources:new WeakMap(),SONGBOOK_SOURCE:'__songbook__',LABEL_PRESET_TRANSLATION_KEYS:{},
});
for (const file of ['js/song-sources.js','js/song-engine.js','js/data.js','js/ui.js','js/playlists-ui.js','js/song-editor.js']) vm.runInContext(read(file),ctx,{filename:file});
ctx.SOURCE_REGISTRY=ctx.window.SongSourceRegistry;
ctx.DB_SOURCES=ctx.SOURCE_REGISTRY.databases;
const s=ctx.state;
const file = data=>({text:async()=>JSON.stringify(data)});
const song=(id,title)=>({id,title,lyrics:['First line'],links:[],labels:[],sheetMusic:[]});
const byRef=(id)=>({sourceKey:'user',songId:id});
const faves=(songs=[])=>({order:['favorites'],byId:{favorites:{id:'favorites',isFavorites:true,name:'',songs}}});
Object.assign(ctx,{t:k=>k,showPage(){},initIcons(){},renderEditorPreview(){},buildLabelEditor:elem,editorSnapshot:()=>'',renderPlaylistTitle(){},setPersonalLabels(){},prefersReducedMotion:()=>true});
const realShowToast=ctx.showToast;
let active = [], savedPlaylists, savedLabels;
ctx.PlaylistStorage={save:async p=>{savedPlaylists=JSON.stringify(p);}};
ctx.LabelStorage={save:async l=>{savedLabels=JSON.stringify(l);}};
ctx.TrashStorage={putMany:async()=>{}};
ctx.UserSongStorage={replaceAll:async songs=>{active=structuredClone(songs);},restoreFromTrash:async song=>{active=[structuredClone(song)];},put:async song=>{await tick();active.push(structuredClone(song));}};
(async()=>{
  ctx.showToast = k=>toasts.push(k);
  const realStorage=ctx.PlaylistStorage;
  ctx.PlaylistStorage=ctx.createMirroredKeyValueStorage({dbName:'simulated',key:'playlists',localStorageKey:'playlists',logName:'playlists'});
  ctx.localStorage={getItem:()=>null,setItem(){throw Error('quota');}};
  s.playlists=faves();
  await ctx.importPlaylistsFromFile(file(faves([byRef('x')])));
  assert.equal(toasts.at(-1),'toastPlaylistsImportFailed');
  assert.equal(s.playlists.byId.favorites.songs.length, 0);
  assert.equal(await ctx.PlaylistStorage.load(),null);
  console.log('PASS failed writes report import failure without publishing unsaved data.');
  ctx.PlaylistStorage=realStorage;
  let mirrorValue = null;
  let indexedValue = { ...faves(), _revision: 1 };
  let blockIdb = true;
  ctx.localStorage = {
    getItem: () => mirrorValue,
    setItem: (_, value) => { mirrorValue = value; },
  };
  ctx.window.indexedDB = ctx.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        if (blockIdb) { request.error = Error('unavailable'); request.onerror(); return; }
        request.result = {
          close() {},
          transaction() {
            return { objectStore: () => ({
              get() {
                const result = { result: indexedValue };
                queueMicrotask(() => result.onsuccess());
                return result;
              },
            }) };
          },
        };
        request.onsuccess();
      });
      return request;
    },
  };
  const createStorage = () => ctx.createMirroredKeyValueStorage({ dbName: 'test', key: 'playlists', localStorageKey: 'playlists' });
  await createStorage().save(faves([byRef('newer')]));
  blockIdb = false;
  const loadedMirror = await createStorage().load();
  assert.equal(loadedMirror.byId.favorites.songs[0].songId, 'newer');
  assert(!Object.hasOwn(loadedMirror, '_revision'));
  console.log('PASS new localStorage revision wins over older IndexedDB after a fallback save.');
  const old=song('same','Old from Trash');
  const fresh=song('same','New from backup');
  s.trashSongs=[{...old,deletedAt:Date.now()}];
  await ctx.importUserSongsFromFile(file([fresh]));
  await ctx.importPlaylistsFromFile(file(faves([byRef('same')])));
  assert.equal(s.sources.user.songs[0].title,'New from backup');
  assert.equal(s.trashSongs.length,0);
  s.trashSongs=[{...old,deletedAt:Date.now()}];
  await ctx.repairTrashedUserSongPlaylistRefs();
  assert.equal(s.playlists.byId.favorites.songs.length,1);
  await ctx.restoreTrashedSong('same');
  assert.equal(s.sources.user.songs[0].title,fresh.title);
  assert.notEqual(s.sources.user.songs[1].id,'same');
  assert.equal(s.sources.user.songs[1].title,old.title);
  console.log('PASS backup import clears matching Trash slots and recovery preserves a newer live song.');
  const a=song('a','A'), b=song('b','B');
  s.trashSongs=[];s.sources.user.songs=[a,b];s.playlists=faves([byRef('a'),byRef('b')]);
  s.playlists=faves([byRef('a'),byRef('missing'),byRef('b')]);
  ctx.renderPlaylistView();
  assert.equal(doc.getElementById('playlist-song-list').children.length,3);
  assert.equal(doc.getElementById('playlist-song-list').children[1].dataset.songId,'missing');
  assert.equal(doc.getElementById('playlist-song-list').children[1].children.find(e=>e.className==='song-row').disabled,true);
  doc.getElementById('playlist-song-list').children.reverse();
  ctx.commitPlaylistOrderFromDom();
  assert.deepEqual(JSON.parse(savedPlaylists).byId.favorites.songs.map(x=>x.songId), ['b','missing','a']);
  console.log('PASS reorder preserves unresolved references.');
  s.playlists=faves([byRef('a'),byRef('b')]);
  ctx.showToast=realShowToast;
  ctx.renderPlaylistView();
  const removeFirst=()=>doc.getElementById('playlist-song-list').children[0].children.find(e=>e.className==='song-row-remove').onclick({stopPropagation(){}});
  removeFirst();removeFirst();await tick();
  doc.getElementById('toast-action').onclick();
  assert.equal(s.playlists.byId.favorites.songs[0].songId,'b');
  assert.equal(JSON.parse(savedPlaylists).byId.favorites.songs[0].songId,'b');
  console.log('PASS undo survives a saved-state reload after two removals.');
  ctx.showToast=k=>toasts.push(k);
  active=[];s.sources.user.songs=[];ctx.openSongEditor(null,{pushHistory:false});
  doc.getElementById('editor-title').value='New';
  ctx.saveSongFromEditor();ctx.saveSongFromEditor();
  await tick();await tick();
  assert.equal(new Set(active.map(s=>s.id)).size,1);
  console.log('PASS repeated editor submissions create a single song.');
  await ctx.importUserSongsFromFile(file([{...a, links:['https://example.org/first','https://example.org/second']}]));
  ctx.openSongEditor(s.sources.user.songs[0],{pushHistory:false});
  assert.equal(doc.getElementById('editor-link').value,'https://example.org/first');
  doc.getElementById('editor-title').value='Corrected';
  ctx.saveSongFromEditor();await tick();await tick();
  assert.equal(s.sources.user.songs[0].links.length,2);
  console.log('PASS title edits preserve both legacy links.');
})().catch(e=>{console.error(e);process.exitCode=1;});
