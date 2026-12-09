// Logic test of js/viewmodes.js + js/tileeffects.js against a minimal THREE mock (no WebGL available here).
const fs=require('fs'),path=require('path');
const root=process.argv[2];
class V3{constructor(x=0,y=0,z=0){this.x=x;this.y=y;this.z=z}
 set(x,y,z){this.x=x;this.y=y;this.z=z;return this} copy(o){return this.set(o.x,o.y,o.z)} clone(){return new V3(this.x,this.y,this.z)}
 add(o){this.x+=o.x;this.y+=o.y;this.z+=o.z;return this} sub(o){this.x-=o.x;this.y-=o.y;this.z-=o.z;return this}
 multiplyScalar(k){this.x*=k;this.y*=k;this.z*=k;return this} dot(o){return this.x*o.x+this.y*o.y+this.z*o.z}
 cross(o){return this.set(this.y*o.z-this.z*o.y,this.z*o.x-this.x*o.z,this.x*o.y-this.y*o.x)}
 crossVectors(a,b){return this.set(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x)}
 length(){return Math.hypot(this.x,this.y,this.z)} normalize(){const l=this.length()||1;return this.multiplyScalar(1/l)}
 min(o){this.x=Math.min(this.x,o.x);this.y=Math.min(this.y,o.y);this.z=Math.min(this.z,o.z);return this}
 max(o){this.x=Math.max(this.x,o.x);this.y=Math.max(this.y,o.y);this.z=Math.max(this.z,o.z);return this}}
class Cam{constructor(){this.fov=65;this.aspect=1;this.near=0.1;this.far=220;this.position=new V3();this.up=new V3(0,1,0);this.userData={};this.target=new V3();}
 lookAt(x,y,z){ if(x instanceof V3)this.target.copy(x); else this.target.set(x,y,z);} updateProjectionMatrix(){}
 basis(){const f=this.target.clone().sub(this.position).normalize();const r=new V3().crossVectors(f,this.up).normalize();const u=new V3().crossVectors(r,f).normalize();return{f,r,u}}
 ndc(p){const {f,r,u}=this.basis();const d=p.clone().sub(this.position);const z=d.dot(f);const t=Math.tan(this.fov*Math.PI/360);return{x:d.dot(r)/(z*t*this.aspect),y:d.dot(u)/(z*t),z}}}
