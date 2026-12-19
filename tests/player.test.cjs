const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const source = fs.readFileSync(require('node:path').join(__dirname, '../bili-rewatch-tools.user.js'), 'utf8');
function fixture(settings={}) {
  const dom = new JSDOM('<body><div class="bpx-player-container"><div class="bpx-player-video-area"><div class="bpx-player-video-wrap"><video></video></div></div></div></body>', {url:'https://www.bilibili.com/video/BV1234567890',runScripts:'outside-only'});
  const w=dom.window; const v=w.document.querySelector('video'); let current=200; let paused=false; let plays=0; let intervals=[];
  Object.defineProperties(v,{duration:{get:()=>1000},currentTime:{get:()=>current,set:x=>{current=x;}},paused:{get:()=>paused}});
  v.play=()=>{plays++;paused=false;return Promise.resolve()};
  w.__INITIAL_STATE__={videoData:{bvid:'BV1234567890',cid:12,title:'fixture',pic:'https://i0.hdslb.com/a.jpg'}};
  w.localStorage.setItem('neeko-bili-tools-v2',JSON.stringify({global:settings}));
  w.setInterval=(fn)=>{intervals.push(fn);return intervals.length};
  w.eval(source);
  return {dom,w,v,ui:w.document.querySelector('#neeko-bili-tools').shadowRoot,get current(){return current},set current(x){current=x},get plays(){return plays},tick:()=>v.dispatchEvent(new w.Event('timeupdate')),refresh:()=>intervals.forEach(fn=>fn())};
}
test('startup skips intro but allows normal playback to advance',()=>{
 const f=fixture({intro:90,rewatch:true}); assert.equal(f.current,90); f.current=91.5;f.tick();assert.equal(f.current,91.5);f.current=500;f.tick();assert.equal(f.current,90);f.dom.window.close();
});
test('user seeking cancels startup correction',()=>{
 const f=fixture({intro:90,rewatch:true});f.w.document.querySelector('.bpx-player-container').dispatchEvent(new f.w.Event('pointerdown'));f.current=500;f.tick();assert.equal(f.current,500);f.dom.window.close();
});
test('both modes skip tail to end without looping or replaying',()=>{
 for(const rewatch of [false,true]){const f=fixture({intro:90,outro:60,rewatch});f.w.document.querySelector('.bpx-player-container').dispatchEvent(new f.w.Event('pointerdown'));f.current=941;f.tick();assert.equal(f.current,1000);assert.equal(f.v.loop,false);assert.equal(f.plays,0);f.dom.window.close();}
});
test('natural end remains available to native next-episode handlers',()=>{
 const f=fixture({intro:90,rewatch:true,jump:42});f.current=200;f.ui.querySelector('#jump-now').click();assert.equal(f.current,242);let ended=0;f.v.addEventListener('ended',()=>ended++);f.current=1000;f.v.dispatchEvent(new f.w.Event('ended'));assert.equal(f.current,1000);assert.equal(f.plays,0);assert.equal(ended,1);f.ui.querySelector('[data-rate="1.25"]').click();assert.equal(f.v.playbackRate,1.25);f.dom.window.close();
});
test('next episode resets history only with rewatch enabled',()=>{
 for(const rewatch of [false,true]){const f=fixture({intro:90,rewatch});f.w.__INITIAL_STATE__.videoData.cid=13;f.w.history.pushState({},'', '/video/BV1234567890?p=2');f.current=400;f.refresh();assert.equal(f.current,rewatch?90:400);f.current=600;f.tick();assert.equal(f.current,rewatch?90:600);f.dom.window.close();}
});
test('disabled rewatch ignores obsolete restart preference and intro',()=>{
 const f=fixture({rewatch:false,restart:true,intro:90});assert.equal(f.current,200);f.current=20;f.v.dispatchEvent(new f.w.Event('loadstart'));f.v.dispatchEvent(new f.w.Event('loadedmetadata'));assert.equal(f.current,20);f.tick();assert.equal(f.current,20);f.dom.window.close();
});
test('turning rewatch off immediately stops startup correction',()=>{
 const f=fixture({intro:90,rewatch:true});const toggle=f.ui.querySelector('[data-key="rewatch"]');toggle.checked=false;toggle.dispatchEvent(new f.w.Event('change'));f.current=700;f.tick();assert.equal(f.current,700);assert.equal(f.v.loop,false);f.dom.window.close();
});
test('panel displays release version and requested author details',()=>{
 const f=fixture();assert.match(f.ui.textContent,/v2\.1\.0/);assert.match(f.ui.textContent,/作者：妮蔻/);assert.match(f.ui.textContent,/抖音名：妮蔻希望大家天天开心/);assert.match(f.ui.textContent,/欢迎相互交流/);assert.equal(f.ui.querySelector('[data-key="restart"]'),null);f.dom.window.close();
});
test('rewatch defaults off, input typing does not trigger shortcut',()=>{
 const f=fixture();assert.equal(f.v.loop,false);f.current=200;const input=f.ui.querySelector('[data-key="intro"]');input.dispatchEvent(new f.w.KeyboardEvent('keydown',{code:'KeyJ',bubbles:true,composed:true}));assert.equal(f.current,200);f.w.document.body.dispatchEvent(new f.w.KeyboardEvent('keydown',{code:'KeyJ',bubbles:true}));assert.equal(f.current,290);f.dom.window.close();
});