global.THREE={Vector3:V3};
global.window=global; global.performance={now:()=>T};
let T=0;
global.document={pointerLockElement:null};
const state={screen:'play',playerCount:1,localLayout:'same',cameraMode:'third',viewMode:'classic',isPreviewingEdit:false,mapBounds:{minX:-43,maxX:43,minZ:-43,maxZ:43}};
global.StateStore={state};
const mk=(id,x,y,z)=>({id,pos:new V3(x,y,z),vel:new V3(),yaw:0,roomName:'frontier',rig:null});
global.WorldEngine={players:[],findSurfaceY:()=>1};
global.InnerW=1280;global.innerWidth=1280;global.innerHeight=720;global.InputEngine={keysDown:new Set()};
for(const f of ['tileset.js','tileeffects.js','viewmodes.js']) new Function(fs.readFileSync(path.join(root,'js',f),'utf8')).call(global);
let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++};
const VM=window.ViewModes;
function settle(cam,p,n=120){for(let i=0;i<n;i++){T+=16;VM.updateCamera(cam,p,16/9)}}
// ---------- tile effects ----------
const TE=window.TileEffects;
ok(TE.damage('fire').amount===16&&TE.damage('lava').amount===38&&TE.damage('spikes').interval===0.75,'tile damage read from tiles.json fallback');
ok(TE.collect('coin').points===15&&TE.collect('apple').heal===25&&TE.collect('apple',true).heal===15,'coin/apple pickup values + vehicle override');
ok(TE.projectile('arrow_trap').damage===22&&TE.sticky('sticky_tile').duration===3&&TE.jumpVelocity('jump_tile',1)===11.9&&TE.speedMultiplier('mud')===0.42,'arrow/sticky/jump/mud values');
ok(TE.damage('grass')===null,'ordinary tile has no damage');
// ---------- side scroller ----------
state.viewMode='side';
let P=[mk(0,5,1,0),mk(1,9,1,0)];WorldEngine.players=P;
let cam=new Cam();
ok(VM.active()==='side','side active');
VM.preStep(P[0],.016);P[0].pos.z=3.4;VM.postStep(P[0],.016);ok(P[0].pos.z===0,'side: depth locked to lane');
let [dx,dz]=VM.mapMove(P[0],1,0);ok(dz===0&&dx===0,'side: forward does not move in depth');
[dx,dz]=VM.mapMove(P[0],0,1);ok(dx===1&&dz===0,'side: right = +X');
settle(cam,P[0]);
let n=cam.ndc(new V3(5,1.9,0));ok(Math.abs(n.x)<.1,'side: player centred');
let right=cam.basis().r;ok(right.x>0.99,'side: screen-right is +X');
const laneFrontDist=cam.position.z-0.5;ok(cam.near<laneFrontDist&&cam.near>laneFrontDist-0.6,'side: near plane slices just in front of lane ('+cam.near.toFixed(2)+' < '+laneFrontDist.toFixed(2)+')');
// shared stretch
state.playerCount=2;state.localLayout='same';P[1].pos.set(40,1,0);
settle(cam,P[0]);
for(const p of P){const q=cam.ndc(new V3(p.pos.x,p.pos.y+.9,0));ok(Math.abs(q.x)<=1&&Math.abs(q.y)<=1&&q.z>cam.near,'side shared: player '+p.id+' in view (ndc '+q.x.toFixed(2)+','+q.y.toFixed(2)+')')}
state.playerCount=1;
// ---------- shooter ----------
state.viewMode='shooter';VM.setMode('shooter');
P=[mk(0,0,1,30),mk(1,6,1,28)];WorldEngine.players=P;cam=new Cam();
VM.preStep(P[0],.016);VM.tick(1);const z0=VM.getScrollZ();VM.tick(1);ok(VM.getScrollZ()<z0,'shooter: scrolls toward -Z ('+z0.toFixed(2)+' -> '+VM.getScrollZ().toFixed(2)+')');
[dx,dz]=VM.mapMove(P[0],1,0);ok(dx===0&&dz===-1,'shooter: forward = -Z (screen up)');
P[0].pos.y=3;P[0].jumpCount=2;VM.postStep(P[0],.016);ok(P[0].pos.y===3&&P[0].yaw===Math.PI,'shooter: layer & facing locked');
ok(VM.blocksAllJump(),'shooter: jump blocked');
settle(cam,P[0]);
let b=cam.basis();ok(b.u.z<-.99,'shooter: screen-up is -Z');ok(b.r.x>.99,'shooter: screen-right is +X');
// player left behind the scroll line gets pushed in; far ahead gets clamped
for(let i=0;i<200;i++)VM.tick(.1);const sz=VM.getScrollZ();
P[0].pos.z=sz+30;VM.constrain();ok(P[0].pos.z<=sz+11,'shooter: lagging player pushed forward ('+P[0].pos.z.toFixed(1)+' <= '+(sz+11).toFixed(1)+')');
P[0].pos.z=sz-30;VM.constrain();ok(P[0].pos.z>=sz-11,'shooter: runaway player held in window');
state.playerCount=2;P[0].pos.set(-8,1,sz);P[1].pos.set(8,1,sz-6);VM.constrain();settle(cam,P[0],200);
for(const p of P){const q=cam.ndc(new V3(p.pos.x,p.pos.y,p.pos.z));ok(Math.abs(q.x)<=1&&Math.abs(q.y)<=1,'shooter shared: player '+p.id+' in view ('+q.x.toFixed(2)+','+q.y.toFixed(2)+')')}
state.playerCount=1;
// ---------- iso ----------
state.viewMode='iso';VM.setMode('iso');
P=[mk(0,0,1,0),mk(1,14,1,-12)];WorldEngine.players=P;cam=new Cam();
settle(cam,P[0]);
[dx,dz]=VM.mapMove(P[0],1,0);
let {u,r}=cam.basis();const hz=(v)=>{const l=Math.hypot(v.x,v.z);return[v.x/l,v.z/l]};
let su=hz(u);ok(Math.abs(su[0]-dx/Math.hypot(dx,dz))<.02&&Math.abs(su[1]-dz/Math.hypot(dx,dz))<.02,'iso: forward moves screen-up');
[dx,dz]=VM.mapMove(P[0],0,1);let sr=hz(r);ok(Math.abs(sr[0]-dx/Math.hypot(dx,dz))<.02&&Math.abs(sr[1]-dz/Math.hypot(dx,dz))<.02,'iso: right moves screen-right');
const elev=Math.asin(-cam.basis().f.y);ok(Math.abs(elev-0.6155)<.01,'iso: true isometric elevation '+(elev*180/Math.PI).toFixed(2)+'deg');
global.InputEngine.keysDown.add('KeyQ');VM.preStep(P[0],.016);ok(P[0].vmIsoStep===1,'iso: Q rotates a quarter turn');
settle(cam,P[0],200);[dx,dz]=VM.mapMove(P[0],1,0);let u2=hz(cam.basis().u);ok(Math.abs(u2[0]-dx/Math.hypot(dx,dz))<.03&&Math.abs(u2[1]-dz/Math.hypot(dx,dz))<.03,'iso: movement follows rotated view');
state.playerCount=2;settle(cam,P[0],200);
for(const p of P){const q=cam.ndc(new V3(p.pos.x,p.pos.y+.9,p.pos.z));ok(Math.abs(q.x)<=1&&Math.abs(q.y)<=1,'iso shared: player '+p.id+' in view ('+q.x.toFixed(2)+','+q.y.toFixed(2)+')')}
// split screen: each camera follows only its own player
cam=new Cam();let cam2=new Cam();state.localLayout='split';P[0].pos.set(0,1,0);P[1].pos.set(30,1,30);settle(cam,P[0]);settle(cam2,P[1]);
ok(Math.abs(cam.ndc(new V3(0,1.9,0)).x)<.1&&Math.abs(cam2.ndc(new V3(30,1.9,30)).x)<.1,'iso split: each window follows its own player');
// classic leaves camera untouched / resets
state.viewMode='classic';cam.up.set(0,0,-1);cam.near=5;ok(VM.updateCamera(cam,P[0],1.7)===false&&cam.up.y===1&&cam.near===0.1,'classic: camera state reset');
console.log(fails?fails+' FAILED':'ALL PASSED');process.exit(fails?1:0);
